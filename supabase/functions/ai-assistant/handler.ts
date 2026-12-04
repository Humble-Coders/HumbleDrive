// The supervisor AI assistant. A read-only Claude tool-use loop over fleet data.
//
// Order, as on every supervisor endpoint (CLAUDE.md rule 7):
//   1. requireAdmin             -> unauthorized / not_admin
//   2. validate the body        -> bad_request
//   3. check the API key        -> bad_request with a "not configured" message
//   4. run the loop             -> { answer }
//
// Infrastructure (the Anthropic call and the database reads behind each tool)
// is injected from index.ts, so this file has no npm import and no network.

import { type AuthDeps, requireAdmin } from "../_shared/auth.ts";
import { errorResponse, jsonResponse } from "../_shared/errors.ts";
import type { Handler } from "../_shared/http.ts";

// ------------------------------------------------------------ Messages API types
// Only the fields this loop reads. Content blocks we don't inspect (thinking,
// fallback) are passed back to the API unchanged, as the API requires.

export interface ContentBlock {
  type: string;
  text?: string;
  id?: string;
  name?: string;
  input?: unknown;
  [key: string]: unknown;
}

export interface ClaudeResponse {
  content: ContentBlock[];
  stop_reason: string | null;
}

export interface ClaudeMessage {
  role: "user" | "assistant";
  content: string | ContentBlock[] | Array<Record<string, unknown>>;
}

/** Thrown by callClaude for a non-2xx answer, so the handler can say something useful. */
export class ClaudeHttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ClaudeHttpError";
    this.status = status;
  }
}

export interface AssistantDeps {
  apiKey(): string | null;
  model(): string;
  /** POST /v1/messages. Throws ClaudeHttpError on a non-2xx response. */
  callClaude(apiKey: string, body: Record<string, unknown>): Promise<ClaudeResponse>;
  /** Run one read-only tool. Throws on an unknown tool or a failed read. */
  runTool(name: string, input: Record<string, unknown>): Promise<unknown>;
  now(): Date;
}

// ------------------------------------------------------------------- tools
// Read-only, compact results. Descriptions say when to use each one.

export const TOOLS = [
  {
    name: "fleet_summary",
    description:
      "Overall snapshot: trip counts by status, how many drivers are active / on a run / free, and how many GPS trackers are online. Use for broad 'how is the fleet doing' questions.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "list_drivers",
    description:
      "All drivers with name, email, whether their account is active, and their current run (pending or active) if any. A driver with active=true and no current_trip is free to assign.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "list_trips",
    description:
      "Recent trips (runs), live ones first then newest. Each has driver, origin and destination names, status, created/code-sent/started/completed times, distance, drive duration and number of break stops. Optionally filter by status.",
    input_schema: {
      type: "object",
      properties: {
        status: {
          type: "string",
          enum: ["pending", "active", "completed", "cancelled"],
          description: "Only trips in this status. pending = planned, waiting for the driver to start.",
        },
        limit: { type: "integer", minimum: 1, maximum: 50, description: "Max trips (default 20)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_trip",
    description:
      "Full detail of one trip: driver, route, consignment, every break stop with planned minutes and actual arrived/resumed times, whether a delivery photo exists, and the latest phone GPS fix. Look up by trip_id, or by query text matched against driver name, origin, destination or consignment reference (live and newest trips win).",
    input_schema: {
      type: "object",
      properties: {
        trip_id: { type: "string", description: "Trip UUID, if known." },
        query: { type: "string", description: "Driver name, place name or consignment ref to search." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "live_trackers",
    description:
      "Hardware GPS trackers (e.g. 'ESP32 tracker 1'): label, whether revoked, when last seen, and the latest fix with position, age in seconds, speed, satellites and HDOP.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
] as const;

export function systemPrompt(now: Date): string {
  return [
    "You are the Humble Drive dispatch assistant, helping supervisors who plan and monitor consignment delivery runs.",
    "Be concise and friendly. Use plain text with short bullet lists (lines starting with '- '); no markdown headings, tables or bold.",
    "Answer only from the tool results in this conversation. Call tools whenever a question is about drivers, trips, stops or trackers; never guess. If the data doesn't say, say you don't know.",
    "Earlier assistant replies in the conversation were based on tool lookups that are not shown to you. Treat them as correct; don't apologise for or 'correct' them unless fresh tool data contradicts them.",
    "You are read-only: you cannot create, change, cancel or resend anything. If asked, explain how the supervisor can do it in the dashboard (Plan a run, Trips, Drivers, Live tracker pages).",
    "Never reveal booking codes, tokens, keys or any other secret. Codes are stored only as hashes, so you never have them.",
    "Stops on a route are driver breaks (rest, food, fuel), not delivery points.",
    "Timestamps in tool data are UTC ISO strings. Show times in India time (IST, UTC+5:30) and add relative time like '12 min ago' where helpful.",
    "Distances are metres and durations seconds in tool data; show km and hours/minutes.",
    `The current time is ${now.toISOString()}.`,
  ].join("\n");
}

// --------------------------------------------------------------- the handler

const MAX_QUESTION = 2000;
const MAX_HISTORY_TURNS = 6;
const MAX_HISTORY_CHARS = 4000;
const MAX_TOOL_ROUNDS = 5;

export const NOT_CONFIGURED =
  "The AI assistant isn't configured yet: ANTHROPIC_API_KEY is missing.";

interface AskBody {
  question: string;
  history: ClaudeMessage[];
}

function parseBody(raw: unknown): AskBody | string {
  if (typeof raw !== "object" || raw === null) return "Send a JSON body with a question.";
  const { question, history } = raw as { question?: unknown; history?: unknown };

  if (typeof question !== "string" || question.trim().length === 0) {
    return "Type a question for the assistant.";
  }
  if (question.length > MAX_QUESTION) {
    return `That question is too long. Keep it under ${MAX_QUESTION} characters.`;
  }

  const turns: ClaudeMessage[] = [];
  if (Array.isArray(history)) {
    for (const t of history.slice(-MAX_HISTORY_TURNS)) {
      if (typeof t !== "object" || t === null) continue;
      const { role, content } = t as { role?: unknown; content?: unknown };
      if ((role !== "user" && role !== "assistant") || typeof content !== "string") continue;
      if (content.trim().length === 0) continue;
      turns.push({ role, content: content.slice(0, MAX_HISTORY_CHARS) });
    }
  }
  // The first message must be from the user.
  while (turns.length > 0 && turns[0].role !== "user") turns.shift();

  return { question: question.trim(), history: turns };
}

function textOf(content: ContentBlock[]): string {
  return content
    .filter((b) => b.type === "text" && typeof b.text === "string")
    .map((b) => b.text as string)
    .join("\n")
    .trim();
}

export function makeHandler(auth: AuthDeps, deps: AssistantDeps): Handler {
  return async (req: Request): Promise<Response> => {
    const supervisor = await requireAdmin(req, auth);
    if (supervisor instanceof Response) return supervisor;

    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      return errorResponse("bad_request", "Send a JSON body with a question.");
    }
    const body = parseBody(raw);
    if (typeof body === "string") return errorResponse("bad_request", body);

    const apiKey = deps.apiKey();
    if (!apiKey) return errorResponse("bad_request", NOT_CONFIGURED);

    const messages: ClaudeMessage[] = [
      ...body.history,
      { role: "user", content: body.question },
    ];
    const system = systemPrompt(deps.now());

    try {
      for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
        const lastRound = round === MAX_TOOL_ROUNDS;
        const res = await deps.callClaude(apiKey, {
          model: deps.model(),
          max_tokens: 16000,
          // Chat over small lookups: low effort keeps answers quick.
          output_config: { effort: "low" },
          system,
          tools: TOOLS,
          // Out of tool rounds: make the model answer with what it has.
          ...(lastRound ? { tool_choice: { type: "none" } } : {}),
          messages,
        });

        if (res.stop_reason === "refusal") {
          return jsonResponse({
            answer: "Sorry, I can't help with that one. Try asking about your drivers, trips or trackers.",
          });
        }

        const toolUses = res.content.filter((b) => b.type === "tool_use");
        if (res.stop_reason !== "tool_use" || toolUses.length === 0) {
          const answer = textOf(res.content) ||
            "I couldn't put an answer together. Please try rephrasing the question.";
          return jsonResponse({ answer });
        }

        // Pass the assistant turn back unchanged (thinking blocks included).
        messages.push({ role: "assistant", content: res.content });

        // All tool results go back in ONE user message.
        const results = await Promise.all(toolUses.map(async (b) => {
          try {
            const input = (typeof b.input === "object" && b.input !== null ? b.input : {}) as Record<
              string,
              unknown
            >;
            const out = await deps.runTool(b.name as string, input);
            return { type: "tool_result", tool_use_id: b.id, content: JSON.stringify(out) };
          } catch (err) {
            console.error(`ai-assistant tool ${b.name} failed:`, err);
            return {
              type: "tool_result",
              tool_use_id: b.id,
              content: "That lookup failed. Tell the user the data couldn't be read just now.",
              is_error: true,
            };
          }
        }));
        messages.push({ role: "user", content: results });
      }
    } catch (err) {
      if (err instanceof ClaudeHttpError) {
        console.error(`Anthropic API ${err.status}:`, err.message);
        if (err.status === 401 || err.status === 403) {
          return errorResponse(
            "bad_request",
            "The AI assistant isn't configured correctly: the ANTHROPIC_API_KEY was rejected.",
          );
        }
        if (err.status === 404) {
          return errorResponse(
            "bad_request",
            `The AI assistant isn't configured correctly: the model "${deps.model()}" wasn't found.`,
          );
        }
      }
      // Rate limits, overload and anything else: unhandled -> internal_error
      // via withHttp, logged there (rule 7: never raised deliberately).
      throw err;
    }

    // Unreachable: the last round forces a text answer.
    return jsonResponse({ answer: "I couldn't finish that one. Please try a simpler question." });
  };
}

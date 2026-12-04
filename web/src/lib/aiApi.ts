import { callFunction } from "./api";

/** One turn of the assistant conversation, as sent to the `ai-assistant` function. */
export type AssistantTurn = {
  role: "user" | "assistant";
  content: string;
};

type AskResponse = { answer: string };

/** How many earlier turns go back to the server as context. */
export const HISTORY_TURNS = 6;

/**
 * Ask the supervisor AI assistant a question.
 *
 * Goes through the `ai-assistant` Edge Function like every other call: the
 * supervisor JWT is attached by callFunction, and the Anthropic key stays on
 * the server. Throws ApiError on failure; use messageFor() for the copy.
 */
export async function askAssistant(
  question: string,
  history: AssistantTurn[],
  signal?: AbortSignal,
): Promise<string> {
  const result = await callFunction<AskResponse>("ai-assistant", {
    method: "POST",
    body: { question, history: history.slice(-HISTORY_TURNS) },
    signal,
  });
  return result.answer;
}

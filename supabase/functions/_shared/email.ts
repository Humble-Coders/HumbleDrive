// Transactional email, via Resend.
//
// The site never sends email; only Edge Functions do (CLAUDE.md). The driver's
// email carries the CODE and nothing about the route — no origin, destination,
// stops or consignment.
//
// That is safer than it first looks because of an invariant we already have: a
// driver can hold only one live trip at a time, so there is no "which of my
// three codes is this?" problem. An older code is always a dead code.

export interface EmailDeps {
  apiKey(): string | null;
  from(): string;
  fetch: typeof fetch;
}

export interface SendResult {
  sent: boolean;
}

function body(code: string): { html: string; text: string } {
  // Generous letter spacing: this is read off a phone, often in poor light.
  const html = `<!doctype html><html><body style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;background:#f6f7f9;padding:24px">
  <div style="max-width:480px;margin:0 auto;background:#fff;border-radius:12px;padding:28px">
    <p style="margin:0 0 4px;font-size:14px;color:#5a6478">Humble Coders</p>
    <h1 style="margin:0 0 16px;font-size:18px;color:#0f131c">Your run is ready</h1>
    <p style="margin:0 0 20px;font-size:15px;color:#3d4759">Open the Humble Drive app and enter this code to see your route.</p>
    <p style="margin:0 0 20px;font-size:32px;font-weight:700;letter-spacing:8px;color:#0f131c">${code}</p>
    <p style="margin:0;font-size:13px;color:#5a6478">If you didn't expect this, you can ignore it.</p>
  </div></body></html>`;

  const text = `Humble Coders — your run is ready

Open the Humble Drive app and enter this code to see your route:

    ${code}

If you didn't expect this, you can ignore it.`;

  return { html, text };
}

/* ------------------------------------------------------------ Gmail SMTP */

// Demo option (2026-12-05): send through Gmail with an app password when
// SMTP_USER + SMTP_PASS are set as function secrets. Implicit TLS on 465 —
// Supabase blocks outbound 25 and 587. Minimal client, no dependencies.
interface SmtpConfig {
  host: string;
  port: number;
  user: string;
  pass: string;
  fromName: string;
}

function smtpConfig(): SmtpConfig | null {
  const user = Deno.env.get("SMTP_USER");
  const pass = Deno.env.get("SMTP_PASS");
  if (!user || !pass) return null;
  return {
    host: Deno.env.get("SMTP_HOST") ?? "smtp.gmail.com",
    port: Number(Deno.env.get("SMTP_PORT") ?? 465),
    user,
    pass: pass.replace(/\s+/g, ""), // Gmail shows app passwords in groups of 4
    fromName: Deno.env.get("SMTP_FROM_NAME") ?? "Humble Drive",
  };
}

const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));

async function smtpSend(cfg: SmtpConfig, to: string, subject: string, text: string, html: string): Promise<void> {
  const conn = await Deno.connectTls({ hostname: cfg.host, port: cfg.port });
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  let buf = "";
  const chunk = new Uint8Array(4096);

  const reply = async (): Promise<string> => {
    for (;;) {
      const lines = buf.split("\r\n");
      for (let i = 0; i < lines.length - 1; i++) {
        if (/^\d{3} /.test(lines[i])) {
          const out = lines.slice(0, i + 1).join("\n");
          buf = lines.slice(i + 1).join("\r\n");
          return out;
        }
      }
      const n = await conn.read(chunk);
      if (n === null) throw new Error("SMTP connection closed");
      buf += dec.decode(chunk.subarray(0, n));
    }
  };
  const expect = async (code: string, what: string) => {
    const r = await reply();
    const last = r.split("\n").pop() ?? "";
    if (!last.startsWith(code)) throw new Error(`SMTP ${what} failed: ${last.slice(0, 120)}`);
  };
  const send = async (line: string, code: string, what: string) => {
    await conn.write(enc.encode(line + "\r\n"));
    await expect(code, what);
  };

  try {
    await expect("220", "greeting");
    await send("EHLO humble-drive", "250", "EHLO");
    await send("AUTH LOGIN", "334", "AUTH");
    await send(b64(cfg.user), "334", "AUTH user");
    await send(b64(cfg.pass), "235", "AUTH password (check SMTP_USER / app password)");
    await send(`MAIL FROM:<${cfg.user}>`, "250", "MAIL FROM");
    await send(`RCPT TO:<${to}>`, "250", "RCPT TO");
    await send("DATA", "354", "DATA");
    const boundary = "hd-" + crypto.randomUUID();
    const msg = [
      `From: "${cfg.fromName}" <${cfg.user}>`,
      `To: <${to}>`,
      `Subject: ${subject}`,
      `Date: ${new Date().toUTCString()}`,
      `Message-ID: <${crypto.randomUUID()}@humble-drive>`,
      "MIME-Version: 1.0",
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      "",
      `--${boundary}`,
      "Content-Type: text/plain; charset=utf-8",
      "",
      text,
      `--${boundary}`,
      "Content-Type: text/html; charset=utf-8",
      "",
      html,
      `--${boundary}--`,
    ].join("\r\n")
      // SMTP dot-stuffing: a line starting with "." must be doubled.
      .replace(/\r\n\./g, "\r\n..");
    await send(msg + "\r\n.", "250", "message");
    await conn.write(enc.encode("QUIT\r\n")).catch(() => 0);
  } finally {
    try { conn.close(); } catch { /* already closed */ }
  }
}

/**
 * Send a code. Never throws: the caller has already written the trip, and a
 * mail failure must cost an email rather than the whole plan.
 */
export async function sendCode(
  deps: EmailDeps,
  to: string,
  code: string,
): Promise<SendResult> {
  const { html, text } = body(code);

  const smtp = smtpConfig();
  if (smtp) {
    try {
      await smtpSend(smtp, to, "Your Humble Drive code", text, html);
      return { sent: true };
    } catch (err) {
      // Logged without the code or the password; falls through to Resend.
      console.error("Gmail SMTP send failed:", err instanceof Error ? err.message : err);
    }
  }

  const key = deps.apiKey();
  if (!key) return { sent: false };

  try {
    const res = await deps.fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: deps.from(),
        to: [to],
        subject: "Your Humble Drive code",
        html,
        text,
      }),
    });

    if (!res.ok) {
      // Swallowing this silently makes a failed send undiagnosable: the caller
      // only learns `sent: false`, with no way to tell a bad key from a
      // rejected sender address. Logged server-side, never returned — and
      // never with the code in it.
      const detail = await res.text().catch(() => "");
      console.error(
        `Resend rejected the send: HTTP ${res.status} from=${deps.from()} detail=${detail.slice(0, 300)}`,
      );
    }

    return { sent: res.ok };
  } catch (err) {
    console.error("Resend request failed:", err instanceof Error ? err.message : err);
    return { sent: false };
  }
}

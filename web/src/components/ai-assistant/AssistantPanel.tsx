
import { useState } from "react";
import { callAiApi } from "../../lib/aiApi";

type AssistantPanelProps = {
  open: boolean;
  onClose: () => void;
};

type AuthResponse = {
  authenticated: boolean;
  supervisor: {
    user_id: string;
    name: string;
  };
};
type AskResponse = {
  question: string;
  answer: string;
};
export function AssistantPanel({ open, onClose }: AssistantPanelProps) {
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
const [question, setQuestion] = useState("");
const [answer, setAnswer] = useState("");
  if (!open) return null;

  async function testConnection() {
    setLoading(true);
    setMessage("");

    try {
      const result = await callAiApi<AuthResponse>("/auth-check");
      setMessage(`Connected successfully! Welcome, ${result.supervisor.name}.`);
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Connection failed."
      );
    } finally {
      setLoading(false);
    }
  }
async function askQuestion() {
  if (!question.trim() || loading) return;

  setLoading(true);
  setMessage("");
  setAnswer("");

  try {
    const result = await callAiApi<AskResponse>("/assistant/ask", {
      method: "POST",
      body: JSON.stringify({
        question: question.trim(),
      }),
    });

    setAnswer(result.answer);
  } catch (error) {
    setMessage(
      error instanceof Error ? error.message : "Unable to get an answer."
    );
  } finally {
    setLoading(false);
  }
}
  return (
    <div className="fixed inset-0 z-50">
      <button
        type="button"
        aria-label="Close AI assistant"
        onClick={onClose}
        className="absolute inset-0 bg-black/30"
      />

      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="assistant-title"
        className="absolute right-0 top-0 flex h-full w-full max-w-md flex-col border-l border-edge bg-card shadow-xl"
      >
        <header className="flex items-center justify-between border-b border-edge px-5 py-4">
          <div>
            <h2 id="assistant-title" className="font-semibold text-text">
              Humble Drive AI
            </h2>
            <p className="text-xs text-muted-text">Supervisor Assistant</p>
          </div>

          <button type="button" onClick={onClose} aria-label="Close assistant">
            ✕
          </button>
        </header>

       <section className="flex min-h-0 flex-1 flex-col items-center justify-start gap-3 overflow-y-auto p-6 text-center">
          <div className="grid h-14 w-14 place-items-center rounded-2xl bg-secondary text-2xl">
            ✦
          </div>

          <h3 className="font-semibold text-text">
            How can I help you today?
          </h3>
{answer && (
  <div className="mt-4 w-full rounded-xl border border-edge bg-bg p-4 text-left">
    <p className="mb-2 text-xs font-semibold text-muted-text">
      HUMBLE DRIVE AI
    </p>
    <div className="whitespace-pre-wrap text-sm text-text">
      {answer}
    </div>
  </div>
)}
          <p className="max-w-xs text-sm text-muted-text">
            Ask me about your drivers, trips, fleet performance and operational policies.
          </p>

          <button
            type="button"
            onClick={testConnection}
            disabled={loading}
            className="mt-4 rounded-xl bg-brand px-5 py-3 text-sm font-semibold text-text disabled:opacity-50"
          >
            {loading ? "Testing..." : "Test Connection"}
          </button>

          {message && (
            <p className="mt-2 max-w-xs text-sm text-text">{message}</p>
          )}
        </section>

        <footer className="border-t border-edge p-4">
        <input
  type="text"
  value={question}
  onChange={(e) => setQuestion(e.target.value)}
  onKeyDown={(e) => {
    if (e.key === "Enter") {
      askQuestion();
    }
  }}
  placeholder="Ask your fleet assistant..."
  disabled={loading}
  className="w-full rounded-xl border border-edge bg-bg px-4 py-3 text-sm text-text"
/>
<button
  type="button"
  onClick={askQuestion}
  disabled={loading || !question.trim()}
  className="mt-2 w-full rounded-xl bg-brand px-4 py-3 text-sm font-semibold text-text disabled:opacity-50"
>
  {loading ? "Thinking..." : "Send"}
</button>
          <p className="mt-2 text-center text-xs text-muted-text">
            AI responses will be read-only.
          </p>
        </footer>
      </aside>
    </div>
  );
}

import { useEffect, useRef, useState } from "react";
import { askAssistant, type AssistantTurn } from "../../lib/aiApi";
import { messageFor } from "../../lib/api";
import { strings } from "../../strings";
import { Button, Spinner } from "../ui";

type AssistantPanelProps = {
  open: boolean;
  onClose: () => void;
};

const s = strings.assistant;

export function AssistantPanel({ open, onClose }: AssistantPanelProps) {
  // State lives above the `open` early-return, so the conversation survives
  // closing and reopening the panel.
  const [turns, setTurns] = useState<AssistantTurn[]>([]);
  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [lastFailed, setLastFailed] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [turns, loading, error]);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  useEffect(() => () => abortRef.current?.abort(), []);

  if (!open) return null;

  async function ask(text: string) {
    const q = text.trim();
    if (!q || loading) return;

    const history = turns;
    setTurns([...history, { role: "user", content: q }]);
    setQuestion("");
    setError("");
    setLastFailed("");
    setLoading(true);

    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const answer = await askAssistant(q, history, controller.signal);
      setTurns((t) => [...t, { role: "assistant", content: answer }]);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      // Drop the unanswered question from the history so a retry doesn't send it twice.
      setTurns(history);
      setLastFailed(q);
      setError(messageFor(err));
    } finally {
      setLoading(false);
    }
  }

  function newChat() {
    abortRef.current?.abort();
    setTurns([]);
    setError("");
    setLastFailed("");
    setLoading(false);
    inputRef.current?.focus();
  }

  const empty = turns.length === 0 && !loading && !error;

  return (
    <div className="fixed inset-0 z-50">
      <button
        type="button"
        aria-label={s.closeBackdrop}
        onClick={onClose}
        className="absolute inset-0 bg-black/30"
      />

      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="assistant-title"
        className="absolute right-0 top-0 flex h-full w-full max-w-md flex-col border-l border-edge bg-card shadow-xl"
      >
        <header className="flex items-center justify-between gap-3 border-b border-edge px-5 py-4">
          <div className="flex items-center gap-3">
            <div aria-hidden="true" className="grid h-9 w-9 place-items-center rounded-xl bg-secondary text-brand-2">
              ✦
            </div>
            <div>
              <h2 id="assistant-title" className="font-semibold text-text">
                {s.title}
              </h2>
              <p className="text-xs text-muted-text">{s.subtitle}</p>
            </div>
          </div>
          <div className="flex items-center gap-1">
            {turns.length > 0 && (
              <Button variant="ghost" className="min-h-9 px-3 text-xs" onClick={newChat}>
                {s.clear}
              </Button>
            )}
            <Button variant="ghost" className="min-h-9 w-9 px-0" onClick={onClose} aria-label={s.close}>
              ✕
            </Button>
          </div>
        </header>

        <div ref={scrollRef} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-5" aria-live="polite">
          {empty && (
            <div className="flex flex-col items-center gap-3 pt-6 text-center">
              <div aria-hidden="true" className="grid h-14 w-14 place-items-center rounded-2xl bg-secondary text-2xl text-brand-2">
                ✦
              </div>
              <h3 className="font-semibold text-text">{s.emptyTitle}</h3>
              <p className="max-w-xs text-sm text-muted-text">{s.emptyBody}</p>
              <p className="mt-3 text-xs font-medium uppercase tracking-wide text-muted-text">{s.suggestionsLabel}</p>
              <div className="flex w-full flex-col gap-2">
                {s.suggestions.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => void ask(q)}
                    className="rounded-[var(--radius-token)] border border-edge bg-secondary px-4 py-2.5 text-left text-sm text-text transition-colors hover:bg-muted"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          )}

          {turns.map((t, i) =>
            t.role === "user" ? (
              <div key={i} className="ml-8 self-end rounded-[var(--radius-token)] bg-brand px-4 py-2.5 text-sm text-text">
                <span className="sr-only">{s.you}: </span>
                <span className="whitespace-pre-wrap">{t.content}</span>
              </div>
            ) : (
              <div key={i} className="mr-4 rounded-[var(--radius-token)] border border-edge bg-bg px-4 py-3 text-left">
                <p className="mb-1.5 text-xs font-semibold text-muted-text">{s.ai}</p>
                <div className="whitespace-pre-wrap text-sm leading-relaxed text-text">{t.content}</div>
              </div>
            ),
          )}

          {loading && (
            <div className="mr-4 flex items-center gap-2 rounded-[var(--radius-token)] border border-edge bg-bg px-4 py-3 text-sm text-muted-text">
              <Spinner className="text-brand-2" />
              {s.thinking}
            </div>
          )}

          {error && (
            <div role="alert" className="mr-4 rounded-[var(--radius-token)] border border-gold/40 bg-bg px-4 py-3 text-sm text-gold">
              <p>{error}</p>
              {lastFailed && (
                <Button variant="secondary" className="mt-2 min-h-9 text-xs" onClick={() => void ask(lastFailed)}>
                  {s.retry}
                </Button>
              )}
            </div>
          )}
        </div>

        <footer className="border-t border-edge p-4">
          <form
            className="flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void ask(question);
            }}
          >
            <textarea
              ref={inputRef}
              rows={1}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void ask(question);
                }
              }}
              aria-label={s.inputLabel}
              placeholder={s.placeholder}
              maxLength={2000}
              className="max-h-32 min-h-11 flex-1 resize-none rounded-[var(--radius-token)] border border-edge bg-bg px-4 py-2.5 text-sm text-text placeholder:text-muted-text"
            />
            <Button type="submit" busy={loading} disabled={!question.trim()}>
              {s.send}
            </Button>
          </form>
          <p className="mt-2 text-center text-xs text-muted-text">{s.footnote}</p>
        </footer>
      </aside>
    </div>
  );
}

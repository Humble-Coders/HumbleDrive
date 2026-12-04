import { useState } from "react";
import { strings } from "../strings";

/**
 * The driver's one-time code, shown once on screen right after it is created
 * or resent (it is also emailed). The server returns it only in that one
 * response and never stores it in plaintext, so it is not shown again later.
 */
export function CodeDisplay({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-col items-center gap-2 rounded-[var(--radius-token)] border border-gold/40 bg-gold/10 px-6 py-4">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-text">{strings.driverCode.label}</p>
      <p className="font-mono text-4xl font-semibold tracking-[0.3em] text-gold">{code}</p>
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard?.writeText(code).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            });
          }}
          className="rounded-lg border border-edge px-2.5 py-1 text-xs font-medium text-muted-text transition-colors hover:border-brand-2 hover:text-text"
        >
          {copied ? strings.driverCode.copied : strings.driverCode.copy}
        </button>
        <p className="text-xs text-muted-text">{strings.driverCode.hint}</p>
      </div>
    </div>
  );
}

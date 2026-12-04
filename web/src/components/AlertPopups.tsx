import { useCallback, useEffect, useRef, useState } from "react";
import { strings } from "../strings";
import type { MonitorAlert } from "../lib/monitor";

/**
 * Loud alarm + pop-up card for new monitoring alerts.
 *
 * Sound is generated with the Web Audio API (no audio files). Browsers only
 * allow sound after a click on the page, so unlockAudio() must be called from
 * a click handler (Start monitoring, Test alert) before alerts can be heard.
 */

let ctx: AudioContext | null = null;

export function unlockAudio() {
  try {
    if (!ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      ctx = new AC();
    }
    void ctx.resume();
  } catch {
    // No audio available: the pop-up card still shows.
  }
}

function tone(freq: number, start: number, dur: number, type: OscillatorType, volume: number) {
  if (!ctx) return;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + 0.01);
  gain.gain.setValueAtTime(volume, start + dur - 0.03);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  osc.connect(gain).connect(ctx.destination);
  osc.start(start);
  osc.stop(start + dur + 0.02);
}

/** Loud two-tone alarm, about 4 seconds. */
function playAlarm() {
  if (!ctx) return;
  const t0 = ctx.currentTime + 0.05;
  for (let i = 0; i < 10; i++) {
    tone(i % 2 ? 660 : 990, t0 + i * 0.2, 0.18, "square", 0.5);
  }
  for (let i = 0; i < 10; i++) {
    tone(i % 2 ? 660 : 990, t0 + 2.2 + i * 0.2, 0.18, "square", 0.5);
  }
}

/** Short pleasant chime for good news. */
function playChime() {
  if (!ctx) return;
  const t0 = ctx.currentTime + 0.05;
  tone(784, t0, 0.18, "sine", 0.4);
  tone(1175, t0 + 0.18, 0.35, "sine", 0.4);
}

interface Popup extends MonitorAlert {
  key: string;
}

/**
 * Watches the alert list and pops up (with sound) every alert that appears
 * after mount. Alerts already present on first render — replayed from saved
 * history after a reload — are shown silently in the list only.
 */
export function useAlertPopups(alerts: MonitorAlert[]) {
  const seen = useRef<Set<string> | null>(null);
  const [popups, setPopups] = useState<Popup[]>([]);

  // After a reload nothing has been clicked yet, so sound is still blocked:
  // the first click anywhere on the page switches it on.
  useEffect(() => {
    const unlock = () => unlockAudio();
    document.addEventListener("pointerdown", unlock, { once: true });
    return () => document.removeEventListener("pointerdown", unlock);
  }, []);

  useEffect(() => {
    if (seen.current === null) {
      seen.current = new Set(alerts.map((a) => a.id));
      return;
    }
    const fresh = alerts.filter((a) => !seen.current!.has(a.id));
    if (fresh.length === 0) return;
    for (const a of fresh) seen.current.add(a.id);
    // Alerts are newest first; show the newest on top.
    setPopups((p) => [...fresh.map((a) => ({ ...a, key: `${a.id}-${Date.now()}` })), ...p].slice(0, 4));
    if (fresh.some((a) => a.severity === "warning")) playAlarm();
    else playChime();
  }, [alerts]);

  const dismiss = useCallback((key: string) => setPopups((p) => p.filter((x) => x.key !== key)), []);

  const test = useCallback(() => {
    unlockAudio();
    playAlarm();
    setPopups((p) => [
      {
        id: "test",
        key: `test-${Date.now()}`,
        t: Date.now(),
        severity: "warning" as const,
        title: strings.monitor.testAlertTitle,
        detail: strings.monitor.testAlertDetail,
      },
      ...p,
    ].slice(0, 4));
  }, []);

  return { popups, dismiss, test };
}

export function AlertPopups({ popups, dismiss }: { popups: Popup[]; dismiss: (key: string) => void }) {
  // Info cards fade on their own; warnings stay until dismissed.
  useEffect(() => {
    const timers = popups
      .filter((p) => p.severity === "info")
      .map((p) => window.setTimeout(() => dismiss(p.key), 8000));
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [popups, dismiss]);

  if (popups.length === 0) return null;
  return (
    <div className="pointer-events-none fixed inset-x-4 top-4 z-50 flex flex-col items-center gap-3 sm:inset-x-auto sm:right-6 sm:w-[26rem] sm:items-stretch">
      {popups.map((p) => {
        const warn = p.severity === "warning";
        return (
          <div
            key={p.key}
            role="alert"
            className={`pointer-events-auto w-full rounded-[var(--radius-token)] border-2 bg-elevated p-4 shadow-2xl shadow-black/50 ${
              warn ? "animate-[alert-shake_0.5s_ease-in-out_2] border-gold" : "border-positive"
            }`}
          >
            <div className="flex items-start gap-3">
              <span
                aria-hidden="true"
                className={`mt-1 flex h-3 w-3 shrink-0 rounded-full ${warn ? "animate-ping bg-gold" : "bg-positive"}`}
              />
              <div className="min-w-0 flex-1">
                <p className={`text-xs font-semibold uppercase tracking-wide ${warn ? "text-gold" : "text-positive"}`}>
                  {warn ? strings.monitor.popupWarning : strings.monitor.popupInfo}
                </p>
                <p className="mt-0.5 text-lg font-semibold text-text">{p.title}</p>
                {p.detail && <p className="mt-1 text-sm text-muted-text">{p.detail}</p>}
                <p className="mt-1 text-xs text-muted-text">{new Date(p.t).toLocaleTimeString()}</p>
              </div>
              <button
                type="button"
                onClick={() => dismiss(p.key)}
                className="rounded-lg border border-edge px-3 py-1.5 text-sm font-medium text-text hover:border-brand-2"
              >
                {strings.monitor.popupDismiss}
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

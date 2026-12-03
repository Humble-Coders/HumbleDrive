import { useCallback, useEffect, useMemo, useState } from "react";
import { callFunction, messageFor } from "../lib/api";
import { strings } from "../strings";
import { ago, dateTime } from "../lib/format";
import { LiveMap, type LatLng } from "../components/LiveMap";
import { Banner, Button, Card, EmptyState, LoadingState, PageHeader } from "../components/ui";

/**
 * Live tracker — where each hardware GPS tracker is right now (PRD D-44).
 *
 * Polls devices-live every few seconds rather than subscribing to Realtime:
 * the device tables have RLS on and zero policies, so no change feed can reach
 * the browser (CLAUDE.md rule 2). Polling pauses while the tab is hidden.
 *
 * Every age on this screen is measured against the SERVER's clock, using the
 * server_time returned with each poll. A supervisor's laptop clock that is a
 * minute off would otherwise show a live tracker as "offline".
 */

interface LivePoint {
  lat: number;
  lng: number;
  speed_mps: number | null;
  heading_deg: number | null;
  hdop: number | null;
  satellites: number | null;
  /** The device sends null today (the NEO-6M has no metre estimate). */
  accuracy_m?: number | null;
  recorded_at: string;
  received_at: string;
}

interface DeviceLive {
  id: string;
  label: string;
  hardware_id: string | null;
  revoked: boolean;
  last_seen_at: string | null;
  latest: LivePoint | null;
  trail: Array<{ lat: number; lng: number; recorded_at: string }>;
}

interface DevicesLiveResponse {
  server_time: string;
  devices: DeviceLive[];
}

const POLL_MS = 5000;
/** A fix this fresh counts as live. The tracker uploads every ~15 s, and a
 *  poll can land just before an upload, so this needs headroom over 15. */
const LIVE_WITHIN_S = 45;
/** A check-in this recent means the tracker is online, fix or no fix. */
const ONLINE_WITHIN_S = 90;

type Status = "live" | "waiting" | "catchingUp" | "offline" | "never" | "revoked";

function secondsSince(iso: string, nowMs: number): number {
  return (nowMs - Date.parse(iso)) / 1000;
}

function statusOf(d: DeviceLive, nowMs: number): Status {
  if (d.revoked) return "revoked";
  if (!d.last_seen_at) return "never";
  if (d.latest && secondsSince(d.latest.recorded_at, nowMs) <= LIVE_WITHIN_S) return "live";
  if (secondsSince(d.last_seen_at, nowMs) <= ONLINE_WITHIN_S) {
    // Online, but the newest fix is old. If that old fix only just arrived, the
    // tracker is uploading positions it saved while it had no signal.
    if (d.latest && secondsSince(d.latest.received_at, nowMs) <= ONLINE_WITHIN_S) {
      return "catchingUp";
    }
    return "waiting";
  }
  return "offline";
}

const STATUS_LABEL: Record<Status, string> = {
  live: strings.tracker.statusLive,
  waiting: strings.tracker.statusWaiting,
  catchingUp: strings.tracker.statusCatchingUp,
  offline: strings.tracker.statusOffline,
  never: strings.tracker.statusNever,
  revoked: strings.tracker.statusRevoked,
};

const STATUS_TONE: Record<Status, string> = {
  live: "border-positive/40 text-positive",
  waiting: "border-gold/40 text-gold",
  catchingUp: "border-gold/40 text-gold",
  offline: "border-edge text-muted-text",
  never: "border-edge text-muted-text",
  revoked: "border-edge text-muted-text",
};

function StatusBadge({ status }: { status: Status }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-2 rounded-full border bg-bg/60 px-3.5 py-1.5 text-sm font-medium ${STATUS_TONE[status]}`}
    >
      <span aria-hidden="true" className="relative flex h-2.5 w-2.5">
        {status === "live" && (
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-current opacity-60" />
        )}
        <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-current" />
      </span>
      {STATUS_LABEL[status]}
    </span>
  );
}

function since(iso: string | null, nowMs: number): string {
  if (!iso) return "—";
  return ago(secondsSince(iso, nowMs), strings.tracker.justNow, strings.tracker.agoSuffix);
}

type Signal = "strong" | "fair" | "weak";

/** A plain-English read of fix quality from satellite count and HDOP. HDOP
 *  under 2 with six or more satellites is a good outdoor fix; indoors it is
 *  often 5+ with the minimum four satellites. */
function signalOf(p: LivePoint): Signal | null {
  if (p.satellites == null && p.hdop == null) return null;
  const sats = p.satellites ?? 0;
  const hdop = p.hdop ?? 99;
  if (sats >= 6 && hdop <= 2) return "strong";
  if (sats >= 4 && hdop <= 5) return "fair";
  return "weak";
}

const SIGNAL_LABEL: Record<Signal, string> = {
  strong: strings.tracker.signalStrong,
  fair: strings.tracker.signalFair,
  weak: strings.tracker.signalWeak,
};
const SIGNAL_TONE: Record<Signal, string> = {
  strong: "bg-positive text-positive",
  fair: "bg-gold text-gold",
  weak: "bg-muted-text text-muted-text",
};
const SIGNAL_BARS: Record<Signal, number> = { strong: 4, fair: 3, weak: 1 };

/** Rough error radius from HDOP: HDOP × ~5 m of typical GPS range error,
 *  clamped so a bad indoor fix doesn't paint half the city. */
function accuracyMetres(p: LivePoint): number | null {
  if (p.accuracy_m != null) return p.accuracy_m;
  if (p.hdop == null) return null;
  return Math.round(Math.min(300, Math.max(3, p.hdop * 5)));
}

function SignalBars({ signal }: { signal: Signal }) {
  const lit = SIGNAL_BARS[signal];
  return (
    <span aria-hidden="true" className="flex h-4 items-end gap-0.5">
      {[1, 2, 3, 4].map((i) => (
        <span
          key={i}
          style={{ height: `${25 * i}%` }}
          className={`w-1.5 rounded-sm ${i <= lit ? SIGNAL_TONE[signal].split(" ")[0] : "bg-muted"}`}
        />
      ))}
    </span>
  );
}

function Tile({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1 rounded-xl border border-hairline bg-secondary/60 px-3.5 py-3">
      <dt className="text-[11px] font-medium uppercase tracking-wide text-muted-text">{label}</dt>
      <dd className="text-lg font-semibold tabular-nums text-text">{children}</dd>
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
      className="rounded-lg border border-edge px-2.5 py-1 text-xs font-medium text-muted-text transition-colors hover:border-brand-2 hover:text-text"
    >
      {copied ? strings.tracker.copied : strings.tracker.copy}
    </button>
  );
}

function TrackerCard({ device, nowMs }: { device: DeviceLive; nowMs: number }) {
  const status = statusOf(device, nowMs);
  const latest = device.latest;
  const isLive = status === "live";

  // Stable references, so the map only moves when a poll brings new data and
  // not on every one-second clock tick.
  const position = useMemo<LatLng | null>(
    () => (latest ? { lat: latest.lat, lng: latest.lng } : null),
    [latest],
  );
  const accuracy = latest ? accuracyMetres(latest) : null;
  const signal = latest ? signalOf(latest) : null;
  const coords = latest ? `${latest.lat.toFixed(6)}, ${latest.lng.toFixed(6)}` : "";

  return (
    <Card className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span
            aria-hidden="true"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-gold/30 bg-gold/10"
          >
            <span className="h-3 w-3 rounded-full bg-gold" />
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-lg font-semibold">{device.label}</h2>
            {device.hardware_id && (
              <p className="text-xs text-muted-text">
                {strings.tracker.hardwareId} <span className="font-mono">{device.hardware_id}</span>
              </p>
            )}
          </div>
        </div>
        <StatusBadge status={status} />
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        {position ? (
          <LiveMap
            position={position}
            accuracyM={accuracy}
            live={isLive}
            className="h-[26rem] md:h-[34rem] lg:h-[calc(100vh-16rem)] lg:min-h-[32rem]"
          />
        ) : (
          <div className="flex min-h-[26rem] flex-col items-center justify-center gap-3 rounded-[var(--radius-token)] border border-edge bg-elevated p-6 text-center">
            <span aria-hidden="true" className="relative flex h-4 w-4">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-gold opacity-50" />
              <span className="relative inline-flex h-4 w-4 rounded-full bg-gold" />
            </span>
            <p className="text-base font-medium">{strings.tracker.noFixTitle}</p>
            <p className="max-w-sm text-sm text-muted-text">
              {device.last_seen_at ? strings.tracker.noFixBody : strings.tracker.neverBody}
            </p>
          </div>
        )}

        <div className="flex flex-col gap-4">
          {/* When */}
          <div className="rounded-xl border border-hairline bg-elevated px-4 py-4">
            <p className="text-[11px] font-medium uppercase tracking-wide text-muted-text">{strings.tracker.updated}</p>
            <p className={`mt-1 text-3xl font-semibold tabular-nums ${isLive ? "text-text" : "text-muted-text"}`}>
              {latest ? since(latest.recorded_at, nowMs) : "—"}
            </p>
            {latest && <p className="mt-1 text-xs text-muted-text">{dateTime(latest.recorded_at)}</p>}
            {latest && !isLive && <p className="mt-2 text-xs leading-relaxed text-gold">{strings.tracker.staleNote}</p>}
          </div>

          {/* Where */}
          <div className="rounded-xl border border-hairline bg-elevated px-4 py-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-medium uppercase tracking-wide text-muted-text">
                {strings.tracker.coordinates}
              </p>
              {latest && <CopyButton text={coords} />}
            </div>
            <p className="mt-2 break-all font-mono text-base text-text">{latest ? coords : "—"}</p>
            {latest && (
              <a
                className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-brand-2 underline-offset-2 hover:underline"
                href={`https://www.google.com/maps/search/?api=1&query=${latest.lat},${latest.lng}`}
                target="_blank"
                rel="noreferrer"
              >
                {strings.tracker.openInMaps} <span aria-hidden="true">↗</span>
              </a>
            )}
          </div>

          {/* How good */}
          <dl className="grid grid-cols-2 gap-3">
            <Tile label={strings.tracker.signal}>
              {signal ? (
                <span className={`flex items-center gap-2 ${SIGNAL_TONE[signal].split(" ")[1]}`}>
                  <SignalBars signal={signal} />
                  <span className="text-base">{SIGNAL_LABEL[signal]}</span>
                </span>
              ) : (
                "—"
              )}
            </Tile>
            <Tile label={strings.tracker.satellites}>{latest?.satellites ?? "—"}</Tile>
            <Tile label={strings.tracker.accuracy}>
              {accuracy != null ? (
                <span className="text-base">{strings.tracker.accuracyApprox.replace("{m}", String(accuracy))}</span>
              ) : (
                "—"
              )}
            </Tile>
            <Tile label={strings.tracker.speed}>
              {latest?.speed_mps != null ? (
                <>
                  {Math.round(latest.speed_mps * 3.6)}
                  <span className="ml-1 text-xs font-normal text-muted-text">{strings.tracker.kmh}</span>
                </>
              ) : (
                "—"
              )}
            </Tile>
          </dl>

          <div className="flex flex-col gap-1 px-1 text-xs text-muted-text">
            <p>
              {strings.tracker.lastSeen}: <span className="tabular-nums text-text">{since(device.last_seen_at, nowMs)}</span>
              {latest?.hdop != null && (
                <>
                  {" · "}
                  {strings.tracker.hdopShort} <span className="tabular-nums text-text">{latest.hdop.toFixed(1)}</span>
                </>
              )}
            </p>
            {accuracy != null && <p>{strings.tracker.accuracyNote}</p>}
          </div>
        </div>
      </div>
    </Card>
  );
}

export function LiveTracker() {
  const [data, setData] = useState<DevicesLiveResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Laptop clock minus server clock, from the latest poll. */
  const [skewMs, setSkewMs] = useState(0);
  const [tick, setTick] = useState(() => Date.now());

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await callFunction<DevicesLiveResponse>("devices-live", { signal });
      setSkewMs(Date.now() - Date.parse(res.server_time));
      setData(res);
      setError(null);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setError(messageFor(err));
    }
  }, []);

  // Poll. A timeout chain rather than setInterval, so a slow response never
  // overlaps the next request. Paused while the tab is hidden.
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;

    const run = async () => {
      if (document.visibilityState === "visible") await load(controller.signal);
      if (!stopped) timer = setTimeout(run, POLL_MS);
    };
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      clearTimeout(timer);
      void run();
    };

    void run();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  // A one-second clock so "12 s ago" counts up between polls.
  useEffect(() => {
    const id = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const nowMs = tick - skewMs;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={strings.tracker.title} description={strings.tracker.description} />

      {error && !data && (
        <Banner action={<Button variant="secondary" onClick={() => void load()}>{strings.common.retry}</Button>}>
          {error}
        </Banner>
      )}
      {error && data && <Banner tone="info">{strings.tracker.refreshFailed}</Banner>}

      {!data && !error && <LoadingState label={strings.common.loading} />}

      {data && data.devices.length === 0 && (
        <EmptyState title={strings.tracker.emptyTitle} body={strings.tracker.emptyBody} />
      )}

      {data?.devices.map((device) => (
        <TrackerCard key={device.id} device={device} nowMs={nowMs} />
      ))}
    </div>
  );
}

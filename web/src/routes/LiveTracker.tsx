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
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs ${STATUS_TONE[status]}`}
    >
      <span
        aria-hidden="true"
        className={`h-1.5 w-1.5 rounded-full bg-current ${status === "live" ? "animate-pulse" : ""}`}
      />
      {STATUS_LABEL[status]}
    </span>
  );
}

function since(iso: string | null, nowMs: number): string {
  if (!iso) return "—";
  return ago(secondsSince(iso, nowMs), strings.tracker.justNow, strings.tracker.agoSuffix);
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 border-b border-hairline py-2.5 last:border-b-0">
      <dt className="text-xs text-muted-text">{label}</dt>
      <dd className="text-sm tabular-nums text-text">{children}</dd>
    </div>
  );
}

function TrackerCard({ device, nowMs }: { device: DeviceLive; nowMs: number }) {
  const status = statusOf(device, nowMs);
  const latest = device.latest;

  // Stable references, so the map only moves when a poll brings new data and
  // not on every one-second clock tick.
  const position = useMemo<LatLng | null>(
    () => (latest ? { lat: latest.lat, lng: latest.lng } : null),
    [latest],
  );
  const trail = useMemo<LatLng[]>(
    () => device.trail.map((p) => ({ lat: p.lat, lng: p.lng })),
    [device.trail],
  );

  return (
    <Card className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-base font-semibold">{device.label}</h2>
          {device.hardware_id && (
            <p className="text-xs text-muted-text">
              {strings.tracker.hardwareId}: <span className="font-mono">{device.hardware_id}</span>
            </p>
          )}
        </div>
        <StatusBadge status={status} />
      </div>

      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_18rem]">
        {position ? (
          <div className="flex flex-col gap-2">
            <LiveMap position={position} trail={trail} className="h-80 md:h-[28rem]" />
            <p className="text-xs text-muted-text">{strings.tracker.trailNote}</p>
          </div>
        ) : (
          <Card elevated className="flex min-h-64 flex-col items-center justify-center gap-2 text-center">
            <p className="text-sm font-medium">{strings.tracker.noFixTitle}</p>
            <p className="max-w-sm text-sm text-muted-text">
              {device.last_seen_at ? strings.tracker.noFixBody : strings.tracker.neverBody}
            </p>
          </Card>
        )}

        <dl className="flex flex-col">
          <Detail label={strings.tracker.lastFix}>
            {latest ? (
              <>
                {since(latest.recorded_at, nowMs)}
                <span className="block text-xs text-muted-text">{dateTime(latest.recorded_at)}</span>
              </>
            ) : (
              "—"
            )}
          </Detail>
          <Detail label={strings.tracker.coordinates}>
            {latest ? (
              <>
                <span className="font-mono">
                  {latest.lat.toFixed(5)}, {latest.lng.toFixed(5)}
                </span>
                <a
                  className="mt-1 block text-xs text-brand-2 underline-offset-2 hover:underline"
                  href={`https://www.google.com/maps/search/?api=1&query=${latest.lat},${latest.lng}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  {strings.tracker.openInMaps}
                </a>
              </>
            ) : (
              "—"
            )}
          </Detail>
          <Detail label={strings.tracker.speed}>
            {latest?.speed_mps != null
              ? `${Math.round(latest.speed_mps * 3.6)} ${strings.tracker.kmh}`
              : "—"}
          </Detail>
          <Detail label={strings.tracker.satellites}>{latest?.satellites ?? "—"}</Detail>
          <Detail label={strings.tracker.hdop}>
            {latest?.hdop != null ? latest.hdop.toFixed(1) : "—"}
          </Detail>
          <Detail label={strings.tracker.lastSeen}>{since(device.last_seen_at, nowMs)}</Detail>
        </dl>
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

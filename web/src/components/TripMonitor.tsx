import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { callFunction } from "../lib/api";
import { strings } from "../strings";
import { ago, dateTime } from "../lib/format";
import { Badge, Button, Card } from "./ui";
import { TripMonitorMap, type MonitorMarker } from "./TripMonitorMap";
import { AlertPopups, unlockAudio, useAlertPopups } from "./AlertPopups";
import {
  buildRoute,
  decodePolyline,
  initialState,
  processFix,
  replay,
  simulateDrive,
  type Fix,
  type MonitorAlert,
  type MonitorState,
} from "../lib/monitor";

/**
 * Live monitoring panel for one trip.
 *
 * There is no server-side link between a trip and a tracker yet, so the
 * supervisor picks the tracker here and the pairing lives in localStorage,
 * along with every fix received since monitoring started. On reload the
 * saved fixes are replayed through the same pipeline, which rebuilds the
 * path and alerts exactly.
 *
 * "Simulate drive" plays a scripted fake drive through the same pipeline in a
 * separate, unsaved demo mode; it never touches the real history.
 */

/** The scripted demo drive is a rehearsal tool: shown only with ?simulate=1. */
const SHOW_SIMULATOR =
  typeof window !== "undefined" && new URLSearchParams(window.location.search).has("simulate");

interface DeviceLive {
  id: string;
  label: string;
  latest: {
    lat: number; lng: number; hdop: number | null; satellites: number | null;
    recorded_at: string;
  } | null;
  trail: Array<{ lat: number; lng: number; recorded_at: string }>;
}

interface DevicesLiveResponse {
  server_time: string;
  devices: DeviceLive[];
}

interface Saved {
  deviceId: string | null;
  startedAt: number;
  fixes: Fix[];
  alerts: MonitorAlert[];
}

export interface MonitorRoute {
  origin_name: string; origin_lat: number; origin_lng: number;
  dest_name: string; dest_lat: number; dest_lng: number;
  encoded_polyline: string;
}

export interface MonitorStop {
  id: string; seq: number; name: string; lat: number; lng: number;
}

const POLL_MS = 5000;
const SIM_TICK_MS = 250;
const LIVE_WITHIN_S = 45;
/** Fixes recorded this long before "Start" still count: the tracker uploads
 *  every few seconds, and it absorbs a little residual clock difference. */
const START_GRACE_MS = 15_000;

const storageKey = (tripId: string) => `hd.monitor.${tripId}`;

function load(tripId: string): Saved | null {
  try {
    const raw = localStorage.getItem(storageKey(tripId));
    if (!raw) return null;
    const saved = JSON.parse(raw) as Saved;
    if (!saved || typeof saved.startedAt !== "number" || !Array.isArray(saved.fixes)) return null;
    // Replay needs recorded_at order.
    saved.fixes = saved.fixes.slice().sort((a, b) => a.t - b.t);
    return saved;
  } catch {
    return null;
  }
}

function save(tripId: string, saved: Saved | null) {
  try {
    if (saved) localStorage.setItem(storageKey(tripId), JSON.stringify(saved));
    else localStorage.removeItem(storageKey(tripId));
  } catch {
    // Storage full or blocked: monitoring still works for this page view.
  }
}

/** Trail + latest from devices-live as fixes, oldest first, one per timestamp. */
function fixesOf(d: DeviceLive): Fix[] {
  const byT = new Map<number, Fix>();
  for (const p of d.trail) {
    const t = Date.parse(p.recorded_at);
    if (!Number.isNaN(t)) byT.set(t, { lat: p.lat, lng: p.lng, t });
  }
  if (d.latest) {
    const t = Date.parse(d.latest.recorded_at);
    if (!Number.isNaN(t)) {
      byT.set(t, { lat: d.latest.lat, lng: d.latest.lng, t, hdop: d.latest.hdop, satellites: d.latest.satellites });
    }
  }
  return [...byT.values()].sort((a, b) => a.t - b.t);
}

export function TripMonitor({
  tripId,
  route,
  stops,
}: {
  tripId: string;
  route: MonitorRoute;
  stops: MonitorStop[];
}) {
  // Keyed on content, not identity: the parent rebuilds these arrays on
  // every render, and a new route would redraw the map and refit the view.
  const routeKey = JSON.stringify(route);
  const stopsKey = JSON.stringify(stops);
  const planned = useMemo(
    () =>
      buildRoute(
        decodePolyline(route.encoded_polyline),
        stops.map((s) => ({ id: s.id, name: s.name, lat: s.lat, lng: s.lng })),
        { lat: route.origin_lat, lng: route.origin_lng },
        { lat: route.dest_lat, lng: route.dest_lng },
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [routeKey, stopsKey],
  );

  const markers = useMemo<MonitorMarker[]>(
    () => [
      { lat: route.origin_lat, lng: route.origin_lng, label: route.origin_name, kind: "origin" },
      ...stops.map((s) => ({ lat: s.lat, lng: s.lng, label: `${s.seq}. ${s.name}`, kind: "stop" as const })),
      { lat: route.dest_lat, lng: route.dest_lng, label: route.dest_name, kind: "destination" },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [routeKey, stopsKey],
  );

  // Real monitoring: saved pairing + fixes, and the state replayed from them.
  const [saved, setSaved] = useState<Saved | null>(() => load(tripId));
  const [live, setLive] = useState<MonitorState>(() => {
    const s = load(tripId);
    return s ? replay(planned, s.fixes) : initialState();
  });
  const savedRef = useRef(saved);
  const liveRef = useRef(live);
  savedRef.current = saved;
  liveRef.current = live;

  const [devices, setDevices] = useState<DeviceLive[]>([]);
  const [devicesLoaded, setDevicesLoaded] = useState(false);
  const [pollError, setPollError] = useState(false);
  const [choice, setChoice] = useState("");
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [, setTick] = useState(0);

  // Demo mode: unsaved, separate from the real history.
  const [demo, setDemo] = useState<MonitorState | null>(null);
  const [simRunning, setSimRunning] = useState(false);
  const simTimer = useRef<number | null>(null);

  const monitoring = Boolean(saved?.deviceId);

  const ingest = useCallback(
    (res: DevicesLiveResponse) => {
      const s = savedRef.current;
      if (!s?.deviceId) return;
      const dev = res.devices.find((d) => d.id === s.deviceId);
      if (!dev) return;
      const lastT = s.fixes.length ? s.fixes[s.fixes.length - 1].t : 0;
      const known = new Set(s.fixes.map((f) => f.t));
      const fresh = fixesOf(dev).filter((f) => f.t > s.startedAt && !known.has(f.t));
      if (fresh.length === 0) return;
      // Usually every new fix is newer than the last one and they are fed
      // straight through. When the tracker uploads a buffered backlog (Wi-Fi
      // dropped), older fixes turn up late: merge them in recorded_at order
      // and replay from the start, which the pipeline makes exact and cheap.
      let st: MonitorState;
      let fixes: Fix[];
      if (fresh[0].t > lastT) {
        st = liveRef.current;
        for (const f of fresh) st = processFix(st, planned, f);
        fixes = [...s.fixes, ...fresh];
      } else {
        fixes = [...s.fixes, ...fresh].sort((a, b) => a.t - b.t);
        st = replay(planned, fixes);
      }
      const next: Saved = { ...s, fixes, alerts: st.alerts };
      savedRef.current = next;
      liveRef.current = st;
      setSaved(next);
      setLive(st);
      save(tripId, next);
    },
    [planned, tripId],
  );

  const poll = useCallback(async () => {
    try {
      const res = await callFunction<DevicesLiveResponse>("devices-live");
      setDevices(res.devices);
      setDevicesLoaded(true);
      setPollError(false);
      const serverMs = Date.parse(res.server_time);
      if (!Number.isNaN(serverMs)) setServerOffsetMs(serverMs - Date.now());
      ingest(res);
    } catch {
      setPollError(true);
      setDevicesLoaded(true);
    }
  }, [ingest]);

  // Load trackers once; poll every 5 s while monitoring (paused when hidden).
  useEffect(() => {
    void poll();
  }, [poll]);
  useEffect(() => {
    if (!monitoring) return;
    const id = window.setInterval(() => {
      if (!document.hidden) void poll();
      setTick((n) => n + 1);
    }, POLL_MS);
    return () => window.clearInterval(id);
  }, [monitoring, poll]);

  useEffect(() => () => {
    if (simTimer.current != null) window.clearInterval(simTimer.current);
  }, []);

  async function start() {
    const deviceId = choice || saved?.deviceId;
    if (!deviceId) return;
    // The cut-off is compared with the tracker's recorded_at (GPS UTC), so
    // take it from the server clock, never the laptop's: a laptop a couple
    // of minutes fast would otherwise drop every real fix. Ask the server
    // right now rather than trusting an offset that may not be loaded yet.
    let nowServer = Date.now() + serverOffsetMs;
    if (!saved) {
      try {
        const res = await callFunction<DevicesLiveResponse>("devices-live");
        const serverMs = Date.parse(res.server_time);
        if (!Number.isNaN(serverMs)) nowServer = serverMs;
      } catch {
        // Fall back to the last known offset.
      }
    }
    const next: Saved = saved
      ? { ...saved, deviceId }
      : { deviceId, startedAt: nowServer - START_GRACE_MS, fixes: [], alerts: [] };
    savedRef.current = next;
    setSaved(next);
    save(tripId, next);
    void poll();
  }

  function stop() {
    if (!saved) return;
    const next = { ...saved, deviceId: null };
    savedRef.current = next;
    setSaved(next);
    save(tripId, next);
  }

  function resetLive() {
    if (!window.confirm(strings.monitor.resetConfirm)) return;
    savedRef.current = null;
    liveRef.current = initialState();
    setSaved(null);
    setLive(liveRef.current);
    save(tripId, null);
  }

  function simulate() {
    if (simTimer.current != null) window.clearInterval(simTimer.current);
    const fixes = simulateDrive(planned, Date.now());
    let i = 0;
    let st = initialState();
    setDemo(st);
    setSimRunning(true);
    simTimer.current = window.setInterval(() => {
      if (i >= fixes.length) {
        if (simTimer.current != null) window.clearInterval(simTimer.current);
        simTimer.current = null;
        setSimRunning(false);
        return;
      }
      st = processFix(st, planned, fixes[i++]);
      setDemo(st);
    }, SIM_TICK_MS);
  }

  function resetDemo() {
    if (simTimer.current != null) window.clearInterval(simTimer.current);
    simTimer.current = null;
    setSimRunning(false);
    setDemo(null);
  }

  const view = demo ?? live;
  const alertsUi = useAlertPopups(view.alerts);
  const device = devices.find((d) => d.id === saved?.deviceId) ?? null;
  const nowMs = Date.now() + serverOffsetMs;

  let trackerStatus: string = strings.monitor.noFix;
  let trackerLive = false;
  if (demo) {
    trackerStatus = strings.monitor.modeDemo;
    trackerLive = simRunning;
  } else if (device?.latest) {
    const age = (nowMs - Date.parse(device.latest.recorded_at)) / 1000;
    trackerLive = age <= LIVE_WITHIN_S;
    trackerStatus = trackerLive
      ? strings.monitor.live
      : `${strings.monitor.lastFix} ${ago(age, strings.monitor.justNow, strings.monitor.agoSuffix)}`;
  }

  const signal =
    view.lastHdop != null || view.lastSats != null
      ? `${view.lastHdop != null ? `HDOP ${view.lastHdop}` : ""}${view.lastHdop != null && view.lastSats != null ? " · " : ""}${view.lastSats != null ? `${view.lastSats} sats` : ""}`
      : "—";

  return (
    <div className="flex flex-col gap-4">
      <AlertPopups popups={alertsUi.popups} dismiss={alertsUi.dismiss} />
      <TripMonitorMap
        routePath={planned.path}
        markers={markers}
        drawn={view.drawn}
        current={view.current}
        className="min-h-72 lg:min-h-[26rem]"
      />

      <div className="grid gap-4 md:grid-cols-2">
        <Card className="flex flex-col gap-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-medium">{strings.monitor.title}</h2>
            {demo ? (
              <Badge tone="accent">{strings.monitor.modeDemo}</Badge>
            ) : monitoring ? (
              <Badge tone="accent">{strings.monitor.modeLive}</Badge>
            ) : null}
          </div>

          {!demo && (
            monitoring ? (
              <div className="flex flex-col gap-3">
                <p className="text-sm text-muted-text">
                  {device?.label ?? saved?.deviceId} · {strings.monitor.since}{" "}
                  {dateTime(new Date(saved?.startedAt ?? 0).toISOString())}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" onClick={stop}>{strings.monitor.stop}</Button>
                  <Button variant="ghost" onClick={resetLive}>{strings.monitor.reset}</Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                <p className="text-sm text-muted-text">{strings.monitor.intro}</p>
                {devicesLoaded && devices.length === 0 ? (
                  <p className="text-sm text-muted-text">{strings.monitor.noTrackers}</p>
                ) : (
                  <label className="flex flex-col gap-1.5 text-sm">
                    <span className="text-muted-text">{strings.monitor.trackerLabel}</span>
                    <select
                      value={choice || saved?.deviceId || ""}
                      onChange={(e) => setChoice(e.target.value)}
                      className="min-h-11 rounded-[var(--radius-token)] border border-edge bg-secondary px-3 text-sm text-text"
                    >
                      <option value="">{strings.monitor.trackerPlaceholder}</option>
                      {devices.map((d) => (
                        <option key={d.id} value={d.id}>{d.label}</option>
                      ))}
                    </select>
                  </label>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button onClick={() => { unlockAudio(); void start(); }} disabled={!(choice || saved?.deviceId)}>{strings.monitor.start}</Button>
                  <Button variant="secondary" onClick={alertsUi.test}>{strings.monitor.testAlert}</Button>
                  {saved && <Button variant="ghost" onClick={resetLive}>{strings.monitor.reset}</Button>}
                </div>
              </div>
            )
          )}

          {pollError && !demo && <p className="text-xs text-gold">{strings.monitor.loadFailed}</p>}

          <dl className="grid grid-cols-3 divide-x divide-edge overflow-hidden rounded-[var(--radius-token)] border border-edge bg-secondary text-center">
            <StatusCell
              label={strings.monitor.statusTracker}
              value={trackerStatus}
              tone={trackerLive ? "text-positive" : "text-text"}
            />
            <StatusCell
              label={strings.monitor.statusRoute}
              value={view.distFromRoute != null ? `${Math.round(view.distFromRoute)} m` : "—"}
              tone={view.offRoute ? "text-gold" : "text-text"}
            />
            <StatusCell label={strings.monitor.statusSignal} value={signal} tone="text-text" />
          </dl>

          {/* Rehearsal tool only: hidden unless the URL has ?simulate=1, so a
              live demo always shows real tracker data. */}
          {(SHOW_SIMULATOR || demo) && (
            <div className="flex flex-col gap-2 border-t border-hairline pt-4">
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" busy={simRunning} busyLabel={strings.monitor.simulating} onClick={simulate}>
                  {strings.monitor.simulate}
                </Button>
                {demo && <Button variant="ghost" onClick={resetDemo}>{strings.monitor.reset}</Button>}
              </div>
              <p className="text-xs text-muted-text">{strings.monitor.simulateHint}</p>
            </div>
          )}
        </Card>

        <Card className="flex flex-col gap-3">
          <h2 className="font-medium">{strings.monitor.alertsTitle}</h2>
          {view.alerts.length === 0 ? (
            <p className="text-sm text-muted-text">{strings.monitor.noAlerts}</p>
          ) : (
            <ul className="flex max-h-[28rem] flex-col gap-2 overflow-y-auto">
              {view.alerts.map((a) => (
                <AlertCard key={a.id} alert={a} />
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

function StatusCell({ label, value, tone }: { label: string; value: string; tone: string }) {
  return (
    <div className="min-w-0 px-2 py-3">
      <dt className="text-[0.7rem] tracking-wide whitespace-nowrap text-muted-text uppercase">{label}</dt>
      <dd className={`mt-0.5 truncate text-sm font-semibold tabular-nums ${tone}`} title={value}>{value}</dd>
    </div>
  );
}

function AlertCard({ alert }: { alert: MonitorAlert }) {
  const warning = alert.severity === "warning";
  return (
    <li
      className={`rounded-[var(--radius-token)] border px-3 py-2.5 ${
        warning ? "border-gold/40 bg-gold/10" : "border-positive/40 bg-positive/10"
      }`}
    >
      <div className="flex items-baseline justify-between gap-2">
        <p className={`text-sm font-medium ${warning ? "text-gold" : "text-positive"}`}>{alert.title}</p>
        <time className="shrink-0 text-xs text-muted-text tabular-nums">
          {new Date(alert.t).toLocaleTimeString()}
        </time>
      </div>
      <p className="mt-0.5 text-xs text-muted-text">{alert.detail}</p>
    </li>
  );
}

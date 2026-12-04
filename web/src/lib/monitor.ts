/**
 * Live trip monitoring: turns a stream of noisy GPS fixes into a clean path
 * and a list of alerts. Pure functions only (no React, no DOM, no Maps API),
 * so the whole pipeline can be replayed from saved fixes after a refresh and
 * reasoned about in isolation.
 *
 * Pipeline per fix: outlier rejection → median smoothing → clean drawn path
 * → alert checks (off route, stopped on road, breaks, arrival).
 */

import { strings } from "../strings";

export interface LatLng {
  lat: number;
  lng: number;
}

/** One GPS fix. `t` is epoch milliseconds (the device's recorded_at). */
export interface Fix extends LatLng {
  t: number;
  hdop?: number | null;
  satellites?: number | null;
}

export interface TimedPoint extends LatLng {
  t: number;
}

export interface PlannedStop extends LatLng {
  id: string;
  name: string;
}

export interface PlannedRoute {
  path: LatLng[];
  /** Cumulative distance in metres to each vertex of `path`. */
  cum: number[];
  length: number;
  stops: Array<PlannedStop & { progress: number }>;
  origin: LatLng;
  dest: LatLng;
}

export type Severity = "warning" | "info";

export interface MonitorAlert {
  id: string;
  t: number;
  severity: Severity;
  title: string;
  detail: string;
}

interface StopTrack {
  dwellMs: number;
  lastInsideT: number | null;
  done: boolean;
}

export interface MonitorState {
  lastAccepted: Fix | null;
  speedRejects: number;
  /** Last few accepted fixes, for the median. */
  recent: Fix[];
  /** Smoothed points from the last two minutes, for the stopped check. */
  smoothed: TimedPoint[];
  /** Accepted raw fixes from the last two minutes, for speed fits. A
   *  least-squares fit on raw fixes is unbiased; the median isn't (it
   *  "sticks" and hides slow movement under 25-40 m of noise). */
  raw: TimedPoint[];
  current: TimedPoint | null;
  /** The cleaned path to draw. */
  drawn: LatLng[];
  lastDrawnProgress: number | null;
  distFromRoute: number | null;
  /** Furthest distance along the planned route reached so far, in metres. */
  progress: number;
  offCount: number;
  offStartT: number | null;
  offRoute: boolean;
  backCount: number;
  /** Centroid of the current stopped-on-road episode, if one is open. */
  stopped: LatLng | null;
  /** Consecutive fixes that looked stopped (alert after STOPPED_CONFIRM). */
  stillRun: number;
  stops: Record<string, StopTrack>;
  arrived: boolean;
  /** Newest first. */
  alerts: MonitorAlert[];
  lastHdop: number | null;
  lastSats: number | null;
}

/* ------------------------------------------------------------- Tunables */

const MAX_SPEED_MPS = 45;
const MAX_HDOP = 20;
/** After this many speed rejections in a row, accept anyway: the tracker
 *  really did move (or the last accepted fix was the bad one). */
const MAX_SPEED_REJECTS = 2;
const MEDIAN_WINDOW = 5;
/** A gap this long means old fixes no longer describe where we are. */
const STALE_GAP_MS = 45_000;
const MIN_DRAW_STEP_M = 15;
const SNAP_M = 40;
const OFF_ROUTE_M = 75;
const BACK_ON_ROUTE_M = 50;
const OFF_ROUTE_POINTS = 3;
const OFF_ROUTE_MIN_MS = 20_000;
const STOPPED_WINDOW_MS = 60_000;
const STOPPED_COVER_MS = 55_000;
const STOPPED_RADIUS_M = 30;
/** A slow walk (or crawling traffic) can stay inside STOPPED_RADIUS_M once
 *  the median has compressed it, so "stopped" also needs the window's
 *  fitted speed to be near zero. Measured on synthetic 25-40 m noise at one
 *  fix per 5 s: standing still fits well under this, walking well over. */
const STOPPED_MAX_MPS = 0.6;
/** Looser, because a 30 s fit is noisier: "not walking briskly". */
const STOPPED_HALF_MAX_MPS = 0.8;
/** Consecutive fixes that must look stopped. One noisy window is common over
 *  a long walk; several in a row much less so. */
const STOPPED_CONFIRM = 2;
const STOPPED_CLEAR_M = 50;
const PLANNED_PLACE_M = 80;
const BREAK_RADIUS_M = 80;
const BREAK_PASSED_M = 150;
const BREAK_MIN_MS = 30_000;
/** Only time spent (nearly) still counts as a break: walking or driving
 *  slowly past a stop can easily spend 30 s+ inside BREAK_RADIUS_M. Judged on
 *  the fitted speed along the route over the last BREAK_SPEED_WINDOW_MS. */
const BREAK_STILL_MPS = 0.6;
const BREAK_SPEED_WINDOW_MS = 40_000;
const ARRIVED_M = 80;
/** Only count progress when near the route, so a detour can't jump it. */
const PROGRESS_NEAR_M = 200;
const PROGRESS_JUMP_M = 100;

/* ------------------------------------------------------------- Geometry */

const EARTH_R = 6_371_000;
const RAD = Math.PI / 180;

/** Haversine distance in metres. */
export function distanceM(a: LatLng, b: LatLng): number {
  const dLat = (b.lat - a.lat) * RAD;
  const dLng = (b.lng - a.lng) * RAD;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Equirectangular projection to metres around `ref`. Accurate to well
 *  under a metre over the few hundred metres these checks care about. */
function toXY(p: LatLng, ref: LatLng): { x: number; y: number } {
  return {
    x: (p.lng - ref.lng) * RAD * EARTH_R * Math.cos(ref.lat * RAD),
    y: (p.lat - ref.lat) * RAD * EARTH_R,
  };
}

function fromXY(x: number, y: number, ref: LatLng): LatLng {
  return {
    lat: ref.lat + y / (RAD * EARTH_R),
    lng: ref.lng + x / (RAD * EARTH_R * Math.cos(ref.lat * RAD)),
  };
}

export interface Projection {
  /** Metres from the point to the nearest point on the route. */
  dist: number;
  /** Metres along the route to that nearest point. */
  progress: number;
  point: LatLng;
}

/** Nearest point on the route polyline (point-to-segment, every segment). */
export function projectOnRoute(route: PlannedRoute, p: LatLng): Projection {
  const { path, cum } = route;
  if (path.length === 0) return { dist: Infinity, progress: 0, point: p };
  if (path.length === 1) return { dist: distanceM(p, path[0]), progress: 0, point: path[0] };

  let best: Projection = { dist: Infinity, progress: 0, point: path[0] };
  for (let i = 0; i < path.length - 1; i++) {
    const a = toXY(path[i], p);
    const b = toXY(path[i + 1], p);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const u = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / len2));
    const cx = a.x + u * dx;
    const cy = a.y + u * dy;
    const d = Math.hypot(cx, cy);
    if (d < best.dist) {
      best = {
        dist: d,
        progress: cum[i] + u * (cum[i + 1] - cum[i]),
        point: fromXY(cx, cy, p),
      };
    }
  }
  return best;
}

/** Point at a given distance along the route. */
export function pointAt(route: PlannedRoute, progress: number): LatLng {
  const { path, cum } = route;
  if (progress <= 0) return path[0];
  if (progress >= route.length) return path[path.length - 1];
  let i = 0;
  while (i < cum.length - 2 && cum[i + 1] < progress) i++;
  const seg = cum[i + 1] - cum[i];
  const u = seg === 0 ? 0 : (progress - cum[i]) / seg;
  return {
    lat: path[i].lat + u * (path[i + 1].lat - path[i].lat),
    lng: path[i].lng + u * (path[i + 1].lng - path[i].lng),
  };
}

/** Decode a Google encoded polyline (precision 5). */
export function decodePolyline(encoded: string): LatLng[] {
  const out: LatLng[] = [];
  let i = 0;
  let lat = 0;
  let lng = 0;
  while (i < encoded.length) {
    for (const axis of [0, 1]) {
      let shift = 0;
      let result = 0;
      let byte: number;
      do {
        byte = encoded.charCodeAt(i++) - 63;
        result |= (byte & 0x1f) << shift;
        shift += 5;
      } while (byte >= 0x20 && i < encoded.length);
      const delta = result & 1 ? ~(result >> 1) : result >> 1;
      if (axis === 0) lat += delta;
      else lng += delta;
    }
    out.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return out;
}

export function buildRoute(
  path: LatLng[],
  stops: PlannedStop[],
  origin: LatLng,
  dest: LatLng,
): PlannedRoute {
  const cum = [0];
  for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + distanceM(path[i - 1], path[i]));
  const route: PlannedRoute = {
    path,
    cum,
    length: cum[cum.length - 1] ?? 0,
    stops: [],
    origin,
    dest,
  };
  route.stops = stops.map((s) => ({ ...s, progress: projectOnRoute(route, s).progress }));
  return route;
}

/** Least-squares slope of values over time, in units per second. */
function slopePerS(ts: number[], vs: number[]): number {
  const n = ts.length;
  if (n < 2) return 0;
  const tm = ts.reduce((a, b) => a + b, 0) / n;
  const vm = vs.reduce((a, b) => a + b, 0) / n;
  let stt = 0;
  let stv = 0;
  for (let i = 0; i < n; i++) {
    stt += (ts[i] - tm) ** 2;
    stv += (ts[i] - tm) * (vs[i] - vm);
  }
  return stt === 0 ? 0 : (stv / stt) * 1000;
}

/** Fitted ground speed (m/s) of a run of timed points. */
function fittedSpeed(pts: TimedPoint[]): number {
  if (pts.length < 2) return 0;
  const ref = pts[0];
  const xy = pts.map((p) => toXY(p, ref));
  const ts = pts.map((p) => p.t);
  return Math.hypot(slopePerS(ts, xy.map((p) => p.x)), slopePerS(ts, xy.map((p) => p.y)));
}

function median(values: number[]): number {
  const s = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/* ------------------------------------------------------------- Pipeline */

export function initialState(): MonitorState {
  return {
    lastAccepted: null,
    speedRejects: 0,
    recent: [],
    smoothed: [],
    raw: [],
    current: null,
    drawn: [],
    lastDrawnProgress: null,
    distFromRoute: null,
    progress: 0,
    offCount: 0,
    offStartT: null,
    offRoute: false,
    backCount: 0,
    stopped: null,
    stillRun: 0,
    stops: {},
    arrived: false,
    alerts: [],
    lastHdop: null,
    lastSats: null,
  };
}

function addAlert(s: MonitorState, kind: string, t: number, severity: Severity, title: string, detail: string) {
  s.alerts = [{ id: `${kind}-${t}`, t, severity, title, detail }, ...s.alerts];
}

/** Feed one fix through the pipeline. Returns a new state; never mutates `prev`. */
export function processFix(prev: MonitorState, route: PlannedRoute, fix: Fix): MonitorState {
  const s: MonitorState = { ...prev };
  if (fix.hdop != null) s.lastHdop = fix.hdop;
  if (fix.satellites != null) s.lastSats = fix.satellites;

  // 1. Outlier rejection.
  if (fix.hdop != null && fix.hdop > MAX_HDOP) return s;
  const last = s.lastAccepted;
  if (last) {
    const dtS = (fix.t - last.t) / 1000;
    if (dtS <= 0) return prev;
    const speed = distanceM(last, fix) / dtS;
    if (speed > MAX_SPEED_MPS && s.speedRejects < MAX_SPEED_REJECTS) {
      s.speedRejects += 1;
      return s;
    }
  }
  s.speedRejects = 0;
  const recentBase = last && fix.t - last.t > STALE_GAP_MS ? [] : s.recent;
  s.recent = [...recentBase, fix].slice(-MEDIAN_WINDOW);
  s.lastAccepted = fix;

  // 2. Smoothing: per-axis median of the last few accepted fixes.
  const sm: TimedPoint = {
    lat: median(s.recent.map((f) => f.lat)),
    lng: median(s.recent.map((f) => f.lng)),
    t: fix.t,
  };
  s.current = sm;
  s.smoothed = [...s.smoothed.filter((p) => p.t >= sm.t - 2 * STOPPED_WINDOW_MS), sm];
  s.raw = [...(s.raw ?? []).filter((p) => p.t >= fix.t - 2 * STOPPED_WINDOW_MS), { lat: fix.lat, lng: fix.lng, t: fix.t }];

  const proj = projectOnRoute(route, sm);
  s.distFromRoute = proj.dist;
  // Progress can't leap further than the tracker could have travelled: on a
  // loop (start next to the end) the nearest segment at the start can be the
  // last one, which would otherwise "pass" every stop and arrive at once.
  const maxAdvance = PROGRESS_JUMP_M + MAX_SPEED_MPS * ((fix.t - (last?.t ?? fix.t)) / 1000);
  if (proj.dist <= PROGRESS_NEAR_M && proj.progress <= s.progress + maxAdvance) {
    s.progress = Math.max(s.progress, proj.progress);
  }

  drawPoint(s, route, sm, proj);
  checkOffRoute(s, proj.dist, sm.t);
  checkStopped(s, route, sm);
  checkBreaks(s, route, sm);
  checkArrival(s, route, sm);
  return s;
}

/** 3. Clean path: skip tiny moves; snap to the road when close to it, and
 *  follow the road's own vertices between two snapped points. */
function drawPoint(s: MonitorState, route: PlannedRoute, sm: LatLng, proj: Projection) {
  const snapped = proj.dist <= SNAP_M;
  const pt = snapped ? proj.point : { lat: sm.lat, lng: sm.lng };
  const lastDrawn = s.drawn[s.drawn.length - 1];
  if (lastDrawn && distanceM(lastDrawn, pt) < MIN_DRAW_STEP_M) return;

  const between: LatLng[] = [];
  const from = s.lastDrawnProgress;
  if (snapped && from != null && proj.progress > from) {
    for (let i = 0; i < route.cum.length; i++) {
      if (route.cum[i] > from && route.cum[i] < proj.progress) between.push(route.path[i]);
    }
  }
  s.drawn = s.drawn.concat(between, [pt]);
  s.lastDrawnProgress = snapped ? proj.progress : null;
}

/** 4. Off route, with hysteresis: out at > 75 m, back at < 50 m. */
function checkOffRoute(s: MonitorState, dist: number, t: number) {
  if (!s.offRoute) {
    if (dist > OFF_ROUTE_M) {
      s.offCount += 1;
      s.offStartT = s.offStartT ?? t;
      if (s.offCount >= OFF_ROUTE_POINTS && t - s.offStartT >= OFF_ROUTE_MIN_MS) {
        s.offRoute = true;
        s.backCount = 0;
        addAlert(s, "off", t, "warning", strings.monitor.offRouteTitle,
          strings.monitor.offRouteDetail(Math.round(dist)));
      }
    } else {
      s.offCount = 0;
      s.offStartT = null;
    }
    return;
  }
  if (dist < BACK_ON_ROUTE_M) {
    s.backCount += 1;
    if (s.backCount >= OFF_ROUTE_POINTS) {
      s.offRoute = false;
      s.offCount = 0;
      s.offStartT = null;
      addAlert(s, "back", t, "info", strings.monitor.backOnRouteTitle, strings.monitor.backOnRouteDetail);
    }
  } else {
    s.backCount = 0;
  }
}

/** 5. Stopped on the road, away from every planned stop and the destination. */
function checkStopped(s: MonitorState, route: PlannedRoute, sm: TimedPoint) {
  if (s.stopped && distanceM(sm, s.stopped) > STOPPED_CLEAR_M) s.stopped = null;
  if (s.stopped) return;
  // Off the route (or heading out there) the off-route alert already says
  // what's wrong, and an out-and-back detour cancels out in the speed fit,
  // which can look like standing still. Only judge "stopped" on the route.
  if (s.offRoute || s.offCount > 0) {
    s.stillRun = 0;
    return;
  }

  const c = stoppedCentroid(s, route, sm);
  s.stillRun = c ? (s.stillRun ?? 0) + 1 : 0;
  if (!c || s.stillRun < STOPPED_CONFIRM) return;

  s.stillRun = 0;
  s.stopped = c;
  addAlert(s, "stopped", sm.t, "warning", strings.monitor.stoppedTitle, strings.monitor.stoppedDetail);
}

/** Centroid of the last minute if it looks like standing still on the road. */
function stoppedCentroid(s: MonitorState, route: PlannedRoute, sm: TimedPoint): LatLng | null {
  const win = s.smoothed.filter((p) => p.t >= sm.t - STOPPED_WINDOW_MS);
  if (win.length < 3 || sm.t - win[0].t < STOPPED_COVER_MS) return null;
  const c = {
    lat: win.reduce((a, p) => a + p.lat, 0) / win.length,
    lng: win.reduce((a, p) => a + p.lng, 0) / win.length,
  };
  if (!win.every((p) => distanceM(p, c) <= STOPPED_RADIUS_M)) return null;
  const rawWin = s.raw.filter((p) => p.t >= sm.t - STOPPED_WINDOW_MS);
  if (fittedSpeed(rawWin) > STOPPED_MAX_MPS) return null;
  // ...and the oldest half of the window must already be still, so a short
  // pause (30 s at a crossing) after walking doesn't pass for a 60 s stop.
  const firstHalf = rawWin.filter((p) => p.t <= sm.t - STOPPED_WINDOW_MS / 2);
  if (firstHalf.length >= 4 && fittedSpeed(firstHalf) > STOPPED_HALF_MAX_MPS) return null;
  // The origin counts as planned too: waiting there before setting off (or
  // while monitoring is being started) is not "stopped on the road".
  const planned = [...route.stops, route.dest, route.origin];
  if (planned.some((p) => distanceM(p, c) <= PLANNED_PLACE_M)) return null;
  return c;
}

/** 6. Breaks: time spent near each planned stop, judged once the driver is
 *  clearly past it along the route. */
function checkBreaks(s: MonitorState, route: PlannedRoute, sm: TimedPoint) {
  if (route.stops.length === 0) return;
  const next: Record<string, StopTrack> = { ...s.stops };
  const atDest = atDestination(s, route, sm);
  let still: boolean | null = null; // computed lazily, only near a stop
  for (const stop of route.stops) {
    const tr: StopTrack = { ...(next[stop.id] ?? { dwellMs: 0, lastInsideT: null, done: false }) };
    if (tr.done) continue;
    const inside = distanceM(sm, stop) <= BREAK_RADIUS_M;
    if (inside) {
      if (still == null) {
        const win = s.raw.filter((p) => p.t >= sm.t - BREAK_SPEED_WINDOW_MS);
        // Speed along the route: walking/driving past moves progress, and
        // sideways GPS wander doesn't count as movement.
        still = win.length >= 5 && Math.abs(slopePerS(
          win.map((p) => p.t),
          win.map((p) => projectOnRoute(route, p).progress),
        )) <= BREAK_STILL_MPS;
      }
      if (still && tr.lastInsideT != null) tr.dwellMs += sm.t - tr.lastInsideT;
      tr.lastInsideT = sm.t;
    } else {
      tr.lastInsideT = null;
    }
    // Judged once clearly past the stop, or on reaching the destination when
    // the stop is too close to the end to ever be "150 m past".
    if (s.progress > stop.progress + BREAK_PASSED_M || (atDest && !inside)) {
      tr.done = true;
      const secs = Math.round(tr.dwellMs / 1000);
      if (tr.dwellMs < BREAK_MIN_MS) {
        addAlert(s, `missed-${stop.id}`, sm.t, "warning",
          strings.monitor.missedBreakTitle(stop.name), strings.monitor.missedBreakDetail(secs));
      } else {
        addAlert(s, `break-${stop.id}`, sm.t, "info",
          strings.monitor.breakTakenTitle(stop.name, secs), strings.monitor.breakTakenDetail);
      }
    }
    next[stop.id] = tr;
  }
  s.stops = next;
}

/** 7. Arrival. */
/** Near the destination, and at least halfway along the route (so a loop
 *  that ends where it started doesn't "arrive" at the start). */
function atDestination(s: MonitorState, route: PlannedRoute, sm: TimedPoint): boolean {
  return distanceM(sm, route.dest) <= ARRIVED_M && s.progress >= route.length / 2;
}

function checkArrival(s: MonitorState, route: PlannedRoute, sm: TimedPoint) {
  if (s.arrived || !atDestination(s, route, sm)) return;
  s.arrived = true;
  addAlert(s, "arrived", sm.t, "info", strings.monitor.arrivedTitle, strings.monitor.arrivedDetail);
}

export function replay(route: PlannedRoute, fixes: Fix[]): MonitorState {
  return fixes.reduce((st, f) => processFix(st, route, f), initialState());
}

/* ------------------------------------------------------- Demo simulator */

const SIM_SPEED_MPS = 15;
const SIM_FINE_STEP_M = 45; // 3 simulated seconds per fix
const SIM_FINE_DT_MS = 3000;
const SIM_JITTER_M = 25;
const SIM_SPIKE_M = 50;
/** Roughly how many fixes the long stretches are split into. */
const SIM_COARSE_FIXES = 150;

function offsetMetres(p: LatLng, dx: number, dy: number): LatLng {
  return fromXY(dx, dy, p);
}

function jittered(p: LatLng, spike: boolean): LatLng {
  const a = Math.random() * 2 * Math.PI;
  const r = Math.sqrt(Math.random()) * SIM_JITTER_M + (spike ? SIM_SPIKE_M : 0);
  return offsetMetres(p, r * Math.cos(a), r * Math.sin(a));
}

/** Unit normal (left of travel) to the route at a given progress, in metres. */
function normalAt(route: PlannedRoute, progress: number): { x: number; y: number } {
  const a = pointAt(route, Math.max(0, progress - 10));
  const b = pointAt(route, Math.min(route.length, progress + 10));
  const d = toXY(b, a);
  const len = Math.hypot(d.x, d.y) || 1;
  return { x: -d.y / len, y: d.x / len };
}

/**
 * A scripted fake drive along the planned route, with realistic noise:
 * drives past the first stop without stopping (missed break), takes a break
 * at any later stops, stops on the road for 75 s away from stops, detours
 * ~150 m off the route and comes back, then arrives. Timestamps are
 * simulated, so a 75 s stop takes only a few real seconds to play.
 */
export function simulateDrive(route: PlannedRoute, startT: number): Fix[] {
  const L = route.length;
  const fixes: Fix[] = [];
  if (L <= 0) return fixes;
  let t = startT;
  let p = 0;

  const emit = (pos: LatLng, fine: boolean) => {
    const spike = fine && Math.random() < 0.05;
    fixes.push({
      ...jittered(pos, spike),
      t,
      hdop: Math.round((0.9 + Math.random() * 1.6) * 10) / 10,
      satellites: 6 + Math.floor(Math.random() * 5),
    });
  };
  const hold = (pos: LatLng, seconds: number) => {
    for (let k = 0; k < seconds / 3; k++) {
      t += SIM_FINE_DT_MS;
      emit(pos, true);
    }
  };
  const fineStep = (lateral = 0) => {
    p = Math.min(L, p + SIM_FINE_STEP_M);
    t += SIM_FINE_DT_MS;
    const base = pointAt(route, p);
    const n = normalAt(route, p);
    emit(lateral ? offsetMetres(base, n.x * lateral, n.y * lateral) : base, true);
  };

  // Pick where the scripted events happen.
  type Ev = { progress: number; kind: "break" | "stopped" | "detour" };
  const events: Ev[] = route.stops.slice(1).map((st) => ({ progress: st.progress, kind: "break" as const }));
  const places = [...route.stops, route.dest, route.origin];
  const pick = (fractions: number[]): number => {
    for (const f of fractions) {
      const prog = f * L;
      const pos = pointAt(route, prog);
      const farFromPlaces = places.every((pl) => distanceM(pl, pos) > 300);
      const farFromEvents = events.every((e) => Math.abs(e.progress - prog) > 700);
      if (farFromPlaces && farFromEvents) return prog;
    }
    return fractions[0] * L;
  };
  events.push({ progress: pick([0.55, 0.5, 0.6, 0.45, 0.65, 0.4, 0.7, 0.35]), kind: "stopped" });
  events.push({ progress: pick([0.8, 0.75, 0.85, 0.7, 0.9, 0.3, 0.25]), kind: "detour" });
  events.sort((a, b) => a.progress - b.progress);

  const coarse = Math.max(SIM_FINE_STEP_M, L / SIM_COARSE_FIXES);
  emit(pointAt(route, 0), false);
  let ei = 0;
  while (p < L - 1) {
    const ev = events[ei];
    const target = ev ? Math.max(ev.progress, p) : L;
    const remaining = target - p;
    // Long strides on the open road; fine 45 m / 3 s steps for the last
    // 500 m before an event, so the smoother has settled when it happens.
    const step = Math.min(remaining > 600 ? Math.min(coarse, remaining - 500) : SIM_FINE_STEP_M, remaining);
    if (step > 0) {
      p += step;
      t += (step / SIM_SPEED_MPS) * 1000;
      emit(pointAt(route, p), step <= SIM_FINE_STEP_M);
    }
    if (ev && p >= target - 0.01) {
      if (ev.kind === "break") hold(pointAt(route, p), 42);
      else if (ev.kind === "stopped") hold(pointAt(route, p), 75);
      else {
        for (const lateral of [50, 100, 150, 150, 150, 150, 150, 150, 150, 150, 150, 100, 50]) fineStep(lateral);
        for (let k = 0; k < 6; k++) fineStep();
      }
      ei++;
    }
  }
  hold(route.dest, 24);
  return fixes;
}

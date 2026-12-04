// Entrypoint. Real infrastructure lives here: the Anthropic Messages API call
// (plain fetch, no SDK, per the dependency-light rule) and the read-only
// database lookups behind each tool. The loop itself is in handler.ts.

import { withHttp } from "../_shared/http.ts";
import { realAuthDeps, serviceClient } from "../_shared/supabase.ts";
import { type AssistantDeps, ClaudeHttpError, type ClaudeResponse, makeHandler } from "./handler.ts";

const DEFAULT_MODEL = "claude-sonnet-5-5";
const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";

/** Models that accept server-side refusal fallbacks with `fallbacks: "default"`. */
const FALLBACK_MODELS = new Set([
  "claude-sonnet-5-5",
  "claude-opus-5-5",
  "claude-opus-5",
  "claude-fable-5-1",
  "claude-fable-5-2",
]);

/** A tracker counts as online if it checked in within this many seconds. */
const ONLINE_WINDOW_S = 120;

// deno-lint-ignore no-explicit-any
type Row = any;

const ageS = (iso: string | null | undefined, now: number) =>
  iso ? Math.max(0, Math.round((now - Date.parse(iso)) / 1000)) : null;

async function callClaude(apiKey: string, body: Record<string, unknown>): Promise<ClaudeResponse> {
  const model = String(body.model);
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-api-key": apiKey,
    "anthropic-version": "2026-10-21",
  };
  const payload: Record<string, unknown> = { ...body };
  if (FALLBACK_MODELS.has(model)) {
    // If a safety classifier declines, the API re-runs the request on its
    // recommended fallback model inside the same call.
    headers["anthropic-beta"] = "server-side-fallback-2026-07-01";
    payload.fallbacks = "default";
  }

  // One retry for rate limits and overload, which are usually momentary.
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(ANTHROPIC_URL, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(90_000),
    });
    if (res.ok) return (await res.json()) as ClaudeResponse;

    const text = await res.text().catch(() => "");
    const retryable = res.status === 429 || res.status === 529 || res.status >= 500;
    if (retryable && attempt === 0) {
      await new Promise((r) => setTimeout(r, 1500));
      continue;
    }
    throw new ClaudeHttpError(res.status, text.slice(0, 500));
  }
}

function tools() {
  const db = serviceClient();

  async function fleetSummary() {
    const now = Date.now();
    const [trips, drivers, devices] = await Promise.all([
      db.from("trips").select("status"),
      db.from("drivers").select("id, active, trips(status)"),
      db.from("devices").select("revoked_at, last_seen_at"),
    ]);
    if (trips.error) throw new Error(trips.error.message);
    if (drivers.error) throw new Error(drivers.error.message);
    if (devices.error) throw new Error(devices.error.message);

    const byStatus: Record<string, number> = { pending: 0, active: 0, completed: 0, cancelled: 0 };
    for (const t of trips.data ?? []) byStatus[t.status] = (byStatus[t.status] ?? 0) + 1;

    let activeDrivers = 0, onRun = 0;
    for (const d of (drivers.data ?? []) as Row[]) {
      if (!d.active) continue;
      activeDrivers++;
      if ((d.trips ?? []).some((t: Row) => t.status === "pending" || t.status === "active")) onRun++;
    }

    const live = ((devices.data ?? []) as Row[]).filter((d) => !d.revoked_at);
    const online = live.filter((d) => (ageS(d.last_seen_at, now) ?? Infinity) <= ONLINE_WINDOW_S);

    return {
      trips_by_status: byStatus,
      live_trips: byStatus.pending + byStatus.active,
      drivers: {
        total: (drivers.data ?? []).length,
        active_accounts: activeDrivers,
        on_a_run: onRun,
        free: activeDrivers - onRun,
      },
      trackers: { total: live.length, online: online.length, online_window_s: ONLINE_WINDOW_S },
    };
  }

  async function listDrivers() {
    const { data, error } = await db
      .from("drivers")
      .select("name, email, active, trips(id, status, routes(origin_name, dest_name))")
      .order("name");
    if (error) throw new Error(error.message);
    return (data ?? []).map((d: Row) => {
      const live = (d.trips ?? []).find((t: Row) => t.status === "pending" || t.status === "active");
      return {
        name: d.name,
        email: d.email,
        active: d.active,
        current_trip: live
          ? {
            id: live.id,
            status: live.status,
            from: live.routes?.origin_name ?? null,
            to: live.routes?.dest_name ?? null,
          }
          : null,
      };
    });
  }

  const TRIP_LIST_SELECT = `
    id, status, created_at, code_sent_at, started_at, completed_at, cancelled_at, consignment_ref,
    drivers(name),
    routes(origin_name, dest_name, distance_m, drive_duration_s, route_stops(id))
  `;

  function compactTrip(t: Row) {
    return {
      id: t.id,
      status: t.status,
      driver: t.drivers?.name ?? null,
      from: t.routes?.origin_name ?? null,
      to: t.routes?.dest_name ?? null,
      consignment_ref: t.consignment_ref ?? null,
      created_at: t.created_at,
      code_sent_at: t.code_sent_at ?? null,
      started_at: t.started_at ?? null,
      completed_at: t.completed_at ?? null,
      cancelled_at: t.cancelled_at ?? null,
      distance_m: t.routes?.distance_m ?? null,
      drive_duration_s: t.routes?.drive_duration_s ?? null,
      break_stops: (t.routes?.route_stops ?? []).length,
    };
  }

  async function listTrips(input: Record<string, unknown>) {
    const limit = Math.min(Math.max(Number(input.limit) || 20, 1), 50);
    let q = db.from("trips").select(TRIP_LIST_SELECT);
    if (typeof input.status === "string") q = q.eq("status", input.status);
    // trip_status enum order is pending, active, completed, cancelled: live first.
    const { data, error } = await q
      .order("status", { ascending: true })
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) throw new Error(error.message);
    return { count: (data ?? []).length, trips: (data ?? []).map(compactTrip) };
  }

  async function getTrip(input: Record<string, unknown>) {
    const now = Date.now();
    let tripId = typeof input.trip_id === "string" ? input.trip_id.trim() : "";
    let otherMatches: unknown[] = [];

    if (!/^[0-9a-f-]{36}$/i.test(tripId)) {
      const query = String(input.query ?? input.trip_id ?? "").trim().toLowerCase();
      if (!query) return { error: "Give a trip_id or a query (driver name, place or consignment ref)." };

      const { data, error } = await db.from("trips").select(TRIP_LIST_SELECT)
        .order("status", { ascending: true })
        .order("created_at", { ascending: false })
        .limit(200);
      if (error) throw new Error(error.message);
      const matches = (data ?? []).filter((t: Row) =>
        [t.drivers?.name, t.routes?.origin_name, t.routes?.dest_name, t.consignment_ref, t.id]
          .some((v) => typeof v === "string" && v.toLowerCase().includes(query))
      );
      if (matches.length === 0) return { found: false, query };
      tripId = matches[0].id;
      otherMatches = matches.slice(1, 6).map(compactTrip);
    }

    const { data: tripRow, error } = await db.from("trips").select(`
      id, status, created_at, code_sent_at, started_at, completed_at, cancelled_at, cancel_reason,
      consignment_ref, consignment_desc, weight_kg, receiver_name, pod_photo_path,
      drivers(name, email, phone),
      routes(origin_name, dest_name, distance_m, drive_duration_s,
             route_stops(id, seq, name, stop_type, planned_minutes))
    `).eq("id", tripId).maybeSingle();
    if (error) throw new Error(error.message);
    const t = tripRow as Row;
    if (!t) return { found: false, trip_id: tripId };

    const [events, lastFix] = await Promise.all([
      db.from("trip_stop_events").select("route_stop_id, arrived_at, resumed_at").eq("trip_id", tripId),
      db.from("track_points").select("lat, lng, speed_mps, recorded_at")
        .eq("trip_id", tripId).order("recorded_at", { ascending: false }).limit(1),
    ]);
    if (events.error) throw new Error(events.error.message);
    if (lastFix.error) throw new Error(lastFix.error.message);

    const ev = new Map(((events.data ?? []) as Row[]).map((e) => [e.route_stop_id, e]));
    const stops = ((t.routes?.route_stops ?? []) as Row[])
      .sort((a, b) => a.seq - b.seq)
      .map((s) => {
        const e = ev.get(s.id);
        return {
          seq: s.seq,
          name: s.name,
          type: s.stop_type,
          planned_minutes: s.planned_minutes,
          arrived_at: e?.arrived_at ?? null,
          resumed_at: e?.resumed_at ?? null,
          actual_minutes: e?.arrived_at && e?.resumed_at
            ? Math.round((Date.parse(e.resumed_at) - Date.parse(e.arrived_at)) / 60000)
            : null,
        };
      });
    const fix = (lastFix.data ?? [])[0] as Row | undefined;

    return {
      found: true,
      trip: {
        id: t.id,
        status: t.status,
        driver: t.drivers ?? null,
        from: t.routes?.origin_name ?? null,
        to: t.routes?.dest_name ?? null,
        distance_m: t.routes?.distance_m ?? null,
        drive_duration_s: t.routes?.drive_duration_s ?? null,
        planned_break_minutes: stops.reduce((n, s) => n + (s.planned_minutes ?? 0), 0),
        consignment: {
          ref: t.consignment_ref ?? null,
          description: t.consignment_desc ?? null,
          weight_kg: t.weight_kg ?? null,
          receiver_name: t.receiver_name ?? null,
        },
        created_at: t.created_at,
        code_sent_at: t.code_sent_at ?? null,
        started_at: t.started_at ?? null,
        completed_at: t.completed_at ?? null,
        cancelled_at: t.cancelled_at ?? null,
        cancel_reason: t.cancel_reason ?? null,
        has_delivery_photo: Boolean(t.pod_photo_path),
        stops,
        latest_phone_fix: fix
          ? {
            lat: fix.lat,
            lng: fix.lng,
            speed_kmh: fix.speed_mps == null ? null : Math.round(fix.speed_mps * 3.6),
            recorded_at: fix.recorded_at,
            age_s: ageS(fix.recorded_at, now),
          }
          : null,
      },
      other_matches: otherMatches,
    };
  }

  async function liveTrackers() {
    const now = Date.now();
    const { data: devices, error } = await db.from("devices")
      .select("id, label, revoked_at, last_seen_at").order("label");
    if (error) throw new Error(error.message);

    return await Promise.all(((devices ?? []) as Row[]).map(async (d) => {
      const { data: pts, error: pErr } = await db.from("device_points")
        .select("lat, lng, speed_mps, heading_deg, hdop, satellites, recorded_at")
        .eq("device_id", d.id).order("recorded_at", { ascending: false }).limit(1);
      if (pErr) throw new Error(pErr.message);
      const p = (pts ?? [])[0] as Row | undefined;
      const seenAge = ageS(d.last_seen_at, now);
      return {
        label: d.label,
        revoked: d.revoked_at !== null,
        last_seen_at: d.last_seen_at ?? null,
        last_seen_age_s: seenAge,
        online: !d.revoked_at && seenAge !== null && seenAge <= ONLINE_WINDOW_S,
        latest_fix: p
          ? {
            lat: p.lat,
            lng: p.lng,
            recorded_at: p.recorded_at,
            age_s: ageS(p.recorded_at, now),
            speed_kmh: p.speed_mps == null ? null : Math.round(p.speed_mps * 3.6 * 10) / 10,
            heading_deg: p.heading_deg ?? null,
            satellites: p.satellites ?? null,
            hdop: p.hdop ?? null,
          }
          : null,
      };
    }));
  }

  return async (name: string, input: Record<string, unknown>): Promise<unknown> => {
    switch (name) {
      case "fleet_summary":
        return await fleetSummary();
      case "list_drivers":
        return await listDrivers();
      case "list_trips":
        return await listTrips(input);
      case "get_trip":
        return await getTrip(input);
      case "live_trackers":
        return await liveTrackers();
      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  };
}

const deps: AssistantDeps = {
  apiKey: () => Deno.env.get("ANTHROPIC_API_KEY")?.trim() || null,
  model: () => Deno.env.get("ANTHROPIC_MODEL")?.trim() || DEFAULT_MODEL,
  callClaude,
  runTool: tools(),
  now: () => new Date(),
};

Deno.serve(withHttp({ methods: ["POST"] }, makeHandler(realAuthDeps(), deps)));

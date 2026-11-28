// POST device-track — a hardware tracker uploads a batch of GPS fixes (PRD D-43).
//
//   Authorization: Bearer <device token>
//   { "fixes": [ { "lat", "lng", "speed_mps", "heading_deg", "accuracy_m",
//                  "hdop", "satellites", "recorded_at" } ] }
//
//   200 { "accepted": n, "rejected": m }
//   400 bad_request    the body is not { fixes: [...] }, or the batch is too big
//   401 unauthorized   no token, unknown token, or a revoked device
//
// The device writes every fix to flash first and deletes it only after a 200,
// retrying until it gets one. So:
//
//   - A retried batch is normal. Each fix is stored once, by the database's
//     unique (device_id, recorded_at) and ON CONFLICT DO NOTHING. A duplicate
//     counts as accepted: it is safely stored, which is what the device needs
//     to know before deleting it.
//   - One bad fix must not cost the other 59. A fix that fails validation is
//     skipped and counted in `rejected`; only a body that is not a batch at
//     all gets a 400, which tells the device to drop it.
//   - An empty batch is a valid call. It authenticates and marks the device as
//     seen, so the hardware can prove its token and connection with no GPS fix.

import { errorResponse, jsonResponse } from "../_shared/errors.ts";
import type { Handler } from "../_shared/http.ts";
import { type DeviceAuthDeps, requireDevice } from "../_shared/deviceAuth.ts";

/** The device sends up to 60. The headroom is for a future catch-up mode, not
 *  an invitation: a batch this size is still one small insert. */
export const MAX_FIXES = 200;

/** GPS modules report 1980 or 2000 before they have a time fix. Anything this
 *  old is a clock that never synced, not a real position. */
const EARLIEST = Date.parse("2020-01-01T00:00:00Z");

/** A device clock this far ahead of ours is wrong, and a future timestamp
 *  would sit at the head of the trail for as long as it stayed in the future. */
const MAX_FUTURE_MS = 5 * 60 * 1000;

/** ISO 8601 with an explicit zone. A zoneless time is ambiguous by hours. */
const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/;

/** One row for device_points. snake_case: it goes straight to Postgres. */
export interface PointRow {
  device_id: string;
  lat: number;
  lng: number;
  speed_mps: number | null;
  heading_deg: number | null;
  accuracy_m: number | null;
  hdop: number | null;
  satellites: number | null;
  recorded_at: string;
}

export interface DeviceTrackDeps extends DeviceAuthDeps {
  /** Record that the device called in, fix or no fix. */
  markSeen(deviceId: string): Promise<void>;
  /** Insert, ignoring rows that already exist for (device_id, recorded_at). */
  insertPoints(rows: PointRow[]): Promise<void>;
  /** Injected so tests can pin "now". */
  now(): number;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** An optional measurement: absent or null is fine, anything else must be a
 *  number inside [min, max]. Returns undefined for "invalid". */
function optional(value: unknown, min: number, max: number): number | null | undefined {
  if (value === undefined || value === null) return null;
  if (!isFiniteNumber(value) || value < min || value > max) return undefined;
  return value;
}

/** Validate one fix. Null means "skip it". */
export function readFix(raw: unknown, deviceId: string, now: number): PointRow | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const fix = raw as Record<string, unknown>;

  const { lat, lng } = fix;
  if (!isFiniteNumber(lat) || lat < -90 || lat > 90) return null;
  if (!isFiniteNumber(lng) || lng < -180 || lng > 180) return null;
  // 0,0 is in the Gulf of Guinea. From a truck in India it means a parser
  // emitted defaults before the module had a fix.
  if (lat === 0 && lng === 0) return null;

  if (typeof fix.recorded_at !== "string" || !ISO_WITH_ZONE.test(fix.recorded_at)) return null;
  const recorded = Date.parse(fix.recorded_at);
  if (Number.isNaN(recorded) || recorded < EARLIEST || recorded > now + MAX_FUTURE_MS) return null;

  const speed = optional(fix.speed_mps, 0, 150); // 540 km/h: no truck, so a parse error
  const heading = optional(fix.heading_deg, 0, 360);
  const accuracy = optional(fix.accuracy_m, 0, 100_000);
  const hdop = optional(fix.hdop, 0, 100);
  const satellites = optional(fix.satellites, 0, 99);
  if (
    speed === undefined || heading === undefined || accuracy === undefined ||
    hdop === undefined || satellites === undefined
  ) return null;
  if (satellites !== null && !Number.isInteger(satellites)) return null;

  return {
    device_id: deviceId,
    lat,
    lng,
    speed_mps: speed,
    heading_deg: heading,
    accuracy_m: accuracy,
    hdop,
    satellites,
    // Normalised, so "…Z" and "…+00:00" for the same instant de-duplicate.
    recorded_at: new Date(recorded).toISOString(),
  };
}

export function makeHandler(deps: DeviceTrackDeps): Handler {
  return async (req: Request): Promise<Response> => {
    // Auth before reading the body (CLAUDE.md rule 7).
    const device = await requireDevice(req, deps);
    if (device instanceof Response) return device;

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return errorResponse("bad_request", "The body must be JSON: { \"fixes\": [ ... ] }.");
    }

    const fixes = (typeof body === "object" && body !== null)
      ? (body as { fixes?: unknown }).fixes
      : undefined;
    if (!Array.isArray(fixes)) {
      return errorResponse("bad_request", "The body must be JSON: { \"fixes\": [ ... ] }.");
    }
    if (fixes.length > MAX_FIXES) {
      return errorResponse(
        "bad_request",
        `Send at most ${MAX_FIXES} fixes per request. Split the batch and try again.`,
      );
    }

    const now = deps.now();
    const rows: PointRow[] = [];
    const seen = new Set<string>();
    let rejected = 0;

    for (const raw of fixes) {
      const row = readFix(raw, device.id, now);
      if (row === null) {
        rejected++;
        continue;
      }
      // Two fixes with one timestamp in a single batch: keep the first. The
      // database would keep the first too, but saying so here is cheaper.
      if (seen.has(row.recorded_at)) continue;
      seen.add(row.recorded_at);
      rows.push(row);
    }

    await deps.markSeen(device.id);
    if (rows.length > 0) await deps.insertPoints(rows);

    return jsonResponse({ accepted: fixes.length - rejected, rejected });
  };
}

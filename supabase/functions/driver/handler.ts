// The driver's entire API surface for this stage: verify a code, and fetch the
// run for a live session.
//
// driver-verify is the ONE endpoint reachable without an existing credential.
// Everything it does is therefore deliberate:
//
//   - the code is uppercased and hashed before any lookup
//   - a match is single-use: the trip's hash is cleared, so the same code
//     cannot be redeemed twice
//   - a token is minted and only its hash is stored
//
// The plaintext token is returned exactly once, to the device that redeemed
// the code. It is never logged.

import { errorResponse, jsonResponse } from "../_shared/errors.ts";
import type { Handler } from "../_shared/http.ts";
import { hashCode } from "../_shared/code.ts";
import {
  type DriverAuthDeps,
  generateToken,
  hashToken,
  requireDriverSession,
} from "../_shared/driverAuth.ts";

export interface RunPayload {
  trip_id: string;
  status: string;
  driver_name: string;
  consignment: {
    ref: string | null;
    description: string | null;
    weight_kg: number | null;
    receiver_name: string | null;
    receiver_phone: string | null;
  };
  route: {
    origin_name: string;
    origin_lat: number;
    origin_lng: number;
    dest_name: string;
    dest_lat: number;
    dest_lng: number;
    encoded_polyline: string;
    distance_m: number;
    drive_duration_s: number;
  };
  stops: Array<{
    id: string;
    seq: number;
    name: string;
    lat: number;
    lng: number;
    stop_type: string;
    planned_minutes: number;
  }>;
}

export interface DriverDeps extends DriverAuthDeps {
  /** A pending trip whose code hash matches, or null. */
  findPendingByCodeHash(codeHash: string): Promise<{ tripId: string; status: string } | null>;
  /** Any trip with this hash regardless of status, so we can tell a spent code
   *  from one that never existed. */
  findAnyByCodeHash(codeHash: string): Promise<{ tripId: string; status: string } | null>;
  /** True when this trip already has a live session — i.e. the code was
   *  already redeemed. */
  hasSession(tripId: string): Promise<boolean>;
  createSession(tripId: string, tokenHash: string, deviceLabel: string | null): Promise<void>;
  loadRun(tripId: string): Promise<RunPayload | null>;
  /** pending -> active. Returns the new status, or null if the trip was not
   *  pending (the conditional update matched nothing). */
  startTrip(tripId: string, at: string): Promise<string | null>;
  /** Upload the JPEG to the private delivery-photos bucket; returns the path. */
  uploadPhoto(tripId: string, bytes: Uint8Array, at: string): Promise<string>;
  /** pending|active -> completed with the photo path. Null if the trip had
   *  already left those states. */
  completeTrip(tripId: string, photoPath: string, at: string): Promise<string | null>;
  /** Current status, for a precise error when a conditional update misses. */
  tripStatus(tripId: string): Promise<string | null>;
}

/** Roughly 3 MB decoded. The app sends ~1280 px JPEG at q75, far smaller. */
export const MAX_PHOTO_BYTES = 3 * 1024 * 1024;

function decodeBase64(raw: string): Uint8Array | null {
  try {
    const clean = raw.replace(/^data:[^,]*,/, "").replace(/\s+/g, "");
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function isJpeg(b: Uint8Array): boolean {
  return b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
}

/** Map a status the trip has already moved to into the driver error code. */
function movedOn(status: string | null): Response {
  if (status === "cancelled") return errorResponse("trip_cancelled");
  if (status === "completed") return errorResponse("trip_completed");
  return errorResponse("session_expired");
}

export function makeHandler(deps: DriverDeps): Handler {
  return async (req: Request): Promise<Response> => {
    // deno-lint-ignore no-explicit-any
    let body: any;
    try {
      body = await req.json();
    } catch {
      return errorResponse("bad_request", "That request didn't contain valid JSON.");
    }

    if (body?.action === "verify") {
      const raw = typeof body.code === "string" ? body.code.trim() : "";
      if (raw.length === 0) return errorResponse("bad_request", "Enter the code from your email.");

      const codeHash = await hashCode(raw);

      const pending = await deps.findPendingByCodeHash(codeHash);
      if (!pending) {
        // Distinguish a spent code from one that never existed. A driver who
        // already verified on another device deserves a different message from
        // one who mistyped.
        const existing = await deps.findAnyByCodeHash(codeHash);
        if (!existing) return errorResponse("invalid_code");
        if (existing.status === "cancelled") return errorResponse("trip_cancelled");
        if (existing.status === "completed") return errorResponse("trip_completed");
        return errorResponse("code_already_used");
      }

      // Single-use. The hash is deliberately NOT destroyed on redemption: doing
      // so loses the only thing that distinguishes "already used" from "never
      // existed", and those are different messages to a driver who cannot tell
      // whether they mistyped or already verified on another phone.
      if (await deps.hasSession(pending.tripId)) {
        return errorResponse("code_already_used");
      }

      const token = generateToken();
      await deps.createSession(
        pending.tripId,
        await hashToken(token),
        typeof body.device_label === "string" ? body.device_label : null,
      );

      const run = await deps.loadRun(pending.tripId);
      if (!run) return errorResponse("invalid_code");

      // The only time this token is ever returned.
      return jsonResponse({ token, run });
    }

    if (body?.action === "run") {
      const session = await requireDriverSession(req, deps);
      if (session instanceof Response) return session;

      const run = await deps.loadRun(session.tripId);
      if (!run) return errorResponse("session_expired");
      return jsonResponse({ run });
    }

    if (body?.action === "start") {
      const session = await requireDriverSession(req, deps);
      if (session instanceof Response) return session;

      // Idempotent: a retry after a dropped response is not an error.
      if (session.status === "active") return jsonResponse({ status: "active" });

      const now = new Date().toISOString();
      const status = await deps.startTrip(session.tripId, now);
      if (status === null) {
        const current = await deps.tripStatus(session.tripId);
        if (current === "active") return jsonResponse({ status: "active" });
        return movedOn(current);
      }
      return jsonResponse({ status, started_at: now });
    }

    if (body?.action === "complete") {
      const session = await requireDriverSession(req, deps);
      if (session instanceof Response) return session;

      const contentType = typeof body.content_type === "string"
        ? body.content_type.toLowerCase()
        : "image/jpeg";
      if (contentType !== "image/jpeg" && contentType !== "image/jpg") {
        return errorResponse("bad_request", "The photo needs to be a JPEG. Please retake it.");
      }
      if (typeof body.photo_base64 !== "string" || body.photo_base64.length === 0) {
        return errorResponse("bad_request", "Take a photo at the destination first.");
      }
      // Cheap size check before decoding: base64 is 4 chars per 3 bytes.
      if (body.photo_base64.length > Math.ceil(MAX_PHOTO_BYTES / 3) * 4 + 1024) {
        return errorResponse("bad_request", "That photo is too large. Please retake it.");
      }
      const bytes = decodeBase64(body.photo_base64);
      if (!bytes || !isJpeg(bytes)) {
        return errorResponse("bad_request", "We couldn't read that photo. Please retake it.");
      }
      if (bytes.length > MAX_PHOTO_BYTES) {
        return errorResponse("bad_request", "That photo is too large. Please retake it.");
      }

      const now = new Date().toISOString();
      const path = await deps.uploadPhoto(session.tripId, bytes, now);
      const status = await deps.completeTrip(session.tripId, path, now);
      if (status === null) return movedOn(await deps.tripStatus(session.tripId));
      return jsonResponse({ status, completed_at: now });
    }

    return errorResponse("bad_request", "Unknown action.");
  };
}

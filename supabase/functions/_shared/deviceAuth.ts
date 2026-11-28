// The tracker gate (PRD D-42).
//
// A hardware tracker has no user, no code and no session. It holds one long
// random bearer token, generated on the device side, and we store only its
// SHA-256 hash. The token travels in `Authorization: Bearer`, which is why
// device-track runs with the platform's JWT check off: the gateway would
// otherwise reject an opaque token as "Invalid JWT" before this code ran.
// That is safe for the same reason it is for admin-me — this gate runs first,
// before any read of the request body.
//
// Every failure is `unauthorized`: no token, unknown token, revoked device.
// Telling them apart would only help someone probing for valid tokens.

import { bearerToken } from "./auth.ts";
import { hashToken } from "./driverAuth.ts";
import { errorResponse } from "./errors.ts";

export interface DeviceRecord {
  id: string;
  label: string;
  revokedAt: string | null;
}

export interface DeviceAuthDeps {
  /** Resolve a token hash to its device, or null if no device holds it. */
  findDevice(tokenHash: string): Promise<DeviceRecord | null>;
}

export async function requireDevice(
  req: Request,
  deps: DeviceAuthDeps,
): Promise<DeviceRecord | Response> {
  const token = bearerToken(req);
  // No usable header: return before the lookup, so the request does no work.
  if (token === null) return errorResponse("unauthorized");

  const device = await deps.findDevice(await hashToken(token));
  if (device === null || device.revokedAt !== null) return errorResponse("unauthorized");

  return device;
}

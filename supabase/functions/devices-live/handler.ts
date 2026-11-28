// GET devices-live — where is every tracker right now? (PRD D-44)
//
// The Live tracker page polls this every few seconds. Polling, not Realtime:
// device_points has RLS on with zero policies, so postgres_changes cannot
// reach the browser, and opening a policy for it is not ours to do without a
// ticket (CLAUDE.md rule 2). One small read every 5 s for a handful of
// devices costs nothing.
//
// `server_time` comes back with the data so the page can say "12 s ago"
// against our clock rather than the supervisor's laptop clock.

import { type AuthDeps, requireAdmin } from "../_shared/auth.ts";
import { jsonResponse } from "../_shared/errors.ts";
import type { Handler } from "../_shared/http.ts";

/** About ten minutes of trail at one fix per 5 s. */
export const TRAIL_POINTS = 120;

export interface LivePoint {
  lat: number;
  lng: number;
  speed_mps: number | null;
  heading_deg: number | null;
  hdop: number | null;
  satellites: number | null;
  recorded_at: string;
  received_at: string;
}

/** One tracker as the page sees it. snake_case on the wire. */
export interface DeviceLiveBody {
  id: string;
  label: string;
  hardware_id: string | null;
  revoked: boolean;
  /** Last authenticated call, fix or no fix. Null if it has never called. */
  last_seen_at: string | null;
  /** Newest fix by recorded_at, or null if none has ever arrived. */
  latest: LivePoint | null;
  /** Oldest first, ending at `latest`. */
  trail: Array<{ lat: number; lng: number; recorded_at: string }>;
}

export interface DevicesLiveBody {
  server_time: string;
  devices: DeviceLiveBody[];
}

export interface DevicesLiveDeps {
  listDevices(trailPoints: number): Promise<DeviceLiveBody[]>;
  now(): number;
}

export function makeHandler(auth: AuthDeps, deps: DevicesLiveDeps): Handler {
  return async (req: Request): Promise<Response> => {
    const supervisor = await requireAdmin(req, auth);
    if (supervisor instanceof Response) return supervisor;

    const body: DevicesLiveBody = {
      server_time: new Date(deps.now()).toISOString(),
      devices: await deps.listDevices(TRAIL_POINTS),
    };
    return jsonResponse(body);
  };
}

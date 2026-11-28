// Entrypoint. Real infrastructure lives here; the logic is in handler.ts so the
// suite runs with no project and no network.

import { withHttp } from "../_shared/http.ts";
import { realAuthDeps, serviceClient } from "../_shared/supabase.ts";
import { type DeviceLiveBody, type DevicesLiveDeps, type LivePoint, makeHandler } from "./handler.ts";

const POINT = "lat, lng, speed_mps, heading_deg, hdop, satellites, recorded_at, received_at";

function deps(): DevicesLiveDeps {
  const db = serviceClient();

  return {
    async listDevices(trailPoints: number): Promise<DeviceLiveBody[]> {
      const { data: devices, error } = await db
        .from("devices")
        .select("id, label, hardware_id, revoked_at, last_seen_at")
        .order("label");
      if (error) throw new Error(`devices list failed: ${error.message}`);

      // One query per device. There are a handful of trackers, and a per-device
      // "latest N" is a backwards scan of the (device_id, recorded_at) index.
      return await Promise.all((devices ?? []).map(async (d) => {
        const { data: points, error: pErr } = await db
          .from("device_points")
          .select(POINT)
          .eq("device_id", d.id)
          .order("recorded_at", { ascending: false })
          .limit(trailPoints);
        if (pErr) throw new Error(`device_points read failed: ${pErr.message}`);

        const newestFirst = (points ?? []) as LivePoint[];
        return {
          id: d.id as string,
          label: d.label as string,
          hardware_id: (d.hardware_id as string | null) ?? null,
          revoked: d.revoked_at !== null,
          last_seen_at: (d.last_seen_at as string | null) ?? null,
          latest: newestFirst[0] ?? null,
          trail: newestFirst
            .map((p) => ({ lat: p.lat, lng: p.lng, recorded_at: p.recorded_at }))
            .reverse(),
        };
      }));
    },

    now: () => Date.now(),
  };
}

Deno.serve(withHttp({ methods: ["GET"] }, makeHandler(realAuthDeps(), deps())));

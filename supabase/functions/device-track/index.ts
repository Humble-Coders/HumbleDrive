// Entrypoint. Real infrastructure lives here; the logic is in handler.ts so the
// suite runs with no project and no network.

import { withHttp } from "../_shared/http.ts";
import { serviceClient } from "../_shared/supabase.ts";
import { type DeviceTrackDeps, makeHandler, type PointRow } from "./handler.ts";

function deps(): DeviceTrackDeps {
  const db = serviceClient();

  return {
    async findDevice(tokenHash: string) {
      const { data, error } = await db
        .from("devices")
        .select("id, label, revoked_at")
        .eq("token_hash", tokenHash)
        .maybeSingle();
      // A failed read is not "unknown device": surface it as internal_error, so
      // the tracker retries instead of stopping uploads on a false 401.
      if (error) throw new Error(`devices lookup failed: ${error.message}`);
      if (!data) return null;
      return {
        id: data.id as string,
        label: data.label as string,
        revokedAt: (data.revoked_at as string | null) ?? null,
      };
    },

    async markSeen(deviceId: string) {
      const { error } = await db
        .from("devices")
        .update({ last_seen_at: new Date().toISOString() })
        .eq("id", deviceId);
      if (error) throw new Error(`devices last_seen update failed: ${error.message}`);
    },

    async insertPoints(rows: PointRow[]) {
      const { error } = await db
        .from("device_points")
        .upsert(rows, { onConflict: "device_id,recorded_at", ignoreDuplicates: true });
      if (error) throw new Error(`device_points insert failed: ${error.message}`);
    },

    now: () => Date.now(),
  };
}

Deno.serve(withHttp({ methods: ["POST"] }, makeHandler(deps())));

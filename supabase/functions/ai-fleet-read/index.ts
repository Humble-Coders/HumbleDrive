
import { withHttp } from "../_shared/http.ts";
import { realAuthDeps, serviceClient } from "../_shared/supabase.ts";

import {
  type DriverReadDeps,
  type DriverSummary,
  makeHandler,
} from "./handler.ts";

function deps(): DriverReadDeps {
  const db = serviceClient();

  return {
    async list() {
      const { data, error } = await db
        .from("drivers")
        .select(
          "id, name, active, trips(id, status, routes(dest_name))"
        )
        .order("name");

      if (error) {
        throw new Error(`AI driver read failed: ${error.message}`);
      }

      return (data ?? []).map((row): DriverSummary => {
        const trips = (row.trips ?? []) as Array<{
          id: string;
          status: string;
          routes: { dest_name?: string } | null;
        }>;

        const liveTrip = trips.find(
          (trip) =>
            trip.status === "pending" ||
            trip.status === "active"
        );

        return {
          id: row.id,
          name: row.name,
          active: row.active,
          current_trip: liveTrip
            ? {
                id: liveTrip.id,
                status: liveTrip.status,
                dest_name: liveTrip.routes?.dest_name ?? "",
              }
            : null,
        };
      });
    },
  };
}

Deno.serve(
  withHttp(
    { methods: ["POST"] },
    makeHandler(realAuthDeps(), deps())
  )
);

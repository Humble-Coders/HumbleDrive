
import { type AuthDeps, requireAdmin } from "../_shared/auth.ts";
import { jsonResponse } from "../_shared/errors.ts";
import type { Handler } from "../_shared/http.ts";

export interface DriverSummary {
  id: string;
  name: string;
  active: boolean;
  current_trip: {
    id: string;
    status: string;
    dest_name: string;
  } | null;
}

export interface DriverReadDeps {
  list(): Promise<DriverSummary[]>;
}

export function makeHandler(
  auth: AuthDeps,
  db: DriverReadDeps
): Handler {
  return async (req: Request): Promise<Response> => {
    const supervisor = await requireAdmin(req, auth);

    if (supervisor instanceof Response) {
      return supervisor;
    }

    const drivers = await db.list();

    return jsonResponse({ drivers });
  };
}

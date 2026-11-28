// Tests the deployed composition — withHttp around the handler — with fakes.

import { assertEquals } from "@std/assert";
import { withHttp } from "../_shared/http.ts";
import type { AuthDeps } from "../_shared/auth.ts";
import { type DeviceLiveBody, type DevicesLiveDeps, makeHandler, TRAIL_POINTS } from "./handler.ts";

const NOW = Date.parse("2026-11-28T13:20:00Z");

const TRACKER: DeviceLiveBody = {
  id: "55555555-5555-4555-8555-555555555555",
  label: "ESP32 tracker 1",
  hardware_id: "20:9b:a9:75:1e:6c",
  revoked: false,
  last_seen_at: "2026-11-28T13:19:55Z",
  latest: {
    lat: 30.9,
    lng: 75.85,
    speed_mps: 0,
    heading_deg: null,
    hdop: 1.2,
    satellites: 7,
    recorded_at: "2026-11-28T13:19:50Z",
    received_at: "2026-11-28T13:19:55Z",
  },
  trail: [{ lat: 30.9, lng: 75.85, recorded_at: "2026-11-28T13:19:50Z" }],
};

function setUp(
  auth: Partial<AuthDeps> = {},
): { endpoint: (r: Request) => Response | Promise<Response>; calls: number[] } {
  const calls: number[] = [];
  const authDeps: AuthDeps = {
    getUserId: () => Promise.resolve("11111111-1111-4111-8111-111111111111"),
    getAdmin: () => Promise.resolve({ name: "Sharnya", active: true }),
    ...auth,
  };
  const deps: DevicesLiveDeps = {
    listDevices(n) {
      calls.push(n);
      return Promise.resolve([TRACKER]);
    },
    now: () => NOW,
  };
  return { endpoint: withHttp({ methods: ["GET"] }, makeHandler(authDeps, deps)), calls };
}

function get(auth = true): Request {
  return new Request("https://example.test/devices-live", {
    method: "GET",
    headers: auth ? { Authorization: "Bearer valid.jwt.here" } : {},
  });
}

Deno.test("a supervisor gets every device with server time", async () => {
  const { endpoint, calls } = setUp();
  const res = await endpoint(get());
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { server_time: "2026-11-28T13:20:00.000Z", devices: [TRACKER] });
  assertEquals(calls, [TRAIL_POINTS]);
});

Deno.test("no token is 401 and reads nothing", async () => {
  const { endpoint, calls } = setUp();
  const res = await endpoint(get(false));
  assertEquals(res.status, 401);
  assertEquals(calls.length, 0);
});

Deno.test("a signed-in non-supervisor is 403 and reads nothing", async () => {
  const { endpoint, calls } = setUp({ getAdmin: () => Promise.resolve(null) });
  const res = await endpoint(get());
  assertEquals(res.status, 403);
  assertEquals((await res.json()).error, "not_admin");
  assertEquals(calls.length, 0);
});

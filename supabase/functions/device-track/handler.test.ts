// Tests the deployed composition — withHttp around the handler — with fake
// infrastructure. The device token below is a test value, not a real one.

import { assertEquals } from "@std/assert";
import { withHttp } from "../_shared/http.ts";
import { hashToken } from "../_shared/driverAuth.ts";
import { type DeviceTrackDeps, makeHandler, MAX_FIXES, type PointRow } from "./handler.ts";

const TOKEN = "test-device-token-0123456789abcdef";
const DEVICE = "55555555-5555-4555-8555-555555555555";
const NOW = Date.parse("2026-11-28T13:20:00Z");

interface Fake {
  deps: DeviceTrackDeps;
  inserted: PointRow[][];
  seen: string[];
  lookups: number;
}

async function fake(over: { revoked?: boolean } = {}): Promise<Fake> {
  const validHash = await hashToken(TOKEN);
  const state: Fake = {
    inserted: [],
    seen: [],
    lookups: 0,
    deps: undefined as unknown as DeviceTrackDeps,
  };
  state.deps = {
    findDevice(tokenHash) {
      state.lookups++;
      if (tokenHash !== validHash) return Promise.resolve(null);
      return Promise.resolve({
        id: DEVICE,
        label: "Test tracker",
        revokedAt: over.revoked ? "2026-11-01T00:00:00Z" : null,
      });
    },
    markSeen(id) {
      state.seen.push(id);
      return Promise.resolve();
    },
    insertPoints(rows) {
      state.inserted.push(rows);
      return Promise.resolve();
    },
    now: () => NOW,
  };
  return state;
}

function post(body: unknown, auth: string | null = `Bearer ${TOKEN}`): Request {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (auth) headers["Authorization"] = auth;
  return new Request("https://example.test/device-track", {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function fix(over: Record<string, unknown> = {}) {
  return {
    lat: 30.9010,
    lng: 75.8573,
    speed_mps: 12.5,
    heading_deg: 270.4,
    accuracy_m: null,
    hdop: 1.1,
    satellites: 8,
    recorded_at: "2026-11-28T13:17:36Z",
    ...over,
  };
}

function endpoint(deps: DeviceTrackDeps) {
  return withHttp({ methods: ["POST"] }, makeHandler(deps));
}

// ------------------------------------------------------------------- auth

Deno.test("no Authorization header is 401 and does no lookup", async () => {
  const f = await fake();
  const res = await endpoint(f.deps)(post({ fixes: [fix()] }, null));
  assertEquals(res.status, 401);
  assertEquals((await res.json()).error, "unauthorized");
  assertEquals(f.lookups, 0);
});

Deno.test("an unknown token is 401 and stores nothing", async () => {
  const f = await fake();
  const res = await endpoint(f.deps)(post({ fixes: [fix()] }, "Bearer wrong-token"));
  assertEquals(res.status, 401);
  assertEquals(f.inserted.length, 0);
  assertEquals(f.seen.length, 0);
});

Deno.test("a revoked device is 401", async () => {
  const f = await fake({ revoked: true });
  const res = await endpoint(f.deps)(post({ fixes: [fix()] }));
  assertEquals(res.status, 401);
  assertEquals(f.inserted.length, 0);
});

Deno.test("auth is checked before the body is read: a bad body without a token is 401", async () => {
  const f = await fake();
  const res = await endpoint(f.deps)(post("not json", null));
  assertEquals(res.status, 401);
});

// ---------------------------------------------------------------- success

Deno.test("a valid batch is stored and acknowledged", async () => {
  const f = await fake();
  const res = await endpoint(f.deps)(post({
    fixes: [fix(), fix({ recorded_at: "2026-11-28T13:17:41Z" })],
  }));
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { accepted: 2, rejected: 0 });
  assertEquals(f.inserted.length, 1);
  assertEquals(f.inserted[0].length, 2);
  assertEquals(f.inserted[0][0].device_id, DEVICE);
  assertEquals(f.inserted[0][0].recorded_at, "2026-11-28T13:17:36.000Z");
  assertEquals(f.seen, [DEVICE]);
});

Deno.test("an empty batch is 200, marks the device seen, and inserts nothing", async () => {
  const f = await fake();
  const res = await endpoint(f.deps)(post({ fixes: [] }));
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { accepted: 0, rejected: 0 });
  assertEquals(f.inserted.length, 0);
  assertEquals(f.seen, [DEVICE]);
});

Deno.test("the same instant in two spellings is sent to the database once", async () => {
  const f = await fake();
  const res = await endpoint(f.deps)(post({
    fixes: [fix(), fix({ recorded_at: "2026-11-28T13:17:36+00:00" })],
  }));
  assertEquals(await res.json(), { accepted: 2, rejected: 0 });
  assertEquals(f.inserted[0].length, 1);
});

Deno.test("optional measurements may be missing or null", async () => {
  const f = await fake();
  const res = await endpoint(f.deps)(post({
    fixes: [{ lat: 30.9, lng: 75.8, recorded_at: "2026-11-28T13:17:36Z", hdop: null }],
  }));
  assertEquals(await res.json(), { accepted: 1, rejected: 0 });
  assertEquals(f.inserted[0][0].speed_mps, null);
  assertEquals(f.inserted[0][0].satellites, null);
});

// ------------------------------------------------------- one bad fix, not all

Deno.test("invalid fixes are skipped and counted; the good ones are still stored", async () => {
  const f = await fake();
  const bad = [
    fix({ lat: 95 }),
    fix({ lng: "75.8" }),
    fix({ lat: 0, lng: 0 }),
    fix({ recorded_at: "2026-11-28 13:17:36" }), // no zone
    fix({ recorded_at: "1980-01-06T00:00:00Z" }), // GPS default date
    fix({ recorded_at: "2026-11-28T14:00:00Z" }), // 40 min in the future
    fix({ speed_mps: -1 }),
    fix({ satellites: 7.5 }),
    "not an object",
  ];
  const res = await endpoint(f.deps)(post({ fixes: [fix(), ...bad] }));
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { accepted: 1, rejected: bad.length });
  assertEquals(f.inserted[0].length, 1);
});

Deno.test("a batch where every fix is invalid inserts nothing but is still 200", async () => {
  const f = await fake();
  const res = await endpoint(f.deps)(post({ fixes: [fix({ lat: 200 })] }));
  assertEquals(await res.json(), { accepted: 0, rejected: 1 });
  assertEquals(f.inserted.length, 0);
});

// ------------------------------------------------------------- bad bodies

Deno.test("a body that is not JSON is 400", async () => {
  const f = await fake();
  const res = await endpoint(f.deps)(post("not json"));
  assertEquals(res.status, 400);
  assertEquals((await res.json()).error, "bad_request");
});

Deno.test("a body without a fixes array is 400", async () => {
  const f = await fake();
  for (const body of [{}, { fixes: "x" }, [fix()], null]) {
    const res = await endpoint(f.deps)(post(body));
    assertEquals(res.status, 400);
  }
  assertEquals(f.inserted.length, 0);
});

Deno.test("a batch over the limit is 400", async () => {
  const f = await fake();
  const fixes = Array.from({ length: MAX_FIXES + 1 }, (_, i) =>
    fix({ recorded_at: new Date(NOW - (i + 1) * 5000).toISOString() }));
  const res = await endpoint(f.deps)(post({ fixes }));
  assertEquals(res.status, 400);
  assertEquals(f.inserted.length, 0);
});

Deno.test("GET is refused with bad_request", async () => {
  const f = await fake();
  const res = await endpoint(f.deps)(
    new Request("https://example.test/device-track", {
      method: "GET",
      headers: { Authorization: `Bearer ${TOKEN}` },
    }),
  );
  assertEquals(res.status, 400);
});

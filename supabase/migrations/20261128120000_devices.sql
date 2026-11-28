-- Hardware GPS trackers (PRD D-41 to D-44).
--
-- A tracker is a box in the truck, not a person, so it gets its own table and
-- its own credential instead of borrowing a driver session. Its fixes are kept
-- whether or not a trip is running: "start trip" (ticket 10) does not exist
-- yet, track_points.trip_id is NOT NULL, and a supervisor still needs to see
-- where the hardware is. Linking a device to a trip's track_points comes later.

-- ---------------------------------------------------------------- devices
-- The credential is a long random bearer token generated on the device side.
-- Only its SHA-256 hash is stored, exactly like driver session tokens: a
-- leaked row cannot be replayed. Revoking sets revoked_at; rows are never
-- deleted, so a revoked device's history stays readable.

create table devices (
  id           uuid primary key default gen_random_uuid(),
  label        text not null check (length(btrim(label)) > 0),
  -- The Wi-Fi MAC, lowercase. Optional: identification only, never auth.
  hardware_id  text unique check (hardware_id is null or hardware_id = lower(btrim(hardware_id))),
  token_hash   text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  revoked_at   timestamptz,
  -- Bumped on every authenticated request, including an empty batch, so the
  -- dashboard can say "connected, waiting for GPS" when there is no fix yet.
  last_seen_at timestamptz,
  created_at   timestamptz not null default now()
);

-- ---------------------------------------------------------- device_points
-- Same two clocks as track_points: recorded_at is GPS time when the fix was
-- taken, received_at is server time when it arrived. A tracker buffers to
-- flash while offline, so they can be hours apart. Order by recorded_at.
--
-- unique (device_id, recorded_at) is the de-duplication. The device retries a
-- batch until it hears 200, so the same fix can arrive more than once; the
-- endpoint inserts with ON CONFLICT DO NOTHING and the database guarantees one
-- row per fix (CLAUDE.md rule 1).

create table device_points (
  id          bigint generated always as identity primary key,
  device_id   uuid not null references devices (id) on delete cascade,
  lat         double precision not null check (lat between -90 and 90),
  lng         double precision not null check (lng between -180 and 180),
  speed_mps   real check (speed_mps is null or speed_mps >= 0),
  heading_deg real check (heading_deg is null or (heading_deg >= 0 and heading_deg <= 360)),
  accuracy_m  real check (accuracy_m is null or accuracy_m >= 0),
  hdop        real check (hdop is null or hdop >= 0),
  satellites  smallint check (satellites is null or satellites >= 0),
  recorded_at timestamptz not null,
  received_at timestamptz not null default now(),
  unique (device_id, recorded_at)
);

-- The unique constraint's index already serves "latest N points for a device"
-- when scanned backwards, so no second index is needed.

-- -------------------------------------------------------------------- RLS
-- Same lockout as every other table (CLAUDE.md rule 2): on, zero policies,
-- and table privileges revoked so a future accidental policy opens nothing.
-- Only Edge Functions holding the secret key reach these rows.

alter table devices       enable row level security;
alter table device_points enable row level security;

revoke all on devices, device_points from anon, authenticated;

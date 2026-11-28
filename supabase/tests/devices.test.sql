-- Humble Drive — device constraint tests (PRD D-41 to D-44)
--
-- Proves the DATABASE enforces the tracker invariants, not that device-track
-- remembers to (CLAUDE.md rule 1). Rolled back at the end: nothing survives.
--
--   psql "$SUPABASE_DB_URL" -f supabase/tests/devices.test.sql

set search_path = extensions, public;

begin;
select plan(13);

insert into devices (id, label, hardware_id, token_hash)
values ('55555555-5555-5555-5555-555555555555', 'Test tracker', 'aa:bb:cc:dd:ee:ff',
        repeat('a', 64));

-- devices ----------------------------------------------------------------
select throws_ok(
  $$insert into devices (label, token_hash) values ('X', 'not-a-hash')$$,
  '23514', null, 'a token hash that is not 64 hex chars is rejected');

select throws_ok(
  $$insert into devices (label, token_hash) values ('X', repeat('a', 64))$$,
  '23505', null, 'two devices cannot share a token hash');

select throws_ok(
  $$insert into devices (label, hardware_id, token_hash) values ('X', 'AA:BB:CC:DD:EE:01', repeat('b', 64))$$,
  '23514', null, 'an uppercase hardware id is rejected');

select throws_ok(
  $$insert into devices (label, token_hash) values ('  ', repeat('c', 64))$$,
  '23514', null, 'a blank label is rejected');

-- device_points ------------------------------------------------------------
select lives_ok(
  $$insert into device_points (device_id, lat, lng, recorded_at)
    values ('55555555-5555-5555-5555-555555555555', 30.9, 75.85, '2026-11-28T13:17:36Z')$$,
  'a valid fix is accepted');

select throws_ok(
  $$insert into device_points (device_id, lat, lng, recorded_at)
    values ('55555555-5555-5555-5555-555555555555', 30.9, 75.85, '2026-11-28T13:17:36Z')$$,
  '23505', null, 'the same fix twice is rejected');

select lives_ok(
  $$insert into device_points (device_id, lat, lng, recorded_at)
    values ('55555555-5555-5555-5555-555555555555', 30.9, 75.85, '2026-11-28T13:17:36Z')
    on conflict (device_id, recorded_at) do nothing$$,
  'a retried fix is ignored by ON CONFLICT DO NOTHING');

select is(
  (select count(*)::int from device_points
    where device_id = '55555555-5555-5555-5555-555555555555'),
  1, 'retries leave exactly one row per fix');

select throws_ok(
  $$insert into device_points (device_id, lat, lng, recorded_at)
    values ('55555555-5555-5555-5555-555555555555', 91, 75.85, now())$$,
  '23514', null, 'latitude outside -90..90 is rejected');

select throws_ok(
  $$insert into device_points (device_id, lat, lng, recorded_at)
    values ('55555555-5555-5555-5555-555555555555', 30.9, 181, now())$$,
  '23514', null, 'longitude outside -180..180 is rejected');

select throws_ok(
  $$insert into device_points (device_id, lat, lng, recorded_at)
    values ('66666666-6666-6666-6666-666666666666', 30.9, 75.85, now())$$,
  '23503', null, 'a fix for an unknown device is rejected');

-- lockout -------------------------------------------------------------------
select is(
  (select count(*)::int from pg_policies where tablename in ('devices', 'device_points')),
  0, 'device tables have zero RLS policies');

select ok(
  (select bool_and(relrowsecurity) from pg_class
    where relname in ('devices', 'device_points') and relnamespace = 'public'::regnamespace),
  'RLS is on for both device tables');

select * from finish();
rollback;

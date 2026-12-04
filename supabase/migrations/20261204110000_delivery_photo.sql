-- Delivery photo proof (driver-complete).
--
-- trips.started_at / completed_at / pod_photo_path already exist from init;
-- the "if not exists" adds are a no-op there and keep this migration safe on
-- any older database. pod_photo_path holds the Storage object path
-- (trips/<trip_id>/<timestamp>.jpg), never a URL.

alter table trips add column if not exists started_at     timestamptz;
alter table trips add column if not exists completed_at   timestamptz;
alter table trips add column if not exists pod_photo_path text;

-- Private bucket: no public URLs. Edge Functions upload with the secret key
-- and the supervisor gets a short-lived signed URL from trips-detail.
-- No storage.objects policies are added, so nothing but the secret key can
-- read or write it (CLAUDE.md rule 2).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('delivery-photos', 'delivery-photos', false, 5242880, array['image/jpeg'])
on conflict (id) do nothing;

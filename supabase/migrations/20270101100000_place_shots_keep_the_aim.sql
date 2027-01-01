-- Recreate 2.0 (#52 rest): a visitor's shot keeps which way the camera faced and how far
-- it tipped up or down, so the next person at the spot can be told "turn 20° left, tilt
-- 5° up". Both are nullable: a phone without a compass, or a photo uploaded from the
-- gallery, has neither. Additive only, nothing is dropped.
--
-- NOT APPLIED to production until the owner says so. The code copes without it (the
-- list falls back, a shot with no aim writes no aim columns), but a shot taken with a
-- compass fails to save until it runs, so apply it with the release.

alter table public.place_shots
  add column if not exists heading_deg real check (heading_deg >= 0 and heading_deg < 360),
  add column if not exists tilt_deg real check (tilt_deg between -90 and 90);

-- Our own view analytics (monetization plan, item 4; Nikita's yes needed for prod).
-- One row per page view or search decision, written only by /api/track with the service
-- role. No IP, no cookie, no account id: `visitor` is a daily-rotating hash, `referrer` is a
-- host, `path` has no query string. RLS is on with no policies, so anon and signed-in
-- clients can neither read nor write it. Nothing is dropped.

create table if not exists analytics_events (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  kind text not null check (kind in ('view', 'search')),
  path text not null,
  entry boolean not null default false,
  referrer text,
  utm_source text,
  query text,
  picked text,
  results integer,
  device text,
  country text,
  visitor text
);

create index if not exists analytics_events_at_idx on analytics_events (at);

alter table analytics_events enable row level security;

-- Kept 13 months (a year-over-year look, no longer): pg_cron, already on for map_points,
-- trims older rows nightly.
select cron.schedule(
  'analytics-events-retention',
  '17 3 * * *',
  $$delete from analytics_events where at < now() - interval '13 months'$$
);

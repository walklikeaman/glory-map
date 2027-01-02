-- "Coach me" (#53 rest): the daily caps on the paid coach call kept in the database, so
-- they hold across server instances and restarts. Until now each instance counted in
-- memory: two instances, or a cold start, meant a fresh 15 per account and 60 per day.
--
-- One row per account per UTC day. `take_coach_slot` checks both caps and counts the call
-- in one transaction under an advisory lock, so two taps at once can't both take the
-- last slot. Only the service role reads or calls it (RLS on, no policies); the coach
-- route calls it with the service key.
--
-- Additive only, nothing is dropped. The route falls back to its in-memory counter when
-- this function is missing, so the code can ship first.

create table if not exists public.coach_usage (
  day date not null,
  user_id uuid not null,
  calls integer not null default 0 check (calls >= 0),
  primary key (day, user_id)
);

alter table public.coach_usage enable row level security;

create or replace function public.take_coach_slot(p_user uuid, p_per_user integer, p_per_day integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  today date := (now() at time zone 'utc')::date;
  used integer;
  total integer;
begin
  -- One lock per day: every take of the day queues here, so the two counts stay true.
  perform pg_advisory_xact_lock(hashtext('coach_usage'), today - date '2000-01-01');

  select calls into used from public.coach_usage where day = today and user_id = p_user;
  used := coalesce(used, 0);
  if used >= p_per_user then
    return jsonb_build_object('ok', false, 'reason', 'user');
  end if;

  select coalesce(sum(calls), 0) into total from public.coach_usage where day = today;
  if total >= p_per_day then
    return jsonb_build_object('ok', false, 'reason', 'day');
  end if;

  insert into public.coach_usage (day, user_id, calls) values (today, p_user, 1)
  on conflict (day, user_id) do update set calls = public.coach_usage.calls + 1;

  return jsonb_build_object('ok', true, 'left', p_per_user - used - 1);
end;
$$;

revoke all on function public.take_coach_slot(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.take_coach_slot(uuid, integer, integer) to service_role;

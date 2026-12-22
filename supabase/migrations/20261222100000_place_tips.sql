-- Readers' tips on a place (G-2): a short line a visitor leaves for the next one,
-- "stand on the left kerb for the shot", "the courtyard is closed on Mondays".
--
-- Mirrors place_shots: a tip is a stranger's claim, so it lands `pending`, visible only
-- to its author, until the AI check (app/lib/place-tips.mjs) approves it. There is no
-- manual moderation (owner's call, 2026-10-13).
--
-- `place_key` is the place's Wikidata Q-id when it has one (the map card and the place
-- page both know it), else `place:<places.id>`.
--
-- An author's own delete sets `removed` rather than deleting the row, so the per-reader
-- daily cap still counts it (post, delete, post again must not buy more paid checks).
--
-- Written without DROP: policies are created only when missing.
-- NOT APPLIED to production until the owner says so.

create table if not exists public.place_tips (
  id uuid primary key default gen_random_uuid(),
  place_key text not null check (char_length(place_key) between 1 and 120),
  place_name text check (char_length(place_name) <= 120),
  user_id uuid not null references auth.users (id) on delete cascade,
  body text not null check (char_length(body) between 8 and 280),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'removed')),
  status_reason text,
  ai_checked_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists place_tips_place_status_idx on public.place_tips (place_key, status, created_at desc);
create index if not exists place_tips_user_created_idx on public.place_tips (user_id, created_at desc);
create index if not exists place_tips_ai_checked_idx on public.place_tips (ai_checked_at);

alter table public.place_tips enable row level security;

do $$
begin
  -- Everybody sees approved tips; an author also sees their own.
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'place_tips'
      and policyname = 'place tips are read when approved or own'
  ) then
    create policy "place tips are read when approved or own" on public.place_tips
      for select using (status = 'approved' or auth.uid() = user_id);
  end if;

  -- A signed-in reader may add a pending tip under their own name. Status changes are
  -- service-role only (the AI check), so there is no update policy.
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'place_tips'
      and policyname = 'readers add their own pending tips'
  ) then
    create policy "readers add their own pending tips" on public.place_tips
      for insert to authenticated
      with check (
        auth.uid() = user_id
        and status = 'pending'
        and ai_checked_at is null
        and status_reason is null
      );
  end if;
end
$$;

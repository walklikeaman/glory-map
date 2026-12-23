-- One discussion per place (G-3): comments under the place page, with one level of
-- replies. Same shape and rules as place_tips (G-2): a comment lands `pending`, visible
-- only to its author, until the AI check approves it; there is no manual moderation
-- (owner's call, 2026-10-13). A viewer's report hides a comment at once and asks the
-- model to look again (app/lib/place-comments.mjs).
--
-- `place_key` is the place's Wikidata Q-id when it has one, else `place:<places.id>`,
-- exactly as for tips. `parent_id` is null for a top-level comment and points at a
-- top-level comment for a reply: replies never nest deeper.
--
-- `author_name` is written by the server from the account's display name (first word),
-- never from the request, and never from the e-mail address.
--
-- An author's own delete sets `removed`, so the per-reader daily cap still counts it.
--
-- There is no insert policy: readers write only through the API, which inserts with the
-- service role after its own checks (author, replies, daily cap). A direct insert with the
-- anon key is refused by RLS.
--
-- Written without DROP: policies are created only when missing.
-- NOT APPLIED to production until the owner says so.

create table if not exists public.place_comments (
  id uuid primary key default gen_random_uuid(),
  place_key text not null check (char_length(place_key) between 1 and 120),
  place_name text check (char_length(place_name) <= 120),
  parent_id uuid references public.place_comments (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  author_name text not null default 'Reader' check (char_length(author_name) between 1 and 40),
  body text not null check (char_length(body) between 2 and 1000),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'removed')),
  status_reason text,
  ai_checked_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists place_comments_place_status_idx on public.place_comments (place_key, status, created_at);
create index if not exists place_comments_parent_idx on public.place_comments (parent_id);
create index if not exists place_comments_user_created_idx on public.place_comments (user_id, created_at desc);
create index if not exists place_comments_ai_checked_idx on public.place_comments (ai_checked_at);

alter table public.place_comments enable row level security;

do $$
begin
  -- Everybody sees approved comments; an author also sees their own.
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'place_comments'
      and policyname = 'place comments are read when approved or own'
  ) then
    create policy "place comments are read when approved or own" on public.place_comments
      for select using (status = 'approved' or auth.uid() = user_id);
  end if;

end
$$;

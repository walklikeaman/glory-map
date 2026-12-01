-- The three reads that kept hitting the statement timeout (QA 25.11–01.12).
--
-- Measured on prod 01.12, warm: catalogue_letter('n') 4.7 s, city_catalogue_totals for
-- three cities 1.8 s, map_candidate_points_in_view over central London 0.84 s. The anon
-- role's statement_timeout is 3 s, so the directory and the map failed on bad days.
--
-- Nothing is removed: no table, row or function goes away. Every function keeps its name, arguments and columns.
--
-- 1. The catalogue is precomputed. catalogue_index groups all of location_submissions on
--    every call, and directory_sort_key cannot be inlined (it sets search_path), so a
--    letter page ran it on every work. catalogue_entries is the same rows with the sort
--    key and letter stored, indexed by letter. pg_cron refreshes it every 15 minutes, so
--    a new film reaches the directory within a quarter of an hour.
-- 2. City totals look up each anchor through the existing geography index (a lateral
--    join) and count ids instead of whole rows: 1.8 s → 0.15 s.
-- 3. Map pins build the film lists in one grouped pass. The old body re-read every
--    visible row for every pin (a correlated subquery over the CTE), quadratic in a busy
--    viewport: 0.84 s → 0.09 s, same 1000 pins, same counts.

create materialized view if not exists catalogue_entries as
  select
    c.id, c.title, c.title_norm, c.year, c.kind, c.imdb_id, c.tmdb_id, c.place_count,
    directory_sort_key(c.title_norm) as sort_key,
    case when strpos('abcdefghijklmnopqrstuvwxyz', left(directory_sort_key(c.title_norm), 1)) > 0
         then left(directory_sort_key(c.title_norm), 1) else '#' end as letter
  from catalogue_index c;

create unique index if not exists catalogue_entries_id_idx on catalogue_entries (id);
create index if not exists catalogue_entries_letter_idx
  on catalogue_entries (letter, sort_key, year nulls last);

grant select on catalogue_entries to anon, authenticated, service_role;

create extension if not exists pg_cron;

select cron.schedule(
  'refresh-catalogue-entries',
  '*/15 * * * *',
  $$refresh materialized view concurrently public.catalogue_entries$$
);

create or replace function catalogue_letter(p_letter text, p_limit integer default 100, p_offset integer default 0)
returns table (work_id uuid, title text, title_norm text, year integer, kind text, place_count integer, total_works integer)
language sql stable
set search_path = public, extensions, pg_catalog
as $$
  select c.id, c.title, c.title_norm, c.year, c.kind::text, c.place_count, count(*) over ()::int
  from catalogue_entries c
  where c.letter = case
          when p_letter is not null and length(p_letter) = 1
               and strpos('abcdefghijklmnopqrstuvwxyz', lower(p_letter)) > 0
            then lower(p_letter)
          else '#'
        end
  order by c.sort_key asc, c.year asc nulls last
  limit greatest(1, least(p_limit, 500))
  offset greatest(0, p_offset)
$$;

create or replace function catalogue_letter_totals()
returns table (letter text, works integer, points integer)
language sql stable
set search_path = public, extensions, pg_catalog
as $$
  select c.letter, count(*)::int, sum(c.place_count)::int
  from catalogue_entries c
  group by c.letter
$$;

create or replace function city_catalogue_totals(p_anchors jsonb)
returns table (slug text, works integer, points integer)
language sql stable
set search_path = public, extensions, pg_catalog
as $$
  select
    a.slug,
    count(distinct s.work_id)::int,
    count(s.id)::int
  from jsonb_to_recordset(coalesce(p_anchors, '[]'::jsonb))
    as a(slug text, lat double precision, lng double precision, radius_km double precision)
  left join lateral (
    select s.work_id, s.id
    from location_submissions s
    where s.lat is not null
      and s.status <> 'rejected'
      and not (s.lat = 0 and s.lng = 0)
      and st_dwithin(
            st_setsrid(st_makepoint(s.lng, s.lat), 4326)::geography,
            st_setsrid(st_makepoint(a.lng, a.lat), 4326)::geography,
            greatest(1, least(coalesce(a.radius_km, 20), 200)) * 1000)
  ) s on true
  where a.slug is not null and a.lat is not null and a.lng is not null
  group by a.slug
$$;

create or replace function map_candidate_points_in_view(
  p_west double precision,
  p_south double precision,
  p_east double precision,
  p_north double precision,
  p_zoom integer default 12,
  p_kinds text[] default null,
  p_max_points integer default 1000,
  p_cluster_below_zoom integer default 12,
  p_rating_sources text[] default array['imdb', 'tmdb']
)
returns table (
  lat double precision,
  lng double precision,
  place_name text,
  area_hint text,
  row_count integer,
  work_count integer,
  status text,
  films jsonb
)
language sql stable
set search_path = public, extensions, pg_catalog
as $$
  with visible as (
    select
      round(s.lat::numeric, 5)::double precision as glat,
      round(s.lng::numeric, 5)::double precision as glng,
      s.id, s.work_id, s.place_name, s.area_hint, s.source_kind, s.source_url, s.status,
      s.source_sentence,
      w.title, w.year, w.kind::text as kind,
      case when 'imdb' = any(p_rating_sources) then round(r.score / 10.0, 1) end as imdb_score,
      case when 'imdb' = any(p_rating_sources) then r.votes end as imdb_votes,
      case when 'tmdb' = any(p_rating_sources)
            and (r.score is null or not ('imdb' = any(p_rating_sources)))
           then round(t.score / 10.0, 1) end as tmdb_score,
      case when 'tmdb' = any(p_rating_sources)
            and (r.score is null or not ('imdb' = any(p_rating_sources)))
           then t.votes end as tmdb_votes
    from location_submissions s
    join works w on w.id = s.work_id
    left join work_ratings r on r.work_id = w.id and r.source = 'imdb'
    left join work_ratings t on t.work_id = w.id and t.source = 'tmdb'
    where s.lat is not null
      and s.status <> 'rejected'
      and s.place_id is null
      and not (s.lat = 0 and s.lng = 0)
      and s.lat between least(p_south, p_north) and greatest(p_south, p_north)
      and (case when p_west <= p_east then s.lng between p_west and p_east
                else s.lng >= p_west or s.lng <= p_east end)
      and (p_kinds is null or w.kind = any(p_kinds))
      and p_zoom >= p_cluster_below_zoom
  ),
  points as (
    select
      v.glat,
      v.glng,
      (array_agg(v.place_name order by length(v.place_name), v.place_name))[1] as place_name,
      (array_agg(v.area_hint order by length(coalesce(v.area_hint, '')) desc))[1] as area_hint,
      count(*)::int as row_count,
      count(distinct v.work_id)::int as work_count,
      (case when bool_or(v.status = 'verified') then 'verified' else 'pending' end) as status
    from visible v
    group by v.glat, v.glng
    order by count(distinct v.work_id) desc, v.glat, v.glng
    limit case when p_zoom >= p_cluster_below_zoom then greatest(0, p_max_points) else 0 end
  ),
  -- One pass over the visible rows, grouped once. The old body re-scanned every visible
  -- row for every pin (a correlated subquery), which is quadratic in a busy viewport.
  entries as (
    select d.glat, d.glng, d.f,
           row_number() over (partition by d.glat, d.glng order by d.f->>'title', d.f::text) as n
    from (
      select distinct v.glat, v.glng, jsonb_strip_nulls(jsonb_build_object(
        'work_id', v.work_id, 'title', v.title, 'year', v.year, 'kind', v.kind,
        'place_name', v.place_name, 'source_kind', v.source_kind,
        'source_url', v.source_url, 'status', v.status,
        'imdb', v.imdb_score, 'imdb_votes', v.imdb_votes,
        'tmdb', v.tmdb_score, 'tmdb_votes', v.tmdb_votes,
        'note', left(v.source_sentence, 400)
      )) as f
      from visible v
      join points p on p.glat = v.glat and p.glng = v.glng
    ) d
  ),
  films as (
    select e.glat, e.glng, jsonb_agg(e.f order by e.f->>'title', e.f::text) as films
    from entries e
    where e.n <= 40
    group by e.glat, e.glng
  )
  select p.glat, p.glng, p.place_name, p.area_hint, p.row_count, p.work_count, p.status, f.films
  from points p
  left join films f on f.glat = p.glat and f.glng = p.glng
  order by p.work_count desc, p.glat, p.glng
$$;

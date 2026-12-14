-- Map pins answer inside the timeout on a cold database (QA 07.12, 10.12, 13.12; approved
-- by Nikita 14.12). Same approach as city_points (20261206190000).
--
-- map_candidate_points_in_view finds the viewport's rows through the (lat, lng) index on
-- location_submissions, then reads each from the 58 MB heap and joins works and two
-- work_ratings rows. Over central London that is ~29,500 buffer reads: 0.19 s warm, but
-- cold the pages come from disk and the anon role's 3 s timeout cancels it.
--
-- map_points holds exactly what the function reads, one row per mappable submission with
-- its film and ratings already joined, written in geohash order so a viewport sits on a
-- few neighbouring pages. pg_cron refreshes it every 15 minutes, so a new place, a new
-- rating or a rejection reaches the map within a quarter of an hour.
--
-- Nothing is removed: no table, row or function goes away. The function keeps its name,
-- arguments, columns and output, row for row.

create materialized view if not exists map_points as
  select
    s.id,
    s.work_id,
    s.lat,
    s.lng,
    round(s.lat::numeric, 5)::double precision as glat,
    round(s.lng::numeric, 5)::double precision as glng,
    s.place_name,
    s.area_hint,
    s.source_kind,
    s.source_url,
    s.status::text as status,
    left(s.source_sentence, 400) as note,
    w.title,
    w.year,
    w.kind::text as kind,
    r.score as imdb_raw,
    r.votes as imdb_votes,
    t.score as tmdb_raw,
    t.votes as tmdb_votes
  from location_submissions s
  join works w on w.id = s.work_id
  left join work_ratings r on r.work_id = w.id and r.source = 'imdb'
  left join work_ratings t on t.work_id = w.id and t.source = 'tmdb'
  where s.lat is not null
    and s.status <> 'rejected'
    and s.place_id is null
    and not (s.lat = 0 and s.lng = 0)
  order by st_geohash(st_setsrid(st_makepoint(s.lng, s.lat), 4326), 7);

create unique index if not exists map_points_id_idx on map_points (id);
create index if not exists map_points_latlng_idx on map_points (lat, lng);

grant select on map_points to anon, authenticated, service_role;

-- A new view has no statistics until autovacuum gets to it, and without them the planner
-- picked a plan that took 7 s over London. Gather them now (0.07 s after).
analyze map_points;

select cron.schedule(
  'refresh-map-points',
  '3,18,33,48 * * * *',
  $$refresh materialized view concurrently public.map_points$$
);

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
returns table (lat double precision, lng double precision, place_name text, area_hint text, row_count integer, work_count integer, status text, films jsonb)
language sql stable
set search_path = public, extensions, pg_catalog
as $$
  with visible as (
    select
      m.glat, m.glng, m.id, m.work_id, m.place_name, m.area_hint, m.source_kind, m.source_url,
      m.status, m.note, m.title, m.year, m.kind,
      case when 'imdb' = any(p_rating_sources) then round(m.imdb_raw / 10.0, 1) end as imdb_score,
      case when 'imdb' = any(p_rating_sources) then m.imdb_votes end as imdb_votes,
      case when 'tmdb' = any(p_rating_sources)
            and (m.imdb_raw is null or not ('imdb' = any(p_rating_sources)))
           then round(m.tmdb_raw / 10.0, 1) end as tmdb_score,
      case when 'tmdb' = any(p_rating_sources)
            and (m.imdb_raw is null or not ('imdb' = any(p_rating_sources)))
           then m.tmdb_votes end as tmdb_votes
    from map_points m
    where m.lat between least(p_south, p_north) and greatest(p_south, p_north)
      and (case when p_west <= p_east then m.lng between p_west and p_east
                else m.lng >= p_west or m.lng <= p_east end)
      and (p_kinds is null or m.kind = any(p_kinds))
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
        'note', v.note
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

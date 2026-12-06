-- City pages and the directory's city totals answer inside the timeout on a cold database
-- (QA 03.12–06.12, approved by Nikita 06.12).
--
-- city_catalogue and city_catalogue_totals already find their rows through the geography
-- index, but each hit then reads its row from location_submissions: 58 MB of wide rows
-- (sentences, URLs, notes), with a city's points scattered over thousands of pages. Warm
-- that is ~0.5 s; cold, after a quiet spell, the page reads go to disk and the anon
-- role's 3 s statement timeout cancels the query (two to six times per QA run).
--
-- city_points holds only what these two functions read, one narrow row per usable point,
-- written in geohash order so a city's points sit on a few neighbouring pages. pg_cron
-- refreshes it every 15 minutes, the same beat as catalogue_entries, so a new place
-- reaches the city pages within a quarter of an hour.
--
-- Nothing is removed: no table, row or function goes away. Both functions keep their
-- names, arguments and columns.

create materialized view if not exists city_points as
  select
    s.id,
    s.work_id,
    s.place_name,
    st_setsrid(st_makepoint(s.lng, s.lat), 4326)::geography as geog
  from location_submissions s
  where s.lat is not null
    and s.status <> 'rejected'
    and not (s.lat = 0 and s.lng = 0)
  order by st_geohash(st_setsrid(st_makepoint(s.lng, s.lat), 4326), 7);

create unique index if not exists city_points_id_idx on city_points (id);
create index if not exists city_points_geog_idx on city_points using gist (geog);

grant select on city_points to anon, authenticated, service_role;

select cron.schedule(
  'refresh-city-points',
  '7,22,37,52 * * * *',
  $$refresh materialized view concurrently public.city_points$$
);

create or replace function city_catalogue_totals(p_anchors jsonb)
returns table (slug text, works integer, points integer)
language sql stable
set search_path = public, extensions, pg_catalog
as $$
  select
    a.slug,
    count(distinct p.work_id)::int,
    count(p.id)::int
  from jsonb_to_recordset(coalesce(p_anchors, '[]'::jsonb))
    as a(slug text, lat double precision, lng double precision, radius_km double precision)
  left join lateral (
    select c.work_id, c.id
    from city_points c
    where st_dwithin(
            c.geog,
            st_setsrid(st_makepoint(a.lng, a.lat), 4326)::geography,
            greatest(1, least(coalesce(a.radius_km, 20), 200)) * 1000)
  ) p on true
  where a.slug is not null and a.lat is not null and a.lng is not null
  group by a.slug
$$;

create or replace function city_catalogue(
  p_lat double precision,
  p_lng double precision,
  p_radius_km double precision default 20,
  p_limit integer default 60,
  p_offset integer default 0
)
returns table (work_id uuid, title text, year integer, kind text, place_count integer, places text[], total_works integer, total_points integer)
language sql stable
set search_path = public, extensions, pg_catalog
as $$
  with near as (
    select c.work_id, c.place_name
    from city_points c
    where st_dwithin(
            c.geog,
            st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography,
            greatest(1, least(p_radius_km, 200)) * 1000)
  ), grouped as (
    select
      n.work_id,
      count(*)::int as place_count,
      (array_agg(distinct n.place_name order by n.place_name))[1:6] as places
    from near n
    group by n.work_id
  )
  select
    g.work_id,
    w.title,
    w.year,
    w.kind::text,
    g.place_count,
    g.places,
    count(*) over ()::int,
    sum(g.place_count) over ()::int
  from grouped g
  join works w on w.id = g.work_id
  order by g.place_count desc, w.title asc
  limit greatest(1, least(p_limit, 200))
  offset greatest(0, p_offset)
$$;

-- promote_place keeps each row's relation instead of calling every link "filmed here".
--
-- Since 20260921010000 every promoted link has been written as `filming_location`.
-- That was true of the queue when it held only filming locations. It no longer does:
-- a book plaque says "Thomas Hughes wrote Tom Brown's School Days here" (author_place),
-- or "Paddington Bear first arrived at Paddington Station" (narrative_location), and
-- Wikipedia rows say where an author worked. Promoted as they were, each would read
-- "filmed here" on the map. Until this is applied, scripts/promote-verified.mjs only
-- promotes `filming_location` rows (PR #448), so those rows wait in the queue.
--
-- Each element of `p_rows` may now carry `relation_kind`; a row without one is a filming
-- location, exactly as before. One link per (work, relation): a book's author_place and
-- narrative_location at one address are two claims.
--
-- Nothing else changes: same arguments, same place and evidence writes, same "never
-- overwrite a statement" rule. No data is touched by applying this; it only changes what
-- the next promotion writes. Written without DROP (create or replace, same signature).

create or replace function public.promote_place(p_place jsonb, p_place_id uuid, p_rows jsonb)
returns uuid
language plpgsql
security definer
set search_path = public, extensions, pg_catalog
as $$
declare
  v_place_id uuid := p_place_id;
  v_work record;
  v_link_id uuid;
begin
  if v_place_id is null then
    insert into places (
      wikidata_id, name, lat, lng, place_class, geocode_precision,
      shot_on_set, confidence, confidence_band, status, status_reason
    )
    values (
      nullif(p_place->>'wikidata_id', ''),
      p_place->>'name',
      (p_place->>'lat')::double precision,
      (p_place->>'lng')::double precision,
      (p_place->>'place_class')::place_class,
      p_place->>'geocode_precision',
      (p_place->>'shot_on_set')::boolean,
      (p_place->>'confidence')::numeric,
      p_place->>'confidence_band',
      (p_place->>'status')::place_review_status,
      p_place->>'status_reason'
    )
    returning id into v_place_id;
  end if;

  insert into place_evidence (subject_type, subject_id, method, source_url, source_ref, snippet, agrees)
  select 'place', v_place_id, 'text_mention',
         nullif(row_data->>'source_url', ''), nullif(row_data->>'source_kind', ''),
         left(nullif(row_data->>'snippet', ''), 500), true
    from jsonb_array_elements(p_rows) as row_data
   where not exists (
     select 1 from place_evidence e
      where e.subject_type = 'place' and e.subject_id = v_place_id
        and e.source_url is not distinct from nullif(row_data->>'source_url', '')
        and e.source_ref is not distinct from nullif(row_data->>'source_kind', '')
   );

  for v_work in
    select (row_data->>'work_id')::uuid as work_id,
           coalesce(nullif(row_data->>'relation_kind', ''), 'filming_location')::relation_kind as relation,
           max((row_data->>'confidence')::numeric) as confidence
      from jsonb_array_elements(p_rows) as row_data
     where nullif(row_data->>'work_id', '') is not null
     group by 1, 2
  loop
    -- The unique key is (work_id, place_id, relation_kind), whatever the scene or fact
    -- columns hold, so the lookup is on exactly that.
    select id into v_link_id
      from work_place_links
     where work_id = v_work.work_id and place_id = v_place_id
       and relation_kind = v_work.relation;

    if v_link_id is null then
      insert into work_place_links (work_id, place_id, relation_kind, confidence)
      values (v_work.work_id, v_place_id, v_work.relation, v_work.confidence)
      returning id into v_link_id;
    end if;

    insert into place_evidence (subject_type, subject_id, method, source_url, source_ref, snippet, agrees)
    select 'link', v_link_id, 'text_mention',
           nullif(row_data->>'source_url', ''), nullif(row_data->>'source_kind', ''),
           left(nullif(row_data->>'snippet', ''), 500), true
      from jsonb_array_elements(p_rows) as row_data
     where (row_data->>'work_id')::uuid = v_work.work_id
       and coalesce(nullif(row_data->>'relation_kind', ''), 'filming_location') = v_work.relation::text
       and not exists (
         select 1 from place_evidence e
          where e.subject_type = 'link' and e.subject_id = v_link_id
            and e.source_url is not distinct from nullif(row_data->>'source_url', '')
            and e.source_ref is not distinct from nullif(row_data->>'source_kind', '')
       );

    update work_place_links
       set statement = (
         select row_data->>'quote'
           from jsonb_array_elements(p_rows) as row_data
          where (row_data->>'work_id')::uuid = v_work.work_id
            and coalesce(nullif(row_data->>'relation_kind', ''), 'filming_location') = v_work.relation::text
            and nullif(row_data->>'quote', '') is not null
          limit 1
       )
     where id = v_link_id
       and statement is null
       and exists (
         select 1 from jsonb_array_elements(p_rows) as row_data
          where (row_data->>'work_id')::uuid = v_work.work_id
            and coalesce(nullif(row_data->>'relation_kind', ''), 'filming_location') = v_work.relation::text
            and nullif(row_data->>'quote', '') is not null
       );
  end loop;

  update location_submissions
     set place_id = v_place_id
   where id in (
     select (row_data->>'submission_id')::uuid from jsonb_array_elements(p_rows) as row_data
   );

  return v_place_id;
end;
$$;

comment on function public.promote_place(jsonb, uuid, jsonb) is
  'Writes a promoted place, its evidence, one link per (work, relation) with that link''s evidence, and marks the submissions, in one transaction. A row without relation_kind is a filming location. Called by scripts/promote-verified.mjs.';

revoke all on function public.promote_place(jsonb, uuid, jsonb) from public, anon, authenticated;

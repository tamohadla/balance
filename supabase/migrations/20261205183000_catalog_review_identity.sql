CREATE OR REPLACE FUNCTION app_private.quantity_review_facts(p_snapshot jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE STRICT
 SET search_path TO ''
AS $function$
  select (p_snapshot-'lines' - (case when p_snapshot->>'party_id' is not null then array['party_name'] else array[]::text[] end)) || jsonb_build_object('lines',
    coalesce((select jsonb_agg(line - 'item_name' - 'color_name' - 'color_code' order by position)
      from jsonb_array_elements(p_snapshot->'lines') with ordinality as rows(line,position)), '[]'::jsonb))
$function$
;

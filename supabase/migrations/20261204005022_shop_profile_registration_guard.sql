-- Existing hidden/archived groups must not be silently promoted again.
CREATE OR REPLACE FUNCTION public.register_collected_shop_with_profiles(p_shop jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE
  v_group bigint := (p_shop->>'candidate_group_id')::bigint;
  v_shop uuid;
  v_raw bigint;
BEGIN
  IF jsonb_typeof(p_shop) IS DISTINCT FROM 'object' OR v_group IS NULL OR v_group<1
    OR coalesce(length(btrim(p_shop->>'name')),0) NOT BETWEEN 2 AND 300
    OR coalesce(length(btrim(p_shop->>'address')),0) NOT BETWEEN 1 AND 1000
    OR (p_shop->>'lat') IS NULL OR (p_shop->>'lng') IS NULL
    OR (p_shop->>'lat')::double precision NOT BETWEEN 33 AND 39.5
    OR (p_shop->>'lng')::double precision NOT BETWEEN 124 AND 132 THEN RAISE EXCEPTION 'Invalid collected shop'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('collected_shop:'||v_group::text,0));
  SELECT id INTO v_shop FROM public.shops WHERE candidate_group_id=v_group ORDER BY id LIMIT 1;
  IF FOUND THEN RETURN jsonb_build_object('shop_id',v_shop,'created',false); END IF;
  IF NOT EXISTS(SELECT 1 FROM public.candidate_groups WHERE id=v_group) THEN RAISE EXCEPTION 'Candidate group missing'; END IF;
  INSERT INTO public.shops(candidate_group_id,name,address,lat,lng,phone,status,is_authorized)
    VALUES(v_group,p_shop->>'name',p_shop->>'address',(p_shop->>'lat')::double precision,(p_shop->>'lng')::double precision,
      p_shop->>'phone','active',false) RETURNING id INTO v_shop;
  SELECT r.id INTO v_raw FROM public.candidate_group_members m
    JOIN public.normalized_candidates n ON n.id=m.normalized_candidate_id JOIN public.raw_places r ON r.id=n.raw_place_id
    WHERE m.candidate_group_id=v_group AND r.source='naver' ORDER BY r.collected_at DESC,r.id DESC LIMIT 1;
  INSERT INTO public.shop_external_profiles(shop_id,provider,source_raw_place_id)
    VALUES(v_shop,'naver',v_raw),(v_shop,'instagram',v_raw);
  RETURN jsonb_build_object('shop_id',v_shop,'created',true);
END;
$$;

REVOKE ALL ON FUNCTION public.register_collected_shop_with_profiles(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.register_collected_shop_with_profiles(jsonb) TO service_role;

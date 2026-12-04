CREATE FUNCTION public.shop_profile_identity(p_text text,p_address boolean DEFAULT false) RETURNS text
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=public,pg_temp AS $$
WITH clean AS (
 SELECT lower(btrim(replace(replace(replace(regexp_replace(normalize(coalesce(p_text,''),NFKC),'<[^>]*>','','g'),'&amp;','&'),'&quot;','"'),'&#39;',chr(39)), E' \t\r\n')) AS value
), regional AS (
 SELECT CASE WHEN p_address THEN coalesce(('{"서울특별시": "서울", "부산광역시": "부산", "대구광역시": "대구", "인천광역시": "인천", "광주광역시": "광주", "대전광역시": "대전", "울산광역시": "울산", "세종특별자치시": "세종", "경기도": "경기", "강원도": "강원", "강원특별자치도": "강원", "충청북도": "충북", "충청남도": "충남", "전라북도": "전북", "전북특별자치도": "전북", "전라남도": "전남", "경상북도": "경북", "경상남도": "경남", "제주도": "제주", "제주특별자치도": "제주"}'::jsonb)->>substring(value from '^[^[:space:]]+'),substring(value from '^[^[:space:]]+'),'')||coalesce(substring(value from '[[:space:]].*$'),'') ELSE value END AS value FROM clean
)
SELECT CASE WHEN p_address THEN coalesce((SELECT string_agg(m[1],'|' ORDER BY ordinal) FROM regexp_matches(translate(value,'‐‑‒–—−','------'),'([[:alpha:]]+|[[:digit:]]+|-)','g') WITH ORDINALITY AS parts(m,ordinal)), '') ELSE regexp_replace(value,'[^[:alnum:]]','','g') END FROM regional;
$$;
REVOKE ALL ON FUNCTION public.shop_profile_identity(text,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.shop_profile_identity(text,boolean) TO service_role;
CREATE OR REPLACE FUNCTION public.shop_profile_names_match(p_left text,p_right text) RETURNS boolean
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=public,pg_temp AS $$
  WITH names AS (SELECT
    public.shop_profile_identity(p_left,false) AS a,
    public.shop_profile_identity(p_right,false) AS b)
  SELECT length(a)>=2 AND length(b)>=2
    AND a NOT IN ('가챠','가챠샵','가챠숍','소품샵','장난감','인형뽑기')
    AND b NOT IN ('가챠','가챠샵','가챠숍','소품샵','장난감','인형뽑기')
    AND (a=b OR (length(replace(a,'가챠',''))>=6 AND replace(a,'가챠','')=replace(b,'가챠',''))) FROM names;
$$;

CREATE OR REPLACE FUNCTION public.upsert_collected_shop_profile(p_profile jsonb) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE
  v_shop uuid := (p_profile->>'shop_id')::uuid;
  v_provider text := p_profile->>'provider';
  v_checked timestamptz := (p_profile->>'checked_at')::timestamptz;
  v_next timestamptz := (p_profile->>'next_check_at')::timestamptz;
  v_lat double precision := (p_profile->>'source_lat')::double precision;
  v_lng double precision := (p_profile->>'source_lng')::double precision;
  v_current public.shop_external_profiles%ROWTYPE;
  v_target public.shops%ROWTYPE;
  v_naver public.shop_external_profiles%ROWTYPE;
  v_source_address text;
BEGIN
  v_source_address := public.shop_profile_identity(p_profile->>'source_address',true);
  IF jsonb_typeof(p_profile) IS DISTINCT FROM 'object' OR coalesce(v_provider,'') NOT IN ('naver','instagram')
    OR p_profile->>'status' IS DISTINCT FROM 'verified' OR v_checked IS NULL OR v_next IS NULL
    OR v_checked<now()-interval '1 day' OR v_checked>now()+interval '5 minutes'
    OR v_next<v_checked OR v_next>v_checked+interval '30 days'
    OR coalesce(p_profile->>'source_fingerprint','') !~ '^[a-f0-9]{64}$'
    OR v_lat IS NULL OR v_lng IS NULL OR v_lat NOT BETWEEN 33 AND 39.5 OR v_lng NOT BETWEEN 124 AND 132 THEN
    RAISE EXCEPTION 'Invalid collected profile payload';
  END IF;
  SELECT * INTO v_target FROM public.shops WHERE id=v_shop AND status='active' FOR SHARE;
  IF NOT FOUND OR NOT public.shop_profile_names_match(v_target.name,p_profile->>'source_name')
    OR public.shop_profile_identity(v_target.address,true)=''
    OR public.shop_profile_identity(v_target.address,true) IS DISTINCT FROM v_source_address
    OR 6371000*sqrt(power(radians(v_target.lat-v_lat),2)+power(radians(v_target.lng-v_lng)*cos(radians((v_target.lat+v_lat)/2)),2))>100 THEN
    RAISE EXCEPTION 'Collected profile does not identify this active shop';
  END IF;
  IF EXISTS (SELECT 1 FROM public.shops s WHERE s.id<>v_shop AND s.status='active'
    AND public.shop_profile_names_match(s.name,p_profile->>'source_name')
    AND public.shop_profile_identity(s.address,true)=v_source_address
    AND 6371000*sqrt(power(radians(s.lat-v_lat),2)+power(radians(s.lng-v_lng)*cos(radians((s.lat+v_lat)/2)),2))<=100) THEN
    RAISE EXCEPTION 'Ambiguous active shop profile binding';
  END IF;
  IF v_provider='naver' THEN
    IF coalesce(p_profile->>'external_id','') !~ '^[0-9]{3,30}$'
      OR p_profile->>'profile_url' IS DISTINCT FROM 'https://m.place.naver.com/place/'||(p_profile->>'external_id')||'/home' THEN
      RAISE EXCEPTION 'Invalid canonical Naver profile URL';
    END IF;
    IF p_profile->>'evidence_kind' IS DISTINCT FROM 'naver_public_search'
      OR coalesce(p_profile->>'source_url','') !~ '^https://search[.]naver[.]com/search[.]naver[?]query=' THEN
      RAISE EXCEPTION 'Naver Place requires public source evidence';
    END IF;
    IF EXISTS (SELECT 1 FROM public.shop_external_profiles p JOIN public.shops s ON s.id=p.shop_id
      WHERE p.provider='naver' AND p.external_id=p_profile->>'external_id' AND p.status='verified' AND s.status='active' AND p.shop_id<>v_shop) THEN
      RAISE EXCEPTION 'Naver Place already belongs to another active shop';
    END IF;
  ELSE
    IF coalesce(p_profile->>'external_id','') !~ '^[a-z0-9_][a-z0-9._]{0,29}$'
      OR p_profile->>'external_id' ~ '[.]$|[.][.]'
      OR p_profile->>'external_id' IN ('p','reel','reels','stories','explore','accounts','direct','about')
      OR p_profile->>'profile_url' IS DISTINCT FROM 'https://www.instagram.com/'||(p_profile->>'external_id')||'/' THEN
      RAISE EXCEPTION 'Invalid canonical Instagram profile URL';
    END IF;
    SELECT * INTO v_naver FROM public.shop_external_profiles WHERE shop_id=v_shop AND provider='naver' AND status='verified' FOR SHARE;
    IF NOT FOUND OR v_naver.checked_at<now()-interval '30 days'
      OR p_profile->>'evidence_kind' IS DISTINCT FROM 'naver_local_link'
      OR p_profile->>'source_url' IS DISTINCT FROM v_naver.profile_url THEN
      RAISE EXCEPTION 'Instagram binding requires a verified Naver source';
    END IF;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('shop_profile:'||v_shop::text||':'||v_provider,0));
  SELECT * INTO v_current FROM public.shop_external_profiles WHERE shop_id=v_shop AND provider=v_provider FOR UPDATE;
  IF FOUND AND (v_current.managed_by='manual' OR v_current.status='rejected') THEN RETURN 'protected'; END IF;
  IF FOUND AND (v_current.checked_at>v_checked OR (v_current.updated_at>v_checked AND NOT (v_current.status='verified' AND v_current.source_fingerprint=p_profile->>'source_fingerprint' AND v_current.checked_at=v_checked))) THEN RETURN 'stale'; END IF;
  IF FOUND AND v_current.external_id IS NOT NULL AND v_current.external_id IS DISTINCT FROM p_profile->>'external_id' THEN
    UPDATE public.shop_external_profiles SET status='needs_review',pending_profile=p_profile,last_error='profile_identity_changed',
      next_check_at=now()+interval '7 days',updated_at=now() WHERE shop_id=v_shop AND provider=v_provider;
    RETURN 'needs_review';
  END IF;
  IF FOUND AND v_current.source_fingerprint=p_profile->>'source_fingerprint' AND v_current.status='verified' THEN
    UPDATE public.shop_external_profiles SET checked_at=greatest(checked_at,v_checked),next_check_at=v_next,last_error=NULL,updated_at=now()
      WHERE shop_id=v_shop AND provider=v_provider;
    RETURN 'unchanged';
  END IF;
  INSERT INTO public.shop_external_profiles AS current
    (shop_id,provider,status,profile_url,external_id,display_name,biography,address,category,image_url,website_url,
      source_url,source_name,source_address,source_lat,source_lng,evidence_kind,source_fingerprint,checked_at,next_check_at)
  VALUES (v_shop,v_provider,'verified',p_profile->>'profile_url',p_profile->>'external_id',p_profile->>'display_name',p_profile->>'biography',
    p_profile->>'address',p_profile->>'category',p_profile->>'image_url',p_profile->>'website_url',p_profile->>'source_url',
    p_profile->>'source_name',p_profile->>'source_address',v_lat,v_lng,p_profile->>'evidence_kind',p_profile->>'source_fingerprint',v_checked,v_next)
  ON CONFLICT (shop_id,provider) DO UPDATE SET status='verified',profile_url=excluded.profile_url,external_id=excluded.external_id,
    display_name=coalesce(excluded.display_name,current.display_name),biography=coalesce(excluded.biography,current.biography),
    address=excluded.address,category=excluded.category,image_url=coalesce(excluded.image_url,current.image_url),
    website_url=coalesce(excluded.website_url,current.website_url),source_url=excluded.source_url,source_name=excluded.source_name,
    source_address=excluded.source_address,source_lat=excluded.source_lat,source_lng=excluded.source_lng,
    evidence_kind=excluded.evidence_kind,source_fingerprint=excluded.source_fingerprint,checked_at=excluded.checked_at,
    next_check_at=excluded.next_check_at,last_error=NULL,pending_profile=NULL,updated_at=now();
  RETURN 'saved';
END;
$$;

DROP FUNCTION public.defer_collected_shop_profile(uuid,text,text,timestamptz);
CREATE FUNCTION public.defer_collected_shop_profile(p_shop_id uuid,p_provider text,p_reason text,p_retry_at timestamptz,p_observed_at timestamptz DEFAULT now()) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
BEGIN
  IF coalesce(p_provider,'') NOT IN ('naver','instagram') OR coalesce(p_reason,'') NOT IN
    ('no_unambiguous_place','no_unique_current_provider_link','no_section','rate_limit','blocked','auth','network','layout')
    OR p_observed_at IS NULL OR p_observed_at>now()+interval '5 minutes' OR p_observed_at<now()-interval '1 day'
    OR p_retry_at IS NULL OR p_retry_at<now() OR p_retry_at>now()+interval '30 days' THEN RAISE EXCEPTION 'Invalid profile retry'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.shops WHERE id=p_shop_id AND status='active') THEN RAISE EXCEPTION 'Active shop required'; END IF;
  INSERT INTO public.shop_external_profiles AS current(shop_id,provider,last_error,next_check_at)
    VALUES(p_shop_id,p_provider,p_reason,p_retry_at)
  ON CONFLICT(shop_id,provider) DO UPDATE SET
    status=CASE WHEN current.status='verified' AND p_reason IN ('no_unambiguous_place','no_unique_current_provider_link') THEN 'needs_review' ELSE current.status END,
    last_error=p_reason,next_check_at=p_retry_at,updated_at=now()
    WHERE current.managed_by='collector' AND current.status<>'rejected'
      AND coalesce(current.checked_at,'-infinity'::timestamptz)<=p_observed_at AND current.updated_at<=p_observed_at;
END;
$$;

REVOKE ALL ON FUNCTION public.defer_collected_shop_profile(uuid,text,text,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.defer_collected_shop_profile(uuid,text,text,timestamptz,timestamptz) TO service_role;
CREATE OR REPLACE FUNCTION public.get_shop_external_profiles(p_shop_id uuid)
RETURNS TABLE(provider text,profile_url text,username text,display_name text,biography text,address text,category text,
  image_url text,website_url text,last_verified_at timestamptz,is_shared boolean)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public,pg_temp AS $$
  SELECT p.provider,p.profile_url,CASE WHEN p.provider='instagram' THEN p.external_id ELSE NULL END,p.display_name,p.biography,
    p.address,p.category,p.image_url,p.website_url,p.checked_at,
    CASE WHEN p.provider='instagram' THEN EXISTS(SELECT 1 FROM public.shop_external_profiles other JOIN public.shops s ON s.id=other.shop_id
      WHERE other.provider='instagram' AND other.external_id=p.external_id AND other.shop_id<>p.shop_id AND other.status='verified' AND s.status='active' AND (other.managed_by='manual' OR EXISTS(SELECT 1 FROM public.shop_external_profiles parent WHERE parent.shop_id=other.shop_id AND parent.provider='naver' AND parent.status='verified' AND parent.profile_url=other.source_url))) ELSE false END
  FROM public.shop_external_profiles p JOIN public.shops s ON s.id=p.shop_id AND s.status='active'
  WHERE p.shop_id=p_shop_id AND p.status='verified' AND p.profile_url IS NOT NULL
    AND (p.provider='naver' OR p.managed_by='manual' OR EXISTS(SELECT 1 FROM public.shop_external_profiles parent WHERE parent.shop_id=p.shop_id AND parent.provider='naver' AND parent.status='verified' AND parent.profile_url=p.source_url)) ORDER BY p.provider;
$$;

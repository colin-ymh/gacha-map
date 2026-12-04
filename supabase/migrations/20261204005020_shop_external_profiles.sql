-- Evidence is private. Public clients receive only verified, projected profiles.
CREATE TABLE public.shop_external_profiles (
  shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('naver','instagram')),
  status text NOT NULL DEFAULT 'unlinked' CHECK (status IN ('unlinked','verified','needs_review','rejected')),
  managed_by text NOT NULL DEFAULT 'collector' CHECK (managed_by IN ('collector','manual')),
  profile_url text,
  external_id text,
  display_name text CHECK (length(display_name)<=300),
  biography text CHECK (length(biography)<=2000),
  address text CHECK (length(address)<=1000),
  category text CHECK (length(category)<=200),
  image_url text CHECK (image_url IS NULL OR image_url ~ '^https://([A-Za-z0-9-]+[.])*(cdninstagram[.]com|fbcdn[.]net|pstatic[.]net)/'),
  website_url text CHECK (website_url IS NULL OR website_url ~ '^https://[^/@[:space:]]+([/?#].*)?$'),
  source_url text,
  source_name text,
  source_address text,
  source_lat double precision,
  source_lng double precision,
  evidence_kind text NOT NULL DEFAULT 'pending_source' CHECK (evidence_kind IN ('pending_source','naver_public_search','naver_local_link')),
  source_raw_place_id bigint REFERENCES public.raw_places(id) ON DELETE SET NULL,
  source_fingerprint text CHECK (source_fingerprint IS NULL OR source_fingerprint ~ '^[a-f0-9]{64}$'),
  pending_profile jsonb,
  checked_at timestamptz,
  next_check_at timestamptz NOT NULL DEFAULT now(),
  last_error text CHECK (length(last_error)<=100),
  content_access_status text NOT NULL DEFAULT 'not_checked' CHECK (content_access_status IN ('not_checked','available','unavailable')),
  content_checked_at timestamptz,
  content_retry_at timestamptz,
  metadata_checked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id,provider),
  CHECK (status<>'verified' OR (profile_url IS NOT NULL AND external_id IS NOT NULL AND checked_at IS NOT NULL)),
  CHECK (profile_url IS NULL OR
    (provider='naver' AND external_id ~ '^[0-9]{3,30}$' AND profile_url='https://m.place.naver.com/place/'||external_id||'/home') OR
    (provider='instagram' AND external_id ~ '^[a-z0-9_][a-z0-9._]{0,29}$' AND external_id !~ '[.]$|[.][.]'
      AND external_id NOT IN ('p','reel','reels','stories','explore','accounts','direct','about')
      AND profile_url='https://www.instagram.com/'||external_id||'/'))
);
CREATE INDEX shop_external_profiles_due_idx ON public.shop_external_profiles(next_check_at,shop_id)
  WHERE managed_by='collector' AND status<>'rejected';
CREATE INDEX shop_external_profiles_identity_idx ON public.shop_external_profiles(provider,external_id) WHERE status='verified';
CREATE UNIQUE INDEX shop_external_profiles_naver_unique_idx ON public.shop_external_profiles(external_id)
  WHERE provider='naver' AND status='verified';
CREATE INDEX shop_external_profiles_raw_idx ON public.shop_external_profiles(source_raw_place_id);
ALTER TABLE public.shop_external_profiles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shop_external_profiles FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.shop_external_profiles TO service_role;

CREATE FUNCTION public.shop_profile_names_match(p_left text,p_right text) RETURNS boolean
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=public,pg_temp AS $$
  WITH names AS (SELECT
    lower(regexp_replace(coalesce(p_left,''),'[^가-힣a-zA-Z0-9]','','g')) AS a,
    lower(regexp_replace(coalesce(p_right,''),'[^가-힣a-zA-Z0-9]','','g')) AS b)
  SELECT length(a)>=2 AND length(b)>=2
    AND a NOT IN ('가챠','가챠샵','가챠숍','소품샵','장난감','인형뽑기')
    AND b NOT IN ('가챠','가챠샵','가챠숍','소품샵','장난감','인형뽑기')
    AND (a=b OR (length(replace(a,'가챠',''))>=6 AND replace(a,'가챠','')=replace(b,'가챠',''))) FROM names;
$$;

CREATE FUNCTION public.upsert_collected_shop_profile(p_profile jsonb) RETURNS text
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
BEGIN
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
    OR coalesce(regexp_replace(v_target.address,'[^가-힣a-zA-Z0-9]','','g'),'')=''
    OR lower(regexp_replace(v_target.address,'[^가-힣a-zA-Z0-9]','','g')) IS DISTINCT FROM lower(regexp_replace(p_profile->>'source_address','[^가-힣a-zA-Z0-9]','','g'))
    OR 6371000*sqrt(power(radians(v_target.lat-v_lat),2)+power(radians(v_target.lng-v_lng)*cos(radians((v_target.lat+v_lat)/2)),2))>100 THEN
    RAISE EXCEPTION 'Collected profile does not identify this active shop';
  END IF;
  IF EXISTS (SELECT 1 FROM public.shops s WHERE s.id<>v_shop AND s.status='active'
    AND public.shop_profile_names_match(s.name,p_profile->>'source_name')
    AND lower(regexp_replace(s.address,'[^가-힣a-zA-Z0-9]','','g'))=lower(regexp_replace(p_profile->>'source_address','[^가-힣a-zA-Z0-9]','','g'))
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
  IF FOUND AND v_current.checked_at>v_checked THEN RETURN 'unchanged'; END IF;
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

CREATE FUNCTION public.defer_collected_shop_profile(p_shop_id uuid,p_provider text,p_reason text,p_retry_at timestamptz) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
BEGIN
  IF coalesce(p_provider,'') NOT IN ('naver','instagram') OR coalesce(p_reason,'') NOT IN
    ('no_unambiguous_place','no_unique_current_provider_link','no_section','rate_limit','blocked','auth','network','layout')
    OR p_retry_at IS NULL OR p_retry_at<now() OR p_retry_at>now()+interval '30 days' THEN RAISE EXCEPTION 'Invalid profile retry'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.shops WHERE id=p_shop_id AND status='active') THEN RAISE EXCEPTION 'Active shop required'; END IF;
  INSERT INTO public.shop_external_profiles AS current(shop_id,provider,last_error,next_check_at)
    VALUES(p_shop_id,p_provider,p_reason,p_retry_at)
  ON CONFLICT(shop_id,provider) DO UPDATE SET
    status=CASE WHEN current.status='verified' AND p_reason IN ('no_unambiguous_place','no_unique_current_provider_link') THEN 'needs_review' ELSE current.status END,
    last_error=p_reason,next_check_at=p_retry_at,updated_at=now()
    WHERE current.managed_by='collector' AND current.status<>'rejected';
END;
$$;

CREATE FUNCTION public.register_collected_shop_with_profiles(p_shop jsonb) RETURNS jsonb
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
  SELECT id INTO v_shop FROM public.shops WHERE candidate_group_id=v_group AND status='active' ORDER BY id LIMIT 1;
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

CREATE FUNCTION public.get_shop_external_profiles(p_shop_id uuid)
RETURNS TABLE(provider text,profile_url text,username text,display_name text,biography text,address text,category text,
  image_url text,website_url text,last_verified_at timestamptz,is_shared boolean)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public,pg_temp AS $$
  SELECT p.provider,p.profile_url,CASE WHEN p.provider='instagram' THEN p.external_id ELSE NULL END,p.display_name,p.biography,
    p.address,p.category,p.image_url,p.website_url,p.checked_at,
    CASE WHEN p.provider='instagram' THEN EXISTS(SELECT 1 FROM public.shop_external_profiles other JOIN public.shops s ON s.id=other.shop_id
      WHERE other.provider='instagram' AND other.external_id=p.external_id AND other.shop_id<>p.shop_id AND other.status='verified' AND s.status='active') ELSE false END
  FROM public.shop_external_profiles p JOIN public.shops s ON s.id=p.shop_id AND s.status='active'
  WHERE p.shop_id=p_shop_id AND p.status='verified' AND p.profile_url IS NOT NULL ORDER BY p.provider;
$$;
REVOKE ALL ON FUNCTION public.shop_profile_names_match(text,text),public.upsert_collected_shop_profile(jsonb),
  public.defer_collected_shop_profile(uuid,text,text,timestamptz),public.register_collected_shop_with_profiles(jsonb),
  public.get_shop_external_profiles(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.shop_profile_names_match(text,text),public.upsert_collected_shop_profile(jsonb),
  public.defer_collected_shop_profile(uuid,text,text,timestamptz),public.register_collected_shop_with_profiles(jsonb),
  public.get_shop_external_profiles(uuid) TO service_role;
COMMENT ON TABLE public.shop_external_profiles IS 'Private source identity/proof and incremental retry state; publish only verified projections.';

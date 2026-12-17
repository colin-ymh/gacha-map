-- Exact-source review memory. Automatic reviews remain machine provenance.
CREATE TABLE public.gacha_product_name_source_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.gacha_products(id) ON DELETE CASCADE,
  policy_version text NOT NULL CHECK (policy_version = 'official_text_review:v1'),
  source_fingerprint text NOT NULL CHECK (source_fingerprint ~ '^[a-f0-9]{64}$'),
  manufacturer text NOT NULL,
  original_name text NOT NULL,
  source_url text NOT NULL,
  source_content_hash text NOT NULL DEFAULT repeat('0',64) CHECK (source_content_hash ~ '^[a-f0-9]{64}$'),
  source_excerpt text CHECK (length(source_excerpt) <= 14000),
  name_ko text,
  draft jsonb,
  verification jsonb,
  draft_confidence numeric(4,3) CHECK (draft_confidence BETWEEN 0 AND 1),
  verification_confidence numeric(4,3) CHECK (verification_confidence BETWEEN 0 AND 1),
  status text NOT NULL CHECK (status IN ('ready','held','error')),
  reasons text[] NOT NULL DEFAULT '{}',
  attempt_count integer NOT NULL DEFAULT 1 CHECK (attempt_count BETWEEN 1 AND 3),
  retry_after timestamptz NOT NULL,
  reviewed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (product_id, source_fingerprint, policy_version, source_content_hash),
  CHECK (status <> 'ready' OR (
    name_ko IS NOT NULL AND length(trim(name_ko)) BETWEEN 1 AND 300
    AND source_content_hash <> repeat('0',64) AND source_excerpt IS NOT NULL
    AND draft IS NOT NULL AND verification IS NOT NULL
    AND draft_confidence IS NOT NULL AND draft_confidence >= 0.95
    AND verification_confidence IS NOT NULL AND verification_confidence >= 0.95
    AND cardinality(reasons) = 0
  ))
);

ALTER TABLE public.gacha_product_name_source_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.gacha_product_name_source_reviews FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.gacha_product_name_source_reviews TO service_role;

CREATE FUNCTION public.protect_approved_product_source_review()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW IS DISTINCT FROM OLD AND EXISTS (
    SELECT 1 FROM public.gacha_product_name_candidates c
    WHERE c.source_name='collector_official_text_review'
      AND c.source_product_key='official_text_review:v1:'||OLD.id::text
      AND c.status='approved'
  ) THEN
    RAISE EXCEPTION 'Approved source review evidence is immutable';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.protect_approved_product_source_review() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER protect_approved_product_source_review
  BEFORE UPDATE ON public.gacha_product_name_source_reviews
  FOR EACH ROW EXECUTE FUNCTION public.protect_approved_product_source_review();

CREATE FUNCTION public.approve_gacha_product_source_review(p_review_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r public.gacha_product_name_source_reviews;
  p public.gacha_products;
  target_product_id uuid;
  candidate_id uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  SELECT product_id INTO STRICT target_product_id
  FROM public.gacha_product_name_source_reviews WHERE id = p_review_id;
  -- Serialize all reviews for a product before inspecting or changing its name.
  SELECT * INTO STRICT p FROM public.gacha_products
  WHERE id = target_product_id FOR UPDATE;
  SELECT * INTO STRICT r FROM public.gacha_product_name_source_reviews
  WHERE id = p_review_id FOR UPDATE;
  IF r.product_id <> p.id OR r.status <> 'ready'
    OR r.policy_version <> 'official_text_review:v1'
    OR r.draft_confidence < 0.95 OR r.verification_confidence < 0.95
    OR cardinality(r.reasons) <> 0
    OR r.verification->>'decision' IS DISTINCT FROM 'approve'
    OR r.verification->>'full_name_preserved' IS DISTINCT FROM 'true'
    OR r.verification->>'proper_nouns_resolved' IS DISTINCT FROM 'true'
    OR r.verification->>'supported_by_source' IS DISTINCT FROM 'true'
    OR jsonb_typeof(r.verification->'issues') IS DISTINCT FROM 'array'
    OR r.verification->'issues' <> '[]'::jsonb
    OR jsonb_typeof(r.draft->'segments') IS DISTINCT FROM 'array'
    OR jsonb_array_length(r.draft->'segments') = 0
    OR r.name_ko IS NULL OR r.name_ko !~ '[가-힣]'
    OR r.name_ko ~ '[ぁ-ヿ一-鿿?？]'
  THEN
    RAISE EXCEPTION 'Review is not eligible for approval';
  END IF;
  IF p.status <> 'active' OR p.source_type <> 'official'
    OR p.manufacturer IS DISTINCT FROM r.manufacturer
    OR coalesce(p.name_ja,p.name) IS DISTINCT FROM r.original_name
    OR p.source_url IS DISTINCT FROM r.source_url
  THEN
    RAISE EXCEPTION 'Product source changed after review';
  END IF;
  IF p.name_ko IS NOT NULL THEN RETURN NULL; END IF;

  INSERT INTO public.gacha_product_name_candidates AS nc (
    product_id,locale,name,normalized_name,source_type,source_name,
    source_url,source_product_key,confidence,status,is_primary
  ) VALUES (
    p.id,'ko',r.name_ko,regexp_replace(lower(trim(r.name_ko)),'\s+',' ','g'),
    'machine','collector_official_text_review',r.source_url,
    'official_text_review:v1:'||r.id::text,
    least(r.draft_confidence,r.verification_confidence),'pending',false
  ) ON CONFLICT (product_id,locale,normalized_name,source_type,source_name)
  DO UPDATE SET source_url=excluded.source_url,
    source_product_key=excluded.source_product_key,confidence=excluded.confidence,
    status='pending',is_primary=false
  RETURNING nc.id INTO candidate_id;
  PERFORM public.approve_gacha_product_name_candidate(candidate_id,NULL);
  RETURN candidate_id;
END;
$$;

REVOKE ALL ON FUNCTION public.approve_gacha_product_source_review(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_gacha_product_source_review(uuid) TO service_role;

COMMENT ON TABLE public.gacha_product_name_source_reviews IS
  'Service-only exact-source machine review memory. Not official Korean names or human approval.';

-- Private Instagram evidence; existing user/owner reports are never modified.
CREATE TABLE public.gacha_instagram_posts (
  account_username text NOT NULL CHECK (account_username ~ '^[A-Za-z0-9._]{1,30}$'),
  external_id text NOT NULL CHECK (external_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  original_username text NOT NULL CHECK (original_username ~ '^[A-Za-z0-9._]{1,30}$'),
  CHECK (lower(original_username) = lower(account_username)),
  caption text NOT NULL CHECK (length(caption) <= 30000),
  permalink text NOT NULL CHECK (permalink ~ '^https://(www\.)?instagram\.com/(p|reel)/[A-Za-z0-9_-]+/?(\?.*)?$'),
  published_at timestamptz NOT NULL,
  fetched_at timestamptz NOT NULL,
  content_hash text NOT NULL CHECK (content_hash ~ '^[a-f0-9]{64}$'),
  notices jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(notices) = 'array'),
  PRIMARY KEY (account_username, external_id)
);
CREATE TABLE public.gacha_instagram_offers (
  account_username text NOT NULL,
  external_id text NOT NULL,
  item_key text NOT NULL CHECK (length(item_key) BETWEEN 1 AND 100),
  shop_id uuid REFERENCES public.shops(id) ON DELETE CASCADE,
  product_id uuid REFERENCES public.gacha_products(id) ON DELETE CASCADE,
  observed_title text NOT NULL CHECK (length(observed_title) <= 300),
  price_krw integer CHECK (price_krw IS NULL OR price_krw BETWEEN 1 AND 1000000),
  price_unit text NOT NULL CHECK (price_unit IN ('per_play','per_piece','set','unknown')),
  announcement text NOT NULL CHECK (announcement IN ('arrived','restocked','sold_out','planned','unknown')),
  status text NOT NULL CHECK (status IN ('accepted','needs_review')),
  reasons jsonb NOT NULL CHECK (jsonb_typeof(reasons) = 'array'),
  evidence_text text NOT NULL CHECK (length(evidence_text) <= 2000),
  PRIMARY KEY (account_username, external_id, item_key),
  FOREIGN KEY (account_username, external_id) REFERENCES public.gacha_instagram_posts(account_username, external_id) ON DELETE CASCADE,
  CHECK (status <> 'accepted' OR (shop_id IS NOT NULL AND product_id IS NOT NULL AND announcement IN ('arrived','restocked','sold_out'))),
  CHECK (status <> 'accepted' OR price_krw IS NULL OR price_unit <> 'unknown')
);
CREATE INDEX gacha_instagram_offers_shop_product_idx
  ON public.gacha_instagram_offers(shop_id, product_id);
CREATE INDEX gacha_instagram_offers_product_idx ON public.gacha_instagram_offers(product_id);
CREATE INDEX gacha_instagram_posts_published_idx ON public.gacha_instagram_posts(published_at DESC);
CREATE TABLE public.gacha_instagram_collector_state (
  username text PRIMARY KEY CHECK (username ~ '^[A-Za-z0-9._]{1,30}$'),
  next_cursor text CHECK (length(next_cursor) <= 4096),
  last_checked_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.gacha_instagram_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gacha_instagram_offers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gacha_instagram_collector_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.gacha_instagram_posts, public.gacha_instagram_offers, public.gacha_instagram_collector_state FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.gacha_instagram_posts, public.gacha_instagram_offers, public.gacha_instagram_collector_state TO service_role;

CREATE FUNCTION public.ingest_gacha_instagram_post(p_post jsonb, p_offers jsonb)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  v_account text := p_post->>'account_username';
  v_external text := p_post->>'external_id';
  v_fetched timestamptz := (p_post->>'fetched_at')::timestamptz;
  v_published timestamptz := (p_post->>'published_at')::timestamptz;
  v_existing public.gacha_instagram_posts%ROWTYPE;
BEGIN
  IF jsonb_typeof(p_post) IS DISTINCT FROM 'object' OR jsonb_typeof(p_offers) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid Instagram ingestion payload';
  END IF;
  IF jsonb_array_length(p_offers) > 100 OR v_fetched IS NULL OR v_published IS NULL
     OR v_account IS NULL OR v_external IS NULL
     OR v_account !~ '^[A-Za-z0-9._]{1,30}$' OR v_external !~ '^[A-Za-z0-9_-]{1,100}$'
     OR lower(p_post->>'original_username') IS DISTINCT FROM lower(v_account)
     OR coalesce(p_post->>'content_hash','') !~ '^[a-f0-9]{64}$'
     OR v_fetched > now() + interval '5 minutes' OR v_published > now() + interval '5 minutes' THEN
    RAISE EXCEPTION 'Invalid Instagram ingestion payload';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_offers) item
    WHERE jsonb_typeof(item) IS DISTINCT FROM 'object'
      OR coalesce(item->>'status','') NOT IN ('accepted','needs_review')
      OR jsonb_typeof(item->'reasons') IS DISTINCT FROM 'array') THEN
    RAISE EXCEPTION 'Invalid Instagram offer payload';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('instagram:' || v_account || ':' || v_external, 0));
  SELECT * INTO v_existing FROM public.gacha_instagram_posts
    WHERE account_username = v_account AND external_id = v_external FOR UPDATE;
  IF FOUND AND v_existing.fetched_at > v_fetched THEN RETURN 'unchanged'; END IF;
  IF FOUND AND v_existing.content_hash = p_post->>'content_hash' THEN
    UPDATE public.gacha_instagram_posts SET fetched_at = greatest(fetched_at, v_fetched)
      WHERE account_username = v_account AND external_id = v_external;
    RETURN 'unchanged';
  END IF;
  INSERT INTO public.gacha_instagram_posts
    (account_username,external_id,original_username,caption,permalink,published_at,fetched_at,content_hash,notices)
  VALUES (v_account,v_external,p_post->>'original_username',p_post->>'caption',p_post->>'permalink',v_published,v_fetched,p_post->>'content_hash',coalesce(p_post->'notices','[]'::jsonb))
  ON CONFLICT (account_username,external_id) DO UPDATE SET
    original_username=excluded.original_username, caption=excluded.caption, permalink=excluded.permalink,
    published_at=excluded.published_at, fetched_at=excluded.fetched_at, content_hash=excluded.content_hash, notices=excluded.notices;
  -- Replace only this collector post's derived offers. User/owner data is untouched.
  DELETE FROM public.gacha_instagram_offers WHERE account_username=v_account AND external_id=v_external;
  INSERT INTO public.gacha_instagram_offers
    (account_username,external_id,item_key,shop_id,product_id,observed_title,price_krw,price_unit,announcement,status,reasons,evidence_text)
  SELECT v_account,v_external,r.item_key,r.shop_id,r.product_id,r.observed_title,r.price_krw,r.price_unit,r.announcement,
    CASE WHEN r.status='accepted' AND sh.id IS NOT NULL AND gp.id IS NOT NULL THEN 'accepted' ELSE 'needs_review' END,
    coalesce(r.reasons,'[]'::jsonb) || CASE WHEN r.status='accepted' AND (sh.id IS NULL OR gp.id IS NULL) THEN '["inactive_shop_or_product"]'::jsonb ELSE '[]'::jsonb END,
    r.evidence_text
  FROM jsonb_to_recordset(p_offers) AS r(item_key text,shop_id uuid,product_id uuid,observed_title text,price_krw integer,price_unit text,announcement text,status text,reasons jsonb,evidence_text text)
  LEFT JOIN public.shops sh ON sh.id=r.shop_id AND sh.status='active'
  LEFT JOIN public.gacha_products gp ON gp.id=r.product_id AND gp.status='active';
  RETURN 'saved';
END;
$$;

CREATE FUNCTION public.get_shop_instagram_offers(p_shop_id uuid, p_limit integer DEFAULT 20)
RETURNS TABLE(product_id uuid, product_name_ko text, official_image_url text, price_krw integer, price_unit text, announcement text, observed_at timestamptz, source_url text, source_account text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp AS $$
  WITH latest AS (
    SELECT DISTINCT ON (o.product_id) o.product_id,p.name_ko,p.official_image_url,o.price_krw,o.price_unit,o.announcement,
      sp.published_at,sp.permalink,sp.account_username
    FROM public.gacha_instagram_offers o
    JOIN public.gacha_instagram_posts sp USING (account_username,external_id)
    JOIN public.shops s ON s.id=o.shop_id AND s.status='active'
    JOIN public.gacha_products p ON p.id=o.product_id AND p.status='active'
    WHERE o.shop_id=p_shop_id AND o.status='accepted'
      AND sp.published_at >= now()-interval '14 days' AND sp.published_at <= now()
    ORDER BY o.product_id,sp.published_at DESC,sp.external_id DESC,sp.account_username
  )
  SELECT * FROM latest ORDER BY published_at DESC,product_id LIMIT greatest(1,least(coalesce(p_limit,20),50));
$$;
REVOKE ALL ON FUNCTION public.ingest_gacha_instagram_post(jsonb,jsonb), public.get_shop_instagram_offers(uuid,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ingest_gacha_instagram_post(jsonb,jsonb), public.get_shop_instagram_offers(uuid,integer) TO service_role;

COMMENT ON TABLE public.gacha_instagram_posts IS 'Private collector evidence; never expose raw captions to public clients.';
COMMENT ON FUNCTION public.get_shop_instagram_offers(uuid,integer) IS 'Latest accepted Instagram announcements from the past 14 days, not live stock. Service-only.';

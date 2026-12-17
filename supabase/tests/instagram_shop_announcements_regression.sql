-- Main session only, after the approved migration. No fixture survives rollback.
BEGIN;
DO $$
DECLARE
  r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF has_table_privilege(r,'public.gacha_instagram_posts','SELECT')
      OR has_table_privilege(r,'public.gacha_instagram_offers','SELECT')
      OR has_table_privilege(r,'public.gacha_instagram_collector_state','SELECT')
      OR has_function_privilege(r,'public.ingest_gacha_instagram_post(jsonb,jsonb)','EXECUTE')
      OR has_function_privilege(r,'public.get_shop_instagram_offers(uuid,integer)','EXECUTE') THEN
      RAISE EXCEPTION 'Private Instagram access leaked to %',r;
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_class WHERE oid IN (
      'public.gacha_instagram_posts'::regclass,'public.gacha_instagram_offers'::regclass,
      'public.gacha_instagram_collector_state'::regclass) AND NOT relrowsecurity) THEN
    RAISE EXCEPTION 'Instagram RLS missing';
  END IF;
END $$;
SET LOCAL ROLE service_role;
DO $$
DECLARE
  shop_a uuid := gen_random_uuid();
  shop_b uuid := gen_random_uuid();
  product_a uuid := gen_random_uuid();
  hidden_product uuid := gen_random_uuid();
  fixture_account text := 'regression_' || left(replace(gen_random_uuid()::text,'-',''),16);
  base_post jsonb;
  base_offer jsonb;
  changed_offer jsonb;
  n integer;
  baseline_reports bigint;
BEGIN
  SELECT count(*) INTO baseline_reports FROM public.shop_gacha_products;
  INSERT INTO public.shops(id,name,address,lat,lng) VALUES
    (shop_a,'Instagram regression A','회귀검증로 123',37.5,127.0),
    (shop_b,'Instagram regression B','회귀검증로 456',37.5,127.0);
  INSERT INTO public.gacha_products(id,manufacturer,name,normalized_name,name_ko,source_url,status) VALUES
    (product_a,'regression',product_a::text,product_a::text,'회귀검증 상품','https://example.invalid/instagram-test','active'),
    (hidden_product,'regression',hidden_product::text,hidden_product::text,'비공개 회귀검증','https://example.invalid/instagram-test','hidden');
  base_post := jsonb_build_object('account_username',fixture_account,'original_username',fixture_account,
    'external_id','post_a','caption','회귀검증 상품 1회 5000원 입고 완료',
    'permalink','https://www.instagram.com/p/RegressionA/',
    'published_at',now()-interval '2 hours','fetched_at',now()-interval '1 minute',
    'content_hash',repeat('a',64),'notices','[]'::jsonb);
  base_offer := jsonb_build_object('item_key','item_a','shop_id',shop_a,'product_id',product_a,
    'observed_title','회귀검증 상품','price_krw',5000,'price_unit','per_play',
    'announcement','arrived','status','accepted','reasons','[]'::jsonb,'evidence_text','1회 5000원 입고 완료');
  IF public.ingest_gacha_instagram_post(base_post,jsonb_build_array(base_offer)) <> 'saved' THEN
    RAISE EXCEPTION 'Initial save failed';
  END IF;
  IF public.ingest_gacha_instagram_post(base_post,jsonb_build_array(base_offer)) <> 'unchanged' THEN
    RAISE EXCEPTION 'Identical replay was not idempotent';
  END IF;
  SELECT count(*) INTO n FROM public.gacha_instagram_offers WHERE account_username=fixture_account;
  IF n<>1 THEN RAISE EXCEPTION 'Duplicate offers after replay'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.get_shop_instagram_offers(shop_a,20)
    WHERE product_id=product_a AND price_krw=5000 AND price_unit='per_play') THEN
    RAISE EXCEPTION 'Accepted announcement missing from read RPC';
  END IF;
  IF EXISTS (SELECT 1 FROM public.get_shop_instagram_offers(shop_b,20)) THEN
    RAISE EXCEPTION 'Branch offers leaked';
  END IF;

  -- Invalid replacement must roll back both the post and its derived offers.
  BEGIN
    PERFORM public.ingest_gacha_instagram_post(base_post || jsonb_build_object('content_hash',repeat('b',64)),
      jsonb_build_array(base_offer,base_offer || '{"item_key":"bad","price_krw":-1}'::jsonb));
    RAISE EXCEPTION 'Invalid offer accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  IF NOT EXISTS (SELECT 1 FROM public.gacha_instagram_posts WHERE account_username=fixture_account AND content_hash=repeat('a',64)) THEN
    RAISE EXCEPTION 'Failed replacement partially updated evidence';
  END IF;
  SELECT count(*) INTO n FROM public.gacha_instagram_offers WHERE account_username=fixture_account;
  IF n<>1 THEN RAISE EXCEPTION 'Failed replacement changed derived rows'; END IF;

  -- A source/catalog/route hash change replaces only this post's derived rows.
  changed_offer := base_offer || jsonb_build_object('shop_id',shop_b,'price_krw',6000);
  PERFORM public.ingest_gacha_instagram_post(base_post || jsonb_build_object('content_hash',repeat('c',64),'fetched_at',now()),jsonb_build_array(changed_offer));
  IF EXISTS (SELECT 1 FROM public.get_shop_instagram_offers(shop_a,20))
    OR NOT EXISTS (SELECT 1 FROM public.get_shop_instagram_offers(shop_b,20) WHERE price_krw=6000) THEN
    RAISE EXCEPTION 'Changed mapping/price did not replace post offers';
  END IF;
  IF public.ingest_gacha_instagram_post(base_post,jsonb_build_array(base_offer)) <> 'unchanged' THEN
    RAISE EXCEPTION 'Older result overwrote current evidence';
  END IF;

  -- Latest sold-out beats the previous arrival; missing prices stay null.
  PERFORM public.ingest_gacha_instagram_post(base_post || jsonb_build_object('external_id','post_b',
    'published_at',now()-interval '1 hour','content_hash',repeat('d',64)),
    jsonb_build_array(changed_offer || '{"announcement":"sold_out","price_krw":null}'::jsonb));
  IF NOT EXISTS (SELECT 1 FROM public.get_shop_instagram_offers(shop_b,20)
    WHERE announcement='sold_out' AND price_krw IS NULL) THEN
    RAISE EXCEPTION 'Latest sold-out or undisclosed price lost';
  END IF;
  SELECT count(*) INTO n FROM public.get_shop_instagram_offers(shop_b,20);
  IF n<>1 THEN RAISE EXCEPTION 'Read RPC did not deduplicate product'; END IF;

  -- Stale, future, planned, unreviewed and inactive product rows never surface.
  PERFORM public.ingest_gacha_instagram_post(base_post || jsonb_build_object('external_id','stale','published_at',now()-interval '15 days'),jsonb_build_array(base_offer));
  PERFORM public.ingest_gacha_instagram_post(base_post || jsonb_build_object('external_id','future','published_at',now()+interval '1 minute'),jsonb_build_array(base_offer));
  PERFORM public.ingest_gacha_instagram_post(base_post || '{"external_id":"planned"}'::jsonb,jsonb_build_array(base_offer || '{"announcement":"planned","status":"needs_review"}'::jsonb));
  PERFORM public.ingest_gacha_instagram_post(base_post || '{"external_id":"review"}'::jsonb,jsonb_build_array(base_offer || '{"status":"needs_review"}'::jsonb));
  PERFORM public.ingest_gacha_instagram_post(base_post || '{"external_id":"hidden"}'::jsonb,jsonb_build_array(base_offer || jsonb_build_object('product_id',hidden_product)));
  IF EXISTS (SELECT 1 FROM public.get_shop_instagram_offers(shop_a,20)) THEN
    RAISE EXCEPTION 'Filtered announcement leaked';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.gacha_instagram_offers WHERE account_username=fixture_account
    AND external_id='hidden' AND status='needs_review' AND reasons ? 'inactive_shop_or_product') THEN
    RAISE EXCEPTION 'Inactive product was not quarantined';
  END IF;
  BEGIN
    PERFORM public.ingest_gacha_instagram_post(base_post || '{"original_username":"different_account"}'::jsonb,'[]'::jsonb);
    RAISE EXCEPTION 'Mismatched source account accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM='Mismatched source account accepted' THEN RAISE; END IF;
  END;
  IF (SELECT count(*) FROM public.shop_gacha_products) <> baseline_reports THEN
    RAISE EXCEPTION 'Existing user/owner reports modified';
  END IF;
END $$;
ROLLBACK;

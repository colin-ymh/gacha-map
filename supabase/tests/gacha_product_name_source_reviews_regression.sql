-- Run in dev after migration; all fixtures are rolled back.
BEGIN;
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claim.role','service_role',true);
DO $$
DECLARE
  p_id uuid := gen_random_uuid();
  r_id uuid;
  c_id uuid;
  result_id uuid;
BEGIN
  IF has_function_privilege('anon','public.approve_gacha_product_source_review(uuid)','EXECUTE')
    OR has_function_privilege('authenticated','public.approve_gacha_product_source_review(uuid)','EXECUTE')
    OR has_table_privilege('authenticated','public.gacha_product_name_source_reviews','INSERT')
  THEN RAISE EXCEPTION 'Unexpected public access'; END IF;
  INSERT INTO public.gacha_products(id,manufacturer,name,name_ja,normalized_name,source_type,source_url,status)
  VALUES(p_id,'takara_tomy_arts','テスト 全2種','テスト 全2種',p_id::text,'official',
    'https://www.takaratomy-arts.co.jp/items/item.html?n=Y999999','active');
  INSERT INTO public.gacha_product_name_source_reviews(
    product_id,policy_version,source_fingerprint,manufacturer,original_name,source_url,
    source_content_hash,source_excerpt,name_ko,draft,verification,
    draft_confidence,verification_confidence,status,retry_after
  ) VALUES(p_id,'official_text_review:v1',repeat('a',64),'takara_tomy_arts','テスト 全2種',
    'https://www.takaratomy-arts.co.jp/items/item.html?n=Y999999',repeat('b',64),
    'テスト 全2種。マスコットの商品です。','테스트 전체 2종',
    '{"segments":[{"ja":"テスト 全2種","ko":"테스트 전체 2종"}]}',
    '{"decision":"approve","full_name_preserved":true,"proper_nouns_resolved":true,"supported_by_source":true,"issues":[]}',
    0.98,0.98,'ready',now()) RETURNING id INTO r_id;
  -- A changed official description is a new revision, not an overwrite of the
  -- evidence referenced by an earlier approved candidate.
  INSERT INTO public.gacha_product_name_source_reviews(
    product_id,policy_version,source_fingerprint,manufacturer,original_name,source_url,
    source_content_hash,status,retry_after
  ) VALUES(p_id,'official_text_review:v1',repeat('a',64),'takara_tomy_arts','テスト 全2種',
    'https://www.takaratomy-arts.co.jp/items/item.html?n=Y999999',repeat('c',64),'held',now());
  IF (SELECT count(*) FROM public.gacha_product_name_source_reviews WHERE product_id=p_id) <> 2
  THEN RAISE EXCEPTION 'Source revision history missing'; END IF;
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  BEGIN
    PERFORM public.approve_gacha_product_source_review(r_id);
    RAISE EXCEPTION 'Unauthorized approval succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claim.role','service_role',true);
  UPDATE public.gacha_product_name_source_reviews SET verification=jsonb_set(verification,'{supported_by_source}','false') WHERE id=r_id;
  BEGIN
    PERFORM public.approve_gacha_product_source_review(r_id);
    RAISE EXCEPTION 'Unsupported evidence approval succeeded';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Review is not eligible for approval' THEN RAISE; END IF;
  END;
  UPDATE public.gacha_product_name_source_reviews SET verification=jsonb_set(verification,'{supported_by_source}','true') WHERE id=r_id;
  UPDATE public.gacha_product_name_source_reviews SET status='held' WHERE id=r_id;
  BEGIN
    PERFORM public.approve_gacha_product_source_review(r_id);
    RAISE EXCEPTION 'Held approval succeeded';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Review is not eligible for approval' THEN RAISE; END IF;
  END;
  UPDATE public.gacha_product_name_source_reviews SET status='ready' WHERE id=r_id;
  UPDATE public.gacha_products SET name_ja='別の商品' WHERE id=p_id;
  BEGIN
    PERFORM public.approve_gacha_product_source_review(r_id);
    RAISE EXCEPTION 'Changed source approval succeeded';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Product source changed after review' THEN RAISE; END IF;
  END;
  UPDATE public.gacha_products SET name_ja='テスト 全2種',name_ko='기존 이름' WHERE id=p_id;
  SELECT public.approve_gacha_product_source_review(r_id) INTO result_id;
  IF result_id IS NOT NULL OR (SELECT name_ko FROM public.gacha_products WHERE id=p_id)<>'기존 이름'
  THEN RAISE EXCEPTION 'Existing name overwritten'; END IF;
  UPDATE public.gacha_products SET name_ko=NULL WHERE id=p_id;
  SELECT public.approve_gacha_product_source_review(r_id) INTO c_id;
  IF NOT EXISTS(SELECT 1 FROM public.gacha_products p JOIN public.gacha_product_name_candidates c
    ON c.product_id=p.id WHERE p.id=p_id AND p.name_ko='테스트 전체 2종'
    AND c.id=c_id AND c.status='approved' AND c.is_primary
    AND c.source_type='machine' AND c.source_name='collector_official_text_review'
    AND c.source_product_key='official_text_review:v1:'||r_id::text)
  THEN RAISE EXCEPTION 'Approved provenance mismatch'; END IF;
  BEGIN
    UPDATE public.gacha_product_name_source_reviews SET name_ko='바뀐 이름' WHERE id=r_id;
    RAISE EXCEPTION 'Approved evidence was mutated';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Approved source review evidence is immutable' THEN RAISE; END IF;
  END;
END $$;
ROLLBACK;

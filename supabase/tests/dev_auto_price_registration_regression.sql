-- Dev only. Synthetic SQL fixtures are always rolled back; never use as real price evidence.
BEGIN;
SET LOCAL ROLE service_role;
DO $regression$
DECLARE s record; p uuid; registration uuid := gen_random_uuid(); payload jsonb; result jsonb; caught boolean := false;
BEGIN
  SELECT sh.id,sh.name,sh.address INTO s FROM public.shops sh
  WHERE sh.status='active' AND (SELECT count(*) FROM public.shops other WHERE other.address=sh.address)=1
  ORDER BY sh.id LIMIT 1;
  IF s.id IS NULL THEN RAISE EXCEPTION 'fixture_shop_missing'; END IF;
  SELECT gp.id INTO p FROM public.gacha_products gp WHERE gp.status='active'
    AND NOT EXISTS (SELECT 1 FROM public.shop_gacha_products sgp WHERE sgp.shop_id=s.id AND sgp.gacha_product_id=gp.id)
    ORDER BY gp.id LIMIT 1;
  IF p IS NULL THEN RAISE EXCEPTION 'fixture_product_missing'; END IF;
  payload := jsonb_build_object('projectRef','epcsyfirxeqzjfnltcai','policy','explicit-text-v1','generatedAt',now(),
    'rows',jsonb_build_array(jsonb_build_object('id',registration,'shopId',s.id,'shopName',s.name,'shopAddress',s.address,
      'productId',p,'priceKrw',5000,'observedAt',now()-interval '1 day','publishedAt',now())));
  result := public.register_dev_auto_prices(payload);
  IF result->0->>'status' IS DISTINCT FROM 'inserted' THEN RAISE EXCEPTION 'insert_failed'; END IF;
  result := public.register_dev_auto_prices(payload);
  IF result->0->>'reason' IS DISTINCT FROM 'existing_registration' THEN RAISE EXCEPTION 'replay_failed'; END IF;
  result := public.register_dev_auto_prices(jsonb_set(payload,'{rows,0,priceKrw}','99999'::jsonb));
  IF result->0->>'reason' IS DISTINCT FROM 'existing_registration'
    OR NOT EXISTS (SELECT 1 FROM public.shop_gacha_products WHERE id=registration AND price_krw=5000 AND source='admin' AND availability_status='unknown' AND reported_by IS NULL AND created_at=updated_at)
    OR (SELECT count(*) FROM public.shop_gacha_products WHERE shop_id=s.id AND gacha_product_id=p) <> 1 THEN RAISE EXCEPTION 'existing_price_changed_or_duplicated'; END IF;
  BEGIN
    PERFORM public.register_dev_auto_prices(jsonb_set(payload,'{rows}',(payload->'rows')||(payload->'rows')||(payload->'rows')||(payload->'rows')||(payload->'rows')||(payload->'rows')));
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'batch_limit_5' THEN RAISE; END IF;
    caught := true;
  END;
  IF NOT caught THEN RAISE EXCEPTION 'batch_limit_not_enforced'; END IF;
END;
$regression$;
SET LOCAL ROLE anon;
DO $permissions$ BEGIN
  BEGIN
    PERFORM public.register_dev_auto_prices('{}'::jsonb);
    RAISE EXCEPTION 'anon_unexpectedly_allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $permissions$;
SET LOCAL ROLE authenticated;
DO $permissions$ BEGIN
  BEGIN
    PERFORM public.register_dev_auto_prices('{}'::jsonb);
    RAISE EXCEPTION 'authenticated_unexpectedly_allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $permissions$;
SELECT true AS dev_auto_price_regression_passed;
ROLLBACK;

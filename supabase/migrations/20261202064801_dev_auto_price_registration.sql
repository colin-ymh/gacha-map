-- Dev-only automatic price registration. Approved 2026-12-02; do not apply to prod.
-- Version copied from the successful dev MCP migration history (CLI unavailable).
CREATE FUNCTION public.register_dev_auto_prices(b jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $gacha_rpc$DECLARE r jsonb; outcome jsonb := '[]'::jsonb; reason text;
BEGIN
  IF jsonb_typeof(b) IS DISTINCT FROM 'object' OR b->>'projectRef' IS DISTINCT FROM 'epcsyfirxeqzjfnltcai' OR b->>'policy' IS DISTINCT FROM 'explicit-text-v1' OR jsonb_typeof(b->'rows') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'invalid_dev_batch'; END IF;
  IF jsonb_array_length(b->'rows') > 5 THEN RAISE EXCEPTION 'batch_limit_5'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(b->'rows') AS x WHERE (x->>'priceKrw') IS NULL OR (x->>'priceKrw')::integer NOT BETWEEN 1 AND 1000000 OR x->>'observedAt' IS NULL OR x->>'publishedAt' IS NULL OR x->>'shopId' IS NULL OR x->>'productId' IS NULL OR x->>'id' IS NULL) THEN RAISE EXCEPTION 'invalid_price_row'; END IF;
  IF b->>'generatedAt' IS NULL THEN RAISE EXCEPTION 'missing_batch_date'; END IF;
  IF (b->>'generatedAt')::timestamptz < now() - interval '1 hour' OR (b->>'generatedAt')::timestamptz > now() + interval '1 minute' THEN RAISE EXCEPTION 'stale_batch'; END IF;
  PERFORM set_config('lock_timeout', '5s', true);
  PERFORM set_config('statement_timeout', '15s', true);
  LOCK TABLE public.shop_gacha_products IN SHARE ROW EXCLUSIVE MODE;
  FOR r IN SELECT value FROM jsonb_array_elements(b->'rows') LOOP
    reason := NULL;
    PERFORM 1 FROM public.shops WHERE id=(r->>'shopId')::uuid AND status='active' AND name=r->>'shopName' AND address=r->>'shopAddress' FOR SHARE;
    IF NOT FOUND THEN reason := 'shop_changed_or_inactive'; END IF;
    IF (SELECT count(*) FROM public.shops WHERE address=r->>'shopAddress') > 1 THEN reason := 'ambiguous_shop_address'; END IF;
    PERFORM 1 FROM public.gacha_products WHERE id=(r->>'productId')::uuid AND status='active' FOR SHARE;
    IF NOT FOUND THEN reason := 'product_changed_or_inactive'; END IF;
    IF (r->>'observedAt')::timestamptz < now()-interval '14 days' OR (r->>'observedAt')::timestamptz > (r->>'publishedAt')::timestamptz OR (r->>'publishedAt')::timestamptz > now() THEN reason := 'observation_expired_or_future'; END IF;
    IF EXISTS (SELECT 1 FROM public.shop_gacha_products WHERE shop_id=(r->>'shopId')::uuid AND gacha_product_id=(r->>'productId')::uuid) THEN reason := 'existing_registration'; END IF;
    IF reason IS NULL THEN
      INSERT INTO public.shop_gacha_products(id,shop_id,gacha_product_id,price_krw,source,availability_status,reported_by)
      VALUES((r->>'id')::uuid,(r->>'shopId')::uuid,(r->>'productId')::uuid,(r->>'priceKrw')::integer,'admin','unknown',NULL);
    END IF;
    outcome := outcome || jsonb_build_array(jsonb_build_object('id',r->>'id','status',CASE WHEN reason IS NULL THEN 'inserted' ELSE 'skipped' END,'reason',reason));
  END LOOP;
  RETURN outcome;
END;$gacha_rpc$;
REVOKE ALL ON FUNCTION public.register_dev_auto_prices(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_dev_auto_prices(jsonb) TO service_role;

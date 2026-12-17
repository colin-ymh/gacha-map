-- 승인된 데이터 등록 배치. 2026-11-28 dev/prod 적용 및 검증 완료. 스키마/설정 변경 없음.
-- 메인 세션 Supabase MCP: dev 10:10:13Z 적용/재실행 검증 -> prod 10:10:44Z 적용/API 검증.
-- 출처/관찰일/기계 사진/JAN/대상 ID: external-price-reviewed-20261128.json
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15s';
-- 중복 검사 후 동시 신규 등록이 끼어드는 일을 방지한다. 실패 시 전체 롤백.
LOCK TABLE public.shops, public.shop_gacha_products IN SHARE ROW EXCLUSIVE MODE;
DO $batch$
DECLARE
  v_shop uuid := 'e3e3e4b1-968d-4475-8faf-d898523b31d2';
  v_row record;
BEGIN
  IF ('2026-11-21'::date::timestamp AT TIME ZONE 'Asia/Seoul') < now() - interval '14 days' THEN
    RAISE EXCEPTION 'Price observation expired; re-review source';
  END IF;
  IF EXISTS (SELECT 1 FROM public.shops WHERE id=v_shop) THEN
    IF NOT EXISTS (SELECT 1 FROM public.shops WHERE id=v_shop AND name='텐바이텐 대학로점'
      AND address='서울특별시 종로구 대학로12길 31 자유빌딩 1층' AND status='active'
      AND lat=37.5827324 AND lng=127.0035394) THEN
      RAISE EXCEPTION 'Shop snapshot changed';
    END IF;
  ELSE
    IF EXISTS (SELECT 1 FROM public.shops WHERE name ILIKE '%텐바이텐%'
      OR address LIKE '%대학로12길 31%' OR address LIKE '%동숭동 1-45%') THEN
      RAISE EXCEPTION 'Possible existing shop; review before registration';
    END IF;
    INSERT INTO public.shops(id,name,address,lat,lng,phone,status)
      VALUES(v_shop,'텐바이텐 대학로점','서울특별시 종로구 대학로12길 31 자유빌딩 1층',
        37.5827324,127.0035394,'02-741-9010','active');
  END IF;
  FOR v_row IN SELECT * FROM (VALUES
      ('5085f040-b04d-40d3-9b56-3643ec27b198'::uuid, '5503a255-804b-4683-88b8-174dec30b058'::uuid, 4000),
      ('dfe3dfb5-befb-4735-ab51-40c49bd1f7b9'::uuid, 'd421f6d6-41f1-4f43-a343-0e341f5bec5f'::uuid, 5000)
    ) AS items(id,product_id,price_krw)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM public.gacha_products WHERE id=v_row.product_id AND status='active') THEN
      RAISE EXCEPTION 'Inactive or missing product';
    END IF;
    IF EXISTS (SELECT 1 FROM public.shop_gacha_products WHERE id=v_row.id) THEN
      IF NOT EXISTS (SELECT 1 FROM public.shop_gacha_products WHERE id=v_row.id AND shop_id=v_shop
        AND gacha_product_id=v_row.product_id AND price_krw=v_row.price_krw
        AND source='admin' AND availability_status='unknown' AND reported_by IS NULL) THEN
        RAISE EXCEPTION 'Existing registration changed';
      END IF;
      CONTINUE;
    END IF;
    IF EXISTS (SELECT 1 FROM public.shop_gacha_products WHERE shop_id=v_shop AND gacha_product_id=v_row.product_id) THEN
      RAISE EXCEPTION 'Existing user/owner/admin registration; no overwrite';
    END IF;
    INSERT INTO public.shop_gacha_products(id,shop_id,gacha_product_id,price_krw,source,availability_status,reported_by)
      VALUES(v_row.id,v_shop,v_row.product_id,v_row.price_krw,'admin','unknown',NULL);
  END LOOP;
END;
$batch$;
COMMIT;
-- 등록 후 ID/금액/출처 구분/상태를 별도 읽기 쿼리와 API로 검증한다.

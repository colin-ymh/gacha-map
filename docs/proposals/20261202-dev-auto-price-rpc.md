# 개발 가격 자동 등록 RPC — 승인 및 개발 적용 완료

## 반영 범위
개발 DB(epcsyfirxeqzjfnltcai)에 public.register_dev_auto_prices(jsonb) 함수 1개를 추가한다. 테이블/컬럼/환경/배포/운영 DB는 변경하지 않는다. 함수는 SECURITY INVOKER이며 PUBLIC/anon/authenticated 호출을 차단하고 service_role만 실행할 수 있다.

CLI의 register-dev --apply-dev yes가 이 함수만 호출한다. 개발 URL/ref가 다르면 클라이언트를 만들지 않는다. 실행 전 비공개 감사 JSON을 저장하고, 결과를 확인한 뒤 completed로 바꾼다. 외부 원문이나 모델 출력은 직접 RPC에 전달하지 않고 자동 적격성 검사를 거친 최대 5건만 사용한다.

원문 동일 구간의 정식 상품명/기존 승인 별칭·1회 원화·실제 관찰일을 요구한다. 모호한 구간/날짜/가격·광고·사진 단독 근거는 검수 대기로 남긴다. DB에서 활성 상태/지점 이름·주소/만료/기존 등록을 다시 검사한다. 기존 사용자/사업자/관리자 가격은 수정하지 않는다. 신규 행은 admin/unknown/reported_by=null이다. 출처·해시·가격/날짜 인용은 비공개 감사 파일에 보존한다.

## 검토용 SQL
사용자 `ㄱㄱ` 승인 후 메인 세션이 dev에만 적용했다. 실제 기록 버전은 20261202064801이며 [migration](../../supabase/migrations/20261202064801_dev_auto_price_registration.sql)에 보존했다. 로컬 Supabase CLI가 없어 MCP가 생성한 migration 이력 버전을 그대로 사용했다. prod에는 적용하지 않았다.

```sql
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
```

## 검증 및 제한
- 동일 등록 SQL의 실제 dev INSERT 및 재실행 skip을 트랜잭션 안에서 assertion으로 검증하고 rollback했다. 테스트 가격의 영속 행은 0건이다.
- 저장 실제 원문 36건/최신 개발 카탈로그 10,100건 재평가 결과 자동 적격 신규 가격은 0건이었다. 억지로 자료를 승인하지 않았다.
- 실제 설치된 함수에서 service_role INSERT→재실행 skip 및 기존 4,000원 보호를 rollback 검증했다. anon/authenticated의 실제 호출 거절, SECURITY INVOKER/search_path, 실행 권한도 확인했다.
- register-dev --apply-dev yes의 실제 HTTP RPC 호출 및 completed 감사 저장이 성공했다. 적격 신규가 없어 inserted=0/skipped=0이다. 기본 register-dev는 여전히 쓰기 없는 dry-run이다.
- 재실행 가능한 [SQL 회귀](../../supabase/tests/dev_auto_price_registration_regression.sql)에서 삽입/중복/기존 가격/최대 5건/호출 권한을 검증했다. 테스트 가격은 전부 rollback했다.
- 적용 전후 보안 advisory의 시각 필드를 제외해 비교한 결과 신규 지적은 0개다. 기존 지적은 이 범위에서 수정하지 않았다.
- 자동화 일정 및 운영 자동 등록은 활성화하지 않았다. 운영 적용 승인 전 이 개발 전용 migration을 prod에 일괄 적용하지 않는다.

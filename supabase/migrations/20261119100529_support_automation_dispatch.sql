CREATE FUNCTION public.support_automation_candidates(p_since timestamptz, p_limit integer DEFAULT 20)
RETURNS TABLE(source text, source_id uuid)
LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT candidates.source, candidates.source_id FROM (
    SELECT 'report'::text AS source, r.id AS source_id, r.created_at
    FROM public.reports r LEFT JOIN public.support_cases c ON c.report_id = r.id
    WHERE r.status = 'pending' AND r.created_at >= p_since AND (
      c.id IS NULL OR (c.status IN ('pending', 'retry', 'needs_information') AND (
        c.source_hash <> public.support_snapshot_hash(to_jsonb(r)) OR c.status = 'pending' OR
        (c.status = 'retry' AND c.updated_at < now() - interval '15 minutes'))))
    UNION ALL
    SELECT 'application'::text, a.id, a.created_at
    FROM public.shop_owner_applications a LEFT JOIN public.support_cases c ON c.application_id = a.id
    WHERE a.status = 'pending' AND a.created_at >= p_since AND (
      c.id IS NULL OR (c.status IN ('pending', 'retry', 'needs_information') AND (
        c.source_hash <> public.support_snapshot_hash(to_jsonb(a)) OR c.status = 'pending' OR
        (c.status = 'retry' AND c.updated_at < now() - interval '15 minutes'))))
  ) candidates ORDER BY candidates.created_at, candidates.source_id
  LIMIT least(greatest(coalesce(p_limit, 20), 1), 50)
$$;

-- Queue insertion and its outbox acknowledgement must commit together.
CREATE FUNCTION public.deliver_support_app_notification(p_delivery_id uuid)
RETURNS public.support_case_deliveries LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_case_id uuid;
  v_case public.support_cases;
  v_delivery public.support_case_deliveries;
  v_claim uuid := gen_random_uuid();
  v_notification uuid;
  v_body text;
BEGIN
  SELECT case_id INTO STRICT v_case_id FROM public.support_case_deliveries WHERE id = p_delivery_id;
  SELECT * INTO STRICT v_case FROM public.support_cases WHERE id = v_case_id FOR UPDATE;
  SELECT * INTO STRICT v_delivery FROM public.support_case_deliveries WHERE id = p_delivery_id FOR UPDATE;
  IF v_delivery.channel <> 'app' THEN RAISE EXCEPTION 'app_delivery_required'; END IF;
  IF v_delivery.status = 'sent' THEN RETURN v_delivery; END IF;
  v_delivery := public.claim_support_case_delivery(p_delivery_id, v_claim);
  IF v_delivery.id IS NULL THEN RETURN NULL; END IF;
  v_body := CASE v_case.status
    WHEN 'applied' THEN '접수하신 요청이 반영되었습니다. 앱에서 처리 결과를 확인해 주세요.'
    WHEN 'rejected' THEN '사업자 상태 확인 결과 신청이 반려되었습니다. 신청 내역과 이메일을 확인해 주세요.'
    WHEN 'needs_information' THEN '요청 처리에 추가 정보가 필요합니다. 신청 계정 이메일의 보완 안내를 확인하거나 문의하기로 접수번호를 알려주세요.'
    ELSE '외부 확인 서비스 연결이 지연되어 자동 재시도 중입니다.' END;
  v_notification := public.enqueue_notification(v_case.requester_id,
    CASE WHEN v_case.source = 'application' THEN 'shop_owner_update' ELSE 'report_result' END,
    '가챠맵 문의 처리 안내', v_body,
    jsonb_strip_nulls(jsonb_build_object(
      'type', CASE WHEN v_case.source = 'application' THEN 'shop_owner_update' ELSE 'report_result' END,
      'report_id', v_case.report_id, 'application_id', v_case.application_id, 'shop_id', v_case.shop_id)));
  RETURN public.finish_support_case_delivery(p_delivery_id, v_claim,
    CASE WHEN v_notification IS NULL THEN 'no_push_token' ELSE 'notification:' || v_notification::text END);
END;
$$;

REVOKE ALL ON FUNCTION public.support_automation_candidates(timestamptz, integer),
  public.deliver_support_app_notification(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.support_automation_candidates(timestamptz, integer),
  public.deliver_support_app_notification(uuid) TO service_role;

-- Development only. All fixtures and mutations are rolled back, including auth users.
BEGIN;

CREATE FUNCTION pg_temp.expect_support_error(p_sql text, p_expected text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> p_expected THEN
      RAISE EXCEPTION 'Expected %, received %', p_expected, SQLERRM;
    END IF;
    RETURN;
  END;
  RAISE EXCEPTION 'Expected error %, but command succeeded', p_expected;
END;
$$;

DO $test$
DECLARE
  u_owner uuid := gen_random_uuid();
  u_other uuid := gen_random_uuid();
  s_owned uuid := gen_random_uuid();
  s_unowned uuid := gen_random_uuid();
  s_duplicate uuid := gen_random_uuid();
  r uuid;
  a uuid;
  c public.support_cases;
  repeated public.support_cases;
  delivery public.support_case_deliveries;
  command_id uuid := gen_random_uuid();
  claim_id uuid := gen_random_uuid();
  patch jsonb := '{"name":"QA 변경 이름","phone":"02-000-0000"}';
  proof jsonb;
  counter integer;
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.support_cases'::regclass) OR
     NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.support_case_deliveries'::regclass) THEN
    RAISE EXCEPTION 'RLS is not enabled';
  END IF;
  IF has_table_privilege('anon', 'public.support_cases', 'SELECT') OR
     has_table_privilege('authenticated', 'public.support_cases', 'UPDATE') OR
     has_table_privilege('authenticated', 'public.support_case_deliveries', 'SELECT') OR
     has_function_privilege('anon', 'public.register_support_case(text,text)', 'EXECUTE') OR
     has_function_privilege('authenticated', 'public.resolve_support_case(uuid,integer,uuid,text,text,jsonb,jsonb,text[])', 'EXECUTE') THEN
    RAISE EXCEPTION 'Public role has ledger access';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace
    AND proname IN ('register_support_case', 'resolve_support_case', 'claim_support_case_delivery', 'finish_support_case_delivery')
    AND prosecdef) THEN RAISE EXCEPTION 'Unexpected SECURITY DEFINER'; END IF;

  INSERT INTO auth.users(id) VALUES (u_owner), (u_other);
  UPDATE public.user_profiles SET role = 'admin' WHERE id = u_other;
  INSERT INTO public.shops(id, name, address, lat, lng, owner_id)
    VALUES (s_owned, 'QA 소유 매장', 'QA 주소', 37.5, 127.0, u_owner),
           (s_unowned, 'QA 미소유 매장', 'QA 주소', 37.6, 127.1, NULL);
  INSERT INTO public.reports(shop_id, user_id, report_type, content)
    VALUES (s_owned, u_owner, 'fix_info', 'QA 구조화 수정 요청') RETURNING id INTO r;
  c := public.register_support_case('report', r::text);
  repeated := public.register_support_case('report', r::text);
  IF c.id <> repeated.id OR c.revision <> 0 THEN RAISE EXCEPTION 'Duplicate registration'; END IF;
  proof := jsonb_build_object('source_hash', c.source_hash, 'patch_hash', public.support_snapshot_hash(patch),
    'checked_at', now(), 'authority', 'existing_owner');

  PERFORM pg_temp.expect_support_error(format(
    'SELECT public.resolve_support_case(%L,0,%L,%L,%L,%L,%L)', c.id, gen_random_uuid(),
    'apply_shop_patch', 'verified_owner_change', patch, proof || '{"patch_hash":"wrong"}'), 'verified_owner_required');
  PERFORM pg_temp.expect_support_error(format(
    'SELECT public.resolve_support_case(%L,0,%L,%L,%L,%L,%L)', c.id, gen_random_uuid(),
    'apply_shop_patch', 'verified_owner_change', patch, proof || jsonb_build_object('checked_at', now() - interval '2 days')),
    'stale_or_unbound_evidence');
  PERFORM pg_temp.expect_support_error(format(
    'SELECT public.resolve_support_case(%L,0,%L,%L,%L,%L,%L)', c.id, gen_random_uuid(),
    'apply_shop_patch', 'verified_owner_change', '{"owner_id":null}',
    proof || jsonb_build_object('patch_hash', public.support_snapshot_hash('{"owner_id":null}'))), 'invalid_shop_patch');

  c := public.resolve_support_case(c.id, 0, command_id, 'apply_shop_patch', 'verified_owner_change', patch, proof, ARRAY['slack','app']);
  repeated := public.resolve_support_case(c.id, 0, command_id, 'apply_shop_patch', 'verified_owner_change', patch, proof, ARRAY['slack','app']);
  IF c.revision <> 1 OR repeated.revision <> 1 OR c.status <> 'applied' OR
     (SELECT name FROM public.shops WHERE id = s_owned) <> 'QA 변경 이름' OR
     (SELECT status FROM public.reports WHERE id = r) <> 'reviewed' OR
     jsonb_array_length(c.decision_history) <> 1 OR
     (SELECT count(*) FROM public.support_case_deliveries WHERE case_id = c.id) <> 2 THEN
    RAISE EXCEPTION 'Atomic patch or idempotency failed';
  END IF;
  PERFORM pg_temp.expect_support_error(format(
    'SELECT public.resolve_support_case(%L,0,%L,%L,%L)', c.id, gen_random_uuid(), 'retry', 'verification_unavailable'), 'case_revision_conflict');
  PERFORM pg_temp.expect_support_error(format(
    'SELECT public.resolve_support_case(%L,1,%L,%L,%L)', c.id, gen_random_uuid(), 'retry', 'verification_unavailable'), 'case_already_resolved');
  PERFORM pg_temp.expect_support_error(format(
    'SELECT public.resolve_support_case(%L,0,%L,%L,%L)', c.id, command_id, 'retry', 'verification_unavailable'), 'command_payload_changed');

  SELECT * INTO delivery FROM public.support_case_deliveries WHERE case_id = c.id AND channel = 'slack';
  delivery := public.claim_support_case_delivery(delivery.id, claim_id);
  IF delivery.status <> 'sending' THEN RAISE EXCEPTION 'Claim failed'; END IF;
  IF (public.claim_support_case_delivery(delivery.id, gen_random_uuid())).id IS NOT NULL THEN RAISE EXCEPTION 'Delivery claimed twice'; END IF;
  PERFORM pg_temp.expect_support_error(format('SELECT public.finish_support_case_delivery(%L,%L,%L)',
    delivery.id, gen_random_uuid(), 'test-external'), 'delivery_claim_conflict');
  delivery := public.finish_support_case_delivery(delivery.id, claim_id, 'test-external');
  delivery := public.finish_support_case_delivery(delivery.id, claim_id, 'test-external');
  IF delivery.status <> 'sent' THEN RAISE EXCEPTION 'Finish failed'; END IF;
  SELECT * INTO delivery FROM public.support_case_deliveries WHERE case_id = c.id AND channel = 'app';
  delivery := public.claim_support_case_delivery(delivery.id, gen_random_uuid());
  UPDATE public.support_case_deliveries SET claimed_at = now() - interval '16 minutes' WHERE id = delivery.id;
  IF (public.claim_support_case_delivery(delivery.id, gen_random_uuid())).id IS NOT NULL THEN
    RAISE EXCEPTION 'Timed-out delivery was claimed';
  END IF;
  IF (SELECT status FROM public.support_case_deliveries WHERE id = delivery.id) <> 'review' THEN
    RAISE EXCEPTION 'Timed-out delivery would be resent';
  END IF;

  -- A second case must not overwrite a newer shop value.
  INSERT INTO public.reports(shop_id, user_id, report_type, content)
    VALUES (s_owned, u_owner, 'fix_info', 'QA 오래된 요청') RETURNING id INTO r;
  c := public.register_support_case('report', r::text);
  proof := jsonb_build_object('source_hash', c.source_hash, 'patch_hash', public.support_snapshot_hash(patch), 'checked_at', now(), 'authority', 'existing_owner');
  UPDATE public.shops SET name = 'QA 더 최근 이름' WHERE id = s_owned;
  PERFORM pg_temp.expect_support_error(format(
    'SELECT public.resolve_support_case(%L,0,%L,%L,%L,%L,%L)', c.id, gen_random_uuid(),
    'apply_shop_patch', 'verified_owner_change', patch, proof), 'target_changed');
  IF EXISTS (SELECT 1 FROM public.support_case_deliveries WHERE case_id = c.id) OR
     (SELECT status FROM public.reports WHERE id = r) <> 'pending' THEN RAISE EXCEPTION 'Conflict partially committed'; END IF;
  UPDATE public.reports SET status = 'resolved' WHERE id = r;
  PERFORM pg_temp.expect_support_error(format(
    'SELECT public.resolve_support_case(%L,0,%L,%L,%L)', c.id, gen_random_uuid(),
    'needs_information', 'missing_information'), 'source_not_pending');

  INSERT INTO public.reports(shop_id, user_id, report_type, content)
    VALUES (s_owned, u_other, 'fix_info', 'QA 타인 요청') RETURNING id INTO r;
  c := public.register_support_case('report', r::text);
  proof := jsonb_build_object('source_hash', c.source_hash, 'patch_hash', public.support_snapshot_hash(patch), 'checked_at', now(), 'authority', 'existing_owner');
  PERFORM pg_temp.expect_support_error(format(
    'SELECT public.resolve_support_case(%L,0,%L,%L,%L,%L,%L)', c.id, gen_random_uuid(),
    'apply_shop_patch', 'verified_owner_change', patch, proof), 'verified_owner_required');

  -- All four intake sources can be represented; external contacts do not acquire app identity.
  FOREACH counter IN ARRAY ARRAY[1,2] LOOP
    c := public.register_support_case(CASE WHEN counter = 1 THEN 'form' ELSE 'email' END, gen_random_uuid()::text);
    c := public.resolve_support_case(c.id, 0, gen_random_uuid(), 'needs_information', 'missing_information');
    c := public.resolve_support_case(c.id, 1, gen_random_uuid(), 'retry', 'verification_unavailable');
    IF c.status <> 'retry' OR c.requester_id IS NOT NULL THEN RAISE EXCEPTION 'External identity or retry handling failed'; END IF;
    SELECT * INTO delivery FROM public.support_case_deliveries WHERE case_id = c.id AND revision = 1;
    IF (public.claim_support_case_delivery(delivery.id, gen_random_uuid())).id IS NOT NULL THEN
      RAISE EXCEPTION 'Superseded result was claimed';
    END IF;
    IF (SELECT status FROM public.support_case_deliveries WHERE id = delivery.id) <> 'review' THEN
      RAISE EXCEPTION 'Superseded result was not held';
    END IF;
    PERFORM pg_temp.expect_support_error(format(
      'SELECT public.resolve_support_case(%L,2,%L,%L,%L,%L,%L)', c.id, gen_random_uuid(),
      'approve_application', 'verified_business', '{}', '{}'), 'verified_identity_required');
  END LOOP;

  INSERT INTO public.shop_owner_applications(type, user_id, shop_id, business_registration_number,
    representative_name, phone_number, document_paths, consent_privacy_at)
  VALUES ('claim_shop', u_other, s_unowned, '123-45-67891', 'QA', '000', ARRAY['qa/document'], now()) RETURNING id INTO a;
  c := public.register_support_case('application', a::text);
  proof := jsonb_build_object('source_hash', c.source_hash, 'checked_at', now(), 'provider', 'nts',
    'business_valid', true, 'business_status', 'active', 'authority', 'independently_verified');
  PERFORM pg_temp.expect_support_error(format(
    'SELECT public.resolve_support_case(%L,0,%L,%L,%L,%L,%L)', c.id, gen_random_uuid(),
    'approve_application', 'verified_business', '{}', proof - 'authority'), 'business_and_authority_required');
  PERFORM pg_temp.expect_support_error(format(
    'SELECT public.resolve_support_case(%L,0,%L,%L,%L,%L,%L)', c.id, gen_random_uuid(),
    'reject_application', 'business_mismatch', '{}', proof - 'business_valid' - 'business_status'), 'explicit_business_failure_required');
  c := public.resolve_support_case(c.id, 0, gen_random_uuid(), 'approve_application', 'verified_business', '{}', proof);
  IF c.status <> 'applied' OR (SELECT owner_id FROM public.shops WHERE id = s_unowned) <> u_other OR
     (SELECT status FROM public.shop_owner_applications WHERE id = a) <> 'approved' OR
     (SELECT role FROM public.user_profiles WHERE id = u_other) <> 'admin' THEN
    RAISE EXCEPTION 'Business approval or admin preservation failed';
  END IF;

  -- Existing owner conflict must roll back the case and outbox as well.
  INSERT INTO public.shop_owner_applications(type, user_id, shop_id, business_registration_number,
    representative_name, phone_number, document_paths, consent_privacy_at)
  VALUES ('claim_shop', u_other, s_owned, '123-45-67891', 'QA', '000', ARRAY['qa/document'], now()) RETURNING id INTO a;
  c := public.register_support_case('application', a::text);
  proof := proof || jsonb_build_object('source_hash', c.source_hash);
  PERFORM pg_temp.expect_support_error(format(
    'SELECT public.resolve_support_case(%L,0,%L,%L,%L,%L,%L)', c.id, gen_random_uuid(),
    'approve_application', 'verified_business', '{}', proof), 'shop_already_owned');
  IF (SELECT status FROM public.support_cases WHERE id = c.id) <> 'pending' OR
     EXISTS (SELECT 1 FROM public.support_case_deliveries WHERE case_id = c.id) THEN RAISE EXCEPTION 'Failed approval partially committed'; END IF;
  c := public.resolve_support_case(c.id, 0, gen_random_uuid(), 'retry', 'verification_unavailable');
  IF (SELECT status FROM public.shop_owner_applications WHERE id = a) <> 'pending' THEN RAISE EXCEPTION 'API outage rejected application'; END IF;
  c := public.resolve_support_case(c.id, 1, gen_random_uuid(), 'reject_application', 'business_closed', '{}',
    proof || '{"business_status":"closed"}');
  IF c.status <> 'rejected' OR (SELECT status FROM public.shop_owner_applications WHERE id = a) <> 'rejected' THEN
    RAISE EXCEPTION 'Explicit rejection failed';
  END IF;

  -- New shop path and existing coordinate / duplicate protections.
  INSERT INTO public.shop_owner_applications(type, user_id, business_registration_number,
    representative_name, phone_number, shop_name, address, lat, lng, document_paths, consent_privacy_at)
  VALUES ('new_shop', u_other, '123-45-67891', 'QA', '000', 'QA 신규 ' || gen_random_uuid(), 'QA 주소', NULL, NULL, ARRAY['qa/document'], now()) RETURNING id INTO a;
  c := public.register_support_case('application', a::text);
  proof := proof || jsonb_build_object('source_hash', c.source_hash);
  PERFORM pg_temp.expect_support_error(format(
    'SELECT public.resolve_support_case(%L,0,%L,%L,%L,%L,%L)', c.id, gen_random_uuid(),
    'approve_application', 'verified_business', '{}', proof), 'missing_coordinates');
  -- Changing the source after verification cannot make the old evidence valid.
  UPDATE public.shop_owner_applications SET lat = 37.7, lng = 127.2 WHERE id = a;
  PERFORM pg_temp.expect_support_error(format(
    'SELECT public.resolve_support_case(%L,0,%L,%L,%L,%L,%L)', c.id, gen_random_uuid(),
    'approve_application', 'verified_business', '{}', proof), 'source_changed');

  command_id := gen_random_uuid();
  c := public.refresh_support_case(c.id, 0, command_id);
  repeated := public.refresh_support_case(c.id, 0, command_id);
  IF c.revision <> 1 OR repeated.revision <> 1 OR c.evidence <> '{}' OR c.source_hash = proof->>'source_hash' THEN
    RAISE EXCEPTION 'Refresh reused stale evidence';
  END IF;
  PERFORM pg_temp.expect_support_error(format(
    'SELECT public.resolve_support_case(%L,1,%L,%L,%L,%L,%L)', c.id, gen_random_uuid(),
    'approve_application', 'verified_business', '{}', proof), 'stale_or_unbound_evidence');
  proof := proof || jsonb_build_object('source_hash', c.source_hash);
  INSERT INTO public.shops(id, name, address, lat, lng)
    SELECT s_duplicate, shop_name, address, lat, lng FROM public.shop_owner_applications WHERE id = a;
  PERFORM pg_temp.expect_support_error(format(
    'SELECT public.resolve_support_case(%L,1,%L,%L,%L,%L,%L)', c.id, gen_random_uuid(),
    'approve_application', 'verified_business', '{}', proof), 'possible_duplicate_shop');
  UPDATE public.shops SET status = 'hidden' WHERE id = s_duplicate;
  c := public.resolve_support_case(c.id, 1, gen_random_uuid(), 'approve_application', 'verified_business', '{}', proof);
  IF c.status <> 'applied' OR c.revision <> 2 OR jsonb_array_length(c.decision_history) <> 2 OR
     (SELECT count(*) FROM public.shops WHERE name = (SELECT shop_name FROM public.shop_owner_applications WHERE id = a)
       AND status = 'active' AND owner_id = u_other) <> 1 THEN
    RAISE EXCEPTION 'Supplemented new-shop approval failed';
  END IF;
  PERFORM pg_temp.expect_support_error(format('SELECT public.refresh_support_case(%L,2,%L)',
    c.id, gen_random_uuid()), 'case_already_resolved');

  INSERT INTO public.shop_owner_applications(type, user_id, shop_id, business_registration_number,
    representative_name, phone_number, document_paths, consent_privacy_at)
  VALUES ('claim_shop', u_other, s_owned, '123-45-67890', 'QA', '000', ARRAY['qa/document'], now()) RETURNING id INTO a;
  c := public.register_support_case('application', a::text);
  proof := proof || jsonb_build_object('source_hash', c.source_hash);
  PERFORM pg_temp.expect_support_error(format(
    'SELECT public.resolve_support_case(%L,0,%L,%L,%L,%L,%L)', c.id, gen_random_uuid(),
    'approve_application', 'verified_business', '{}', proof), 'invalid_biz_reg');
END;
$test$;

SET LOCAL ROLE service_role;
DO $$ DECLARE c public.support_cases;
BEGIN
  c := public.register_support_case('email', 'service-role-' || gen_random_uuid());
  c := public.resolve_support_case(c.id, 0, gen_random_uuid(), 'needs_information', 'missing_information');
  IF c.status <> 'needs_information' OR jsonb_array_length(c.decision_history) <> 1 THEN
    RAISE EXCEPTION 'Service role could not record a decision';
  END IF;
END $$;
RESET ROLE;

SET LOCAL ROLE anon;
DO $$ BEGIN
  BEGIN
    PERFORM public.register_support_case('email', 'forbidden');
    RAISE EXCEPTION 'Anonymous RPC unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM 1 FROM public.support_cases;
    RAISE EXCEPTION 'Anonymous SELECT unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;

SET LOCAL ROLE authenticated;
DO $$ BEGIN
  BEGIN
    PERFORM public.register_support_case('email', 'forbidden');
    RAISE EXCEPTION 'Authenticated RPC unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM 1 FROM public.support_case_deliveries;
    RAISE EXCEPTION 'Authenticated SELECT unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;

SELECT 'support_auto_resolution_regression passed (fixtures rolled back)' AS result;
ROLLBACK;

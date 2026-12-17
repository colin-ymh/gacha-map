-- Preserve every decision revision, including supplementation and snapshot refreshes.
ALTER TABLE public.support_cases ADD COLUMN decision_history jsonb NOT NULL DEFAULT '[]'
  CHECK (jsonb_typeof(decision_history) = 'array');

CREATE FUNCTION public.record_support_case_revision()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF NEW.revision <> OLD.revision + 1 THEN RAISE EXCEPTION 'case_revision_must_advance'; END IF;
  NEW.decision_history := OLD.decision_history || jsonb_build_array(jsonb_build_object(
    'revision', NEW.revision, 'command_id', NEW.last_command_id, 'status', NEW.status,
    'reason_code', NEW.reason_code, 'source_hash', NEW.source_hash, 'target_hash', NEW.target_hash,
    'patch', NEW.requested_patch, 'evidence', NEW.evidence, 'recorded_at', now()));
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.record_support_case_revision() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_support_case_revision() TO service_role;
CREATE TRIGGER support_case_revision_history BEFORE UPDATE ON public.support_cases
FOR EACH ROW EXECUTE FUNCTION public.record_support_case_revision();

-- Re-read changed source/target data only via an explicit versioned command.
-- Previous evidence is cleared; the trusted verifier must verify the new source hash again.
CREATE FUNCTION public.refresh_support_case(p_case_id uuid, p_expected_revision integer, p_command_id uuid)
RETURNS public.support_cases LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_case public.support_cases;
  v_report public.reports;
  v_app public.shop_owner_applications;
  v_shop public.shops;
  v_command_hash text := public.support_snapshot_hash('"refresh"'::jsonb);
BEGIN
  IF p_command_id IS NULL OR p_expected_revision IS NULL THEN RAISE EXCEPTION 'invalid_support_refresh'; END IF;
  SELECT * INTO STRICT v_case FROM public.support_cases WHERE id = p_case_id FOR UPDATE;
  IF v_case.last_command_id = p_command_id THEN
    IF v_case.last_command_hash <> v_command_hash THEN RAISE EXCEPTION 'command_payload_changed'; END IF;
    RETURN v_case;
  END IF;
  IF v_case.revision <> p_expected_revision THEN RAISE EXCEPTION 'case_revision_conflict'; END IF;
  IF v_case.status IN ('applied', 'rejected') THEN RAISE EXCEPTION 'case_already_resolved'; END IF;
  IF v_case.source = 'report' THEN
    SELECT * INTO STRICT v_report FROM public.reports WHERE id = v_case.report_id FOR UPDATE;
    IF v_report.status <> 'pending' THEN RAISE EXCEPTION 'source_not_pending'; END IF;
    v_case.source_hash := public.support_snapshot_hash(to_jsonb(v_report));
    v_case.requester_id := v_report.user_id;
    v_case.shop_id := v_report.shop_id;
  ELSIF v_case.source = 'application' THEN
    SELECT * INTO STRICT v_app FROM public.shop_owner_applications WHERE id = v_case.application_id FOR UPDATE;
    IF v_app.status <> 'pending' THEN RAISE EXCEPTION 'source_not_pending'; END IF;
    v_case.source_hash := public.support_snapshot_hash(to_jsonb(v_app));
    v_case.requester_id := v_app.user_id;
    v_case.shop_id := v_app.shop_id;
  ELSE RAISE EXCEPTION 'external_source_has_no_verified_snapshot';
  END IF;
  v_case.target_hash := NULL;
  IF v_case.shop_id IS NOT NULL THEN
    SELECT * INTO STRICT v_shop FROM public.shops WHERE id = v_case.shop_id FOR UPDATE;
    v_case.target_hash := public.support_snapshot_hash(to_jsonb(v_shop));
  END IF;
  UPDATE public.support_cases SET source_hash = v_case.source_hash, target_hash = v_case.target_hash,
    requester_id = v_case.requester_id, shop_id = v_case.shop_id,
    status = 'pending', revision = revision + 1, requested_patch = '{}', evidence = '{}', reason_code = NULL,
    last_command_id = p_command_id, last_command_hash = v_command_hash, updated_at = now()
  WHERE id = p_case_id RETURNING * INTO v_case;
  RETURN v_case;
END;
$$;
REVOKE ALL ON FUNCTION public.refresh_support_case(uuid, integer, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_support_case(uuid, integer, uuid) TO service_role;

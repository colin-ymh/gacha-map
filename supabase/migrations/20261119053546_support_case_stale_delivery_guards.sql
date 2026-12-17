-- A manual decision made after intake must not be followed by a supplementation request.
CREATE OR REPLACE FUNCTION public.record_support_case_revision()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE v_status text;
BEGIN
  IF NEW.revision <> OLD.revision + 1 THEN RAISE EXCEPTION 'case_revision_must_advance'; END IF;
  IF NEW.status IN ('needs_information', 'retry') THEN
    IF NEW.report_id IS NOT NULL THEN
      SELECT status INTO STRICT v_status FROM public.reports WHERE id = NEW.report_id FOR UPDATE;
    ELSIF NEW.application_id IS NOT NULL THEN
      SELECT status INTO STRICT v_status FROM public.shop_owner_applications WHERE id = NEW.application_id FOR UPDATE;
    ELSE v_status := 'pending';
    END IF;
    IF v_status <> 'pending' THEN RAISE EXCEPTION 'source_not_pending'; END IF;
  END IF;
  NEW.decision_history := OLD.decision_history || jsonb_build_array(jsonb_build_object(
    'revision', NEW.revision, 'command_id', NEW.last_command_id, 'status', NEW.status,
    'reason_code', NEW.reason_code, 'source_hash', NEW.source_hash, 'target_hash', NEW.target_hash,
    'patch', NEW.requested_patch, 'evidence', NEW.evidence, 'recorded_at', now()));
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_support_case_delivery(p_delivery_id uuid, p_claim_id uuid)
RETURNS public.support_case_deliveries LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_row public.support_case_deliveries;
  v_case public.support_cases;
  v_case_id uuid;
BEGIN
  IF p_claim_id IS NULL THEN RAISE EXCEPTION 'missing_delivery_claim'; END IF;
  SELECT case_id INTO STRICT v_case_id FROM public.support_case_deliveries WHERE id = p_delivery_id;
  -- Consistent case -> delivery lock order, also used when deleting a case.
  SELECT * INTO STRICT v_case FROM public.support_cases WHERE id = v_case_id FOR UPDATE;
  SELECT * INTO STRICT v_row FROM public.support_case_deliveries WHERE id = p_delivery_id FOR UPDATE;
  IF v_row.status = 'sending' AND v_row.claimed_at < now() - interval '15 minutes' THEN
    UPDATE public.support_case_deliveries SET status = 'review', updated_at = now() WHERE id = p_delivery_id;
    RETURN NULL;
  END IF;
  IF v_row.status <> 'pending' THEN RETURN NULL; END IF;
  IF v_row.revision <> v_case.revision THEN
    UPDATE public.support_case_deliveries SET status = 'review', updated_at = now() WHERE id = p_delivery_id;
    RETURN NULL;
  END IF;
  UPDATE public.support_case_deliveries SET status = 'sending', claim_id = p_claim_id, claimed_at = now(), updated_at = now()
    WHERE id = p_delivery_id RETURNING * INTO v_row;
  RETURN v_row;
END;
$$;

-- CREATE OR REPLACE preserves privileges; repeat explicitly for safe standalone review.
REVOKE ALL ON FUNCTION public.record_support_case_revision(), public.claim_support_case_delivery(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_support_case_revision(), public.claim_support_case_delivery(uuid, uuid)
  TO service_role;

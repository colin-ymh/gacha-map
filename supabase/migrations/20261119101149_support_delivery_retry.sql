ALTER TABLE public.support_case_deliveries ADD COLUMN available_at timestamptz NOT NULL DEFAULT now();

CREATE FUNCTION public.defer_support_case_delivery(p_delivery_id uuid, p_claim_id uuid, p_delay integer)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF p_delay IS NULL OR p_delay NOT BETWEEN 60 AND 86400 THEN RAISE EXCEPTION 'invalid_delivery_delay'; END IF;
  UPDATE public.support_case_deliveries SET status = 'pending', claim_id = NULL, claimed_at = NULL,
    available_at = now() + make_interval(secs => p_delay), updated_at = now()
  WHERE id = p_delivery_id AND claim_id = p_claim_id AND status = 'sending';
  IF NOT FOUND THEN RAISE EXCEPTION 'delivery_claim_conflict'; END IF;
END;
$$;

-- The trusted Gmail adapter must verify the reply's sender and private sent-message reference first.
CREATE FUNCTION public.supplement_support_application(p_case_id uuid, p_expected_revision integer, p_date date)
RETURNS public.support_cases LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_case public.support_cases;
  v_app public.shop_owner_applications;
  v_line text;
BEGIN
  IF p_date IS NULL OR p_date < date '1900-01-01' OR p_date > current_date OR p_expected_revision IS NULL THEN
    RAISE EXCEPTION 'invalid_opening_date';
  END IF;
  SELECT * INTO STRICT v_case FROM public.support_cases WHERE id = p_case_id FOR UPDATE;
  IF v_case.revision <> p_expected_revision THEN RAISE EXCEPTION 'case_revision_conflict'; END IF;
  IF v_case.source <> 'application' OR v_case.status IN ('applied', 'rejected') THEN RAISE EXCEPTION 'case_already_resolved'; END IF;
  SELECT * INTO STRICT v_app FROM public.shop_owner_applications WHERE id = v_case.application_id FOR UPDATE;
  IF v_app.status <> 'pending' THEN RAISE EXCEPTION 'source_not_pending'; END IF;
  v_line := '개업일자: ' || to_char(p_date, 'YYYY-MM-DD');
  IF position(v_line in coalesce(v_app.message, '')) > 0 THEN RETURN v_case; END IF;
  UPDATE public.shop_owner_applications SET message =
    left(regexp_replace(coalesce(message, ''), '(^|\n)[ \t]*개업(일자|연월일)[ \t]*[:：][^\n]*', '', 'g'), 10000) || E'\n' || v_line
  WHERE id = v_case.application_id;
  RETURN public.refresh_support_case(p_case_id, v_case.revision, gen_random_uuid());
END;
$$;

REVOKE ALL ON FUNCTION public.defer_support_case_delivery(uuid, uuid, integer),
  public.supplement_support_application(uuid, integer, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.defer_support_case_delivery(uuid, uuid, integer),
  public.supplement_support_application(uuid, integer, date) TO service_role;

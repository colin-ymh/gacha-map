-- Server-only resolution ledger. No scheduler or public endpoint receives write access.
CREATE TABLE public.support_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source text NOT NULL CHECK (source IN ('report', 'application', 'form', 'email')),
  source_id text NOT NULL CHECK (length(source_id) BETWEEN 1 AND 512),
  report_id uuid REFERENCES public.reports(id) ON DELETE CASCADE,
  application_id uuid REFERENCES public.shop_owner_applications(id) ON DELETE CASCADE,
  requester_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  shop_id uuid REFERENCES public.shops(id) ON DELETE CASCADE,
  source_hash text,
  target_hash text,
  rules_version text NOT NULL DEFAULT 'v1' CHECK (rules_version = 'v1'),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'needs_information', 'retry', 'applied', 'rejected')),
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  last_command_id uuid,
  last_command_hash text,
  reason_code text,
  requested_patch jsonb NOT NULL DEFAULT '{}',
  evidence jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source, source_id),
  CHECK (
    (source = 'report' AND report_id IS NOT NULL AND source_id = report_id::text AND application_id IS NULL) OR
    (source = 'application' AND application_id IS NOT NULL AND source_id = application_id::text AND report_id IS NULL) OR
    (source IN ('form', 'email') AND report_id IS NULL AND application_id IS NULL AND requester_id IS NULL AND shop_id IS NULL)
  )
);
CREATE INDEX support_cases_requester_idx ON public.support_cases(requester_id) WHERE requester_id IS NOT NULL;
CREATE INDEX support_cases_shop_idx ON public.support_cases(shop_id) WHERE shop_id IS NOT NULL;
CREATE UNIQUE INDEX support_cases_report_idx ON public.support_cases(report_id) WHERE report_id IS NOT NULL;
CREATE UNIQUE INDEX support_cases_application_idx ON public.support_cases(application_id) WHERE application_id IS NOT NULL;

-- No message bodies, addresses, documents, or credentials in the delivery ledger.
CREATE TABLE public.support_case_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES public.support_cases(id) ON DELETE CASCADE,
  revision integer NOT NULL,
  channel text NOT NULL CHECK (channel IN ('slack', 'email', 'app')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'review')),
  claim_id uuid,
  claimed_at timestamptz,
  external_id text CHECK (length(external_id) BETWEEN 1 AND 512),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (case_id, revision, channel)
);
CREATE INDEX support_case_deliveries_pending_idx ON public.support_case_deliveries(created_at)
  WHERE status = 'pending';

ALTER TABLE public.support_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_case_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.support_cases, public.support_case_deliveries FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.support_cases, public.support_case_deliveries TO service_role;

CREATE FUNCTION public.support_snapshot_hash(p_value jsonb)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path = ''
AS $$ SELECT encode(sha256(convert_to(p_value::text, 'UTF8')), 'hex') $$;
REVOKE ALL ON FUNCTION public.support_snapshot_hash(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.support_snapshot_hash(jsonb) TO service_role;

CREATE FUNCTION public.register_support_case(p_source text, p_source_id text)
RETURNS public.support_cases LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_case public.support_cases;
  v_report public.reports;
  v_app public.shop_owner_applications;
  v_shop public.shops;
BEGIN
  IF p_source IS NULL OR p_source NOT IN ('report', 'application', 'form', 'email') OR
     p_source_id IS NULL OR length(p_source_id) NOT BETWEEN 1 AND 512 THEN
    RAISE EXCEPTION 'invalid_support_source';
  END IF;
  -- Read-only on duplicates: do not silently refresh the snapshot underneath a decision.
  SELECT * INTO v_case FROM public.support_cases WHERE source = p_source AND source_id = p_source_id;
  IF FOUND THEN RETURN v_case; END IF;
  IF p_source = 'report' THEN
    SELECT * INTO STRICT v_report FROM public.reports WHERE id = p_source_id::uuid;
    IF v_report.status <> 'pending' THEN RAISE EXCEPTION 'source_not_pending'; END IF;
    v_case.report_id := v_report.id;
    v_case.requester_id := v_report.user_id;
    v_case.shop_id := v_report.shop_id;
    v_case.source_hash := public.support_snapshot_hash(to_jsonb(v_report));
  ELSIF p_source = 'application' THEN
    SELECT * INTO STRICT v_app FROM public.shop_owner_applications WHERE id = p_source_id::uuid;
    IF v_app.status <> 'pending' THEN RAISE EXCEPTION 'source_not_pending'; END IF;
    v_case.application_id := v_app.id;
    v_case.requester_id := v_app.user_id;
    v_case.shop_id := v_app.shop_id;
    v_case.source_hash := public.support_snapshot_hash(to_jsonb(v_app));
  END IF;
  IF v_case.shop_id IS NOT NULL THEN
    SELECT * INTO STRICT v_shop FROM public.shops WHERE id = v_case.shop_id;
    v_case.target_hash := public.support_snapshot_hash(to_jsonb(v_shop));
  END IF;
  INSERT INTO public.support_cases(source, source_id, report_id, application_id, requester_id, shop_id, source_hash, target_hash)
  VALUES (p_source, p_source_id, v_case.report_id, v_case.application_id, v_case.requester_id,
          v_case.shop_id, v_case.source_hash, v_case.target_hash)
  ON CONFLICT (source, source_id) DO NOTHING RETURNING * INTO v_case;
  IF NOT FOUND THEN
    SELECT * INTO STRICT v_case FROM public.support_cases WHERE source = p_source AND source_id = p_source_id;
  END IF;
  RETURN v_case;
END;
$$;

-- p_evidence must be assembled by the trusted verification server, never copied from a request body.
-- It deliberately cannot be supplied by an authenticated app user or the intake bearer token.
CREATE FUNCTION public.resolve_support_case(
  p_case_id uuid, p_expected_revision integer, p_command_id uuid,
  p_action text, p_reason text, p_patch jsonb DEFAULT '{}', p_evidence jsonb DEFAULT '{}',
  p_channels text[] DEFAULT ARRAY['slack']::text[]
)
RETURNS public.support_cases LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_case public.support_cases;
  v_report public.reports;
  v_app public.shop_owner_applications;
  v_shop public.shops;
  v_hash text;
  v_checked timestamptz;
  v_status text;
BEGIN
  IF p_command_id IS NULL OR p_expected_revision IS NULL OR p_action IS NULL OR
     p_action NOT IN ('needs_information', 'retry', 'apply_shop_patch', 'approve_application', 'reject_application') OR
     p_reason IS NULL OR p_reason NOT IN ('missing_information', 'verification_unavailable', 'verified_owner_change', 'verified_business', 'business_mismatch', 'business_closed') OR
     p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' OR p_evidence IS NULL OR jsonb_typeof(p_evidence) <> 'object' OR
     p_channels IS NULL OR cardinality(p_channels) NOT BETWEEN 1 AND 3 OR
     array_position(p_channels, NULL) IS NOT NULL OR NOT p_channels <@ ARRAY['slack', 'email', 'app']::text[] THEN
    RAISE EXCEPTION 'invalid_support_decision';
  END IF;
  v_hash := public.support_snapshot_hash(jsonb_build_array(p_action, p_reason, p_patch, p_evidence, p_channels));
  SELECT * INTO STRICT v_case FROM public.support_cases WHERE id = p_case_id FOR UPDATE;
  IF v_case.last_command_id = p_command_id THEN
    IF v_case.last_command_hash <> v_hash THEN RAISE EXCEPTION 'command_payload_changed'; END IF;
    RETURN v_case;
  END IF;
  IF v_case.revision <> p_expected_revision THEN RAISE EXCEPTION 'case_revision_conflict'; END IF;
  IF v_case.status IN ('applied', 'rejected') THEN RAISE EXCEPTION 'case_already_resolved'; END IF;
  IF 'app' = ANY(p_channels) AND v_case.requester_id IS NULL THEN RAISE EXCEPTION 'missing_app_recipient'; END IF;

  IF p_action IN ('needs_information', 'retry') THEN
    IF (p_action = 'needs_information' AND p_reason <> 'missing_information') OR
       (p_action = 'retry' AND p_reason <> 'verification_unavailable') OR p_patch <> '{}' OR p_evidence <> '{}' THEN
      RAISE EXCEPTION 'invalid_support_decision';
    END IF;
    v_status := p_action;
  ELSE
    IF v_case.source NOT IN ('report', 'application') THEN RAISE EXCEPTION 'verified_identity_required'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_evidence) AS k(key)
       WHERE key NOT IN ('source_hash', 'patch_hash', 'checked_at', 'provider', 'business_status', 'business_valid', 'authority')) THEN
      RAISE EXCEPTION 'invalid_evidence_fields';
    END IF;
    v_checked := (p_evidence->>'checked_at')::timestamptz;
    IF v_checked IS NULL OR v_checked < now() - interval '24 hours' OR v_checked > now() + interval '5 minutes' OR
       (p_evidence->>'source_hash') IS DISTINCT FROM v_case.source_hash THEN
      RAISE EXCEPTION 'stale_or_unbound_evidence';
    END IF;
    IF v_case.report_id IS NOT NULL THEN
      SELECT * INTO STRICT v_report FROM public.reports WHERE id = v_case.report_id FOR UPDATE;
      IF v_report.status <> 'pending' OR public.support_snapshot_hash(to_jsonb(v_report)) <> v_case.source_hash THEN
        RAISE EXCEPTION 'source_changed';
      END IF;
    ELSE
      SELECT * INTO STRICT v_app FROM public.shop_owner_applications WHERE id = v_case.application_id FOR UPDATE;
      IF v_app.status <> 'pending' OR public.support_snapshot_hash(to_jsonb(v_app)) <> v_case.source_hash THEN
        RAISE EXCEPTION 'source_changed';
      END IF;
    END IF;
    IF v_case.shop_id IS NOT NULL THEN
      SELECT * INTO STRICT v_shop FROM public.shops WHERE id = v_case.shop_id FOR UPDATE;
      IF public.support_snapshot_hash(to_jsonb(v_shop)) <> v_case.target_hash THEN RAISE EXCEPTION 'target_changed'; END IF;
    END IF;

    IF p_action = 'apply_shop_patch' THEN
      IF v_case.source <> 'report' OR p_reason <> 'verified_owner_change' OR v_report.report_type <> 'fix_info' OR
         v_case.requester_id IS NULL OR v_shop.owner_id IS DISTINCT FROM v_case.requester_id OR v_shop.status IS DISTINCT FROM 'active' OR
         (p_evidence->>'authority') IS DISTINCT FROM 'existing_owner' OR
         (p_evidence->>'patch_hash') IS DISTINCT FROM public.support_snapshot_hash(p_patch) THEN
        RAISE EXCEPTION 'verified_owner_required';
      END IF;
      IF p_patch = '{}' OR EXISTS (SELECT 1 FROM jsonb_each(p_patch) AS e(key, value)
         WHERE key NOT IN ('name', 'description', 'phone', 'opening_hours') OR
               jsonb_typeof(value) NOT IN ('string', 'null') OR length(value #>> '{}') > 2000) OR
         (p_patch ? 'name' AND (jsonb_typeof(p_patch->'name') <> 'string' OR length(btrim(p_patch->>'name')) NOT BETWEEN 1 AND 100)) THEN
        RAISE EXCEPTION 'invalid_shop_patch';
      END IF;
      UPDATE public.shops SET
        name = CASE WHEN p_patch ? 'name' THEN btrim(p_patch->>'name') ELSE name END,
        description = CASE WHEN p_patch ? 'description' THEN p_patch->>'description' ELSE description END,
        phone = CASE WHEN p_patch ? 'phone' THEN p_patch->>'phone' ELSE phone END,
        opening_hours = CASE WHEN p_patch ? 'opening_hours' THEN p_patch->>'opening_hours' ELSE opening_hours END
      WHERE id = v_case.shop_id;
      UPDATE public.reports SET status = 'reviewed' WHERE id = v_case.report_id;
      v_status := 'applied';
    ELSE
      IF v_case.source <> 'application' OR p_patch <> '{}' OR
         (p_evidence->>'provider') IS DISTINCT FROM 'nts' THEN RAISE EXCEPTION 'business_evidence_required'; END IF;
      IF p_action = 'approve_application' THEN
        IF p_reason <> 'verified_business' OR (p_evidence->>'business_valid') IS DISTINCT FROM 'true' OR
           (p_evidence->>'business_status') IS DISTINCT FROM 'active' OR
           (p_evidence->>'authority') IS DISTINCT FROM 'independently_verified' OR
           v_app.consent_privacy_at IS NULL OR COALESCE(cardinality(v_app.document_paths), 0) = 0 THEN
          RAISE EXCEPTION 'business_and_authority_required';
        END IF;
        PERFORM public.approve_shop_owner_application(v_case.application_id, 'support:v1:verified_business', false);
        v_status := 'applied';
      ELSE
        IF NOT COALESCE(((p_reason = 'business_mismatch' AND (p_evidence->>'business_valid') = 'false') OR
                (p_reason = 'business_closed' AND (p_evidence->>'business_status') = 'closed')), false) THEN
          RAISE EXCEPTION 'explicit_business_failure_required';
        END IF;
        UPDATE public.shop_owner_applications SET status = 'rejected', admin_note = 'support:v1:' || p_reason
        WHERE id = v_case.application_id;
        v_status := 'rejected';
      END IF;
    END IF;
  END IF;
  UPDATE public.support_cases SET status = v_status, revision = revision + 1,
    last_command_id = p_command_id, last_command_hash = v_hash, reason_code = p_reason,
    requested_patch = p_patch, evidence = p_evidence, updated_at = now()
  WHERE id = p_case_id RETURNING * INTO v_case;
  INSERT INTO public.support_case_deliveries(case_id, revision, channel)
    SELECT v_case.id, v_case.revision, c FROM (SELECT DISTINCT unnest(p_channels) AS c) AS channels;
  RETURN v_case;
END;
$$;

CREATE FUNCTION public.claim_support_case_delivery(p_delivery_id uuid, p_claim_id uuid)
RETURNS public.support_case_deliveries LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE v_row public.support_case_deliveries;
BEGIN
  IF p_claim_id IS NULL THEN RAISE EXCEPTION 'missing_delivery_claim'; END IF;
  SELECT * INTO STRICT v_row FROM public.support_case_deliveries WHERE id = p_delivery_id FOR UPDATE;
  -- A timed-out sender may have already transmitted. Require reconciliation, never resend blindly.
  IF v_row.status = 'sending' AND v_row.claimed_at < now() - interval '15 minutes' THEN
    UPDATE public.support_case_deliveries SET status = 'review', updated_at = now() WHERE id = p_delivery_id;
    RETURN NULL;
  END IF;
  IF v_row.status <> 'pending' THEN RETURN NULL; END IF;
  UPDATE public.support_case_deliveries SET status = 'sending', claim_id = p_claim_id, claimed_at = now(), updated_at = now()
    WHERE id = p_delivery_id RETURNING * INTO v_row;
  RETURN v_row;
END;
$$;

CREATE FUNCTION public.finish_support_case_delivery(p_delivery_id uuid, p_claim_id uuid, p_external_id text DEFAULT NULL)
RETURNS public.support_case_deliveries LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE v_row public.support_case_deliveries;
BEGIN
  SELECT * INTO STRICT v_row FROM public.support_case_deliveries WHERE id = p_delivery_id FOR UPDATE;
  IF p_claim_id IS NULL OR v_row.claim_id IS DISTINCT FROM p_claim_id THEN RAISE EXCEPTION 'delivery_claim_conflict'; END IF;
  IF v_row.status = 'sent' AND v_row.external_id IS NOT DISTINCT FROM p_external_id THEN RETURN v_row; END IF;
  IF v_row.status NOT IN ('sending', 'review') THEN RAISE EXCEPTION 'delivery_not_sending'; END IF;
  UPDATE public.support_case_deliveries SET status = CASE WHEN p_external_id IS NULL THEN 'review' ELSE 'sent' END,
    external_id = p_external_id, updated_at = now() WHERE id = p_delivery_id RETURNING * INTO v_row;
  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.register_support_case(text, text),
  public.resolve_support_case(uuid, integer, uuid, text, text, jsonb, jsonb, text[]),
  public.claim_support_case_delivery(uuid, uuid), public.finish_support_case_delivery(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_support_case(text, text),
  public.resolve_support_case(uuid, integer, uuid, text, text, jsonb, jsonb, text[]),
  public.claim_support_case_delivery(uuid, uuid), public.finish_support_case_delivery(uuid, uuid, text)
  TO service_role;

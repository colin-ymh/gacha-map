BEGIN;
DO $$
DECLARE
  u uuid := gen_random_uuid();
  a uuid;
  c public.support_cases;
  d public.support_case_deliveries;
  repeated public.support_case_deliveries;
  claim_id uuid := gen_random_uuid();
BEGIN
  IF has_function_privilege('anon', 'public.support_automation_candidates(timestamptz,integer)', 'EXECUTE') OR
     has_function_privilege('authenticated', 'public.supplement_support_application(uuid,integer,date)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Public dispatcher access';
  END IF;
  INSERT INTO auth.users(id) VALUES (u);
  INSERT INTO public.shop_owner_applications(type,user_id,business_registration_number,representative_name,phone_number,message)
    VALUES ('new_shop',u,'123-45-67891','QA','000','고객 설명') RETURNING id INTO a;
  IF NOT EXISTS (SELECT 1 FROM public.support_automation_candidates(now(), 50) WHERE source_id = a) THEN
    RAISE EXCEPTION 'New candidate missing';
  END IF;
  c := public.register_support_case('application', a::text);
  c := public.resolve_support_case(c.id,0,gen_random_uuid(),'needs_information','missing_information','{}','{}',ARRAY['app','slack']);
  IF EXISTS (SELECT 1 FROM public.support_automation_candidates(now(), 50) WHERE source_id = a) THEN
    RAISE EXCEPTION 'Unchanged information request selected again';
  END IF;
  SELECT * INTO d FROM public.support_case_deliveries WHERE case_id = c.id AND channel='app';
  d := public.deliver_support_app_notification(d.id);
  repeated := public.deliver_support_app_notification(d.id);
  IF d.status <> 'sent' OR d.external_id <> 'no_push_token' OR repeated.id <> d.id THEN
    RAISE EXCEPTION 'App delivery idempotence failed';
  END IF;
  c := public.supplement_support_application(c.id,1,date '2020-01-02');
  IF c.revision <> 2 OR c.status <> 'pending' OR c.evidence <> '{}' OR
     (SELECT message FROM public.shop_owner_applications WHERE id=a) <> E'고객 설명\n개업일자: 2020-01-02' THEN
    RAISE EXCEPTION 'Verified supplementation failed';
  END IF;
  c := public.supplement_support_application(c.id,2,date '2020-01-02');
  IF c.revision <> 2 THEN RAISE EXCEPTION 'Same supplement repeated'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.support_automation_candidates(now(),50) WHERE source_id=a) THEN
    RAISE EXCEPTION 'Supplemented candidate not scheduled';
  END IF;
  c := public.resolve_support_case(c.id,2,gen_random_uuid(),'needs_information','missing_information');
  SELECT * INTO d FROM public.support_case_deliveries WHERE case_id=c.id AND revision=3 AND channel='slack';
  d := public.claim_support_case_delivery(d.id,claim_id);
  PERFORM public.defer_support_case_delivery(d.id,claim_id,300);
  SELECT * INTO d FROM public.support_case_deliveries WHERE id=d.id;
  IF d.status <> 'pending' OR d.claim_id IS NOT NULL OR d.available_at < now()+interval '299 seconds' THEN
    RAISE EXCEPTION 'Known non-delivery retry failed';
  END IF;
  BEGIN
    PERFORM public.defer_support_case_delivery(d.id,claim_id,300);
    RAISE EXCEPTION 'Wrong retry claim accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'delivery_claim_conflict' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.supplement_support_application(c.id,3,current_date+1);
    RAISE EXCEPTION 'Future opening date accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'invalid_opening_date' THEN RAISE; END IF;
  END;
END $$;
SELECT 'support_dispatch_regression passed; fixtures rolled back' AS result;
ROLLBACK;

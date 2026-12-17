-- Synthetic users only. All mutations, including signup / badge triggers, roll back.
BEGIN;
SET LOCAL statement_timeout = '15s';

SELECT set_config('gacha.guard_user', gen_random_uuid()::text, true);
SELECT set_config('gacha.guard_other', gen_random_uuid()::text, true);
SELECT set_config('gacha.guard_missing', gen_random_uuid()::text, true);
SELECT set_config('gacha.guard_admin', gen_random_uuid()::text, true);

INSERT INTO auth.users (id)
VALUES (current_setting('gacha.guard_user')::uuid),
       (current_setting('gacha.guard_other')::uuid),
       (current_setting('gacha.guard_missing')::uuid),
       (current_setting('gacha.guard_admin')::uuid);
UPDATE public.user_profiles SET role = 'user'
WHERE id IN (current_setting('gacha.guard_user')::uuid,
             current_setting('gacha.guard_other')::uuid,
             current_setting('gacha.guard_missing')::uuid);
UPDATE public.user_profiles SET role = 'admin'
WHERE id = current_setting('gacha.guard_admin')::uuid;
DELETE FROM public.user_profiles WHERE id = current_setting('gacha.guard_missing')::uuid;

SET LOCAL ROLE authenticated;
DO $test$
DECLARE
  uid uuid := current_setting('gacha.guard_user')::uuid;
  other_id uuid := current_setting('gacha.guard_other')::uuid;
  missing_id uuid := current_setting('gacha.guard_missing')::uuid;
  requested_role text;
  affected integer;
BEGIN
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', uid, 'role', 'authenticated')::text, true);
  IF EXISTS (SELECT 1 FROM public.user_profiles WHERE id = other_id) THEN
    RAISE EXCEPTION 'Other profile is visible before any role change';
  END IF;

  UPDATE public.user_profiles SET nickname = 'qa_' || left(uid::text, 8),
    avatar_url = NULL, avatar_thumb_url = NULL WHERE id = uid;
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN RAISE EXCEPTION 'Normal profile update failed'; END IF;
  UPDATE public.user_profiles SET role = 'user' WHERE id = uid;
  INSERT INTO public.user_profiles (id, role) VALUES (uid, 'user')
    ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role;

  FOREACH requested_role IN ARRAY ARRAY['admin', 'shop_owner'] LOOP
    BEGIN
      UPDATE public.user_profiles SET role = requested_role WHERE id = uid;
      RAISE EXCEPTION 'Client UPDATE changed role';
    EXCEPTION WHEN insufficient_privilege THEN
      IF SQLERRM <> 'profile_role_change_forbidden' THEN RAISE; END IF;
    END;
    BEGIN
      INSERT INTO public.user_profiles (id, role) VALUES (uid, requested_role)
        ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role;
      RAISE EXCEPTION 'Client UPSERT assigned role';
    EXCEPTION WHEN insufficient_privilege THEN
      IF SQLERRM <> 'profile_role_assignment_forbidden' THEN RAISE; END IF;
    END;

    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', missing_id, 'role', 'authenticated')::text, true);
    BEGIN
      INSERT INTO public.user_profiles (id, role) VALUES (missing_id, requested_role);
      RAISE EXCEPTION 'Client INSERT assigned role';
    EXCEPTION WHEN insufficient_privilege THEN
      IF SQLERRM <> 'profile_role_assignment_forbidden' THEN RAISE; END IF;
    END;
    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', uid, 'role', 'authenticated')::text, true);
  END LOOP;

  IF (SELECT role FROM public.user_profiles WHERE id = uid) <> 'user' OR
     EXISTS (SELECT 1 FROM public.user_profiles WHERE id = other_id) THEN
    RAISE EXCEPTION 'Role escalation or cross-user visibility remains';
  END IF;
  UPDATE public.user_profiles SET nickname = 'guard_other_modified' WHERE id = other_id;
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 0 THEN RAISE EXCEPTION 'Other profile was editable'; END IF;

  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', missing_id, 'role', 'authenticated')::text, true);
  INSERT INTO public.user_profiles (id) VALUES (missing_id);
  IF (SELECT role FROM public.user_profiles WHERE id = missing_id) <> 'user' THEN
    RAISE EXCEPTION 'Default user profile creation failed';
  END IF;

  -- Even a signed-in administrator must use a server action for role changes.
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('gacha.guard_admin'),
    'role', 'authenticated', 'app_metadata', jsonb_build_object('role', 'admin'))::text, true);
  BEGIN
    UPDATE public.user_profiles SET role = 'user' WHERE id = current_setting('gacha.guard_admin')::uuid;
    RAISE EXCEPTION 'Client administrator changed role directly';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'profile_role_change_forbidden' THEN RAISE; END IF;
  END;
END;
$test$;
RESET ROLE;

SET LOCAL ROLE anon;
DO $test$
BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  IF EXISTS (SELECT 1 FROM public.user_profiles WHERE id = current_setting('gacha.guard_user')::uuid) THEN
    RAISE EXCEPTION 'Anonymous caller can read the synthetic profile';
  END IF;
  BEGIN
    INSERT INTO public.user_profiles (id, role)
      VALUES (current_setting('gacha.guard_missing')::uuid, 'admin');
    RAISE EXCEPTION 'Anonymous caller assigned role';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$test$;
RESET ROLE;

SET LOCAL ROLE service_role;
DO $test$
DECLARE
  uid uuid := current_setting('gacha.guard_user')::uuid;
  requested_role text;
  affected integer;
BEGIN
  FOREACH requested_role IN ARRAY ARRAY['shop_owner', 'admin', 'user'] LOOP
    UPDATE public.user_profiles SET role = requested_role WHERE id = uid;
    GET DIAGNOSTICS affected = ROW_COUNT;
    IF affected <> 1 OR (SELECT role FROM public.user_profiles WHERE id = uid) <> requested_role THEN
      RAISE EXCEPTION 'Server role assignment failed';
    END IF;
  END LOOP;
END;
$test$;
RESET ROLE;

DO $test$
DECLARE client_role text;
BEGIN
  FOREACH client_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF has_table_privilege(client_role, 'public.user_profiles', 'TRUNCATE') OR
       has_table_privilege(client_role, 'public.user_profiles', 'REFERENCES') OR
       has_table_privilege(client_role, 'public.user_profiles', 'TRIGGER') OR
       has_function_privilege(client_role, 'public.protect_profile_role()', 'EXECUTE') THEN
      RAISE EXCEPTION 'Client has unnecessary table / trigger privileges';
    END IF;
  END LOOP;
  IF (SELECT prosecdef FROM pg_proc WHERE oid = 'public.protect_profile_role()'::regprocedure) OR
     NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.user_profiles'::regclass) THEN
    RAISE EXCEPTION 'Invoker / RLS guard configuration changed';
  END IF;
END;
$test$;

SELECT 'profile_role_guard_regression_passed' AS result;
ROLLBACK;

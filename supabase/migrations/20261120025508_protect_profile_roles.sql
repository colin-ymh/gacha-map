-- A client's permission to edit its own profile must not permit role changes.
-- Keep server-side signup / approval and normal profile upserts compatible.
CREATE FUNCTION public.protect_profile_role()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.role IS DISTINCT FROM 'user' THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'profile_role_assignment_forbidden';
      END IF;
    ELSIF NEW.role IS DISTINCT FROM OLD.role THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'profile_role_change_forbidden';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_profile_role() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER protect_profile_role_trigger
  BEFORE INSERT OR UPDATE ON public.user_profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_profile_role();

-- These table-level privileges bypass or extend row-level editing and are not
-- needed by clients. Preserve existing SELECT / INSERT / UPDATE RLS contracts.
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.user_profiles
  FROM PUBLIC, anon, authenticated;

BEGIN;

-- Abort safely unless the existing permanent Master Admin is intact.
DO $$
DECLARE
  admin_count integer;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM auth.users
    WHERE id = '51c98974-762f-46e9-a66f-c098d92b1487'::uuid
  ) THEN
    RAISE EXCEPTION 'Permanent Master Admin Auth account not found; migration aborted';
  END IF;

  SELECT count(*) INTO admin_count
  FROM public.user_roles
  WHERE role = 'admin'::public.app_role;

  IF admin_count <> 1 OR NOT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = '51c98974-762f-46e9-a66f-c098d92b1487'::uuid
      AND role = 'admin'::public.app_role
  ) THEN
    RAISE EXCEPTION 'Expected exactly one Admin role belonging to the permanent Master Admin; migration aborted';
  END IF;
END;
$$;

-- Permanent KTL Master Admin security
-- Local migration only. Do not apply to production without approval.

DROP TRIGGER IF EXISTS on_auth_user_confirmed_assign_admin ON auth.users;
DROP FUNCTION IF EXISTS public.assign_first_admin();

CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT CASE
    WHEN _role = 'admin'::public.app_role THEN
      _user_id = '51c98974-762f-46e9-a66f-c098d92b1487'::uuid
      AND EXISTS (
        SELECT 1 FROM public.user_roles
        WHERE user_id = _user_id AND role = 'admin'::public.app_role
      )
    ELSE EXISTS (
      SELECT 1 FROM public.user_roles
      WHERE user_id = _user_id AND role = _role
    )
  END
$$;

CREATE OR REPLACE FUNCTION public.protect_permanent_master_admin_role()
RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $$
DECLARE
  master_admin_id CONSTANT uuid := '51c98974-762f-46e9-a66f-c098d92b1487'::uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.role = 'admin'::public.app_role AND OLD.user_id = master_admin_id THEN
      RAISE EXCEPTION 'Permanent Master Admin role cannot be deleted';
    END IF;
    RETURN OLD;
  END IF;

  IF NEW.role = 'admin'::public.app_role AND NEW.user_id <> master_admin_id THEN
    RAISE EXCEPTION 'Only permanent Master Admin may hold admin role';
  END IF;

  IF TG_OP = 'UPDATE'
     AND OLD.role = 'admin'::public.app_role
     AND OLD.user_id = master_admin_id
     AND (NEW.role <> 'admin'::public.app_role OR NEW.user_id <> master_admin_id) THEN
    RAISE EXCEPTION 'Permanent Master Admin role cannot be reassigned';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS protect_permanent_master_admin_role ON public.user_roles;
CREATE TRIGGER protect_permanent_master_admin_role
BEFORE INSERT OR UPDATE OR DELETE ON public.user_roles
FOR EACH ROW EXECUTE FUNCTION public.protect_permanent_master_admin_role();

REVOKE ALL PRIVILEGES ON TABLE public.user_roles FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
ON TABLE public.user_roles FROM authenticated;
GRANT SELECT ON TABLE public.user_roles TO authenticated;

-- This helper is unused by the application and need not be publicly callable.
REVOKE ALL ON FUNCTION public.admin_exists() FROM PUBLIC, anon, authenticated;

COMMIT;

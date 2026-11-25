
BEGIN;

CREATE TABLE IF NOT EXISTS public.customer_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  phone_normalized text NOT NULL UNIQUE
    CHECK (phone_normalized ~ '^[6-9][0-9]{9}$'),
  phone_verified_at timestamptz NOT NULL DEFAULT now(),
  full_name text,
  avatar_url text,
  date_of_birth date,
  gender text,
  anniversary_date date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS customer_profiles_created_at_idx
  ON public.customer_profiles (created_at DESC);

ALTER TABLE public.customer_profiles ENABLE ROW LEVEL SECURITY;

REVOKE UPDATE ON public.customer_profiles FROM authenticated;

GRANT SELECT ON public.customer_profiles TO authenticated;

GRANT UPDATE (
  full_name,
  date_of_birth,
  gender,
  anniversary_date
)
ON public.customer_profiles TO authenticated;

GRANT ALL ON public.customer_profiles TO service_role;

DROP POLICY IF EXISTS "Customers view own profile"
  ON public.customer_profiles;

CREATE POLICY "Customers view own profile"
  ON public.customer_profiles
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Customers update own profile"
  ON public.customer_profiles;

CREATE POLICY "Customers update own profile"
  ON public.customer_profiles
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Admins view customer profiles"
  ON public.customer_profiles;

CREATE POLICY "Admins view customer profiles"
  ON public.customer_profiles
  FOR SELECT TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "Admins update customer profiles"
  ON public.customer_profiles;

CREATE POLICY "Admins update customer profiles"
  ON public.customer_profiles
  FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP TRIGGER IF EXISTS customer_profiles_updated_at
  ON public.customer_profiles;

CREATE TRIGGER customer_profiles_updated_at
  BEFORE UPDATE ON public.customer_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();

CREATE OR REPLACE FUNCTION public.sync_customer_profile_from_auth()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_phone text;
BEGIN
  IF NEW.phone_confirmed_at IS NULL OR NEW.phone IS NULL THEN
    RETURN NEW;
  END IF;

  -- Existing profile: phone changes are handled by the
  -- separate verified phone-change process.
  IF TG_OP = 'UPDATE'
     AND OLD.phone IS DISTINCT FROM NEW.phone THEN
    RETURN NEW;
  END IF;

  v_phone := public.normalize_in_mobile(NEW.phone);

  IF v_phone !~ '^[6-9][0-9]{9}$' THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.customer_profiles (
    user_id,
    phone_normalized,
    phone_verified_at
  )
  VALUES (
    NEW.id,
    v_phone,
    NEW.phone_confirmed_at
  )
  ON CONFLICT (user_id) DO NOTHING;

  IF NOT EXISTS (
    SELECT 1
    FROM public.user_roles
    WHERE user_id = NEW.id
      AND role = 'admin'
  ) THEN
    INSERT INTO public.user_roles (user_id, role)
    VALUES (NEW.id, 'user')
    ON CONFLICT (user_id, role) DO NOTHING;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_phone_confirmed_customer_profile
  ON auth.users;

CREATE TRIGGER on_auth_phone_confirmed_customer_profile
  AFTER INSERT OR UPDATE OF phone, phone_confirmed_at
  ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_customer_profile_from_auth();

COMMIT;

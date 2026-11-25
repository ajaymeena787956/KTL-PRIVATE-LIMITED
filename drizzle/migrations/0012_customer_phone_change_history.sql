
BEGIN;

CREATE TABLE IF NOT EXISTS public.customer_phone_change_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  old_phone text NOT NULL,
  new_phone text NOT NULL,
  verified_at timestamptz NOT NULL DEFAULT now(),
  changed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  change_source text NOT NULL DEFAULT 'customer_otp'
    CHECK (change_source IN ('customer_otp', 'admin')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS customer_phone_history_user_idx
  ON public.customer_phone_change_history(user_id, created_at DESC);

ALTER TABLE public.customer_phone_change_history ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON public.customer_phone_change_history TO authenticated;
GRANT ALL ON public.customer_phone_change_history TO service_role;

DROP POLICY IF EXISTS "Customers view own phone history"
  ON public.customer_phone_change_history;

CREATE POLICY "Customers view own phone history"
  ON public.customer_phone_change_history
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Admins view phone history"
  ON public.customer_phone_change_history;

CREATE POLICY "Admins view phone history"
  ON public.customer_phone_change_history
  FOR SELECT TO authenticated
  USING (public.is_admin());

CREATE OR REPLACE FUNCTION public.record_verified_customer_phone_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old_phone text;
  v_new_phone text;
BEGIN
  IF OLD.phone IS NOT DISTINCT FROM NEW.phone THEN
    RETURN NEW;
  END IF;

  IF NEW.phone IS NULL OR NEW.phone_confirmed_at IS NULL THEN
    RETURN NEW;
  END IF;

  v_new_phone := public.normalize_in_mobile(NEW.phone);

  IF v_new_phone !~ '^[6-9][0-9]{9}$' THEN
    RAISE EXCEPTION 'Invalid verified Indian mobile number';
  END IF;

  SELECT phone_normalized
    INTO v_old_phone
  FROM public.customer_profiles
  WHERE user_id = NEW.id
  FOR UPDATE;

  IF v_old_phone IS NULL THEN
    RETURN NEW;
  END IF;

  IF v_old_phone = v_new_phone THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.customer_profiles
    WHERE phone_normalized = v_new_phone
      AND user_id <> NEW.id
  ) THEN
    RAISE EXCEPTION 'This mobile number is already registered';
  END IF;

  INSERT INTO public.customer_phone_change_history (
    user_id,
    old_phone,
    new_phone,
    verified_at,
    changed_by,
    change_source
  )
  VALUES (
    NEW.id,
    v_old_phone,
    v_new_phone,
    NEW.phone_confirmed_at,
    NEW.id,
    'customer_otp'
  );

  UPDATE public.customer_profiles
  SET phone_normalized = v_new_phone,
      phone_verified_at = NEW.phone_confirmed_at
  WHERE user_id = NEW.id;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_verified_customer_phone_change
  ON auth.users;

CREATE TRIGGER on_auth_verified_customer_phone_change
  AFTER UPDATE OF phone, phone_confirmed_at
  ON auth.users
  FOR EACH ROW
  WHEN (OLD.phone IS DISTINCT FROM NEW.phone)
  EXECUTE FUNCTION public.record_verified_customer_phone_change();

COMMIT;

BEGIN;

-- Customer profile foundation. Deliberately no auth.users auto-sync trigger.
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
  account_status text NOT NULL DEFAULT 'active'
    CHECK (account_status IN ('active', 'blocked')),
  blocked_reason text,
  blocked_at timestamptz,
  blocked_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS customer_profiles_created_at_idx
  ON public.customer_profiles(created_at DESC);

ALTER TABLE public.customer_profiles ENABLE ROW LEVEL SECURITY;

REVOKE UPDATE ON public.customer_profiles FROM authenticated;
GRANT SELECT ON public.customer_profiles TO authenticated;
GRANT UPDATE (full_name, date_of_birth, gender, anniversary_date)
  ON public.customer_profiles TO authenticated;
GRANT ALL ON public.customer_profiles TO service_role;

DROP POLICY IF EXISTS "Customers view own profile" ON public.customer_profiles;
CREATE POLICY "Customers view own profile"
  ON public.customer_profiles FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Customers update own profile" ON public.customer_profiles;
CREATE POLICY "Customers update own profile"
  ON public.customer_profiles FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Admins view customer profiles" ON public.customer_profiles;
CREATE POLICY "Admins view customer profiles"
  ON public.customer_profiles FOR SELECT TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "Admins update customer profiles" ON public.customer_profiles;
CREATE POLICY "Admins update customer profiles"
  ON public.customer_profiles FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP TRIGGER IF EXISTS customer_profiles_updated_at ON public.customer_profiles;
CREATE TRIGGER customer_profiles_updated_at
  BEFORE UPDATE ON public.customer_profiles
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- Customer account status history.
CREATE TABLE IF NOT EXISTS public.customer_account_status_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  old_status text,
  new_status text NOT NULL CHECK (new_status IN ('active', 'blocked')),
  reason text,
  changed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS customer_status_history_user_idx
  ON public.customer_account_status_history(user_id, created_at DESC);

ALTER TABLE public.customer_account_status_history ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.customer_account_status_history TO authenticated;
GRANT ALL ON public.customer_account_status_history TO service_role;

DROP POLICY IF EXISTS "Admins view customer status history"
  ON public.customer_account_status_history;
CREATE POLICY "Admins view customer status history"
  ON public.customer_account_status_history FOR SELECT TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "Customers view own status history"
  ON public.customer_account_status_history;
CREATE POLICY "Customers view own status history"
  ON public.customer_account_status_history FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

-- Customer device and login activity tables.
CREATE TABLE IF NOT EXISTS public.customer_login_activity (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (event_type IN (
    'login', 'logout', 'otp_verified', 'password_reset',
    'phone_changed', 'session_revoked', 'suspicious_login'
  )),
  device_name text,
  device_type text,
  browser text,
  ip_address inet,
  event_details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS customer_login_activity_user_time_idx
  ON public.customer_login_activity(user_id, created_at DESC);

ALTER TABLE public.customer_login_activity ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.customer_login_activity TO authenticated;
GRANT ALL ON public.customer_login_activity TO service_role;

DROP POLICY IF EXISTS "Customers view own login activity"
  ON public.customer_login_activity;
CREATE POLICY "Customers view own login activity"
  ON public.customer_login_activity FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Admins view customer login activity"
  ON public.customer_login_activity;
CREATE POLICY "Admins view customer login activity"
  ON public.customer_login_activity FOR SELECT TO authenticated
  USING (public.is_admin());

CREATE TABLE IF NOT EXISTS public.customer_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  device_fingerprint text NOT NULL,
  device_name text,
  device_type text,
  browser text,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  trusted boolean NOT NULL DEFAULT false,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id, device_fingerprint)
);

CREATE INDEX IF NOT EXISTS customer_devices_user_idx
  ON public.customer_devices(user_id, last_seen_at DESC);

ALTER TABLE public.customer_devices ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.customer_devices TO authenticated;
GRANT ALL ON public.customer_devices TO service_role;

DROP POLICY IF EXISTS "Customers view own devices" ON public.customer_devices;
CREATE POLICY "Customers view own devices"
  ON public.customer_devices FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Admins view customer devices" ON public.customer_devices;
CREATE POLICY "Admins view customer devices"
  ON public.customer_devices FOR SELECT TO authenticated
  USING (public.is_admin());

-- Notifications required by the new-device login RPC.
CREATE TABLE IF NOT EXISTS public.customer_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  notification_type text NOT NULL CHECK (notification_type IN (
    'order_placed', 'order_confirmed', 'order_shipped',
    'order_out_for_delivery', 'order_delivered', 'order_cancelled',
    'payment_success', 'payment_failed', 'return_update', 'refund_update',
    'support_reply', 'account_security', 'promotion', 'back_in_stock'
  )),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 150),
  message text NOT NULL CHECK (char_length(btrim(message)) BETWEEN 1 AND 1000),
  related_order_id uuid REFERENCES public.orders(id) ON DELETE SET NULL,
  action_url text,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS customer_notifications_user_idx
  ON public.customer_notifications(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS customer_notifications_unread_idx
  ON public.customer_notifications(user_id, created_at DESC)
  WHERE read_at IS NULL;

ALTER TABLE public.customer_notifications ENABLE ROW LEVEL SECURITY;
GRANT SELECT, UPDATE ON public.customer_notifications TO authenticated;
GRANT ALL ON public.customer_notifications TO service_role;

DROP POLICY IF EXISTS "Customers view own notifications"
  ON public.customer_notifications;
CREATE POLICY "Customers view own notifications"
  ON public.customer_notifications FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Customers mark own notifications read"
  ON public.customer_notifications;
CREATE POLICY "Customers mark own notifications read"
  ON public.customer_notifications FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Admins view customer notifications"
  ON public.customer_notifications;
CREATE POLICY "Admins view customer notifications"
  ON public.customer_notifications FOR SELECT TO authenticated
  USING (public.is_admin());

-- Record customer login and device activity.
CREATE OR REPLACE FUNCTION public.record_customer_login(
  _device_fingerprint text,
  _device_name text DEFAULT NULL,
  _device_type text DEFAULT NULL,
  _browser text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  _user_id uuid := auth.uid();
  _device_id uuid;
  _fingerprint text := btrim(_device_fingerprint);
  _is_new_device boolean := false;
BEGIN
  IF _user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF _fingerprint IS NULL OR length(_fingerprint) < 16
     OR length(_fingerprint) > 128 THEN
    RAISE EXCEPTION 'Invalid device fingerprint';
  END IF;

  INSERT INTO public.customer_devices (
    user_id, device_fingerprint, device_name, device_type, browser, last_seen_at
  )
  VALUES (
    _user_id, _fingerprint, left(_device_name, 120),
    left(_device_type, 40), left(_browser, 120), now()
  )
  ON CONFLICT (user_id, device_fingerprint)
  DO UPDATE SET
    device_name = EXCLUDED.device_name,
    device_type = EXCLUDED.device_type,
    browser = EXCLUDED.browser,
    last_seen_at = now(),
    revoked_at = NULL
  RETURNING id, (xmax = 0) INTO _device_id, _is_new_device;

  INSERT INTO public.customer_login_activity (
    user_id, event_type, device_name, device_type, browser, event_details
  )
  VALUES (
    _user_id, 'login', left(_device_name, 120),
    left(_device_type, 40), left(_browser, 120),
    jsonb_build_object('device_id', _device_id)
  );

  IF _is_new_device THEN
    INSERT INTO public.customer_notifications (
      user_id, notification_type, title, message, action_url
    )
    VALUES (
      _user_id, 'account_security', 'New device login',
      'Your account was accessed from a new device: ' ||
        COALESCE(NULLIF(left(_device_name, 120), ''), 'Unknown device') ||
        ' (' || COALESCE(NULLIF(left(_browser, 120), ''), 'Unknown browser') || ').',
      '/account/security'
    );
  END IF;

  RETURN _device_id;
END;
$$;

REVOKE ALL ON FUNCTION public.record_customer_login(text, text, text, text)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_customer_login(text, text, text, text)
  TO authenticated;

-- Prevent customers from changing their own security status.
CREATE OR REPLACE FUNCTION public.guard_customer_account_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    IF NEW.account_status IS DISTINCT FROM OLD.account_status
       OR NEW.blocked_reason IS DISTINCT FROM OLD.blocked_reason
       OR NEW.blocked_at IS DISTINCT FROM OLD.blocked_at
       OR NEW.blocked_by IS DISTINCT FROM OLD.blocked_by THEN
      RAISE EXCEPTION 'Only an administrator can change customer account status';
    END IF;
  END IF;

  IF NEW.account_status = 'active' THEN
    NEW.blocked_reason := NULL;
    NEW.blocked_at := NULL;
    NEW.blocked_by := NULL;
  ELSIF NEW.account_status = 'blocked'
        AND NEW.account_status IS DISTINCT FROM OLD.account_status THEN
    NEW.blocked_at := now();
    NEW.blocked_by := auth.uid();
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_customer_account_status_trigger
  ON public.customer_profiles;
CREATE TRIGGER guard_customer_account_status_trigger
  BEFORE UPDATE ON public.customer_profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_customer_account_status();

CREATE OR REPLACE FUNCTION public.log_customer_account_status_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.account_status IS DISTINCT FROM OLD.account_status THEN
    INSERT INTO public.customer_account_status_history (
      user_id, old_status, new_status, reason, changed_by
    )
    VALUES (
      NEW.user_id, OLD.account_status, NEW.account_status,
      NEW.blocked_reason, auth.uid()
    );
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS log_customer_account_status_change_trigger
  ON public.customer_profiles;
CREATE TRIGGER log_customer_account_status_change_trigger
  AFTER UPDATE OF account_status ON public.customer_profiles
  FOR EACH ROW EXECUTE FUNCTION public.log_customer_account_status_change();

CREATE OR REPLACE FUNCTION public.admin_set_customer_status(
  p_user_id uuid,
  p_status text,
  p_reason text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator access required';
  END IF;

  IF p_status NOT IN ('active', 'blocked') THEN
    RAISE EXCEPTION 'Invalid customer account status';
  END IF;

  UPDATE public.customer_profiles
  SET
    account_status = p_status,
    blocked_reason = CASE
      WHEN p_status = 'blocked' THEN NULLIF(trim(p_reason), '')
      ELSE NULL
    END,
    blocked_at = CASE WHEN p_status = 'blocked' THEN now() ELSE NULL END,
    blocked_by = CASE WHEN p_status = 'blocked' THEN auth.uid() ELSE NULL END,
    updated_at = now()
  WHERE user_id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Customer profile not found';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_customer_status(uuid, text, text)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_set_customer_status(uuid, text, text)
  TO authenticated;

COMMIT;

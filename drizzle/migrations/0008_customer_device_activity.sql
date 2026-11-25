BEGIN;

CREATE TABLE IF NOT EXISTS public.customer_login_activity (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (event_type IN ('login', 'logout', 'otp_verified', 'password_reset', 'phone_changed', 'session_revoked', 'suspicious_login')),
  device_name text,
  device_type text,
  browser text,
  ip_address inet,
  event_details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS customer_login_activity_user_time_idx
  ON public.customer_login_activity (user_id, created_at DESC);

ALTER TABLE public.customer_login_activity ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON public.customer_login_activity TO authenticated;
GRANT ALL ON public.customer_login_activity TO service_role;

CREATE POLICY "Customers view own login activity"
  ON public.customer_login_activity FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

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
  UNIQUE (user_id, device_fingerprint)
);

CREATE INDEX IF NOT EXISTS customer_devices_user_idx
  ON public.customer_devices (user_id, last_seen_at DESC);

ALTER TABLE public.customer_devices ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON public.customer_devices TO authenticated;
GRANT ALL ON public.customer_devices TO service_role;

CREATE POLICY "Customers view own devices"
  ON public.customer_devices FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "Admins view customer devices"
  ON public.customer_devices FOR SELECT TO authenticated
  USING (public.is_admin());

COMMIT;

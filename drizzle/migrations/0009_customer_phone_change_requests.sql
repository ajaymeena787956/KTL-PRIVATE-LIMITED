BEGIN;

CREATE TABLE IF NOT EXISTS public.customer_phone_change_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  old_phone text NOT NULL CHECK (old_phone ~ '^[6-9][0-9]{9}$'),
  new_phone text NOT NULL CHECK (new_phone ~ '^[6-9][0-9]{9}$'),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'verified', 'completed', 'expired', 'cancelled')),
  verified_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (old_phone <> new_phone)
);

CREATE INDEX IF NOT EXISTS customer_phone_change_user_idx
  ON public.customer_phone_change_requests (user_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS customer_phone_change_one_pending_idx
  ON public.customer_phone_change_requests (user_id)
  WHERE status = 'pending';

ALTER TABLE public.customer_phone_change_requests ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON public.customer_phone_change_requests TO authenticated;
GRANT ALL ON public.customer_phone_change_requests TO service_role;

CREATE POLICY "Customers view own phone change requests"
  ON public.customer_phone_change_requests
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "Admins view phone change requests"
  ON public.customer_phone_change_requests
  FOR SELECT TO authenticated
  USING (public.is_admin());

COMMIT;

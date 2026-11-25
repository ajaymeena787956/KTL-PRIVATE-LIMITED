BEGIN;

CREATE TABLE IF NOT EXISTS public.customer_account_deletion_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  reason text,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled', 'completed')),
  admin_note text,
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS customer_deletion_user_idx
  ON public.customer_account_deletion_requests (user_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS customer_deletion_one_pending_idx
  ON public.customer_account_deletion_requests (user_id)
  WHERE status = 'pending';

ALTER TABLE public.customer_account_deletion_requests ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT ON public.customer_account_deletion_requests TO authenticated;
GRANT ALL ON public.customer_account_deletion_requests TO service_role;

CREATE POLICY "Customers view own deletion requests"
  ON public.customer_account_deletion_requests
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "Customers request own account deletion"
  ON public.customer_account_deletion_requests
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id AND status = 'pending');

CREATE POLICY "Admins manage account deletion requests"
  ON public.customer_account_deletion_requests
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

COMMIT;

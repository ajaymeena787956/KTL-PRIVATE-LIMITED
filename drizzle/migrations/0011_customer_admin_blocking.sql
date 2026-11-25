BEGIN;

ALTER TABLE public.customer_profiles
  ADD COLUMN IF NOT EXISTS account_status text NOT NULL DEFAULT 'active'
    CHECK (account_status IN ('active', 'blocked')),
  ADD COLUMN IF NOT EXISTS blocked_reason text,
  ADD COLUMN IF NOT EXISTS blocked_at timestamptz,
  ADD COLUMN IF NOT EXISTS blocked_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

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

DROP POLICY IF EXISTS "Admins view customer status history" ON public.customer_account_status_history;

CREATE POLICY "Admins view customer status history"
  ON public.customer_account_status_history
  FOR SELECT TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "Customers view own status history" ON public.customer_account_status_history;

CREATE POLICY "Customers view own status history"
  ON public.customer_account_status_history
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

COMMIT;

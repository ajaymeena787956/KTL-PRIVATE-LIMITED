BEGIN;

CREATE TABLE IF NOT EXISTS public.customer_order_cancellation_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 500),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled', 'completed')),
  admin_note text,
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS customer_cancellation_user_idx
  ON public.customer_order_cancellation_requests(user_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS customer_cancellation_one_pending_idx
  ON public.customer_order_cancellation_requests(order_id)
  WHERE status = 'pending';

ALTER TABLE public.customer_order_cancellation_requests ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT ON public.customer_order_cancellation_requests TO authenticated;
GRANT ALL ON public.customer_order_cancellation_requests TO service_role;

CREATE POLICY "Customers view own cancellation requests"
  ON public.customer_order_cancellation_requests
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "Customers request own order cancellation"
  ON public.customer_order_cancellation_requests
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id AND status = 'pending');

CREATE POLICY "Admins manage cancellation requests"
  ON public.customer_order_cancellation_requests
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

COMMIT;

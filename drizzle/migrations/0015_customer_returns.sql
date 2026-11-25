BEGIN;

CREATE TABLE IF NOT EXISTS public.customer_return_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 500),
  description text,
  photo_urls text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN (
      'pending', 'under_review', 'approved', 'rejected',
      'pickup_scheduled', 'item_received', 'refund_pending',
      'refunded', 'completed', 'cancelled'
    )),
  admin_note text,
  refund_amount numeric(12,2),
  refund_method text CHECK (
    refund_method IS NULL OR refund_method IN ('original_payment', 'upi_manual')
  ),
  refund_reference text,
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS customer_returns_user_idx
  ON public.customer_return_requests(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS customer_returns_order_idx
  ON public.customer_return_requests(order_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS customer_returns_one_active_per_order_idx
  ON public.customer_return_requests(order_id)
  WHERE status IN (
    'pending', 'under_review', 'approved',
    'pickup_scheduled', 'item_received', 'refund_pending'
  );

ALTER TABLE public.customer_return_requests ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT ON public.customer_return_requests TO authenticated;
GRANT ALL ON public.customer_return_requests TO service_role;

CREATE POLICY "Customers view own return requests"
  ON public.customer_return_requests
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "Customers submit own return requests"
  ON public.customer_return_requests
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id AND status = 'pending');

CREATE POLICY "Admins manage return requests"
  ON public.customer_return_requests
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

COMMIT;

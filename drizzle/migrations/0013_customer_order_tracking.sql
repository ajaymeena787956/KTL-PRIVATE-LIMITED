BEGIN;

CREATE TABLE IF NOT EXISTS public.customer_order_tracking (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (
    status IN (
      'placed', 'confirmed', 'processing', 'shipped',
      'out_for_delivery', 'delivered', 'cancelled',
      'return_requested', 'returned', 'refunded'
    )
  ),
  status_note text,
  courier_name text,
  tracking_number text,
  tracking_url text,
  changed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS customer_order_tracking_order_idx
  ON public.customer_order_tracking(order_id, created_at DESC);

CREATE INDEX IF NOT EXISTS customer_order_tracking_user_idx
  ON public.customer_order_tracking(user_id, created_at DESC);

ALTER TABLE public.customer_order_tracking ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON public.customer_order_tracking TO authenticated;
GRANT ALL ON public.customer_order_tracking TO service_role;

CREATE POLICY "Customers view own order tracking"
  ON public.customer_order_tracking
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "Admins manage order tracking"
  ON public.customer_order_tracking
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

COMMIT;

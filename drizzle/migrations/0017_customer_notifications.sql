BEGIN;

CREATE TABLE IF NOT EXISTS public.customer_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  notification_type text NOT NULL CHECK (
    notification_type IN (
      'order_placed', 'order_confirmed', 'order_shipped',
      'order_out_for_delivery', 'order_delivered',
      'order_cancelled', 'payment_success', 'payment_failed',
      'return_update', 'refund_update', 'support_reply',
      'account_security', 'promotion', 'back_in_stock'
    )
  ),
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

CREATE POLICY "Customers view own notifications"
  ON public.customer_notifications FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "Customers mark own notifications read"
  ON public.customer_notifications FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Admins view customer notifications"
  ON public.customer_notifications FOR SELECT TO authenticated
  USING (public.is_admin());

COMMIT;

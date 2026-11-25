BEGIN;

CREATE TABLE IF NOT EXISTS public.customer_support_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_number text NOT NULL UNIQUE DEFAULT (
    'KTL-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10))
  ),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  subject text NOT NULL CHECK (char_length(btrim(subject)) BETWEEN 3 AND 150),
  category text NOT NULL DEFAULT 'general'
    CHECK (category IN ('general', 'order', 'payment', 'return', 'refund', 'account', 'technical', 'complaint')),
  priority text NOT NULL DEFAULT 'normal'
    CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'in_progress', 'waiting_customer', 'resolved', 'closed')),
  assigned_to uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.customer_support_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES public.customer_support_tickets(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  message text NOT NULL CHECK (char_length(btrim(message)) BETWEEN 1 AND 5000),
  attachment_urls text[] NOT NULL DEFAULT '{}',
  is_staff boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS customer_support_user_idx
  ON public.customer_support_tickets(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS customer_support_status_idx
  ON public.customer_support_tickets(status, priority, created_at DESC);

CREATE INDEX IF NOT EXISTS customer_support_messages_ticket_idx
  ON public.customer_support_messages(ticket_id, created_at ASC);

ALTER TABLE public.customer_support_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_support_messages ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT ON public.customer_support_tickets TO authenticated;
GRANT SELECT, INSERT ON public.customer_support_messages TO authenticated;
GRANT ALL ON public.customer_support_tickets TO service_role;
GRANT ALL ON public.customer_support_messages TO service_role;

CREATE POLICY "Customers view own support tickets"
  ON public.customer_support_tickets FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "Customers create own support tickets"
  ON public.customer_support_tickets FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id AND status = 'open');

CREATE POLICY "Admins manage support tickets"
  ON public.customer_support_tickets FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE POLICY "Customers view own support messages"
  ON public.customer_support_messages FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.customer_support_tickets t
      WHERE t.id = ticket_id AND t.user_id = auth.uid()
    )
  );

CREATE POLICY "Customers send messages to own tickets"
  ON public.customer_support_messages FOR INSERT TO authenticated
  WITH CHECK (
    sender_id = auth.uid()
    AND is_staff = false
    AND EXISTS (
      SELECT 1 FROM public.customer_support_tickets t
      WHERE t.id = ticket_id
        AND t.user_id = auth.uid()
        AND t.status NOT IN ('resolved', 'closed')
    )
  );

CREATE POLICY "Admins manage support messages"
  ON public.customer_support_messages FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

COMMIT;

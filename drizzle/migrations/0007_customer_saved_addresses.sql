BEGIN;

CREATE TABLE IF NOT EXISTS public.customer_addresses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  recipient_name text NOT NULL CHECK (char_length(btrim(recipient_name)) BETWEEN 2 AND 100),
  phone text NOT NULL CHECK (phone ~ '^[6-9][0-9]{9}$'),
  address_line1 text NOT NULL CHECK (char_length(btrim(address_line1)) BETWEEN 3 AND 250),
  address_line2 text,
  landmark text,
  city text NOT NULL,
  state text NOT NULL,
  postal_code text NOT NULL CHECK (postal_code ~ '^[1-9][0-9]{5}$'),
  delivery_instructions text,
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS customer_addresses_user_idx
  ON public.customer_addresses (user_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS customer_addresses_one_default_per_user
  ON public.customer_addresses (user_id)
  WHERE is_default = true;

ALTER TABLE public.customer_addresses ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE
  ON public.customer_addresses TO authenticated;
GRANT ALL ON public.customer_addresses TO service_role;

DROP POLICY IF EXISTS "Customers manage own addresses" ON public.customer_addresses;
CREATE POLICY "Customers manage own addresses"
  ON public.customer_addresses FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Admins view customer addresses" ON public.customer_addresses;
CREATE POLICY "Admins view customer addresses"
  ON public.customer_addresses FOR SELECT TO authenticated
  USING (public.is_admin());

CREATE TRIGGER customer_addresses_updated_at
  BEFORE UPDATE ON public.customer_addresses
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

COMMIT;

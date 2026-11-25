BEGIN;

CREATE TABLE IF NOT EXISTS public.customer_carts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id)
);

CREATE TABLE IF NOT EXISTS public.customer_cart_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cart_id uuid NOT NULL REFERENCES public.customer_carts(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 100),
  selected_variant jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(cart_id, product_id, selected_variant)
);

CREATE INDEX IF NOT EXISTS customer_cart_items_cart_idx
  ON public.customer_cart_items(cart_id);

ALTER TABLE public.customer_carts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_cart_items ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.customer_carts TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.customer_cart_items TO authenticated;
GRANT ALL ON public.customer_carts TO service_role;
GRANT ALL ON public.customer_cart_items TO service_role;

CREATE POLICY "Customers manage own carts"
  ON public.customer_carts FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Customers manage own cart items"
  ON public.customer_cart_items FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.customer_carts c
      WHERE c.id = cart_id AND c.user_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.customer_carts c
      WHERE c.id = cart_id AND c.user_id = auth.uid()
    )
  );

COMMIT;

BEGIN;

CREATE TABLE IF NOT EXISTS public.customer_wishlist (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id, product_id)
);

CREATE INDEX IF NOT EXISTS customer_wishlist_user_idx
  ON public.customer_wishlist(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.customer_recently_viewed (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  viewed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id, product_id)
);

CREATE INDEX IF NOT EXISTS customer_recently_viewed_user_idx
  ON public.customer_recently_viewed(user_id, viewed_at DESC);

ALTER TABLE public.customer_wishlist ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_recently_viewed ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, DELETE ON public.customer_wishlist TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.customer_recently_viewed TO authenticated;
GRANT ALL ON public.customer_wishlist TO service_role;
GRANT ALL ON public.customer_recently_viewed TO service_role;

CREATE POLICY "Customers manage own wishlist"
  ON public.customer_wishlist FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Customers manage own recently viewed"
  ON public.customer_recently_viewed FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

COMMIT;

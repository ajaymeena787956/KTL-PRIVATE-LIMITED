-- Preserve legacy booking orders; introduce separate full-payment purchases.
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS order_type text NOT NULL DEFAULT 'booking',
  ADD COLUMN IF NOT EXISTS user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS total_amount numeric(12,2),
  ADD COLUMN IF NOT EXISTS delivery_charge numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS tax_amount numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS shipping_snapshot jsonb;

ALTER TABLE public.orders
  ADD CONSTRAINT orders_order_type_check
  CHECK (order_type IN ('booking', 'purchase'));

CREATE INDEX IF NOT EXISTS orders_user_created_idx
  ON public.orders(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  product_id uuid REFERENCES public.products(id) ON DELETE SET NULL,
  product_name text NOT NULL,
  product_image text,
  unit_price numeric(12,2) NOT NULL CHECK (unit_price >= 0),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 100),
  selected_variant jsonb NOT NULL DEFAULT '{}'::jsonb,
  line_total numeric(12,2) NOT NULL CHECK (line_total >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS order_items_order_idx
  ON public.order_items(order_id);

ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.order_items TO authenticated;
GRANT ALL ON public.order_items TO service_role;

DROP POLICY IF EXISTS "Customers view own purchase items" ON public.order_items;
CREATE POLICY "Customers view own purchase items"
  ON public.order_items FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_items.order_id
        AND o.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Admins manage purchase items" ON public.order_items;
CREATE POLICY "Admins manage purchase items"
  ON public.order_items FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Customers view own orders" ON public.orders;
CREATE POLICY "Customers view own orders"
  ON public.orders FOR SELECT TO authenticated
  USING (user_id = auth.uid());

CREATE OR REPLACE FUNCTION public.create_purchase_order(
  _address_id uuid,
  _payment_method public.payment_method,
  _utr text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_address public.customer_addresses%ROWTYPE;
  v_cart_id uuid;
  v_order_id uuid;
  v_order_ref text;
  v_subtotal numeric(12,2);
  v_total_qty integer;
  v_total numeric(12,2);
  v_name text;
  v_phone text;
  v_address_text text;
  v_payment_status public.payment_status;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Please login before checkout';
  END IF;

  IF _payment_method NOT IN ('qr', 'razorpay') THEN
    RAISE EXCEPTION 'Unsupported payment method';
  END IF;

  IF _payment_method = 'qr' AND COALESCE(trim(_utr), '') = '' THEN
    RAISE EXCEPTION 'Please enter the UTR/reference number';
  END IF;

  SELECT * INTO v_address
  FROM public.customer_addresses
  WHERE id = _address_id AND user_id = v_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Please select one of your saved addresses';
  END IF;

  SELECT id INTO v_cart_id
  FROM public.customer_carts
  WHERE user_id = v_user_id;

  IF v_cart_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.customer_cart_items WHERE cart_id = v_cart_id
  ) THEN
    RAISE EXCEPTION 'Your cart is empty';
  END IF;

  -- Lock products in a stable order to prevent concurrent checkout overselling.
  PERFORM p.id
  FROM public.products p
  JOIN public.customer_cart_items ci ON ci.product_id = p.id
  WHERE ci.cart_id = v_cart_id
  ORDER BY p.id
  FOR UPDATE OF p;

  IF EXISTS (
    SELECT 1
    FROM public.customer_cart_items ci
    JOIN public.products p ON p.id = ci.product_id
    WHERE ci.cart_id = v_cart_id
      AND (p.is_active = false OR p.stock_quantity < ci.quantity)
  ) THEN
    RAISE EXCEPTION 'A product is unavailable or has insufficient stock';
  END IF;

  SELECT
    COALESCE(sum(p.price * ci.quantity), 0),
    COALESCE(sum(ci.quantity), 0)
  INTO v_subtotal, v_total_qty
  FROM public.customer_cart_items ci
  JOIN public.products p ON p.id = ci.product_id
  WHERE ci.cart_id = v_cart_id;

  IF v_subtotal <= 0 OR v_total_qty <= 0 THEN
    RAISE EXCEPTION 'Invalid cart total';
  END IF;

  v_total := v_subtotal;

  v_name := COALESCE(NULLIF(trim(v_address.recipient_name), ''), 'Customer');
  v_phone := v_address.phone;
  v_address_text := concat_ws(
    ', ',
    v_address.address_line1,
    v_address.address_line2,
    v_address.landmark,
    v_address.city,
    v_address.state,
    v_address.postal_code,
    v_address.delivery_instructions
  );

  v_order_ref := 'KTL-' || to_char(clock_timestamp(), 'YYYYMMDDHH24MISS') ||
    '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));

  v_payment_status := CASE
    WHEN _payment_method = 'qr' THEN 'awaiting_verification'::public.payment_status
    ELSE 'pending'::public.payment_status
  END;

  INSERT INTO public.orders (
    order_ref, product_name, product_price, booking_amount,
    quantity, customer_name, customer_phone, customer_address,
    payment_method, payment_status, order_status, qr_transaction_ref,
    order_type, user_id, total_amount, delivery_charge, tax_amount,
    shipping_snapshot
  )
  VALUES (
    v_order_ref, 'Cart Purchase', v_subtotal, v_total,
    v_total_qty, v_name, v_phone, v_address_text,
    _payment_method, v_payment_status, 'new',
    CASE WHEN _payment_method = 'qr' THEN trim(_utr) ELSE NULL END,
    'purchase', v_user_id, v_total, 0, 0,
    jsonb_build_object(
      'recipient_name', v_address.recipient_name,
      'phone', v_address.phone,
      'address_line1', v_address.address_line1,
      'address_line2', v_address.address_line2,
      'landmark', v_address.landmark,
      'city', v_address.city,
      'state', v_address.state,
      'postal_code', v_address.postal_code,
      'delivery_instructions', v_address.delivery_instructions
    )
  )
  RETURNING id INTO v_order_id;

  INSERT INTO public.order_items (
    order_id, product_id, product_name, product_image,
    unit_price, quantity, selected_variant, line_total
  )
  SELECT
    v_order_id, p.id, p.name, p.images[1],
    p.price, ci.quantity, ci.selected_variant,
    p.price * ci.quantity
  FROM public.customer_cart_items ci
  JOIN public.products p ON p.id = ci.product_id
  WHERE ci.cart_id = v_cart_id;

  UPDATE public.products p
  SET stock_quantity = p.stock_quantity - ci.quantity,
      updated_at = now()
  FROM public.customer_cart_items ci
  WHERE ci.cart_id = v_cart_id
    AND ci.product_id = p.id;

  DELETE FROM public.customer_cart_items
  WHERE cart_id = v_cart_id;

  RETURN jsonb_build_object(
    'order_id', v_order_id,
    'order_ref', v_order_ref,
    'total_amount', v_total,
    'payment_method', _payment_method,
    'payment_status', v_payment_status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_purchase_order(uuid, public.payment_method, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_purchase_order(uuid, public.payment_method, text) TO authenticated;

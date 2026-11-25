-- Product-wise delivery charges and secure, stable checkout quotes.
-- Existing products get a base delivery charge of zero.

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS base_delivery_charge numeric(12,2) NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'products_base_delivery_charge_nonnegative'
      AND conrelid = 'public.products'::regclass
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_base_delivery_charge_nonnegative
      CHECK (base_delivery_charge >= 0);
  END IF;
END;
$$;

-- Preserve GST settings even if the older delivery/GST migration
-- was not applied to this database.
ALTER TABLE public.store_settings
  ADD COLUMN IF NOT EXISTS gst_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS gst_rate numeric(5,2) NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.store_settings'::regclass
      AND conname IN (
        'store_settings_gst_rate_check',
        'store_settings_gst_rate_range_check'
      )
  ) THEN
    ALTER TABLE public.store_settings
      ADD CONSTRAINT store_settings_gst_rate_range_check
      CHECK (gst_rate >= 0 AND gst_rate <= 100);
  END IF;
END;
$$;

-- Customers cannot directly read or modify saved quotes.
CREATE TABLE IF NOT EXISTS public.customer_cart_delivery_quotes (
  cart_id uuid PRIMARY KEY REFERENCES public.customer_carts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  cart_snapshot jsonb NOT NULL,
  quote jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.customer_cart_delivery_quotes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.customer_cart_delivery_quotes FROM PUBLIC, anon, authenticated;

-- Create/refresh the server-side quote. Each additional unit gets
-- its own random delivery amount between 30 and 50 inclusive.
CREATE OR REPLACE FUNCTION public.get_purchase_checkout_quote()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_cart_id uuid;
  v_item record;
  v_i integer;
  v_extra integer;
  v_subtotal numeric(12,2) := 0;
  v_delivery numeric(12,2) := 0;
  v_tax numeric(12,2) := 0;
  v_total numeric(12,2) := 0;
  v_gst_enabled boolean := false;
  v_gst_rate numeric(5,2) := 0;
  v_line_delivery numeric(12,2);
  v_snapshot jsonb := '[]'::jsonb;
  v_breakdown jsonb := '[]'::jsonb;
  v_quote jsonb;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Please login before checkout';
  END IF;

  SELECT id INTO v_cart_id
  FROM public.customer_carts
  WHERE user_id = v_user_id
  FOR UPDATE;

  IF v_cart_id IS NULL THEN
    RAISE EXCEPTION 'Your cart is empty';
  END IF;

  PERFORM p.id
  FROM public.products p
  JOIN public.customer_cart_items ci ON ci.product_id = p.id
  WHERE ci.cart_id = v_cart_id
  ORDER BY p.id
  FOR UPDATE OF p;

  IF NOT EXISTS (
    SELECT 1 FROM public.customer_cart_items
    WHERE cart_id = v_cart_id
  ) THEN
    RAISE EXCEPTION 'Your cart is empty';
  END IF;

  PERFORM ci.id
  FROM public.customer_cart_items ci
  WHERE ci.cart_id = v_cart_id
  ORDER BY ci.id
  FOR UPDATE;

  FOR v_item IN
    SELECT p.id, p.is_active, p.stock_quantity,
           SUM(ci.quantity)::integer AS total_quantity
    FROM public.customer_cart_items ci
    JOIN public.products p ON p.id = ci.product_id
    WHERE ci.cart_id = v_cart_id
    GROUP BY p.id, p.is_active, p.stock_quantity
    ORDER BY p.id
  LOOP
    IF NOT v_item.is_active OR v_item.stock_quantity < v_item.total_quantity THEN
      RAISE EXCEPTION 'A product is unavailable or has insufficient stock';
    END IF;
  END LOOP;

  FOR v_item IN
    SELECT
      p.id AS product_id,
      p.name AS product_name,
      p.price,
      p.base_delivery_charge,
      p.is_active,
      p.stock_quantity,
      ci.quantity,
      ci.id AS cart_item_id,
      ci.selected_variant
    FROM public.customer_cart_items ci
    JOIN public.products p ON p.id = ci.product_id
    WHERE ci.cart_id = v_cart_id
    ORDER BY p.id, ci.selected_variant::text, ci.id
  LOOP
    v_subtotal := v_subtotal + (v_item.price * v_item.quantity);
    v_line_delivery := v_item.base_delivery_charge;

    v_snapshot := v_snapshot || jsonb_build_array(jsonb_build_object(
      'cart_item_id', v_item.cart_item_id,
      'product_id', v_item.product_id,
      'quantity', v_item.quantity,
      'selected_variant', v_item.selected_variant,
      'unit_price', v_item.price,
      'base_delivery_charge', v_item.base_delivery_charge
    ));

    IF v_item.quantity > 1 THEN
      FOR v_i IN 2..v_item.quantity LOOP
        v_extra := floor(random() * 21)::integer + 30;
        v_line_delivery := v_line_delivery + v_extra;
      END LOOP;
    END IF;

    v_delivery := v_delivery + v_line_delivery;

    v_breakdown := v_breakdown || jsonb_build_array(jsonb_build_object(
      'cart_item_id', v_item.cart_item_id,
      'product_id', v_item.product_id,
      'product_name', v_item.product_name,
      'quantity', v_item.quantity,
      'base_charge', v_item.base_delivery_charge,
      'additional_charge', v_line_delivery - v_item.base_delivery_charge,
      'delivery_charge', v_line_delivery
    ));
  END LOOP;

  IF v_subtotal <= 0 THEN
    RAISE EXCEPTION 'Invalid cart total';
  END IF;

  SELECT COALESCE(gst_enabled, false), COALESCE(gst_rate, 0)
  INTO v_gst_enabled, v_gst_rate
  FROM public.store_settings
  WHERE id = 1;

  IF COALESCE(v_gst_enabled, false) THEN
    v_tax := round(v_subtotal * v_gst_rate / 100, 2);
  END IF;

  v_total := v_subtotal + v_delivery + v_tax;

  v_quote := jsonb_build_object(
    'subtotal', v_subtotal,
    'delivery_charge', v_delivery,
    'gst_enabled', COALESCE(v_gst_enabled, false),
    'gst_rate', COALESCE(v_gst_rate, 0),
    'tax_amount', v_tax,
    'total_amount', v_total,
    'delivery_breakdown', v_breakdown
  );

  INSERT INTO public.customer_cart_delivery_quotes (
    cart_id, user_id, cart_snapshot, quote, expires_at
  )
  VALUES (
    v_cart_id, v_user_id, v_snapshot, v_quote, now() + interval '20 minutes'
  )
  ON CONFLICT (cart_id) DO UPDATE SET
    user_id = EXCLUDED.user_id,
    cart_snapshot = EXCLUDED.cart_snapshot,
    quote = EXCLUDED.quote,
    expires_at = EXCLUDED.expires_at,
    created_at = now();

  RETURN v_quote;
END;
$$;

REVOKE ALL ON FUNCTION public.get_purchase_checkout_quote() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_purchase_checkout_quote() TO authenticated;

-- Create the order using the exact saved quote. Never recalculate random
-- delivery amounts during order submission.
CREATE OR REPLACE FUNCTION public.create_purchase_order(
  _address_id uuid,
  _payment_method public.payment_method,
  _utr text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_address public.customer_addresses%ROWTYPE;
  v_cart_id uuid;
  v_order_id uuid;
  v_order_ref text;
  v_item record;
  v_subtotal numeric(12,2);
  v_delivery numeric(12,2);
  v_tax numeric(12,2);
  v_total numeric(12,2);
  v_total_qty integer := 0;
  v_gst_rate numeric(5,2);
  v_gst_enabled boolean;
  v_name text;
  v_phone text;
  v_address_text text;
  v_payment_status public.payment_status;
  v_saved_snapshot jsonb;
  v_current_snapshot jsonb := '[]'::jsonb;
  v_quote jsonb;
  v_breakdown jsonb;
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
  WHERE user_id = v_user_id
  FOR UPDATE;

  IF v_cart_id IS NULL THEN
    RAISE EXCEPTION 'Your cart is empty';
  END IF;

  SELECT cart_snapshot, quote
  INTO v_saved_snapshot, v_quote
  FROM public.customer_cart_delivery_quotes
  WHERE cart_id = v_cart_id
    AND user_id = v_user_id
    AND expires_at > now()
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Delivery quote expired. Please refresh checkout to get a new quote.';
  END IF;

  PERFORM p.id
  FROM public.products p
  JOIN public.customer_cart_items ci ON ci.product_id = p.id
  WHERE ci.cart_id = v_cart_id
  ORDER BY p.id
  FOR UPDATE OF p;

  PERFORM ci.id
  FROM public.customer_cart_items ci
  WHERE ci.cart_id = v_cart_id
  ORDER BY ci.id
  FOR UPDATE;

  FOR v_item IN
    SELECT p.id, p.is_active, p.stock_quantity,
           SUM(ci.quantity)::integer AS total_quantity
    FROM public.customer_cart_items ci
    JOIN public.products p ON p.id = ci.product_id
    WHERE ci.cart_id = v_cart_id
    GROUP BY p.id, p.is_active, p.stock_quantity
    ORDER BY p.id
  LOOP
    IF NOT v_item.is_active OR v_item.stock_quantity < v_item.total_quantity THEN
      RAISE EXCEPTION 'A product is unavailable or has insufficient stock';
    END IF;
  END LOOP;

  FOR v_item IN
    SELECT
      p.id AS product_id,
      p.is_active,
      p.stock_quantity,
      p.price,
      p.base_delivery_charge,
      ci.quantity,
      ci.id AS cart_item_id,
      ci.selected_variant
    FROM public.customer_cart_items ci
    JOIN public.products p ON p.id = ci.product_id
    WHERE ci.cart_id = v_cart_id
    ORDER BY p.id, ci.selected_variant::text, ci.id
  LOOP
    v_current_snapshot := v_current_snapshot || jsonb_build_array(jsonb_build_object(
      'cart_item_id', v_item.cart_item_id,
      'product_id', v_item.product_id,
      'quantity', v_item.quantity,
      'selected_variant', v_item.selected_variant,
      'unit_price', v_item.price,
      'base_delivery_charge', v_item.base_delivery_charge
    ));

    v_subtotal := COALESCE(v_subtotal, 0) + (v_item.price * v_item.quantity);
    v_total_qty := v_total_qty + v_item.quantity;
  END LOOP;

  IF v_current_snapshot <> v_saved_snapshot THEN
    RAISE EXCEPTION 'Your cart or product prices changed. Please refresh checkout for a new delivery quote.';
  END IF;

  SELECT COALESCE(gst_enabled, false), COALESCE(gst_rate, 0)
  INTO v_gst_enabled, v_gst_rate
  FROM public.store_settings
  WHERE id = 1
  FOR SHARE;

  IF NOT FOUND THEN
    v_gst_enabled := false;
    v_gst_rate := 0;
  END IF;

  IF (v_quote->>'gst_enabled')::boolean IS DISTINCT FROM v_gst_enabled
     OR (v_quote->>'gst_rate')::numeric IS DISTINCT FROM v_gst_rate THEN
    RAISE EXCEPTION 'GST settings changed. Please refresh checkout for a new quote.';
  END IF;

  IF v_total_qty <= 0 THEN
    RAISE EXCEPTION 'Your cart is empty';
  END IF;

  v_subtotal := (v_quote->>'subtotal')::numeric;
  v_delivery := (v_quote->>'delivery_charge')::numeric;
  v_tax := (v_quote->>'tax_amount')::numeric;
  v_total := (v_quote->>'total_amount')::numeric;
  v_gst_enabled := (v_quote->>'gst_enabled')::boolean;
  v_gst_rate := (v_quote->>'gst_rate')::numeric;
  v_breakdown := v_quote->'delivery_breakdown';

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

  v_order_ref := 'KTL-' || to_char(clock_timestamp(), 'YYYYMMDDHH24MISS')
    || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));

  v_payment_status := CASE
    WHEN _payment_method = 'qr'
      THEN 'awaiting_verification'::public.payment_status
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
    'purchase', v_user_id, v_total, v_delivery, v_tax,
    jsonb_build_object(
      'recipient_name', v_address.recipient_name,
      'phone', v_address.phone,
      'address_line1', v_address.address_line1,
      'address_line2', v_address.address_line2,
      'landmark', v_address.landmark,
      'city', v_address.city,
      'state', v_address.state,
      'postal_code', v_address.postal_code,
      'delivery_instructions', v_address.delivery_instructions,
      'subtotal', v_subtotal,
      'delivery_charge', v_delivery,
      'delivery_breakdown', v_breakdown,
      'gst_enabled', v_gst_enabled,
      'gst_rate', v_gst_rate,
      'tax_amount', v_tax,
      'total_amount', v_total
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
  SET stock_quantity = p.stock_quantity - grouped.total_quantity,
      updated_at = now()
  FROM (
    SELECT product_id, SUM(quantity)::integer AS total_quantity
    FROM public.customer_cart_items
    WHERE cart_id = v_cart_id
    GROUP BY product_id
  ) grouped
  WHERE p.id = grouped.product_id;

  DELETE FROM public.customer_cart_items WHERE cart_id = v_cart_id;
  DELETE FROM public.customer_cart_delivery_quotes WHERE cart_id = v_cart_id;

  RETURN jsonb_build_object(
    'order_id', v_order_id,
    'order_ref', v_order_ref,
    'total_amount', v_total,
    'subtotal', v_subtotal,
    'delivery_charge', v_delivery,
    'delivery_breakdown', v_breakdown,
    'tax_amount', v_tax,
    'payment_method', _payment_method,
    'payment_status', v_payment_status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_purchase_order(uuid, public.payment_method, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_purchase_order(uuid, public.payment_method, text)
  TO authenticated;

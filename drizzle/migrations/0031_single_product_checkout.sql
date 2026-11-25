-- KTL Single Product Buy Now Checkout
-- Does not modify customer cart or existing cart checkout functions.

CREATE TABLE IF NOT EXISTS public.customer_single_product_quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 50),
  selected_variant jsonb NOT NULL DEFAULT '{}'::jsonb,
  product_snapshot jsonb NOT NULL,
  quote jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS customer_single_product_quotes_user_idx
  ON public.customer_single_product_quotes(user_id, expires_at);

ALTER TABLE public.customer_single_product_quotes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.customer_single_product_quotes
  FROM PUBLIC, anon, authenticated;

-- Generate an isolated quote for exactly one product.
CREATE OR REPLACE FUNCTION public.get_single_product_checkout_quote(
  _product_id uuid,
  _quantity integer,
  _selected_variant jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_product public.products%ROWTYPE;
  v_gst_enabled boolean := false;
  v_gst_rate numeric(5,2) := 0;
  v_subtotal numeric(12,2);
  v_delivery numeric(12,2);
  v_tax numeric(12,2) := 0;
  v_total numeric(12,2);
  v_extra integer := 0;
  v_i integer;
  v_quote_id uuid;
  v_snapshot jsonb;
  v_breakdown jsonb;
  v_quote jsonb;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Please login before checkout';
  END IF;

  IF _quantity IS NULL OR _quantity < 1 OR _quantity > 50 THEN
    RAISE EXCEPTION 'Quantity must be between 1 and 50';
  END IF;

  IF _selected_variant IS NULL OR jsonb_typeof(_selected_variant) <> 'object' THEN
    RAISE EXCEPTION 'Invalid product variant';
  END IF;

  SELECT * INTO v_product
  FROM public.products
  WHERE id = _product_id
  FOR UPDATE;

  IF NOT FOUND OR NOT v_product.is_active THEN
    RAISE EXCEPTION 'Product is unavailable';
  END IF;

  IF v_product.stock_quantity < _quantity THEN
    RAISE EXCEPTION 'Insufficient product stock';
  END IF;

  IF v_product.price <= 0 THEN
    RAISE EXCEPTION 'Invalid product price';
  END IF;

  v_subtotal := v_product.price * _quantity;
  v_delivery := COALESCE(v_product.base_delivery_charge, 0);

  IF _quantity > 1 THEN
    FOR v_i IN 2.._quantity LOOP
      v_extra := floor(random() * 21)::integer + 30;
      v_delivery := v_delivery + v_extra;
    END LOOP;
  END IF;

  SELECT COALESCE(gst_enabled, false), COALESCE(gst_rate, 0)
  INTO v_gst_enabled, v_gst_rate
  FROM public.store_settings
  WHERE id = 1;

  IF NOT FOUND THEN
    v_gst_enabled := false;
    v_gst_rate := 0;
  END IF;

  IF v_gst_enabled THEN
    v_tax := round(v_subtotal * v_gst_rate / 100, 2);
  END IF;

  v_total := v_subtotal + v_delivery + v_tax;

  v_snapshot := jsonb_build_object(
    'product_id', v_product.id,
    'product_name', v_product.name,
    'product_image', v_product.images[1],
    'unit_price', v_product.price,
    'base_delivery_charge', COALESCE(v_product.base_delivery_charge, 0),
    'quantity', _quantity,
    'selected_variant', _selected_variant
  );

  v_breakdown := jsonb_build_array(jsonb_build_object(
    'cart_item_id', NULL,
    'product_id', v_product.id,
    'product_name', v_product.name,
    'quantity', _quantity,
    'base_charge', COALESCE(v_product.base_delivery_charge, 0),
    'additional_charge', v_delivery - COALESCE(v_product.base_delivery_charge, 0),
    'delivery_charge', v_delivery
  ));

  v_quote := jsonb_build_object(
    'product_id', v_product.id,
    'product_name', v_product.name,
    'product_image', v_product.images[1],
    'quantity', _quantity,
    'unit_price', v_product.price,
    'selected_variant', _selected_variant,
    'subtotal', v_subtotal,
    'delivery_charge', v_delivery,
    'gst_enabled', v_gst_enabled,
    'gst_rate', v_gst_rate,
    'tax_amount', v_tax,
    'total_amount', v_total,
    'delivery_breakdown', v_breakdown
  );

  INSERT INTO public.customer_single_product_quotes (
    user_id, product_id, quantity, selected_variant,
    product_snapshot, quote, expires_at
  )
  VALUES (
    v_user_id, v_product.id, _quantity, _selected_variant,
    v_snapshot, v_quote, now() + interval '20 minutes'
  )
  RETURNING id INTO v_quote_id;

  RETURN v_quote || jsonb_build_object('quote_id', v_quote_id);
END;
$$;

REVOKE ALL ON FUNCTION public.get_single_product_checkout_quote(uuid, integer, jsonb)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_single_product_checkout_quote(uuid, integer, jsonb)
  TO authenticated;

-- Create an order from the saved single-product quote.
-- This function never reads, changes, or deletes cart rows.
CREATE OR REPLACE FUNCTION public.create_single_product_purchase_order(
  _quote_id uuid,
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
  v_saved public.customer_single_product_quotes%ROWTYPE;
  v_product public.products%ROWTYPE;
  v_address public.customer_addresses%ROWTYPE;
  v_order_id uuid;
  v_order_ref text;
  v_subtotal numeric(12,2);
  v_delivery numeric(12,2);
  v_tax numeric(12,2);
  v_total numeric(12,2);
  v_gst_enabled boolean := false;
  v_gst_rate numeric(5,2) := 0;
  v_name text;
  v_address_text text;
  v_payment_status public.payment_status;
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

  SELECT * INTO v_saved
  FROM public.customer_single_product_quotes
  WHERE id = _quote_id
    AND user_id = v_user_id
    AND expires_at > now()
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Single product quote expired. Please refresh checkout.';
  END IF;

  SELECT * INTO v_product
  FROM public.products
  WHERE id = v_saved.product_id
  FOR UPDATE;

  IF NOT FOUND OR NOT v_product.is_active THEN
    RAISE EXCEPTION 'Product is unavailable';
  END IF;

  IF v_product.stock_quantity < v_saved.quantity THEN
    RAISE EXCEPTION 'Insufficient product stock';
  END IF;

  IF v_saved.product_snapshot IS DISTINCT FROM jsonb_build_object(
    'product_id', v_product.id,
    'product_name', v_product.name,
    'product_image', v_product.images[1],
    'unit_price', v_product.price,
    'base_delivery_charge', COALESCE(v_product.base_delivery_charge, 0),
    'quantity', v_saved.quantity,
    'selected_variant', v_saved.selected_variant
  ) THEN
    RAISE EXCEPTION 'Product details or price changed. Please refresh checkout.';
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

  IF (v_saved.quote->>'gst_enabled')::boolean IS DISTINCT FROM v_gst_enabled
     OR (v_saved.quote->>'gst_rate')::numeric IS DISTINCT FROM v_gst_rate THEN
    RAISE EXCEPTION 'GST settings changed. Please refresh checkout.';
  END IF;

  v_subtotal := (v_saved.quote->>'subtotal')::numeric;
  v_delivery := (v_saved.quote->>'delivery_charge')::numeric;
  v_tax := (v_saved.quote->>'tax_amount')::numeric;
  v_total := (v_saved.quote->>'total_amount')::numeric;
  v_breakdown := v_saved.quote->'delivery_breakdown';

  v_name := COALESCE(NULLIF(trim(v_address.recipient_name), ''), 'Customer');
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
    order_ref, product_id, product_name, product_price, booking_amount,
    quantity, customer_name, customer_phone, customer_address,
    payment_method, payment_status, order_status, qr_transaction_ref,
    order_type, user_id, total_amount, delivery_charge, tax_amount,
    shipping_snapshot
  )
  VALUES (
    v_order_ref, v_product.id, v_product.name, v_subtotal, v_total,
    v_saved.quantity, v_name, v_address.phone, v_address_text,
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
  VALUES (
    v_order_id, v_product.id, v_product.name, v_product.images[1],
    v_product.price, v_saved.quantity, v_saved.selected_variant,
    v_product.price * v_saved.quantity
  );

  UPDATE public.products
  SET stock_quantity = stock_quantity - v_saved.quantity,
      updated_at = now()
  WHERE id = v_product.id;

  DELETE FROM public.customer_single_product_quotes
  WHERE id = v_saved.id;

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

REVOKE ALL ON FUNCTION public.create_single_product_purchase_order(uuid, uuid, public.payment_method, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_single_product_purchase_order(uuid, uuid, public.payment_method, text)
  TO authenticated;

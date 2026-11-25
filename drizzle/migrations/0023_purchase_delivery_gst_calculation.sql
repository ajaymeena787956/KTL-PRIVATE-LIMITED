-- Recalculate purchase totals securely using Admin delivery and GST settings.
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
  v_delivery numeric(12,2) := 0;
  v_tax numeric(12,2) := 0;
  v_gst_rate numeric(5,2) := 0;
  v_gst_enabled boolean := false;
  v_free_threshold numeric(12,2) := 0;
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

  SELECT delivery_charge, free_delivery_threshold, gst_enabled, gst_rate
  INTO v_delivery, v_free_threshold, v_gst_enabled, v_gst_rate
  FROM public.store_settings
  WHERE id = 1;

  v_delivery := COALESCE(v_delivery, 0);
  v_free_threshold := COALESCE(v_free_threshold, 0);
  v_gst_rate := COALESCE(v_gst_rate, 0);

  IF v_free_threshold > 0 AND v_subtotal >= v_free_threshold THEN
    v_delivery := 0;
  END IF;

  IF COALESCE(v_gst_enabled, false) THEN
    v_tax := round(v_subtotal * v_gst_rate / 100, 2);
  END IF;

  v_total := v_subtotal + v_delivery + v_tax;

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
      'gst_enabled', COALESCE(v_gst_enabled, false),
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
    'subtotal', v_subtotal,
    'delivery_charge', v_delivery,
    'tax_amount', v_tax,
    'payment_method', _payment_method,
    'payment_status', v_payment_status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_purchase_order(uuid, public.payment_method, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_purchase_order(uuid, public.payment_method, text) TO authenticated;

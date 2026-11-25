BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'products'
      AND column_name = 'booking_amount_enabled'
  ) THEN
    ALTER TABLE public.products
      ADD COLUMN booking_amount_enabled boolean NOT NULL DEFAULT false;

    -- Preserve the previous booking behavior for products already in the shop.
    UPDATE public.products
      SET booking_amount_enabled = true;
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.create_booking(
  _product_id uuid,
  _customer_name text,
  _customer_phone text,
  _payment_method public.payment_method,
  _customer_email text DEFAULT NULL,
  _customer_address text DEFAULT NULL,
  _notes text DEFAULT NULL,
  _qr_transaction_ref text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  p public.products%ROWTYPE;
  s public.store_settings%ROWTYPE;
  v_name text := btrim(coalesce(_customer_name, ''));
  v_phone text := public.normalize_in_mobile(_customer_phone);
  v_email text := nullif(btrim(coalesce(_customer_email, '')), '');
  v_addr text := nullif(btrim(coalesce(_customer_address, '')), '');
  v_notes text := nullif(btrim(coalesce(_notes, '')), '');
  v_utr text := nullif(upper(regexp_replace(coalesce(_qr_transaction_ref, ''), '\s', '', 'g')), '');
  v_amount numeric(12,2);
  v_ref text;
  v_recent integer;
BEGIN
  IF char_length(v_name) < 2 OR char_length(v_name) > 100 THEN
    RAISE EXCEPTION 'Please enter your full name (2-100 characters).';
  END IF;
  IF v_phone !~ '^[6-9][0-9]{9}$' THEN
    RAISE EXCEPTION 'Please enter a valid 10-digit Indian mobile number.';
  END IF;
  IF v_email IS NOT NULL AND (char_length(v_email) > 255 OR v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') THEN
    RAISE EXCEPTION 'Please enter a valid email address.';
  END IF;
  IF v_addr IS NOT NULL AND char_length(v_addr) > 500 THEN
    RAISE EXCEPTION 'Address is too long (max 500 characters).';
  END IF;
  IF v_notes IS NOT NULL AND char_length(v_notes) > 1000 THEN
    RAISE EXCEPTION 'Notes are too long (max 1000 characters).';
  END IF;
  IF v_utr IS NOT NULL AND v_utr !~ '^[A-Z0-9]{6,30}$' THEN
    RAISE EXCEPTION 'Transaction / UTR reference should be 6-30 letters or digits.';
  END IF;

  SELECT * INTO p FROM public.products WHERE id = _product_id AND is_active;
  IF NOT FOUND THEN RAISE EXCEPTION 'This product is not available for booking.'; END IF;
  IF NOT p.booking_amount_enabled THEN
    RAISE EXCEPTION 'Booking is disabled for this product.';
  END IF;
  IF p.stock_quantity <= 0 THEN RAISE EXCEPTION 'This product is currently out of stock.'; END IF;

  SELECT * INTO s FROM public.store_settings WHERE id = 1;
  IF _payment_method = 'qr' AND NOT coalesce(s.qr_payments_enabled, true) THEN
    RAISE EXCEPTION 'QR payments are currently disabled.';
  END IF;
  IF _payment_method = 'razorpay' AND NOT coalesce(s.online_payments_enabled, true) THEN
    RAISE EXCEPTION 'Online payments are currently disabled.';
  END IF;

  SELECT count(*) INTO v_recent FROM public.orders
   WHERE customer_phone = v_phone AND created_at > now() - interval '1 hour';
  IF v_recent >= 5 THEN
    RAISE EXCEPTION 'Too many bookings from this number. Please try again later or contact support.';
  END IF;

  v_amount := least(coalesce(p.booking_amount, s.default_booking_amount, 0), p.price);
  IF v_amount <= 0 THEN
    RAISE EXCEPTION 'Booking amount is not configured for this product. Please contact support.';
  END IF;

  v_ref := 'KTL-' || to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYMMDD') || '-' ||
           upper(substr(md5(gen_random_uuid()::text), 1, 6));

  INSERT INTO public.orders (order_ref, product_id, product_name, product_price, booking_amount,
    customer_name, customer_phone, customer_email, customer_address, notes,
    payment_method, payment_status, qr_transaction_ref)
  VALUES (v_ref, p.id, p.name, p.price, v_amount, v_name, v_phone, v_email, v_addr, v_notes,
    _payment_method,
    CASE WHEN _payment_method = 'qr' AND v_utr IS NOT NULL THEN 'awaiting_verification'::public.payment_status
         ELSE 'pending'::public.payment_status END,
    CASE WHEN _payment_method = 'qr' THEN v_utr ELSE NULL END);

  RETURN jsonb_build_object('order_ref', v_ref, 'booking_amount', v_amount,
    'product_name', p.name, 'product_price', p.price, 'payment_method', _payment_method);
END;
$$;

REVOKE ALL ON FUNCTION public.create_booking(uuid, text, text, public.payment_method, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_booking(uuid, text, text, public.payment_method, text, text, text, text) TO anon, authenticated;

COMMIT;

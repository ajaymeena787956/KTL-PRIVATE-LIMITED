BEGIN;

CREATE OR REPLACE FUNCTION public.record_customer_login(
  _device_fingerprint text,
  _device_name text DEFAULT NULL,
  _device_type text DEFAULT NULL,
  _browser text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  _user_id uuid := auth.uid();
  _device_id uuid;
  _fingerprint text := btrim(_device_fingerprint);
  _is_new_device boolean := false;
BEGIN
  IF _user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF _fingerprint IS NULL OR length(_fingerprint) < 16 OR length(_fingerprint) > 128 THEN
    RAISE EXCEPTION 'Invalid device fingerprint';
  END IF;

  INSERT INTO public.customer_devices (
    user_id, device_fingerprint, device_name, device_type, browser, last_seen_at
  )
  VALUES (
    _user_id,
    _fingerprint,
    left(_device_name, 120),
    left(_device_type, 40),
    left(_browser, 120),
    now()
  )
  ON CONFLICT (user_id, device_fingerprint)
  DO UPDATE SET
    device_name = EXCLUDED.device_name,
    device_type = EXCLUDED.device_type,
    browser = EXCLUDED.browser,
    last_seen_at = now(),
    revoked_at = NULL
  RETURNING id, (xmax = 0) INTO _device_id, _is_new_device;

  INSERT INTO public.customer_login_activity (
    user_id, event_type, device_name, device_type, browser, event_details
  )
  VALUES (
    _user_id,
    'login',
    left(_device_name, 120),
    left(_device_type, 40),
    left(_browser, 120),
    jsonb_build_object('device_id', _device_id)
  );

  IF _is_new_device THEN
    INSERT INTO public.customer_notifications (
      user_id, notification_type, title, message, action_url
    )
    VALUES (
      _user_id,
      'account_security',
      'New device login',
      'Your account was accessed from a new device: ' ||
        COALESCE(NULLIF(left(_device_name, 120), ''), 'Unknown device') ||
        ' (' || COALESCE(NULLIF(left(_browser, 120), ''), 'Unknown browser') || ').',
      '/account/security'
    );
  END IF;

  RETURN _device_id;
END;
$$;

REVOKE ALL ON FUNCTION public.record_customer_login(text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_customer_login(text, text, text, text) TO authenticated;

COMMIT;

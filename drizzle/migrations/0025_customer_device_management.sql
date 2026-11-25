BEGIN;

CREATE OR REPLACE FUNCTION public.forget_customer_device(_device_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  _user_id uuid := auth.uid();
BEGIN
  IF _user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  DELETE FROM public.customer_devices
  WHERE id = _device_id
    AND user_id = _user_id;

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.forget_customer_device(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.forget_customer_device(uuid) TO authenticated;

COMMIT;

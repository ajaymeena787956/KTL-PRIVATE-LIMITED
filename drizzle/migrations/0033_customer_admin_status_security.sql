BEGIN;

-- Customers must never change their own account security status.
CREATE OR REPLACE FUNCTION public.guard_customer_account_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    IF NEW.account_status IS DISTINCT FROM OLD.account_status
       OR NEW.blocked_reason IS DISTINCT FROM OLD.blocked_reason
       OR NEW.blocked_at IS DISTINCT FROM OLD.blocked_at
       OR NEW.blocked_by IS DISTINCT FROM OLD.blocked_by THEN
      RAISE EXCEPTION 'Only an administrator can change customer account status';
    END IF;
  END IF;

  IF NEW.account_status = 'active' THEN
    NEW.blocked_reason := NULL;
    NEW.blocked_at := NULL;
    NEW.blocked_by := NULL;
  ELSIF NEW.account_status = 'blocked' AND NEW.account_status IS DISTINCT FROM OLD.account_status THEN
    NEW.blocked_at := now();
    NEW.blocked_by := auth.uid();
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_customer_account_status_trigger
  ON public.customer_profiles;

CREATE TRIGGER guard_customer_account_status_trigger
  BEFORE UPDATE ON public.customer_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_customer_account_status();

-- Record every administrator status change in the existing history table.
CREATE OR REPLACE FUNCTION public.log_customer_account_status_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.account_status IS DISTINCT FROM OLD.account_status THEN
    INSERT INTO public.customer_account_status_history (
      user_id, old_status, new_status, reason, changed_by
    )
    VALUES (
      NEW.user_id,
      OLD.account_status,
      NEW.account_status,
      NEW.blocked_reason,
      auth.uid()
    );
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS log_customer_account_status_change_trigger
  ON public.customer_profiles;

CREATE TRIGGER log_customer_account_status_change_trigger
  AFTER UPDATE OF account_status ON public.customer_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.log_customer_account_status_change();

-- Admin-only function for blocking and unblocking customers.
CREATE OR REPLACE FUNCTION public.admin_set_customer_status(
  p_user_id uuid,
  p_status text,
  p_reason text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator access required';
  END IF;

  IF p_status NOT IN ('active', 'blocked') THEN
    RAISE EXCEPTION 'Invalid customer account status';
  END IF;

  UPDATE public.customer_profiles
  SET
    account_status = p_status,
    blocked_reason = CASE
      WHEN p_status = 'blocked' THEN NULLIF(trim(p_reason), '')
      ELSE NULL
    END,
    blocked_at = CASE
      WHEN p_status = 'blocked' THEN now()
      ELSE NULL
    END,
    blocked_by = CASE
      WHEN p_status = 'blocked' THEN auth.uid()
      ELSE NULL
    END,
    updated_at = now()
  WHERE user_id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Customer profile not found';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_customer_status(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_set_customer_status(uuid, text, text) TO authenticated;

COMMIT;

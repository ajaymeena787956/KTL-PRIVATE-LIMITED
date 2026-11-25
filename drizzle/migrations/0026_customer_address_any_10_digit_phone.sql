BEGIN;
ALTER TABLE public.customer_addresses
  DROP CONSTRAINT IF EXISTS customer_addresses_phone_check;
ALTER TABLE public.customer_addresses
  ADD CONSTRAINT customer_addresses_phone_10_digits_check
  CHECK (phone ~ '^[0-9]{10}$');
COMMIT;

BEGIN;

-- Private bucket dedicated to customer profile photos.
INSERT INTO storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
VALUES (
  'customer-avatars',
  'customer-avatars',
  false,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = 5242880,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp'];

-- Customers may update only their own avatar path.
GRANT UPDATE (avatar_url)
ON public.customer_profiles TO authenticated;

DROP POLICY IF EXISTS "Customers upload own avatar" ON storage.objects;
CREATE POLICY "Customers upload own avatar"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'customer-avatars'
  AND (storage.foldername(name))[1] = auth.uid()::text
);

DROP POLICY IF EXISTS "Customers read own avatar" ON storage.objects;
CREATE POLICY "Customers read own avatar"
ON storage.objects FOR SELECT TO authenticated
USING (
  bucket_id = 'customer-avatars'
  AND (storage.foldername(name))[1] = auth.uid()::text
);

DROP POLICY IF EXISTS "Customers update own avatar" ON storage.objects;
CREATE POLICY "Customers update own avatar"
ON storage.objects FOR UPDATE TO authenticated
USING (
  bucket_id = 'customer-avatars'
  AND (storage.foldername(name))[1] = auth.uid()::text
)
WITH CHECK (
  bucket_id = 'customer-avatars'
  AND (storage.foldername(name))[1] = auth.uid()::text
);

DROP POLICY IF EXISTS "Customers delete own avatar" ON storage.objects;
CREATE POLICY "Customers delete own avatar"
ON storage.objects FOR DELETE TO authenticated
USING (
  bucket_id = 'customer-avatars'
  AND (storage.foldername(name))[1] = auth.uid()::text
);

COMMIT;

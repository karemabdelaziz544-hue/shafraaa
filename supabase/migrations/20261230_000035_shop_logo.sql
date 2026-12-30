-- =============================================================================
-- Migration 35: Shop Logo Column & Storage Bucket (shop-logos)
-- File: supabase/migrations/20261230_000035_shop_logo.sql
--
-- IMPORTANT: Created and NOT applied. Operator runs this in Supabase SQL Editor.
-- Idempotent, zero data loss, never edits migrations 0001 to 0034.
-- Follows the existing storage bucket migration precedent from Migration 0002
-- (invoice-attachments) and Migration 0008 (store-product-images).
-- =============================================================================

-- 1. Nullable logo URL column on public.shops
ALTER TABLE public.shops
    ADD COLUMN IF NOT EXISTS logo_url TEXT NULL;

-- 2. Public-read storage bucket for shop logos (max 2 MB, PNG/JPG/WebP only)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'shop-logos',
    'shop-logos',
    true,
    2097152,
    ARRAY['image/png', 'image/jpeg', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

-- 3. Folder-scoped RLS policies: object path is {shop_id}/logo.{ext}
--    Public can read; only authenticated users with settings.manage can write
--    inside their own shop's folder.
DROP POLICY IF EXISTS "Allow public read access for shop logos" ON storage.objects;
CREATE POLICY "Allow public read access for shop logos"
    ON storage.objects FOR SELECT
    TO public
    USING (bucket_id = 'shop-logos');

DROP POLICY IF EXISTS "Shop settings managers upload shop logo" ON storage.objects;
CREATE POLICY "Shop settings managers upload shop logo"
    ON storage.objects FOR INSERT
    TO authenticated
    WITH CHECK (
        bucket_id = 'shop-logos'
        AND (storage.foldername(name))[1] = public.get_current_user_shop_id()::text
        AND public.has_permission('settings.manage')
    );

DROP POLICY IF EXISTS "Shop settings managers update shop logo" ON storage.objects;
CREATE POLICY "Shop settings managers update shop logo"
    ON storage.objects FOR UPDATE
    TO authenticated
    USING (
        bucket_id = 'shop-logos'
        AND (storage.foldername(name))[1] = public.get_current_user_shop_id()::text
        AND public.has_permission('settings.manage')
    )
    WITH CHECK (
        bucket_id = 'shop-logos'
        AND (storage.foldername(name))[1] = public.get_current_user_shop_id()::text
        AND public.has_permission('settings.manage')
    );

DROP POLICY IF EXISTS "Shop settings managers delete shop logo" ON storage.objects;
CREATE POLICY "Shop settings managers delete shop logo"
    ON storage.objects FOR DELETE
    TO authenticated
    USING (
        bucket_id = 'shop-logos'
        AND (storage.foldername(name))[1] = public.get_current_user_shop_id()::text
        AND public.has_permission('settings.manage')
    );

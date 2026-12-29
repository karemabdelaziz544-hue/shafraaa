-- =============================================================================
-- Migration 23: Shop Business Type
-- File: supabase/migrations/20261229_000023_shop_business_type.sql
-- Idempotent, zero data loss.
-- Adds public.shops.business_type with default 'general' and check constraint.
-- Does NOT touch RLS policies, grants, functions, other tables, or existing data.
-- =============================================================================

ALTER TABLE public.shops
    ADD COLUMN IF NOT EXISTS business_type TEXT NOT NULL DEFAULT 'general';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'chk_shops_business_type'
          AND conrelid = 'public.shops'::regclass
    ) THEN
        ALTER TABLE public.shops
            ADD CONSTRAINT chk_shops_business_type
            CHECK (business_type IN ('general', 'restaurant', 'clothes', 'grocery'));
    END IF;
END $$;

UPDATE public.shops
SET business_type = 'general'
WHERE business_type IS NULL
   OR btrim(business_type) = '';

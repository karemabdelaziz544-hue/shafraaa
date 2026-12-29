-- =============================================================================
-- Migration 25: Sale Line Preparation Snapshot
-- File: supabase/migrations/20261229_000025_sale_line_preparation.sql
-- Idempotent, zero data loss.
-- Adds preparation_id, preparation_name, preparation_price to
-- public.sales_invoice_items only. No backfill, no default on preparation_name,
-- no RLS/policy change, no data update.
-- =============================================================================

ALTER TABLE public.sales_invoice_items
    ADD COLUMN IF NOT EXISTS preparation_id UUID REFERENCES public.preparations(id) ON DELETE SET NULL;

ALTER TABLE public.sales_invoice_items
    ADD COLUMN IF NOT EXISTS preparation_name TEXT;

ALTER TABLE public.sales_invoice_items
    ADD COLUMN IF NOT EXISTS preparation_price NUMERIC(12,2) NOT NULL DEFAULT 0;

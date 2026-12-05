-- ============================================================================
-- Migration 9b (Standalone Backfill Script): Opening Balance Stock Movements
--
-- DO NOT RUN AUTOMATICALLY — review and run ONCE after Migration 9 is applied.
--
-- Purpose:
-- Creates ONE opening balance movement per product from its current quantity
-- (minus any pre-existing stock_movements already logged for that product, e.g.
-- from Migration 8 online orders) so that SUM(quantity_delta) equals current_stock
-- and ledger history starts 100% consistent.
--
-- Safe & Idempotent: skips any product that already has a reference_type = 'opening_balance' row.
-- ============================================================================

-- Preview query (optional — run first to inspect what will be inserted):
-- SELECT
--     p.id AS product_id,
--     p.name,
--     p.current_stock,
--     COALESCE(m.existing_delta, 0) AS existing_movements_delta,
--     ROUND((p.current_stock - COALESCE(m.existing_delta, 0))::numeric, 2) AS opening_balance_to_insert
-- FROM public.products p
-- LEFT JOIN (
--     SELECT product_id, SUM(quantity_delta) AS existing_delta
--     FROM public.stock_movements
--     GROUP BY product_id
-- ) m ON m.product_id = p.id
-- WHERE p.deleted_at IS NULL
--   AND NOT EXISTS (
--       SELECT 1 FROM public.stock_movements sm
--       WHERE sm.product_id = p.id AND sm.reference_type = 'opening_balance'
--   )
--   AND ROUND((p.current_stock - COALESCE(m.existing_delta, 0))::numeric, 2) <> 0;

BEGIN;

WITH existing_summary AS (
    SELECT
        product_id,
        COALESCE(SUM(quantity_delta), 0)::numeric(12,2) AS sum_delta,
        MIN(created_at) AS first_movement_at
    FROM public.stock_movements
    GROUP BY product_id
),
candidates AS (
    SELECT
        p.id AS product_id,
        p.shop_id,
        ROUND((p.current_stock - COALESCE(es.sum_delta, 0))::numeric, 2) AS opening_delta,
        ROUND((COALESCE(p.cost_price, 0) + COALESCE(p.extra_cost, 0))::numeric, 2) AS unit_cost,
        CASE
            WHEN es.first_movement_at IS NOT NULL THEN es.first_movement_at - INTERVAL '1 second'
            ELSE COALESCE(p.created_at, now())
        END AS movement_time
    FROM public.products p
    LEFT JOIN existing_summary es ON es.product_id = p.id
    WHERE p.deleted_at IS NULL
      AND NOT EXISTS (
          SELECT 1
          FROM public.stock_movements sm
          WHERE sm.product_id = p.id
            AND sm.reference_type = 'opening_balance'
      )
)
INSERT INTO public.stock_movements (
    shop_id,
    product_id,
    created_at,
    movement_type,
    quantity_delta,
    unit_cost,
    reference_type,
    reference_id,
    balance_after,
    note,
    created_by,
    stock_before,
    stock_after
)
SELECT
    c.shop_id,
    c.product_id,
    c.movement_time,
    'adjustment',
    c.opening_delta,
    c.unit_cost,
    'opening_balance',
    c.product_id,
    c.opening_delta,
    'رصيد افتتاحي ترحيلي من المخزون الحالي لتأسيس سجل حركات المخزون',
    NULL,
    0.00,
    c.opening_delta
FROM candidates c
WHERE c.opening_delta <> 0;

COMMIT;

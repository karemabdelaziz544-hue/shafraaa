-- ============================================================================
-- Migration 14: Backfill monthly_salary_runs.total_gross_salary from items
--
-- For any salary run whose total_gross_salary is 0 (e.g. runs created before
-- Migration 13 added/backfilled columns) while having rows in
-- monthly_salary_run_items, populate total_gross_salary from the run's own
-- items using SUM(monthly_salary), with per-item fallback to
-- GREATEST(0, computed_net + already_paid_amount + advances_amount) if
-- monthly_salary is 0.
--
-- Safe, idempotent, and non-destructive.
-- ============================================================================

UPDATE public.monthly_salary_runs AS r
SET total_gross_salary = agg.derived_gross,
    updated_at = now()
FROM (
    SELECT
        i.run_id,
        ROUND(
            SUM(
                CASE
                    WHEN COALESCE(i.monthly_salary, 0) > 0 THEN i.monthly_salary
                    ELSE GREATEST(
                        0,
                        COALESCE(i.computed_net, 0)
                        + COALESCE(i.already_paid_amount, 0)
                        + COALESCE(i.advances_amount, 0)
                    )
                END
            )::numeric,
            2
        ) AS derived_gross
    FROM public.monthly_salary_run_items AS i
    GROUP BY i.run_id
    HAVING COUNT(*) > 0
) AS agg
WHERE r.id = agg.run_id
  AND COALESCE(r.total_gross_salary, 0) = 0
  AND agg.derived_gross > 0;

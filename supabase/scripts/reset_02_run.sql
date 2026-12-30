-- =============================================================================
-- SHAFRAAA — PRE-LAUNCH FULL DATA RESET: STEP 2 (DESTRUCTIVE RUN)
-- File: supabase/scripts/reset_02_run.sql
--
-- =============================================================================
--  !!! WARNING — READ BEFORE RUNNING !!!
-- =============================================================================
--  1. RUN supabase/scripts/reset_01_preview.sql FIRST and carefully review:
--       - Every table row count to be deleted
--       - Every account marked KEEP vs DELETE
--  2. TAKE A FULL DATABASE BACKUP from the Supabase Dashboard BEFORE running
--     this script (Database -> Backups -> Create / verify latest snapshot).
--  3. THIS OPERATION CANNOT BE UNDONE once COMMIT; completes.
--
--  WHAT THIS SCRIPT PRESERVES:
--    - public.shops (all dashboards, business_type, timezone, shop settings)
--    - public.store_settings
--    - public.delivery_governorates (27 governorates & delivery pricing)
--    - store_api.store_config
--    - public.roles & public.role_permissions
--    - public.shop_owners
--    - Kept accounts (platform admin + one primary owner/admin per shop,
--      selected by role & is_platform_admin — NO hardcoded emails)
--
--  WHAT THIS SCRIPT DELETES:
--    - Every transactional and master data row listed in steps 1–10 below
--    - Every non-kept user_permission_overrides, profiles, and auth.users row
--    - Resets sales invoice counter & drawer/stocktake sequences to start at 1
--
--  SAFETY:
--    - Runs inside ONE explicit BEGIN; ... COMMIT; transaction.
--    - Uses explicit DELETE FROM in FK-safe child-before-parent order.
--    - NEVER uses TRUNCATE ... CASCADE.
--    - Guards optional tables & columns with to_regclass() / information_schema.
--    - Aborts immediately if zero kept accounts are resolved.
--    - Creates NO persistent functions, triggers, or cron jobs.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- STEP 0: Verify kept user IDs exist by role / is_platform_admin (no emails,
--         no temp table so it works reliably in Supabase SQL Editor)
-- -----------------------------------------------------------------------------
DO $$
DECLARE
    v_kept_count INTEGER;
BEGIN
    WITH ranked_admins AS (
        SELECT
            p.id,
            p.shop_id,
            p.role,
            COALESCE(p.is_platform_admin, false) AS is_platform_admin,
            ROW_NUMBER() OVER (
                PARTITION BY p.shop_id
                ORDER BY
                    COALESCE(p.is_platform_admin, false) DESC,
                    CASE WHEN p.role = 'owner' THEN 0 WHEN p.role = 'admin' THEN 1 ELSE 2 END,
                    p.is_active DESC,
                    p.created_at ASC,
                    p.id ASC
            ) AS shop_owner_rank
        FROM public.profiles p
        WHERE COALESCE(p.is_platform_admin, false) = true
           OR (p.shop_id IS NOT NULL AND p.role IN ('admin', 'owner'))
    )
    SELECT count(*)
    INTO v_kept_count
    FROM ranked_admins
    WHERE is_platform_admin = true
       OR (role IN ('admin', 'owner') AND shop_owner_rank = 1);

    -- Abort transaction if no kept accounts were found (prevents total lockout)
    IF COALESCE(v_kept_count, 0) = 0 THEN
        RAISE EXCEPTION 'ABORTED: Zero kept owner/platform-admin accounts resolved. Transaction rolled back.';
    END IF;
END $$;

-- -----------------------------------------------------------------------------
-- STEP 1: Closing adjustments, monthly closes & daily closes (FIRST!)
--   Deleting daily_closes & monthly_closes first unlocks all 11
--   trg_lock_closed_* BEFORE DELETE triggers because public.is_date_locked()
--   checks those two tables.
-- -----------------------------------------------------------------------------
DO $$
BEGIN
    IF to_regclass('public.closing_adjustments') IS NOT NULL THEN
        DELETE FROM public.closing_adjustments;
    END IF;
    IF to_regclass('public.monthly_closes') IS NOT NULL THEN
        DELETE FROM public.monthly_closes;
    END IF;
    IF to_regclass('public.daily_closes') IS NOT NULL THEN
        DELETE FROM public.daily_closes;
    END IF;
END $$;

-- -----------------------------------------------------------------------------
-- STEP 2: Delivery module (children before parent; before invoices/customers)
-- -----------------------------------------------------------------------------
DO $$
BEGIN
    IF to_regclass('public.delivery_order_events') IS NOT NULL THEN
        DELETE FROM public.delivery_order_events;
    END IF;
    IF to_regclass('public.delivery_orders') IS NOT NULL THEN
        DELETE FROM public.delivery_orders;
    END IF;
END $$;

-- -----------------------------------------------------------------------------
-- STEP 3: Online orders, stock movements & storefront rate limits
--   online_order_items has NO ACTION FK to products, so must precede products.
-- -----------------------------------------------------------------------------
DO $$
BEGIN
    IF to_regclass('public.online_order_items') IS NOT NULL THEN
        DELETE FROM public.online_order_items;
    END IF;
    IF to_regclass('public.stock_movements') IS NOT NULL THEN
        DELETE FROM public.stock_movements;
    END IF;
    IF to_regclass('public.online_orders') IS NOT NULL THEN
        DELETE FROM public.online_orders;
    END IF;
    IF to_regclass('store_api.store_order_rate_limits') IS NOT NULL THEN
        DELETE FROM store_api.store_order_rate_limits;
    END IF;
END $$;

-- -----------------------------------------------------------------------------
-- STEP 4: Sales returns, invoice payments, sales invoices & invoice counters
--   Deleting public.shop_invoice_counters resets atomic numbering so the next
--   invoice for every shop is INV-2026-00001.
-- -----------------------------------------------------------------------------
DELETE FROM public.sales_return_items;
DELETE FROM public.sales_returns;

DO $$
BEGIN
    IF to_regclass('public.invoice_payments') IS NOT NULL THEN
        DELETE FROM public.invoice_payments;
    END IF;
END $$;

DELETE FROM public.sales_invoice_items;
DELETE FROM public.sales_invoices;

DO $$
BEGIN
    IF to_regclass('public.shop_invoice_counters') IS NOT NULL THEN
        DELETE FROM public.shop_invoice_counters;
    END IF;
END $$;

-- -----------------------------------------------------------------------------
-- STEP 5: Purchases & supplier ledgers
-- -----------------------------------------------------------------------------
DELETE FROM public.purchase_invoice_items;
DELETE FROM public.purchase_invoices;
DELETE FROM public.supplier_payments;
DELETE FROM public.supplier_transactions;

-- -----------------------------------------------------------------------------
-- STEP 6: Stocktakes, damage, price history, storefront links, preparations,
--         products & categories
--   Migration 22 added categories.parent_id REFERENCES categories(id) ON DELETE
--   RESTRICT, so parent_id must be nulled before deleting categories.
-- -----------------------------------------------------------------------------
DELETE FROM public.physical_inventory_items;
DELETE FROM public.physical_inventory_counts;
DELETE FROM public.damaged_items;
DELETE FROM public.price_history;

DO $$
BEGIN
    IF to_regclass('public.store_product_settings') IS NOT NULL THEN
        DELETE FROM public.store_product_settings;
    END IF;
    IF to_regclass('public.product_preparations') IS NOT NULL THEN
        DELETE FROM public.product_preparations;
    END IF;
    IF to_regclass('public.preparations') IS NOT NULL THEN
        DELETE FROM public.preparations;
    END IF;
END $$;

DELETE FROM public.products;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name   = 'categories'
          AND column_name  = 'parent_id'
    ) THEN
        UPDATE public.categories
        SET parent_id = NULL
        WHERE parent_id IS NOT NULL;
    END IF;
END $$;

DELETE FROM public.categories;

-- -----------------------------------------------------------------------------
-- STEP 7: Customers & suppliers
-- -----------------------------------------------------------------------------
DELETE FROM public.customer_transactions;
DELETE FROM public.customers;
DELETE FROM public.suppliers;

-- -----------------------------------------------------------------------------
-- STEP 8: Payroll, employees, recurring expenses, expenses, expense categories,
--         shipping settlements & owner withdrawals (keeps public.shop_owners)
-- -----------------------------------------------------------------------------
DO $$
BEGIN
    IF to_regclass('public.monthly_salary_run_items') IS NOT NULL THEN
        DELETE FROM public.monthly_salary_run_items;
    END IF;
    IF to_regclass('public.employee_transactions') IS NOT NULL THEN
        DELETE FROM public.employee_transactions;
    END IF;
    IF to_regclass('public.monthly_salary_runs') IS NOT NULL THEN
        DELETE FROM public.monthly_salary_runs;
    END IF;
    IF to_regclass('public.employees') IS NOT NULL THEN
        DELETE FROM public.employees;
    END IF;
    IF to_regclass('public.recurring_expense_postings') IS NOT NULL THEN
        DELETE FROM public.recurring_expense_postings;
    END IF;
    IF to_regclass('public.recurring_expense_templates') IS NOT NULL THEN
        DELETE FROM public.recurring_expense_templates;
    END IF;
END $$;

DELETE FROM public.expenses;

DO $$
BEGIN
    IF to_regclass('public.expense_categories') IS NOT NULL THEN
        DELETE FROM public.expense_categories;
    END IF;
    IF to_regclass('public.shipping_settlements') IS NOT NULL THEN
        DELETE FROM public.shipping_settlements;
    END IF;
END $$;

DELETE FROM public.owner_withdrawals;

-- -----------------------------------------------------------------------------
-- STEP 9: Drawer sessions & shop wallets
-- -----------------------------------------------------------------------------
DELETE FROM public.drawer_sessions;

DO $$
BEGIN
    IF to_regclass('public.shop_wallets') IS NOT NULL THEN
        DELETE FROM public.shop_wallets;
    END IF;
END $$;

-- -----------------------------------------------------------------------------
-- STEP 10: Audit logs, invitations & login attempts
-- -----------------------------------------------------------------------------
DELETE FROM public.audit_logs;

DO $$
BEGIN
    IF to_regclass('public.user_invitations') IS NOT NULL THEN
        DELETE FROM public.user_invitations;
    END IF;
    IF to_regclass('public.login_attempts') IS NOT NULL THEN
        DELETE FROM public.login_attempts;
    END IF;
END $$;

-- -----------------------------------------------------------------------------
-- STEP 11: Detach updated_by on preserved config tables, then delete non-kept
--          user_permission_overrides, profiles & auth.users
--          (self-contained DO block using v_kept_ids UUID[] — no temp table)
-- -----------------------------------------------------------------------------
DO $$
DECLARE
    v_kept_ids UUID[];
BEGIN
    WITH ranked_admins AS (
        SELECT
            p.id,
            p.shop_id,
            p.role,
            COALESCE(p.is_platform_admin, false) AS is_platform_admin,
            ROW_NUMBER() OVER (
                PARTITION BY p.shop_id
                ORDER BY
                    COALESCE(p.is_platform_admin, false) DESC,
                    CASE WHEN p.role = 'owner' THEN 0 WHEN p.role = 'admin' THEN 1 ELSE 2 END,
                    p.is_active DESC,
                    p.created_at ASC,
                    p.id ASC
            ) AS shop_owner_rank
        FROM public.profiles p
        WHERE COALESCE(p.is_platform_admin, false) = true
           OR (p.shop_id IS NOT NULL AND p.role IN ('admin', 'owner'))
    )
    SELECT COALESCE(array_agg(id), ARRAY[]::UUID[])
    INTO v_kept_ids
    FROM ranked_admins
    WHERE is_platform_admin = true
       OR (role IN ('admin', 'owner') AND shop_owner_rank = 1);

    IF COALESCE(cardinality(v_kept_ids), 0) = 0 THEN
        RAISE EXCEPTION 'ABORTED: Zero kept owner/platform-admin accounts resolved in Step 11. Transaction rolled back.';
    END IF;

    IF to_regclass('public.store_settings') IS NOT NULL THEN
        UPDATE public.store_settings
        SET updated_by = NULL
        WHERE updated_by IS NOT NULL
          AND NOT (updated_by = ANY(v_kept_ids));
    END IF;

    IF to_regclass('public.role_permissions') IS NOT NULL THEN
        UPDATE public.role_permissions
        SET updated_by = NULL
        WHERE updated_by IS NOT NULL
          AND NOT (updated_by = ANY(v_kept_ids));
    END IF;

    IF to_regclass('public.user_permission_overrides') IS NOT NULL THEN
        UPDATE public.user_permission_overrides
        SET updated_by = NULL
        WHERE updated_by IS NOT NULL
          AND NOT (updated_by = ANY(v_kept_ids));

        DELETE FROM public.user_permission_overrides
        WHERE NOT (user_id = ANY(v_kept_ids));
    END IF;

    DELETE FROM public.profiles
    WHERE NOT (id = ANY(v_kept_ids));

    DELETE FROM auth.users
    WHERE NOT (id = ANY(v_kept_ids));
END $$;

-- -----------------------------------------------------------------------------
-- STEP 12: Reset serial sequences so numbering starts again from 1
--   (Sales invoice numbering INV-2026-00001 was already reset in Step 4 by
--    clearing public.shop_invoice_counters.)
-- -----------------------------------------------------------------------------
DO $$
DECLARE
    v_seq TEXT;
BEGIN
    IF to_regclass('public.drawer_sessions') IS NOT NULL THEN
        v_seq := pg_get_serial_sequence('public.drawer_sessions', 'session_number');
        IF v_seq IS NOT NULL THEN
            PERFORM setval(v_seq, 1, false);
        END IF;
    END IF;

    IF to_regclass('public.physical_inventory_counts') IS NOT NULL THEN
        v_seq := pg_get_serial_sequence('public.physical_inventory_counts', 'count_number');
        IF v_seq IS NOT NULL THEN
            PERFORM setval(v_seq, 1, false);
        END IF;
    END IF;
END $$;

COMMIT;

-- =============================================================================
-- POST-RESET VERIFICATION (runs after COMMIT)
--   Confirm every cleared table count is 0, preserved config tables are intact,
--   and only the expected owner / platform-admin accounts remain.
-- =============================================================================

-- VERIFY 1: Per-table row counts (every EXISTS row must show 0)
WITH full_wipe_tables (step_order, table_name, wipe_mode) AS (
    VALUES
        ( 1, 'public.closing_adjustments',          'ALL ROWS'),
        ( 2, 'public.monthly_closes',               'ALL ROWS'),
        ( 3, 'public.daily_closes',                 'ALL ROWS'),
        ( 4, 'public.delivery_order_events',        'ALL ROWS'),
        ( 5, 'public.delivery_orders',              'ALL ROWS'),
        ( 6, 'public.online_order_items',           'ALL ROWS'),
        ( 7, 'public.stock_movements',              'ALL ROWS'),
        ( 8, 'public.online_orders',                'ALL ROWS'),
        ( 9, 'store_api.store_order_rate_limits',   'ALL ROWS'),
        (10, 'public.sales_return_items',           'ALL ROWS'),
        (11, 'public.sales_returns',                'ALL ROWS'),
        (12, 'public.invoice_payments',             'ALL ROWS'),
        (13, 'public.sales_invoice_items',          'ALL ROWS'),
        (14, 'public.sales_invoices',               'ALL ROWS'),
        (15, 'public.shop_invoice_counters',        'ALL ROWS'),
        (16, 'public.purchase_invoice_items',       'ALL ROWS'),
        (17, 'public.purchase_invoices',            'ALL ROWS'),
        (18, 'public.supplier_payments',            'ALL ROWS'),
        (19, 'public.supplier_transactions',        'ALL ROWS'),
        (20, 'public.physical_inventory_items',     'ALL ROWS'),
        (21, 'public.physical_inventory_counts',    'ALL ROWS'),
        (22, 'public.damaged_items',                'ALL ROWS'),
        (23, 'public.price_history',                'ALL ROWS'),
        (24, 'public.store_product_settings',       'ALL ROWS'),
        (25, 'public.product_preparations',         'ALL ROWS'),
        (26, 'public.preparations',                 'ALL ROWS'),
        (27, 'public.products',                     'ALL ROWS'),
        (28, 'public.categories',                   'ALL ROWS'),
        (29, 'public.customer_transactions',        'ALL ROWS'),
        (30, 'public.customers',                    'ALL ROWS'),
        (31, 'public.suppliers',                    'ALL ROWS'),
        (32, 'public.monthly_salary_run_items',     'ALL ROWS'),
        (33, 'public.employee_transactions',        'ALL ROWS'),
        (34, 'public.monthly_salary_runs',          'ALL ROWS'),
        (35, 'public.employees',                    'ALL ROWS'),
        (36, 'public.recurring_expense_postings',   'ALL ROWS'),
        (37, 'public.recurring_expense_templates',  'ALL ROWS'),
        (38, 'public.expenses',                     'ALL ROWS'),
        (39, 'public.expense_categories',           'ALL ROWS'),
        (40, 'public.shipping_settlements',         'ALL ROWS'),
        (41, 'public.owner_withdrawals',            'ALL ROWS'),
        (42, 'public.drawer_sessions',              'ALL ROWS'),
        (43, 'public.shop_wallets',                 'ALL ROWS'),
        (44, 'public.audit_logs',                   'ALL ROWS'),
        (45, 'public.user_invitations',             'ALL ROWS'),
        (46, 'public.login_attempts',               'ALL ROWS')
),
full_wipe_counts AS (
    SELECT
        t.step_order,
        t.table_name,
        t.wipe_mode,
        CASE
            WHEN to_regclass(t.table_name) IS NULL THEN 'MISSING (skipped)'
            ELSE 'EXISTS'
        END AS table_status,
        CASE
            WHEN to_regclass(t.table_name) IS NULL THEN NULL::bigint
            ELSE ((xpath(
                '/row/cnt/text()',
                query_to_xml(format('SELECT count(*) AS cnt FROM %s', t.table_name), false, true, '')
            ))[1]::text)::bigint
        END AS remaining_rows
    FROM full_wipe_tables t
),
partial_wipe_counts AS (
    SELECT
        47 AS step_order,
        'public.user_permission_overrides' AS table_name,
        'NON-KEPT USERS ONLY' AS wipe_mode,
        CASE
            WHEN to_regclass('public.user_permission_overrides') IS NULL THEN 'MISSING (skipped)'
            ELSE 'EXISTS'
        END AS table_status,
        CASE
            WHEN to_regclass('public.user_permission_overrides') IS NULL THEN NULL::bigint
            ELSE ((xpath(
                '/row/cnt/text()',
                query_to_xml(
                    $sql$
                    WITH ranked_admins AS (
                        SELECT
                            p.id,
                            p.shop_id,
                            p.role,
                            COALESCE(p.is_platform_admin, false) AS is_platform_admin,
                            ROW_NUMBER() OVER (
                                PARTITION BY p.shop_id
                                ORDER BY
                                    COALESCE(p.is_platform_admin, false) DESC,
                                    CASE WHEN p.role = 'owner' THEN 0 WHEN p.role = 'admin' THEN 1 ELSE 2 END,
                                    p.is_active DESC,
                                    p.created_at ASC,
                                    p.id ASC
                            ) AS shop_owner_rank
                        FROM public.profiles p
                        WHERE COALESCE(p.is_platform_admin, false) = true
                           OR (p.shop_id IS NOT NULL AND p.role IN ('admin', 'owner'))
                    ),
                    kept_users AS (
                        SELECT id
                        FROM ranked_admins
                        WHERE is_platform_admin = true
                           OR (role IN ('admin', 'owner') AND shop_owner_rank = 1)
                    )
                    SELECT count(*) AS cnt
                    FROM public.user_permission_overrides o
                    WHERE o.user_id NOT IN (SELECT id FROM kept_users)
                    $sql$,
                    false, true, ''
                )
            ))[1]::text)::bigint
        END AS remaining_rows

    UNION ALL

    SELECT
        48 AS step_order,
        'public.profiles' AS table_name,
        'NON-KEPT USERS ONLY' AS wipe_mode,
        CASE
            WHEN to_regclass('public.profiles') IS NULL THEN 'MISSING (skipped)'
            ELSE 'EXISTS'
        END AS table_status,
        CASE
            WHEN to_regclass('public.profiles') IS NULL THEN NULL::bigint
            ELSE ((xpath(
                '/row/cnt/text()',
                query_to_xml(
                    $sql$
                    WITH ranked_admins AS (
                        SELECT
                            p.id,
                            p.shop_id,
                            p.role,
                            COALESCE(p.is_platform_admin, false) AS is_platform_admin,
                            ROW_NUMBER() OVER (
                                PARTITION BY p.shop_id
                                ORDER BY
                                    COALESCE(p.is_platform_admin, false) DESC,
                                    CASE WHEN p.role = 'owner' THEN 0 WHEN p.role = 'admin' THEN 1 ELSE 2 END,
                                    p.is_active DESC,
                                    p.created_at ASC,
                                    p.id ASC
                            ) AS shop_owner_rank
                        FROM public.profiles p
                        WHERE COALESCE(p.is_platform_admin, false) = true
                           OR (p.shop_id IS NOT NULL AND p.role IN ('admin', 'owner'))
                    ),
                    kept_users AS (
                        SELECT id
                        FROM ranked_admins
                        WHERE is_platform_admin = true
                           OR (role IN ('admin', 'owner') AND shop_owner_rank = 1)
                    )
                    SELECT count(*) AS cnt
                    FROM public.profiles p
                    WHERE p.id NOT IN (SELECT id FROM kept_users)
                    $sql$,
                    false, true, ''
                )
            ))[1]::text)::bigint
        END AS remaining_rows

    UNION ALL

    SELECT
        49 AS step_order,
        'auth.users' AS table_name,
        'NON-KEPT USERS ONLY' AS wipe_mode,
        CASE
            WHEN to_regclass('auth.users') IS NULL THEN 'MISSING (skipped)'
            ELSE 'EXISTS'
        END AS table_status,
        CASE
            WHEN to_regclass('auth.users') IS NULL THEN NULL::bigint
            ELSE ((xpath(
                '/row/cnt/text()',
                query_to_xml(
                    $sql$
                    WITH ranked_admins AS (
                        SELECT
                            p.id,
                            p.shop_id,
                            p.role,
                            COALESCE(p.is_platform_admin, false) AS is_platform_admin,
                            ROW_NUMBER() OVER (
                                PARTITION BY p.shop_id
                                ORDER BY
                                    COALESCE(p.is_platform_admin, false) DESC,
                                    CASE WHEN p.role = 'owner' THEN 0 WHEN p.role = 'admin' THEN 1 ELSE 2 END,
                                    p.is_active DESC,
                                    p.created_at ASC,
                                    p.id ASC
                            ) AS shop_owner_rank
                        FROM public.profiles p
                        WHERE COALESCE(p.is_platform_admin, false) = true
                           OR (p.shop_id IS NOT NULL AND p.role IN ('admin', 'owner'))
                    ),
                    kept_users AS (
                        SELECT id
                        FROM ranked_admins
                        WHERE is_platform_admin = true
                           OR (role IN ('admin', 'owner') AND shop_owner_rank = 1)
                    )
                    SELECT count(*) AS cnt
                    FROM auth.users u
                    WHERE u.id NOT IN (SELECT id FROM kept_users)
                    $sql$,
                    false, true, ''
                )
            ))[1]::text)::bigint
        END AS remaining_rows
)
SELECT step_order, table_name, wipe_mode, table_status, remaining_rows
FROM (
    SELECT * FROM full_wipe_counts
    UNION ALL
    SELECT * FROM partial_wipe_counts
) all_counts
ORDER BY step_order;

-- VERIFY 2: Preserved configuration tables (must match preview counts)
WITH preserved_tables (table_name, notes) AS (
    VALUES
        ('public.shops',                 'All dashboards, business_type, timezone, shop settings'),
        ('public.store_settings',        'Online storefront open/close settings'),
        ('public.delivery_governorates', '27 governorates & delivery pricing per shop'),
        ('store_api.store_config',       'Storefront singleton config'),
        ('public.roles',                 'Shop RBAC role definitions'),
        ('public.role_permissions',      'Shop RBAC permission matrix'),
        ('public.shop_owners',           'Registered shop owners (required by withdrawals & settings)')
)
SELECT
    p.table_name,
    CASE
        WHEN to_regclass(p.table_name) IS NULL THEN 'MISSING'
        ELSE 'EXISTS'
    END AS table_status,
    CASE
        WHEN to_regclass(p.table_name) IS NULL THEN NULL::bigint
        ELSE ((xpath(
            '/row/cnt/text()',
            query_to_xml(format('SELECT count(*) AS cnt FROM %s', p.table_name), false, true, '')
        ))[1]::text)::bigint
    END AS rows_preserved,
    p.notes
FROM preserved_tables p
ORDER BY p.table_name;

-- VERIFY 3: Surviving accounts after reset
SELECT
    u.email,
    p.full_name,
    p.role,
    COALESCE(p.is_platform_admin, false) AS is_platform_admin,
    p.is_active,
    s.name AS shop_name,
    p.shop_id,
    COALESCE(p.id, u.id) AS user_id
FROM auth.users u
FULL OUTER JOIN public.profiles p ON p.id = u.id
LEFT JOIN public.shops s ON s.id = p.shop_id
ORDER BY
    COALESCE(p.is_platform_admin, false) DESC,
    s.name NULLS LAST,
    u.email NULLS LAST;

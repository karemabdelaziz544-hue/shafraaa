-- =============================================================================
-- SHAFRAAA — PRE-LAUNCH FULL DATA RESET: STEP 1 (READ-ONLY PREVIEW)
-- File: supabase/scripts/reset_01_preview.sql
--
-- PURPOSE:
--   100% READ-ONLY preview of what supabase/scripts/reset_02_run.sql will do.
--   - Changes NOTHING (zero INSERT / UPDATE / DELETE / DDL / temp tables).
--   - Safe to run multiple times in the Supabase SQL Editor.
--   - Uses to_regclass() guards so missing optional tables never error.
--   - Decides kept accounts strictly by role & is_platform_admin (no emails).
--
-- INSTRUCTIONS:
--   1. Run this entire script FIRST and inspect all three result sets:
--        (a) Per-table row counts to be deleted
--        (b) Preserved configuration table counts (must remain untouched)
--        (c) Exact list of accounts marked KEEP vs DELETE (with email & shop)
--   2. Verify every surviving account is correct.
--   3. Take a full backup from Supabase Dashboard before running reset_02_run.sql.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- RESULT SET 1: Row counts that reset_02_run.sql WILL DELETE
--   * Full-wipe tables (steps 1–46, listed in FK-safe child-before-parent order)
--   * Partial-wipe tables (steps 47–49, non-kept users only)
-- -----------------------------------------------------------------------------
WITH full_wipe_tables (step_order, table_name, wipe_mode) AS (
    VALUES
        -- Step 1: Closing locks & snapshots (deleted first to unlock date-lock triggers)
        ( 1, 'public.closing_adjustments',          'ALL ROWS'),
        ( 2, 'public.monthly_closes',               'ALL ROWS'),
        ( 3, 'public.daily_closes',                 'ALL ROWS'),

        -- Step 2: Delivery module
        ( 4, 'public.delivery_order_events',        'ALL ROWS'),
        ( 5, 'public.delivery_orders',              'ALL ROWS'),

        -- Step 3: Online orders, stock movements & storefront rate limits
        ( 6, 'public.online_order_items',           'ALL ROWS'),
        ( 7, 'public.stock_movements',              'ALL ROWS'),
        ( 8, 'public.online_orders',                'ALL ROWS'),
        ( 9, 'store_api.store_order_rate_limits',   'ALL ROWS'),

        -- Step 4: Sales returns, invoice payments, sales invoices & invoice counters
        (10, 'public.sales_return_items',           'ALL ROWS'),
        (11, 'public.sales_returns',                'ALL ROWS'),
        (12, 'public.invoice_payments',             'ALL ROWS'),
        (13, 'public.sales_invoice_items',          'ALL ROWS'),
        (14, 'public.sales_invoices',               'ALL ROWS'),
        (15, 'public.shop_invoice_counters',        'ALL ROWS'),

        -- Step 5: Purchases & supplier ledgers
        (16, 'public.purchase_invoice_items',       'ALL ROWS'),
        (17, 'public.purchase_invoices',            'ALL ROWS'),
        (18, 'public.supplier_payments',            'ALL ROWS'),
        (19, 'public.supplier_transactions',        'ALL ROWS'),

        -- Step 6: Stocktakes, damage, price history, preparations, products & categories
        (20, 'public.physical_inventory_items',     'ALL ROWS'),
        (21, 'public.physical_inventory_counts',    'ALL ROWS'),
        (22, 'public.damaged_items',                'ALL ROWS'),
        (23, 'public.price_history',                'ALL ROWS'),
        (24, 'public.store_product_settings',       'ALL ROWS'),
        (25, 'public.product_preparations',         'ALL ROWS'),
        (26, 'public.preparations',                 'ALL ROWS'),
        (27, 'public.products',                     'ALL ROWS'),
        (28, 'public.categories',                   'ALL ROWS'),

        -- Step 7: Customers & suppliers
        (29, 'public.customer_transactions',        'ALL ROWS'),
        (30, 'public.customers',                    'ALL ROWS'),
        (31, 'public.suppliers',                    'ALL ROWS'),

        -- Step 8: Payroll, employees, expenses, shipping settlements & withdrawals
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

        -- Step 9: Drawer sessions & shop wallets
        (42, 'public.drawer_sessions',              'ALL ROWS'),
        (43, 'public.shop_wallets',                 'ALL ROWS'),

        -- Step 10: Audit logs, invitations & login attempts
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
            WHEN to_regclass(t.table_name) IS NULL THEN 'MISSING (will skip)'
            ELSE 'EXISTS'
        END AS table_status,
        CASE
            WHEN to_regclass(t.table_name) IS NULL THEN NULL::bigint
            ELSE ((xpath(
                '/row/cnt/text()',
                query_to_xml(format('SELECT count(*) AS cnt FROM %s', t.table_name), false, true, '')
            ))[1]::text)::bigint
        END AS rows_to_delete
    FROM full_wipe_tables t
),
partial_wipe_counts AS (
    SELECT
        47 AS step_order,
        'public.user_permission_overrides' AS table_name,
        'NON-KEPT USERS ONLY' AS wipe_mode,
        CASE
            WHEN to_regclass('public.user_permission_overrides') IS NULL THEN 'MISSING (will skip)'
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
        END AS rows_to_delete

    UNION ALL

    SELECT
        48 AS step_order,
        'public.profiles' AS table_name,
        'NON-KEPT USERS ONLY' AS wipe_mode,
        CASE
            WHEN to_regclass('public.profiles') IS NULL THEN 'MISSING (will skip)'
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
        END AS rows_to_delete

    UNION ALL

    SELECT
        49 AS step_order,
        'auth.users' AS table_name,
        'NON-KEPT USERS ONLY' AS wipe_mode,
        CASE
            WHEN to_regclass('auth.users') IS NULL THEN 'MISSING (will skip)'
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
        END AS rows_to_delete
)
SELECT step_order, table_name, wipe_mode, table_status, rows_to_delete
FROM (
    SELECT * FROM full_wipe_counts
    UNION ALL
    SELECT * FROM partial_wipe_counts
) all_counts
ORDER BY step_order;

-- -----------------------------------------------------------------------------
-- RESULT SET 2: Preserved configuration tables (SANITY CHECK — 0 rows deleted)
-- -----------------------------------------------------------------------------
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

-- -----------------------------------------------------------------------------
-- RESULT SET 3: Exact account-by-account plan (KEEP vs DELETE)
--   Selection rule (NO hardcoded emails):
--     - KEEP if is_platform_admin = true
--     - KEEP the single primary owner/admin profile per shop
--       (role = 'owner' before 'admin', active first, oldest created_at)
--     - DELETE every other profile and every other auth.users row
-- -----------------------------------------------------------------------------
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
SELECT
    CASE
        WHEN ku.id IS NOT NULL THEN 'KEEP'
        ELSE 'DELETE'
    END AS action,
    u.email,
    p.full_name,
    p.role,
    COALESCE(p.is_platform_admin, false) AS is_platform_admin,
    p.is_active,
    s.name AS shop_name,
    p.shop_id,
    COALESCE(p.id, u.id) AS user_id,
    CASE
        WHEN ku.id IS NOT NULL AND COALESCE(p.is_platform_admin, false) = true
            THEN 'platform admin'
        WHEN ku.id IS NOT NULL
            THEN 'shop owner/admin account'
        WHEN p.id IS NULL
            THEN 'orphaned auth.users row without profile'
        ELSE 'non-owner role / extra account'
    END AS reason
FROM auth.users u
FULL OUTER JOIN public.profiles p ON p.id = u.id
LEFT JOIN public.shops s ON s.id = p.shop_id
LEFT JOIN kept_users ku ON ku.id = COALESCE(p.id, u.id)
ORDER BY
    CASE WHEN ku.id IS NOT NULL THEN 0 ELSE 1 END,
    s.name NULLS LAST,
    u.email NULLS LAST;

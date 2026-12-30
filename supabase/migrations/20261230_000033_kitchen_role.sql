-- =============================================================================
-- Migration 33: Add 'kitchen' role (delivery.view + delivery.update_status only)
-- File: supabase/migrations/20261230_000033_kitchen_role.sql
-- Idempotent, zero data loss.
-- 1) Widens role CHECK constraints on profiles, roles, role_permissions, and
--    user_invitations to include 'kitchen'.
-- 2) Replaces public.seed_shop_rbac(UUID) so new and re-seeded shops receive
--    the 'kitchen' role with exactly delivery.view and delivery.update_status.
-- 3) Seeds 'kitchen' role and role_permissions rows for every existing shop.
-- Does NOT modify applied/earlier migrations 0006, 0028, 0031, or 0032.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Widen role CHECK constraints
-- -----------------------------------------------------------------------------
ALTER TABLE IF EXISTS public.profiles
    DROP CONSTRAINT IF EXISTS profiles_role_check;
ALTER TABLE IF EXISTS public.profiles
    ADD CONSTRAINT profiles_role_check
    CHECK (role IN ('admin', 'owner', 'cashier', 'accountant', 'kitchen'));

ALTER TABLE IF EXISTS public.roles
    DROP CONSTRAINT IF EXISTS roles_role_key_check;
ALTER TABLE IF EXISTS public.roles
    ADD CONSTRAINT roles_role_key_check
    CHECK (role_key IN ('admin', 'cashier', 'accountant', 'kitchen'));

ALTER TABLE IF EXISTS public.role_permissions
    DROP CONSTRAINT IF EXISTS role_permissions_role_key_check;
ALTER TABLE IF EXISTS public.role_permissions
    ADD CONSTRAINT role_permissions_role_key_check
    CHECK (role_key IN ('admin', 'cashier', 'accountant', 'kitchen'));

ALTER TABLE IF EXISTS public.user_invitations
    DROP CONSTRAINT IF EXISTS user_invitations_role_check;
ALTER TABLE IF EXISTS public.user_invitations
    ADD CONSTRAINT user_invitations_role_check
    CHECK (role IN ('admin', 'cashier', 'accountant', 'kitchen'));

-- -----------------------------------------------------------------------------
-- 2. Replace public.seed_shop_rbac(UUID) with kitchen role & defaults
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.seed_shop_rbac(p_shop_id UUID)
RETURNS VOID AS $$
DECLARE
    all_perms TEXT[] := ARRAY[
        'dashboard.view', 'finance.view_cost_profit', 'export.data',
        'pos.view', 'pos.create', 'pos.apply_discount', 'sales.view', 'sales.view_all', 'sales.process_return', 'sales.cancel', 'sales.edit',
        'products.view', 'products.create', 'products.edit', 'products.delete',
        'categories.view', 'categories.manage', 'preparations.manage',
        'customers.view', 'customers.create', 'customers.edit', 'customers.collect_payment',
        'suppliers.view', 'suppliers.manage',
        'inventory.view', 'inventory.manage',
        'expenses.view', 'expenses.create',
        'drawer.view', 'drawer.open_close', 'drawer.reopen',
        'reports.view', 'withdrawals.view', 'withdrawals.create',
        'import.view', 'import.execute',
        'settings.view', 'settings.manage',
        'users.manage', 'audit.view',
        'online_orders.view', 'online_orders.manage', 'store_settings.manage',
        'delivery.view', 'delivery.update_status',
        'employees.view', 'employees.manage',
        'closing.view', 'closing.manage'
    ];
    cashier_defaults TEXT[] := ARRAY[
        'pos.view', 'pos.create', 'sales.view', 'sales.process_return',
        'customers.view', 'customers.create', 'online_orders.view',
        'delivery.view', 'delivery.update_status'
    ];
    accountant_defaults TEXT[] := ARRAY[
        'expenses.view', 'expenses.create',
        'suppliers.view', 'suppliers.manage',
        'reports.view', 'inventory.view', 'drawer.view',
        'finance.view_cost_profit', 'export.data',
        'online_orders.view', 'employees.view', 'closing.view'
    ];
    kitchen_defaults TEXT[] := ARRAY[
        'delivery.view', 'delivery.update_status'
    ];
    perm TEXT;
BEGIN
    INSERT INTO public.roles (shop_id, role_key, display_name, description) VALUES
        (p_shop_id, 'admin', 'مدير النظام (المالك)', 'صلاحيات كاملة لإدارة المحل والمستخدمين'),
        (p_shop_id, 'cashier', 'كاشير', 'نقطة البيع والفواتير الخاصة والعملاء'),
        (p_shop_id, 'accountant', 'محاسب', 'المصروفات والموردين والتقارير والمخزون وتاريخ الدرج'),
        (p_shop_id, 'kitchen', 'المطبخ', 'متابعة طلبات الدليفري وتجهيزها فقط')
    ON CONFLICT (shop_id, role_key) DO NOTHING;

    FOREACH perm IN ARRAY all_perms LOOP
        INSERT INTO public.role_permissions (shop_id, role_key, permission_key, allowed)
        VALUES (p_shop_id, 'admin', perm, true)
        ON CONFLICT (shop_id, role_key, permission_key) DO NOTHING;

        INSERT INTO public.role_permissions (shop_id, role_key, permission_key, allowed)
        VALUES (p_shop_id, 'cashier', perm, perm = ANY(cashier_defaults))
        ON CONFLICT (shop_id, role_key, permission_key) DO NOTHING;

        INSERT INTO public.role_permissions (shop_id, role_key, permission_key, allowed)
        VALUES (p_shop_id, 'accountant', perm, perm = ANY(accountant_defaults))
        ON CONFLICT (shop_id, role_key, permission_key) DO NOTHING;

        INSERT INTO public.role_permissions (shop_id, role_key, permission_key, allowed)
        VALUES (p_shop_id, 'kitchen', perm, perm = ANY(kitchen_defaults))
        ON CONFLICT (shop_id, role_key, permission_key) DO NOTHING;
    END LOOP;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

GRANT EXECUTE ON FUNCTION public.seed_shop_rbac(UUID) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 3. Seed 'kitchen' role and permissions for every existing shop
-- -----------------------------------------------------------------------------
INSERT INTO public.roles (shop_id, role_key, display_name, description)
SELECT id, 'kitchen', 'المطبخ', 'متابعة طلبات الدليفري وتجهيزها فقط'
FROM public.shops
ON CONFLICT (shop_id, role_key) DO NOTHING;

DO $$
DECLARE
    s RECORD;
BEGIN
    FOR s IN SELECT id FROM public.shops LOOP
        PERFORM public.seed_shop_rbac(s.id);
    END LOOP;
END $$;

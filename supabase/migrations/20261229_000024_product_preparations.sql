-- =============================================================================
-- Migration 24: Product Preparations (مطاعم وأسماك وجزارة)
-- File: supabase/migrations/20261229_000024_product_preparations.sql
-- Idempotent, zero data loss.
-- Creates public.preparations, public.product_preparations, cross-shop integrity
-- trigger, RBAC permission preparations.manage, and RLS policies.
-- Does NOT touch public.products, any sales tables, existing policies, or any
-- applied migration.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- A1. public.preparations
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.preparations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (char_length(btrim(name)) > 0),
    price_delta NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (price_delta >= 0),
    sort_order INTEGER NOT NULL DEFAULT 100,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_preparations_shop_name
    ON public.preparations (shop_id, lower(btrim(name)))
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_preparations_shop_sort
    ON public.preparations (shop_id, sort_order);

-- -----------------------------------------------------------------------------
-- A2. public.product_preparations
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.product_preparations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
    preparation_id UUID NOT NULL REFERENCES public.preparations(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_product_preparations_product_prep
    ON public.product_preparations (product_id, preparation_id);

CREATE INDEX IF NOT EXISTS idx_product_preparations_shop_prep
    ON public.product_preparations (shop_id, preparation_id);

-- -----------------------------------------------------------------------------
-- A3. Trigger: enforce_product_preparation_shop
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_product_preparation_shop()
RETURNS TRIGGER AS $$
DECLARE
    v_product_shop UUID;
    v_prep_shop UUID;
    v_prep_deleted TIMESTAMPTZ;
BEGIN
    SELECT shop_id INTO v_product_shop
    FROM public.products
    WHERE id = NEW.product_id
    LIMIT 1;

    IF NOT FOUND OR v_product_shop <> NEW.shop_id THEN
        RAISE EXCEPTION 'الصنف غير موجود أو ينتمي لمتجر آخر' USING ERRCODE = '23514';
    END IF;

    SELECT shop_id, deleted_at INTO v_prep_shop, v_prep_deleted
    FROM public.preparations
    WHERE id = NEW.preparation_id
    LIMIT 1;

    IF NOT FOUND OR v_prep_deleted IS NOT NULL OR v_prep_shop <> NEW.shop_id THEN
        RAISE EXCEPTION 'التجهيز غير موجود أو محذوف أو ينتمي لمتجر آخر' USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

DROP TRIGGER IF EXISTS enforce_product_preparation_shop ON public.product_preparations;
CREATE TRIGGER enforce_product_preparation_shop
    BEFORE INSERT OR UPDATE ON public.product_preparations
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_product_preparation_shop();

-- -----------------------------------------------------------------------------
-- A4. RBAC: add preparations.manage to seed_shop_rbac & seed existing shops
-- Cashier and accountant defaults remain unchanged.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.seed_shop_rbac(p_shop_id UUID)
RETURNS VOID AS $$
DECLARE
    all_perms TEXT[] := ARRAY[
        'dashboard.view', 'finance.view_cost_profit', 'export.data',
        'pos.view', 'pos.create', 'pos.apply_discount', 'sales.view', 'sales.view_all', 'sales.process_return',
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
        'employees.view', 'employees.manage',
        'closing.view', 'closing.manage'
    ];
    cashier_defaults TEXT[] := ARRAY[
        'pos.view', 'pos.create', 'sales.view', 'sales.process_return',
        'customers.view', 'customers.create', 'online_orders.view'
    ];
    accountant_defaults TEXT[] := ARRAY[
        'expenses.view', 'expenses.create',
        'suppliers.view', 'suppliers.manage',
        'reports.view', 'inventory.view', 'drawer.view',
        'finance.view_cost_profit', 'export.data',
        'online_orders.view', 'employees.view', 'closing.view'
    ];
    perm TEXT;
BEGIN
    INSERT INTO public.roles (shop_id, role_key, display_name, description) VALUES
        (p_shop_id, 'admin', 'مدير النظام (المالك)', 'صلاحيات كاملة لإدارة المحل والمستخدمين'),
        (p_shop_id, 'cashier', 'كاشير', 'نقطة البيع والفواتير الخاصة والعملاء'),
        (p_shop_id, 'accountant', 'محاسب', 'المصروفات والموردين والتقارير والمخزون وتاريخ الدرج')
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
    END LOOP;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

GRANT EXECUTE ON FUNCTION public.seed_shop_rbac(UUID) TO authenticated, service_role;

DO $$
DECLARE
    s RECORD;
BEGIN
    FOR s IN SELECT id FROM public.shops LOOP
        PERFORM public.seed_shop_rbac(s.id);
    END LOOP;
END $$;

INSERT INTO public.role_permissions (shop_id, role_key, permission_key, allowed)
SELECT s.id, r.role_key, 'preparations.manage', (r.role_key = 'admin')
FROM public.shops s
CROSS JOIN (VALUES ('admin'), ('cashier'), ('accountant')) AS r(role_key)
ON CONFLICT (shop_id, role_key, permission_key) DO NOTHING;

-- -----------------------------------------------------------------------------
-- A5. RLS & Grants on public.preparations and public.product_preparations
-- -----------------------------------------------------------------------------
ALTER TABLE public.preparations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_preparations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "preparations_select_policy" ON public.preparations;
CREATE POLICY "preparations_select_policy"
    ON public.preparations FOR SELECT TO authenticated
    USING (
        shop_id = public.get_current_user_shop_id()
        AND (
            public.has_permission('preparations.manage')
            OR public.has_permission('products.view')
            OR public.has_permission('pos.view')
        )
    );

DROP POLICY IF EXISTS "preparations_manage_policy" ON public.preparations;
CREATE POLICY "preparations_manage_policy"
    ON public.preparations FOR ALL TO authenticated
    USING (
        shop_id = public.get_current_user_shop_id()
        AND public.has_permission('preparations.manage')
    )
    WITH CHECK (
        shop_id = public.get_current_user_shop_id()
        AND public.has_permission('preparations.manage')
    );

DROP POLICY IF EXISTS "product_preparations_select_policy" ON public.product_preparations;
CREATE POLICY "product_preparations_select_policy"
    ON public.product_preparations FOR SELECT TO authenticated
    USING (
        shop_id = public.get_current_user_shop_id()
        AND (
            public.has_permission('preparations.manage')
            OR public.has_permission('products.view')
            OR public.has_permission('pos.view')
        )
    );

DROP POLICY IF EXISTS "product_preparations_manage_policy" ON public.product_preparations;
CREATE POLICY "product_preparations_manage_policy"
    ON public.product_preparations FOR ALL TO authenticated
    USING (
        shop_id = public.get_current_user_shop_id()
        AND public.has_permission('preparations.manage')
    )
    WITH CHECK (
        shop_id = public.get_current_user_shop_id()
        AND public.has_permission('preparations.manage')
    );

REVOKE ALL ON TABLE public.preparations FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.product_preparations FROM PUBLIC, anon;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.preparations TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.product_preparations TO authenticated;
GRANT ALL ON TABLE public.preparations TO service_role;
GRANT ALL ON TABLE public.product_preparations TO service_role;

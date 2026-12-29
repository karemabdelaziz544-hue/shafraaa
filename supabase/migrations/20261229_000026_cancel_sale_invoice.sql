-- =============================================================================
-- Migration 26: Cancel Sale Invoice RPC & sales.cancel permission
-- File: supabase/migrations/20261229_000026_cancel_sale_invoice.sql
-- Idempotent, zero table changes, zero data loss.
-- Adds RBAC permission sales.cancel (admin default only) and RPC
-- public.cancel_sale_invoice(p_invoice_id UUID, p_reason TEXT).
-- Does NOT modify any table, RLS policy, existing RPC, or applied migration.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. RBAC: add sales.cancel to seed_shop_rbac & seed existing shops
-- Cashier and accountant defaults remain unchanged.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.seed_shop_rbac(p_shop_id UUID)
RETURNS VOID AS $$
DECLARE
    all_perms TEXT[] := ARRAY[
        'dashboard.view', 'finance.view_cost_profit', 'export.data',
        'pos.view', 'pos.create', 'pos.apply_discount', 'sales.view', 'sales.view_all', 'sales.process_return', 'sales.cancel',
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
SELECT s.id, r.role_key, 'sales.cancel', (r.role_key = 'admin')
FROM public.shops s
CROSS JOIN (VALUES ('admin'), ('cashier'), ('accountant')) AS r(role_key)
ON CONFLICT (shop_id, role_key, permission_key) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 2. RPC: public.cancel_sale_invoice(p_invoice_id UUID, p_reason TEXT)
-- Mirrors public.process_sale_return structure: restores stock via
-- public.record_stock_movement, clamps customer balance reduction at 0,
-- marks status = 'cancelled', recomputes drawer totals, writes audit log.
-- Refuses invoices that already have any return.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cancel_sale_invoice(
    p_invoice_id UUID,
    p_reason TEXT
)
RETURNS JSONB AS $$
DECLARE
    v_shop_id UUID;
    v_user_id UUID;
    v_user_name TEXT;
    v_user_role TEXT;
    v_reason TEXT;
    v_invoice RECORD;
    v_item RECORD;
    v_prod RECORD;
    v_customer RECORD;
    v_next_stock NUMERIC(12,2);
    v_items_restored INTEGER := 0;
    v_customer_reduction NUMERIC(12,2) := 0.00;
    v_drawer_recomputed BOOLEAN := false;
BEGIN
    v_user_id := auth.uid();
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'يجب تسجيل الدخول لإلغاء الفاتورة';
    END IF;

    SELECT shop_id, full_name, CASE WHEN role = 'owner' THEN 'admin' ELSE role END
    INTO v_shop_id, v_user_name, v_user_role
    FROM public.profiles
    WHERE id = v_user_id AND is_active = true
    LIMIT 1;

    IF v_shop_id IS NULL THEN
        RAISE EXCEPTION 'الحساب موقوف أو غير مرتبط بمتجر';
    END IF;

    IF v_user_role <> 'admin' AND NOT public.has_permission('sales.cancel') THEN
        RAISE EXCEPTION 'ليس لديك صلاحية إلغاء فواتير المبيعات' USING ERRCODE = '42501';
    END IF;

    v_reason := btrim(COALESCE(p_reason, ''));
    IF char_length(v_reason) < 10 THEN
        RAISE EXCEPTION 'يرجى كتابة سبب واضح لإلغاء الفاتورة (10 أحرف على الأقل).' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_invoice
    FROM public.sales_invoices
    WHERE id = p_invoice_id AND shop_id = v_shop_id AND deleted_at IS NULL
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'الفاتورة غير موجودة';
    END IF;

    IF v_invoice.status = 'cancelled' THEN
        RAISE EXCEPTION 'هذه الفاتورة ملغاة بالفعل.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.sales_returns
        WHERE invoice_id = p_invoice_id AND shop_id = v_shop_id
    ) OR EXISTS (
        SELECT 1
        FROM public.sales_invoice_items
        WHERE invoice_id = p_invoice_id AND shop_id = v_shop_id
          AND COALESCE(returned_quantity, 0) > 0
    ) THEN
        RAISE EXCEPTION 'لا يمكن إلغاء فاتورة عليها مرتجع. لا توجد طريقة لعكس المرتجع في النظام، فصحّحها من سجل المرتجعات أو راجع الإدارة.';
    END IF;

    FOR v_item IN
        SELECT *
        FROM public.sales_invoice_items
        WHERE invoice_id = p_invoice_id AND shop_id = v_shop_id
        ORDER BY id
    LOOP
        IF v_item.product_id IS NOT NULL AND COALESCE(v_item.quantity, 0) > 0 THEN
            SELECT id, current_stock INTO v_prod
            FROM public.products
            WHERE id = v_item.product_id AND shop_id = v_shop_id
            FOR UPDATE;

            IF FOUND THEN
                v_next_stock := ROUND((v_prod.current_stock + v_item.quantity)::numeric, 2);
                UPDATE public.products
                SET current_stock = v_next_stock,
                    updated_at = now()
                WHERE id = v_prod.id AND shop_id = v_shop_id;

                PERFORM public.record_stock_movement(
                    v_shop_id,
                    v_prod.id,
                    'return_in',
                    ROUND(v_item.quantity::numeric, 2),
                    v_item.unit_cost,
                    'sales_invoice',
                    p_invoice_id,
                    v_prod.current_stock,
                    v_next_stock,
                    format('إلغاء فاتورة #%s: %s', v_invoice.invoice_number, v_reason),
                    v_user_id,
                    NULL
                );
                v_items_restored := v_items_restored + 1;
            END IF;
        END IF;
    END LOOP;

    IF v_invoice.customer_id IS NOT NULL AND COALESCE(v_invoice.remaining_amount, 0) > 0 THEN
        SELECT id, current_balance INTO v_customer
        FROM public.customers
        WHERE id = v_invoice.customer_id AND shop_id = v_shop_id
        FOR UPDATE;

        IF FOUND THEN
            v_customer_reduction := ROUND(
                LEAST(
                    GREATEST(COALESCE(v_customer.current_balance, 0), 0),
                    COALESCE(v_invoice.remaining_amount, 0)
                )::numeric,
                2
            );
            UPDATE public.customers
            SET current_balance = GREATEST(
                    0,
                    ROUND((COALESCE(v_customer.current_balance, 0) - v_customer_reduction)::numeric, 2)
                ),
                updated_at = now()
            WHERE id = v_customer.id AND shop_id = v_shop_id;
        END IF;
    END IF;

    UPDATE public.sales_invoices
    SET status = 'cancelled',
        updated_at = now()
    WHERE id = p_invoice_id AND shop_id = v_shop_id;

    IF v_invoice.drawer_session_id IS NOT NULL THEN
        PERFORM public.recompute_drawer_session_totals(v_invoice.drawer_session_id);
        v_drawer_recomputed := true;
    END IF;

    INSERT INTO public.audit_logs (
        shop_id, table_name, record_id, action, new_data, changed_by, actor_name, actor_role
    ) VALUES (
        v_shop_id, 'sales_invoices', p_invoice_id, 'CANCEL',
        jsonb_build_object(
            'invoice_number', v_invoice.invoice_number,
            'total_amount', v_invoice.total_amount,
            'reason', v_reason,
            'customer_reduction', v_customer_reduction,
            'details', format(
                'إلغاء فاتورة بيع #%s بقيمة %s ج.م — السبب: %s',
                v_invoice.invoice_number,
                v_invoice.total_amount,
                v_reason
            )
        ),
        v_user_id, COALESCE(v_user_name, 'المستخدم'), v_user_role
    );

    RETURN jsonb_build_object(
        'ok', true,
        'invoice_number', v_invoice.invoice_number,
        'items_restored', v_items_restored,
        'customer_reduction', v_customer_reduction,
        'drawer_recomputed', v_drawer_recomputed
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION public.cancel_sale_invoice(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_sale_invoice(UUID, TEXT) TO authenticated, service_role;

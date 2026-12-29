-- =============================================================================
-- Migration 28: Restaurant Delivery Module (tables, RBAC, RPCs, RLS)
-- File: supabase/migrations/20261229_000028_delivery_module.sql
-- Idempotent, zero data loss.
-- Creates public.delivery_orders and public.delivery_order_events, seeds
-- delivery.view and delivery.update_status, adds create_delivery_order,
-- update_delivery_status, and collect_invoice_payment RPCs, and sets RLS.
-- Does NOT modify online_orders, sales_invoices.paid_amount,
-- recompute_drawer_session_totals, or any applied migration (0026/0027).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. public.delivery_orders
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.delivery_orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    invoice_id UUID NOT NULL UNIQUE REFERENCES public.sales_invoices(id) ON DELETE CASCADE,
    customer_id UUID NOT NULL REFERENCES public.customers(id),
    customer_name TEXT NOT NULL CHECK (char_length(btrim(customer_name)) >= 2),
    customer_phone TEXT NOT NULL CHECK (customer_phone ~ '^01[0125][0-9]{8}$'),
    customer_address TEXT NOT NULL CHECK (char_length(btrim(customer_address)) BETWEEN 5 AND 500),
    notes TEXT,
    driver_name TEXT,
    payment_mode TEXT NOT NULL CHECK (payment_mode IN ('now', 'on_delivery')),
    status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'ready', 'dispatched', 'delivered', 'cancelled')),
    received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    ready_at TIMESTAMPTZ,
    dispatched_at TIMESTAMPTZ,
    delivered_at TIMESTAMPTZ,
    cancelled_at TIMESTAMPTZ,
    cancelled_reason TEXT,
    created_by UUID REFERENCES auth.users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_delivery_orders_shop_status_created
    ON public.delivery_orders (shop_id, status, created_at DESC);

-- -----------------------------------------------------------------------------
-- 2. public.delivery_order_events
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.delivery_order_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    delivery_id UUID NOT NULL REFERENCES public.delivery_orders(id) ON DELETE CASCADE,
    from_status TEXT,
    to_status TEXT NOT NULL,
    note TEXT,
    changed_by UUID REFERENCES auth.users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_delivery_order_events_delivery_created
    ON public.delivery_order_events (delivery_id, created_at);

-- -----------------------------------------------------------------------------
-- 3. RBAC: add delivery.view & delivery.update_status
-- Admin and cashier defaults receive both; accountant defaults unchanged.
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
SELECT s.id, r.role_key, p.perm_key, (r.role_key IN ('admin', 'cashier'))
FROM public.shops s
CROSS JOIN (VALUES ('admin'), ('cashier'), ('accountant')) AS r(role_key)
CROSS JOIN (VALUES ('delivery.view'), ('delivery.update_status')) AS p(perm_key)
ON CONFLICT (shop_id, role_key, permission_key) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 4. RPC: public.create_delivery_order(...)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_delivery_order(
    p_invoice_id UUID,
    p_customer_id UUID,
    p_name TEXT,
    p_phone TEXT,
    p_address TEXT,
    p_notes TEXT,
    p_payment_mode TEXT,
    p_driver_name TEXT
)
RETURNS JSONB AS $$
DECLARE
    v_user_id UUID;
    v_shop_id UUID;
    v_user_name TEXT;
    v_user_role TEXT;
    v_invoice RECORD;
    v_name TEXT;
    v_phone TEXT;
    v_address TEXT;
    v_notes TEXT;
    v_driver TEXT;
    v_delivery_id UUID;
BEGIN
    v_user_id := auth.uid();
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'يجب تسجيل الدخول لإنشاء طلب دليفري';
    END IF;

    SELECT shop_id, full_name, CASE WHEN role = 'owner' THEN 'admin' ELSE role END
    INTO v_shop_id, v_user_name, v_user_role
    FROM public.profiles
    WHERE id = v_user_id AND is_active = true
    LIMIT 1;

    IF v_shop_id IS NULL THEN
        RAISE EXCEPTION 'الحساب موقوف أو غير مرتبط بمتجر';
    END IF;

    IF v_user_role <> 'admin' AND NOT public.has_permission('pos.create') THEN
        RAISE EXCEPTION 'ليس لديك صلاحية إنشاء طلب دليفري' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_invoice
    FROM public.sales_invoices
    WHERE id = p_invoice_id AND shop_id = v_shop_id AND deleted_at IS NULL
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'الفاتورة غير موجودة';
    END IF;

    IF v_invoice.status = 'cancelled' THEN
        RAISE EXCEPTION 'لا يمكن إنشاء طلب دليفري لفاتورة ملغاة.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.delivery_orders
        WHERE invoice_id = p_invoice_id
    ) THEN
        RAISE EXCEPTION 'هذه الفاتورة لها طلب دليفري بالفعل.' USING ERRCODE = '23505';
    END IF;

    IF p_customer_id IS NULL OR NOT EXISTS (
        SELECT 1
        FROM public.customers
        WHERE id = p_customer_id AND shop_id = v_shop_id AND deleted_at IS NULL
    ) THEN
        RAISE EXCEPTION 'يجب ربط طلب الدليفري بعميل مسجل في هذا المتجر.' USING ERRCODE = '22023';
    END IF;

    v_name := btrim(COALESCE(p_name, ''));
    IF char_length(v_name) < 2 THEN
        RAISE EXCEPTION 'يرجى إدخال اسم العميل (حرفين على الأقل).' USING ERRCODE = '22023';
    END IF;

    v_phone := btrim(COALESCE(p_phone, ''));
    IF v_phone !~ '^01[0125][0-9]{8}$' THEN
        RAISE EXCEPTION 'رقم الهاتف غير صحيح: أدخل رقم موبايل مصري من 11 رقماً يبدأ بـ 010 أو 011 أو 012 أو 015.' USING ERRCODE = '22023';
    END IF;

    v_address := btrim(COALESCE(p_address, ''));
    IF char_length(v_address) < 5 OR char_length(v_address) > 500 THEN
        RAISE EXCEPTION 'يرجى إدخال عنوان التوصيل بالتفصيل (من 5 إلى 500 حرف).' USING ERRCODE = '22023';
    END IF;

    IF p_payment_mode NOT IN ('now', 'on_delivery') THEN
        RAISE EXCEPTION 'طريقة دفع الدليفري غير صالحة.' USING ERRCODE = '22023';
    END IF;

    v_notes := NULLIF(btrim(COALESCE(p_notes, '')), '');
    v_driver := NULLIF(btrim(COALESCE(p_driver_name, '')), '');
    v_delivery_id := gen_random_uuid();

    BEGIN
        INSERT INTO public.delivery_orders (
            id, shop_id, invoice_id, customer_id,
            customer_name, customer_phone, customer_address,
            notes, driver_name, payment_mode,
            status, received_at, created_by
        ) VALUES (
            v_delivery_id, v_shop_id, p_invoice_id, p_customer_id,
            v_name, v_phone, v_address,
            v_notes, v_driver, p_payment_mode,
            'received', now(), v_user_id
        );
    EXCEPTION
        WHEN unique_violation THEN
            RAISE EXCEPTION 'هذه الفاتورة لها طلب دليفري بالفعل.' USING ERRCODE = '23505';
    END;

    INSERT INTO public.delivery_order_events (
        shop_id, delivery_id, from_status, to_status, note, changed_by
    ) VALUES (
        v_shop_id, v_delivery_id, NULL, 'received', v_notes, v_user_id
    );

    INSERT INTO public.audit_logs (
        shop_id, table_name, record_id, action, new_data, changed_by, actor_name, actor_role
    ) VALUES (
        v_shop_id, 'delivery_orders', v_delivery_id, 'CREATE',
        jsonb_build_object(
            'invoice_id', p_invoice_id,
            'invoice_number', v_invoice.invoice_number,
            'customer_name', v_name,
            'payment_mode', p_payment_mode,
            'details', format('إنشاء طلب دليفري للفاتورة #%s — العميل: %s', v_invoice.invoice_number, v_name)
        ),
        v_user_id, COALESCE(v_user_name, 'المستخدم'), v_user_role
    );

    RETURN jsonb_build_object(
        'ok', true,
        'delivery_id', v_delivery_id,
        'invoice_number', v_invoice.invoice_number
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION public.create_delivery_order(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_delivery_order(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 5. RPC: public.update_delivery_status(p_delivery_id, p_status, p_note)
-- Allowed transitions only:
--   received   -> ready | cancelled (note >= 5 chars)
--   ready      -> dispatched | cancelled (note >= 5 chars)
--   dispatched -> delivered
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_delivery_status(
    p_delivery_id UUID,
    p_status TEXT,
    p_note TEXT DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    v_user_id UUID;
    v_shop_id UUID;
    v_user_name TEXT;
    v_user_role TEXT;
    v_order RECORD;
    v_note TEXT;
    v_from_label TEXT;
    v_allowed BOOLEAN := false;
BEGIN
    v_user_id := auth.uid();
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'يجب تسجيل الدخول لتحديث حالة طلب الدليفري';
    END IF;

    SELECT shop_id, full_name, CASE WHEN role = 'owner' THEN 'admin' ELSE role END
    INTO v_shop_id, v_user_name, v_user_role
    FROM public.profiles
    WHERE id = v_user_id AND is_active = true
    LIMIT 1;

    IF v_shop_id IS NULL THEN
        RAISE EXCEPTION 'الحساب موقوف أو غير مرتبط بمتجر';
    END IF;

    IF v_user_role <> 'admin' AND NOT public.has_permission('delivery.update_status') THEN
        RAISE EXCEPTION 'ليس لديك صلاحية تحديث حالة طلبات الدليفري' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_order
    FROM public.delivery_orders
    WHERE id = p_delivery_id AND shop_id = v_shop_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'طلب الدليفري غير موجود';
    END IF;

    v_from_label := CASE v_order.status
        WHEN 'received' THEN 'تم الاستلام'
        WHEN 'ready' THEN 'تم التجهيز'
        WHEN 'dispatched' THEN 'في الطريق'
        WHEN 'delivered' THEN 'تم التسليم'
        WHEN 'cancelled' THEN 'ملغي'
        ELSE v_order.status
    END;

    IF v_order.status IN ('delivered', 'cancelled') THEN
        RAISE EXCEPTION 'لا يمكن تعديل حالة الطلب لأنه حالياً «%».', v_from_label USING ERRCODE = '23514';
    END IF;

    v_note := NULLIF(btrim(COALESCE(p_note, '')), '');

    IF v_order.status = 'received' AND p_status IN ('ready', 'cancelled') THEN
        v_allowed := true;
    ELSIF v_order.status = 'ready' AND p_status IN ('dispatched', 'cancelled') THEN
        v_allowed := true;
    ELSIF v_order.status = 'dispatched' AND p_status = 'delivered' THEN
        v_allowed := true;
    END IF;

    IF NOT v_allowed THEN
        RAISE EXCEPTION 'انتقال الحالة غير مسموح من الحالة الحالية «%».', v_from_label USING ERRCODE = '23514';
    END IF;

    IF p_status = 'cancelled' AND char_length(COALESCE(v_note, '')) < 5 THEN
        RAISE EXCEPTION 'يرجى كتابة سبب إلغاء واضح (5 أحرف على الأقل).' USING ERRCODE = '22023';
    END IF;

    UPDATE public.delivery_orders
    SET status = p_status,
        ready_at = CASE WHEN p_status = 'ready' THEN now() ELSE ready_at END,
        dispatched_at = CASE WHEN p_status = 'dispatched' THEN now() ELSE dispatched_at END,
        delivered_at = CASE WHEN p_status = 'delivered' THEN now() ELSE delivered_at END,
        cancelled_at = CASE WHEN p_status = 'cancelled' THEN now() ELSE cancelled_at END,
        cancelled_reason = CASE WHEN p_status = 'cancelled' THEN v_note ELSE cancelled_reason END,
        updated_at = now()
    WHERE id = p_delivery_id AND shop_id = v_shop_id;

    INSERT INTO public.delivery_order_events (
        shop_id, delivery_id, from_status, to_status, note, changed_by
    ) VALUES (
        v_shop_id, p_delivery_id, v_order.status, p_status, v_note, v_user_id
    );

    INSERT INTO public.audit_logs (
        shop_id, table_name, record_id, action, new_data, changed_by, actor_name, actor_role
    ) VALUES (
        v_shop_id, 'delivery_orders', p_delivery_id, 'UPDATE_STATUS',
        jsonb_build_object(
            'from_status', v_order.status,
            'to_status', p_status,
            'note', v_note,
            'details', format('تغيير حالة طلب الدليفري من «%s» إلى «%s»', v_from_label, p_status)
        ),
        v_user_id, COALESCE(v_user_name, 'المستخدم'), v_user_role
    );

    RETURN jsonb_build_object(
        'ok', true,
        'status', p_status,
        'delivery_id', p_delivery_id
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION public.update_delivery_status(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_delivery_status(UUID, TEXT, TEXT) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 6. RPC: public.collect_invoice_payment(...)
-- Records payment as customer_transactions with reference_id = p_invoice_id.
-- NEVER modifies sales_invoices.paid_amount.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.collect_invoice_payment(
    p_invoice_id UUID,
    p_amount NUMERIC,
    p_method TEXT,
    p_notes TEXT DEFAULT NULL,
    p_drawer_session_id UUID DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    v_user_id UUID;
    v_shop_id UUID;
    v_user_name TEXT;
    v_user_role TEXT;
    v_invoice RECORD;
    v_amount NUMERIC(12,2);
    v_outstanding NUMERIC(12,2);
    v_remaining_after NUMERIC(12,2);
    v_notes TEXT;
BEGIN
    v_user_id := auth.uid();
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'يجب تسجيل الدخول لتسجيل التحصيل';
    END IF;

    SELECT shop_id, full_name, CASE WHEN role = 'owner' THEN 'admin' ELSE role END
    INTO v_shop_id, v_user_name, v_user_role
    FROM public.profiles
    WHERE id = v_user_id AND is_active = true
    LIMIT 1;

    IF v_shop_id IS NULL THEN
        RAISE EXCEPTION 'الحساب موقوف أو غير مرتبط بمتجر';
    END IF;

    IF v_user_role <> 'admin' AND NOT public.has_permission('customers.collect_payment') THEN
        RAISE EXCEPTION 'ليس لديك صلاحية تحصيل مدفوعات العملاء' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_invoice
    FROM public.sales_invoices
    WHERE id = p_invoice_id AND shop_id = v_shop_id AND deleted_at IS NULL
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'الفاتورة غير موجودة';
    END IF;

    IF v_invoice.status = 'cancelled' THEN
        RAISE EXCEPTION 'لا يمكن تسجيل تحصيل على فاتورة ملغاة.';
    END IF;

    IF v_invoice.customer_id IS NULL THEN
        RAISE EXCEPTION 'الفاتورة غير مرتبطة بعميل، فمش ممكن تسجيل تحصيل عليها.' USING ERRCODE = '22023';
    END IF;

    v_outstanding := ROUND(COALESCE(v_invoice.remaining_amount, 0)::numeric, 2);
    v_amount := ROUND(COALESCE(p_amount, 0)::numeric, 2);

    IF v_amount <= 0 OR v_amount > v_outstanding THEN
        RAISE EXCEPTION 'مبلغ التحصيل يجب أن يكون أكبر من صفر وألا يتجاوز المتبقي على الفاتورة (% ج.م).', v_outstanding USING ERRCODE = '22023';
    END IF;

    IF p_method NOT IN ('cash', 'instapay', 'wallet') THEN
        RAISE EXCEPTION 'طريقة الدفع غير مدعومة. المسموح: كاش، إنستاباي، محفظة فقط.' USING ERRCODE = '22023';
    END IF;

    v_notes := NULLIF(btrim(COALESCE(p_notes, '')), '');

    INSERT INTO public.customer_transactions (
        shop_id, customer_id, transaction_type, amount, payment_method, reference_id, notes, created_by
    ) VALUES (
        v_shop_id,
        v_invoice.customer_id,
        'payment',
        -ABS(v_amount),
        p_method,
        p_invoice_id,
        COALESCE(v_notes, format('تحصيل فاتورة #%s', v_invoice.invoice_number)),
        v_user_id
    );

    v_remaining_after := GREATEST(0, ROUND((v_outstanding - v_amount)::numeric, 2));

    UPDATE public.sales_invoices
    SET remaining_amount = v_remaining_after,
        updated_at = now()
    WHERE id = p_invoice_id AND shop_id = v_shop_id;

    UPDATE public.customers
    SET current_balance = GREATEST(0, ROUND((COALESCE(current_balance, 0) - v_amount)::numeric, 2)),
        updated_at = now()
    WHERE id = v_invoice.customer_id AND shop_id = v_shop_id;

    IF p_drawer_session_id IS NOT NULL THEN
        PERFORM public.recompute_drawer_session_totals(p_drawer_session_id);
    END IF;

    INSERT INTO public.audit_logs (
        shop_id, table_name, record_id, action, new_data, changed_by, actor_name, actor_role
    ) VALUES (
        v_shop_id, 'sales_invoices', p_invoice_id, 'COLLECT',
        jsonb_build_object(
            'invoice_number', v_invoice.invoice_number,
            'amount', v_amount,
            'method', p_method,
            'remaining_after', v_remaining_after,
            'details', format(
                'تحصيل %s ج.م (%s) على فاتورة #%s — المتبقي: %s ج.م',
                v_amount, p_method, v_invoice.invoice_number, v_remaining_after
            )
        ),
        v_user_id, COALESCE(v_user_name, 'المستخدم'), v_user_role
    );

    RETURN jsonb_build_object(
        'ok', true,
        'invoice_number', v_invoice.invoice_number,
        'collected', v_amount,
        'remaining_after', v_remaining_after
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION public.collect_invoice_payment(UUID, NUMERIC, TEXT, TEXT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.collect_invoice_payment(UUID, NUMERIC, TEXT, TEXT, UUID) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 7. RLS & Grants (SELECT only; all writes go through SECURITY DEFINER RPCs)
-- -----------------------------------------------------------------------------
ALTER TABLE public.delivery_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_order_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "delivery_orders_select_policy" ON public.delivery_orders;
CREATE POLICY "delivery_orders_select_policy"
    ON public.delivery_orders FOR SELECT TO authenticated
    USING (
        shop_id = public.get_current_user_shop_id()
        AND (
            public.has_permission('delivery.view')
            OR public.has_permission('pos.view')
            OR public.has_permission('dashboard.view')
        )
    );

DROP POLICY IF EXISTS "delivery_order_events_select_policy" ON public.delivery_order_events;
CREATE POLICY "delivery_order_events_select_policy"
    ON public.delivery_order_events FOR SELECT TO authenticated
    USING (
        shop_id = public.get_current_user_shop_id()
        AND (
            public.has_permission('delivery.view')
            OR public.has_permission('pos.view')
            OR public.has_permission('dashboard.view')
        )
    );

-- Drop broad SELECT policies on sales_invoices / sales_invoice_items;
-- delivery-only users read exclusively through public.delivery_invoice_view.
DROP POLICY IF EXISTS "delivery_view_select_sales_invoices" ON public.sales_invoices;
DROP POLICY IF EXISTS "delivery_view_select_sales_invoice_items" ON public.sales_invoice_items;

-- -----------------------------------------------------------------------------
-- 8. Safe read-only view for delivery-only users (no cost, no profit, no notes)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.delivery_invoice_view
WITH (security_invoker = false) AS
SELECT
    i.id,
    i.shop_id,
    i.invoice_number,
    i.customer_name,
    i.subtotal,
    i.discount,
    i.total_amount,
    i.paid_amount,
    i.remaining_amount,
    i.payment_method,
    i.status,
    i.created_at,
    COALESCE(
        (
            SELECT jsonb_agg(
                jsonb_build_object(
                    'id', it.id,
                    'product_name', it.product_name,
                    'quantity', it.quantity,
                    'unit_price', it.unit_price,
                    'preparation_name', it.preparation_name
                )
                ORDER BY it.id
            )
            FROM public.sales_invoice_items it
            WHERE it.invoice_id = i.id
              AND it.shop_id = i.shop_id
        ),
        '[]'::jsonb
    ) AS items
FROM public.sales_invoices i
INNER JOIN public.delivery_orders d
    ON d.invoice_id = i.id
   AND d.shop_id = i.shop_id
WHERE i.deleted_at IS NULL
  AND i.shop_id = public.get_current_user_shop_id()
  AND public.has_permission('delivery.view');

REVOKE ALL ON public.delivery_invoice_view FROM PUBLIC, anon;
GRANT SELECT ON public.delivery_invoice_view TO authenticated;
GRANT SELECT ON public.delivery_invoice_view TO service_role;

REVOKE ALL ON TABLE public.delivery_orders FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.delivery_order_events FROM PUBLIC, anon;

GRANT SELECT ON TABLE public.delivery_orders TO authenticated;
GRANT SELECT ON TABLE public.delivery_order_events TO authenticated;
GRANT ALL ON TABLE public.delivery_orders TO service_role;
GRANT ALL ON TABLE public.delivery_order_events TO service_role;

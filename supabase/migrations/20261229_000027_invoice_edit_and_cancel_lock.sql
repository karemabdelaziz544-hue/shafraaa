-- =============================================================================
-- Migration 27: Invoice Edit RPC (atomic) & Closed-Day / Linked-Order Locks
-- File: supabase/migrations/20261229_000027_invoice_edit_and_cancel_lock.sql
-- Idempotent, zero table schema changes, zero data loss.
-- 1. Replaces public.cancel_sale_invoice adding closed-day/month and linked
--    online-order guards (without touching Migration 26).
-- 2. Adds RBAC permission sales.edit (admin default only).
-- 3. Adds atomic RPC public.edit_sale_invoice(p_invoice_id, p_reason, p_lines).
-- Does NOT modify any table, RLS policy, or applied migration.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. RBAC: add sales.edit to seed_shop_rbac & seed existing shops
-- Cashier and accountant defaults remain unchanged.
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
SELECT s.id, r.role_key, 'sales.edit', (r.role_key = 'admin')
FROM public.shops s
CROSS JOIN (VALUES ('admin'), ('cashier'), ('accountant')) AS r(role_key)
ON CONFLICT (shop_id, role_key, permission_key) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 2. Replace public.cancel_sale_invoice with closed-day & linked-order guards
-- Preserves every other line from Migration 26.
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
    v_tz TEXT;
    v_invoice_date DATE;
    v_invoice_month TEXT;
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

    -- Closed-day / closed-month guard (shop timezone, default Africa/Cairo)
    SELECT COALESCE(NULLIF(btrim(timezone), ''), 'Africa/Cairo')
    INTO v_tz
    FROM public.shops
    WHERE id = v_shop_id
    LIMIT 1;
    v_tz := COALESCE(v_tz, 'Africa/Cairo');
    v_invoice_date := (v_invoice.created_at AT TIME ZONE v_tz)::date;
    v_invoice_month := to_char(v_invoice_date, 'YYYY-MM');

    IF EXISTS (
        SELECT 1
        FROM public.daily_closes
        WHERE shop_id = v_shop_id
          AND close_date = v_invoice_date
          AND status = 'closed'
    ) OR EXISTS (
        SELECT 1
        FROM public.monthly_closes
        WHERE shop_id = v_shop_id
          AND month_key = v_invoice_month
          AND status = 'closed'
    ) THEN
        RAISE EXCEPTION 'لا يمكن إلغاء فاتورة من يوم مقفول. أعد فتح اليوم أو الشهر من شاشة الإقفال أولاً.' USING ERRCODE = '23514';
    END IF;

    -- Linked online order guard (any status)
    IF EXISTS (
        SELECT 1
        FROM public.online_orders
        WHERE shop_id = v_shop_id
          AND linked_invoice_id = p_invoice_id
    ) THEN
        RAISE EXCEPTION 'لا يمكن إلغاء فاتورة مرتبطة بطلب أونلاين. عدّل الطلب أولاً.' USING ERRCODE = '23514';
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

-- -----------------------------------------------------------------------------
-- 3. Atomic RPC: public.edit_sale_invoice(p_invoice_id, p_reason, p_lines)
-- Locks invoice, existing items and affected products; validates EVERYTHING
-- before applying any write; records stock deltas via record_stock_movement;
-- keeps paid_amount, payment_method, invoice_number, discount & customer_id;
-- recomputes totals matching calculateInvoiceTotals; adjusts customer debt;
-- recomputes drawer session totals; writes one EDIT audit_logs row.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.edit_sale_invoice(
    p_invoice_id UUID,
    p_reason TEXT,
    p_lines JSONB
)
RETURNS JSONB AS $$
DECLARE
    v_shop_id UUID;
    v_user_id UUID;
    v_user_name TEXT;
    v_user_role TEXT;
    v_reason TEXT;
    v_invoice RECORD;
    v_tz TEXT;
    v_invoice_date DATE;
    v_invoice_month TEXT;
    v_line RECORD;
    v_existing RECORD;
    v_prod RECORD;
    v_prep RECORD;
    v_customer RECORD;
    v_seen_ids UUID[] := ARRAY[]::UUID[];
    v_qty NUMERIC(12,2);
    v_price NUMERIC(12,2);
    v_delta NUMERIC(12,2);
    v_next_stock NUMERIC(12,2);
    v_unit_cost NUMERIC(12,2);
    v_line_total NUMERIC(12,2);
    v_line_cost NUMERIC(12,2);
    v_line_profit NUMERIC(12,2);
    v_old_qty NUMERIC(12,2);
    v_subtotal NUMERIC(12,2) := 0.00;
    v_total_cost NUMERIC(12,2) := 0.00;
    v_total_before NUMERIC(12,2) := 0.00;
    v_total_after NUMERIC(12,2) := 0.00;
    v_gross_profit NUMERIC(12,2) := 0.00;
    v_remaining_before NUMERIC(12,2) := 0.00;
    v_remaining_after NUMERIC(12,2) := 0.00;
    v_overpaid_amount NUMERIC(12,2) := 0.00;
    v_raw_customer_delta NUMERIC(12,2) := 0.00;
    v_customer_delta NUMERIC(12,2) := 0.00;
    v_customer_reduction NUMERIC(12,2) := 0.00;
    v_stock_movements INTEGER := 0;
    v_changed_lines JSONB := '[]'::jsonb;
    v_note TEXT;
    v_new_prep_id UUID;
    v_new_prep_name TEXT;
    v_new_prep_price NUMERIC(12,2);
BEGIN
    -- 1. Auth & permission check
    v_user_id := auth.uid();
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'يجب تسجيل الدخول لتعديل الفاتورة';
    END IF;

    SELECT shop_id, full_name, CASE WHEN role = 'owner' THEN 'admin' ELSE role END
    INTO v_shop_id, v_user_name, v_user_role
    FROM public.profiles
    WHERE id = v_user_id AND is_active = true
    LIMIT 1;

    IF v_shop_id IS NULL THEN
        RAISE EXCEPTION 'الحساب موقوف أو غير مرتبط بمتجر';
    END IF;

    IF v_user_role <> 'admin' AND NOT public.has_permission('sales.edit') THEN
        RAISE EXCEPTION 'ليس لديك صلاحية تعديل فواتير المبيعات' USING ERRCODE = '42501';
    END IF;

    -- 2. Reason check (>= 10 chars trimmed)
    v_reason := btrim(COALESCE(p_reason, ''));
    IF char_length(v_reason) < 10 THEN
        RAISE EXCEPTION 'يرجى كتابة سبب واضح لتعديل الفاتورة (10 أحرف على الأقل).' USING ERRCODE = '22023';
    END IF;

    -- 3. Lock invoice row
    SELECT * INTO v_invoice
    FROM public.sales_invoices
    WHERE id = p_invoice_id AND shop_id = v_shop_id AND deleted_at IS NULL
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'الفاتورة غير موجودة';
    END IF;

    -- 4. Guard checks (mirrors cancel_sale_invoice wording)
    IF v_invoice.status = 'cancelled' THEN
        RAISE EXCEPTION 'لا يمكن تعديل فاتورة ملغاة.';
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
        RAISE EXCEPTION 'لا يمكن تعديل فاتورة عليها مرتجع. لا توجد طريقة لعكس المرتجع في النظام، فصحّحها من سجل المرتجعات أو راجع الإدارة.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.online_orders
        WHERE shop_id = v_shop_id
          AND linked_invoice_id = p_invoice_id
    ) THEN
        RAISE EXCEPTION 'لا يمكن تعديل فاتورة مرتبطة بطلب أونلاين. عدّل الطلب أولاً.' USING ERRCODE = '23514';
    END IF;

    SELECT COALESCE(NULLIF(btrim(timezone), ''), 'Africa/Cairo')
    INTO v_tz
    FROM public.shops
    WHERE id = v_shop_id
    LIMIT 1;
    v_tz := COALESCE(v_tz, 'Africa/Cairo');
    v_invoice_date := (v_invoice.created_at AT TIME ZONE v_tz)::date;
    v_invoice_month := to_char(v_invoice_date, 'YYYY-MM');

    IF EXISTS (
        SELECT 1
        FROM public.daily_closes
        WHERE shop_id = v_shop_id
          AND close_date = v_invoice_date
          AND status = 'closed'
    ) OR EXISTS (
        SELECT 1
        FROM public.monthly_closes
        WHERE shop_id = v_shop_id
          AND month_key = v_invoice_month
          AND status = 'closed'
    ) THEN
        RAISE EXCEPTION 'لا يمكن تعديل فاتورة من يوم مقفول. أعد فتح اليوم أو الشهر من شاشة الإقفال أولاً.' USING ERRCODE = '23514';
    END IF;

    -- 5. Lock every existing line item
    PERFORM 1
    FROM public.sales_invoice_items
    WHERE invoice_id = p_invoice_id AND shop_id = v_shop_id
    FOR UPDATE;

    -- 6. Validate p_lines shape and EVERY line BEFORE any write
    IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
        RAISE EXCEPTION 'يجب أن تحتوي الفاتورة على بند واحد على الأقل.' USING ERRCODE = '22023';
    END IF;

    FOR v_line IN
        SELECT id, product_id, quantity, unit_price, preparation_id
        FROM jsonb_to_recordset(p_lines) AS l(
            id UUID,
            product_id UUID,
            quantity NUMERIC,
            unit_price NUMERIC,
            preparation_id UUID
        )
    LOOP
        v_qty := ROUND(COALESCE(v_line.quantity, 0)::numeric, 2);
        v_price := ROUND(COALESCE(v_line.unit_price, 0)::numeric, 2);

        IF v_qty <= 0 THEN
            RAISE EXCEPTION 'يجب أن تكون الكمية أكبر من صفر في جميع البنود.' USING ERRCODE = '22023';
        END IF;

        IF v_price <= 0 THEN
            RAISE EXCEPTION 'يجب أن يكون سعر الوحدة أكبر من صفر في جميع البنود.' USING ERRCODE = '22023';
        END IF;

        IF v_line.id IS NOT NULL THEN
            IF v_line.id = ANY(v_seen_ids) THEN
                RAISE EXCEPTION 'تم تكرار معرف بند داخل الفاتورة.' USING ERRCODE = '22023';
            END IF;
            v_seen_ids := array_append(v_seen_ids, v_line.id);

            SELECT * INTO v_existing
            FROM public.sales_invoice_items
            WHERE id = v_line.id
              AND invoice_id = p_invoice_id
              AND shop_id = v_shop_id;

            IF NOT FOUND THEN
                RAISE EXCEPTION 'أحد البنود المطلوب تعديلها لا ينتمي لهذه الفاتورة.' USING ERRCODE = '22023';
            END IF;

            IF v_line.product_id IS NOT NULL
               AND v_existing.product_id IS NOT NULL
               AND v_line.product_id <> v_existing.product_id
            THEN
                RAISE EXCEPTION 'لا يمكن تغيير الصنف في بند قائم؛ احذف البند وأضف الصنف الجديد بدلاً منه.' USING ERRCODE = '22023';
            END IF;

            IF v_existing.product_id IS NOT NULL THEN
                SELECT id, name INTO v_prod
                FROM public.products
                WHERE id = v_existing.product_id
                  AND shop_id = v_shop_id
                  AND deleted_at IS NULL;

                IF NOT FOUND THEN
                    RAISE EXCEPTION 'أحد الأصناف في الفاتورة غير موجود أو محذوف.' USING ERRCODE = '23514';
                END IF;
            END IF;

            IF v_line.preparation_id IS NOT NULL
               AND v_line.preparation_id IS DISTINCT FROM v_existing.preparation_id
            THEN
                SELECT id, name, price_delta INTO v_prep
                FROM public.preparations
                WHERE id = v_line.preparation_id
                  AND shop_id = v_shop_id
                  AND deleted_at IS NULL
                  AND is_active = true;

                IF NOT FOUND THEN
                    RAISE EXCEPTION 'التجهيز المختار غير متاح أو غير نشط.' USING ERRCODE = '23514';
                END IF;

                IF NOT EXISTS (
                    SELECT 1
                    FROM public.product_preparations
                    WHERE shop_id = v_shop_id
                      AND product_id = v_existing.product_id
                      AND preparation_id = v_line.preparation_id
                ) THEN
                    RAISE EXCEPTION 'التجهيز المختار غير مرتبط بهذا الصنف.' USING ERRCODE = '23514';
                END IF;
            END IF;
        ELSE
            IF v_line.product_id IS NULL THEN
                RAISE EXCEPTION 'يجب اختيار صنف صالح لكل بند جديد.' USING ERRCODE = '22023';
            END IF;

            SELECT id, name, cost_price, extra_cost, barcode INTO v_prod
            FROM public.products
            WHERE id = v_line.product_id
              AND shop_id = v_shop_id
              AND deleted_at IS NULL;

            IF NOT FOUND THEN
                RAISE EXCEPTION 'الصنف الجديد غير موجود في هذا المتجر أو محذوف.' USING ERRCODE = '23514';
            END IF;

            IF v_line.preparation_id IS NOT NULL THEN
                SELECT id, name, price_delta INTO v_prep
                FROM public.preparations
                WHERE id = v_line.preparation_id
                  AND shop_id = v_shop_id
                  AND deleted_at IS NULL
                  AND is_active = true;

                IF NOT FOUND THEN
                    RAISE EXCEPTION 'التجهيز المختار غير متاح أو غير نشط.' USING ERRCODE = '23514';
                END IF;

                IF NOT EXISTS (
                    SELECT 1
                    FROM public.product_preparations
                    WHERE shop_id = v_shop_id
                      AND product_id = v_line.product_id
                      AND preparation_id = v_line.preparation_id
                ) THEN
                    RAISE EXCEPTION 'التجهيز المختار غير مرتبط بهذا الصنف.' USING ERRCODE = '23514';
                END IF;
            END IF;
        END IF;
    END LOOP;

    -- 7. Lock all affected products in deterministic order
    PERFORM 1
    FROM public.products
    WHERE shop_id = v_shop_id
      AND id IN (
          SELECT product_id
          FROM public.sales_invoice_items
          WHERE invoice_id = p_invoice_id
            AND shop_id = v_shop_id
            AND product_id IS NOT NULL
          UNION
          SELECT product_id
          FROM jsonb_to_recordset(p_lines) AS l(
              id UUID,
              product_id UUID,
              quantity NUMERIC,
              unit_price NUMERIC,
              preparation_id UUID
          )
          WHERE product_id IS NOT NULL
      )
    ORDER BY id
    FOR UPDATE;

    v_note := format('تعديل فاتورة #%s: %s', v_invoice.invoice_number, v_reason);
    v_total_before := ROUND(COALESCE(v_invoice.total_amount, 0)::numeric, 2);
    v_remaining_before := ROUND(COALESCE(v_invoice.remaining_amount, 0)::numeric, 2);

    -- 8a. Stock return_in pass FIRST (removed lines + quantity reductions)
    FOR v_existing IN
        SELECT *
        FROM public.sales_invoice_items
        WHERE invoice_id = p_invoice_id AND shop_id = v_shop_id
        ORDER BY id
    LOOP
        IF NOT (v_existing.id = ANY(v_seen_ids)) THEN
            IF v_existing.product_id IS NOT NULL AND COALESCE(v_existing.quantity, 0) > 0 THEN
                SELECT id, current_stock INTO v_prod
                FROM public.products
                WHERE id = v_existing.product_id AND shop_id = v_shop_id
                FOR UPDATE;

                IF FOUND THEN
                    v_delta := ROUND(v_existing.quantity::numeric, 2);
                    v_next_stock := ROUND((v_prod.current_stock + v_delta)::numeric, 2);
                    UPDATE public.products
                    SET current_stock = v_next_stock,
                        updated_at = now()
                    WHERE id = v_prod.id AND shop_id = v_shop_id;

                    PERFORM public.record_stock_movement(
                        v_shop_id,
                        v_prod.id,
                        'return_in',
                        v_delta,
                        v_existing.unit_cost,
                        'sales_invoice',
                        p_invoice_id,
                        v_prod.current_stock,
                        v_next_stock,
                        v_note,
                        v_user_id,
                        NULL
                    );
                    v_stock_movements := v_stock_movements + 1;
                END IF;
            END IF;

            v_changed_lines := v_changed_lines || jsonb_build_object(
                'action', 'removed',
                'before', jsonb_build_object(
                    'product_name', v_existing.product_name,
                    'quantity', v_existing.quantity,
                    'unit_price', v_existing.unit_price,
                    'line_total', v_existing.line_total
                ),
                'after', NULL
            );

            DELETE FROM public.sales_invoice_items
            WHERE id = v_existing.id AND shop_id = v_shop_id;
        END IF;
    END LOOP;

    FOR v_line IN
        SELECT id, product_id, quantity, unit_price, preparation_id
        FROM jsonb_to_recordset(p_lines) AS l(
            id UUID,
            product_id UUID,
            quantity NUMERIC,
            unit_price NUMERIC,
            preparation_id UUID
        )
        WHERE id IS NOT NULL
    LOOP
        SELECT * INTO v_existing
        FROM public.sales_invoice_items
        WHERE id = v_line.id
          AND invoice_id = p_invoice_id
          AND shop_id = v_shop_id;

        v_qty := ROUND(v_line.quantity::numeric, 2);
        v_old_qty := ROUND(COALESCE(v_existing.quantity, 0)::numeric, 2);

        IF v_qty < v_old_qty AND v_existing.product_id IS NOT NULL THEN
            v_delta := ROUND((v_old_qty - v_qty)::numeric, 2);
            SELECT id, current_stock INTO v_prod
            FROM public.products
            WHERE id = v_existing.product_id AND shop_id = v_shop_id
            FOR UPDATE;

            IF FOUND THEN
                v_next_stock := ROUND((v_prod.current_stock + v_delta)::numeric, 2);
                UPDATE public.products
                SET current_stock = v_next_stock,
                    updated_at = now()
                WHERE id = v_prod.id AND shop_id = v_shop_id;

                PERFORM public.record_stock_movement(
                    v_shop_id,
                    v_prod.id,
                    'return_in',
                    v_delta,
                    v_existing.unit_cost,
                    'sales_invoice',
                    p_invoice_id,
                    v_prod.current_stock,
                    v_next_stock,
                    v_note,
                    v_user_id,
                    NULL
                );
                v_stock_movements := v_stock_movements + 1;
            END IF;
        END IF;
    END LOOP;

    -- 8b. Stock sale_out pass SECOND (quantity increases + new lines)
    FOR v_line IN
        SELECT id, product_id, quantity, unit_price, preparation_id
        FROM jsonb_to_recordset(p_lines) AS l(
            id UUID,
            product_id UUID,
            quantity NUMERIC,
            unit_price NUMERIC,
            preparation_id UUID
        )
    LOOP
        v_qty := ROUND(v_line.quantity::numeric, 2);
        v_price := ROUND(v_line.unit_price::numeric, 2);

        IF v_line.id IS NOT NULL THEN
            SELECT * INTO v_existing
            FROM public.sales_invoice_items
            WHERE id = v_line.id
              AND invoice_id = p_invoice_id
              AND shop_id = v_shop_id;

            v_old_qty := ROUND(COALESCE(v_existing.quantity, 0)::numeric, 2);

            IF v_qty > v_old_qty AND v_existing.product_id IS NOT NULL THEN
                v_delta := ROUND((v_qty - v_old_qty)::numeric, 2);
                SELECT id, name, current_stock INTO v_prod
                FROM public.products
                WHERE id = v_existing.product_id AND shop_id = v_shop_id
                FOR UPDATE;

                IF NOT FOUND THEN
                    RAISE EXCEPTION 'الصنف غير موجود أو محذوف.' USING ERRCODE = '23514';
                END IF;

                v_next_stock := ROUND((v_prod.current_stock - v_delta)::numeric, 2);
                IF v_next_stock < 0 THEN
                    RAISE EXCEPTION 'لا يمكن إتمام التعديل: الزيادة المطلوبة (%) من الصنف "%" أكبر من الرصيد المتاح (%).',
                        v_delta, v_prod.name, v_prod.current_stock
                        USING ERRCODE = '23514';
                END IF;

                UPDATE public.products
                SET current_stock = v_next_stock,
                    updated_at = now()
                WHERE id = v_prod.id AND shop_id = v_shop_id;

                PERFORM public.record_stock_movement(
                    v_shop_id,
                    v_prod.id,
                    'sale_out',
                    -v_delta,
                    v_existing.unit_cost,
                    'sales_invoice',
                    p_invoice_id,
                    v_prod.current_stock,
                    v_next_stock,
                    v_note,
                    v_user_id,
                    NULL
                );
                v_stock_movements := v_stock_movements + 1;
            END IF;

            -- Keep stored discount & unit_cost on existing lines
            v_unit_cost := ROUND(COALESCE(v_existing.unit_cost, 0)::numeric, 2);
            v_line_total := GREATEST(0, ROUND((v_qty * v_price - COALESCE(v_existing.discount, 0))::numeric, 2));
            v_line_cost := ROUND((v_qty * v_unit_cost)::numeric, 2);
            v_line_profit := ROUND((v_line_total - v_line_cost)::numeric, 2);

            UPDATE public.sales_invoice_items
            SET quantity = v_qty,
                unit_price = v_price,
                line_total = v_line_total,
                line_cost = v_line_cost,
                line_profit = v_line_profit
            WHERE id = v_existing.id AND shop_id = v_shop_id;

            IF v_qty IS DISTINCT FROM v_old_qty
               OR v_price IS DISTINCT FROM ROUND(COALESCE(v_existing.unit_price, 0)::numeric, 2)
               OR v_line_total IS DISTINCT FROM ROUND(COALESCE(v_existing.line_total, 0)::numeric, 2)
            THEN
                v_changed_lines := v_changed_lines || jsonb_build_object(
                    'action', 'updated',
                    'before', jsonb_build_object(
                        'product_name', v_existing.product_name,
                        'quantity', v_existing.quantity,
                        'unit_price', v_existing.unit_price,
                        'line_total', v_existing.line_total
                    ),
                    'after', jsonb_build_object(
                        'product_name', v_existing.product_name,
                        'quantity', v_qty,
                        'unit_price', v_price,
                        'line_total', v_line_total
                    )
                );
            END IF;
        ELSE
            -- New line: deduct full quantity via sale_out
            SELECT id, name, barcode, cost_price, extra_cost, current_stock INTO v_prod
            FROM public.products
            WHERE id = v_line.product_id
              AND shop_id = v_shop_id
              AND deleted_at IS NULL
            FOR UPDATE;

            IF NOT FOUND THEN
                RAISE EXCEPTION 'الصنف الجديد غير موجود أو محذوف.' USING ERRCODE = '23514';
            END IF;

            v_next_stock := ROUND((v_prod.current_stock - v_qty)::numeric, 2);
            IF v_next_stock < 0 THEN
                RAISE EXCEPTION 'لا يمكن إتمام التعديل: الكمية المطلوبة (%) من الصنف "%" أكبر من الرصيد المتاح (%).',
                    v_qty, v_prod.name, v_prod.current_stock
                    USING ERRCODE = '23514';
            END IF;

            v_unit_cost := ROUND((COALESCE(v_prod.cost_price, 0) + COALESCE(v_prod.extra_cost, 0))::numeric, 2);
            v_line_total := GREATEST(0, ROUND((v_qty * v_price)::numeric, 2));
            v_line_cost := ROUND((v_qty * v_unit_cost)::numeric, 2);
            v_line_profit := ROUND((v_line_total - v_line_cost)::numeric, 2);

            v_new_prep_id := NULL;
            v_new_prep_name := NULL;
            v_new_prep_price := 0.00;
            IF v_line.preparation_id IS NOT NULL THEN
                SELECT id, name, price_delta INTO v_prep
                FROM public.preparations
                WHERE id = v_line.preparation_id
                  AND shop_id = v_shop_id
                  AND deleted_at IS NULL
                  AND is_active = true;

                v_new_prep_id := v_prep.id;
                v_new_prep_name := v_prep.name;
                v_new_prep_price := ROUND(COALESCE(v_prep.price_delta, 0)::numeric, 2);
            END IF;

            UPDATE public.products
            SET current_stock = v_next_stock,
                updated_at = now()
            WHERE id = v_prod.id AND shop_id = v_shop_id;

            PERFORM public.record_stock_movement(
                v_shop_id,
                v_prod.id,
                'sale_out',
                -v_qty,
                v_unit_cost,
                'sales_invoice',
                p_invoice_id,
                v_prod.current_stock,
                v_next_stock,
                v_note,
                v_user_id,
                NULL
            );
            v_stock_movements := v_stock_movements + 1;

            INSERT INTO public.sales_invoice_items (
                id, shop_id, invoice_id, product_id, product_name, barcode,
                quantity, returned_quantity, unit_cost, unit_price, discount,
                line_total, line_cost, line_profit,
                preparation_id, preparation_name, preparation_price
            ) VALUES (
                gen_random_uuid(), v_shop_id, p_invoice_id, v_prod.id, v_prod.name, v_prod.barcode,
                v_qty, 0.00, v_unit_cost, v_price, 0.00,
                v_line_total, v_line_cost, v_line_profit,
                v_new_prep_id, v_new_prep_name, v_new_prep_price
            );

            v_changed_lines := v_changed_lines || jsonb_build_object(
                'action', 'added',
                'before', NULL,
                'after', jsonb_build_object(
                    'product_name', v_prod.name,
                    'quantity', v_qty,
                    'unit_price', v_price,
                    'line_total', v_line_total
                )
            );
        END IF;
    END LOOP;

    -- 10. Recompute invoice header matching calculateInvoiceTotals
    SELECT
        ROUND(COALESCE(SUM(line_total), 0)::numeric, 2),
        ROUND(COALESCE(SUM(line_cost), 0)::numeric, 2)
    INTO v_subtotal, v_total_cost
    FROM public.sales_invoice_items
    WHERE invoice_id = p_invoice_id AND shop_id = v_shop_id;

    v_total_after := GREATEST(0, ROUND((v_subtotal - COALESCE(v_invoice.discount, 0))::numeric, 2));
    v_gross_profit := ROUND((v_total_after - v_total_cost)::numeric, 2);
    v_remaining_after := GREATEST(0, ROUND((v_total_after - COALESCE(v_invoice.paid_amount, 0))::numeric, 2));
    v_overpaid_amount := GREATEST(0, ROUND((COALESCE(v_invoice.paid_amount, 0) - v_total_after)::numeric, 2));

    UPDATE public.sales_invoices
    SET subtotal = v_subtotal,
        total_amount = v_total_after,
        total_cost = v_total_cost,
        gross_profit = v_gross_profit,
        remaining_amount = v_remaining_after,
        updated_at = now()
    WHERE id = p_invoice_id AND shop_id = v_shop_id;

    -- 11. Customer debt delta (clamped when decreasing, same pattern as cancel)
    IF v_invoice.customer_id IS NOT NULL THEN
        v_raw_customer_delta := ROUND((v_remaining_after - v_remaining_before)::numeric, 2);
        IF v_raw_customer_delta <> 0 THEN
            SELECT id, current_balance INTO v_customer
            FROM public.customers
            WHERE id = v_invoice.customer_id AND shop_id = v_shop_id
            FOR UPDATE;

            IF FOUND THEN
                IF v_raw_customer_delta < 0 THEN
                    v_customer_reduction := ROUND(
                        LEAST(
                            GREATEST(COALESCE(v_customer.current_balance, 0), 0),
                            ABS(v_raw_customer_delta)
                        )::numeric,
                        2
                    );
                    v_customer_delta := -v_customer_reduction;
                    UPDATE public.customers
                    SET current_balance = GREATEST(
                            0,
                            ROUND((COALESCE(v_customer.current_balance, 0) - v_customer_reduction)::numeric, 2)
                        ),
                        updated_at = now()
                    WHERE id = v_customer.id AND shop_id = v_shop_id;
                ELSE
                    v_customer_delta := v_raw_customer_delta;
                    UPDATE public.customers
                    SET current_balance = ROUND((COALESCE(v_customer.current_balance, 0) + v_raw_customer_delta)::numeric, 2),
                        updated_at = now()
                    WHERE id = v_customer.id AND shop_id = v_shop_id;
                END IF;
            END IF;
        END IF;
    END IF;

    -- 12. Recompute drawer session totals
    IF v_invoice.drawer_session_id IS NOT NULL THEN
        PERFORM public.recompute_drawer_session_totals(v_invoice.drawer_session_id);
    END IF;

    -- 13. Audit log row
    INSERT INTO public.audit_logs (
        shop_id, table_name, record_id, action, new_data, changed_by, actor_name, actor_role
    ) VALUES (
        v_shop_id, 'sales_invoices', p_invoice_id, 'EDIT',
        jsonb_build_object(
            'invoice_number', v_invoice.invoice_number,
            'reason', v_reason,
            'total_before', v_total_before,
            'total_after', v_total_after,
            'remaining_before', v_remaining_before,
            'remaining_after', v_remaining_after,
            'customer_delta', v_customer_delta,
            'overpaid_amount', v_overpaid_amount,
            'changed_lines', v_changed_lines,
            'details', format(
                'تعديل فاتورة بيع #%s من %s ج.م إلى %s ج.م — السبب: %s%s',
                v_invoice.invoice_number,
                v_total_before,
                v_total_after,
                v_reason,
                CASE WHEN v_overpaid_amount > 0 THEN format(' (فارق مدفوع بالزيادة للعميل: %s ج.م)', v_overpaid_amount) ELSE '' END
            )
        ),
        v_user_id, COALESCE(v_user_name, 'المستخدم'), v_user_role
    );

    RETURN jsonb_build_object(
        'ok', true,
        'invoice_number', v_invoice.invoice_number,
        'total_before', v_total_before,
        'total_after', v_total_after,
        'remaining_before', v_remaining_before,
        'remaining_after', v_remaining_after,
        'customer_delta', v_customer_delta,
        'stock_movements', v_stock_movements,
        'overpaid_amount', v_overpaid_amount
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION public.edit_sale_invoice(UUID, TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.edit_sale_invoice(UUID, TEXT, JSONB) TO authenticated, service_role;

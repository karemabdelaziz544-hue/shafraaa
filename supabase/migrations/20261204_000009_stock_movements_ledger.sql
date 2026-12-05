-- ============================================================================
-- Migration 9: Full Stock Movement Ledger (stock_movements) + Single Shared
-- Function (record_stock_movement / apply_stock_movement) across all stock paths.
--
-- IMPORTANT: Do NOT apply directly to production before review & backup.
-- Backwards-compatible with Migration 8 (online store) and shafra-store.
-- ============================================================================

-- 1. Create stock_movements if it does not exist yet (fresh DB)
CREATE TABLE IF NOT EXISTS public.stock_movements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    movement_type TEXT NOT NULL,
    quantity_delta NUMERIC(12,2) NOT NULL,
    unit_cost NUMERIC(12,2),
    reference_type TEXT,
    reference_id UUID,
    balance_after NUMERIC(12,2) NOT NULL DEFAULT 0,
    note TEXT,
    created_by UUID REFERENCES auth.users(id),
    -- Legacy columns retained for full compatibility with Migration 8 online orders
    order_id UUID REFERENCES public.online_orders(id) ON DELETE SET NULL,
    stock_before NUMERIC(12,2),
    stock_after NUMERIC(12,2)
);

-- 2. Evolve existing Migration 8 stock_movements table safely without losing data
DO $$
DECLARE
    v_con RECORD;
BEGIN
    -- Make order_id nullable so non-online-order movements can be stored
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'stock_movements' AND column_name = 'order_id'
    ) THEN
        ALTER TABLE public.stock_movements ALTER COLUMN order_id DROP NOT NULL;
    ELSE
        ALTER TABLE public.stock_movements ADD COLUMN order_id UUID REFERENCES public.online_orders(id) ON DELETE SET NULL;
    END IF;

    -- Ensure stock_before / stock_after exist and are nullable
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'stock_movements' AND column_name = 'stock_before'
    ) THEN
        ALTER TABLE public.stock_movements ADD COLUMN stock_before NUMERIC(12,2);
    ELSE
        ALTER TABLE public.stock_movements ALTER COLUMN stock_before DROP NOT NULL;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'stock_movements' AND column_name = 'stock_after'
    ) THEN
        ALTER TABLE public.stock_movements ADD COLUMN stock_after NUMERIC(12,2);
    ELSE
        ALTER TABLE public.stock_movements ALTER COLUMN stock_after DROP NOT NULL;
    END IF;

    -- Add new ledger columns if missing
    ALTER TABLE public.stock_movements
        ADD COLUMN IF NOT EXISTS unit_cost NUMERIC(12,2),
        ADD COLUMN IF NOT EXISTS reference_type TEXT,
        ADD COLUMN IF NOT EXISTS reference_id UUID,
        ADD COLUMN IF NOT EXISTS balance_after NUMERIC(12,2),
        ADD COLUMN IF NOT EXISTS note TEXT;

    -- Drop old check/unique constraints on movement_type, quantity_delta, and (order_id, product_id, movement_type)
    FOR v_con IN
        SELECT conname
        FROM pg_constraint
        WHERE conrelid = 'public.stock_movements'::regclass
          AND contype IN ('c', 'u')
    LOOP
        EXECUTE format('ALTER TABLE public.stock_movements DROP CONSTRAINT IF EXISTS %I', v_con.conname);
    END LOOP;

    -- Upgrade quantity_delta to signed NUMERIC(12,2) if it was INTEGER
    ALTER TABLE public.stock_movements
        ALTER COLUMN quantity_delta TYPE NUMERIC(12,2) USING quantity_delta::numeric(12,2);

    -- Normalize any existing Migration 8 online-order movement rows to the unified enum
    UPDATE public.stock_movements
    SET movement_type = CASE
            WHEN movement_type = 'online_order_place' THEN 'sale_out'
            WHEN movement_type = 'online_order_cancel_return' THEN 'return_in'
            ELSE movement_type
        END,
        reference_type = COALESCE(reference_type, CASE WHEN order_id IS NOT NULL THEN 'online_order' ELSE NULL END),
        reference_id = COALESCE(reference_id, order_id),
        balance_after = COALESCE(balance_after, stock_after, 0),
        note = COALESCE(
            note,
            CASE
                WHEN movement_type = 'online_order_place' THEN 'خصم مخزون طلب أونلاين'
                WHEN movement_type = 'online_order_cancel_return' THEN 'إرجاع مخزون لإلغاء طلب أونلاين'
                ELSE NULL
            END
        );

    -- Fill any remaining NULL balance_after safely and set NOT NULL
    UPDATE public.stock_movements SET balance_after = 0 WHERE balance_after IS NULL;
    ALTER TABLE public.stock_movements ALTER COLUMN balance_after SET NOT NULL;

    -- Add unified CHECK constraints
    ALTER TABLE public.stock_movements
        ADD CONSTRAINT stock_movements_type_check
            CHECK (movement_type IN ('purchase_in', 'sale_out', 'return_in', 'adjustment', 'damage')),
        ADD CONSTRAINT stock_movements_delta_nonzero_check
            CHECK (quantity_delta <> 0);
END $$;

-- Partial unique index preserving online-order idempotency (prevents double-deduct / double-return)
CREATE UNIQUE INDEX IF NOT EXISTS ux_stock_movements_online_order
    ON public.stock_movements (order_id, product_id, movement_type)
    WHERE order_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_stock_movements_shop_product_date
    ON public.stock_movements (shop_id, product_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_stock_movements_shop_type_date
    ON public.stock_movements (shop_id, movement_type, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_stock_movements_shop_ref
    ON public.stock_movements (shop_id, reference_type, reference_id);

-- ============================================================================
-- 3. Single Shared Stock Movement Writer (Internal Helper)
-- ============================================================================
-- Every Postgres function that changes products.current_stock writes its ledger
-- row exclusively through public.record_stock_movement(...).

CREATE OR REPLACE FUNCTION public.record_stock_movement(
    p_shop_id UUID,
    p_product_id UUID,
    p_movement_type TEXT,
    p_quantity_delta NUMERIC,
    p_unit_cost NUMERIC,
    p_reference_type TEXT,
    p_reference_id UUID,
    p_stock_before NUMERIC,
    p_balance_after NUMERIC,
    p_note TEXT DEFAULT NULL,
    p_created_by UUID DEFAULT NULL,
    p_order_id UUID DEFAULT NULL
)
RETURNS UUID AS $$
DECLARE
    v_id UUID;
    v_delta NUMERIC(12,2) := ROUND(p_quantity_delta::numeric, 2);
    v_before NUMERIC(12,2) := ROUND(COALESCE(p_stock_before, 0)::numeric, 2);
    v_after NUMERIC(12,2) := ROUND(COALESCE(p_balance_after, 0)::numeric, 2);
    v_cost NUMERIC(12,2) := CASE WHEN p_unit_cost IS NOT NULL THEN ROUND(p_unit_cost::numeric, 2) ELSE NULL END;
BEGIN
    IF p_movement_type NOT IN ('purchase_in', 'sale_out', 'return_in', 'adjustment', 'damage') THEN
        RAISE EXCEPTION 'نوع حركة المخزون غير صالح: %', p_movement_type USING ERRCODE = '22023';
    END IF;

    IF v_delta IS NULL OR v_delta = 0 THEN
        RAISE EXCEPTION 'كمية حركة المخزون لا يمكن أن تكون صفراً' USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.stock_movements (
        shop_id,
        product_id,
        movement_type,
        quantity_delta,
        unit_cost,
        reference_type,
        reference_id,
        balance_after,
        note,
        created_by,
        order_id,
        stock_before,
        stock_after
    ) VALUES (
        p_shop_id,
        p_product_id,
        p_movement_type,
        v_delta,
        v_cost,
        NULLIF(trim(COALESCE(p_reference_type, '')), ''),
        p_reference_id,
        v_after,
        NULLIF(trim(COALESCE(p_note, '')), ''),
        p_created_by,
        p_order_id,
        v_before,
        v_after
    )
    RETURNING id INTO v_id;

    RETURN v_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- ============================================================================
-- 4. Single Shared Authenticated Stock Mutation RPC: apply_stock_movement
-- ============================================================================
-- Locks the product row FOR UPDATE, validates RBAC permission and non-negative
-- stock, updates products.current_stock, and writes ONE row to stock_movements.

CREATE OR REPLACE FUNCTION public.apply_stock_movement(
    p_product_id UUID,
    p_movement_type TEXT,
    p_quantity_delta NUMERIC,
    p_unit_cost NUMERIC DEFAULT NULL,
    p_reference_type TEXT DEFAULT NULL,
    p_reference_id UUID DEFAULT NULL,
    p_note TEXT DEFAULT NULL,
    p_allow_zero_base BOOLEAN DEFAULT false
)
RETURNS JSONB AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_shop_id UUID;
    v_prod RECORD;
    v_delta NUMERIC(12,2);
    v_next_stock NUMERIC(12,2);
    v_unit_cost NUMERIC(12,2);
    v_movement_id UUID;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'يجب تسجيل الدخول لتعديل المخزون' USING ERRCODE = '42501';
    END IF;

    v_shop_id := public.get_current_user_shop_id();
    IF v_shop_id IS NULL THEN
        RAISE EXCEPTION 'المستخدم غير مرتبط بمتجر نشط' USING ERRCODE = '42501';
    END IF;

    IF p_movement_type NOT IN ('purchase_in', 'sale_out', 'return_in', 'adjustment', 'damage') THEN
        RAISE EXCEPTION 'نوع حركة المخزون غير صالح: %', p_movement_type USING ERRCODE = '22023';
    END IF;

    IF p_quantity_delta IS NULL OR ROUND(p_quantity_delta::numeric, 2) = 0 THEN
        RAISE EXCEPTION 'قيمة التغيير في المخزون لا يمكن أن تكون صفراً' USING ERRCODE = '22023';
    END IF;

    v_delta := ROUND(p_quantity_delta::numeric, 2);

    -- Enforce direction / RBAC permissions
    IF v_delta < 0 THEN
        IF NOT (
            public.has_permission('pos.create')
            OR public.has_permission('inventory.manage')
            OR public.has_permission('products.edit')
        ) THEN
            RAISE EXCEPTION 'ليس لديك صلاحية خصم المخزون' USING ERRCODE = '42501';
        END IF;
    ELSE
        IF NOT (
            public.has_permission('suppliers.manage')
            OR public.has_permission('sales.process_return')
            OR public.has_permission('inventory.manage')
            OR public.has_permission('products.create')
            OR public.has_permission('products.edit')
            OR public.has_permission('import.execute')
        ) THEN
            RAISE EXCEPTION 'ليس لديك صلاحية زيادة المخزون' USING ERRCODE = '42501';
        END IF;
    END IF;

    SELECT id, shop_id, name, current_stock, cost_price, extra_cost
    INTO v_prod
    FROM public.products
    WHERE id = p_product_id
      AND shop_id = v_shop_id
      AND deleted_at IS NULL
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'الصنف غير موجود في هذا المتجر' USING ERRCODE = 'P0002';
    END IF;

    IF v_delta < 0 THEN
        IF v_prod.current_stock <= 0 THEN
            RAISE EXCEPTION 'لا يمكن إتمام العملية: رصيد الصنف "%" الحالي صفر (%).', v_prod.name, v_prod.current_stock
                USING ERRCODE = '23514';
        END IF;
        IF v_prod.current_stock + v_delta < 0 THEN
            RAISE EXCEPTION 'لا يمكن إتمام العملية: الكمية المطلوبة (%) من الصنف "%" أكبر من الرصيد المتاح (%).',
                ABS(v_delta), v_prod.name, v_prod.current_stock
                USING ERRCODE = '23514';
        END IF;
    END IF;

    v_next_stock := ROUND((v_prod.current_stock + v_delta)::numeric, 2);
    IF v_next_stock < 0 THEN
        RAISE EXCEPTION 'المخزون السالب ممنوع تماماً للصنف "%"', v_prod.name
            USING ERRCODE = '23514';
    END IF;

    v_unit_cost := COALESCE(
        CASE WHEN p_unit_cost IS NOT NULL THEN ROUND(p_unit_cost::numeric, 2) ELSE NULL END,
        ROUND((COALESCE(v_prod.cost_price, 0) + COALESCE(v_prod.extra_cost, 0))::numeric, 2)
    );

    UPDATE public.products
    SET current_stock = v_next_stock,
        updated_at = now()
    WHERE id = p_product_id
      AND shop_id = v_shop_id;

    v_movement_id := public.record_stock_movement(
        v_shop_id,
        v_prod.id,
        p_movement_type,
        v_delta,
        v_unit_cost,
        p_reference_type,
        p_reference_id,
        v_prod.current_stock,
        v_next_stock,
        p_note,
        v_uid,
        NULL
    );

    RETURN jsonb_build_object(
        'movement_id', v_movement_id,
        'product_id', v_prod.id,
        'movement_type', p_movement_type,
        'previous_stock', v_prod.current_stock,
        'delta', v_delta,
        'current_stock', v_next_stock,
        'balance_after', v_next_stock
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- ============================================================================
-- 5. Update All Existing Stock-Changing RPCs to Route Through Shared Writer
-- ============================================================================

-- 5a. Keep adjust_product_stock_delta backwards-compatible by delegating to apply_stock_movement
CREATE OR REPLACE FUNCTION public.adjust_product_stock_delta(
    p_product_id UUID,
    p_delta NUMERIC,
    p_allow_zero_base BOOLEAN DEFAULT false
)
RETURNS JSONB AS $$
BEGIN
    RETURN public.apply_stock_movement(
        p_product_id,
        CASE WHEN p_delta < 0 THEN 'sale_out' ELSE 'purchase_in' END,
        p_delta,
        NULL,
        'adjustment',
        NULL,
        NULL,
        p_allow_zero_base
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- 5b. adjust_opening_stock_delta writes an adjustment movement whenever delta <> 0
CREATE OR REPLACE FUNCTION public.adjust_opening_stock_delta(
    p_product_id UUID,
    p_new_opening_stock NUMERIC,
    p_new_cost_price NUMERIC DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_shop_id UUID;
    v_prod RECORD;
    v_new_opening NUMERIC(12,2);
    v_delta NUMERIC(12,2);
    v_next_stock NUMERIC(12,2);
    v_next_cost NUMERIC(12,2);
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'يجب تسجيل الدخول لتعديل الرصيد الافتتاحي' USING ERRCODE = '42501';
    END IF;

    v_shop_id := public.get_current_user_shop_id();
    IF v_shop_id IS NULL OR NOT (public.has_permission('import.execute') OR public.has_permission('inventory.manage')) THEN
        RAISE EXCEPTION 'ليس لديك صلاحية استيراد أو تعديل الرصيد الافتتاحي' USING ERRCODE = '42501';
    END IF;

    IF p_new_opening_stock IS NULL OR p_new_opening_stock < 0 THEN
        RAISE EXCEPTION 'الرصيد الافتتاحي يجب أن يكون رقماً أكبر من أو يساوي صفر' USING ERRCODE = '22023';
    END IF;

    v_new_opening := ROUND(p_new_opening_stock::numeric, 2);

    SELECT id, shop_id, name, opening_stock, current_stock, cost_price, extra_cost
    INTO v_prod
    FROM public.products
    WHERE id = p_product_id
      AND shop_id = v_shop_id
      AND deleted_at IS NULL
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'الصنف غير موجود في هذا المتجر' USING ERRCODE = 'P0002';
    END IF;

    v_delta := ROUND((v_new_opening - COALESCE(v_prod.opening_stock, 0))::numeric, 2);
    v_next_stock := ROUND((v_prod.current_stock + v_delta)::numeric, 2);

    IF v_next_stock < 0 THEN
        RAISE EXCEPTION 'لا يمكن تخفيض الرصيد الافتتاحي للصنف "%" إلى (%) لأن الرصيد الحالي (%) سيصبح سالباً (%)',
            v_prod.name, v_new_opening, v_prod.current_stock, v_next_stock
            USING ERRCODE = '23514';
    END IF;

    v_next_cost := CASE
        WHEN p_new_cost_price IS NOT NULL AND p_new_cost_price > 0 THEN ROUND(p_new_cost_price::numeric, 2)
        ELSE v_prod.cost_price
    END;

    UPDATE public.products
    SET opening_stock = v_new_opening,
        current_stock = v_next_stock,
        cost_price = v_next_cost,
        updated_at = now()
    WHERE id = p_product_id
      AND shop_id = v_shop_id;

    IF v_delta <> 0 THEN
        PERFORM public.record_stock_movement(
            v_shop_id,
            v_prod.id,
            'adjustment',
            v_delta,
            ROUND((COALESCE(v_next_cost, 0) + COALESCE(v_prod.extra_cost, 0))::numeric, 2),
            'excel_import',
            v_prod.id,
            v_prod.current_stock,
            v_next_stock,
            format('تحديث الرصيد الافتتاحي من %s إلى %s', COALESCE(v_prod.opening_stock, 0), v_new_opening),
            v_uid,
            NULL
        );
    END IF;

    RETURN jsonb_build_object(
        'product_id', v_prod.id,
        'old_opening_stock', v_prod.opening_stock,
        'new_opening_stock', v_new_opening,
        'delta', v_delta,
        'previous_stock', v_prod.current_stock,
        'current_stock', v_next_stock
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- 5c. process_sale_return writes return_in via record_stock_movement when sellable
CREATE OR REPLACE FUNCTION public.process_sale_return(
    p_invoice_id UUID,
    p_invoice_item_id UUID,
    p_quantity NUMERIC,
    p_refund_amount NUMERIC,
    p_refund_method TEXT,
    p_is_sellable BOOLEAN,
    p_reason TEXT,
    p_drawer_session_id UUID DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    v_shop_id UUID;
    v_user_id UUID;
    v_user_name TEXT;
    v_user_role TEXT;
    v_invoice RECORD;
    v_item RECORD;
    v_prod RECORD;
    v_next_stock NUMERIC(12,2);
    v_remaining NUMERIC(12,2);
    v_new_returned NUMERIC(12,2);
    v_total_sold NUMERIC(12,2);
    v_total_returned NUMERIC(12,2);
    v_next_status TEXT;
    v_return_id UUID;
    v_return_number TEXT;
    v_normalized_method TEXT;
    v_unit_refund NUMERIC(12,2);
    v_drawer RECORD;
    v_next_cash_returns NUMERIC(12,2);
    v_next_expected NUMERIC(12,2);
BEGIN
    v_user_id := auth.uid();
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'يجب تسجيل الدخول لتنفيذ عملية المرتجع';
    END IF;

    SELECT shop_id, full_name, CASE WHEN role = 'owner' THEN 'admin' ELSE role END
    INTO v_shop_id, v_user_name, v_user_role
    FROM public.profiles
    WHERE id = v_user_id AND is_active = true
    LIMIT 1;

    IF v_shop_id IS NULL THEN
        RAISE EXCEPTION 'الحساب موقوف أو غير مرتبط بمتجر';
    END IF;

    IF NOT public.has_permission('sales.process_return') THEN
        RAISE EXCEPTION 'ليس لديك صلاحية تنفيذ المرتجعات';
    END IF;

    IF p_quantity IS NULL OR p_quantity <= 0 THEN
        RAISE EXCEPTION 'يجب أن تكون الكمية المرتجعة أكبر من صفر';
    END IF;

    SELECT * INTO v_invoice
    FROM public.sales_invoices
    WHERE id = p_invoice_id AND shop_id = v_shop_id AND deleted_at IS NULL
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'الفاتورة غير موجودة';
    END IF;

    IF NOT public.has_permission('sales.view_all') AND v_invoice.created_by IS DISTINCT FROM v_user_id THEN
        RAISE EXCEPTION 'غير مصرح لك بإرجاع فواتير تخص مستخدمين آخرين';
    END IF;

    SELECT * INTO v_item
    FROM public.sales_invoice_items
    WHERE id = p_invoice_item_id AND invoice_id = p_invoice_id AND shop_id = v_shop_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'بند الفاتورة غير موجود';
    END IF;

    v_remaining := ROUND((v_item.quantity - COALESCE(v_item.returned_quantity, 0))::numeric, 2);

    IF v_remaining <= 0 THEN
        RAISE EXCEPTION 'تم إرجاع كامل كمية هذا الصنف مسبقاً ولا توجد كمية متبقية للإرجاع';
    END IF;

    IF ROUND(p_quantity::numeric, 2) > v_remaining THEN
        RAISE EXCEPTION 'الكمية المطلوب إرجاعها (%) أكبر من الكمية المتبقية القابلة للإرجاع (%)', ROUND(p_quantity::numeric, 2), v_remaining;
    END IF;

    v_new_returned := ROUND((COALESCE(v_item.returned_quantity, 0) + p_quantity)::numeric, 2);
    v_normalized_method := CASE
        WHEN p_refund_method IN ('credit', 'credit_balance') THEN 'credit_balance'
        WHEN p_refund_method IN ('cash', 'wallet', 'instapay') THEN p_refund_method
        ELSE 'cash'
    END;
    v_unit_refund := ROUND((p_refund_amount / p_quantity)::numeric, 2);
    v_return_id := gen_random_uuid();
    v_return_number := 'RET-' || to_char(now(), 'YYYYMMDD') || '-' || substr(v_return_id::text, 1, 6);

    INSERT INTO public.sales_returns (
        id, shop_id, return_number, invoice_id, customer_id,
        refund_amount, refund_method, drawer_session_id, reason, created_by, created_by_name
    ) VALUES (
        v_return_id, v_shop_id, v_return_number, p_invoice_id, v_invoice.customer_id,
        ROUND(p_refund_amount::numeric, 2), v_normalized_method, p_drawer_session_id,
        COALESCE(NULLIF(trim(p_reason), ''), 'مرتجع مبيعات'), v_user_id, COALESCE(v_user_name, 'المستخدم')
    );

    INSERT INTO public.sales_return_items (
        id, shop_id, return_id, invoice_item_id, product_id, product_name,
        quantity, unit_refund_price, unit_cost, condition, line_refund_total
    ) VALUES (
        gen_random_uuid(), v_shop_id, v_return_id, p_invoice_item_id, v_item.product_id, v_item.product_name,
        ROUND(p_quantity::numeric, 2), v_unit_refund, v_item.unit_cost,
        CASE WHEN p_is_sellable THEN 'sellable' ELSE 'damaged' END,
        ROUND(p_refund_amount::numeric, 2)
    );

    UPDATE public.sales_invoice_items
    SET returned_quantity = v_new_returned
    WHERE id = p_invoice_item_id AND shop_id = v_shop_id;

    SELECT COALESCE(SUM(quantity), 0), COALESCE(SUM(returned_quantity), 0)
    INTO v_total_sold, v_total_returned
    FROM public.sales_invoice_items
    WHERE invoice_id = p_invoice_id AND shop_id = v_shop_id;

    IF v_total_returned >= v_total_sold AND v_total_sold > 0 THEN
        v_next_status := 'returned_full';
    ELSIF v_total_returned > 0 THEN
        v_next_status := 'returned_partial';
    ELSE
        v_next_status := 'completed';
    END IF;

    IF v_normalized_method = 'credit_balance' AND v_invoice.customer_id IS NOT NULL THEN
        UPDATE public.sales_invoices
        SET status = v_next_status,
            remaining_amount = GREATEST(0, ROUND((remaining_amount - p_refund_amount)::numeric, 2)),
            updated_at = now()
        WHERE id = p_invoice_id AND shop_id = v_shop_id;

        UPDATE public.customers
        SET current_balance = GREATEST(0, ROUND((current_balance - p_refund_amount)::numeric, 2)),
            updated_at = now()
        WHERE id = v_invoice.customer_id AND shop_id = v_shop_id;

        INSERT INTO public.customer_transactions (
            shop_id, customer_id, transaction_type, amount, payment_method, reference_id, notes, created_by
        ) VALUES (
            v_shop_id, v_invoice.customer_id, 'return', -ROUND(p_refund_amount::numeric, 2),
            'credit', v_return_id, 'خصم مرتجع فاتورة #' || v_invoice.invoice_number, v_user_id
        );
    ELSE
        UPDATE public.sales_invoices
        SET status = v_next_status,
            updated_at = now()
        WHERE id = p_invoice_id AND shop_id = v_shop_id;
    END IF;

    IF p_is_sellable AND v_item.product_id IS NOT NULL THEN
        SELECT id, current_stock INTO v_prod
        FROM public.products
        WHERE id = v_item.product_id AND shop_id = v_shop_id
        FOR UPDATE;

        IF FOUND THEN
            v_next_stock := ROUND((v_prod.current_stock + p_quantity)::numeric, 2);
            UPDATE public.products
            SET current_stock = v_next_stock,
                updated_at = now()
            WHERE id = v_prod.id AND shop_id = v_shop_id;

            PERFORM public.record_stock_movement(
                v_shop_id,
                v_prod.id,
                'return_in',
                ROUND(p_quantity::numeric, 2),
                v_item.unit_cost,
                'sales_return',
                v_return_id,
                v_prod.current_stock,
                v_next_stock,
                format('مرتجع مبيعات سليم من فاتورة %s (%s)', v_invoice.invoice_number, COALESCE(NULLIF(trim(p_reason), ''), 'مرتجع')),
                v_user_id,
                NULL
            );
        END IF;
    ELSIF NOT p_is_sellable THEN
        INSERT INTO public.damaged_items (
            shop_id, product_id, product_name, quantity, unit_cost, total_loss, reason, notes, damage_date, created_by, created_by_name
        ) VALUES (
            v_shop_id, v_item.product_id, v_item.product_name,
            ROUND(p_quantity::numeric, 2), v_item.unit_cost,
            ROUND((p_quantity * v_item.unit_cost)::numeric, 2),
            'مرتجع تالف من فاتورة #' || v_invoice.invoice_number,
            p_reason, CURRENT_DATE, v_user_id, COALESCE(v_user_name, 'المستخدم')
        );
    END IF;

    IF p_drawer_session_id IS NOT NULL AND v_normalized_method = 'cash' THEN
        SELECT * INTO v_drawer
        FROM public.drawer_sessions
        WHERE id = p_drawer_session_id AND shop_id = v_shop_id AND status = 'open'
        FOR UPDATE;

        IF FOUND THEN
            v_next_cash_returns := ROUND((v_drawer.cash_returns + p_refund_amount)::numeric, 2);
            v_next_expected := ROUND((
                v_drawer.opening_cash + v_drawer.cash_sales + v_drawer.cash_customer_debt_payments
                - (v_drawer.cash_expenses + v_drawer.cash_supplier_payments + v_next_cash_returns + v_drawer.cash_withdrawals)
            )::numeric, 2);

            UPDATE public.drawer_sessions
            SET cash_returns = v_next_cash_returns,
                expected_cash = v_next_expected
            WHERE id = p_drawer_session_id AND shop_id = v_shop_id;
        END IF;
    END IF;

    INSERT INTO public.audit_logs (
        shop_id, table_name, record_id, action, new_data, changed_by, actor_name, actor_role
    ) VALUES (
        v_shop_id, 'sales_returns', v_return_id, 'RETURN',
        jsonb_build_object(
            'details',
            format('مرتجع %s (%s قطعة) من فاتورة %s بقيمة %s ج.م', v_item.product_name, p_quantity, v_invoice.invoice_number, p_refund_amount)
        ),
        v_user_id, COALESCE(v_user_name, 'المستخدم'), v_user_role
    );

    RETURN jsonb_build_object(
        'return_id', v_return_id,
        'return_number', v_return_number,
        'invoice_status', v_next_status,
        'new_returned_quantity', v_new_returned,
        'created_by_name', COALESCE(v_user_name, 'المستخدم')
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- 5d. Update online order cancellation & 48h auto-cancel & place_online_order to use record_stock_movement
CREATE OR REPLACE FUNCTION public.admin_update_online_order_status(
    p_order_id UUID,
    p_new_status TEXT
)
RETURNS JSONB AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_shop_id UUID;
    v_role TEXT;
    v_actor_name TEXT;
    v_order RECORD;
    v_item RECORD;
    v_prod RECORD;
    v_target_status TEXT := lower(trim(COALESCE(p_new_status, '')));
    v_allowed BOOLEAN := false;
    v_next_stock NUMERIC(12,2);
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'يجب تسجيل الدخول لتحديث حالة الطلب' USING ERRCODE = '42501';
    END IF;

    SELECT shop_id, full_name, CASE WHEN role = 'owner' THEN 'admin' ELSE role END
    INTO v_shop_id, v_actor_name, v_role
    FROM public.profiles
    WHERE id = v_uid AND is_active = true
    LIMIT 1;

    IF v_shop_id IS NULL OR v_role <> 'admin' THEN
        RAISE EXCEPTION 'تغيير حالة الطلبات الأونلاين أو إلغاؤها متاح لمدير النظام (Admin) فقط'
            USING ERRCODE = '42501';
    END IF;

    IF v_target_status NOT IN ('confirmed', 'shipped', 'delivered', 'cancelled') THEN
        RAISE EXCEPTION 'الحالة المطلوبة غير صالحة: %', v_target_status
            USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_order
    FROM public.online_orders
    WHERE id = p_order_id AND shop_id = v_shop_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'الطلب غير موجود' USING ERRCODE = 'P0002';
    END IF;

    IF v_order.status = 'new' AND v_target_status IN ('confirmed', 'cancelled') THEN
        v_allowed := true;
    ELSIF v_order.status = 'confirmed' AND v_target_status IN ('shipped', 'cancelled') THEN
        v_allowed := true;
    ELSIF v_order.status = 'shipped' AND v_target_status IN ('delivered', 'cancelled') THEN
        v_allowed := true;
    ELSE
        v_allowed := false;
    END IF;

    IF NOT v_allowed THEN
        RAISE EXCEPTION 'انتقال حالة غير مسموح به من (%) إلى (%)', v_order.status, v_target_status
            USING ERRCODE = '23514';
    END IF;

    IF v_target_status = 'cancelled' AND v_order.stock_deducted = true THEN
        FOR v_item IN
            SELECT product_id, quantity
            FROM public.online_order_items
            WHERE order_id = v_order.id AND shop_id = v_shop_id
            ORDER BY product_id ASC
        LOOP
            SELECT id, current_stock, cost_price, extra_cost INTO v_prod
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
                    v_item.quantity,
                    ROUND((COALESCE(v_prod.cost_price, 0) + COALESCE(v_prod.extra_cost, 0))::numeric, 2),
                    'online_order',
                    v_order.id,
                    v_prod.current_stock,
                    v_next_stock,
                    format('إلغاء طلب أونلاين #%s وإرجاع المخزون', v_order.order_number),
                    v_uid,
                    v_order.id
                );
            END IF;
        END LOOP;
    END IF;

    UPDATE public.online_orders
    SET status = v_target_status,
        stock_deducted = CASE WHEN v_target_status = 'cancelled' THEN false ELSE stock_deducted END,
        confirmed_at = CASE WHEN v_target_status = 'confirmed' THEN now() ELSE confirmed_at END,
        shipped_at = CASE WHEN v_target_status = 'shipped' THEN now() ELSE shipped_at END,
        delivered_at = CASE WHEN v_target_status = 'delivered' THEN now() ELSE delivered_at END,
        cancelled_at = CASE WHEN v_target_status = 'cancelled' THEN now() ELSE cancelled_at END,
        cancelled_reason = CASE WHEN v_target_status = 'cancelled' THEN COALESCE(cancelled_reason, 'إلغاء بواسطة مدير النظام') ELSE cancelled_reason END,
        status_updated_by = v_uid,
        updated_at = now()
    WHERE id = v_order.id AND shop_id = v_shop_id;

    INSERT INTO public.audit_logs (
        shop_id, table_name, record_id, action, old_data, new_data,
        changed_by, actor_name, actor_role
    ) VALUES (
        v_shop_id,
        'online_orders',
        v_order.id,
        'STATUS_CHANGE',
        jsonb_build_object('status', v_order.status),
        jsonb_build_object(
            'status', v_target_status,
            'order_number', v_order.order_number,
            'details', format('تغيير حالة الطلب %s من %s إلى %s', v_order.order_number, v_order.status, v_target_status)
        ),
        v_uid,
        COALESCE(v_actor_name, 'مدير النظام'),
        'admin'
    );

    RETURN jsonb_build_object(
        'ok', true,
        'order_id', v_order.id,
        'order_number', v_order.order_number,
        'old_status', v_order.status,
        'new_status', v_target_status
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

CREATE OR REPLACE FUNCTION public.auto_cancel_expired_new_orders()
RETURNS JSONB AS $$
DECLARE
    v_order RECORD;
    v_item RECORD;
    v_prod RECORD;
    v_next_stock NUMERIC(12,2);
    v_cancelled_count INTEGER := 0;
    v_cancelled_numbers TEXT[] := ARRAY[]::TEXT[];
BEGIN
    FOR v_order IN
        SELECT *
        FROM public.online_orders
        WHERE status = 'new'
          AND created_at < now() - INTERVAL '48 hours'
        ORDER BY created_at ASC
        FOR UPDATE SKIP LOCKED
    LOOP
        IF v_order.status = 'new' THEN
            IF v_order.stock_deducted = true THEN
                FOR v_item IN
                    SELECT product_id, quantity
                    FROM public.online_order_items
                    WHERE order_id = v_order.id AND shop_id = v_order.shop_id
                    ORDER BY product_id ASC
                LOOP
                    SELECT id, current_stock, cost_price, extra_cost INTO v_prod
                    FROM public.products
                    WHERE id = v_item.product_id AND shop_id = v_order.shop_id
                    FOR UPDATE;

                    IF FOUND THEN
                        v_next_stock := ROUND((v_prod.current_stock + v_item.quantity)::numeric, 2);

                        UPDATE public.products
                        SET current_stock = v_next_stock,
                            updated_at = now()
                        WHERE id = v_prod.id AND shop_id = v_order.shop_id;

                        PERFORM public.record_stock_movement(
                            v_order.shop_id,
                            v_prod.id,
                            'return_in',
                            v_item.quantity,
                            ROUND((COALESCE(v_prod.cost_price, 0) + COALESCE(v_prod.extra_cost, 0))::numeric, 2),
                            'online_order',
                            v_order.id,
                            v_prod.current_stock,
                            v_next_stock,
                            format('إلغاء تلقائي بعد 48 ساعة للطلب #%s', v_order.order_number),
                            NULL,
                            v_order.id
                        );
                    END IF;
                END LOOP;
            END IF;

            UPDATE public.online_orders
            SET status = 'cancelled',
                stock_deducted = false,
                cancelled_at = now(),
                cancelled_reason = 'إلغاء تلقائي لعدم التأكيد خلال 48 ساعة',
                updated_at = now()
            WHERE id = v_order.id AND shop_id = v_order.shop_id;

            INSERT INTO public.audit_logs (
                shop_id, table_name, record_id, action, old_data, new_data,
                changed_by, actor_name, actor_role
            ) VALUES (
                v_order.shop_id,
                'online_orders',
                v_order.id,
                'AUTO_CANCEL_48H',
                jsonb_build_object('status', 'new'),
                jsonb_build_object(
                    'status', 'cancelled',
                    'order_number', v_order.order_number,
                    'details', format('إلغاء تلقائي للطلب %s بعد مرور أكثر من 48 ساعة بدون تأكيد وإرجاع المخزون', v_order.order_number)
                ),
                NULL,
                'النظام التلقائي (pg_cron)',
                'system'
            );

            v_cancelled_count := v_cancelled_count + 1;
            v_cancelled_numbers := array_append(v_cancelled_numbers, v_order.order_number);
        END IF;
    END LOOP;

    RETURN jsonb_build_object(
        'cancelled_count', v_cancelled_count,
        'cancelled_orders', v_cancelled_numbers
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- Update store_api.place_online_order (if store_api schema exists) to route through public.record_stock_movement
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.schemata WHERE schema_name = 'store_api') THEN
        EXECUTE $fn$
        CREATE OR REPLACE FUNCTION store_api.place_online_order(
            p_idempotency_key TEXT,
            p_customer_name TEXT,
            p_customer_phone TEXT,
            p_governorate_id UUID,
            p_address TEXT,
            p_notes TEXT,
            p_items JSONB,
            p_client_ip_hash TEXT
        )
        RETURNS JSONB AS $body$
        DECLARE
            v_shop_id UUID;
            v_is_open BOOLEAN;
            v_unconfigured_govs INTEGER;
            v_idem_key TEXT := trim(COALESCE(p_idempotency_key, ''));
            v_existing_order RECORD;
            v_ip_hash TEXT := COALESCE(NULLIF(trim(p_client_ip_hash), ''), 'unknown');
            v_rl RECORD;
            v_clean_name TEXT := trim(COALESCE(p_customer_name, ''));
            v_clean_phone TEXT;
            v_clean_address TEXT := trim(COALESCE(p_address, ''));
            v_clean_notes TEXT := NULLIF(trim(COALESCE(p_notes, '')), '');
            v_open_orders_count INTEGER;
            v_gov RECORD;
            v_items_count INTEGER;
            v_total_pieces INTEGER := 0;
            v_req RECORD;
            v_prod RECORD;
            v_line_total NUMERIC(12,2);
            v_subtotal NUMERIC(12,2) := 0.00;
            v_total_amount NUMERIC(12,2);
            v_order_id UUID := gen_random_uuid();
            v_order_number TEXT;
            v_attempt INTEGER := 0;
            v_next_stock NUMERIC(12,2);
        BEGIN
            SELECT shop_id INTO v_shop_id FROM store_api.store_config WHERE singleton = true LIMIT 1;
            IF v_shop_id IS NULL THEN
                RAISE EXCEPTION 'المتجر غير مهيأ' USING ERRCODE = 'P0002';
            END IF;

            IF v_idem_key = '' OR char_length(v_idem_key) > 128 THEN
                RAISE EXCEPTION 'مفتاح عدم التكرار (idempotency_key) مطلوب وغير فارغ' USING ERRCODE = '22023';
            END IF;

            SELECT id, order_number INTO v_existing_order
            FROM public.online_orders
            WHERE shop_id = v_shop_id AND idempotency_key = v_idem_key
            LIMIT 1;
            IF FOUND THEN
                RAISE EXCEPTION 'تم إرسال هذا الطلب مسبقاً برقم (%)', v_existing_order.order_number USING ERRCODE = '23505';
            END IF;

            SELECT is_open INTO v_is_open FROM public.store_settings WHERE shop_id = v_shop_id LIMIT 1;
            IF COALESCE(v_is_open, false) = false THEN
                RAISE EXCEPTION 'المتجر مغلق حالياً ولا يستقبل طلبات جديدة' USING ERRCODE = '23514';
            END IF;

            SELECT COUNT(*) INTO v_unconfigured_govs
            FROM public.delivery_governorates
            WHERE shop_id = v_shop_id AND is_active = true AND is_fee_configured = false;
            IF v_unconfigured_govs > 0 THEN
                RAISE EXCEPTION 'أسعار التوصيل غير مكتملة لجميع المحافظات النشطة' USING ERRCODE = '23514';
            END IF;

            DELETE FROM store_api.store_order_rate_limits WHERE window_started_at < now() - INTERVAL '24 hours';

            SELECT * INTO v_rl FROM store_api.store_order_rate_limits WHERE ip_hash = v_ip_hash FOR UPDATE;
            IF NOT FOUND THEN
                INSERT INTO store_api.store_order_rate_limits (ip_hash, window_started_at, attempt_count)
                VALUES (v_ip_hash, now(), 1);
            ELSE
                IF v_rl.window_started_at < now() - INTERVAL '15 minutes' THEN
                    UPDATE store_api.store_order_rate_limits SET window_started_at = now(), attempt_count = 1 WHERE ip_hash = v_ip_hash;
                ELSE
                    IF v_rl.attempt_count >= 10 THEN
                        RAISE EXCEPTION 'تم تجاوز الحد المسموح من المحاولات، يرجى الانتظار قليلاً' USING ERRCODE = '42501';
                    END IF;
                    UPDATE store_api.store_order_rate_limits SET attempt_count = v_rl.attempt_count + 1 WHERE ip_hash = v_ip_hash;
                END IF;
            END IF;

            IF char_length(v_clean_name) < 2 OR char_length(v_clean_name) > 120 THEN
                RAISE EXCEPTION 'اسم العميل يجب أن يكون بين حرفين و120 حرفاً' USING ERRCODE = '22023';
            END IF;
            IF char_length(v_clean_address) < 5 OR char_length(v_clean_address) > 500 THEN
                RAISE EXCEPTION 'العنوان التفصيلي يجب أن يكون بين 5 و500 حرف' USING ERRCODE = '22023';
            END IF;

            v_clean_phone := regexp_replace(COALESCE(p_customer_phone, ''), '[\s\-()]', '', 'g');
            IF v_clean_phone LIKE '+20%' THEN v_clean_phone := '0' || substr(v_clean_phone, 4);
            ELSIF v_clean_phone LIKE '0020%' THEN v_clean_phone := '0' || substr(v_clean_phone, 5);
            ELSIF v_clean_phone ~ '^201[0125][0-9]{8}$' THEN v_clean_phone := '0' || substr(v_clean_phone, 3);
            END IF;
            IF v_clean_phone !~ '^01[0125][0-9]{8}$' THEN
                RAISE EXCEPTION 'رقم الهاتف المصري غير صحيح (يجب أن يبدأ بـ 010 أو 011 أو 012 أو 015 ويتكون من 11 رقماً)' USING ERRCODE = '22023';
            END IF;

            PERFORM pg_advisory_xact_lock(hashtext(v_shop_id::text || ':' || v_clean_phone));

            SELECT COUNT(*) INTO v_open_orders_count
            FROM public.online_orders
            WHERE shop_id = v_shop_id AND customer_phone = v_clean_phone AND status IN ('new', 'confirmed', 'shipped');
            IF v_open_orders_count >= 3 THEN
                RAISE EXCEPTION 'عذراً، لديك بالفعل 3 طلبات مفتوحة قيد التنفيذ بهذا الرقم. لا يمكن إرسال طلب جديد قبل اكتمالها.' USING ERRCODE = '23514';
            END IF;

            SELECT id, name_ar, ROUND(delivery_fee::numeric, 2) AS delivery_fee
            INTO v_gov
            FROM public.delivery_governorates
            WHERE id = p_governorate_id AND shop_id = v_shop_id AND is_active = true AND is_fee_configured = true
            LIMIT 1;
            IF NOT FOUND THEN
                RAISE EXCEPTION 'المحافظة المختارة غير متاحة للتوصيل حالياً' USING ERRCODE = '22023';
            END IF;

            IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
                RAISE EXCEPTION 'قائمة الأصناف غير صالحة' USING ERRCODE = '22023';
            END IF;
            v_items_count := jsonb_array_length(p_items);
            IF v_items_count < 1 OR v_items_count > 15 THEN
                RAISE EXCEPTION 'عدد الأصناف في الطلب يجب أن يكون بين صنف واحد و15 صنفاً كحد أقصى' USING ERRCODE = '23514';
            END IF;

            FOR v_req IN
                SELECT elem, (elem->>'product_id') AS raw_product_id, (elem->>'quantity') AS raw_qty, jsonb_typeof(elem->'quantity') AS qty_type
                FROM jsonb_array_elements(p_items) AS elem
            LOOP
                IF (v_req.elem ? 'price') OR (v_req.elem ? 'unit_price') OR (v_req.elem ? 'line_total') OR (v_req.elem ? 'delivery_fee') OR (v_req.elem ? 'discount') THEN
                    RAISE EXCEPTION 'غير مسموح بإرسال أسعار أو رسوم توصيل من العميل' USING ERRCODE = '22023';
                END IF;
                IF v_req.raw_product_id IS NULL OR v_req.raw_product_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
                    RAISE EXCEPTION 'معرف الصنف غير صالح' USING ERRCODE = '22023';
                END IF;
                IF v_req.qty_type <> 'number' OR v_req.raw_qty IS NULL OR v_req.raw_qty !~ '^[0-9]+$' THEN
                    RAISE EXCEPTION 'الكمية يجب أن تكون عدداً صحيحاً موجباً (بدون كسور)' USING ERRCODE = '22023';
                END IF;
                IF (v_req.raw_qty::integer) < 1 OR (v_req.raw_qty::integer) > 5 THEN
                    RAISE EXCEPTION 'الكمية المسموحة للصنف الواحد من 1 إلى 5 قطع كحد أقصى' USING ERRCODE = '23514';
                END IF;
                v_total_pieces := v_total_pieces + (v_req.raw_qty::integer);
            END LOOP;

            IF v_total_pieces > 20 THEN
                RAISE EXCEPTION 'إجمالي عدد القطع في الطلب الواحد لا يمكن أن يتجاوز 20 قطعة (المطلوب: %)', v_total_pieces USING ERRCODE = '23514';
            END IF;

            IF (SELECT COUNT(DISTINCT (elem->>'product_id')::uuid) FROM jsonb_array_elements(p_items) AS elem) <> v_items_count THEN
                RAISE EXCEPTION 'لا يمكن تكرار نفس الصنف في أكثر من سطر داخل نفس الطلب' USING ERRCODE = '22023';
            END IF;

            LOOP
                v_attempt := v_attempt + 1;
                v_order_number := 'SHF-' || upper(encode(gen_random_bytes(4), 'hex'));
                EXIT WHEN NOT EXISTS (SELECT 1 FROM public.online_orders WHERE shop_id = v_shop_id AND order_number = v_order_number);
                IF v_attempt > 20 THEN
                    RAISE EXCEPTION 'تعذر توليد رقم طلب فريد، يرجى المحاولة مرة أخرى';
                END IF;
            END LOOP;

            FOR v_req IN
                SELECT (elem->>'product_id')::uuid AS product_id, (elem->>'quantity')::integer AS qty
                FROM jsonb_array_elements(p_items) AS elem
                ORDER BY (elem->>'product_id')::uuid ASC
            LOOP
                SELECT p.id, p.name, p.sale_price, p.current_stock, p.is_active, p.deleted_at,
                       p.category_id, p.category_name, sps.is_visible AS store_product_visible,
                       c.name AS cat_table_name, c.is_store_visible AS cat_visible,
                       c.is_store_locked AS cat_locked, c.deleted_at AS cat_deleted_at
                INTO v_prod
                FROM public.products p
                LEFT JOIN public.store_product_settings sps ON sps.product_id = p.id AND sps.shop_id = p.shop_id
                LEFT JOIN public.categories c ON c.id = p.category_id AND c.shop_id = p.shop_id
                WHERE p.id = v_req.product_id AND p.shop_id = v_shop_id
                FOR UPDATE OF p;

                IF NOT FOUND OR v_prod.deleted_at IS NOT NULL OR v_prod.is_active = false
                   OR COALESCE(v_prod.store_product_visible, false) = false
                   OR v_prod.category_id IS NULL OR v_prod.cat_deleted_at IS NOT NULL
                   OR COALESCE(v_prod.cat_visible, false) = false OR COALESCE(v_prod.cat_locked, true) = true
                   OR public.is_keys_category_name(v_prod.cat_table_name)
                   OR public.is_keys_category_name(v_prod.category_name)
                THEN
                    RAISE EXCEPTION 'الصنف المطلوب غير متاح للبيع في المتجر الإلكتروني' USING ERRCODE = '23514';
                END IF;

                IF v_prod.current_stock < v_req.qty OR v_prod.current_stock <= 0 THEN
                    RAISE EXCEPTION 'الكمية المطلوبة من الصنف "%" غير متوفرة حالياً في المخزون', v_prod.name USING ERRCODE = '23514';
                END IF;

                v_line_total := ROUND((v_req.qty::numeric * v_prod.sale_price)::numeric, 2);
                v_subtotal := ROUND((v_subtotal + v_line_total)::numeric, 2);
            END LOOP;

            v_total_amount := ROUND((v_subtotal + v_gov.delivery_fee)::numeric, 2);

            INSERT INTO public.online_orders (
                id, shop_id, order_number, idempotency_key,
                customer_name, customer_phone, governorate_id, governorate_name,
                customer_address, notes, payment_method, status,
                items_count, total_pieces, subtotal, discount, tax_amount,
                delivery_fee, total_amount, stock_deducted, client_ip_hash
            ) VALUES (
                v_order_id, v_shop_id, v_order_number, v_idem_key,
                v_clean_name, v_clean_phone, v_gov.id, v_gov.name_ar,
                v_clean_address, v_clean_notes, 'cod', 'new',
                v_items_count, v_total_pieces, v_subtotal, 0.00, 0.00,
                v_gov.delivery_fee, v_total_amount, true, v_ip_hash
            );

            FOR v_req IN
                SELECT (elem->>'product_id')::uuid AS product_id, (elem->>'quantity')::integer AS qty
                FROM jsonb_array_elements(p_items) AS elem
                ORDER BY (elem->>'product_id')::uuid ASC
            LOOP
                SELECT id, name, sale_price, cost_price, extra_cost, current_stock
                INTO v_prod
                FROM public.products
                WHERE id = v_req.product_id AND shop_id = v_shop_id;

                v_line_total := ROUND((v_req.qty::numeric * v_prod.sale_price)::numeric, 2);
                v_next_stock := ROUND((v_prod.current_stock - v_req.qty)::numeric, 2);

                UPDATE public.products
                SET current_stock = v_next_stock, updated_at = now()
                WHERE id = v_prod.id AND shop_id = v_shop_id;

                INSERT INTO public.online_order_items (
                    shop_id, order_id, product_id, product_name, quantity, unit_price, line_total
                ) VALUES (
                    v_shop_id, v_order_id, v_prod.id, v_prod.name,
                    v_req.qty, ROUND(v_prod.sale_price::numeric, 2), v_line_total
                );

                PERFORM public.record_stock_movement(
                    v_shop_id,
                    v_prod.id,
                    'sale_out',
                    -v_req.qty,
                    ROUND((COALESCE(v_prod.cost_price, 0) + COALESCE(v_prod.extra_cost, 0))::numeric, 2),
                    'online_order',
                    v_order_id,
                    v_prod.current_stock,
                    v_next_stock,
                    format('طلب أونلاين #%s', v_order_number),
                    NULL,
                    v_order_id
                );
            END LOOP;

            RETURN jsonb_build_object(
                'ok', true,
                'order_id', v_order_id,
                'order_number', v_order_number,
                'status', 'new',
                'payment_method', 'cod',
                'customer_name', v_clean_name,
                'customer_phone', v_clean_phone,
                'governorate_name', v_gov.name_ar,
                'customer_address', v_clean_address,
                'items_count', v_items_count,
                'total_pieces', v_total_pieces,
                'subtotal', v_subtotal,
                'delivery_fee', v_gov.delivery_fee,
                'total_amount', v_total_amount,
                'created_at', now()
            );
        END;
        $body$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = store_api, public, extensions, pg_temp;
        $fn$;

        REVOKE ALL ON FUNCTION store_api.place_online_order(TEXT, TEXT, TEXT, UUID, TEXT, TEXT, JSONB, TEXT) FROM PUBLIC, anon, authenticated;
        GRANT EXECUTE ON FUNCTION store_api.place_online_order(TEXT, TEXT, TEXT, UUID, TEXT, TEXT, JSONB, TEXT) TO store_api_role;
    END IF;
END $$;

-- ============================================================================
-- 6. RLS & Least-Privilege Grants for stock_movements and Shared RPCs
-- ============================================================================

ALTER TABLE public.stock_movements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Shop members view stock_movements" ON public.stock_movements;
CREATE POLICY "Shop members view stock_movements"
    ON public.stock_movements FOR SELECT TO authenticated
    USING (
        shop_id = public.get_current_user_shop_id()
        AND (
            public.get_current_user_role() IN ('admin', 'cashier', 'accountant')
            OR public.has_permission('products.view')
            OR public.has_permission('inventory.view')
            OR public.has_permission('reports.view')
            OR public.has_permission('online_orders.view')
        )
    );

-- Direct client INSERT/UPDATE/DELETE remains blocked; all writes go through apply_stock_movement / server RPCs
REVOKE ALL ON TABLE public.stock_movements FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.stock_movements FROM authenticated;
GRANT SELECT ON TABLE public.stock_movements TO authenticated;
GRANT ALL ON TABLE public.stock_movements TO service_role;

-- Internal helper record_stock_movement is NOT directly callable by authenticated or anon
REVOKE EXECUTE ON FUNCTION public.record_stock_movement(UUID, UUID, TEXT, NUMERIC, NUMERIC, TEXT, UUID, NUMERIC, NUMERIC, TEXT, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_stock_movement(UUID, UUID, TEXT, NUMERIC, NUMERIC, TEXT, UUID, NUMERIC, NUMERIC, TEXT, UUID, UUID) TO service_role;

-- Public authenticated shared mutation RPC
REVOKE EXECUTE ON FUNCTION public.apply_stock_movement(UUID, TEXT, NUMERIC, NUMERIC, TEXT, UUID, TEXT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apply_stock_movement(UUID, TEXT, NUMERIC, NUMERIC, TEXT, UUID, TEXT, BOOLEAN) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.adjust_product_stock_delta(UUID, NUMERIC, BOOLEAN) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.adjust_opening_stock_delta(UUID, NUMERIC, NUMERIC) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.process_sale_return(UUID, UUID, NUMERIC, NUMERIC, TEXT, BOOLEAN, TEXT, UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_update_online_order_status(UUID, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.auto_cancel_expired_new_orders() TO service_role;

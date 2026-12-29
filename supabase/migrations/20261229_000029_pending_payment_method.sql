-- =============================================================================
-- Migration 29: Pending Payment Method for Pay-on-Delivery Invoices
-- File: supabase/migrations/20261229_000029_pending_payment_method.sql
-- Idempotent, zero data loss.
-- 1) Widens sales_invoices.payment_method CHECK constraint to allow 'pending'
--    in addition to ('cash', 'wallet', 'instapay', 'credit', 'split').
-- 2) Replaces public.collect_invoice_payment(...) so that collecting a
--    'pending' invoice NEVER modifies customers.current_balance (because a
--    pending delivery invoice creates no customer debt at sale time).
--    Everything else stays identical to Migration 28.
-- Does NOT modify any other table, policy, or function, and does NOT edit
-- migrations 0026, 0027, or 0028.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Widen public.sales_invoices.payment_method CHECK constraint
-- -----------------------------------------------------------------------------
DO $$
DECLARE
    v_con RECORD;
BEGIN
    FOR v_con IN
        SELECT conname
        FROM pg_constraint
        WHERE conrelid = 'public.sales_invoices'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) ILIKE '%payment_method%'
    LOOP
        EXECUTE format('ALTER TABLE public.sales_invoices DROP CONSTRAINT IF EXISTS %I', v_con.conname);
    END LOOP;

    ALTER TABLE public.sales_invoices
        ADD CONSTRAINT chk_sales_invoices_payment_method
        CHECK (payment_method IN ('cash', 'wallet', 'instapay', 'credit', 'split', 'pending'));
END $$;

-- -----------------------------------------------------------------------------
-- 2. RPC: public.collect_invoice_payment(...)
-- Identical to Migration 28 except: do NOT touch customers.current_balance
-- when v_invoice.payment_method = 'pending'.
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

    -- الفاتورة المعلقة (الدفع عند التسليم) لم تُضف مديونية على العميل عند البيع،
    -- لذلك لا نلمس رصيد العميل عند تحصيلها.
    IF COALESCE(v_invoice.payment_method, '') <> 'pending' THEN
        UPDATE public.customers
        SET current_balance = GREATEST(0, ROUND((COALESCE(current_balance, 0) - v_amount)::numeric, 2)),
            updated_at = now()
        WHERE id = v_invoice.customer_id AND shop_id = v_shop_id;
    END IF;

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

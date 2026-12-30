-- =============================================================================
-- Migration 34: Shop Electronic Wallets Foundation (shop_wallets)
-- File: supabase/migrations/20261230_000034_shop_wallets.sql
-- Status: WRITTEN — NOT APPLIED (run manually in Supabase SQL Editor).
-- Idempotent, zero data loss. Does NOT modify migrations 0028–0033.
-- 1) Creates public.shop_wallets with partial unique name index per shop.
-- 2) Enables RLS and grants on public.shop_wallets (SELECT open to shop so
--    cashiers can load the picker; mutations require settings.manage).
-- 3) Adds nullable wallet_id UUID FK (ON DELETE SET NULL) to sales_invoices,
--    invoice_payments, and supplier_payments with partial indexes. No backfill.
-- 4) Replaces public.collect_invoice_payment(...) adding p_wallet_id UUID
--    DEFAULT NULL while preserving every check and behavior from Migration 0030.
-- 5) Replaces public.recompute_drawer_session_totals(UUID) adding
--    wallet_breakdown JSONB while preserving every existing column & arithmetic.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. public.shop_wallets
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.shop_wallets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (char_length(trim(name)) >= 1),
    phone TEXT NULL,
    is_active BOOLEAN NOT NULL DEFAULT true,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS idx_shop_wallets_shop_id
    ON public.shop_wallets (shop_id);

CREATE UNIQUE INDEX IF NOT EXISTS ux_shop_wallets_shop_name_active
    ON public.shop_wallets (shop_id, lower(trim(name)))
    WHERE deleted_at IS NULL;

-- -----------------------------------------------------------------------------
-- 2. Grants & RLS on public.shop_wallets
-- -----------------------------------------------------------------------------
REVOKE ALL ON public.shop_wallets FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.shop_wallets TO authenticated;
GRANT ALL ON public.shop_wallets TO service_role;

ALTER TABLE public.shop_wallets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "shop_wallets_select_policy" ON public.shop_wallets;
CREATE POLICY "shop_wallets_select_policy"
    ON public.shop_wallets
    FOR SELECT
    TO authenticated
    USING (shop_id = public.get_current_user_shop_id());

DROP POLICY IF EXISTS "shop_wallets_insert_policy" ON public.shop_wallets;
CREATE POLICY "shop_wallets_insert_policy"
    ON public.shop_wallets
    FOR INSERT
    TO authenticated
    WITH CHECK (
        shop_id = public.get_current_user_shop_id()
        AND public.has_permission('settings.manage')
    );

DROP POLICY IF EXISTS "shop_wallets_update_policy" ON public.shop_wallets;
CREATE POLICY "shop_wallets_update_policy"
    ON public.shop_wallets
    FOR UPDATE
    TO authenticated
    USING (
        shop_id = public.get_current_user_shop_id()
        AND public.has_permission('settings.manage')
    )
    WITH CHECK (
        shop_id = public.get_current_user_shop_id()
        AND public.has_permission('settings.manage')
    );

DROP POLICY IF EXISTS "shop_wallets_delete_policy" ON public.shop_wallets;
CREATE POLICY "shop_wallets_delete_policy"
    ON public.shop_wallets
    FOR DELETE
    TO authenticated
    USING (
        shop_id = public.get_current_user_shop_id()
        AND public.has_permission('settings.manage')
    );

-- -----------------------------------------------------------------------------
-- 3. Nullable wallet_id columns + partial indexes (NO backfill)
-- -----------------------------------------------------------------------------
ALTER TABLE public.sales_invoices
    ADD COLUMN IF NOT EXISTS wallet_id UUID NULL REFERENCES public.shop_wallets(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_sales_invoices_shop_wallet
    ON public.sales_invoices (shop_id, wallet_id)
    WHERE wallet_id IS NOT NULL;

ALTER TABLE public.invoice_payments
    ADD COLUMN IF NOT EXISTS wallet_id UUID NULL REFERENCES public.shop_wallets(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_invoice_payments_shop_wallet
    ON public.invoice_payments (shop_id, wallet_id)
    WHERE wallet_id IS NOT NULL;

ALTER TABLE public.supplier_payments
    ADD COLUMN IF NOT EXISTS wallet_id UUID NULL REFERENCES public.shop_wallets(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_supplier_payments_shop_wallet
    ON public.supplier_payments (shop_id, wallet_id)
    WHERE wallet_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 4. RPC: public.collect_invoice_payment(...)
-- Identical to Migration 0030 section 5, plus 6th parameter p_wallet_id UUID
-- DEFAULT NULL, validation against shop_wallets, insert into wallet_id, and
-- wallet_id recorded in audit_logs. Never modifies paid_amount or expected_cash.
-- -----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.collect_invoice_payment(UUID, NUMERIC, TEXT, TEXT, UUID);

CREATE OR REPLACE FUNCTION public.collect_invoice_payment(
    p_invoice_id UUID,
    p_amount NUMERIC,
    p_method TEXT,
    p_notes TEXT DEFAULT NULL,
    p_drawer_session_id UUID DEFAULT NULL,
    p_wallet_id UUID DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    v_user_id UUID;
    v_shop_id UUID;
    v_user_name TEXT;
    v_user_role TEXT;
    v_shop_tz TEXT;
    v_business_date DATE;
    v_resolved_session_id UUID;
    v_wallet_id UUID := NULL;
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

    IF p_method NOT IN ('cash', 'wallet', 'instapay', 'card') THEN
        RAISE EXCEPTION 'طريقة الدفع غير مدعومة. المسموح: كاش، محفظة، إنستاباي، فيزا فقط.' USING ERRCODE = '22023';
    END IF;

    IF p_wallet_id IS NOT NULL THEN
        SELECT id INTO v_wallet_id
        FROM public.shop_wallets
        WHERE id = p_wallet_id
          AND shop_id = v_shop_id
          AND deleted_at IS NULL
        LIMIT 1;

        IF v_wallet_id IS NULL THEN
            RAISE EXCEPTION 'المحفظة المختارة غير مسجلة في هذا المحل.' USING ERRCODE = '22023';
        END IF;
    END IF;

    SELECT COALESCE(NULLIF(btrim(timezone), ''), 'Africa/Cairo')
    INTO v_shop_tz
    FROM public.shops
    WHERE id = v_shop_id;

    v_shop_tz := COALESCE(v_shop_tz, 'Africa/Cairo');
    v_business_date := (now() AT TIME ZONE v_shop_tz)::date;

    -- Resolve drawer session: prefer passed open session of this shop, else latest open session, else NULL.
    v_resolved_session_id := NULL;
    IF p_drawer_session_id IS NOT NULL THEN
        SELECT id INTO v_resolved_session_id
        FROM public.drawer_sessions
        WHERE id = p_drawer_session_id
          AND shop_id = v_shop_id
          AND status = 'open'
        LIMIT 1;
    END IF;

    IF v_resolved_session_id IS NULL THEN
        SELECT id INTO v_resolved_session_id
        FROM public.drawer_sessions
        WHERE shop_id = v_shop_id
          AND status = 'open'
        ORDER BY opened_at DESC
        LIMIT 1;
    END IF;

    v_notes := NULLIF(btrim(COALESCE(p_notes, '')), '');

    INSERT INTO public.invoice_payments (
        shop_id, invoice_id, customer_id, amount, method, business_date, drawer_session_id, wallet_id, notes, created_by
    ) VALUES (
        v_shop_id,
        p_invoice_id,
        v_invoice.customer_id,
        v_amount,
        p_method,
        v_business_date,
        v_resolved_session_id,
        v_wallet_id,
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

    IF v_resolved_session_id IS NOT NULL THEN
        PERFORM public.recompute_drawer_session_totals(v_resolved_session_id);
    END IF;

    INSERT INTO public.audit_logs (
        shop_id, table_name, record_id, action, new_data, changed_by, actor_name, actor_role
    ) VALUES (
        v_shop_id, 'sales_invoices', p_invoice_id, 'COLLECT',
        jsonb_build_object(
            'invoice_number', v_invoice.invoice_number,
            'amount', v_amount,
            'method', p_method,
            'wallet_id', v_wallet_id,
            'business_date', v_business_date,
            'drawer_session_id', v_resolved_session_id,
            'remaining_after', v_remaining_after,
            'details', format(
                'تحصيل %s ج.م (%s) على فاتورة #%s بتاريخ %s — المتبقي: %s ج.م',
                v_amount, p_method, v_invoice.invoice_number, v_business_date, v_remaining_after
            )
        ),
        v_user_id, COALESCE(v_user_name, 'المستخدم'), v_user_role
    );

    RETURN jsonb_build_object(
        'ok', true,
        'invoice_number', v_invoice.invoice_number,
        'collected', v_amount,
        'remaining_after', v_remaining_after,
        'business_date', v_business_date,
        'drawer_session_id', v_resolved_session_id
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION public.collect_invoice_payment(UUID, NUMERIC, TEXT, TEXT, UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.collect_invoice_payment(UUID, NUMERIC, TEXT, TEXT, UUID, UUID) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 5. RPC: public.recompute_drawer_session_totals(UUID)
-- Identical to Migration 0030 section 4 in every existing calculation, table
-- update, and return key, plus one new JSONB return key `wallet_breakdown`.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.recompute_drawer_session_totals(
    p_session_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_caller_shop_id UUID;
    v_session RECORD;
    v_shop_tz TEXT;
    v_session_date DATE;
    v_upper_bound TIMESTAMPTZ;
    v_cash_sales NUMERIC(12,2) := 0;
    v_wallet_total NUMERIC(12,2) := 0;
    v_instapay_total NUMERIC(12,2) := 0;
    v_inv_pay_cash NUMERIC(12,2) := 0;
    v_inv_pay_wallet NUMERIC(12,2) := 0;
    v_inv_pay_instapay NUMERIC(12,2) := 0;
    v_inv_pay_card NUMERIC(12,2) := 0;
    v_cash_returns NUMERIC(12,2) := 0;
    v_cash_debt NUMERIC(12,2) := 0;
    v_cash_sup NUMERIC(12,2) := 0;
    v_cash_exp NUMERIC(12,2) := 0;
    v_cash_wth NUMERIC(12,2) := 0;
    v_cash_emp NUMERIC(12,2) := 0;
    v_expected NUMERIC(12,2) := 0;
    v_diff NUMERIC(12,2);
    v_wallet_breakdown JSONB := '[]'::jsonb;
BEGIN
    IF p_session_id IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'error', 'session_id is required');
    END IF;

    SELECT * INTO v_session
    FROM public.drawer_sessions
    WHERE id = p_session_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'error', 'session not found');
    END IF;

    IF v_uid IS NOT NULL THEN
        SELECT shop_id INTO v_caller_shop_id
        FROM public.profiles
        WHERE id = v_uid AND is_active = true
        LIMIT 1;

        IF v_caller_shop_id IS NULL OR v_caller_shop_id <> v_session.shop_id THEN
            RAISE EXCEPTION 'غير مصرح بإعادة حساب جلسة درج لمتجر آخر' USING ERRCODE = '42501';
        END IF;
    END IF;

    SELECT COALESCE(NULLIF(btrim(timezone), ''), 'Africa/Cairo')
    INTO v_shop_tz
    FROM public.shops
    WHERE id = v_session.shop_id;

    v_shop_tz := COALESCE(v_shop_tz, 'Africa/Cairo');
    v_session_date := (v_session.opened_at AT TIME ZONE v_shop_tz)::date;

    -- Upper time bound for legacy movements lacking drawer_session_id so multiple
    -- sessions on the same day never overlap or double-count each other.
    SELECT COALESCE(
        v_session.closed_at,
        (
            SELECT MIN(ds2.opened_at)
            FROM public.drawer_sessions ds2
            WHERE ds2.shop_id = v_session.shop_id
              AND ds2.id <> v_session.id
              AND ds2.opened_at > v_session.opened_at
        ),
        'infinity'::timestamptz
    )
    INTO v_upper_bound;

    -- Sales invoices
    SELECT
        COALESCE(SUM(CASE WHEN payment_method = 'cash' THEN paid_amount ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN payment_method = 'wallet' THEN paid_amount ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN payment_method = 'instapay' THEN paid_amount ELSE 0 END), 0)
    INTO v_cash_sales, v_wallet_total, v_instapay_total
    FROM public.sales_invoices
    WHERE shop_id = v_session.shop_id
      AND deleted_at IS NULL
      AND status <> 'cancelled'
      AND (
          drawer_session_id = v_session.id
          OR (
              drawer_session_id IS NULL
              AND created_at >= v_session.opened_at
              AND created_at < v_upper_bound
          )
      );

    -- Invoice collections (invoice_payments): session-linked OR unlinked on same business_date
    SELECT
        COALESCE(SUM(CASE WHEN method = 'cash' THEN amount ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN method = 'wallet' THEN amount ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN method = 'instapay' THEN amount ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN method = 'card' THEN amount ELSE 0 END), 0)
    INTO v_inv_pay_cash, v_inv_pay_wallet, v_inv_pay_instapay, v_inv_pay_card
    FROM public.invoice_payments
    WHERE shop_id = v_session.shop_id
      AND (
          drawer_session_id = v_session.id
          OR (
              drawer_session_id IS NULL
              AND business_date = v_session_date
          )
      );

    v_wallet_total := v_wallet_total + v_inv_pay_wallet;
    v_instapay_total := v_instapay_total + v_inv_pay_instapay;

    -- Breakdown of wallet_total by wallet_id (sum equals wallet_total exactly).
    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'wallet_id', b.wallet_id,
                'name', b.wallet_name,
                'total', round(b.total_amount::numeric, 2)
            )
            ORDER BY b.wallet_name ASC
        ),
        '[]'::jsonb
    )
    INTO v_wallet_breakdown
    FROM (
        SELECT
            src.wallet_id,
            COALESCE(sw.name, 'غير محدد') AS wallet_name,
            SUM(src.amt) AS total_amount
        FROM (
            SELECT
                si.wallet_id,
                si.paid_amount AS amt
            FROM public.sales_invoices si
            WHERE si.shop_id = v_session.shop_id
              AND si.deleted_at IS NULL
              AND si.status <> 'cancelled'
              AND si.payment_method = 'wallet'
              AND (
                  si.drawer_session_id = v_session.id
                  OR (
                      si.drawer_session_id IS NULL
                      AND si.created_at >= v_session.opened_at
                      AND si.created_at < v_upper_bound
                  )
              )
            UNION ALL
            SELECT
                ip.wallet_id,
                ip.amount AS amt
            FROM public.invoice_payments ip
            WHERE ip.shop_id = v_session.shop_id
              AND ip.method = 'wallet'
              AND (
                  ip.drawer_session_id = v_session.id
                  OR (
                      ip.drawer_session_id IS NULL
                      AND ip.business_date = v_session_date
                  )
              )
        ) src
        LEFT JOIN public.shop_wallets sw
            ON sw.id = src.wallet_id
           AND sw.shop_id = v_session.shop_id
        GROUP BY src.wallet_id, COALESCE(sw.name, 'غير محدد')
        HAVING SUM(src.amt) > 0
    ) b;

    -- Sales returns (cash)
    SELECT COALESCE(SUM(refund_amount), 0)
    INTO v_cash_returns
    FROM public.sales_returns
    WHERE shop_id = v_session.shop_id
      AND refund_method = 'cash'
      AND (
          drawer_session_id = v_session.id
          OR (
              drawer_session_id IS NULL
              AND created_at >= v_session.opened_at
              AND created_at < v_upper_bound
          )
      );

    -- Customer debt payments (cash; stored as negative amount in customer_transactions)
    SELECT COALESCE(SUM(ABS(amount)), 0)
    INTO v_cash_debt
    FROM public.customer_transactions
    WHERE shop_id = v_session.shop_id
      AND transaction_type = 'payment'
      AND payment_method = 'cash'
      AND created_at >= v_session.opened_at
      AND created_at < v_upper_bound;

    -- Supplier payments (cash)
    SELECT COALESCE(SUM(amount), 0)
    INTO v_cash_sup
    FROM public.supplier_payments
    WHERE shop_id = v_session.shop_id
      AND payment_method = 'cash'
      AND (
          drawer_session_id = v_session.id
          OR (
              drawer_session_id IS NULL
              AND created_at >= v_session.opened_at
              AND created_at < v_upper_bound
          )
      );

    -- Expenses (cash only, exclude non-cash salary run accruals)
    SELECT COALESCE(SUM(amount), 0)
    INTO v_cash_exp
    FROM public.expenses
    WHERE shop_id = v_session.shop_id
      AND deleted_at IS NULL
      AND payment_method = 'cash'
      AND COALESCE(is_cash, true) = true
      AND (
          drawer_session_id = v_session.id
          OR (
              drawer_session_id IS NULL
              AND created_at >= v_session.opened_at
              AND created_at < v_upper_bound
          )
      );

    -- Owner withdrawals (cash)
    SELECT COALESCE(SUM(amount), 0)
    INTO v_cash_wth
    FROM public.owner_withdrawals
    WHERE shop_id = v_session.shop_id
      AND deleted_at IS NULL
      AND payment_method = 'cash'
      AND (
          drawer_session_id = v_session.id
          OR (
              drawer_session_id IS NULL
              AND created_at >= v_session.opened_at
              AND created_at < v_upper_bound
          )
      );

    -- Employee cash payouts (advances & salary payments)
    SELECT COALESCE(SUM(amount), 0)
    INTO v_cash_emp
    FROM public.employee_transactions
    WHERE shop_id = v_session.shop_id
      AND type IN ('advance', 'salary_payment', 'expense')
      AND created_at >= v_session.opened_at
      AND created_at < v_upper_bound;

    -- Only cash collections enter expected_cash; card/wallet/instapay NEVER touch it.
    v_expected := round(
        (
            COALESCE(v_session.opening_cash, 0)
            + v_cash_sales
            + v_cash_debt
            + v_inv_pay_cash
            - v_cash_returns
            - v_cash_sup
            - v_cash_exp
            - v_cash_wth
            - v_cash_emp
        )::numeric,
        2
    );

    v_diff := CASE
        WHEN v_session.actual_cash IS NOT NULL THEN round((v_session.actual_cash - v_expected)::numeric, 2)
        ELSE NULL
    END;

    UPDATE public.drawer_sessions
    SET cash_sales = round(v_cash_sales::numeric, 2),
        wallet_total = round(v_wallet_total::numeric, 2),
        instapay_total = round(v_instapay_total::numeric, 2),
        cash_returns = round(v_cash_returns::numeric, 2),
        cash_customer_debt_payments = round(v_cash_debt::numeric, 2),
        cash_supplier_payments = round(v_cash_sup::numeric, 2),
        cash_expenses = round(v_cash_exp::numeric, 2),
        cash_withdrawals = round(v_cash_wth::numeric, 2),
        cash_employee_payments = round(v_cash_emp::numeric, 2),
        expected_cash = v_expected,
        difference = v_diff
    WHERE id = v_session.id;

    RETURN jsonb_build_object(
        'ok', true,
        'session_id', v_session.id,
        'opening_cash', v_session.opening_cash,
        'cash_sales', round(v_cash_sales::numeric, 2),
        'cash_returns', round(v_cash_returns::numeric, 2),
        'cash_customer_debt_payments', round(v_cash_debt::numeric, 2),
        'cash_supplier_payments', round(v_cash_sup::numeric, 2),
        'cash_expenses', round(v_cash_exp::numeric, 2),
        'cash_withdrawals', round(v_cash_wth::numeric, 2),
        'cash_employee_payments', round(v_cash_emp::numeric, 2),
        'wallet_total', round(v_wallet_total::numeric, 2),
        'wallet_breakdown', COALESCE(v_wallet_breakdown, '[]'::jsonb),
        'instapay_total', round(v_instapay_total::numeric, 2),
        'pending_collections_cash', round(v_inv_pay_cash::numeric, 2),
        'pending_collections_wallet', round(v_inv_pay_wallet::numeric, 2),
        'pending_collections_instapay', round(v_inv_pay_instapay::numeric, 2),
        'card_total', round(v_inv_pay_card::numeric, 2),
        'expected_cash', v_expected,
        'actual_cash', v_session.actual_cash,
        'difference', v_diff
    );
END;
$$;

REVOKE ALL ON FUNCTION public.recompute_drawer_session_totals(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.recompute_drawer_session_totals(UUID) TO authenticated, service_role;

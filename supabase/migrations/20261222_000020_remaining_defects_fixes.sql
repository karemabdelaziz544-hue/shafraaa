-- ============================================================================
-- Migration 20: Remaining Defects Fixes (Dec 18 Full Live Test Round)
-- 1. Gap-free atomic sales invoice numbering (BEFORE INSERT trigger + release helper)
-- 2. Non-negative constraints on drawer_sessions (opening_cash >= 0, actual_cash >= 0)
-- 3. Authoritative recomputation of drawer_sessions cached totals via trigger on all 7 movement tables
-- Note: Does NOT modify any existing rows belonging to شفرة or any other shop.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Gap-free atomic sales invoice numbering (INV-YYYY-NNNNN)
-- ----------------------------------------------------------------------------

-- Runs alphabetically AFTER trg_lock_closed_sales_invoices, so closed-period
-- rejections never allocate or burn a number. Any INSERT error rolls back the
-- counter increment automatically inside the same Postgres transaction.
CREATE OR REPLACE FUNCTION public.assign_sales_invoice_number_trigger()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_year INTEGER;
BEGIN
    IF NEW.invoice_number IS NULL OR btrim(NEW.invoice_number) = '' OR upper(btrim(NEW.invoice_number)) = 'AUTO' THEN
        v_year := EXTRACT(YEAR FROM (COALESCE(NEW.created_at, now()) AT TIME ZONE public.get_shop_timezone(NEW.shop_id)))::int;
        NEW.invoice_number := public.next_sales_invoice_number(NEW.shop_id, v_year);
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_zz_assign_sales_invoice_number ON public.sales_invoices;
CREATE TRIGGER trg_zz_assign_sales_invoice_number
    BEFORE INSERT ON public.sales_invoices
    FOR EACH ROW
    EXECUTE FUNCTION public.assign_sales_invoice_number_trigger();

-- Safe release helper when client allocated a number via next_sales_invoice_number
-- and the subsequent INSERT failed before committing. Never decrements if any
-- sales_invoices row uses the number or if a newer number was already allocated.
CREATE OR REPLACE FUNCTION public.release_unused_sales_invoice_number(
    p_shop_id UUID,
    p_invoice_number TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_shop_id UUID;
    v_year INTEGER;
    v_seq INTEGER;
    v_current_seq INTEGER;
BEGIN
    IF p_invoice_number IS NULL OR p_invoice_number !~ '^INV-([0-9]{4})-([0-9]+)$' THEN
        RETURN false;
    END IF;

    IF v_uid IS NOT NULL THEN
        SELECT shop_id
        INTO v_shop_id
        FROM public.profiles
        WHERE id = v_uid AND is_active = true
        LIMIT 1;

        IF v_shop_id IS NULL THEN
            RAISE EXCEPTION 'الحساب غير مرتبط بمتجر نشط' USING ERRCODE = '42501';
        END IF;

        IF p_shop_id IS NOT NULL AND p_shop_id <> v_shop_id THEN
            RAISE EXCEPTION 'غير مصرح بتحرير رقم فاتورة لمتجر آخر' USING ERRCODE = '42501';
        END IF;
    ELSE
        IF p_shop_id IS NULL THEN
            RETURN false;
        END IF;
        v_shop_id := p_shop_id;
    END IF;

    v_year := substring(p_invoice_number FROM '^INV-([0-9]{4})-[0-9]+$')::int;
    v_seq := substring(p_invoice_number FROM '^INV-[0-9]{4}-([0-9]+)$')::int;

    -- Lock the shop/year counter row
    SELECT last_seq
    INTO v_current_seq
    FROM public.shop_invoice_counters
    WHERE shop_id = v_shop_id AND invoice_year = v_year
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN false;
    END IF;

    -- Never release if a row actually persisted with this number
    IF EXISTS (
        SELECT 1
        FROM public.sales_invoices
        WHERE shop_id = v_shop_id AND invoice_number = p_invoice_number
    ) THEN
        RETURN false;
    END IF;

    IF v_current_seq = v_seq THEN
        UPDATE public.shop_invoice_counters
        SET last_seq = GREATEST(0, v_seq - 1),
            updated_at = now()
        WHERE shop_id = v_shop_id AND invoice_year = v_year;
        RETURN true;
    END IF;

    RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION public.release_unused_sales_invoice_number(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.release_unused_sales_invoice_number(UUID, TEXT) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 2. Non-negative balance constraints on drawer_sessions
-- ----------------------------------------------------------------------------

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_drawer_sessions_opening_non_negative'
          AND conrelid = 'public.drawer_sessions'::regclass
    ) THEN
        ALTER TABLE public.drawer_sessions
            ADD CONSTRAINT chk_drawer_sessions_opening_non_negative
            CHECK (opening_cash >= 0) NOT VALID;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_drawer_sessions_actual_non_negative'
          AND conrelid = 'public.drawer_sessions'::regclass
    ) THEN
        ALTER TABLE public.drawer_sessions
            ADD CONSTRAINT chk_drawer_sessions_actual_non_negative
            CHECK (actual_cash IS NULL OR actual_cash >= 0) NOT VALID;
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 3. Authoritative recomputation of drawer_sessions cached totals
-- ----------------------------------------------------------------------------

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
    v_upper_bound TIMESTAMPTZ;
    v_cash_sales NUMERIC(12,2) := 0;
    v_wallet_total NUMERIC(12,2) := 0;
    v_instapay_total NUMERIC(12,2) := 0;
    v_cash_returns NUMERIC(12,2) := 0;
    v_cash_debt NUMERIC(12,2) := 0;
    v_cash_sup NUMERIC(12,2) := 0;
    v_cash_exp NUMERIC(12,2) := 0;
    v_cash_wth NUMERIC(12,2) := 0;
    v_cash_emp NUMERIC(12,2) := 0;
    v_expected NUMERIC(12,2) := 0;
    v_diff NUMERIC(12,2);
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

    v_expected := round(
        (
            COALESCE(v_session.opening_cash, 0)
            + v_cash_sales
            + v_cash_debt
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
        'instapay_total', round(v_instapay_total::numeric, 2),
        'expected_cash', v_expected,
        'actual_cash', v_session.actual_cash,
        'difference', v_diff
    );
END;
$$;

REVOKE ALL ON FUNCTION public.recompute_drawer_session_totals(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.recompute_drawer_session_totals(UUID) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.trg_sync_drawer_session_totals()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_old_session_id UUID;
    v_new_session_id UUID;
    v_shop_id UUID;
    v_ts TIMESTAMPTZ;
    v_found_session_id UUID;
BEGIN
    IF TG_OP IN ('UPDATE', 'DELETE') THEN
        v_old_session_id := (to_jsonb(OLD) ->> 'drawer_session_id')::uuid;
        IF v_old_session_id IS NOT NULL THEN
            PERFORM public.recompute_drawer_session_totals(v_old_session_id);
        ELSE
            v_shop_id := OLD.shop_id;
            v_ts := COALESCE((to_jsonb(OLD) ->> 'created_at')::timestamptz, now());
            SELECT id INTO v_found_session_id
            FROM public.drawer_sessions
            WHERE shop_id = v_shop_id
              AND opened_at <= v_ts
              AND COALESCE(closed_at, 'infinity'::timestamptz) > v_ts
            ORDER BY opened_at DESC
            LIMIT 1;
            IF v_found_session_id IS NOT NULL THEN
                PERFORM public.recompute_drawer_session_totals(v_found_session_id);
            END IF;
        END IF;
    END IF;

    IF TG_OP IN ('INSERT', 'UPDATE') THEN
        v_new_session_id := (to_jsonb(NEW) ->> 'drawer_session_id')::uuid;
        IF v_new_session_id IS NOT NULL THEN
            IF v_new_session_id IS DISTINCT FROM v_old_session_id THEN
                PERFORM public.recompute_drawer_session_totals(v_new_session_id);
            END IF;
        ELSE
            v_shop_id := NEW.shop_id;
            v_ts := COALESCE((to_jsonb(NEW) ->> 'created_at')::timestamptz, now());
            SELECT id INTO v_found_session_id
            FROM public.drawer_sessions
            WHERE shop_id = v_shop_id
              AND opened_at <= v_ts
              AND COALESCE(closed_at, 'infinity'::timestamptz) > v_ts
            ORDER BY opened_at DESC
            LIMIT 1;
            IF v_found_session_id IS NOT NULL AND v_found_session_id IS DISTINCT FROM v_old_session_id THEN
                PERFORM public.recompute_drawer_session_totals(v_found_session_id);
            END IF;
        END IF;
    END IF;

    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_drawer_on_sales_invoices ON public.sales_invoices;
CREATE TRIGGER trg_sync_drawer_on_sales_invoices
    AFTER INSERT OR UPDATE OR DELETE ON public.sales_invoices
    FOR EACH ROW EXECUTE FUNCTION public.trg_sync_drawer_session_totals();

DROP TRIGGER IF EXISTS trg_sync_drawer_on_sales_returns ON public.sales_returns;
CREATE TRIGGER trg_sync_drawer_on_sales_returns
    AFTER INSERT OR UPDATE OR DELETE ON public.sales_returns
    FOR EACH ROW EXECUTE FUNCTION public.trg_sync_drawer_session_totals();

DROP TRIGGER IF EXISTS trg_sync_drawer_on_customer_transactions ON public.customer_transactions;
CREATE TRIGGER trg_sync_drawer_on_customer_transactions
    AFTER INSERT OR UPDATE OR DELETE ON public.customer_transactions
    FOR EACH ROW EXECUTE FUNCTION public.trg_sync_drawer_session_totals();

DROP TRIGGER IF EXISTS trg_sync_drawer_on_supplier_payments ON public.supplier_payments;
CREATE TRIGGER trg_sync_drawer_on_supplier_payments
    AFTER INSERT OR UPDATE OR DELETE ON public.supplier_payments
    FOR EACH ROW EXECUTE FUNCTION public.trg_sync_drawer_session_totals();

DROP TRIGGER IF EXISTS trg_sync_drawer_on_expenses ON public.expenses;
CREATE TRIGGER trg_sync_drawer_on_expenses
    AFTER INSERT OR UPDATE OR DELETE ON public.expenses
    FOR EACH ROW EXECUTE FUNCTION public.trg_sync_drawer_session_totals();

DROP TRIGGER IF EXISTS trg_sync_drawer_on_owner_withdrawals ON public.owner_withdrawals;
CREATE TRIGGER trg_sync_drawer_on_owner_withdrawals
    AFTER INSERT OR UPDATE OR DELETE ON public.owner_withdrawals
    FOR EACH ROW EXECUTE FUNCTION public.trg_sync_drawer_session_totals();

DROP TRIGGER IF EXISTS trg_sync_drawer_on_employee_transactions ON public.employee_transactions;
CREATE TRIGGER trg_sync_drawer_on_employee_transactions
    AFTER INSERT OR UPDATE OR DELETE ON public.employee_transactions
    FOR EACH ROW EXECUTE FUNCTION public.trg_sync_drawer_session_totals();

-- ============================================================================
-- Migration 16: Part 1 Integrity, Non-Cash Gross Payroll, and Server-Side Guards
-- ============================================================================
-- 1) Payroll approval writes GROSS salary as non_cash (is_cash = false) and never touches drawer.
-- 2) Backfill existing active salary-run expense rows to gross salary + non_cash + is_cash = false.
-- 3) Block credit / partial-payment sales without a customer (BEFORE INSERT/UPDATE trigger).
-- 4) Enforce cash cap on owner_withdrawals (server-side trigger) + add UPDATE RLS policy.
-- 5) Enforce POS unit_price > 0 and pos.apply_discount permission for edited price / discount.
-- 6) Enforce at most one open drawer session per shop per calendar day (in shop timezone).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Allow 'non_cash' payment_method on public.expenses
-- ----------------------------------------------------------------------------
ALTER TABLE public.expenses
    DROP CONSTRAINT IF EXISTS expenses_payment_method_check;

ALTER TABLE public.expenses
    ADD CONSTRAINT expenses_payment_method_check
    CHECK (payment_method = ANY (ARRAY['cash'::text, 'wallet'::text, 'instapay'::text, 'bank'::text, 'non_cash'::text]));

-- ----------------------------------------------------------------------------
-- 2. Update approve_monthly_salary_run to post GROSS salary with non_cash / is_cash = false
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.approve_monthly_salary_run(p_month_key text, p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_uid UUID := auth.uid();
    v_shop_id UUID;
    v_actor_name TEXT;
    v_role TEXT;
    v_last_day DATE;
    v_run RECORD;
    v_run_id UUID;
    v_expense_id UUID;
    v_elem JSONB;
    v_emp RECORD;
    v_advances NUMERIC(12,2);
    v_already_paid_amt NUMERIC(12,2);
    v_is_settled BOOLEAN;
    v_settlement_status TEXT;
    v_computed_net NUMERIC(12,2);
    v_default_approved NUMERIC(12,2);
    v_approved_net NUMERIC(12,2);
    v_note TEXT;
    v_total_gross NUMERIC(12,2) := 0.00;
    v_total_advances NUMERIC(12,2) := 0.00;
    v_total_already_paid NUMERIC(12,2) := 0.00;
    v_total_net NUMERIC(12,2) := 0.00;
    v_included_count INTEGER := 0;
    v_already_paid_count INTEGER := 0;
    v_override_map JSONB := '{}'::jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'يجب تسجيل الدخول لاعتماد مرتبات الشهر' USING ERRCODE = '42501';
    END IF;

    SELECT shop_id, full_name, CASE WHEN role = 'owner' THEN 'admin' ELSE role END
    INTO v_shop_id, v_actor_name, v_role
    FROM public.profiles
    WHERE id = v_uid AND is_active = true
    LIMIT 1;

    IF v_shop_id IS NULL OR NOT (v_role = 'admin' OR public.has_permission('closing.manage')) THEN
        RAISE EXCEPTION 'ليس لديك صلاحية اعتماد مرتبات الشهر' USING ERRCODE = '42501';
    END IF;

    IF p_month_key IS NULL OR p_month_key !~ '^\d{4}-\d{2}$' THEN
        RAISE EXCEPTION 'صيغة الشهر غير صالحة (المطلوب YYYY-MM)' USING ERRCODE = '22023';
    END IF;

    IF public.is_month_locked(v_shop_id, p_month_key) THEN
        RAISE EXCEPTION 'شهر (%) مقفل بالفعل؛ مسير المرتبات للقراءة فقط حتى إعادة فتح الشهر.', p_month_key
            USING ERRCODE = '23514';
    END IF;

    v_last_day := (to_date(p_month_key || '-01', 'YYYY-MM-DD') + INTERVAL '1 month - 1 day')::date;

    IF p_items IS NOT NULL AND jsonb_typeof(p_items) = 'array' THEN
        FOR v_elem IN SELECT elem FROM jsonb_array_elements(p_items) AS elem LOOP
            IF (v_elem->>'employee_id') IS NOT NULL THEN
                v_override_map := v_override_map || jsonb_build_object(
                    v_elem->>'employee_id',
                    jsonb_build_object(
                        'approved_net', v_elem->>'approved_net',
                        'note', COALESCE(v_elem->>'note', '')
                    )
                );
            END IF;
        END LOOP;
    END IF;

    INSERT INTO public.monthly_salary_runs (shop_id, month_key, status)
    VALUES (v_shop_id, p_month_key, 'pending')
    ON CONFLICT (shop_id, month_key) DO NOTHING;

    SELECT * INTO v_run
    FROM public.monthly_salary_runs
    WHERE shop_id = v_shop_id AND month_key = p_month_key
    FOR UPDATE;

    v_run_id := v_run.id;
    v_expense_id := v_run.expense_id;

    IF v_expense_id IS NULL THEN
        SELECT id INTO v_expense_id
        FROM public.expenses
        WHERE shop_id = v_shop_id
          AND salary_run_id = v_run_id
          AND deleted_at IS NULL
        LIMIT 1;
    END IF;

    DELETE FROM public.monthly_salary_run_items WHERE run_id = v_run_id;

    FOR v_emp IN
        SELECT e.id, e.name, e.salary, e.active
        FROM public.employees e
        WHERE e.shop_id = v_shop_id
          AND e.deleted_at IS NULL
          AND (
              e.active = true
              OR EXISTS (
                  SELECT 1 FROM public.employee_transactions et
                  WHERE et.shop_id = v_shop_id
                    AND et.employee_id = e.id
                    AND et.type IN ('salary_payment', 'advance')
                    AND to_char(et.date, 'YYYY-MM') = p_month_key
              )
          )
        ORDER BY e.name ASC
    LOOP
        SELECT
            COALESCE(SUM(CASE WHEN type = 'advance' THEN amount ELSE 0 END), 0),
            COALESCE(SUM(CASE WHEN type = 'salary_payment' THEN amount ELSE 0 END), 0)
        INTO v_advances, v_already_paid_amt
        FROM public.employee_transactions
        WHERE shop_id = v_shop_id
          AND employee_id = v_emp.id
          AND to_char(date, 'YYYY-MM') = p_month_key;

        v_advances := ROUND(v_advances::numeric, 2);
        v_already_paid_amt := ROUND(v_already_paid_amt::numeric, 2);
        v_computed_net := ROUND((COALESCE(v_emp.salary, 0) - v_advances - v_already_paid_amt)::numeric, 2);
        v_default_approved := GREATEST(0.00, v_computed_net);
        v_is_settled := (v_computed_net <= 0);
        v_settlement_status := CASE
            WHEN v_computed_net < 0 THEN 'overpaid'
            WHEN v_computed_net = 0 THEN 'settled'
            ELSE 'payable'
        END;

        IF v_override_map ? v_emp.id::text THEN
            v_approved_net := ROUND(
                COALESCE(NULLIF((v_override_map->v_emp.id::text)->>'approved_net', '')::numeric, v_default_approved),
                2
            );
            v_note := trim(COALESCE((v_override_map->v_emp.id::text)->>'note', ''));
        ELSE
            v_approved_net := v_default_approved;
            v_note := '';
        END IF;

        IF v_approved_net < 0 THEN
            RAISE EXCEPTION 'صافي راتب الموظف "%" لا يمكن أن يكون سالباً', v_emp.name USING ERRCODE = '22023';
        END IF;

        IF v_approved_net <> v_default_approved AND char_length(v_note) < 2 THEN
            RAISE EXCEPTION 'يجب إدخال ملاحظة توضح سبب تعديل صافي راتب الموظف "%"', v_emp.name USING ERRCODE = '22023';
        END IF;

        v_total_gross := ROUND((v_total_gross + COALESCE(v_emp.salary, 0))::numeric, 2);
        v_total_advances := ROUND((v_total_advances + v_advances)::numeric, 2);
        v_total_already_paid := ROUND((v_total_already_paid + v_already_paid_amt)::numeric, 2);
        v_total_net := ROUND((v_total_net + v_approved_net)::numeric, 2);
        v_included_count := v_included_count + 1;
        IF v_is_settled THEN
            v_already_paid_count := v_already_paid_count + 1;
        END IF;

        INSERT INTO public.monthly_salary_run_items (
            shop_id, run_id, employee_id, employee_name,
            monthly_salary, advances_amount, computed_net, approved_net,
            already_paid, already_paid_amount, settlement_status, note
        ) VALUES (
            v_shop_id, v_run_id, v_emp.id, v_emp.name,
            ROUND(COALESCE(v_emp.salary, 0)::numeric, 2),
            v_advances,
            v_computed_net,
            v_approved_net,
            v_is_settled,
            v_already_paid_amt,
            v_settlement_status,
            NULLIF(v_note, '')
        );
    END LOOP;

    INSERT INTO public.expense_categories (shop_id, name, cost_type, is_active, sort_order)
    VALUES (v_shop_id, 'مرتبات', 'fixed', true, 40)
    ON CONFLICT (shop_id, name) DO NOTHING;

    PERFORM set_config('app.salary_run_posting', '1', true);

    -- ترحيل قيد استحقاق المرتبات الثابت بإجمالي الراتب (Gross) وغير نقدي (non_cash / is_cash = false)
    -- حتى لا يمس الدرج أو الإقفال اليومي مطلقاً
    IF v_total_gross > 0 THEN
        IF v_expense_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM public.expenses WHERE id = v_expense_id AND shop_id = v_shop_id AND deleted_at IS NULL
        ) THEN
            UPDATE public.expenses
            SET type = 'fixed',
                category = 'مرتبات',
                amount = v_total_gross,
                payment_method = 'non_cash',
                is_cash = false,
                drawer_session_id = NULL,
                expense_date = v_last_day,
                notes = format(
                    'اعتماد مسير مرتبات شهر %s — إجمالي الرواتب %s ج.م (%s موظف، سلف %s ج.م، مدفوع مسبقاً %s ج.م، متبقي %s ج.م)',
                    p_month_key, v_total_gross, v_included_count, v_total_advances, v_total_already_paid, v_total_net
                ),
                salary_run_id = v_run_id,
                salary_run_month = p_month_key
            WHERE id = v_expense_id AND shop_id = v_shop_id;
        ELSE
            v_expense_id := gen_random_uuid();
            INSERT INTO public.expenses (
                id, shop_id, type, category, amount, payment_method, is_cash, expense_date,
                notes, created_by, salary_run_id, salary_run_month
            ) VALUES (
                v_expense_id,
                v_shop_id,
                'fixed',
                'مرتبات',
                v_total_gross,
                'non_cash',
                false,
                v_last_day,
                format(
                    'اعتماد مسير مرتبات شهر %s — إجمالي الرواتب %s ج.م (%s موظف، سلف %s ج.م، مدفوع مسبقاً %s ج.م، متبقي %s ج.م)',
                    p_month_key, v_total_gross, v_included_count, v_total_advances, v_total_already_paid, v_total_net
                ),
                v_uid,
                v_run_id,
                p_month_key
            );
        END IF;
    ELSIF v_expense_id IS NOT NULL THEN
        UPDATE public.expenses
        SET deleted_at = now()
        WHERE id = v_expense_id AND shop_id = v_shop_id;
        v_expense_id := NULL;
    END IF;

    UPDATE public.monthly_salary_runs
    SET status = 'approved',
        total_gross_salary = v_total_gross,
        total_advances = v_total_advances,
        total_already_paid = v_total_already_paid,
        total_net_payable = v_total_net,
        included_count = v_included_count,
        already_paid_count = v_already_paid_count,
        expense_id = v_expense_id,
        approved_at = now(),
        approved_by = v_uid,
        approved_by_name = COALESCE(v_actor_name, 'الإدارة'),
        updated_at = now()
    WHERE id = v_run_id AND shop_id = v_shop_id;

    INSERT INTO public.audit_logs (
        shop_id, table_name, record_id, action, new_data, changed_by, actor_name, actor_role
    ) VALUES (
        v_shop_id, 'monthly_salary_runs', v_run_id, 'APPROVE_SALARY_RUN',
        jsonb_build_object(
            'month_key', p_month_key,
            'total_gross_salary', v_total_gross,
            'total_advances', v_total_advances,
            'total_already_paid', v_total_already_paid,
            'total_net_payable', v_total_net,
            'expense_id', v_expense_id,
            'details', format(
                'اعتماد مسير مرتبات شهر %s: إجمالي الرواتب %s ج.م (سلف %s، مدفوع مسبقاً %s، متبقي %s — %s موظف)',
                p_month_key, v_total_gross, v_total_advances, v_total_already_paid, v_total_net, v_included_count
            )
        ),
        v_uid, COALESCE(v_actor_name, 'الإدارة'), v_role
    );

    RETURN jsonb_build_object(
        'ok', true,
        'run_id', v_run_id,
        'month_key', p_month_key,
        'expense_id', v_expense_id,
        'total_gross_salary', v_total_gross,
        'total_advances', v_total_advances,
        'total_already_paid', v_total_already_paid,
        'total_net_payable', v_total_net,
        'included_count', v_included_count,
        'already_paid_count', v_already_paid_count
    );
END;
$function$;

-- Backfill existing linked salary-run expense rows to GROSS salary + non_cash + is_cash = false
DO $$
BEGIN
    PERFORM set_config('app.salary_run_posting', '1', true);

    UPDATE public.expenses e
    SET amount = CASE
            WHEN COALESCE(r.total_gross_salary, 0) > 0 THEN r.total_gross_salary
            ELSE e.amount
        END,
        payment_method = 'non_cash',
        is_cash = false,
        drawer_session_id = NULL,
        notes = format(
            'اعتماد مسير مرتبات شهر %s — إجمالي الرواتب %s ج.م (%s موظف، سلف %s ج.م، مدفوع مسبقاً %s ج.م، متبقي %s ج.م)',
            r.month_key,
            COALESCE(NULLIF(r.total_gross_salary, 0), e.amount),
            COALESCE(r.included_count, 0),
            COALESCE(r.total_advances, 0),
            COALESCE(r.total_already_paid, 0),
            COALESCE(r.total_net_payable, 0)
        )
    FROM public.monthly_salary_runs r
    WHERE e.salary_run_id = r.id
      AND e.deleted_at IS NULL;
END $$;

-- ----------------------------------------------------------------------------
-- 3. Block credit / partial-payment sales without a registered customer
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_block_anonymous_sale_debt_fn()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
    IF NEW.deleted_at IS NULL
       AND NEW.customer_id IS NULL
       AND (NEW.payment_method = 'credit' OR COALESCE(NEW.remaining_amount, 0) > 0.005)
    THEN
        RAISE EXCEPTION 'لا يمكن تسجيل فاتورة بيع آجل أو بدفعة جزئية بدون اختيار عميل مسجل.'
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_block_anonymous_sale_debt ON public.sales_invoices;
CREATE TRIGGER trg_block_anonymous_sale_debt
    BEFORE INSERT OR UPDATE ON public.sales_invoices
    FOR EACH ROW
    EXECUTE FUNCTION public.trg_block_anonymous_sale_debt_fn();

-- ----------------------------------------------------------------------------
-- 4. Owner withdrawals: allow UPDATE via RLS + enforce cash cap trigger
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "RBAC update owner_withdrawals" ON public.owner_withdrawals;
CREATE POLICY "RBAC update owner_withdrawals"
    ON public.owner_withdrawals
    FOR UPDATE
    USING (
        shop_id = public.get_current_user_shop_id()
        AND (
            public.has_permission('withdrawals.create'::text)
            OR EXISTS (
                SELECT 1 FROM public.profiles p
                WHERE p.id = auth.uid()
                  AND p.role IN ('admin', 'owner')
                  AND p.is_active = true
            )
        )
    )
    WITH CHECK (
        shop_id = public.get_current_user_shop_id()
        AND (
            public.has_permission('withdrawals.create'::text)
            OR EXISTS (
                SELECT 1 FROM public.profiles p
                WHERE p.id = auth.uid()
                  AND p.role IN ('admin', 'owner')
                  AND p.is_active = true
            )
        )
    );

CREATE OR REPLACE FUNCTION public.trg_enforce_withdrawal_cash_cap_fn()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_tz TEXT := 'Africa/Cairo';
    v_day DATE;
    v_opening NUMERIC(14,2) := 0;
    v_cash_sales NUMERIC(14,2) := 0;
    v_cash_debt NUMERIC(14,2) := 0;
    v_cash_shipping NUMERIC(14,2) := 0;
    v_cash_returns NUMERIC(14,2) := 0;
    v_cash_expenses NUMERIC(14,2) := 0;
    v_cash_suppliers NUMERIC(14,2) := 0;
    v_cash_employees NUMERIC(14,2) := 0;
    v_other_withdrawals NUMERIC(14,2) := 0;
    v_available NUMERIC(14,2) := 0;
BEGIN
    IF NEW.deleted_at IS NOT NULL OR NEW.payment_method <> 'cash' THEN
        RETURN NEW;
    END IF;

    SELECT COALESCE(NULLIF(timezone, ''), 'Africa/Cairo')
    INTO v_tz
    FROM public.shops
    WHERE id = NEW.shop_id
    LIMIT 1;

    v_day := COALESCE(NEW.withdrawal_date, (now() AT TIME ZONE v_tz)::date);

    SELECT COALESCE(ds.opening_cash, 0)
    INTO v_opening
    FROM public.drawer_sessions ds
    WHERE ds.shop_id = NEW.shop_id
      AND (ds.opened_at AT TIME ZONE v_tz)::date = v_day
    ORDER BY (ds.status = 'open') DESC, ds.opened_at DESC
    LIMIT 1;

    SELECT COALESCE(SUM(
        CASE
            WHEN si.payment_method = 'cash' THEN COALESCE(si.paid_amount, 0)
            WHEN si.payment_method = 'split' THEN COALESCE((si.payment_breakdown->>'cash')::numeric, 0)
            ELSE 0
        END
    ), 0)
    INTO v_cash_sales
    FROM public.sales_invoices si
    WHERE si.shop_id = NEW.shop_id
      AND si.deleted_at IS NULL
      AND si.status <> 'cancelled'
      AND (si.created_at AT TIME ZONE v_tz)::date = v_day;

    SELECT COALESCE(SUM(ct.amount), 0)
    INTO v_cash_debt
    FROM public.customer_transactions ct
    WHERE ct.shop_id = NEW.shop_id
      AND ct.transaction_type = 'payment'
      AND ct.payment_method = 'cash'
      AND (ct.created_at AT TIME ZONE v_tz)::date = v_day;

    SELECT COALESCE(SUM(ss.amount), 0)
    INTO v_cash_shipping
    FROM public.shipping_settlements ss
    WHERE ss.shop_id = NEW.shop_id
      AND ss.payment_method = 'cash'
      AND ss.settlement_date = v_day;

    SELECT COALESCE(SUM(sr.refund_amount), 0)
    INTO v_cash_returns
    FROM public.sales_returns sr
    WHERE sr.shop_id = NEW.shop_id
      AND sr.refund_method = 'cash'
      AND (sr.created_at AT TIME ZONE v_tz)::date = v_day;

    SELECT COALESCE(SUM(e.amount), 0)
    INTO v_cash_expenses
    FROM public.expenses e
    WHERE e.shop_id = NEW.shop_id
      AND e.deleted_at IS NULL
      AND e.payment_method = 'cash'
      AND COALESCE(e.is_cash, true) = true
      AND e.salary_run_id IS NULL
      AND e.expense_date = v_day;

    SELECT COALESCE(SUM(sp.amount), 0)
    INTO v_cash_suppliers
    FROM public.supplier_payments sp
    WHERE sp.shop_id = NEW.shop_id
      AND sp.payment_method = 'cash'
      AND sp.payment_date = v_day;

    SELECT COALESCE(SUM(et.amount), 0)
    INTO v_cash_employees
    FROM public.employee_transactions et
    WHERE et.shop_id = NEW.shop_id
      AND et.type IN ('advance', 'salary_payment', 'expense')
      AND et.date = v_day;

    SELECT COALESCE(SUM(ow.amount), 0)
    INTO v_other_withdrawals
    FROM public.owner_withdrawals ow
    WHERE ow.shop_id = NEW.shop_id
      AND ow.deleted_at IS NULL
      AND ow.payment_method = 'cash'
      AND ow.withdrawal_date = v_day
      AND ow.id <> COALESCE(NEW.id, '00000000-0000-0000-0000-000000000000'::uuid);

    v_available := ROUND(
        (v_opening + v_cash_sales + v_cash_debt + v_cash_shipping
         - v_cash_returns - v_cash_expenses - v_cash_suppliers
         - v_cash_employees - v_other_withdrawals)::numeric,
        2
    );

    IF NEW.amount > GREATEST(0, v_available) + 0.005 THEN
        RAISE EXCEPTION 'مبلغ المسحوب النقدي (% ج.م) يتجاوز النقدية المتاحة في الدرج لهذا اليوم (% ج.م).',
            ROUND(NEW.amount::numeric, 2),
            GREATEST(0, v_available)
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_withdrawal_cash_cap ON public.owner_withdrawals;
CREATE TRIGGER trg_enforce_withdrawal_cash_cap
    BEFORE INSERT OR UPDATE ON public.owner_withdrawals
    FOR EACH ROW
    EXECUTE FUNCTION public.trg_enforce_withdrawal_cash_cap_fn();

-- ----------------------------------------------------------------------------
-- 5. Enforce POS unit_price > 0 and pos.apply_discount permission for overrides
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_enforce_sale_item_price_guard_fn()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_role TEXT;
    v_catalog_price NUMERIC(12,2);
BEGIN
    IF COALESCE(NEW.unit_price, 0) <= 0 THEN
        RAISE EXCEPTION 'سعر البيع للوحدة في الفاتورة يجب أن يكون أكبر من صفر.'
            USING ERRCODE = '23514';
    END IF;

    IF v_uid IS NOT NULL AND NEW.product_id IS NOT NULL THEN
        SELECT CASE WHEN role = 'owner' THEN 'admin' ELSE role END
        INTO v_role
        FROM public.profiles
        WHERE id = v_uid AND is_active = true
        LIMIT 1;

        IF v_role <> 'admin' AND NOT public.has_permission('pos.apply_discount'::text) THEN
            SELECT sale_price
            INTO v_catalog_price
            FROM public.products
            WHERE id = NEW.product_id
              AND shop_id = NEW.shop_id
            LIMIT 1;

            IF COALESCE(NEW.discount, 0) > 0.005
               OR (v_catalog_price IS NOT NULL AND ABS(NEW.unit_price - v_catalog_price) > 0.009)
            THEN
                RAISE EXCEPTION 'ليس لديك صلاحية تعديل سعر البيع أو تطبيق خصم في نقطة البيع.'
                    USING ERRCODE = '42501';
            END IF;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_sale_item_price_guard ON public.sales_invoice_items;
CREATE TRIGGER trg_enforce_sale_item_price_guard
    BEFORE INSERT OR UPDATE ON public.sales_invoice_items
    FOR EACH ROW
    EXECUTE FUNCTION public.trg_enforce_sale_item_price_guard_fn();

-- ----------------------------------------------------------------------------
-- 6. Enforce at most one open drawer session per shop per calendar day
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_enforce_single_open_drawer_per_day_fn()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
    v_tz TEXT := 'Africa/Cairo';
    v_day DATE;
BEGIN
    IF NEW.status <> 'open' THEN
        RETURN NEW;
    END IF;

    SELECT COALESCE(NULLIF(timezone, ''), 'Africa/Cairo')
    INTO v_tz
    FROM public.shops
    WHERE id = NEW.shop_id
    LIMIT 1;

    v_day := (COALESCE(NEW.opened_at, now()) AT TIME ZONE v_tz)::date;

    IF EXISTS (
        SELECT 1
        FROM public.drawer_sessions ds
        WHERE ds.shop_id = NEW.shop_id
          AND ds.status = 'open'
          AND ds.id <> COALESCE(NEW.id, '00000000-0000-0000-0000-000000000000'::uuid)
          AND (ds.opened_at AT TIME ZONE v_tz)::date = v_day
    ) THEN
        RAISE EXCEPTION 'توجد وردية درج مفتوحة بالفعل لهذا اليوم (%)؛ لا يمكن فتح أكثر من وردية واحدة في نفس اليوم.', v_day
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_single_open_drawer_per_day ON public.drawer_sessions;
CREATE TRIGGER trg_enforce_single_open_drawer_per_day
    BEFORE INSERT OR UPDATE OF status, opened_at ON public.drawer_sessions
    FOR EACH ROW
    EXECUTE FUNCTION public.trg_enforce_single_open_drawer_per_day_fn();

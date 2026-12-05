-- ============================================================================
-- Migration 12: Monthly Salary Run (Idempotent Approval Linked to Expenses),
-- Owner-Only Monthly Close Reopen, and Date-Lock Fix for online_orders,
-- stock_movements, and damaged_items.
--
-- IMPORTANT: Do NOT apply directly to production before review & backup.
-- ============================================================================

-- 1. New Table: public.monthly_salary_runs (1 run per shop per month)
CREATE TABLE IF NOT EXISTS public.monthly_salary_runs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    month_key TEXT NOT NULL CHECK (month_key ~ '^\d{4}-\d{2}$'),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved')),
    total_gross_salary NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    total_advances NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    total_already_paid NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    total_net_payable NUMERIC(12,2) NOT NULL DEFAULT 0.00 CHECK (total_net_payable >= 0),
    included_count INTEGER NOT NULL DEFAULT 0,
    already_paid_count INTEGER NOT NULL DEFAULT 0,
    expense_id UUID REFERENCES public.expenses(id) ON DELETE SET NULL,
    approved_at TIMESTAMPTZ,
    approved_by UUID REFERENCES auth.users(id),
    approved_by_name TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (shop_id, month_key)
);

CREATE INDEX IF NOT EXISTS idx_monthly_salary_runs_shop_month
    ON public.monthly_salary_runs (shop_id, month_key DESC);

-- 2. New Table: public.monthly_salary_run_items (1 row per employee in the run)
CREATE TABLE IF NOT EXISTS public.monthly_salary_run_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    run_id UUID NOT NULL REFERENCES public.monthly_salary_runs(id) ON DELETE CASCADE,
    employee_id UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
    employee_name TEXT NOT NULL,
    monthly_salary NUMERIC(12,2) NOT NULL DEFAULT 0.00 CHECK (monthly_salary >= 0),
    advances_amount NUMERIC(12,2) NOT NULL DEFAULT 0.00 CHECK (advances_amount >= 0),
    computed_net NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    approved_net NUMERIC(12,2) NOT NULL DEFAULT 0.00 CHECK (approved_net >= 0),
    already_paid BOOLEAN NOT NULL DEFAULT false,
    already_paid_amount NUMERIC(12,2) NOT NULL DEFAULT 0.00 CHECK (already_paid_amount >= 0),
    settlement_status TEXT NOT NULL DEFAULT 'payable' CHECK (settlement_status IN ('payable', 'settled', 'overpaid')),
    note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (run_id, employee_id),
    CONSTRAINT chk_salary_run_item_override_note CHECK (
        approved_net = GREATEST(0, computed_net)
        OR char_length(trim(COALESCE(note, ''))) >= 2
    )
);

CREATE INDEX IF NOT EXISTS idx_monthly_salary_run_items_run
    ON public.monthly_salary_run_items (run_id);

-- 3. Add is_cash (defaults to true so existing expenses stay cash) and salary-run
--    linkage columns on public.expenses, enforcing at most ONE salary-run expense per shop/month
ALTER TABLE public.expenses
    ADD COLUMN IF NOT EXISTS is_cash BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS salary_run_id UUID REFERENCES public.monthly_salary_runs(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS salary_run_month TEXT CHECK (salary_run_month IS NULL OR salary_run_month ~ '^\d{4}-\d{2}$');

CREATE UNIQUE INDEX IF NOT EXISTS ux_expenses_salary_run_shop_month
    ON public.expenses (shop_id, salary_run_month)
    WHERE salary_run_id IS NOT NULL AND deleted_at IS NULL;

-- 4. Reopen audit columns on public.monthly_closes (supports reopening a closed month)
ALTER TABLE public.monthly_closes
    ADD COLUMN IF NOT EXISTS reopened_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS reopened_by UUID REFERENCES auth.users(id),
    ADD COLUMN IF NOT EXISTS reopened_by_name TEXT,
    ADD COLUMN IF NOT EXISTS reopen_reason TEXT,
    ADD COLUMN IF NOT EXISTS reopen_history JSONB NOT NULL DEFAULT '[]'::jsonb;

-- Allow updating a reopened monthly_closes row back to closed
DROP POLICY IF EXISTS "Authorized users reclose reopened monthly_closes" ON public.monthly_closes;
CREATE POLICY "Authorized users reclose reopened monthly_closes"
    ON public.monthly_closes FOR UPDATE TO authenticated
    USING (
        shop_id = public.get_current_user_shop_id()
        AND status = 'reopened'
        AND (
            public.get_current_user_role() = 'admin'
            OR public.has_permission('closing.manage')
        )
    )
    WITH CHECK (
        shop_id = public.get_current_user_shop_id()
        AND status = 'closed'
        AND (
            public.get_current_user_role() = 'admin'
            OR public.has_permission('closing.manage')
        )
    );
GRANT UPDATE ON TABLE public.monthly_closes TO authenticated;

-- ============================================================================
-- 5. Fix Date-Lock Gap: Cover online_orders, stock_movements, and damaged_items
--    (plus allow salary-run RPC to post its end-of-month expense while month is open)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.is_month_locked(p_shop_id UUID, p_month_key TEXT)
RETURNS BOOLEAN AS $$
BEGIN
    IF p_shop_id IS NULL OR p_month_key IS NULL THEN
        RETURN false;
    END IF;
    RETURN EXISTS (
        SELECT 1 FROM public.monthly_closes
        WHERE shop_id = p_shop_id
          AND month_key = p_month_key
          AND status = 'closed'
    );
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp;

CREATE OR REPLACE FUNCTION public.enforce_closing_date_lock_trigger()
RETURNS TRIGGER AS $$
DECLARE
    v_col TEXT := TG_ARGV[0];
    v_shop_id UUID;
    v_target_date DATE;
    v_old_date DATE;
    v_is_salary_run_post BOOLEAN := (current_setting('app.salary_run_posting', true) = '1');
BEGIN
    IF TG_OP = 'DELETE' THEN
        v_shop_id := OLD.shop_id;
        EXECUTE format('SELECT ($1).%I::date', v_col) INTO v_target_date USING OLD;
        IF public.is_date_locked(v_shop_id, v_target_date) THEN
            RAISE EXCEPTION 'تاريخ (%) مقفل ضمن إقفال يومي أو شهري معتمد. لا يمكن الحذف؛ يرجى تسجيل قيد تصحيح بتاريخ اليوم.', v_target_date
                USING ERRCODE = '23514';
        END IF;
        RETURN OLD;
    END IF;

    v_shop_id := NEW.shop_id;
    EXECUTE format('SELECT ($1).%I::date', v_col) INTO v_target_date USING NEW;

    -- When approve_monthly_salary_run writes the single end-of-month مرتبات expense,
    -- still enforce monthly lock strictly, but allow posting even if the month's final day was closed.
    IF v_is_salary_run_post AND TG_TABLE_NAME = 'expenses' THEN
        IF public.is_month_locked(v_shop_id, to_char(v_target_date, 'YYYY-MM')) THEN
            RAISE EXCEPTION 'شهر (%) مقفل بالفعل ولا يمكن تعديل اعتماد المرتبات قبل إعادة فتح الشهر.', to_char(v_target_date, 'YYYY-MM')
                USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;

    IF public.is_date_locked(v_shop_id, v_target_date) THEN
        RAISE EXCEPTION 'تاريخ (%) مقفل ضمن إقفال يومي أو شهري معتمد. لا يمكن الإضافة أو التعديل عليه؛ يرجى تسجيل قيد تصحيح بتاريخ اليوم.', v_target_date
            USING ERRCODE = '23514';
    END IF;

    IF TG_OP = 'UPDATE' THEN
        EXECUTE format('SELECT ($1).%I::date', v_col) INTO v_old_date USING OLD;
        IF v_old_date IS DISTINCT FROM v_target_date AND public.is_date_locked(OLD.shop_id, v_old_date) THEN
            RAISE EXCEPTION 'تاريخ (%) الأصلي مقفل ضمن إقفال يومي أو شهري معتمد ولا يمكن نقله أو تعديله.', v_old_date
                USING ERRCODE = '23514';
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- Dedicated trigger for online_orders: blocks edits if created_at or delivered_at falls inside a closed day or month
CREATE OR REPLACE FUNCTION public.enforce_online_orders_date_lock_trigger()
RETURNS TRIGGER AS $$
DECLARE
    v_check_date DATE;
BEGIN
    IF TG_OP = 'DELETE' THEN
        v_check_date := COALESCE(OLD.delivered_at, OLD.created_at)::date;
        IF public.is_date_locked(OLD.shop_id, OLD.created_at::date)
           OR public.is_date_locked(OLD.shop_id, v_check_date) THEN
            RAISE EXCEPTION 'الطلب الأونلاين مؤرخ داخل يوم أو شهر مقفل (%) ولا يمكن حذفه.', v_check_date
                USING ERRCODE = '23514';
        END IF;
        RETURN OLD;
    END IF;

    IF TG_OP = 'UPDATE' AND public.is_date_locked(OLD.shop_id, OLD.created_at::date) THEN
        RAISE EXCEPTION 'تاريخ إنشاء الطلب الأونلاين (%) مقفل ضمن إقفال يومي أو شهري معتمد ولا يمكن تعديله.', OLD.created_at::date
            USING ERRCODE = '23514';
    END IF;

    IF public.is_date_locked(NEW.shop_id, NEW.created_at::date) THEN
        RAISE EXCEPTION 'تاريخ الطلب الأونلاين (%) مقفل ضمن إقفال يومي أو شهري معتمد ولا يمكن تعديله.', NEW.created_at::date
            USING ERRCODE = '23514';
    END IF;

    IF NEW.delivered_at IS NOT NULL AND public.is_date_locked(NEW.shop_id, NEW.delivered_at::date) THEN
        RAISE EXCEPTION 'تاريخ توصيل الطلب الأونلاين (%) مقفل ضمن إقفال يومي أو شهري معتمد ولا يمكن تعديله.', NEW.delivered_at::date
            USING ERRCODE = '23514';
    END IF;

    IF TG_OP = 'UPDATE' AND OLD.delivered_at IS NOT NULL AND public.is_date_locked(OLD.shop_id, OLD.delivered_at::date) THEN
        RAISE EXCEPTION 'تاريخ توصيل الطلب الأونلاين (%) مقفل ضمن إقفال يومي أو شهري معتمد ولا يمكن تعديله.', OLD.delivered_at::date
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- Attach date-lock triggers to online_orders, stock_movements (including damages), and damaged_items
DROP TRIGGER IF EXISTS trg_lock_closed_online_orders ON public.online_orders;
CREATE TRIGGER trg_lock_closed_online_orders
    BEFORE INSERT OR UPDATE OR DELETE ON public.online_orders
    FOR EACH ROW EXECUTE FUNCTION public.enforce_online_orders_date_lock_trigger();

DROP TRIGGER IF EXISTS trg_lock_closed_stock_movements ON public.stock_movements;
CREATE TRIGGER trg_lock_closed_stock_movements
    BEFORE INSERT OR UPDATE OR DELETE ON public.stock_movements
    FOR EACH ROW EXECUTE FUNCTION public.enforce_closing_date_lock_trigger('created_at');

DROP TRIGGER IF EXISTS trg_lock_closed_damaged_items ON public.damaged_items;
CREATE TRIGGER trg_lock_closed_damaged_items
    BEFORE INSERT OR UPDATE OR DELETE ON public.damaged_items
    FOR EACH ROW EXECUTE FUNCTION public.enforce_closing_date_lock_trigger('damage_date');

-- ============================================================================
-- 6. Idempotent Monthly Salary Run Approval RPC
-- ============================================================================
-- Writes/updates ONE monthly_salary_runs row (UNIQUE shop_id, month_key),
-- its monthly_salary_run_items rows, and ONE fixed expense row dated the last
-- day of the month in category 'مرتبات' linked to the run & month.
-- Approving twice or after edits updates the SAME expense row (never duplicates).

CREATE OR REPLACE FUNCTION public.approve_monthly_salary_run(
    p_month_key TEXT,
    p_items JSONB
)
RETURNS JSONB AS $$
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

    -- Read-only once the month is closed
    IF public.is_month_locked(v_shop_id, p_month_key) THEN
        RAISE EXCEPTION 'شهر (%) مقفل بالفعل؛ مسير المرتبات للقراءة فقط حتى إعادة فتح الشهر.', p_month_key
            USING ERRCODE = '23514';
    END IF;

    v_last_day := (to_date(p_month_key || '-01', 'YYYY-MM-DD') + INTERVAL '1 month - 1 day')::date;

    -- Index optional per-employee net overrides and notes sent by UI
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

    -- Lock or upsert the single run header for (shop_id, month_key)
    INSERT INTO public.monthly_salary_runs (shop_id, month_key, status)
    VALUES (v_shop_id, p_month_key, 'pending')
    ON CONFLICT (shop_id, month_key) DO NOTHING;

    SELECT * INTO v_run
    FROM public.monthly_salary_runs
    WHERE shop_id = v_shop_id AND month_key = p_month_key
    FOR UPDATE;

    v_run_id := v_run.id;
    v_expense_id := v_run.expense_id;

    -- Fallback lookup by (shop_id, salary_run_month) to guarantee strict idempotency
    IF v_expense_id IS NULL THEN
        SELECT id INTO v_expense_id
        FROM public.expenses
        WHERE shop_id = v_shop_id
          AND salary_run_id = v_run_id
          AND deleted_at IS NULL
        LIMIT 1;
    END IF;

    DELETE FROM public.monthly_salary_run_items WHERE run_id = v_run_id;

    -- Compute one row per active employee (plus any inactive employee with salary/advance activity this month).
    -- Employees are NEVER excluded from the run; settled/overpaid rows stay visible with approved_net = 0 by default.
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
        -- Signed net still payable = monthly_salary - advances - already_paid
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

    -- Ensure the 'مرتبات' fixed expense category exists for this shop
    INSERT INTO public.expense_categories (shop_id, name, cost_type, is_active, sort_order)
    VALUES (v_shop_id, 'مرتبات', 'fixed', true, 40)
    ON CONFLICT (shop_id, name) DO NOTHING;

    -- Upsert ONE single fixed NON-CASH (is_cash = false) expense row dated the last day of the month
    -- representing the total still payable (never duplicates, never reduces daily drawer expected cash)
    PERFORM set_config('app.salary_run_posting', '1', true);

    IF v_total_net > 0 THEN
        IF v_expense_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM public.expenses WHERE id = v_expense_id AND shop_id = v_shop_id AND deleted_at IS NULL
        ) THEN
            UPDATE public.expenses
            SET type = 'fixed',
                category = 'مرتبات',
                amount = v_total_net,
                is_cash = false,
                expense_date = v_last_day,
                notes = format('اعتماد متبقي مسير مرتبات شهر %s (%s موظف، مدفوع مسبقاً %s ج.م)', p_month_key, v_included_count, v_total_already_paid),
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
                v_total_net,
                'cash',
                false,
                v_last_day,
                format('اعتماد متبقي مسير مرتبات شهر %s (%s موظف، مدفوع مسبقاً %s ج.م)', p_month_key, v_included_count, v_total_already_paid),
                v_uid,
                v_run_id,
                p_month_key
            );
        END IF;
    ELSIF v_expense_id IS NOT NULL THEN
        -- If every employee is already settled/overpaid and total still payable is 0, soft-delete previous linked expense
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
            'total_already_paid', v_total_already_paid,
            'total_net_payable', v_total_net,
            'expense_id', v_expense_id,
            'details', format('اعتماد مسير مرتبات شهر %s: متبقي مستحق %s ج.م + مدفوع مسبقاً %s ج.م (%s موظف)', p_month_key, v_total_net, v_total_already_paid, v_included_count)
        ),
        v_uid, COALESCE(v_actor_name, 'الإدارة'), v_role
    );

    RETURN jsonb_build_object(
        'ok', true,
        'run_id', v_run_id,
        'month_key', p_month_key,
        'expense_id', v_expense_id,
        'total_already_paid', v_total_already_paid,
        'total_net_payable', v_total_net,
        'included_count', v_included_count,
        'already_paid_count', v_already_paid_count
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- ============================================================================
-- 7. Owner-Only Monthly Close Reopen RPC (re-opens month & salary run for edit)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.reopen_monthly_close(
    p_month_key TEXT,
    p_reason TEXT
)
RETURNS JSONB AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_shop_id UUID;
    v_role TEXT;
    v_actor_name TEXT;
    v_reason TEXT := trim(COALESCE(p_reason, ''));
    v_row RECORD;
    v_entry JSONB;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'يجب تسجيل الدخول لإعادة فتح الشهر' USING ERRCODE = '42501';
    END IF;

    SELECT shop_id, full_name, CASE WHEN role = 'owner' THEN 'admin' ELSE role END
    INTO v_shop_id, v_actor_name, v_role
    FROM public.profiles
    WHERE id = v_uid AND is_active = true
    LIMIT 1;

    IF v_shop_id IS NULL OR v_role <> 'admin' THEN
        RAISE EXCEPTION 'إعادة فتح الشهر المغلق متاحة للمالك (Admin) فقط' USING ERRCODE = '42501';
    END IF;

    IF char_length(v_reason) < 3 THEN
        RAISE EXCEPTION 'يجب إدخال سبب واضح لإعادة فتح الشهر المغلق (3 أحرف على الأقل)' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_row
    FROM public.monthly_closes
    WHERE shop_id = v_shop_id AND month_key = p_month_key
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'لا يوجد إقفال شهري مسجل لشهر (%)', p_month_key USING ERRCODE = 'P0002';
    END IF;

    v_entry := jsonb_build_object(
        'reopened_at', now(),
        'reopened_by', v_uid,
        'reopened_by_name', COALESCE(v_actor_name, 'المالك'),
        'reason', v_reason
    );

    UPDATE public.monthly_closes
    SET status = 'reopened',
        reopened_at = now(),
        reopened_by = v_uid,
        reopened_by_name = COALESCE(v_actor_name, 'المالك'),
        reopen_reason = v_reason,
        reopen_history = COALESCE(reopen_history, '[]'::jsonb) || v_entry,
        updated_at = now()
    WHERE id = v_row.id AND shop_id = v_shop_id;

    INSERT INTO public.audit_logs (
        shop_id, table_name, record_id, action, old_data, new_data,
        changed_by, actor_name, actor_role
    ) VALUES (
        v_shop_id, 'monthly_closes', v_row.id, 'REOPEN_MONTH',
        jsonb_build_object('status', v_row.status, 'month_key', p_month_key),
        jsonb_build_object(
            'status', 'reopened',
            'month_key', p_month_key,
            'reason', v_reason,
            'details', format('إعادة فتح شهر %s بواسطة %s — السبب: %s', p_month_key, COALESCE(v_actor_name, 'المالك'), v_reason)
        ),
        v_uid, COALESCE(v_actor_name, 'المالك'), 'admin'
    );

    RETURN jsonb_build_object('ok', true, 'month_key', p_month_key, 'status', 'reopened');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- ============================================================================
-- 8. RLS Policies & Least-Privilege Grants
-- ============================================================================

ALTER TABLE public.monthly_salary_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monthly_salary_run_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Shop members view monthly_salary_runs" ON public.monthly_salary_runs;
CREATE POLICY "Shop members view monthly_salary_runs"
    ON public.monthly_salary_runs FOR SELECT TO authenticated
    USING (
        shop_id = public.get_current_user_shop_id()
        AND (
            public.get_current_user_role() = 'admin'
            OR public.has_permission('closing.view')
            OR public.has_permission('employees.view')
        )
    );

DROP POLICY IF EXISTS "Shop members view monthly_salary_run_items" ON public.monthly_salary_run_items;
CREATE POLICY "Shop members view monthly_salary_run_items"
    ON public.monthly_salary_run_items FOR SELECT TO authenticated
    USING (
        shop_id = public.get_current_user_shop_id()
        AND (
            public.get_current_user_role() = 'admin'
            OR public.has_permission('closing.view')
            OR public.has_permission('employees.view')
        )
    );

-- Writes to monthly_salary_runs & items go strictly through approve_monthly_salary_run RPC
REVOKE ALL ON TABLE public.monthly_salary_runs, public.monthly_salary_run_items FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.monthly_salary_runs, public.monthly_salary_run_items FROM authenticated;
GRANT SELECT ON TABLE public.monthly_salary_runs, public.monthly_salary_run_items TO authenticated;
GRANT ALL ON TABLE public.monthly_salary_runs, public.monthly_salary_run_items TO service_role;

REVOKE EXECUTE ON FUNCTION public.is_month_locked(UUID, TEXT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.approve_monthly_salary_run(TEXT, JSONB) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.reopen_monthly_close(TEXT, TEXT) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.is_month_locked(UUID, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.approve_monthly_salary_run(TEXT, JSONB) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reopen_monthly_close(TEXT, TEXT) TO authenticated, service_role;

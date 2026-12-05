-- ============================================================================
-- Migration 13: Idempotent Salary-Run Schema Catch-Up, Same-Day Reopen & Lock
-- Messaging Fix, Drawer Employee Cash Column, Atomic Product Creation RPC,
-- Per-Shop Unique Barcode Guard, and Strict Stock Ledger Reference Types.
--
-- Safe & non-destructive: uses ADD COLUMN IF NOT EXISTS and CREATE OR REPLACE
-- only. Does NOT drop or rewrite any existing table or business data.
-- IMPORTANT: Review before applying to production.
-- ============================================================================

-- ============================================================================
-- 1. Idempotent Schema Catch-Up for Salary Runs & Expenses (Section A)
-- ============================================================================

ALTER TABLE public.monthly_salary_runs
    ADD COLUMN IF NOT EXISTS total_gross_salary NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    ADD COLUMN IF NOT EXISTS total_advances NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    ADD COLUMN IF NOT EXISTS total_already_paid NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    ADD COLUMN IF NOT EXISTS total_net_payable NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    ADD COLUMN IF NOT EXISTS included_count INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS already_paid_count INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS expense_id UUID REFERENCES public.expenses(id) ON DELETE SET NULL;

ALTER TABLE public.monthly_salary_run_items
    ADD COLUMN IF NOT EXISTS computed_net NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    ADD COLUMN IF NOT EXISTS approved_net NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    ADD COLUMN IF NOT EXISTS already_paid BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS already_paid_amount NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    ADD COLUMN IF NOT EXISTS settlement_status TEXT NOT NULL DEFAULT 'payable',
    ADD COLUMN IF NOT EXISTS note TEXT;

-- Ensure settlement_status, approved_net, and override-note CHECK constraints match latest rules
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.monthly_salary_run_items'::regclass
          AND conname = 'chk_salary_run_item_settlement_status'
    ) THEN
        ALTER TABLE public.monthly_salary_run_items
            ADD CONSTRAINT chk_salary_run_item_settlement_status
            CHECK (settlement_status IN ('payable', 'settled', 'overpaid'));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.monthly_salary_run_items'::regclass
          AND conname = 'chk_salary_run_item_approved_net_nonneg'
    ) THEN
        ALTER TABLE public.monthly_salary_run_items
            ADD CONSTRAINT chk_salary_run_item_approved_net_nonneg
            CHECK (approved_net >= 0);
    END IF;

    ALTER TABLE public.monthly_salary_run_items
        DROP CONSTRAINT IF EXISTS chk_salary_run_item_override_note;

    ALTER TABLE public.monthly_salary_run_items
        ADD CONSTRAINT chk_salary_run_item_override_note CHECK (
            approved_net = GREATEST(0, computed_net)
            OR char_length(trim(COALESCE(note, ''))) >= 2
        );
END $$;

ALTER TABLE public.expenses
    ADD COLUMN IF NOT EXISTS is_cash BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS salary_run_id UUID REFERENCES public.monthly_salary_runs(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS salary_run_month TEXT;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.expenses'::regclass
          AND conname = 'chk_expenses_salary_run_month_fmt'
    ) THEN
        ALTER TABLE public.expenses
            ADD CONSTRAINT chk_expenses_salary_run_month_fmt
            CHECK (salary_run_month IS NULL OR salary_run_month ~ '^\d{4}-\d{2}$');
    END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS ux_expenses_salary_run_shop_month
    ON public.expenses (shop_id, salary_run_month)
    WHERE salary_run_id IS NOT NULL AND deleted_at IS NULL;

-- ============================================================================
-- 2. Drawer Employee Cash Tracking Column (Section D)
-- ============================================================================

ALTER TABLE public.drawer_sessions
    ADD COLUMN IF NOT EXISTS cash_employee_payments NUMERIC(12,2) NOT NULL DEFAULT 0.00;

-- ============================================================================
-- 3. Update Date-Lock Trigger Messages & Today Reopen Permission (Section C)
-- ============================================================================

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
            IF v_target_date = CURRENT_DATE THEN
                RAISE EXCEPTION 'تم إقفال يوم اليوم (%) مسبقاً. أعد فتح اليوم مع تسجيل السبب لاستكمال العمليات على تاريخ اليوم.', v_target_date
                    USING ERRCODE = '23514';
            ELSE
                RAISE EXCEPTION 'تاريخ (%) مقفل ضمن إقفال يومي أو شهري معتمد. لا يمكن الحذف؛ أعد فتح اليوم من حساب المالك أو سجّل قيد تصحيح بتاريخ يوم مفتوح.', v_target_date
                    USING ERRCODE = '23514';
            END IF;
        END IF;
        RETURN OLD;
    END IF;

    v_shop_id := NEW.shop_id;
    EXECUTE format('SELECT ($1).%I::date', v_col) INTO v_target_date USING NEW;

    -- Allow approve_monthly_salary_run to post its single end-of-month non-cash مرتبات expense
    -- while the month is still open, even if the month's final day was closed.
    IF v_is_salary_run_post AND TG_TABLE_NAME = 'expenses' THEN
        IF public.is_month_locked(v_shop_id, to_char(v_target_date, 'YYYY-MM')) THEN
            RAISE EXCEPTION 'شهر (%) مقفل بالفعل ولا يمكن تعديل اعتماد المرتبات قبل إعادة فتح الشهر.', to_char(v_target_date, 'YYYY-MM')
                USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;

    IF public.is_date_locked(v_shop_id, v_target_date) THEN
        IF v_target_date = CURRENT_DATE THEN
            RAISE EXCEPTION 'تم إقفال يوم اليوم (%) مسبقاً. اضغط «إعادة فتح اليوم» مع تسجيل السبب لاستكمال العمل.', v_target_date
                USING ERRCODE = '23514';
        ELSE
            RAISE EXCEPTION 'تاريخ (%) مقفل ضمن إقفال يومي أو شهري معتمد. لا يمكن التعديل عليه؛ أعد فتح اليوم من حساب المالك أو سجّل قيد تصحيح بتاريخ يوم مفتوح.', v_target_date
                USING ERRCODE = '23514';
        END IF;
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

-- Allow reopening TODAY with a logged reason for admin or closing.manage,
-- while keeping historical days (< CURRENT_DATE) strictly admin/owner only.
CREATE OR REPLACE FUNCTION public.reopen_daily_close(
    p_close_date DATE,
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
        RAISE EXCEPTION 'يجب تسجيل الدخول لإعادة فتح اليوم' USING ERRCODE = '42501';
    END IF;

    SELECT shop_id, full_name, CASE WHEN role = 'owner' THEN 'admin' ELSE role END
    INTO v_shop_id, v_actor_name, v_role
    FROM public.profiles
    WHERE id = v_uid AND is_active = true
    LIMIT 1;

    IF v_shop_id IS NULL THEN
        RAISE EXCEPTION 'الحساب غير مرتبط بمتجر نشط' USING ERRCODE = '42501';
    END IF;

    IF p_close_date = CURRENT_DATE THEN
        IF NOT (v_role = 'admin' OR public.has_permission('closing.manage')) THEN
            RAISE EXCEPTION 'ليس لديك صلاحية إعادة فتح يوم اليوم' USING ERRCODE = '42501';
        END IF;
    ELSE
        IF v_role <> 'admin' THEN
            RAISE EXCEPTION 'إعادة فتح يوم تاريخي مغلق متاحة للمالك (Admin) فقط' USING ERRCODE = '42501';
        END IF;
    END IF;

    IF char_length(v_reason) < 3 THEN
        RAISE EXCEPTION 'يجب إدخال سبب واضح لإعادة فتح اليوم (3 أحرف على الأقل)' USING ERRCODE = '22023';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.monthly_closes
        WHERE shop_id = v_shop_id
          AND month_key = to_char(p_close_date, 'YYYY-MM')
          AND status = 'closed'
    ) THEN
        RAISE EXCEPTION 'لا يمكن إعادة فتح يوم (%) لأن شهر (%) مقفل بالكامل.', p_close_date, to_char(p_close_date, 'YYYY-MM')
            USING ERRCODE = '23514';
    END IF;

    SELECT * INTO v_row
    FROM public.daily_closes
    WHERE shop_id = v_shop_id AND close_date = p_close_date
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'لا يوجد إقفال يومي مسجل بتاريخ (%)', p_close_date USING ERRCODE = 'P0002';
    END IF;

    v_entry := jsonb_build_object(
        'reopened_at', now(),
        'reopened_by', v_uid,
        'reopened_by_name', COALESCE(v_actor_name, 'المالك'),
        'reason', v_reason
    );

    UPDATE public.daily_closes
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
        v_shop_id, 'daily_closes', v_row.id, 'REOPEN_DAY',
        jsonb_build_object('status', v_row.status, 'close_date', p_close_date),
        jsonb_build_object(
            'status', 'reopened',
            'close_date', p_close_date,
            'reason', v_reason,
            'details', format('إعادة فتح يوم %s بواسطة %s — السبب: %s', p_close_date, COALESCE(v_actor_name, 'المالك'), v_reason)
        ),
        v_uid, COALESCE(v_actor_name, 'المالك'), v_role
    );

    RETURN jsonb_build_object('ok', true, 'close_date', p_close_date, 'status', 'reopened');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- ============================================================================
-- 4. Refresh approve_monthly_salary_run RPC (Sections A & F)
-- ============================================================================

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
-- 5. Per-Shop Unique Barcode Guard & Atomic Product Creation RPC (Section G)
-- ============================================================================

-- Trigger-based uniqueness guard per shop (blocks any new or updated duplicate
-- barcode with a clear Arabic error without failing if historical duplicates exist).
CREATE OR REPLACE FUNCTION public.enforce_unique_product_barcode_trigger()
RETURNS TRIGGER AS $$
DECLARE
    v_clean_barcode TEXT := lower(btrim(COALESCE(NEW.barcode, '')));
    v_existing_name TEXT;
BEGIN
    IF NEW.deleted_at IS NOT NULL OR v_clean_barcode = '' THEN
        RETURN NEW;
    END IF;

    SELECT name INTO v_existing_name
    FROM public.products
    WHERE shop_id = NEW.shop_id
      AND deleted_at IS NULL
      AND id <> NEW.id
      AND lower(btrim(COALESCE(barcode, ''))) = v_clean_barcode
    LIMIT 1;

    IF FOUND THEN
        RAISE EXCEPTION 'الباركود "%" مستخدم بالفعل للصنف "%". لا يمكن تكرار نفس الباركود داخل المتجر.', btrim(NEW.barcode), v_existing_name
            USING ERRCODE = '23505';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

DROP TRIGGER IF EXISTS trg_enforce_unique_product_barcode ON public.products;
CREATE TRIGGER trg_enforce_unique_product_barcode
    BEFORE INSERT OR UPDATE OF barcode, deleted_at ON public.products
    FOR EACH ROW EXECUTE FUNCTION public.enforce_unique_product_barcode_trigger();

-- Atomic product creation: writes the product row AND its opening_balance stock_movement
-- inside ONE database transaction. If either fails, BOTH roll back (no orphan products).
CREATE OR REPLACE FUNCTION public.create_product_with_opening_stock(
    p_name TEXT,
    p_barcode TEXT DEFAULT NULL,
    p_category_name TEXT DEFAULT 'عام',
    p_cost_price NUMERIC DEFAULT 0,
    p_extra_cost NUMERIC DEFAULT 0,
    p_sale_price NUMERIC DEFAULT 0,
    p_opening_stock NUMERIC DEFAULT 0,
    p_min_stock_alert NUMERIC DEFAULT 5,
    p_unit TEXT DEFAULT 'قطعة'
)
RETURNS JSONB AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_shop_id UUID;
    v_actor_name TEXT;
    v_role TEXT;
    v_prod_id UUID := gen_random_uuid();
    v_name TEXT := btrim(COALESCE(p_name, ''));
    v_barcode TEXT := NULLIF(btrim(COALESCE(p_barcode, '')), '');
    v_opening NUMERIC(12,2) := ROUND(GREATEST(0, COALESCE(p_opening_stock, 0))::numeric, 2);
    v_cost NUMERIC(12,2) := ROUND(GREATEST(0, COALESCE(p_cost_price, 0))::numeric, 2);
    v_extra NUMERIC(12,2) := ROUND(GREATEST(0, COALESCE(p_extra_cost, 0))::numeric, 2);
    v_sale NUMERIC(12,2) := ROUND(GREATEST(0, COALESCE(p_sale_price, 0))::numeric, 2);
    v_min_alert NUMERIC(12,2) := ROUND(GREATEST(0, COALESCE(p_min_stock_alert, 5))::numeric, 2);
    v_unit_cost NUMERIC(12,2) := ROUND((v_cost + v_extra)::numeric, 2);
    v_movement_id UUID := NULL;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'يجب تسجيل الدخول لإضافة صنف جديد' USING ERRCODE = '42501';
    END IF;

    SELECT shop_id, full_name, CASE WHEN role = 'owner' THEN 'admin' ELSE role END
    INTO v_shop_id, v_actor_name, v_role
    FROM public.profiles
    WHERE id = v_uid AND is_active = true
    LIMIT 1;

    IF v_shop_id IS NULL OR NOT (v_role = 'admin' OR public.has_permission('products.create')) THEN
        RAISE EXCEPTION 'ليس لديك صلاحية إضافة أصناف جديدة' USING ERRCODE = '42501';
    END IF;

    IF char_length(v_name) < 1 THEN
        RAISE EXCEPTION 'يجب إدخال اسم الصنف' USING ERRCODE = '22023';
    END IF;

    -- Insert product starting at current_stock = 0, then credit opening_stock through
    -- record_stock_movement in the same transaction so the ledger reconciles from 0.
    INSERT INTO public.products (
        id, shop_id, name, barcode, category_name,
        cost_price, extra_cost, sale_price,
        opening_stock, current_stock, min_stock_alert, unit
    ) VALUES (
        v_prod_id, v_shop_id, v_name, v_barcode, COALESCE(NULLIF(btrim(p_category_name), ''), 'عام'),
        v_cost, v_extra, v_sale,
        v_opening, v_opening, v_min_alert, COALESCE(NULLIF(btrim(p_unit), ''), 'قطعة')
    );

    IF v_opening > 0 THEN
        v_movement_id := public.record_stock_movement(
            v_shop_id,
            v_prod_id,
            'adjustment',
            v_opening,
            v_unit_cost,
            'opening_balance',
            v_prod_id,
            0.00,
            v_opening,
            'رصيد أول المدة عند إنشاء الصنف',
            v_uid,
            NULL
        );
    END IF;

    INSERT INTO public.audit_logs (
        shop_id, table_name, record_id, action, new_data,
        changed_by, actor_name, actor_role
    ) VALUES (
        v_shop_id, 'products', v_prod_id, 'CREATE',
        jsonb_build_object(
            'name', v_name,
            'barcode', v_barcode,
            'opening_stock', v_opening,
            'details', format('إضافة منتج جديد: %s (رصيد افتتاحي %s)', v_name, v_opening)
        ),
        v_uid, COALESCE(v_actor_name, 'الإدارة'), v_role
    );

    RETURN jsonb_build_object(
        'ok', true,
        'product_id', v_prod_id,
        'movement_id', v_movement_id,
        'opening_stock', v_opening,
        'current_stock', v_opening
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- Enforce real document reference types in apply_stock_movement (never default to 'adjustment')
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
    v_ref_type TEXT := NULLIF(btrim(COALESCE(p_reference_type, '')), '');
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

    -- Guarantee every stock movement carries its real document reference type instead of 'adjustment'
    IF v_ref_type IS NULL OR v_ref_type = 'adjustment' THEN
        v_ref_type := CASE p_movement_type
            WHEN 'purchase_in' THEN 'purchase_invoice'
            WHEN 'sale_out' THEN 'sales_invoice'
            WHEN 'return_in' THEN 'sales_return'
            WHEN 'damage' THEN 'damaged_item'
            ELSE 'manual_edit'
        END;
    END IF;

    v_delta := ROUND(p_quantity_delta::numeric, 2);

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
        v_ref_type,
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
        'reference_type', v_ref_type,
        'previous_stock', v_prod.current_stock,
        'delta', v_delta,
        'current_stock', v_next_stock,
        'balance_after', v_next_stock
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- Ensure legacy adjust_product_stock_delta never tags purchase_in/sale_out as 'adjustment'
CREATE OR REPLACE FUNCTION public.adjust_product_stock_delta(
    p_product_id UUID,
    p_delta NUMERIC,
    p_allow_zero_base BOOLEAN DEFAULT false
)
RETURNS JSONB AS $$
BEGIN
    RETURN public.apply_stock_movement(
        p_product_id,
        'adjustment',
        p_delta,
        NULL,
        'manual_edit',
        NULL,
        'تعديل رصيد مباشر',
        p_allow_zero_base
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- Grants for new/updated RPCs
REVOKE EXECUTE ON FUNCTION public.create_product_with_opening_stock(TEXT, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_product_with_opening_stock(TEXT, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC, TEXT) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.approve_monthly_salary_run(TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_monthly_salary_run(TEXT, JSONB) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.reopen_daily_close(DATE, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reopen_daily_close(DATE, TEXT) TO authenticated, service_role;

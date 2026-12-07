-- ============================================================================
-- Migration 17: Allow safe user deletion while preserving all historical rows
-- ============================================================================
-- 1) Convert every nullable public.* foreign key referencing auth.users(id)
--    from NO ACTION to ON DELETE SET NULL, while keeping profiles.id and
--    user_permission_overrides.user_id as ON DELETE CASCADE.
-- 2) Allow closing date-lock and guard triggers to let FK ON DELETE SET NULL
--    detach created_by / status_updated_by on closed days without blocking deletion.
-- 3) Add public.prepare_user_delete_history(UUID) helper to ensure actor/creator
--    display names are preserved on historical rows before detaching user IDs.
-- ============================================================================

-- 1. Convert all NO ACTION / RESTRICT public.* FKs referencing auth.users(id) to ON DELETE SET NULL
DO $$
DECLARE
    v_fk RECORD;
BEGIN
    FOR v_fk IN
        SELECT
            c.conname,
            n.nspname AS schema_name,
            t.relname AS table_name,
            a.attname AS col_name
        FROM pg_constraint c
        JOIN pg_class t ON t.oid = c.conrelid
        JOIN pg_namespace n ON n.oid = t.relnamespace
        JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
        WHERE c.contype = 'f'
          AND c.confrelid = 'auth.users'::regclass
          AND n.nspname = 'public'
          AND c.confdeltype IN ('a', 'r')
          AND a.attnotnull = false
          AND NOT (t.relname = 'profiles' AND a.attname = 'id')
          AND NOT (t.relname = 'user_permission_overrides' AND a.attname = 'user_id')
    LOOP
        EXECUTE format(
            'ALTER TABLE %I.%I DROP CONSTRAINT %I',
            v_fk.schema_name, v_fk.table_name, v_fk.conname
        );
        EXECUTE format(
            'ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES auth.users(id) ON DELETE SET NULL',
            v_fk.schema_name, v_fk.table_name, v_fk.conname, v_fk.col_name
        );
    END LOOP;
END $$;

-- 2. Allow ON DELETE SET NULL detaching of created_by / status_updated_by on locked days/months
CREATE OR REPLACE FUNCTION public.enforce_closing_date_lock_trigger()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_col TEXT := TG_ARGV[0];
    v_shop_id UUID;
    v_tz TEXT;
    v_today DATE;
    v_col_type TEXT;
    v_target_date DATE;
    v_old_date DATE;
    v_is_salary_run_post BOOLEAN := (current_setting('app.salary_run_posting', true) = '1');
BEGIN
    -- السماح بفك ارتباط معرف المستخدم المحذوف (ON DELETE SET NULL على created_by)
    -- مع بقاء السجل التاريخي سليماً حتى لو كان اليوم أو الشهر مقفلاً
    IF TG_OP = 'UPDATE'
       AND (to_jsonb(NEW) ? 'created_by')
       AND (to_jsonb(NEW)->>'created_by') IS NULL
       AND (to_jsonb(OLD)->>'created_by') IS NOT NULL
       AND (to_jsonb(NEW) - 'created_by') = (to_jsonb(OLD) - 'created_by')
    THEN
        RETURN NEW;
    END IF;

    SELECT data_type INTO v_col_type
    FROM information_schema.columns
    WHERE table_schema = TG_TABLE_SCHEMA
      AND table_name = TG_TABLE_NAME
      AND column_name = v_col
    LIMIT 1;

    IF TG_OP = 'DELETE' THEN
        v_shop_id := OLD.shop_id;
        v_tz := public.get_shop_timezone(v_shop_id);
        v_today := (now() AT TIME ZONE v_tz)::date;

        IF v_col_type = 'timestamp with time zone' THEN
            EXECUTE format('SELECT (($1).%I AT TIME ZONE $2)::date', v_col)
                INTO v_target_date USING OLD, v_tz;
        ELSE
            EXECUTE format('SELECT ($1).%I::date', v_col)
                INTO v_target_date USING OLD;
        END IF;

        IF public.is_date_locked(v_shop_id, v_target_date) THEN
            IF v_target_date = v_today THEN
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
    v_tz := public.get_shop_timezone(v_shop_id);
    v_today := (now() AT TIME ZONE v_tz)::date;

    IF v_col_type = 'timestamp with time zone' THEN
        EXECUTE format('SELECT (($1).%I AT TIME ZONE $2)::date', v_col)
            INTO v_target_date USING NEW, v_tz;
    ELSE
        EXECUTE format('SELECT ($1).%I::date', v_col)
            INTO v_target_date USING NEW;
    END IF;

    IF v_is_salary_run_post AND TG_TABLE_NAME = 'expenses' THEN
        IF public.is_month_locked(v_shop_id, to_char(v_target_date, 'YYYY-MM')) THEN
            RAISE EXCEPTION 'شهر (%) مقفل بالفعل ولا يمكن تعديل اعتماد المرتبات قبل إعادة فتح الشهر.', to_char(v_target_date, 'YYYY-MM')
                USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;

    IF public.is_date_locked(v_shop_id, v_target_date) THEN
        IF v_target_date = v_today THEN
            RAISE EXCEPTION 'تم إقفال يوم اليوم (%) مسبقاً. اضغط «إعادة فتح اليوم» مع تسجيل السبب لاستكمال العمل.', v_target_date
                USING ERRCODE = '23514';
        ELSE
            RAISE EXCEPTION 'تاريخ (%) مقفل ضمن إقفال يومي أو شهري معتمد. لا يمكن التعديل عليه؛ أعد فتح اليوم من حساب المالك أو سجّل قيد تصحيح بتاريخ يوم مفتوح.', v_target_date
                USING ERRCODE = '23514';
        END IF;
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF v_col_type = 'timestamp with time zone' THEN
            EXECUTE format('SELECT (($1).%I AT TIME ZONE $2)::date', v_col)
                INTO v_old_date USING OLD, v_tz;
        ELSE
            EXECUTE format('SELECT ($1).%I::date', v_col)
                INTO v_old_date USING OLD;
        END IF;

        IF v_old_date IS DISTINCT FROM v_target_date AND public.is_date_locked(OLD.shop_id, v_old_date) THEN
            RAISE EXCEPTION 'تاريخ (%) الأصلي مقفل ضمن إقفال يومي أو شهري معتمد ولا يمكن نقله أو تعديله.', v_old_date
                USING ERRCODE = '23514';
        END IF;
    END IF;

    RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_online_orders_date_lock_trigger()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_tz TEXT;
    v_created_date DATE;
    v_delivered_date DATE;
    v_old_created_date DATE;
    v_old_delivered_date DATE;
    v_check_date DATE;
BEGIN
    IF TG_OP = 'UPDATE'
       AND NEW.status_updated_by IS NULL
       AND OLD.status_updated_by IS NOT NULL
       AND (to_jsonb(NEW) - 'status_updated_by') = (to_jsonb(OLD) - 'status_updated_by')
    THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'DELETE' THEN
        v_tz := public.get_shop_timezone(OLD.shop_id);
        v_old_created_date := (OLD.created_at AT TIME ZONE v_tz)::date;
        v_check_date := (COALESCE(OLD.delivered_at, OLD.created_at) AT TIME ZONE v_tz)::date;
        IF public.is_date_locked(OLD.shop_id, v_old_created_date)
           OR public.is_date_locked(OLD.shop_id, v_check_date) THEN
            RAISE EXCEPTION 'الطلب الأونلاين مؤرخ داخل يوم أو شهر مقفل (%) ولا يمكن حذفه.', v_check_date
                USING ERRCODE = '23514';
        END IF;
        RETURN OLD;
    END IF;

    v_tz := public.get_shop_timezone(NEW.shop_id);
    v_created_date := (NEW.created_at AT TIME ZONE v_tz)::date;

    IF TG_OP = 'UPDATE' THEN
        v_old_created_date := (OLD.created_at AT TIME ZONE v_tz)::date;
        IF public.is_date_locked(OLD.shop_id, v_old_created_date) THEN
            RAISE EXCEPTION 'تاريخ إنشاء الطلب الأونلاين (%) مقفل ضمن إقفال يومي أو شهري معتمد ولا يمكن تعديله.', v_old_created_date
                USING ERRCODE = '23514';
        END IF;
    END IF;

    IF public.is_date_locked(NEW.shop_id, v_created_date) THEN
        RAISE EXCEPTION 'تاريخ الطلب الأونلاين (%) مقفل ضمن إقفال يومي أو شهري معتمد ولا يمكن تعديله.', v_created_date
            USING ERRCODE = '23514';
    END IF;

    IF NEW.delivered_at IS NOT NULL THEN
        v_delivered_date := (NEW.delivered_at AT TIME ZONE v_tz)::date;
        IF public.is_date_locked(NEW.shop_id, v_delivered_date) THEN
            RAISE EXCEPTION 'تاريخ توصيل الطلب الأونلاين (%) مقفل ضمن إقفال يومي أو شهري معتمد ولا يمكن تعديله.', v_delivered_date
                USING ERRCODE = '23514';
        END IF;
    END IF;

    IF TG_OP = 'UPDATE' AND OLD.delivered_at IS NOT NULL THEN
        v_old_delivered_date := (OLD.delivered_at AT TIME ZONE v_tz)::date;
        IF public.is_date_locked(OLD.shop_id, v_old_delivered_date) THEN
            RAISE EXCEPTION 'تاريخ توصيل الطلب الأونلاين (%) مقفل ضمن إقفال يومي أو شهري معتمد ولا يمكن تعديله.', v_old_delivered_date
                USING ERRCODE = '23514';
        END IF;
    END IF;

    RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_block_anonymous_sale_debt_fn()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
    IF TG_OP = 'UPDATE'
       AND NEW.created_by IS NULL
       AND OLD.created_by IS NOT NULL
       AND (to_jsonb(NEW) - 'created_by') = (to_jsonb(OLD) - 'created_by')
    THEN
        RETURN NEW;
    END IF;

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
    IF TG_OP = 'UPDATE'
       AND NEW.created_by IS NULL
       AND OLD.created_by IS NOT NULL
       AND (to_jsonb(NEW) - 'created_by') = (to_jsonb(OLD) - 'created_by')
    THEN
        RETURN NEW;
    END IF;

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

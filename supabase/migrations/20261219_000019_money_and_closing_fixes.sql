-- ============================================================================
-- Migration 19: Money and Closing Fixes (Part 1 of 3)
-- 1. Atomic unique sales invoice numbering (shop_invoice_counters + RPC + UNIQUE index)
-- 2. Allow closing.manage to reopen any closed day (in an open month) & block monthly close if any day is reopened
-- 3. Clear Arabic closed-period error messages naming the closed month or day
-- 4. Configurable closing variance threshold on shops + variance confirmation/reason columns on daily_closes
-- 5. Hygiene grant for shop_owners to service_role
-- ============================================================================

-- 0. Hygiene: ensure service_role has access to shop_owners (from migration 18)
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'shop_owners'
    ) THEN
        GRANT ALL ON TABLE public.shop_owners TO service_role;
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 1. Atomic, unique sales invoice numbering (INV-YYYY-NNNNN)
-- ----------------------------------------------------------------------------

-- 1a. Safely deduplicate any existing duplicate (shop_id, invoice_number) rows
--     before creating the unique index, keeping the earliest row intact.
DO $$
DECLARE
    v_dup RECORD;
    v_year INT;
    v_next_seq INT;
    v_candidate TEXT;
    v_trigger_exists BOOLEAN;
BEGIN
    SELECT EXISTS (
        SELECT 1
        FROM pg_trigger t
        JOIN pg_class c ON c.oid = t.tgrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relname = 'sales_invoices'
          AND t.tgname = 'trg_lock_closed_sales_invoices'
          AND NOT t.tgisinternal
    ) INTO v_trigger_exists;

    IF v_trigger_exists THEN
        ALTER TABLE public.sales_invoices DISABLE TRIGGER trg_lock_closed_sales_invoices;
    END IF;

    BEGIN
        FOR v_dup IN
            WITH ranked AS (
                SELECT
                    id,
                    shop_id,
                    invoice_number,
                    created_at,
                    ROW_NUMBER() OVER (
                        PARTITION BY shop_id, invoice_number
                        ORDER BY created_at ASC, id ASC
                    ) AS rn
                FROM public.sales_invoices
            )
            SELECT id, shop_id, invoice_number, created_at
            FROM ranked
            WHERE rn > 1
            ORDER BY shop_id, created_at ASC, id ASC
        LOOP
            IF v_dup.invoice_number ~ '^INV-([0-9]{4})-[0-9]+$' THEN
                v_year := substring(v_dup.invoice_number FROM '^INV-([0-9]{4})-[0-9]+$')::int;
            ELSE
                v_year := EXTRACT(YEAR FROM (v_dup.created_at AT TIME ZONE public.get_shop_timezone(v_dup.shop_id)))::int;
            END IF;

            SELECT COALESCE(MAX(substring(si.invoice_number FROM '^INV-[0-9]{4}-([0-9]+)$')::int), 0) + 1
            INTO v_next_seq
            FROM public.sales_invoices si
            WHERE si.shop_id = v_dup.shop_id
              AND si.invoice_number ~ ('^INV-' || v_year::text || '-[0-9]+$');

            LOOP
                v_candidate := 'INV-' || v_year::text || '-' || lpad(v_next_seq::text, 5, '0');
                EXIT WHEN NOT EXISTS (
                    SELECT 1 FROM public.sales_invoices si2
                    WHERE si2.shop_id = v_dup.shop_id
                      AND si2.invoice_number = v_candidate
                );
                v_next_seq := v_next_seq + 1;
            END LOOP;

            UPDATE public.sales_invoices
            SET invoice_number = v_candidate
            WHERE id = v_dup.id
              AND shop_id = v_dup.shop_id;
        END LOOP;
    EXCEPTION WHEN OTHERS THEN
        IF v_trigger_exists THEN
            ALTER TABLE public.sales_invoices ENABLE TRIGGER trg_lock_closed_sales_invoices;
        END IF;
        RAISE;
    END;

    IF v_trigger_exists THEN
        ALTER TABLE public.sales_invoices ENABLE TRIGGER trg_lock_closed_sales_invoices;
    END IF;
END $$;

-- 1b. Per-shop, per-year counter table (row-locked via ON CONFLICT DO UPDATE)
CREATE TABLE IF NOT EXISTS public.shop_invoice_counters (
    shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    invoice_year INTEGER NOT NULL,
    last_seq INTEGER NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (shop_id, invoice_year)
);

ALTER TABLE public.shop_invoice_counters ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Shop members view shop_invoice_counters" ON public.shop_invoice_counters;
CREATE POLICY "Shop members view shop_invoice_counters"
    ON public.shop_invoice_counters FOR SELECT TO authenticated
    USING (shop_id = public.get_my_shop_id());

DROP POLICY IF EXISTS "Shop members insert shop_invoice_counters" ON public.shop_invoice_counters;
CREATE POLICY "Shop members insert shop_invoice_counters"
    ON public.shop_invoice_counters FOR INSERT TO authenticated
    WITH CHECK (shop_id = public.get_my_shop_id());

DROP POLICY IF EXISTS "Shop members update shop_invoice_counters" ON public.shop_invoice_counters;
CREATE POLICY "Shop members update shop_invoice_counters"
    ON public.shop_invoice_counters FOR UPDATE TO authenticated
    USING (shop_id = public.get_my_shop_id())
    WITH CHECK (shop_id = public.get_my_shop_id());

GRANT ALL ON TABLE public.shop_invoice_counters TO authenticated, service_role;

-- 1c. Seed counters from existing sales_invoices max numeric suffix per (shop_id, year)
INSERT INTO public.shop_invoice_counters (shop_id, invoice_year, last_seq, updated_at)
SELECT
    si.shop_id,
    substring(si.invoice_number FROM '^INV-([0-9]{4})-[0-9]+$')::int AS invoice_year,
    MAX(substring(si.invoice_number FROM '^INV-[0-9]{4}-([0-9]+)$')::int) AS last_seq,
    now()
FROM public.sales_invoices si
WHERE si.invoice_number ~ '^INV-[0-9]{4}-[0-9]+$'
GROUP BY si.shop_id, substring(si.invoice_number FROM '^INV-([0-9]{4})-[0-9]+$')::int
ON CONFLICT (shop_id, invoice_year) DO UPDATE SET
    last_seq = GREATEST(public.shop_invoice_counters.last_seq, EXCLUDED.last_seq),
    updated_at = now();

-- 1d. Enforce uniqueness at the database level
CREATE UNIQUE INDEX IF NOT EXISTS uq_sales_invoices_shop_invoice_number
    ON public.sales_invoices (shop_id, invoice_number);

-- 1e. Atomic RPC to allocate next sales invoice number under row lock
CREATE OR REPLACE FUNCTION public.next_sales_invoice_number(
    p_shop_id UUID DEFAULT NULL,
    p_year INTEGER DEFAULT NULL
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_shop_id UUID;
    v_year INTEGER;
    v_seq INTEGER;
BEGIN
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
            RAISE EXCEPTION 'غير مصرح بتوليد رقم فاتورة لمتجر آخر' USING ERRCODE = '42501';
        END IF;
    ELSE
        IF p_shop_id IS NULL THEN
            RAISE EXCEPTION 'يجب تحديد معرف المتجر لتوليد رقم الفاتورة' USING ERRCODE = '22023';
        END IF;
        v_shop_id := p_shop_id;
    END IF;

    v_year := COALESCE(
        p_year,
        EXTRACT(YEAR FROM (now() AT TIME ZONE public.get_shop_timezone(v_shop_id)))::int
    );

    -- Atomic upsert + row lock prevents concurrent duplicate numbers
    INSERT INTO public.shop_invoice_counters (shop_id, invoice_year, last_seq, updated_at)
    VALUES (
        v_shop_id,
        v_year,
        GREATEST(
            1,
            COALESCE((
                SELECT MAX(substring(invoice_number FROM '^INV-[0-9]{4}-([0-9]+)$')::int) + 1
                FROM public.sales_invoices
                WHERE shop_id = v_shop_id
                  AND invoice_number ~ ('^INV-' || v_year::text || '-[0-9]+$')
            ), 1)
        ),
        now()
    )
    ON CONFLICT (shop_id, invoice_year) DO UPDATE SET
        last_seq = GREATEST(
            public.shop_invoice_counters.last_seq,
            COALESCE((
                SELECT MAX(substring(invoice_number FROM '^INV-[0-9]{4}-([0-9]+)$')::int)
                FROM public.sales_invoices
                WHERE shop_id = v_shop_id
                  AND invoice_number ~ ('^INV-' || v_year::text || '-[0-9]+$')
            ), 0)
        ) + 1,
        updated_at = now()
    RETURNING last_seq INTO v_seq;

    RETURN 'INV-' || v_year::text || '-' || lpad(v_seq::text, 5, '0');
END;
$$;

REVOKE ALL ON FUNCTION public.next_sales_invoice_number(UUID, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.next_sales_invoice_number(UUID, INTEGER) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 2. Reopen any closed day with closing.manage + block monthly close if any day is reopened
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.reopen_daily_close(
    p_close_date DATE,
    p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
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

    IF NOT (v_role = 'admin' OR public.has_permission('closing.manage')) THEN
        RAISE EXCEPTION 'ليس لديك صلاحية إعادة فتح الإقفال اليومي (closing.manage)' USING ERRCODE = '42501';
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
        RAISE EXCEPTION 'لا يمكن إعادة فتح يوم (%) لأن شهر (%) مقفل بالكامل ضمن الإقفال الشهري.', p_close_date, to_char(p_close_date, 'YYYY-MM')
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
        'reopened_by_name', COALESCE(v_actor_name, 'المسؤول'),
        'reason', v_reason
    );

    UPDATE public.daily_closes
    SET status = 'reopened',
        reopened_at = now(),
        reopened_by = v_uid,
        reopened_by_name = COALESCE(v_actor_name, 'المسؤول'),
        reopen_reason = v_reason,
        reopen_history = COALESCE(reopen_history, '[]'::jsonb) || v_entry,
        updated_at = now()
    WHERE id = v_row.id AND shop_id = v_shop_id;

    INSERT INTO public.audit_logs (
        shop_id, table_name, record_id, action, old_data, new_data,
        changed_by, actor_name, actor_role
    ) VALUES (
        v_shop_id, 'daily_closes', v_row.id, 'REOPEN_DAY',
        jsonb_build_object(
            'status', v_row.status,
            'close_date', p_close_date,
            'counted_cash', v_row.counted_cash,
            'cash_difference', v_row.cash_difference,
            'note', v_row.note
        ),
        jsonb_build_object(
            'status', 'reopened',
            'close_date', p_close_date,
            'reason', v_reason,
            'reopened_at', now(),
            'reopened_by', v_uid,
            'reopened_by_name', COALESCE(v_actor_name, 'المسؤول'),
            'details', format('إعادة فتح يوم %s بواسطة %s — السبب: %s', p_close_date, COALESCE(v_actor_name, 'المسؤول'), v_reason)
        ),
        v_uid, COALESCE(v_actor_name, 'المسؤول'), v_role
    );

    RETURN jsonb_build_object('ok', true, 'close_date', p_close_date, 'status', 'reopened');
END;
$$;

REVOKE ALL ON FUNCTION public.reopen_daily_close(DATE, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reopen_daily_close(DATE, TEXT) TO authenticated, service_role;

-- Block monthly close while any day inside that month is in 'reopened' status
CREATE OR REPLACE FUNCTION public.enforce_monthly_close_no_reopened_days()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_reopened_list TEXT;
BEGIN
    IF NEW.status = 'closed' THEN
        SELECT string_agg(close_date::text, '، ' ORDER BY close_date)
        INTO v_reopened_list
        FROM public.daily_closes
        WHERE shop_id = NEW.shop_id
          AND to_char(close_date, 'YYYY-MM') = NEW.month_key
          AND status = 'reopened';

        IF v_reopened_list IS NOT NULL THEN
            RAISE EXCEPTION 'لا يمكن إقفال شهر (%) لأن هناك أياماً مُعاد فتحها لم يُعد إقفالها بعد: %', NEW.month_key, v_reopened_list
                USING ERRCODE = '23514';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_monthly_close_no_reopened_days ON public.monthly_closes;
CREATE TRIGGER trg_monthly_close_no_reopened_days
    BEFORE INSERT OR UPDATE ON public.monthly_closes
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_monthly_close_no_reopened_days();

-- ----------------------------------------------------------------------------
-- 3. Clear Arabic closed-period error messages naming the closed month or day
--    (preserves user-delete created_by IS NULL bypass from migration 17)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.enforce_closed_period_lock_trigger()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_col TEXT := TG_ARGV[0];
    v_col_type TEXT;
    v_shop_id UUID;
    v_tz TEXT;
    v_today DATE;
    v_target_date DATE;
    v_old_date DATE;
    v_month_key TEXT;
    v_is_salary_run_post BOOLEAN := COALESCE(current_setting('app.posting_salary_run', true), 'false') = 'true';
BEGIN
    -- Allow user deletion FK ON DELETE SET NULL detach (migration 17)
    IF TG_OP = 'UPDATE'
       AND NEW.created_by IS NULL
       AND OLD.created_by IS NOT NULL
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

        v_month_key := to_char(v_target_date, 'YYYY-MM');
        IF public.is_month_locked(v_shop_id, v_month_key) THEN
            RAISE EXCEPTION 'شهر (%) مقفل ضمن الإقفال الشهري ولا يمكن حذف أو تعديل أي عمليات بتاريخ (%). أعد فتح الشهر أولاً أو سجّل قيد تصحيح في شهر مفتوح.', v_month_key, v_target_date
                USING ERRCODE = '23514';
        END IF;

        IF public.is_date_locked(v_shop_id, v_target_date) THEN
            IF v_target_date = v_today THEN
                RAISE EXCEPTION 'تم إقفال يوم اليوم (%) مسبقاً. أعد فتح اليوم مع تسجيل السبب لاستكمال العمليات على تاريخ اليوم.', v_target_date
                    USING ERRCODE = '23514';
            ELSE
                RAISE EXCEPTION 'يوم (%) مقفل ضمن الإقفال اليومي ولا يمكن الحذف؛ أعد فتح اليوم مع تسجيل السبب أو سجّل قيد تصحيح بتاريخ يوم مفتوح.', v_target_date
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

    v_month_key := to_char(v_target_date, 'YYYY-MM');

    IF v_is_salary_run_post AND TG_TABLE_NAME = 'expenses' THEN
        IF public.is_month_locked(v_shop_id, v_month_key) THEN
            RAISE EXCEPTION 'شهر (%) مقفل بالفعل ضمن الإقفال الشهري ولا يمكن تعديل اعتماد المرتبات قبل إعادة فتح الشهر.', v_month_key
                USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;

    IF public.is_month_locked(v_shop_id, v_month_key) THEN
        RAISE EXCEPTION 'شهر (%) مقفل ضمن الإقفال الشهري ولا يمكن تسجيل أو تعديل أي عمليات بتاريخ (%). أعد فتح الشهر أولاً أو سجّل قيد تصحيح في شهر مفتوح.', v_month_key, v_target_date
            USING ERRCODE = '23514';
    END IF;

    IF public.is_date_locked(v_shop_id, v_target_date) THEN
        IF v_target_date = v_today THEN
            RAISE EXCEPTION 'تم إقفال يوم اليوم (%) مسبقاً. اضغط «إعادة فتح اليوم» مع تسجيل السبب لاستكمال العمل.', v_target_date
                USING ERRCODE = '23514';
        ELSE
            RAISE EXCEPTION 'يوم (%) مقفل ضمن الإقفال اليومي ولا يمكن التعديل عليه؛ أعد فتح اليوم مع تسجيل السبب أو سجّل قيد تصحيح بتاريخ يوم مفتوح.', v_target_date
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

        IF v_old_date IS DISTINCT FROM v_target_date THEN
            IF public.is_month_locked(OLD.shop_id, to_char(v_old_date, 'YYYY-MM')) THEN
                RAISE EXCEPTION 'شهر (%) مقفل ضمن الإقفال الشهري ولا يمكن نقل أو تعديل عملية بتاريخ (%). أعد فتح الشهر أولاً أو سجّل قيد تصحيح في شهر مفتوح.', to_char(v_old_date, 'YYYY-MM'), v_old_date
                    USING ERRCODE = '23514';
            END IF;
            IF public.is_date_locked(OLD.shop_id, v_old_date) THEN
                RAISE EXCEPTION 'يوم (%) الأصلي مقفل ضمن الإقفال اليومي ولا يمكن نقله أو تعديله.', v_old_date
                    USING ERRCODE = '23514';
            END IF;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_online_orders_date_lock_trigger()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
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
        IF public.is_month_locked(OLD.shop_id, to_char(v_old_created_date, 'YYYY-MM')) THEN
            RAISE EXCEPTION 'شهر (%) مقفل ضمن الإقفال الشهري ولا يمكن حذف الطلب الأونلاين بتاريخ (%).', to_char(v_old_created_date, 'YYYY-MM'), v_old_created_date
                USING ERRCODE = '23514';
        END IF;
        IF public.is_month_locked(OLD.shop_id, to_char(v_check_date, 'YYYY-MM')) THEN
            RAISE EXCEPTION 'شهر (%) مقفل ضمن الإقفال الشهري ولا يمكن حذف الطلب الأونلاين بتاريخ (%).', to_char(v_check_date, 'YYYY-MM'), v_check_date
                USING ERRCODE = '23514';
        END IF;
        IF public.is_date_locked(OLD.shop_id, v_old_created_date)
           OR public.is_date_locked(OLD.shop_id, v_check_date) THEN
            RAISE EXCEPTION 'الطلب الأونلاين مؤرخ داخل يوم مقفل (%) ولا يمكن حذفه.', v_check_date
                USING ERRCODE = '23514';
        END IF;
        RETURN OLD;
    END IF;

    v_tz := public.get_shop_timezone(NEW.shop_id);
    v_created_date := (NEW.created_at AT TIME ZONE v_tz)::date;

    IF TG_OP = 'UPDATE' THEN
        v_old_created_date := (OLD.created_at AT TIME ZONE v_tz)::date;
        IF public.is_month_locked(OLD.shop_id, to_char(v_old_created_date, 'YYYY-MM')) THEN
            RAISE EXCEPTION 'شهر (%) مقفل ضمن الإقفال الشهري ولا يمكن تعديل الطلب الأونلاين بتاريخ (%).', to_char(v_old_created_date, 'YYYY-MM'), v_old_created_date
                USING ERRCODE = '23514';
        END IF;
        IF public.is_date_locked(OLD.shop_id, v_old_created_date) THEN
            RAISE EXCEPTION 'تاريخ إنشاء الطلب الأونلاين (%) مقفل ضمن الإقفال اليومي ولا يمكن تعديله.', v_old_created_date
                USING ERRCODE = '23514';
        END IF;
    END IF;

    IF public.is_month_locked(NEW.shop_id, to_char(v_created_date, 'YYYY-MM')) THEN
        RAISE EXCEPTION 'شهر (%) مقفل ضمن الإقفال الشهري ولا يمكن تسجيل أو تعديل الطلب الأونلاين بتاريخ (%).', to_char(v_created_date, 'YYYY-MM'), v_created_date
            USING ERRCODE = '23514';
    END IF;
    IF public.is_date_locked(NEW.shop_id, v_created_date) THEN
        RAISE EXCEPTION 'تاريخ الطلب الأونلاين (%) مقفل ضمن الإقفال اليومي ولا يمكن تعديله.', v_created_date
            USING ERRCODE = '23514';
    END IF;

    IF NEW.delivered_at IS NOT NULL THEN
        v_delivered_date := (NEW.delivered_at AT TIME ZONE v_tz)::date;
        IF public.is_month_locked(NEW.shop_id, to_char(v_delivered_date, 'YYYY-MM')) THEN
            RAISE EXCEPTION 'شهر (%) مقفل ضمن الإقفال الشهري ولا يمكن تسجيل توصيل الطلب الأونلاين بتاريخ (%).', to_char(v_delivered_date, 'YYYY-MM'), v_delivered_date
                USING ERRCODE = '23514';
        END IF;
        IF public.is_date_locked(NEW.shop_id, v_delivered_date) THEN
            RAISE EXCEPTION 'تاريخ توصيل الطلب الأونلاين (%) مقفل ضمن الإقفال اليومي ولا يمكن تعديله.', v_delivered_date
                USING ERRCODE = '23514';
        END IF;
    END IF;

    IF TG_OP = 'UPDATE' AND OLD.delivered_at IS NOT NULL THEN
        v_old_delivered_date := (OLD.delivered_at AT TIME ZONE v_tz)::date;
        IF public.is_month_locked(OLD.shop_id, to_char(v_old_delivered_date, 'YYYY-MM')) THEN
            RAISE EXCEPTION 'شهر (%) مقفل ضمن الإقفال الشهري ولا يمكن تعديل توصيل الطلب الأونلاين بتاريخ (%).', to_char(v_old_delivered_date, 'YYYY-MM'), v_old_delivered_date
                USING ERRCODE = '23514';
        END IF;
        IF public.is_date_locked(OLD.shop_id, v_old_delivered_date) THEN
            RAISE EXCEPTION 'تاريخ توصيل الطلب الأونلاين (%) مقفل ضمن الإقفال اليومي ولا يمكن تعديله.', v_old_delivered_date
                USING ERRCODE = '23514';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. Configurable closing variance threshold + variance reason/confirmation
-- ----------------------------------------------------------------------------

ALTER TABLE public.shops
    ADD COLUMN IF NOT EXISTS closing_variance_threshold NUMERIC(12,2) NOT NULL DEFAULT 100.00;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_shops_closing_variance_threshold_non_negative'
          AND conrelid = 'public.shops'::regclass
    ) THEN
        ALTER TABLE public.shops
            ADD CONSTRAINT chk_shops_closing_variance_threshold_non_negative
            CHECK (closing_variance_threshold >= 0);
    END IF;
END $$;

ALTER TABLE public.daily_closes
    ADD COLUMN IF NOT EXISTS variance_reason TEXT,
    ADD COLUMN IF NOT EXISTS variance_confirmed BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS variance_confirmed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS variance_confirmed_at TIMESTAMPTZ;

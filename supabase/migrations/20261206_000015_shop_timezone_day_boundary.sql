-- ============================================================================
-- Migration 15: Shop Timezone Day-Boundary Fix (Africa/Cairo default)
--
-- Ensures PostgreSQL date-lock triggers and reopen_daily_close evaluate
-- TIMESTAMPTZ columns and "today" in the shop's own timezone (Africa/Cairo by
-- default) instead of UTC CURRENT_DATE.
-- Safe, idempotent, and non-destructive.
-- ============================================================================

ALTER TABLE public.shops
    ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'Africa/Cairo';

UPDATE public.shops
SET timezone = 'Africa/Cairo'
WHERE timezone IS NULL OR btrim(timezone) = '';

CREATE OR REPLACE FUNCTION public.get_shop_timezone(p_shop_id UUID)
RETURNS TEXT AS $$
DECLARE
    v_tz TEXT;
BEGIN
    SELECT NULLIF(btrim(timezone), '')
    INTO v_tz
    FROM public.shops
    WHERE id = p_shop_id
    LIMIT 1;

    RETURN COALESCE(v_tz, 'Africa/Cairo');
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp;

-- Update generic closing date-lock trigger to evaluate TIMESTAMPTZ columns and
-- "today" in the shop's timezone instead of UTC CURRENT_DATE.
CREATE OR REPLACE FUNCTION public.enforce_closing_date_lock_trigger()
RETURNS TRIGGER AS $$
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
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- Update online_orders date-lock trigger to evaluate created_at & delivered_at in shop timezone
CREATE OR REPLACE FUNCTION public.enforce_online_orders_date_lock_trigger()
RETURNS TRIGGER AS $$
DECLARE
    v_tz TEXT;
    v_created_date DATE;
    v_delivered_date DATE;
    v_old_created_date DATE;
    v_old_delivered_date DATE;
    v_check_date DATE;
BEGIN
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
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- Update reopen_daily_close to check "today" in the shop's own timezone
CREATE OR REPLACE FUNCTION public.reopen_daily_close(
    p_close_date DATE,
    p_reason TEXT
)
RETURNS JSONB AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_shop_id UUID;
    v_tz TEXT;
    v_today DATE;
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

    v_tz := public.get_shop_timezone(v_shop_id);
    v_today := (now() AT TIME ZONE v_tz)::date;

    IF p_close_date = v_today THEN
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

REVOKE EXECUTE ON FUNCTION public.get_shop_timezone(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_shop_timezone(UUID) TO authenticated, service_role;

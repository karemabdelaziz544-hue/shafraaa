-- =============================================================================
-- Migration 31: Add kitchen_note column and RPC parameter to delivery orders
-- File: supabase/migrations/20261229_000031_delivery_kitchen_note.sql
-- Idempotent, zero data loss.
-- Adds nullable delivery_orders.kitchen_note (max 300 chars) and adds the 9th
-- parameter p_kitchen_note to public.create_delivery_order(...).
-- Drops the previous 8-argument overload first so PostgREST never hits PGRST203,
-- and re-issues REVOKE/GRANT on the 9-argument signature.
-- Changes no money, no statuses, no permissions, no RLS, and does NOT modify
-- applied/earlier migrations 0028-0030.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Add public.delivery_orders.kitchen_note and length constraint (idempotent)
-- -----------------------------------------------------------------------------
ALTER TABLE public.delivery_orders
    ADD COLUMN IF NOT EXISTS kitchen_note TEXT;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'delivery_orders_kitchen_note_len'
          AND conrelid = 'public.delivery_orders'::regclass
    ) THEN
        ALTER TABLE public.delivery_orders
            ADD CONSTRAINT delivery_orders_kitchen_note_len
            CHECK (kitchen_note IS NULL OR char_length(kitchen_note) <= 300);
    END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 2. Replace public.create_delivery_order(...) with 9-parameter signature
-- Verbatim behaviour of Migration 0028 plus p_kitchen_note (<= 300 chars).
-- delivery_order_events and audit_logs keep using v_notes only.
-- -----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.create_delivery_order(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.create_delivery_order(
    p_invoice_id UUID,
    p_customer_id UUID,
    p_name TEXT,
    p_phone TEXT,
    p_address TEXT,
    p_notes TEXT,
    p_payment_mode TEXT,
    p_driver_name TEXT,
    p_kitchen_note TEXT DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    v_user_id UUID;
    v_shop_id UUID;
    v_user_name TEXT;
    v_user_role TEXT;
    v_invoice RECORD;
    v_name TEXT;
    v_phone TEXT;
    v_address TEXT;
    v_notes TEXT;
    v_kitchen TEXT;
    v_driver TEXT;
    v_delivery_id UUID;
BEGIN
    v_user_id := auth.uid();
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'يجب تسجيل الدخول لإنشاء طلب دليفري';
    END IF;

    SELECT shop_id, full_name, CASE WHEN role = 'owner' THEN 'admin' ELSE role END
    INTO v_shop_id, v_user_name, v_user_role
    FROM public.profiles
    WHERE id = v_user_id AND is_active = true
    LIMIT 1;

    IF v_shop_id IS NULL THEN
        RAISE EXCEPTION 'الحساب موقوف أو غير مرتبط بمتجر';
    END IF;

    IF v_user_role <> 'admin' AND NOT public.has_permission('pos.create') THEN
        RAISE EXCEPTION 'ليس لديك صلاحية إنشاء طلب دليفري' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_invoice
    FROM public.sales_invoices
    WHERE id = p_invoice_id AND shop_id = v_shop_id AND deleted_at IS NULL
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'الفاتورة غير موجودة';
    END IF;

    IF v_invoice.status = 'cancelled' THEN
        RAISE EXCEPTION 'لا يمكن إنشاء طلب دليفري لفاتورة ملغاة.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.delivery_orders
        WHERE invoice_id = p_invoice_id
    ) THEN
        RAISE EXCEPTION 'هذه الفاتورة لها طلب دليفري بالفعل.' USING ERRCODE = '23505';
    END IF;

    IF p_customer_id IS NULL OR NOT EXISTS (
        SELECT 1
        FROM public.customers
        WHERE id = p_customer_id AND shop_id = v_shop_id AND deleted_at IS NULL
    ) THEN
        RAISE EXCEPTION 'يجب ربط طلب الدليفري بعميل مسجل في هذا المتجر.' USING ERRCODE = '22023';
    END IF;

    v_name := btrim(COALESCE(p_name, ''));
    IF char_length(v_name) < 2 THEN
        RAISE EXCEPTION 'يرجى إدخال اسم العميل (حرفين على الأقل).' USING ERRCODE = '22023';
    END IF;

    v_phone := btrim(COALESCE(p_phone, ''));
    IF v_phone !~ '^01[0125][0-9]{8}$' THEN
        RAISE EXCEPTION 'رقم الهاتف غير صحيح: أدخل رقم موبايل مصري من 11 رقماً يبدأ بـ 010 أو 011 أو 012 أو 015.' USING ERRCODE = '22023';
    END IF;

    v_address := btrim(COALESCE(p_address, ''));
    IF char_length(v_address) < 5 OR char_length(v_address) > 500 THEN
        RAISE EXCEPTION 'يرجى إدخال عنوان التوصيل بالتفصيل (من 5 إلى 500 حرف).' USING ERRCODE = '22023';
    END IF;

    IF p_payment_mode NOT IN ('now', 'on_delivery') THEN
        RAISE EXCEPTION 'طريقة دفع الدليفري غير صالحة.' USING ERRCODE = '22023';
    END IF;

    v_notes := NULLIF(btrim(COALESCE(p_notes, '')), '');
    v_kitchen := NULLIF(btrim(COALESCE(p_kitchen_note, '')), '');
    IF char_length(v_kitchen) > 300 THEN
        RAISE EXCEPTION 'ملاحظة المطبخ يجب ألا تتجاوز 300 حرف.' USING ERRCODE = '22023';
    END IF;
    v_driver := NULLIF(btrim(COALESCE(p_driver_name, '')), '');
    v_delivery_id := gen_random_uuid();

    BEGIN
        INSERT INTO public.delivery_orders (
            id, shop_id, invoice_id, customer_id,
            customer_name, customer_phone, customer_address,
            notes, kitchen_note, driver_name, payment_mode,
            status, received_at, created_by
        ) VALUES (
            v_delivery_id, v_shop_id, p_invoice_id, p_customer_id,
            v_name, v_phone, v_address,
            v_notes, v_kitchen, v_driver, p_payment_mode,
            'received', now(), v_user_id
        );
    EXCEPTION
        WHEN unique_violation THEN
            RAISE EXCEPTION 'هذه الفاتورة لها طلب دليفري بالفعل.' USING ERRCODE = '23505';
    END;

    INSERT INTO public.delivery_order_events (
        shop_id, delivery_id, from_status, to_status, note, changed_by
    ) VALUES (
        v_shop_id, v_delivery_id, NULL, 'received', v_notes, v_user_id
    );

    INSERT INTO public.audit_logs (
        shop_id, table_name, record_id, action, new_data, changed_by, actor_name, actor_role
    ) VALUES (
        v_shop_id, 'delivery_orders', v_delivery_id, 'CREATE',
        jsonb_build_object(
            'invoice_id', p_invoice_id,
            'invoice_number', v_invoice.invoice_number,
            'customer_name', v_name,
            'payment_mode', p_payment_mode,
            'details', format('إنشاء طلب دليفري للفاتورة #%s — العميل: %s', v_invoice.invoice_number, v_name)
        ),
        v_user_id, COALESCE(v_user_name, 'المستخدم'), v_user_role
    );

    RETURN jsonb_build_object(
        'ok', true,
        'delivery_id', v_delivery_id,
        'invoice_number', v_invoice.invoice_number
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION public.create_delivery_order(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_delivery_order(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated, service_role;

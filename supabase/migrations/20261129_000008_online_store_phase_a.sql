-- ============================================================================
-- Migration 8 (Phase a): Shafra Online Store Database Layer, Isolation, RLS,
-- Atomic Stock Delta Guards, Keys Category Lock, 48h pg_cron Auto-Cancel,
-- store_api Schema & store_api_role (LOGIN), and public Schema Hardening.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_cron;

-- ============================================================================
-- 0. Pre-Check & Non-Negative Stock Constraint (NOT VALID for existing rows)
-- ============================================================================
-- Pre-check query (must also be run manually before production migration):
-- SELECT id, shop_id, name, barcode, current_stock FROM public.products WHERE current_stock < 0;
DO $$
DECLARE
    v_neg_count INTEGER;
BEGIN
    SELECT COUNT(*) INTO v_neg_count FROM public.products WHERE current_stock < 0;
    IF v_neg_count > 0 THEN
        RAISE NOTICE 'WARNING: Found % product(s) with negative current_stock. Constraint products_current_stock_non_negative will be added as NOT VALID.', v_neg_count;
    ELSE
        RAISE NOTICE 'Pre-check passed: 0 products with negative current_stock.';
    END IF;
END $$;

ALTER TABLE public.products
    DROP CONSTRAINT IF EXISTS products_current_stock_non_negative;

ALTER TABLE public.products
    ADD CONSTRAINT products_current_stock_non_negative
    CHECK (current_stock >= 0) NOT VALID;

-- ============================================================================
-- 1. Atomic Stock Delta Functions (Mandatory Conditions #2, #3, #4)
-- ============================================================================

-- 1a. adjust_product_stock_delta:
-- Enforces authenticated caller, shop_id ownership check, row-level FOR UPDATE lock,
-- and strict negative-stock / zero-stock sale block.
CREATE OR REPLACE FUNCTION public.adjust_product_stock_delta(
    p_product_id UUID,
    p_delta NUMERIC,
    p_allow_zero_base BOOLEAN DEFAULT false
)
RETURNS JSONB AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_shop_id UUID;
    v_prod RECORD;
    v_delta NUMERIC(12,2);
    v_next_stock NUMERIC(12,2);
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'يجب تسجيل الدخول لتعديل المخزون' USING ERRCODE = '42501';
    END IF;

    v_shop_id := public.get_current_user_shop_id();
    IF v_shop_id IS NULL THEN
        RAISE EXCEPTION 'المستخدم غير مرتبط بمتجر نشط' USING ERRCODE = '42501';
    END IF;

    IF p_delta IS NULL OR ROUND(p_delta::numeric, 2) = 0 THEN
        RAISE EXCEPTION 'قيمة التغيير في المخزون لا يمكن أن تكون صفراً' USING ERRCODE = '22023';
    END IF;

    v_delta := ROUND(p_delta::numeric, 2);

    -- Permission check depending on direction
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
            OR public.has_permission('products.edit')
            OR public.has_permission('import.execute')
        ) THEN
            RAISE EXCEPTION 'ليس لديك صلاحية زيادة المخزون' USING ERRCODE = '42501';
        END IF;
    END IF;

    -- Lock product row and verify shop_id ownership
    SELECT id, shop_id, name, current_stock
    INTO v_prod
    FROM public.products
    WHERE id = p_product_id
      AND shop_id = v_shop_id
      AND deleted_at IS NULL
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'الصنف غير موجود في هذا المتجر' USING ERRCODE = 'P0002';
    END IF;

    -- Mandatory Condition #2: Block sale/deduction if stock is <= 0 or below requested quantity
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

    UPDATE public.products
    SET current_stock = v_next_stock,
        updated_at = now()
    WHERE id = p_product_id
      AND shop_id = v_shop_id;

    RETURN jsonb_build_object(
        'product_id', v_prod.id,
        'previous_stock', v_prod.current_stock,
        'delta', v_delta,
        'current_stock', v_next_stock
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- 1b. adjust_opening_stock_delta (Mandatory Condition #4):
-- Reads previous opening_stock directly from the locked database row (public.products.opening_stock),
-- computes delta = ROUND(p_new_opening_stock - old_opening_stock, 2), and applies it to current_stock
-- while blocking if the resulting current_stock would be < 0.
CREATE OR REPLACE FUNCTION public.adjust_opening_stock_delta(
    p_product_id UUID,
    p_new_opening_stock NUMERIC,
    p_new_cost_price NUMERIC DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_shop_id UUID;
    v_prod RECORD;
    v_new_opening NUMERIC(12,2);
    v_delta NUMERIC(12,2);
    v_next_stock NUMERIC(12,2);
    v_next_cost NUMERIC(12,2);
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'يجب تسجيل الدخول لتعديل الرصيد الافتتاحي' USING ERRCODE = '42501';
    END IF;

    v_shop_id := public.get_current_user_shop_id();
    IF v_shop_id IS NULL OR NOT (public.has_permission('import.execute') OR public.has_permission('inventory.manage')) THEN
        RAISE EXCEPTION 'ليس لديك صلاحية استيراد أو تعديل الرصيد الافتتاحي' USING ERRCODE = '42501';
    END IF;

    IF p_new_opening_stock IS NULL OR p_new_opening_stock < 0 THEN
        RAISE EXCEPTION 'الرصيد الافتتاحي يجب أن يكون رقماً أكبر من أو يساوي صفر' USING ERRCODE = '22023';
    END IF;

    v_new_opening := ROUND(p_new_opening_stock::numeric, 2);

    SELECT id, shop_id, name, opening_stock, current_stock, cost_price
    INTO v_prod
    FROM public.products
    WHERE id = p_product_id
      AND shop_id = v_shop_id
      AND deleted_at IS NULL
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'الصنف غير موجود في هذا المتجر' USING ERRCODE = 'P0002';
    END IF;

    -- Previous opening stock is read strictly from the locked DB row (v_prod.opening_stock)
    v_delta := ROUND((v_new_opening - COALESCE(v_prod.opening_stock, 0))::numeric, 2);
    v_next_stock := ROUND((v_prod.current_stock + v_delta)::numeric, 2);

    IF v_next_stock < 0 THEN
        RAISE EXCEPTION 'لا يمكن تخفيض الرصيد الافتتاحي للصنف "%" إلى (%) لأن الرصيد الحالي (%) سيصبح سالباً (%)',
            v_prod.name, v_new_opening, v_prod.current_stock, v_next_stock
            USING ERRCODE = '23514';
    END IF;

    v_next_cost := CASE
        WHEN p_new_cost_price IS NOT NULL AND p_new_cost_price > 0 THEN ROUND(p_new_cost_price::numeric, 2)
        ELSE v_prod.cost_price
    END;

    UPDATE public.products
    SET opening_stock = v_new_opening,
        current_stock = v_next_stock,
        cost_price = v_next_cost,
        updated_at = now()
    WHERE id = p_product_id
      AND shop_id = v_shop_id;

    RETURN jsonb_build_object(
        'product_id', v_prod.id,
        'old_opening_stock', v_prod.opening_stock,
        'new_opening_stock', v_new_opening,
        'delta', v_delta,
        'previous_stock', v_prod.current_stock,
        'current_stock', v_next_stock
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- ============================================================================
-- 2. Categories Normalization, Conservative Keys Blocking, and Auto-Sync
--    (Mandatory Condition #6)
-- ============================================================================

ALTER TABLE public.categories
    ADD COLUMN IF NOT EXISTS is_store_locked BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS is_store_visible BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS store_sort_order INTEGER NOT NULL DEFAULT 100;

-- Arabic normalization helper: strips diacritics/tatweel, unifies alef/hamza/ya/teh-marbuta, lowercases
CREATE OR REPLACE FUNCTION public.normalize_arabic_category_name(p_name TEXT)
RETURNS TEXT AS $$
DECLARE
    v_text TEXT;
BEGIN
    IF p_name IS NULL THEN
        RETURN '';
    END IF;
    v_text := lower(trim(p_name));
    -- Remove Arabic diacritics (tashkeel) and tatweel (kashida)
    v_text := regexp_replace(v_text, '[\u064B-\u065F\u0670\u0640]', '', 'g');
    -- Normalize Alef variants (أ إ آ ٱ -> ا)
    v_text := translate(v_text, 'أإآٱ', 'اااا');
    -- Normalize Teh Marbuta (ة -> ه) and Alef Maksura (ى -> ي)
    v_text := translate(v_text, 'ةىؤئ', 'هيوي');
    -- Collapse punctuation/underscores/hyphens into single spaces
    v_text := regexp_replace(v_text, '[^a-z0-9\u0621-\u064A]+', ' ', 'g');
    v_text := trim(regexp_replace(v_text, '\s+', ' ', 'g'));
    RETURN v_text;
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- Conservative Keys matcher (Mandatory Condition #6):
-- Errs on the side of hiding! Matches the 5 blocked categories:
-- مفاتيح عادي, مفاتيح عربيات, مفاتيح شقق, مفاتيح موتوسيكلات, ريموتات عربيات
-- PLUS any category containing مفتاح, مفاتيح, ريموت, ريموتات, شفرات مفتاح, key, keys, remote, immobilizer, transponder.
-- Empty or NULL names also return true (treated as locked/hidden).
CREATE OR REPLACE FUNCTION public.is_keys_category_name(p_name TEXT)
RETURNS BOOLEAN AS $$
DECLARE
    v_norm TEXT;
BEGIN
    v_norm := public.normalize_arabic_category_name(p_name);
    IF v_norm = '' THEN
        RETURN true;
    END IF;

    -- Explicit check for the 5 blocked categories (normalized)
    IF v_norm IN (
        'مفاتيح عادي',
        'مفاتيح عربيات',
        'مفاتيح شقق',
        'مفاتيح موتوسيكلات',
        'ريموتات عربيات'
    ) THEN
        RETURN true;
    END IF;

    -- Conservative substring/stem matching (errs on the side of hiding)
    IF v_norm LIKE '%مفتاح%'
       OR v_norm LIKE '%مفاتيح%'
       OR v_norm LIKE '%مفتيح%'
       OR v_norm LIKE '%ريموت%'
       OR v_norm LIKE '%رموت%'
       OR v_norm LIKE '%ايموبلايزر%'
       OR v_norm LIKE '%اموبلايزر%'
       OR v_norm ~ '(^| )(key|keys|remote|remotes|locksmith|immobilizer|transponder)( |$)'
    THEN
        RETURN true;
    END IF;

    RETURN false;
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- Trigger on categories: any category matching is_keys_category_name is permanently locked and hidden
CREATE OR REPLACE FUNCTION public.enforce_keys_category_lock_trigger()
RETURNS TRIGGER AS $$
BEGIN
    IF public.is_keys_category_name(NEW.name) THEN
        NEW.is_store_locked := true;
        NEW.is_store_visible := false;
    ELSIF COALESCE(NEW.is_store_locked, false) = true THEN
        NEW.is_store_visible := false;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

DROP TRIGGER IF EXISTS trg_lock_keys_category ON public.categories;
CREATE TRIGGER trg_lock_keys_category
    BEFORE INSERT OR UPDATE ON public.categories
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_keys_category_lock_trigger();

-- Trigger on products: syncs category_name <-> category_id automatically.
-- New free-text categories created from the dashboard start with is_store_visible = false
-- and is_store_locked = is_keys_category_name(name).
CREATE OR REPLACE FUNCTION public.sync_product_category_trigger()
RETURNS TRIGGER AS $$
DECLARE
    v_cat_id UUID;
    v_cat_name TEXT;
    v_found_name TEXT;
    v_is_keys BOOLEAN;
BEGIN
    v_cat_name := trim(COALESCE(NEW.category_name, ''));

    -- If category_id is provided and category_name wasn't changed, sync name from categories
    IF NEW.category_id IS NOT NULL AND (
        TG_OP = 'INSERT' AND (v_cat_name = '' OR v_cat_name = 'عام')
        OR (TG_OP = 'UPDATE' AND NEW.category_id IS DISTINCT FROM OLD.category_id AND NEW.category_name IS NOT DISTINCT FROM OLD.category_name)
    ) THEN
        SELECT id, name INTO v_cat_id, v_cat_name
        FROM public.categories
        WHERE id = NEW.category_id AND shop_id = NEW.shop_id AND deleted_at IS NULL
        LIMIT 1;

        IF FOUND THEN
            NEW.category_name := v_cat_name;
            RETURN NEW;
        END IF;
    END IF;

    IF v_cat_name = '' THEN
        NEW.category_id := NULL;
        RETURN NEW;
    END IF;

    -- Find existing category in the same shop by normalized/case-insensitive name
    SELECT id, name INTO v_cat_id, v_found_name
    FROM public.categories
    WHERE shop_id = NEW.shop_id
      AND deleted_at IS NULL
      AND lower(trim(name)) = lower(v_cat_name)
    ORDER BY created_at ASC
    LIMIT 1;

    IF NOT FOUND THEN
        v_is_keys := public.is_keys_category_name(v_cat_name);
        INSERT INTO public.categories (
            shop_id, name, is_store_locked, is_store_visible, store_sort_order
        ) VALUES (
            NEW.shop_id, v_cat_name, v_is_keys, false, 100
        )
        RETURNING id INTO v_cat_id;
    ELSE
        v_cat_name := v_found_name;
    END IF;

    NEW.category_id := v_cat_id;
    NEW.category_name := v_cat_name;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

DROP TRIGGER IF EXISTS trg_sync_product_category ON public.products;
CREATE TRIGGER trg_sync_product_category
    BEFORE INSERT OR UPDATE ON public.products
    FOR EACH ROW
    EXECUTE FUNCTION public.sync_product_category_trigger();

-- Dynamic migration backfill for categories & products (no hardcoded UUIDs)
DO $$
DECLARE
    v_shop RECORD;
    v_cat RECORD;
    v_blocked_name TEXT;
    v_blocked_names TEXT[] := ARRAY[
        'مفاتيح عادي',
        'مفاتيح عربيات',
        'مفاتيح شقق',
        'مفاتيح موتوسيكلات',
        'ريموتات عربيات'
    ];
BEGIN
    FOR v_shop IN SELECT id, name FROM public.shops WHERE deleted_at IS NULL LOOP
        -- 1. Seed the 5 blocked Keys categories if missing
        FOREACH v_blocked_name IN ARRAY v_blocked_names LOOP
            IF NOT EXISTS (
                SELECT 1 FROM public.categories
                WHERE shop_id = v_shop.id
                  AND deleted_at IS NULL
                  AND public.normalize_arabic_category_name(name) = public.normalize_arabic_category_name(v_blocked_name)
            ) THEN
                INSERT INTO public.categories (shop_id, name, is_store_locked, is_store_visible, store_sort_order)
                VALUES (v_shop.id, v_blocked_name, true, false, 999);
            END IF;
        END LOOP;

        -- 2. Seed any distinct category_name present on products into categories
        FOR v_cat IN
            SELECT DISTINCT trim(category_name) AS cname
            FROM public.products
            WHERE shop_id = v_shop.id
              AND category_name IS NOT NULL
              AND trim(category_name) <> ''
        LOOP
            IF NOT EXISTS (
                SELECT 1 FROM public.categories
                WHERE shop_id = v_shop.id
                  AND deleted_at IS NULL
                  AND lower(trim(name)) = lower(v_cat.cname)
            ) THEN
                INSERT INTO public.categories (
                    shop_id, name, is_store_locked, is_store_visible, store_sort_order
                ) VALUES (
                    v_shop.id,
                    v_cat.cname,
                    public.is_keys_category_name(v_cat.cname),
                    false,
                    100
                );
            END IF;
        END LOOP;

        -- 3. Lock every category matching is_keys_category_name(name)
        UPDATE public.categories
        SET is_store_locked = true,
            is_store_visible = false
        WHERE shop_id = v_shop.id
          AND public.is_keys_category_name(name);

        -- 4. Link products.category_id dynamically by (shop_id, lower(trim(name)))
        UPDATE public.products p
        SET category_id = c.id
        FROM public.categories c
        WHERE p.shop_id = v_shop.id
          AND c.shop_id = v_shop.id
          AND c.deleted_at IS NULL
          AND p.category_id IS NULL
          AND p.category_name IS NOT NULL
          AND lower(trim(p.category_name)) = lower(trim(c.name));

        -- 5. Log locked category IDs via RAISE NOTICE
        FOR v_cat IN
            SELECT id, name FROM public.categories
            WHERE shop_id = v_shop.id AND is_store_locked = true
            ORDER BY name
        LOOP
            RAISE NOTICE 'Locked Keys Category [shop=%]: id=% name=%', v_shop.name, v_cat.id, v_cat.name;
        END LOOP;
    END LOOP;
END $$;

-- ============================================================================
-- 3. Store Tables in public: store_settings, store_product_settings,
--    delivery_governorates, online_orders, online_order_items, stock_movements
-- ============================================================================

-- 3a. store_settings (starts closed: is_open = false)
CREATE TABLE IF NOT EXISTS public.store_settings (
    shop_id UUID PRIMARY KEY REFERENCES public.shops(id) ON DELETE CASCADE,
    is_open BOOLEAN NOT NULL DEFAULT false,
    closed_message TEXT NOT NULL DEFAULT 'المتجر مغلق حالياً، نعود قريباً إن شاء الله.',
    updated_by UUID REFERENCES auth.users(id),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3b. delivery_governorates (27 Egyptian governorates, manual COD fees)
CREATE TABLE IF NOT EXISTS public.delivery_governorates (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    name_ar TEXT NOT NULL,
    delivery_fee NUMERIC(12,2) NOT NULL DEFAULT 0.00 CHECK (delivery_fee >= 0),
    is_active BOOLEAN NOT NULL DEFAULT true,
    is_fee_configured BOOLEAN NOT NULL DEFAULT false,
    sort_order INTEGER NOT NULL DEFAULT 100,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (shop_id, code),
    UNIQUE (shop_id, name_ar)
);

-- Trigger: prevent setting store_settings.is_open = true unless there is at least 1 active governorate
-- and ALL active governorates have is_fee_configured = true
CREATE OR REPLACE FUNCTION public.validate_store_open_governorates_trigger()
RETURNS TRIGGER AS $$
DECLARE
    v_active_count INTEGER;
    v_unconfigured_count INTEGER;
BEGIN
    IF NEW.is_open = true THEN
        SELECT
            COUNT(*) FILTER (WHERE is_active = true),
            COUNT(*) FILTER (WHERE is_active = true AND is_fee_configured = false)
        INTO v_active_count, v_unconfigured_count
        FROM public.delivery_governorates
        WHERE shop_id = NEW.shop_id;

        IF COALESCE(v_active_count, 0) = 0 THEN
            RAISE EXCEPTION 'لا يمكن فتح المتجر قبل تفعيل محافظة واحدة على الأقل للتوصيل'
                USING ERRCODE = '23514';
        END IF;

        IF COALESCE(v_unconfigured_count, 0) > 0 THEN
            RAISE EXCEPTION 'لا يمكن فتح المتجر قبل إدخال وتأكيد أسعار التوصيل لجميع المحافظات النشطة (% محافظة غير مسعرة)',
                v_unconfigured_count
                USING ERRCODE = '23514';
        END IF;
    END IF;
    NEW.updated_at := now();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

DROP TRIGGER IF EXISTS trg_validate_store_open_governorates ON public.store_settings;
CREATE TRIGGER trg_validate_store_open_governorates
    BEFORE INSERT OR UPDATE ON public.store_settings
    FOR EACH ROW
    EXECUTE FUNCTION public.validate_store_open_governorates_trigger();

-- 3c. store_product_settings
CREATE TABLE IF NOT EXISTS public.store_product_settings (
    product_id UUID PRIMARY KEY REFERENCES public.products(id) ON DELETE CASCADE,
    shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    is_visible BOOLEAN NOT NULL DEFAULT false,
    is_featured BOOLEAN NOT NULL DEFAULT false,
    is_best_seller BOOLEAN NOT NULL DEFAULT false,
    store_description TEXT NOT NULL DEFAULT '',
    image_urls TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    sort_order INTEGER NOT NULL DEFAULT 100,
    updated_by UUID REFERENCES auth.users(id),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3d. online_orders (Cash on Delivery only, strict limits & status matrix)
CREATE TABLE IF NOT EXISTS public.online_orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    order_number TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    customer_name TEXT NOT NULL CHECK (char_length(trim(customer_name)) BETWEEN 2 AND 120),
    customer_phone TEXT NOT NULL CHECK (customer_phone ~ '^01[0125][0-9]{8}$'),
    governorate_id UUID NOT NULL REFERENCES public.delivery_governorates(id),
    governorate_name TEXT NOT NULL,
    customer_address TEXT NOT NULL CHECK (char_length(trim(customer_address)) BETWEEN 5 AND 500),
    notes TEXT,
    payment_method TEXT NOT NULL DEFAULT 'cod' CHECK (payment_method = 'cod'),
    status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'confirmed', 'shipped', 'delivered', 'cancelled')),
    items_count INTEGER NOT NULL CHECK (items_count BETWEEN 1 AND 15),
    total_pieces INTEGER NOT NULL CHECK (total_pieces BETWEEN 1 AND 20),
    subtotal NUMERIC(12,2) NOT NULL CHECK (subtotal >= 0),
    discount NUMERIC(12,2) NOT NULL DEFAULT 0.00 CHECK (discount = 0.00),
    tax_amount NUMERIC(12,2) NOT NULL DEFAULT 0.00 CHECK (tax_amount = 0.00),
    delivery_fee NUMERIC(12,2) NOT NULL CHECK (delivery_fee >= 0),
    total_amount NUMERIC(12,2) NOT NULL CHECK (total_amount >= 0),
    stock_deducted BOOLEAN NOT NULL DEFAULT true,
    linked_invoice_id UUID REFERENCES public.sales_invoices(id) ON DELETE SET NULL,
    client_ip_hash TEXT,
    confirmed_at TIMESTAMPTZ,
    shipped_at TIMESTAMPTZ,
    delivered_at TIMESTAMPTZ,
    cancelled_at TIMESTAMPTZ,
    cancelled_reason TEXT,
    status_updated_by UUID REFERENCES auth.users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (shop_id, order_number),
    UNIQUE (shop_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_online_orders_shop_status_date
    ON public.online_orders(shop_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_online_orders_shop_phone_open
    ON public.online_orders(shop_id, customer_phone)
    WHERE status IN ('new', 'confirmed', 'shipped');

-- 3e. online_order_items (integer quantity 1..5)
CREATE TABLE IF NOT EXISTS public.online_order_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    order_id UUID NOT NULL REFERENCES public.online_orders(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES public.products(id),
    product_name TEXT NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 5),
    unit_price NUMERIC(12,2) NOT NULL CHECK (unit_price >= 0),
    line_total NUMERIC(12,2) NOT NULL CHECK (line_total >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_online_order_items_order ON public.online_order_items(order_id);

-- 3f. stock_movements (online order movements only in Phase 1)
CREATE TABLE IF NOT EXISTS public.stock_movements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
    order_id UUID NOT NULL REFERENCES public.online_orders(id) ON DELETE CASCADE,
    movement_type TEXT NOT NULL CHECK (movement_type IN ('online_order_place', 'online_order_cancel_return')),
    quantity_delta INTEGER NOT NULL CHECK (
        (movement_type = 'online_order_place' AND quantity_delta < 0)
        OR (movement_type = 'online_order_cancel_return' AND quantity_delta > 0)
    ),
    stock_before NUMERIC(12,2) NOT NULL,
    stock_after NUMERIC(12,2) NOT NULL,
    created_by UUID REFERENCES auth.users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (order_id, product_id, movement_type)
);

CREATE INDEX IF NOT EXISTS idx_stock_movements_shop_order ON public.stock_movements(shop_id, order_id);

-- ============================================================================
-- 4. Isolated store_api Schema & store_api_role (with LOGIN)
--    (Mandatory Condition #5)
-- ============================================================================

CREATE SCHEMA IF NOT EXISTS store_api;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'store_api_role') THEN
        CREATE ROLE store_api_role WITH LOGIN NOINHERIT NOCREATEDB NOCREATEROLE NOREPLICATION;
    ELSE
        ALTER ROLE store_api_role WITH LOGIN NOINHERIT NOCREATEDB NOCREATEROLE NOREPLICATION;
    END IF;
END $$;

-- Singleton store_config table (no p_shop_id ever passed by callers, no hardcoded project ref)
CREATE TABLE IF NOT EXISTS store_api.store_config (
    singleton BOOLEAN PRIMARY KEY DEFAULT true CHECK (singleton = true),
    shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    storage_public_prefix TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Rate limiting table inside store_api for place_online_order
CREATE TABLE IF NOT EXISTS store_api.store_order_rate_limits (
    ip_hash TEXT PRIMARY KEY,
    window_started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    attempt_count INTEGER NOT NULL DEFAULT 1
);

-- Validate store_product_settings: block activating Keys/deleted/NULL-category products
-- and enforce image_urls prefix from store_api.store_config.storage_public_prefix
CREATE OR REPLACE FUNCTION public.validate_store_product_settings_trigger()
RETURNS TRIGGER AS $$
DECLARE
    v_prod RECORD;
    v_cat RECORD;
    v_prefix TEXT;
    v_url TEXT;
    v_suffix TEXT;
BEGIN
    SELECT id, shop_id, name, category_id, category_name, is_active, deleted_at
    INTO v_prod
    FROM public.products
    WHERE id = NEW.product_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'المنتج غير موجود' USING ERRCODE = 'P0002';
    END IF;

    NEW.shop_id := v_prod.shop_id;

    -- Prevent XSS / HTML tags in plain-text store_description
    IF NEW.store_description IS NOT NULL AND NEW.store_description ~ '[<>]' THEN
        RAISE EXCEPTION 'وصف المنتج يجب أن يكون نصاً عادياً بدون وسوم HTML'
            USING ERRCODE = '22023';
    END IF;

    -- If setting is_visible = true, verify category is not NULL, not deleted, and not Keys
    IF NEW.is_visible = true THEN
        IF v_prod.deleted_at IS NOT NULL OR v_prod.is_active = false THEN
            RAISE EXCEPTION 'لا يمكن إظهار منتج محذوف أو غير نشط في المتجر'
                USING ERRCODE = '23514';
        END IF;

        IF v_prod.category_id IS NULL OR public.is_keys_category_name(v_prod.category_name) THEN
            RAISE EXCEPTION 'لا يمكن إظهار منتجات أقسام المفاتيح أو المنتجات غير المصنفة في المتجر'
                USING ERRCODE = '23514';
        END IF;

        SELECT id, name, is_store_locked, deleted_at
        INTO v_cat
        FROM public.categories
        WHERE id = v_prod.category_id AND shop_id = v_prod.shop_id;

        IF NOT FOUND OR v_cat.deleted_at IS NOT NULL OR v_cat.is_store_locked = true OR public.is_keys_category_name(v_cat.name) THEN
            RAISE EXCEPTION 'قسم هذا المنتج محظور أو محذوف ولا يمكن عرضه في المتجر'
                USING ERRCODE = '23514';
        END IF;
    END IF;

    -- Validate image_urls against dynamic storage_public_prefix
    IF NEW.image_urls IS NOT NULL AND array_length(NEW.image_urls, 1) > 0 THEN
        IF array_length(NEW.image_urls, 1) > 6 THEN
            RAISE EXCEPTION 'الحد الأقصى لصور المنتج هو 6 صور' USING ERRCODE = '22023';
        END IF;

        SELECT storage_public_prefix INTO v_prefix
        FROM store_api.store_config
        WHERE singleton = true
        LIMIT 1;

        IF v_prefix IS NULL OR v_prefix = '' THEN
            RAISE EXCEPTION 'إعداد رابط التخزين غير مهيأ في store_config' USING ERRCODE = '23514';
        END IF;

        FOREACH v_url IN ARRAY NEW.image_urls LOOP
            IF v_url IS NULL OR left(v_url, char_length(v_prefix)) <> v_prefix THEN
                RAISE EXCEPTION 'رابط الصورة يجب أن يبدأ ببادئة حاوية المتجر المعتمدة فقط: %', v_prefix
                    USING ERRCODE = '23514';
            END IF;
            v_suffix := substr(v_url, char_length(v_prefix) + 1);
            IF v_suffix !~ '^[a-zA-Z0-9/_-]+\.(jpg|jpeg|png|webp)$' OR v_suffix LIKE '%..%' THEN
                RAISE EXCEPTION 'مسار أو امتداد الصورة غير مسموح به: %', v_suffix
                    USING ERRCODE = '23514';
            END IF;
        END LOOP;
    END IF;

    NEW.updated_at := now();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, store_api, pg_temp;

DROP TRIGGER IF EXISTS trg_validate_store_product_settings ON public.store_product_settings;
CREATE TRIGGER trg_validate_store_product_settings
    BEFORE INSERT OR UPDATE ON public.store_product_settings
    FOR EACH ROW
    EXECUTE FUNCTION public.validate_store_product_settings_trigger();

-- Seed store_settings, 27 Egyptian governorates,store_config, and RBAC permissions
DO $$
DECLARE
    v_primary_shop_id UUID;
    v_shop RECORD;
    v_prefix TEXT;
BEGIN
    -- Pick the primary shop ("شفرة" or earliest created active shop)
    SELECT id INTO v_primary_shop_id
    FROM public.shops
    WHERE deleted_at IS NULL
    ORDER BY (CASE WHEN name LIKE '%شفرة%' THEN 0 ELSE 1 END), created_at ASC
    LIMIT 1;

    v_prefix := COALESCE(
        NULLIF(current_setting('app.storage_public_prefix', true), ''),
        '/storage/v1/object/public/store-product-images/'
    );

    IF v_primary_shop_id IS NOT NULL THEN
        INSERT INTO store_api.store_config (singleton, shop_id, storage_public_prefix)
        VALUES (true, v_primary_shop_id, v_prefix)
        ON CONFLICT (singleton) DO UPDATE
        SET shop_id = EXCLUDED.shop_id,
            storage_public_prefix = EXCLUDED.storage_public_prefix,
            updated_at = now();
    END IF;

    FOR v_shop IN SELECT id FROM public.shops WHERE deleted_at IS NULL LOOP
        INSERT INTO public.store_settings (shop_id, is_open)
        VALUES (v_shop.id, false)
        ON CONFLICT (shop_id) DO NOTHING;

        -- Seed all 27 Egyptian governorates with fee = 0.00 and is_fee_configured = false
        INSERT INTO public.delivery_governorates (shop_id, code, name_ar, delivery_fee, is_active, is_fee_configured, sort_order)
        VALUES
            (v_shop.id, 'CAI', 'القاهرة', 0.00, true, false, 1),
            (v_shop.id, 'GIZ', 'الجيزة', 0.00, true, false, 2),
            (v_shop.id, 'ALX', 'الإسكندرية', 0.00, true, false, 3),
            (v_shop.id, 'QLY', 'القليوبية', 0.00, true, false, 4),
            (v_shop.id, 'SHR', 'الشرقية', 0.00, true, false, 5),
            (v_shop.id, 'DKH', 'الدقهلية', 0.00, true, false, 6),
            (v_shop.id, 'BHR', 'البحيرة', 0.00, true, false, 7),
            (v_shop.id, 'GHR', 'الغربية', 0.00, true, false, 8),
            (v_shop.id, 'MNF', 'المنوفية', 0.00, true, false, 9),
            (v_shop.id, 'KFS', 'كفر الشيخ', 0.00, true, false, 10),
            (v_shop.id, 'DMT', 'دمياط', 0.00, true, false, 11),
            (v_shop.id, 'PTS', 'بورسعيد', 0.00, true, false, 12),
            (v_shop.id, 'ISM', 'الإسماعيلية', 0.00, true, false, 13),
            (v_shop.id, 'SUZ', 'السويس', 0.00, true, false, 14),
            (v_shop.id, 'FYM', 'الفيوم', 0.00, true, false, 15),
            (v_shop.id, 'BNS', 'بني سويف', 0.00, true, false, 16),
            (v_shop.id, 'MNY', 'المنيا', 0.00, true, false, 17),
            (v_shop.id, 'AST', 'أسيوط', 0.00, true, false, 18),
            (v_shop.id, 'SHG', 'سوهاج', 0.00, true, false, 19),
            (v_shop.id, 'QNA', 'قنا', 0.00, true, false, 20),
            (v_shop.id, 'LXR', 'الأقصر', 0.00, true, false, 21),
            (v_shop.id, 'ASW', 'أسوان', 0.00, true, false, 22),
            (v_shop.id, 'RDS', 'البحر الأحمر', 0.00, true, false, 23),
            (v_shop.id, 'WAD', 'الوادي الجديد', 0.00, true, false, 24),
            (v_shop.id, 'MTR', 'مطروح', 0.00, true, false, 25),
            (v_shop.id, 'NSI', 'شمال سيناء', 0.00, true, false, 26),
            (v_shop.id, 'SSI', 'جنوب سيناء', 0.00, true, false, 27)
        ON CONFLICT (shop_id, code) DO NOTHING;

        -- Seed online_orders.view for all dashboard roles (admin, cashier, accountant),
        -- while online_orders.manage and store_settings.manage are admin-only
        INSERT INTO public.role_permissions (shop_id, role_key, permission_key, allowed)
        VALUES
            (v_shop.id, 'admin', 'online_orders.view', true),
            (v_shop.id, 'cashier', 'online_orders.view', true),
            (v_shop.id, 'accountant', 'online_orders.view', true),
            (v_shop.id, 'admin', 'online_orders.manage', true),
            (v_shop.id, 'cashier', 'online_orders.manage', false),
            (v_shop.id, 'accountant', 'online_orders.manage', false),
            (v_shop.id, 'admin', 'store_settings.manage', true),
            (v_shop.id, 'cashier', 'store_settings.manage', false),
            (v_shop.id, 'accountant', 'store_settings.manage', false)
        ON CONFLICT (shop_id, role_key, permission_key) DO UPDATE
        SET allowed = EXCLUDED.allowed;
    END LOOP;
END $$;

-- ============================================================================
-- 5. Strict Status Matrix & 48-Hour Auto-Cancel (Mandatory Conditions #5 & #7)
-- ============================================================================

-- 5a. admin_update_online_order_status:
-- Enforces Admin-only caller, locks online_orders row FOR UPDATE, enforces the strict status matrix:
--   new -> confirmed | cancelled
--   confirmed -> shipped | cancelled
--   shipped -> delivered | cancelled
--   delivered -> (final)
--   cancelled -> (final)
-- On cancellation, atomically restores stock ONCE if stock_deducted = true and records stock_movements.
CREATE OR REPLACE FUNCTION public.admin_update_online_order_status(
    p_order_id UUID,
    p_new_status TEXT
)
RETURNS JSONB AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_shop_id UUID;
    v_role TEXT;
    v_actor_name TEXT;
    v_order RECORD;
    v_item RECORD;
    v_prod RECORD;
    v_target_status TEXT := lower(trim(COALESCE(p_new_status, '')));
    v_allowed BOOLEAN := false;
    v_next_stock NUMERIC(12,2);
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'يجب تسجيل الدخول لتحديث حالة الطلب' USING ERRCODE = '42501';
    END IF;

    SELECT shop_id, full_name, CASE WHEN role = 'owner' THEN 'admin' ELSE role END
    INTO v_shop_id, v_actor_name, v_role
    FROM public.profiles
    WHERE id = v_uid AND is_active = true
    LIMIT 1;

    IF v_shop_id IS NULL OR v_role <> 'admin' THEN
        RAISE EXCEPTION 'تغيير حالة الطلبات الأونلاين أو إلغاؤها متاح لمدير النظام (Admin) فقط'
            USING ERRCODE = '42501';
    END IF;

    IF v_target_status NOT IN ('confirmed', 'shipped', 'delivered', 'cancelled') THEN
        RAISE EXCEPTION 'الحالة المطلوبة غير صالحة: %', v_target_status
            USING ERRCODE = '22023';
    END IF;

    -- Lock the order row FOR UPDATE to prevent concurrent status changes or double-cancel
    SELECT * INTO v_order
    FROM public.online_orders
    WHERE id = p_order_id AND shop_id = v_shop_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'الطلب غير موجود' USING ERRCODE = 'P0002';
    END IF;

    -- Strict Status Matrix check (Mandatory Condition #7)
    IF v_order.status = 'new' AND v_target_status IN ('confirmed', 'cancelled') THEN
        v_allowed := true;
    ELSIF v_order.status = 'confirmed' AND v_target_status IN ('shipped', 'cancelled') THEN
        v_allowed := true;
    ELSIF v_order.status = 'shipped' AND v_target_status IN ('delivered', 'cancelled') THEN
        v_allowed := true;
    ELSE
        v_allowed := false;
    END IF;

    IF NOT v_allowed THEN
        RAISE EXCEPTION 'انتقال حالة غير مسموح به من (%) إلى (%)', v_order.status, v_target_status
            USING ERRCODE = '23514';
    END IF;

    -- If transitioning to cancelled, restore stock atomically ONCE
    IF v_target_status = 'cancelled' AND v_order.stock_deducted = true THEN
        FOR v_item IN
            SELECT product_id, quantity
            FROM public.online_order_items
            WHERE order_id = v_order.id AND shop_id = v_shop_id
            ORDER BY product_id ASC
        LOOP
            SELECT id, current_stock INTO v_prod
            FROM public.products
            WHERE id = v_item.product_id AND shop_id = v_shop_id
            FOR UPDATE;

            IF FOUND THEN
                v_next_stock := ROUND((v_prod.current_stock + v_item.quantity)::numeric, 2);

                UPDATE public.products
                SET current_stock = v_next_stock,
                    updated_at = now()
                WHERE id = v_prod.id AND shop_id = v_shop_id;

                INSERT INTO public.stock_movements (
                    shop_id, product_id, order_id, movement_type,
                    quantity_delta, stock_before, stock_after, created_by
                ) VALUES (
                    v_shop_id, v_prod.id, v_order.id, 'online_order_cancel_return',
                    v_item.quantity, v_prod.current_stock, v_next_stock, v_uid
                );
            END IF;
        END LOOP;
    END IF;

    UPDATE public.online_orders
    SET status = v_target_status,
        stock_deducted = CASE WHEN v_target_status = 'cancelled' THEN false ELSE stock_deducted END,
        confirmed_at = CASE WHEN v_target_status = 'confirmed' THEN now() ELSE confirmed_at END,
        shipped_at = CASE WHEN v_target_status = 'shipped' THEN now() ELSE shipped_at END,
        delivered_at = CASE WHEN v_target_status = 'delivered' THEN now() ELSE delivered_at END,
        cancelled_at = CASE WHEN v_target_status = 'cancelled' THEN now() ELSE cancelled_at END,
        cancelled_reason = CASE WHEN v_target_status = 'cancelled' THEN COALESCE(cancelled_reason, 'إلغاء بواسطة مدير النظام') ELSE cancelled_reason END,
        status_updated_by = v_uid,
        updated_at = now()
    WHERE id = v_order.id AND shop_id = v_shop_id;

    INSERT INTO public.audit_logs (
        shop_id, table_name, record_id, action, old_data, new_data,
        changed_by, actor_name, actor_role
    ) VALUES (
        v_shop_id,
        'online_orders',
        v_order.id,
        'STATUS_CHANGE',
        jsonb_build_object('status', v_order.status),
        jsonb_build_object(
            'status', v_target_status,
            'order_number', v_order.order_number,
            'details', format('تغيير حالة الطلب %s من %s إلى %s', v_order.order_number, v_order.status, v_target_status)
        ),
        v_uid,
        COALESCE(v_actor_name, 'مدير النظام'),
        'admin'
    );

    RETURN jsonb_build_object(
        'ok', true,
        'order_id', v_order.id,
        'order_number', v_order.order_number,
        'old_status', v_order.status,
        'new_status', v_target_status
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- 5b. auto_cancel_expired_new_orders (48-hour auto-cancel via pg_cron):
-- Cancels ONLY orders with status = 'new' AND created_at < now() - INTERVAL '48 hours'.
-- Uses FOR UPDATE SKIP LOCKED and the exact same stock_deducted guard & stock_movements audit.
CREATE OR REPLACE FUNCTION public.auto_cancel_expired_new_orders()
RETURNS JSONB AS $$
DECLARE
    v_order RECORD;
    v_item RECORD;
    v_prod RECORD;
    v_next_stock NUMERIC(12,2);
    v_cancelled_count INTEGER := 0;
    v_cancelled_numbers TEXT[] := ARRAY[]::TEXT[];
BEGIN
    FOR v_order IN
        SELECT *
        FROM public.online_orders
        WHERE status = 'new'
          AND created_at < now() - INTERVAL '48 hours'
        ORDER BY created_at ASC
        FOR UPDATE SKIP LOCKED
    LOOP
        -- Double-check status is still 'new' under lock
        IF v_order.status = 'new' THEN
            IF v_order.stock_deducted = true THEN
                FOR v_item IN
                    SELECT product_id, quantity
                    FROM public.online_order_items
                    WHERE order_id = v_order.id AND shop_id = v_order.shop_id
                    ORDER BY product_id ASC
                LOOP
                    SELECT id, current_stock INTO v_prod
                    FROM public.products
                    WHERE id = v_item.product_id AND shop_id = v_order.shop_id
                    FOR UPDATE;

                    IF FOUND THEN
                        v_next_stock := ROUND((v_prod.current_stock + v_item.quantity)::numeric, 2);

                        UPDATE public.products
                        SET current_stock = v_next_stock,
                            updated_at = now()
                        WHERE id = v_prod.id AND shop_id = v_order.shop_id;

                        INSERT INTO public.stock_movements (
                            shop_id, product_id, order_id, movement_type,
                            quantity_delta, stock_before, stock_after, created_by
                        ) VALUES (
                            v_order.shop_id, v_prod.id, v_order.id, 'online_order_cancel_return',
                            v_item.quantity, v_prod.current_stock, v_next_stock, NULL
                        );
                    END IF;
                END LOOP;
            END IF;

            UPDATE public.online_orders
            SET status = 'cancelled',
                stock_deducted = false,
                cancelled_at = now(),
                cancelled_reason = 'إلغاء تلقائي لعدم التأكيد خلال 48 ساعة',
                updated_at = now()
            WHERE id = v_order.id AND shop_id = v_order.shop_id;

            INSERT INTO public.audit_logs (
                shop_id, table_name, record_id, action, old_data, new_data,
                changed_by, actor_name, actor_role
            ) VALUES (
                v_order.shop_id,
                'online_orders',
                v_order.id,
                'AUTO_CANCEL_48H',
                jsonb_build_object('status', 'new'),
                jsonb_build_object(
                    'status', 'cancelled',
                    'order_number', v_order.order_number,
                    'details', format('إلغاء تلقائي للطلب %s بعد مرور أكثر من 48 ساعة بدون تأكيد وإرجاع المخزون', v_order.order_number)
                ),
                NULL,
                'النظام التلقائي (pg_cron)',
                'system'
            );

            v_cancelled_count := v_cancelled_count + 1;
            v_cancelled_numbers := array_append(v_cancelled_numbers, v_order.order_number);
        END IF;
    END LOOP;

    RETURN jsonb_build_object(
        'cancelled_count', v_cancelled_count,
        'cancelled_orders', v_cancelled_numbers
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- Schedule hourly pg_cron job for auto_cancel_expired_new_orders
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
        IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'auto-cancel-expired-new-orders') THEN
            PERFORM cron.unschedule('auto-cancel-expired-new-orders');
        END IF;
        PERFORM cron.schedule(
            'auto-cancel-expired-new-orders',
            '0 * * * *',
            'SELECT public.auto_cancel_expired_new_orders();'
        );
    END IF;
END $$;

-- ============================================================================
-- 6. The 3 store_api Functions (Fixed Count: 3 Functions Only)
-- ============================================================================

-- 6a. store_api.get_store_bootstrap()
CREATE OR REPLACE FUNCTION store_api.get_store_bootstrap()
RETURNS JSONB AS $$
DECLARE
    v_shop_id UUID;
    v_shop_name TEXT;
    v_settings RECORD;
    v_categories JSONB;
    v_governorates JSONB;
BEGIN
    SELECT shop_id INTO v_shop_id
    FROM store_api.store_config
    WHERE singleton = true
    LIMIT 1;

    IF v_shop_id IS NULL THEN
        RAISE EXCEPTION 'Store configuration is not initialized' USING ERRCODE = 'P0002';
    END IF;

    SELECT name INTO v_shop_name
    FROM public.shops
    WHERE id = v_shop_id AND deleted_at IS NULL
    LIMIT 1;

    SELECT is_open, closed_message
    INTO v_settings
    FROM public.store_settings
    WHERE shop_id = v_shop_id
    LIMIT 1;

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'id', c.id,
                'name', c.name,
                'sort_order', c.store_sort_order
            )
            ORDER BY c.store_sort_order ASC, c.name ASC
        ),
        '[]'::jsonb
    )
    INTO v_categories
    FROM public.categories c
    WHERE c.shop_id = v_shop_id
      AND c.deleted_at IS NULL
      AND c.is_store_visible = true
      AND c.is_store_locked = false
      AND NOT public.is_keys_category_name(c.name);

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'id', g.id,
                'code', g.code,
                'name_ar', g.name_ar,
                'delivery_fee', ROUND(g.delivery_fee::numeric, 2),
                'sort_order', g.sort_order
            )
            ORDER BY g.sort_order ASC, g.name_ar ASC
        ),
        '[]'::jsonb
    )
    INTO v_governorates
    FROM public.delivery_governorates g
    WHERE g.shop_id = v_shop_id
      AND g.is_active = true
      AND g.is_fee_configured = true;

    RETURN jsonb_build_object(
        'shop_name', COALESCE(v_shop_name, 'شفرة'),
        'is_open', COALESCE(v_settings.is_open, false),
        'closed_message', COALESCE(v_settings.closed_message, 'المتجر مغلق حالياً'),
        'categories', v_categories,
        'governorates', v_governorates
    );
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = store_api, public, pg_temp;

-- 6b. store_api.get_store_catalog()
-- Returns ONLY public display fields; never returns cost_price, extra_cost, barcode, or exact current_stock.
CREATE OR REPLACE FUNCTION store_api.get_store_catalog()
RETURNS JSONB AS $$
DECLARE
    v_shop_id UUID;
    v_is_open BOOLEAN;
    v_products JSONB;
BEGIN
    SELECT shop_id INTO v_shop_id
    FROM store_api.store_config
    WHERE singleton = true
    LIMIT 1;

    IF v_shop_id IS NULL THEN
        RETURN '[]'::jsonb;
    END IF;

    SELECT is_open INTO v_is_open
    FROM public.store_settings
    WHERE shop_id = v_shop_id
    LIMIT 1;

    IF COALESCE(v_is_open, false) = false THEN
        RETURN '[]'::jsonb;
    END IF;

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'id', p.id,
                'name', p.name,
                'price', ROUND(p.sale_price::numeric, 2),
                'category_id', c.id,
                'category_name', c.name,
                'store_description', COALESCE(sps.store_description, ''),
                'image_urls', COALESCE(sps.image_urls, ARRAY[]::TEXT[]),
                'is_featured', COALESCE(sps.is_featured, false),
                'is_best_seller', COALESCE(sps.is_best_seller, false),
                'sort_order', COALESCE(sps.sort_order, 100),
                'in_stock', (p.current_stock > 0)
            )
            ORDER BY COALESCE(sps.sort_order, 100) ASC, p.name ASC
        ),
        '[]'::jsonb
    )
    INTO v_products
    FROM public.products p
    JOIN public.store_product_settings sps
      ON sps.product_id = p.id AND sps.shop_id = p.shop_id
    JOIN public.categories c
      ON c.id = p.category_id AND c.shop_id = p.shop_id
    WHERE p.shop_id = v_shop_id
      AND p.deleted_at IS NULL
      AND p.is_active = true
      AND sps.is_visible = true
      AND c.deleted_at IS NULL
      AND c.is_store_visible = true
      AND c.is_store_locked = false
      AND NOT public.is_keys_category_name(c.name)
      AND NOT public.is_keys_category_name(p.category_name);

    RETURN v_products;
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = store_api, public, pg_temp;

-- 6c. store_api.place_online_order(...)
CREATE OR REPLACE FUNCTION store_api.place_online_order(
    p_idempotency_key TEXT,
    p_customer_name TEXT,
    p_customer_phone TEXT,
    p_governorate_id UUID,
    p_address TEXT,
    p_notes TEXT,
    p_items JSONB,
    p_client_ip_hash TEXT
)
RETURNS JSONB AS $$
DECLARE
    v_shop_id UUID;
    v_is_open BOOLEAN;
    v_unconfigured_govs INTEGER;
    v_idem_key TEXT := trim(COALESCE(p_idempotency_key, ''));
    v_existing_order RECORD;
    v_ip_hash TEXT := COALESCE(NULLIF(trim(p_client_ip_hash), ''), 'unknown');
    v_rl RECORD;
    v_clean_name TEXT := trim(COALESCE(p_customer_name, ''));
    v_clean_phone TEXT;
    v_clean_address TEXT := trim(COALESCE(p_address, ''));
    v_clean_notes TEXT := NULLIF(trim(COALESCE(p_notes, '')), '');
    v_open_orders_count INTEGER;
    v_gov RECORD;
    v_items_count INTEGER;
    v_total_pieces INTEGER := 0;
    v_req RECORD;
    v_prod RECORD;
    v_line_total NUMERIC(12,2);
    v_subtotal NUMERIC(12,2) := 0.00;
    v_total_amount NUMERIC(12,2);
    v_order_id UUID := gen_random_uuid();
    v_order_number TEXT;
    v_attempt INTEGER := 0;
    v_next_stock NUMERIC(12,2);
BEGIN
    -- 1. Resolve shop_id from singleton store_config
    SELECT shop_id INTO v_shop_id
    FROM store_api.store_config
    WHERE singleton = true
    LIMIT 1;

    IF v_shop_id IS NULL THEN
        RAISE EXCEPTION 'المتجر غير مهيأ' USING ERRCODE = 'P0002';
    END IF;

    -- 2. Validate idempotency key (NOT NULL / non-empty)
    IF v_idem_key = '' OR char_length(v_idem_key) > 128 THEN
        RAISE EXCEPTION 'مفتاح عدم التكرار (idempotency_key) مطلوب وغير فارغ'
            USING ERRCODE = '22023';
    END IF;

    -- Check if idempotency_key already exists for this shop
    SELECT id, order_number, status, subtotal, delivery_fee, total_amount, created_at
    INTO v_existing_order
    FROM public.online_orders
    WHERE shop_id = v_shop_id AND idempotency_key = v_idem_key
    LIMIT 1;

    IF FOUND THEN
        RAISE EXCEPTION 'تم إرسال هذا الطلب مسبقاً برقم (%)', v_existing_order.order_number
            USING ERRCODE = '23505';
    END IF;

    -- 3. Verify store is open and all active governorates have configured fees
    SELECT is_open INTO v_is_open
    FROM public.store_settings
    WHERE shop_id = v_shop_id
    LIMIT 1;

    IF COALESCE(v_is_open, false) = false THEN
        RAISE EXCEPTION 'المتجر مغلق حالياً ولا يستقبل طلبات جديدة'
            USING ERRCODE = '23514';
    END IF;

    SELECT COUNT(*) INTO v_unconfigured_govs
    FROM public.delivery_governorates
    WHERE shop_id = v_shop_id AND is_active = true AND is_fee_configured = false;

    IF v_unconfigured_govs > 0 THEN
        RAISE EXCEPTION 'أسعار التوصيل غير مكتملة لجميع المحافظات النشطة'
            USING ERRCODE = '23514';
    END IF;

    -- 4. Clean expired rate-limit records (< now() - 24h) and enforce IP rate limit
    DELETE FROM store_api.store_order_rate_limits
    WHERE window_started_at < now() - INTERVAL '24 hours';

    SELECT * INTO v_rl
    FROM store_api.store_order_rate_limits
    WHERE ip_hash = v_ip_hash
    FOR UPDATE;

    IF NOT FOUND THEN
        INSERT INTO store_api.store_order_rate_limits (ip_hash, window_started_at, attempt_count)
        VALUES (v_ip_hash, now(), 1);
    ELSE
        IF v_rl.window_started_at < now() - INTERVAL '15 minutes' THEN
            UPDATE store_api.store_order_rate_limits
            SET window_started_at = now(), attempt_count = 1
            WHERE ip_hash = v_ip_hash;
        ELSE
            IF v_rl.attempt_count >= 10 THEN
                RAISE EXCEPTION 'تم تجاوز الحد المسموح من المحاولات، يرجى الانتظار قليلاً'
                    USING ERRCODE = '42501';
            END IF;
            UPDATE store_api.store_order_rate_limits
            SET attempt_count = v_rl.attempt_count + 1
            WHERE ip_hash = v_ip_hash;
        END IF;
    END IF;

    -- 5. Validate customer name, address, notes, and normalize Egyptian phone number
    IF char_length(v_clean_name) < 2 OR char_length(v_clean_name) > 120 THEN
        RAISE EXCEPTION 'اسم العميل يجب أن يكون بين حرفين و120 حرفاً' USING ERRCODE = '22023';
    END IF;

    IF char_length(v_clean_address) < 5 OR char_length(v_clean_address) > 500 THEN
        RAISE EXCEPTION 'العنوان التفصيلي يجب أن يكون بين 5 و500 حرف' USING ERRCODE = '22023';
    END IF;

    -- Normalize phone: strip spaces/dashes, convert +20 / 0020 / 20 prefix to 0
    v_clean_phone := regexp_replace(COALESCE(p_customer_phone, ''), '[\s\-()]', '', 'g');
    IF v_clean_phone LIKE '+20%' THEN
        v_clean_phone := '0' || substr(v_clean_phone, 4);
    ELSIF v_clean_phone LIKE '0020%' THEN
        v_clean_phone := '0' || substr(v_clean_phone, 5);
    ELSIF v_clean_phone ~ '^201[0125][0-9]{8}$' THEN
        v_clean_phone := '0' || substr(v_clean_phone, 3);
    END IF;

    IF v_clean_phone !~ '^01[0125][0-9]{8}$' THEN
        RAISE EXCEPTION 'رقم الهاتف المصري غير صحيح (يجب أن يبدأ بـ 010 أو 011 أو 012 أو 015 ويتكون من 11 رقماً)'
            USING ERRCODE = '22023';
    END IF;

    -- Serialize concurrent requests for the same normalized phone using transaction advisory lock
    PERFORM pg_advisory_xact_lock(hashtext(v_shop_id::text || ':' || v_clean_phone));

    -- Enforce max 3 open orders per normalized phone
    SELECT COUNT(*) INTO v_open_orders_count
    FROM public.online_orders
    WHERE shop_id = v_shop_id
      AND customer_phone = v_clean_phone
      AND status IN ('new', 'confirmed', 'shipped');

    IF v_open_orders_count >= 3 THEN
        RAISE EXCEPTION 'عذراً، لديك بالفعل 3 طلبات مفتوحة قيد التنفيذ بهذا الرقم. لا يمكن إرسال طلب جديد قبل اكتمالها.'
            USING ERRCODE = '23514';
    END IF;

    -- 6. Validate governorate and read server-side delivery fee
    SELECT id, name_ar, ROUND(delivery_fee::numeric, 2) AS delivery_fee
    INTO v_gov
    FROM public.delivery_governorates
    WHERE id = p_governorate_id
      AND shop_id = v_shop_id
      AND is_active = true
      AND is_fee_configured = true
    LIMIT 1;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'المحافظة المختارة غير متاحة للتوصيل حالياً' USING ERRCODE = '22023';
    END IF;

    -- 7. Validate items JSONB structure & order limits (1..15 items, integer 1..5 per item, <= 20 total pieces)
    IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
        RAISE EXCEPTION 'قائمة الأصناف غير صالحة' USING ERRCODE = '22023';
    END IF;

    v_items_count := jsonb_array_length(p_items);
    IF v_items_count < 1 OR v_items_count > 15 THEN
        RAISE EXCEPTION 'عدد الأصناف في الطلب يجب أن يكون بين صنف واحد و15 صنفاً كحد أقصى'
            USING ERRCODE = '23514';
    END IF;

    -- Reject duplicate product_ids or non-integer/out-of-range quantities or client price/fee tampering fields
    FOR v_req IN
        SELECT
            elem,
            (elem->>'product_id') AS raw_product_id,
            (elem->>'quantity') AS raw_qty,
            jsonb_typeof(elem->'quantity') AS qty_type
        FROM jsonb_array_elements(p_items) AS elem
    LOOP
        -- Reject any payload attempting to inject price, unit_price, delivery_fee, discount, total
        IF (v_req.elem ? 'price')
           OR (v_req.elem ? 'unit_price')
           OR (v_req.elem ? 'line_total')
           OR (v_req.elem ? 'delivery_fee')
           OR (v_req.elem ? 'discount')
        THEN
            RAISE EXCEPTION 'غير مسموح بإرسال أسعار أو رسوم توصيل من العميل'
                USING ERRCODE = '22023';
        END IF;

        IF v_req.raw_product_id IS NULL OR v_req.raw_product_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
            RAISE EXCEPTION 'معرف الصنف غير صالح' USING ERRCODE = '22023';
        END IF;

        IF v_req.qty_type <> 'number' OR v_req.raw_qty IS NULL OR v_req.raw_qty !~ '^[0-9]+$' THEN
            RAISE EXCEPTION 'الكمية يجب أن تكون عدداً صحيحاً موجباً (بدون كسور)'
                USING ERRCODE = '22023';
        END IF;

        IF (v_req.raw_qty::integer) < 1 OR (v_req.raw_qty::integer) > 5 THEN
            RAISE EXCEPTION 'الكمية المسموحة للصنف الواحد من 1 إلى 5 قطع كحد أقصى'
                USING ERRCODE = '23514';
        END IF;

        v_total_pieces := v_total_pieces + (v_req.raw_qty::integer);
    END LOOP;

    IF v_total_pieces > 20 THEN
        RAISE EXCEPTION 'إجمالي عدد القطع في الطلب الواحد لا يمكن أن يتجاوز 20 قطعة (المطلوب: %)', v_total_pieces
            USING ERRCODE = '23514';
    END IF;

    -- Ensure no duplicate product_id rows in the same order
    IF (
        SELECT COUNT(DISTINCT (elem->>'product_id')::uuid)
        FROM jsonb_array_elements(p_items) AS elem
    ) <> v_items_count THEN
        RAISE EXCEPTION 'لا يمكن تكرار نفس الصنف في أكثر من سطر داخل نفس الطلب'
            USING ERRCODE = '22023';
    END IF;

    -- 8. Generate collision-checked random order number SHF-XXXXXXXX
    LOOP
        v_attempt := v_attempt + 1;
        v_order_number := 'SHF-' || upper(encode(gen_random_bytes(4), 'hex'));
        EXIT WHEN NOT EXISTS (
            SELECT 1 FROM public.online_orders
            WHERE shop_id = v_shop_id AND order_number = v_order_number
        );
        IF v_attempt > 20 THEN
            RAISE EXCEPTION 'تعذر توليد رقم طلب فريد، يرجى المحاولة مرة أخرى';
        END IF;
    END LOOP;

    -- 9. Lock products in deterministic UUID order (ORDER BY product_id FOR UPDATE),
    --    verify visibility, category lock/Keys check, and available stock, and compute subtotal.
    FOR v_req IN
        SELECT
            (elem->>'product_id')::uuid AS product_id,
            (elem->>'quantity')::integer AS qty
        FROM jsonb_array_elements(p_items) AS elem
        ORDER BY (elem->>'product_id')::uuid ASC
    LOOP
        SELECT
            p.id,
            p.name,
            p.sale_price,
            p.current_stock,
            p.is_active,
            p.deleted_at,
            p.category_id,
            p.category_name,
            sps.is_visible AS store_product_visible,
            c.name AS cat_table_name,
            c.is_store_visible AS cat_visible,
            c.is_store_locked AS cat_locked,
            c.deleted_at AS cat_deleted_at
        INTO v_prod
        FROM public.products p
        LEFT JOIN public.store_product_settings sps
          ON sps.product_id = p.id AND sps.shop_id = p.shop_id
        LEFT JOIN public.categories c
          ON c.id = p.category_id AND c.shop_id = p.shop_id
        WHERE p.id = v_req.product_id
          AND p.shop_id = v_shop_id
        FOR UPDATE OF p;

        IF NOT FOUND
           OR v_prod.deleted_at IS NOT NULL
           OR v_prod.is_active = false
           OR COALESCE(v_prod.store_product_visible, false) = false
           OR v_prod.category_id IS NULL
           OR v_prod.cat_deleted_at IS NOT NULL
           OR COALESCE(v_prod.cat_visible, false) = false
           OR COALESCE(v_prod.cat_locked, true) = true
           OR public.is_keys_category_name(v_prod.cat_table_name)
           OR public.is_keys_category_name(v_prod.category_name)
        THEN
            RAISE EXCEPTION 'الصنف المطلوب غير متاح للبيع في المتجر الإلكتروني'
                USING ERRCODE = '23514';
        END IF;

        IF v_prod.current_stock < v_req.qty OR v_prod.current_stock <= 0 THEN
            RAISE EXCEPTION 'الكمية المطلوبة من الصنف "%" غير متوفرة حالياً في المخزون', v_prod.name
                USING ERRCODE = '23514';
        END IF;

        v_line_total := ROUND((v_req.qty::numeric * v_prod.sale_price)::numeric, 2);
        v_subtotal := ROUND((v_subtotal + v_line_total)::numeric, 2);
    END LOOP;

    v_total_amount := ROUND((v_subtotal + v_gov.delivery_fee)::numeric, 2);

    -- 10. Insert order header
    INSERT INTO public.online_orders (
        id, shop_id, order_number, idempotency_key,
        customer_name, customer_phone, governorate_id, governorate_name,
        customer_address, notes, payment_method, status,
        items_count, total_pieces, subtotal, discount, tax_amount,
        delivery_fee, total_amount, stock_deducted, client_ip_hash
    ) VALUES (
        v_order_id, v_shop_id, v_order_number, v_idem_key,
        v_clean_name, v_clean_phone, v_gov.id, v_gov.name_ar,
        v_clean_address, v_clean_notes, 'cod', 'new',
        v_items_count, v_total_pieces, v_subtotal, 0.00, 0.00,
        v_gov.delivery_fee, v_total_amount, true, v_ip_hash
    );

    -- 11. Deduct stock, insert online_order_items, and record stock_movements
    FOR v_req IN
        SELECT
            (elem->>'product_id')::uuid AS product_id,
            (elem->>'quantity')::integer AS qty
        FROM jsonb_array_elements(p_items) AS elem
        ORDER BY (elem->>'product_id')::uuid ASC
    LOOP
        SELECT id, name, sale_price, current_stock
        INTO v_prod
        FROM public.products
        WHERE id = v_req.product_id AND shop_id = v_shop_id;

        v_line_total := ROUND((v_req.qty::numeric * v_prod.sale_price)::numeric, 2);
        v_next_stock := ROUND((v_prod.current_stock - v_req.qty)::numeric, 2);

        UPDATE public.products
        SET current_stock = v_next_stock,
            updated_at = now()
        WHERE id = v_prod.id AND shop_id = v_shop_id;

        INSERT INTO public.online_order_items (
            shop_id, order_id, product_id, product_name,
            quantity, unit_price, line_total
        ) VALUES (
            v_shop_id, v_order_id, v_prod.id, v_prod.name,
            v_req.qty, ROUND(v_prod.sale_price::numeric, 2), v_line_total
        );

        INSERT INTO public.stock_movements (
            shop_id, product_id, order_id, movement_type,
            quantity_delta, stock_before, stock_after, created_by
        ) VALUES (
            v_shop_id, v_prod.id, v_order_id, 'online_order_place',
            -v_req.qty, v_prod.current_stock, v_next_stock, NULL
        );
    END LOOP;

    RETURN jsonb_build_object(
        'ok', true,
        'order_id', v_order_id,
        'order_number', v_order_number,
        'status', 'new',
        'payment_method', 'cod',
        'customer_name', v_clean_name,
        'customer_phone', v_clean_phone,
        'governorate_name', v_gov.name_ar,
        'customer_address', v_clean_address,
        'items_count', v_items_count,
        'total_pieces', v_total_pieces,
        'subtotal', v_subtotal,
        'delivery_fee', v_gov.delivery_fee,
        'total_amount', v_total_amount,
        'created_at', now()
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = store_api, public, extensions, pg_temp;

-- ============================================================================
-- 7. Storage Bucket store-product-images & Strict RLS
-- ============================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'store-product-images',
    'store-product-images',
    true,
    5242880,
    ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

-- No SELECT policy on storage.objects for store-product-images (blocks anon/cashier .list()),
-- while public = true on the bucket still serves direct object URLs.
DROP POLICY IF EXISTS "Admin uploads store product images" ON storage.objects;
CREATE POLICY "Admin uploads store product images"
    ON storage.objects FOR INSERT TO authenticated
    WITH CHECK (
        bucket_id = 'store-product-images'
        AND public.get_current_user_role() = 'admin'
    );

DROP POLICY IF EXISTS "Admin updates store product images" ON storage.objects;
CREATE POLICY "Admin updates store product images"
    ON storage.objects FOR UPDATE TO authenticated
    USING (
        bucket_id = 'store-product-images'
        AND public.get_current_user_role() = 'admin'
    )
    WITH CHECK (
        bucket_id = 'store-product-images'
        AND public.get_current_user_role() = 'admin'
    );

DROP POLICY IF EXISTS "Admin deletes store product images" ON storage.objects;
CREATE POLICY "Admin deletes store product images"
    ON storage.objects FOR DELETE TO authenticated
    USING (
        bucket_id = 'store-product-images'
        AND public.get_current_user_role() = 'admin'
    );

-- ============================================================================
-- 8. RLS Policies on New public Tables & Categories
-- ============================================================================

ALTER TABLE public.store_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.store_product_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_governorates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.online_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.online_order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_movements ENABLE ROW LEVEL SECURITY;

-- categories: everyone in the shop can view; admin (or products.create/edit) can manage,
-- while store visibility/lock settings are protected by trigger & admin role
DROP POLICY IF EXISTS "Users can only access their shop categories" ON public.categories;
DROP POLICY IF EXISTS "Shop isolation policy on categories" ON public.categories;
DROP POLICY IF EXISTS "Shop members view categories" ON public.categories;
CREATE POLICY "Shop members view categories"
    ON public.categories FOR SELECT TO authenticated
    USING (shop_id = public.get_current_user_shop_id());

DROP POLICY IF EXISTS "Admin manages categories" ON public.categories;
CREATE POLICY "Admin manages categories"
    ON public.categories FOR ALL TO authenticated
    USING (shop_id = public.get_current_user_shop_id() AND public.get_current_user_role() = 'admin')
    WITH CHECK (shop_id = public.get_current_user_shop_id() AND public.get_current_user_role() = 'admin');

-- store_settings: readable by shop members, writable by admin only
DROP POLICY IF EXISTS "Shop members view store_settings" ON public.store_settings;
CREATE POLICY "Shop members view store_settings"
    ON public.store_settings FOR SELECT TO authenticated
    USING (shop_id = public.get_current_user_shop_id());

DROP POLICY IF EXISTS "Admin manages store_settings" ON public.store_settings;
CREATE POLICY "Admin manages store_settings"
    ON public.store_settings FOR ALL TO authenticated
    USING (shop_id = public.get_current_user_shop_id() AND public.get_current_user_role() = 'admin')
    WITH CHECK (shop_id = public.get_current_user_shop_id() AND public.get_current_user_role() = 'admin');

-- store_product_settings: readable by shop members, writable by admin only
DROP POLICY IF EXISTS "Shop members view store_product_settings" ON public.store_product_settings;
CREATE POLICY "Shop members view store_product_settings"
    ON public.store_product_settings FOR SELECT TO authenticated
    USING (shop_id = public.get_current_user_shop_id());

DROP POLICY IF EXISTS "Admin manages store_product_settings" ON public.store_product_settings;
CREATE POLICY "Admin manages store_product_settings"
    ON public.store_product_settings FOR ALL TO authenticated
    USING (shop_id = public.get_current_user_shop_id() AND public.get_current_user_role() = 'admin')
    WITH CHECK (shop_id = public.get_current_user_shop_id() AND public.get_current_user_role() = 'admin');

-- delivery_governorates: readable by shop members, writable by admin only
DROP POLICY IF EXISTS "Shop members view delivery_governorates" ON public.delivery_governorates;
CREATE POLICY "Shop members view delivery_governorates"
    ON public.delivery_governorates FOR SELECT TO authenticated
    USING (shop_id = public.get_current_user_shop_id());

DROP POLICY IF EXISTS "Admin manages delivery_governorates" ON public.delivery_governorates;
CREATE POLICY "Admin manages delivery_governorates"
    ON public.delivery_governorates FOR ALL TO authenticated
    USING (shop_id = public.get_current_user_shop_id() AND public.get_current_user_role() = 'admin')
    WITH CHECK (shop_id = public.get_current_user_shop_id() AND public.get_current_user_role() = 'admin');

-- online_orders & online_order_items & stock_movements:
-- Everyone with dashboard access (online_orders.view /admin/cashier/accountant) can SELECT.
-- Direct INSERT/UPDATE/DELETE via table RLS is blocked for everyone (even Admin);
-- all status changes go strictly through public.admin_update_online_order_status.
DROP POLICY IF EXISTS "Shop members view online_orders" ON public.online_orders;
CREATE POLICY "Shop members view online_orders"
    ON public.online_orders FOR SELECT TO authenticated
    USING (
        shop_id = public.get_current_user_shop_id()
        AND (
            public.get_current_user_role() IN ('admin', 'cashier', 'accountant')
            OR public.has_permission('online_orders.view')
        )
    );

DROP POLICY IF EXISTS "Shop members view online_order_items" ON public.online_order_items;
CREATE POLICY "Shop members view online_order_items"
    ON public.online_order_items FOR SELECT TO authenticated
    USING (
        shop_id = public.get_current_user_shop_id()
        AND (
            public.get_current_user_role() IN ('admin', 'cashier', 'accountant')
            OR public.has_permission('online_orders.view')
        )
    );

DROP POLICY IF EXISTS "Shop members view stock_movements" ON public.stock_movements;
CREATE POLICY "Shop members view stock_movements"
    ON public.stock_movements FOR SELECT TO authenticated
    USING (
        shop_id = public.get_current_user_shop_id()
        AND (
            public.get_current_user_role() IN ('admin', 'cashier', 'accountant')
            OR public.has_permission('online_orders.view')
            OR public.has_permission('inventory.view')
        )
    );

-- Also drop the legacy "{public} FOR ALL" policies from Migration 1 so anon never evaluates them
DO $$
DECLARE
    pol RECORD;
BEGIN
    FOR pol IN
        SELECT tablename, policyname
        FROM pg_policies
        WHERE schemaname = 'public'
          AND 'public' = ANY(roles)
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol.policyname, pol.tablename);
    END LOOP;
END $$;

-- ============================================================================
-- 9. Isolation of store_api & Hardening of public Schema
--    (Section 3-a & Section 4-a, Mandatory Condition #5)
-- ============================================================================

-- 9a. Lock down store_api completely: only store_api_role can execute the 3 store_api RPCs
ALTER TABLE store_api.store_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE store_api.store_order_rate_limits ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON SCHEMA store_api FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL TABLES IN SCHEMA store_api FROM PUBLIC, anon, authenticated, store_api_role;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA store_api FROM PUBLIC, anon, authenticated, store_api_role;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA store_api FROM PUBLIC, anon, authenticated, store_api_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA store_api REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated, store_api_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA store_api REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated, store_api_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA store_api REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated, store_api_role;

GRANT USAGE ON SCHEMA extensions TO store_api_role;
GRANT USAGE ON SCHEMA store_api TO store_api_role, service_role;
GRANT EXECUTE ON FUNCTION store_api.get_store_bootstrap() TO store_api_role;
GRANT EXECUTE ON FUNCTION store_api.get_store_catalog() TO store_api_role;
GRANT EXECUTE ON FUNCTION store_api.place_online_order(TEXT, TEXT, TEXT, UUID, TEXT, TEXT, JSONB, TEXT) TO store_api_role;

-- Ensure store_api_role has no access to public tables or functions directly
REVOKE ALL ON SCHEMA public FROM store_api_role;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM store_api_role;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM store_api_role;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM store_api_role;

-- 9b. Harden public schema tables and functions against anon and PUBLIC
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC, anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM PUBLIC, anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon;

-- Grant table privileges on new public tables to authenticated and service_role
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.store_settings,
    public.store_product_settings,
    public.delivery_governorates
TO authenticated;

-- online_orders, online_order_items, stock_movements are SELECT-only for authenticated
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE
    public.online_orders,
    public.online_order_items,
    public.stock_movements
FROM authenticated;
GRANT SELECT ON TABLE
    public.online_orders,
    public.online_order_items,
    public.stock_movements
TO authenticated;

-- login_attempts should only be accessible by service_role (never authenticated or anon)
REVOKE ALL ON TABLE public.login_attempts FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.login_attempts TO service_role;

GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;

-- 9c. Explicit least-privilege function grants in public schema:
-- 1) anon gets ONLY public.get_public_shop_name() (owned by postgres)
ALTER FUNCTION public.get_public_shop_name() OWNER TO postgres;
GRANT EXECUTE ON FUNCTION public.get_public_shop_name() TO anon, authenticated, service_role;

-- 2) Login rate-limit RPCs are restricted to service_role ONLY (closes record_failed_login lockout vulnerability)
REVOKE EXECUTE ON FUNCTION public.check_login_rate_limit(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.record_failed_login(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.clear_login_rate_limit(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_login_rate_limit(TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_failed_login(TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.clear_login_rate_limit(TEXT, TEXT) TO service_role;

-- 3) Authenticated dashboard RPCs & helpers
GRANT EXECUTE ON FUNCTION public.get_current_user_shop_id() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_current_user_role() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.has_permission(TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.finalize_user_login(TEXT, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_middleware_auth_context() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.process_sale_return(UUID, UUID, NUMERIC, NUMERIC, TEXT, BOOLEAN, TEXT, UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.seed_shop_rbac(UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.adjust_product_stock_delta(UUID, NUMERIC, BOOLEAN) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.adjust_opening_stock_delta(UUID, NUMERIC, NUMERIC) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_update_online_order_status(UUID, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.normalize_arabic_category_name(TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_keys_category_name(TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.auto_cancel_expired_new_orders() TO service_role;

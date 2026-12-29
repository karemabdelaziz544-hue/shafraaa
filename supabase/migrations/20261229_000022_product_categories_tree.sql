-- =============================================================================
-- Migration 22: Hierarchical Product Categories Tree & Mandatory category_id
-- File: supabase/migrations/20261229_000022_product_categories_tree.sql
-- Idempotent, zero data loss.
-- Does NOT touch: is_keys_category_name, trg_lock_keys_category,
-- enforce_keys_category_lock_trigger, store_api.*, or categories RLS policies.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- A1. Extend public.categories with parent_id and sort_order + index
-- -----------------------------------------------------------------------------
ALTER TABLE public.categories
    ADD COLUMN IF NOT EXISTS parent_id UUID REFERENCES public.categories(id) ON DELETE RESTRICT;

ALTER TABLE public.categories
    ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 100;

CREATE INDEX IF NOT EXISTS idx_categories_shop_parent_sort
    ON public.categories (shop_id, parent_id, sort_order);

-- -----------------------------------------------------------------------------
-- A2. Dedupe pass BEFORE creating the unique index (per shop, active rows only)
-- Keep the oldest row (created_at ASC, id ASC). Repoint products.category_id
-- (and any child categories.parent_id) to the keeper, then soft-delete duplicates.
-- Do NOT touch is_store_locked / is_store_visible on the keeper.
-- -----------------------------------------------------------------------------
DO $$
DECLARE
    v_grp RECORD;
    v_dup RECORD;
    v_keeper_id UUID;
BEGIN
    FOR v_grp IN
        SELECT
            shop_id,
            COALESCE(parent_id, '00000000-0000-0000-0000-000000000000'::uuid) AS norm_parent_id,
            lower(btrim(name)) AS norm_name
        FROM public.categories
        WHERE deleted_at IS NULL
        GROUP BY
            shop_id,
            COALESCE(parent_id, '00000000-0000-0000-0000-000000000000'::uuid),
            lower(btrim(name))
        HAVING COUNT(*) > 1
    LOOP
        SELECT id INTO v_keeper_id
        FROM public.categories
        WHERE deleted_at IS NULL
          AND shop_id = v_grp.shop_id
          AND COALESCE(parent_id, '00000000-0000-0000-0000-000000000000'::uuid) = v_grp.norm_parent_id
          AND lower(btrim(name)) = v_grp.norm_name
        ORDER BY created_at ASC, id ASC
        LIMIT 1;

        FOR v_dup IN
            SELECT id
            FROM public.categories
            WHERE deleted_at IS NULL
              AND shop_id = v_grp.shop_id
              AND COALESCE(parent_id, '00000000-0000-0000-0000-000000000000'::uuid) = v_grp.norm_parent_id
              AND lower(btrim(name)) = v_grp.norm_name
              AND id <> v_keeper_id
        LOOP
            UPDATE public.products
            SET category_id = v_keeper_id
            WHERE category_id = v_dup.id;

            UPDATE public.categories
            SET parent_id = v_keeper_id
            WHERE parent_id = v_dup.id;

            UPDATE public.categories
            SET deleted_at = now()
            WHERE id = v_dup.id;
        END LOOP;
    END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- A3. Unique index allowing same name under different parents
-- -----------------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS ux_categories_shop_parent_name
    ON public.categories (
        shop_id,
        COALESCE(parent_id, '00000000-0000-0000-0000-000000000000'::uuid),
        lower(btrim(name))
    )
    WHERE deleted_at IS NULL;

-- -----------------------------------------------------------------------------
-- A4. Tree integrity trigger (self-parent, cross-shop, deleted parent, cycles, depth > 10)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_category_tree_integrity()
RETURNS TRIGGER AS $$
DECLARE
    v_cur_id UUID;
    v_cur_parent UUID;
    v_cur_shop UUID;
    v_cur_deleted TIMESTAMPTZ;
    v_ancestor_depth INTEGER := 0;
    v_subtree_depth INTEGER := 0;
    v_visited UUID[] := ARRAY[]::UUID[];
BEGIN
    NEW.name := btrim(COALESCE(NEW.name, ''));
    IF char_length(NEW.name) = 0 THEN
        RAISE EXCEPTION 'يجب إدخال اسم القسم' USING ERRCODE = '22023';
    END IF;

    IF NEW.parent_id IS NULL THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'UPDATE' AND NEW.parent_id = NEW.id THEN
        RAISE EXCEPTION 'لا يمكن جعل القسم أباً لنفسه' USING ERRCODE = '23514';
    END IF;

    -- Verify direct parent exists, is not deleted, and belongs to the same shop
    SELECT id, parent_id, shop_id, deleted_at
    INTO v_cur_id, v_cur_parent, v_cur_shop, v_cur_deleted
    FROM public.categories
    WHERE id = NEW.parent_id
    LIMIT 1;

    IF NOT FOUND OR v_cur_deleted IS NOT NULL OR v_cur_shop <> NEW.shop_id THEN
        RAISE EXCEPTION 'القسم الأب غير موجود أو محذوف أو ينتمي لمتجر آخر' USING ERRCODE = '23514';
    END IF;

    -- Walk up ancestors to reject cycles and depth > 10
    v_cur_id := NEW.parent_id;
    WHILE v_cur_id IS NOT NULL LOOP
        IF TG_OP = 'UPDATE' AND v_cur_id = NEW.id THEN
            RAISE EXCEPTION 'لا يمكن نقل القسم داخل نفسه أو داخل أحد أقسامه الفرعية (دورة مغلقة)'
                USING ERRCODE = '23514';
        END IF;

        IF v_cur_id = ANY(v_visited) THEN
            RAISE EXCEPTION 'تم اكتشاف دورة مغلقة في شجرة الأقسام' USING ERRCODE = '23514';
        END IF;
        v_visited := array_append(v_visited, v_cur_id);

        v_ancestor_depth := v_ancestor_depth + 1;
        IF v_ancestor_depth + 1 > 10 THEN
            RAISE EXCEPTION 'لا يمكن تجاوز الحد الأقصى لعمق شجرة الأقسام (10 مستويات)'
                USING ERRCODE = '23514';
        END IF;

        SELECT parent_id, shop_id, deleted_at
        INTO v_cur_parent, v_cur_shop, v_cur_deleted
        FROM public.categories
        WHERE id = v_cur_id
        LIMIT 1;

        IF NOT FOUND OR v_cur_deleted IS NOT NULL OR v_cur_shop <> NEW.shop_id THEN
            RAISE EXCEPTION 'القسم الأب غير موجود أو محذوف أو ينتمي لمتجر آخر' USING ERRCODE = '23514';
        END IF;

        v_cur_id := v_cur_parent;
    END LOOP;

    -- When moving an existing node with children, ensure its subtree doesn't push total depth > 10
    IF TG_OP = 'UPDATE' AND NEW.parent_id IS DISTINCT FROM OLD.parent_id THEN
        WITH RECURSIVE sub AS (
            SELECT id, 0 AS lvl
            FROM public.categories
            WHERE parent_id = NEW.id AND deleted_at IS NULL
            UNION ALL
            SELECT c.id, s.lvl + 1
            FROM public.categories c
            JOIN sub s ON c.parent_id = s.id
            WHERE c.deleted_at IS NULL AND s.lvl < 20
        )
        SELECT COALESCE(MAX(lvl + 1), 0) INTO v_subtree_depth FROM sub;

        IF v_ancestor_depth + 1 + v_subtree_depth > 10 THEN
            RAISE EXCEPTION 'لا يمكن تجاوز الحد الأقصى لعمق شجرة الأقسام (10 مستويات) بعد نقل الأقسام الفرعية'
                USING ERRCODE = '23514';
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

DROP TRIGGER IF EXISTS trg_category_tree_integrity ON public.categories;
CREATE TRIGGER trg_category_tree_integrity
    BEFORE INSERT OR UPDATE ON public.categories
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_category_tree_integrity();

-- -----------------------------------------------------------------------------
-- A5. Helper function: public.category_path(p_category_id UUID) RETURNS TEXT
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.category_path(p_category_id UUID)
RETURNS TEXT AS $$
DECLARE
    v_cur_id UUID := p_category_id;
    v_parent_id UUID;
    v_name TEXT;
    v_parts TEXT[] := ARRAY[]::TEXT[];
    v_visited UUID[] := ARRAY[]::UUID[];
    v_depth INTEGER := 0;
BEGIN
    IF p_category_id IS NULL THEN
        RETURN NULL;
    END IF;

    WHILE v_cur_id IS NOT NULL AND v_depth < 10 LOOP
        IF v_cur_id = ANY(v_visited) THEN
            EXIT;
        END IF;
        v_visited := array_append(v_visited, v_cur_id);

        SELECT name, parent_id
        INTO v_name, v_parent_id
        FROM public.categories
        WHERE id = v_cur_id
        LIMIT 1;

        IF NOT FOUND THEN
            EXIT;
        END IF;

        v_parts := array_prepend(v_name, v_parts);
        v_cur_id := v_parent_id;
        v_depth := v_depth + 1;
    END LOOP;

    IF array_length(v_parts, 1) IS NULL THEN
        RETURN NULL;
    END IF;

    RETURN array_to_string(v_parts, ' › ');
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp;

REVOKE EXECUTE ON FUNCTION public.category_path(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.category_path(UUID) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- A6. Make public.products.category_id mandatory (NOT NULL) + ON DELETE RESTRICT
-- Only create 'عام' for shops that currently have products with category_id IS NULL.
-- -----------------------------------------------------------------------------
DO $$
DECLARE
    v_shop RECORD;
    v_general_id UUID;
BEGIN
    FOR v_shop IN
        SELECT DISTINCT shop_id
        FROM public.products
        WHERE category_id IS NULL
    LOOP
        SELECT id INTO v_general_id
        FROM public.categories
        WHERE shop_id = v_shop.shop_id
          AND deleted_at IS NULL
          AND parent_id IS NULL
          AND lower(btrim(name)) = lower('عام')
        ORDER BY created_at ASC, id ASC
        LIMIT 1;

        IF v_general_id IS NULL THEN
            SELECT id INTO v_general_id
            FROM public.categories
            WHERE shop_id = v_shop.shop_id
              AND deleted_at IS NULL
              AND lower(btrim(name)) = lower('عام')
            ORDER BY created_at ASC, id ASC
            LIMIT 1;
        END IF;

        IF v_general_id IS NULL THEN
            INSERT INTO public.categories (
                shop_id, name, parent_id, sort_order, is_store_locked, is_store_visible, store_sort_order
            ) VALUES (
                v_shop.shop_id, 'عام', NULL, 100, false, false, 100
            )
            RETURNING id INTO v_general_id;
        END IF;

        UPDATE public.products
        SET category_id = v_general_id,
            category_name = 'عام'
        WHERE shop_id = v_shop.shop_id
          AND category_id IS NULL;
    END LOOP;
END $$;

ALTER TABLE public.products
    ALTER COLUMN category_id SET NOT NULL;

DO $$
DECLARE
    v_con_exists BOOLEAN;
BEGIN
    SELECT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'products_category_id_fkey'
          AND conrelid = 'public.products'::regclass
    ) INTO v_con_exists;

    IF v_con_exists THEN
        ALTER TABLE public.products DROP CONSTRAINT products_category_id_fkey;
    END IF;

    ALTER TABLE public.products
        ADD CONSTRAINT products_category_id_fkey
        FOREIGN KEY (category_id)
        REFERENCES public.categories(id)
        ON DELETE RESTRICT;
END $$;

-- -----------------------------------------------------------------------------
-- A7. Update public.sync_product_category_trigger()
-- Keep trg_sync_product_category BEFORE INSERT OR UPDATE ON public.products
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sync_product_category_trigger()
RETURNS TRIGGER AS $$
DECLARE
    v_cat_id UUID;
    v_cat_name TEXT;
    v_found_name TEXT;
    v_is_keys BOOLEAN;
BEGIN
    IF NEW.category_id IS NOT NULL THEN
        SELECT id, name INTO v_cat_id, v_found_name
        FROM public.categories
        WHERE id = NEW.category_id
          AND shop_id = NEW.shop_id
          AND deleted_at IS NULL
        LIMIT 1;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'يجب اختيار قسم صالح للصنف' USING ERRCODE = '22023';
        END IF;

        NEW.category_name := v_found_name;
        RETURN NEW;
    END IF;

    -- Fallback path for callers passing only category_name (e.g. Excel importer / v1 RPC)
    v_cat_name := btrim(COALESCE(NEW.category_name, ''));
    IF v_cat_name = '' THEN
        v_cat_name := 'عام';
    END IF;

    SELECT id, name INTO v_cat_id, v_found_name
    FROM public.categories
    WHERE shop_id = NEW.shop_id
      AND deleted_at IS NULL
      AND lower(btrim(name)) = lower(v_cat_name)
    ORDER BY (parent_id IS NULL) DESC, created_at ASC, id ASC
    LIMIT 1;

    IF NOT FOUND THEN
        v_is_keys := public.is_keys_category_name(v_cat_name);
        INSERT INTO public.categories (
            shop_id, name, parent_id, sort_order, is_store_locked, is_store_visible, store_sort_order
        ) VALUES (
            NEW.shop_id, v_cat_name, NULL, 100, v_is_keys, false, 100
        )
        ON CONFLICT DO NOTHING
        RETURNING id, name INTO v_cat_id, v_found_name;

        IF v_cat_id IS NULL THEN
            SELECT id, name INTO v_cat_id, v_found_name
            FROM public.categories
            WHERE shop_id = NEW.shop_id
              AND deleted_at IS NULL
              AND lower(btrim(name)) = lower(v_cat_name)
            ORDER BY (parent_id IS NULL) DESC, created_at ASC, id ASC
            LIMIT 1;
        END IF;
    END IF;

    NEW.category_id := v_cat_id;
    NEW.category_name := COALESCE(v_found_name, v_cat_name);
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

DROP TRIGGER IF EXISTS trg_sync_product_category ON public.products;
CREATE TRIGGER trg_sync_product_category
    BEFORE INSERT OR UPDATE ON public.products
    FOR EACH ROW
    EXECUTE FUNCTION public.sync_product_category_trigger();

-- -----------------------------------------------------------------------------
-- A8. New RPC: public.create_product_with_opening_stock_v2 (old v1 untouched)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_product_with_opening_stock_v2(
    p_name TEXT,
    p_barcode TEXT DEFAULT NULL,
    p_category_id UUID DEFAULT NULL,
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
    v_cat_name TEXT;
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

    IF p_category_id IS NULL THEN
        RAISE EXCEPTION 'يجب اختيار قسم صالح للصنف' USING ERRCODE = '22023';
    END IF;

    SELECT name INTO v_cat_name
    FROM public.categories
    WHERE id = p_category_id
      AND shop_id = v_shop_id
      AND deleted_at IS NULL
    LIMIT 1;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'يجب اختيار قسم صالح للصنف' USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.products (
        id, shop_id, name, barcode, category_id, category_name,
        cost_price, extra_cost, sale_price,
        opening_stock, current_stock, min_stock_alert, unit
    ) VALUES (
        v_prod_id, v_shop_id, v_name, v_barcode, p_category_id, v_cat_name,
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
            'category_id', p_category_id,
            'category_name', v_cat_name,
            'opening_stock', v_opening,
            'details', format('إضافة منتج جديد: %s (القسم: %s، رصيد افتتاحي %s)', v_name, v_cat_name, v_opening)
        ),
        v_uid, COALESCE(v_actor_name, 'الإدارة'), v_role
    );

    RETURN jsonb_build_object(
        'ok', true,
        'product_id', v_prod_id,
        'category_id', p_category_id,
        'category_name', v_cat_name,
        'movement_id', v_movement_id,
        'opening_stock', v_opening,
        'current_stock', v_opening
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

REVOKE EXECUTE ON FUNCTION public.create_product_with_opening_stock_v2(TEXT, TEXT, UUID, NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_product_with_opening_stock_v2(TEXT, TEXT, UUID, NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC, TEXT) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- A9. Update public.seed_shop_rbac to include categories.view & categories.manage
-- Seed existing shops + plain idempotent inserts into public.role_permissions
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.seed_shop_rbac(p_shop_id UUID)
RETURNS VOID AS $$
DECLARE
    all_perms TEXT[] := ARRAY[
        'dashboard.view', 'finance.view_cost_profit', 'export.data',
        'pos.view', 'pos.create', 'pos.apply_discount', 'sales.view', 'sales.view_all', 'sales.process_return',
        'products.view', 'products.create', 'products.edit', 'products.delete',
        'categories.view', 'categories.manage',
        'customers.view', 'customers.create', 'customers.edit', 'customers.collect_payment',
        'suppliers.view', 'suppliers.manage',
        'inventory.view', 'inventory.manage',
        'expenses.view', 'expenses.create',
        'drawer.view', 'drawer.open_close', 'drawer.reopen',
        'reports.view', 'withdrawals.view', 'withdrawals.create',
        'import.view', 'import.execute',
        'settings.view', 'settings.manage',
        'users.manage', 'audit.view',
        'online_orders.view', 'online_orders.manage', 'store_settings.manage',
        'employees.view', 'employees.manage',
        'closing.view', 'closing.manage'
    ];
    cashier_defaults TEXT[] := ARRAY[
        'pos.view', 'pos.create', 'sales.view', 'sales.process_return',
        'customers.view', 'customers.create', 'online_orders.view'
    ];
    accountant_defaults TEXT[] := ARRAY[
        'expenses.view', 'expenses.create',
        'suppliers.view', 'suppliers.manage',
        'reports.view', 'inventory.view', 'drawer.view',
        'finance.view_cost_profit', 'export.data',
        'online_orders.view', 'employees.view', 'closing.view'
    ];
    perm TEXT;
BEGIN
    INSERT INTO public.roles (shop_id, role_key, display_name, description) VALUES
        (p_shop_id, 'admin', 'مدير النظام (المالك)', 'صلاحيات كاملة لإدارة المحل والمستخدمين'),
        (p_shop_id, 'cashier', 'كاشير', 'نقطة البيع والفواتير الخاصة والعملاء'),
        (p_shop_id, 'accountant', 'محاسب', 'المصروفات والموردين والتقارير والمخزون وتاريخ الدرج')
    ON CONFLICT (shop_id, role_key) DO NOTHING;

    FOREACH perm IN ARRAY all_perms LOOP
        INSERT INTO public.role_permissions (shop_id, role_key, permission_key, allowed)
        VALUES (p_shop_id, 'admin', perm, true)
        ON CONFLICT (shop_id, role_key, permission_key) DO NOTHING;

        INSERT INTO public.role_permissions (shop_id, role_key, permission_key, allowed)
        VALUES (p_shop_id, 'cashier', perm, perm = ANY(cashier_defaults))
        ON CONFLICT (shop_id, role_key, permission_key) DO NOTHING;

        INSERT INTO public.role_permissions (shop_id, role_key, permission_key, allowed)
        VALUES (p_shop_id, 'accountant', perm, perm = ANY(accountant_defaults))
        ON CONFLICT (shop_id, role_key, permission_key) DO NOTHING;
    END LOOP;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

GRANT EXECUTE ON FUNCTION public.seed_shop_rbac(UUID) TO authenticated, service_role;

DO $$
DECLARE
    s RECORD;
BEGIN
    FOR s IN SELECT id FROM public.shops LOOP
        PERFORM public.seed_shop_rbac(s.id);
    END LOOP;
END $$;

INSERT INTO public.role_permissions (shop_id, role_key, permission_key, allowed)
SELECT s.id, r.role_key, p.permission_key, (r.role_key = 'admin')
FROM public.shops s
CROSS JOIN (VALUES ('admin'), ('cashier'), ('accountant')) AS r(role_key)
CROSS JOIN (VALUES ('categories.view'), ('categories.manage')) AS p(permission_key)
ON CONFLICT (shop_id, role_key, permission_key) DO NOTHING;

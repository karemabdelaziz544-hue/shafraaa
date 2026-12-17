-- ============================================================================
-- Migration 18: Multiple Shop Owners (shop_owners) & Owner-Specific Withdrawals
-- - Creates public.shop_owners scoped by shop_id with RLS mirroring owner_withdrawals
-- - Adds owner_id to public.owner_withdrawals, backfills one owner per shop from
--   shops.owner_name, links all existing owner_withdrawals, then sets NOT NULL
-- ============================================================================

-- 1. Create shop_owners table
CREATE TABLE IF NOT EXISTS public.shop_owners (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (char_length(trim(name)) >= 1),
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_shop_owners_shop_id
    ON public.shop_owners (shop_id);

-- 2. Add owner_id (nullable initially) to owner_withdrawals
ALTER TABLE public.owner_withdrawals
    ADD COLUMN IF NOT EXISTS owner_id UUID NULL REFERENCES public.shop_owners(id);

CREATE INDEX IF NOT EXISTS idx_owner_withdrawals_owner_id
    ON public.owner_withdrawals (shop_id, owner_id);

-- 3. Backfill one owner per shop from shops.owner_name and link existing owner_withdrawals
DO $$
DECLARE
    v_shop RECORD;
    v_owner_id UUID;
    v_has_cash_cap_trigger BOOLEAN := false;
BEGIN
    SELECT EXISTS (
        SELECT 1
        FROM pg_trigger t
        JOIN pg_class c ON c.oid = t.tgrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relname = 'owner_withdrawals'
          AND t.tgname = 'trg_enforce_withdrawal_cash_cap'
          AND NOT t.tgisinternal
    ) INTO v_has_cash_cap_trigger;

    IF v_has_cash_cap_trigger THEN
        ALTER TABLE public.owner_withdrawals DISABLE TRIGGER trg_enforce_withdrawal_cash_cap;
    END IF;

    BEGIN
        FOR v_shop IN
            SELECT id, owner_name
            FROM public.shops
        LOOP
            SELECT so.id
            INTO v_owner_id
            FROM public.shop_owners so
            WHERE so.shop_id = v_shop.id
              AND so.deleted_at IS NULL
            ORDER BY so.created_at ASC, so.id ASC
            LIMIT 1;

            IF v_owner_id IS NULL THEN
                INSERT INTO public.shop_owners (shop_id, name, is_active)
                VALUES (
                    v_shop.id,
                    COALESCE(NULLIF(trim(v_shop.owner_name), ''), 'المالك'),
                    true
                )
                RETURNING id INTO v_owner_id;
            END IF;

            UPDATE public.owner_withdrawals
            SET owner_id = v_owner_id
            WHERE shop_id = v_shop.id
              AND owner_id IS NULL;
        END LOOP;
    EXCEPTION WHEN OTHERS THEN
        IF v_has_cash_cap_trigger THEN
            ALTER TABLE public.owner_withdrawals ENABLE TRIGGER trg_enforce_withdrawal_cash_cap;
        END IF;
        RAISE;
    END;

    IF v_has_cash_cap_trigger THEN
        ALTER TABLE public.owner_withdrawals ENABLE TRIGGER trg_enforce_withdrawal_cash_cap;
    END IF;
END $$;

-- 4. Enforce owner_id NOT NULL on owner_withdrawals
ALTER TABLE public.owner_withdrawals
    ALTER COLUMN owner_id SET NOT NULL;

-- 5. Grants & RLS on shop_owners mirroring owner_withdrawals, scoped by shop_id
GRANT SELECT, INSERT, UPDATE, DELETE ON public.shop_owners TO authenticated;

ALTER TABLE public.shop_owners ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "RBAC select shop_owners" ON public.shop_owners;
CREATE POLICY "RBAC select shop_owners"
    ON public.shop_owners
    FOR SELECT
    TO authenticated
    USING (
        shop_id = public.get_current_user_shop_id()
        AND (
            public.has_permission('withdrawals.view')
            OR public.has_permission('reports.view')
            OR public.has_permission('settings.view')
            OR public.has_permission('settings.manage')
        )
    );

DROP POLICY IF EXISTS "RBAC insert shop_owners" ON public.shop_owners;
CREATE POLICY "RBAC insert shop_owners"
    ON public.shop_owners
    FOR INSERT
    TO authenticated
    WITH CHECK (
        shop_id = public.get_current_user_shop_id()
        AND (
            public.has_permission('withdrawals.create')
            OR public.has_permission('settings.manage')
            OR EXISTS (
                SELECT 1 FROM public.profiles p
                WHERE p.id = auth.uid()
                  AND p.role IN ('admin', 'owner')
                  AND p.is_active = true
            )
        )
    );

DROP POLICY IF EXISTS "RBAC update shop_owners" ON public.shop_owners;
CREATE POLICY "RBAC update shop_owners"
    ON public.shop_owners
    FOR UPDATE
    TO authenticated
    USING (
        shop_id = public.get_current_user_shop_id()
        AND (
            public.has_permission('withdrawals.create'::text)
            OR public.has_permission('settings.manage'::text)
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
            OR public.has_permission('settings.manage'::text)
            OR EXISTS (
                SELECT 1 FROM public.profiles p
                WHERE p.id = auth.uid()
                  AND p.role IN ('admin', 'owner')
                  AND p.is_active = true
            )
        )
    );

DROP POLICY IF EXISTS "RBAC delete shop_owners" ON public.shop_owners;
CREATE POLICY "RBAC delete shop_owners"
    ON public.shop_owners
    FOR DELETE
    TO authenticated
    USING (
        shop_id = public.get_current_user_shop_id()
        AND (
            public.has_permission('withdrawals.create'::text)
            OR public.has_permission('settings.manage'::text)
            OR EXISTS (
                SELECT 1 FROM public.profiles p
                WHERE p.id = auth.uid()
                  AND p.role IN ('admin', 'owner')
                  AND p.is_active = true
            )
        )
    );

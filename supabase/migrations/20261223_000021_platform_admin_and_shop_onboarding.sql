-- ============================================================================
-- Migration 21: Platform Admin Flag & Shop Onboarding Support
-- 1. Add is_platform_admin BOOLEAN NOT NULL DEFAULT false to public.profiles
-- 2. Grant is_platform_admin = true ONLY to the current شفرة owner account
-- 3. Protect is_platform_admin from self-escalation via BEFORE UPDATE trigger
-- 4. Expose isPlatformAdmin in get_middleware_auth_context() and finalize_user_login()
-- ============================================================================

-- 1. Add column (default false for every existing and future user)
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS is_platform_admin BOOLEAN NOT NULL DEFAULT false;

-- 2. Grant strictly to the current شفرة owner account only
UPDATE public.profiles
SET is_platform_admin = true
WHERE id = 'a538c8aa-f357-41ef-b37c-941a66460614'
  AND shop_id = 'c4549f4d-ff9f-41e0-9c60-d96b2492e207'
  AND lower(email) = 'karemabdelaziz211@gmail.com';

-- 3. Prevent authenticated users from escalating their own or others' is_platform_admin flag
CREATE OR REPLACE FUNCTION public.protect_profile_platform_admin()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF auth.uid() IS NOT NULL AND NEW.is_platform_admin IS DISTINCT FROM OLD.is_platform_admin THEN
        RAISE EXCEPTION 'غير مصرح بتعديل صلاحية مدير المنصة.'
            USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_profile_platform_admin ON public.profiles;
CREATE TRIGGER trg_protect_profile_platform_admin
    BEFORE UPDATE ON public.profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.protect_profile_platform_admin();

-- 4. Update get_middleware_auth_context() to return isPlatformAdmin
CREATE OR REPLACE FUNCTION public.get_middleware_auth_context()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_prof RECORD;
    v_role TEXT;
    v_role_perms JSONB := '{}'::jsonb;
    v_overrides JSONB := '{}'::jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RETURN jsonb_build_object('found', false);
    END IF;

    SELECT shop_id, role, is_active, COALESCE(is_platform_admin, false) AS is_platform_admin
    INTO v_prof
    FROM public.profiles
    WHERE id = v_uid
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('found', false);
    END IF;

    v_role := CASE WHEN v_prof.role = 'owner' THEN 'admin' ELSE v_prof.role END;

    IF v_prof.is_active AND v_role <> 'admin' THEN
        SELECT COALESCE(jsonb_object_agg(permission_key, allowed), '{}'::jsonb)
        INTO v_role_perms
        FROM public.role_permissions
        WHERE shop_id = v_prof.shop_id AND role_key = v_role;

        SELECT COALESCE(jsonb_object_agg(permission_key, allowed), '{}'::jsonb)
        INTO v_overrides
        FROM public.user_permission_overrides
        WHERE shop_id = v_prof.shop_id AND user_id = v_uid;
    END IF;

    RETURN jsonb_build_object(
        'found', true,
        'shopId', v_prof.shop_id,
        'role', v_role,
        'isActive', COALESCE(v_prof.is_active, false),
        'isPlatformAdmin', COALESCE(v_prof.is_platform_admin, false),
        'rolePermissions', v_role_perms,
        'userOverrides', v_overrides
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_middleware_auth_context() TO authenticated;

-- 5. Update finalize_user_login() to return isPlatformAdmin
CREATE OR REPLACE FUNCTION public.finalize_user_login(p_email TEXT, p_ip TEXT DEFAULT 'unknown')
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_prof RECORD;
    v_role TEXT;
    v_role_perms JSONB := '{}'::jsonb;
    v_overrides JSONB := '{}'::jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'UNAUTHENTICATED');
    END IF;

    SELECT
        p.id,
        p.shop_id,
        p.full_name,
        p.role,
        p.is_active,
        COALESCE(p.is_platform_admin, false) AS is_platform_admin,
        s.name AS shop_name,
        s.owner_name,
        s.session_timeout_minutes
    INTO v_prof
    FROM public.profiles p
    JOIN public.shops s ON s.id = p.shop_id
    WHERE p.id = v_uid
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'NO_PROFILE');
    END IF;

    IF v_prof.is_active = false THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'DEACTIVATED');
    END IF;

    v_role := CASE WHEN v_prof.role = 'owner' THEN 'admin' ELSE v_prof.role END;

    UPDATE public.profiles
    SET last_login_at = now(), last_seen_at = now()
    WHERE id = v_uid;

    DELETE FROM public.login_attempts
    WHERE email = lower(trim(p_email))
      AND ip_address = COALESCE(NULLIF(trim(p_ip), ''), 'unknown');

    INSERT INTO public.audit_logs (
        shop_id, table_name, record_id, action, changed_by, actor_name, actor_role, new_data
    ) VALUES (
        v_prof.shop_id,
        'auth',
        v_uid,
        'LOGIN',
        v_uid,
        v_prof.full_name,
        v_role,
        jsonb_build_object('details', 'تسجيل دخول ناجح للمستخدم: ' || v_prof.full_name || ' (' || lower(trim(p_email)) || ')')
    );

    IF v_role <> 'admin' THEN
        SELECT COALESCE(jsonb_object_agg(permission_key, allowed), '{}'::jsonb)
        INTO v_role_perms
        FROM public.role_permissions
        WHERE shop_id = v_prof.shop_id AND role_key = v_role;

        SELECT COALESCE(jsonb_object_agg(permission_key, allowed), '{}'::jsonb)
        INTO v_overrides
        FROM public.user_permission_overrides
        WHERE shop_id = v_prof.shop_id AND user_id = v_uid;
    END IF;

    RETURN jsonb_build_object(
        'ok', true,
        'shopId', v_prof.shop_id,
        'shopName', v_prof.shop_name,
        'ownerName', v_prof.owner_name,
        'fullName', v_prof.full_name,
        'role', v_role,
        'isPlatformAdmin', COALESCE(v_prof.is_platform_admin, false),
        'sessionTimeoutMinutes', COALESCE(v_prof.session_timeout_minutes, 120),
        'rolePermissions', v_role_perms,
        'userOverrides', v_overrides
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.finalize_user_login(TEXT, TEXT) TO authenticated;

-- 6. Allow service_role atomic rollback of a half-created shop without bypassing
--    last-admin protection for real shops or authenticated users
CREATE OR REPLACE FUNCTION public.protect_profile_security()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_other_admins INTEGER;
    v_is_admin_caller BOOLEAN;
    v_old_role TEXT;
    v_new_role TEXT;
BEGIN
    IF TG_OP = 'DELETE'
       AND auth.uid() IS NULL
       AND COALESCE(current_setting('app.platform_rollback', true), 'false') = 'true'
    THEN
        RETURN OLD;
    END IF;

    v_is_admin_caller := (auth.uid() IS NULL) OR public.has_permission('users.manage');

    IF TG_OP = 'DELETE' THEN
        v_old_role := CASE WHEN OLD.role = 'owner' THEN 'admin' ELSE OLD.role END;
        IF v_old_role = 'admin' AND OLD.is_active THEN
            SELECT COUNT(*) INTO v_other_admins
            FROM public.profiles
            WHERE shop_id = OLD.shop_id
              AND id <> OLD.id
              AND (role = 'admin' OR role = 'owner')
              AND is_active = true;
            IF v_other_admins = 0 THEN
                RAISE EXCEPTION 'لا يمكن حذف آخر مدير نشط في النظام';
            END IF;
        END IF;
        RETURN OLD;
    END IF;

    IF TG_OP = 'UPDATE' THEN
        v_old_role := CASE WHEN OLD.role = 'owner' THEN 'admin' ELSE OLD.role END;
        v_new_role := CASE WHEN NEW.role = 'owner' THEN 'admin' ELSE NEW.role END;

        IF NOT v_is_admin_caller THEN
            IF v_new_role IS DISTINCT FROM v_old_role OR NEW.is_active IS DISTINCT FROM OLD.is_active OR NEW.shop_id IS DISTINCT FROM OLD.shop_id THEN
                RAISE EXCEPTION 'غير مصرح لك بتغيير الدور الوظيفي أو حالة التفعيل';
            END IF;
        END IF;

        IF v_old_role = 'admin' AND OLD.is_active AND (v_new_role <> 'admin' OR NEW.is_active = false) THEN
            SELECT COUNT(*) INTO v_other_admins
            FROM public.profiles
            WHERE shop_id = OLD.shop_id
              AND id <> OLD.id
              AND (role = 'admin' OR role = 'owner')
              AND is_active = true;
            IF v_other_admins = 0 THEN
                RAISE EXCEPTION 'لا يمكن إيقاف أو تخفيض صلاحية آخر مدير نشط في النظام';
            END IF;
        END IF;

        RETURN NEW;
    END IF;

    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.platform_rollback_shop(
    p_shop_id UUID,
    p_user_id UUID DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
BEGIN
    IF auth.uid() IS NOT NULL THEN
        RAISE EXCEPTION 'غير مصرح بتنفيذ التراجع عن إنشاء المتجر' USING ERRCODE = '42501';
    END IF;

    PERFORM set_config('app.platform_rollback', 'true', true);

    IF p_shop_id IS NOT NULL THEN
        DELETE FROM public.user_invitations WHERE shop_id = p_shop_id;
    END IF;

    IF p_user_id IS NOT NULL THEN
        DELETE FROM public.profiles WHERE id = p_user_id AND (p_shop_id IS NULL OR shop_id = p_shop_id);
        DELETE FROM auth.users WHERE id = p_user_id;
    END IF;

    IF p_shop_id IS NOT NULL THEN
        DELETE FROM public.profiles WHERE shop_id = p_shop_id;
        DELETE FROM public.shops WHERE id = p_shop_id;
    END IF;

    RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.platform_rollback_shop(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_rollback_shop(UUID, UUID) TO service_role;

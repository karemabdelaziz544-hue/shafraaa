-- ============================================================================
-- Migration 11: Daily & Monthly Closing, Expense Categories, Recurring Expenses,
-- Shipping Company Field & Settlements, and Closed-Period Lock Guards.
--
-- IMPORTANT: Do NOT apply directly to production before review & backup.
-- Schema audit notes:
--   - public.products.cost_price NUMERIC(12,2) ALREADY EXISTS (Migration 1).
--   - public.purchase_invoice_items.unit_cost NUMERIC(12,2) ALREADY EXISTS (Migration 1).
--   - Only new tables are added, plus the single free-text shipping_company column
--     on public.online_orders and non-invasive close-lock triggers.
-- ============================================================================

-- 1. Backfill missing product cost_price ONLY where currently 0 from latest purchase line
DO $$
BEGIN
    UPDATE public.products p
    SET cost_price = latest_pur.unit_cost,
        updated_at = now()
    FROM (
        SELECT DISTINCT ON (pii.product_id)
            pii.product_id,
            pii.unit_cost
        FROM public.purchase_invoice_items pii
        JOIN public.purchase_invoices pi ON pi.id = pii.purchase_id
        WHERE pi.deleted_at IS NULL
          AND pii.product_id IS NOT NULL
          AND pii.unit_cost > 0
        ORDER BY pii.product_id, pi.created_at DESC, pii.created_at DESC
    ) AS latest_pur
    WHERE p.id = latest_pur.product_id
      AND COALESCE(p.cost_price, 0) = 0
      AND p.deleted_at IS NULL;
END $$;

-- 2. Free-text shipping company field on online_orders (no carrier integration)
ALTER TABLE public.online_orders
    ADD COLUMN IF NOT EXISTS shipping_company TEXT;

CREATE INDEX IF NOT EXISTS idx_online_orders_shop_shipping_company
    ON public.online_orders (shop_id, shipping_company)
    WHERE shipping_company IS NOT NULL;

-- 3. Editable Expense Categories (fixed vs variable)
CREATE TABLE IF NOT EXISTS public.expense_categories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 80),
    cost_type TEXT NOT NULL CHECK (cost_type IN ('fixed', 'variable')),
    is_active BOOLEAN NOT NULL DEFAULT true,
    sort_order INTEGER NOT NULL DEFAULT 100,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (shop_id, name)
);

CREATE INDEX IF NOT EXISTS idx_expense_categories_shop
    ON public.expense_categories (shop_id, cost_type, sort_order);

-- 4. Recurring Monthly Expense Templates & Posting Ledger
CREATE TABLE IF NOT EXISTS public.recurring_expense_templates (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    category_id UUID REFERENCES public.expense_categories(id) ON DELETE SET NULL,
    category_name TEXT NOT NULL CHECK (char_length(trim(category_name)) >= 1),
    cost_type TEXT NOT NULL CHECK (cost_type IN ('fixed', 'variable')),
    amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
    payment_method TEXT NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash', 'wallet', 'instapay', 'bank')),
    day_of_month INTEGER NOT NULL CHECK (day_of_month BETWEEN 1 AND 31),
    active BOOLEAN NOT NULL DEFAULT true,
    note TEXT,
    last_posted_month TEXT CHECK (last_posted_month IS NULL OR last_posted_month ~ '^\d{4}-\d{2}$'),
    created_by UUID REFERENCES auth.users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_recurring_templates_shop_active
    ON public.recurring_expense_templates (shop_id, active);

CREATE TABLE IF NOT EXISTS public.recurring_expense_postings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    template_id UUID NOT NULL REFERENCES public.recurring_expense_templates(id) ON DELETE CASCADE,
    expense_id UUID REFERENCES public.expenses(id) ON DELETE SET NULL,
    posted_month TEXT NOT NULL CHECK (posted_month ~ '^\d{4}-\d{2}$'),
    posted_date DATE NOT NULL,
    posted_amount NUMERIC(12,2) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (template_id, posted_month)
);

-- 5. Shipping Company Settlements (cash/transfer received from shipping companies)
CREATE TABLE IF NOT EXISTS public.shipping_settlements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    settlement_date DATE NOT NULL DEFAULT CURRENT_DATE,
    shipping_company TEXT NOT NULL CHECK (char_length(trim(shipping_company)) >= 1),
    amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
    payment_method TEXT NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash', 'wallet', 'instapay', 'bank')),
    note TEXT,
    created_by UUID REFERENCES auth.users(id),
    created_by_name TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_shipping_settlements_shop_date
    ON public.shipping_settlements (shop_id, settlement_date DESC);

-- 6. Daily Closes (Immutable Day Snapshot + Owner-Only Audited Reopen)
CREATE TABLE IF NOT EXISTS public.daily_closes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    close_date DATE NOT NULL,
    status TEXT NOT NULL DEFAULT 'closed' CHECK (status IN ('closed', 'reopened')),
    order_count INTEGER NOT NULL DEFAULT 0,
    gross_sales NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    returns_and_cancellations NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    shipping_cash_collected NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    shipping_settlements_received NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    shipping_settlements_cash NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    direct_cash_collected NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    transfers_total NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    expenses_paid NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    expenses_paid_cash NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    supplier_payments NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    supplier_payments_cash NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    employee_advances NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    cash_returns NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    expected_cash NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    counted_cash NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    cash_difference NUMERIC(12,2) NOT NULL DEFAULT 0.00, -- > 0 زيادة, < 0 عجز
    note TEXT,
    snapshot_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    closed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    closed_by UUID REFERENCES auth.users(id),
    closed_by_name TEXT,
    reopened_at TIMESTAMPTZ,
    reopened_by UUID REFERENCES auth.users(id),
    reopened_by_name TEXT,
    reopen_reason TEXT,
    reopen_history JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (shop_id, close_date)
);

CREATE INDEX IF NOT EXISTS idx_daily_closes_shop_date
    ON public.daily_closes (shop_id, close_date DESC);

-- 7. Monthly Closes (Full Arabic P&L Ladder Snapshot + Auto Carry-Forward Balances)
CREATE TABLE IF NOT EXISTS public.monthly_closes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    month_key TEXT NOT NULL CHECK (month_key ~ '^\d{4}-\d{2}$'),
    status TEXT NOT NULL DEFAULT 'closed' CHECK (status IN ('closed', 'reopened')),
    gross_sales NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    returns_and_discounts NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    net_revenue NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    cogs NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    unknown_cost_products_count INTEGER NOT NULL DEFAULT 0,
    unknown_cost_units_count NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    gross_profit NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    variable_costs NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    damages_loss_at_cost NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    contribution_margin NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    fixed_costs NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    net_profit NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    net_profit_margin_pct NUMERIC(8,2) NOT NULL DEFAULT 0.00,
    warnings_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    carry_forward_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    snapshot_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    note TEXT,
    closed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    closed_by UUID REFERENCES auth.users(id),
    closed_by_name TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (shop_id, month_key)
);

CREATE INDEX IF NOT EXISTS idx_monthly_closes_shop_month
    ON public.monthly_closes (shop_id, month_key DESC);

-- 8. Closing Adjustments (Corrections dated today referencing a closed day or closed month)
CREATE TABLE IF NOT EXISTS public.closing_adjustments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    adjustment_date DATE NOT NULL DEFAULT CURRENT_DATE,
    reference_close_date DATE,
    reference_month TEXT CHECK (reference_month IS NULL OR reference_month ~ '^\d{4}-\d{2}$'),
    target_type TEXT NOT NULL CHECK (target_type IN ('sale', 'expense', 'payment', 'shipping_settlement', 'other')),
    amount_delta NUMERIC(12,2) NOT NULL CHECK (amount_delta <> 0),
    affects_cash BOOLEAN NOT NULL DEFAULT true,
    note TEXT NOT NULL CHECK (char_length(trim(note)) >= 3),
    created_by UUID REFERENCES auth.users(id),
    created_by_name TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_closing_adjustments_shop_date
    ON public.closing_adjustments (shop_id, adjustment_date DESC);

-- 9. Seed Default Expense Categories & RBAC Permissions per Shop
DO $$
DECLARE
    v_shop RECORD;
BEGIN
    FOR v_shop IN SELECT id FROM public.shops WHERE deleted_at IS NULL LOOP
        -- Fixed categories: إيجار, كهرباء, إنترنت, مرتبات
        -- Variable categories: توصيل, تغليف, تسويق, هوالك, صيانة, أخرى
        INSERT INTO public.expense_categories (shop_id, name, cost_type, is_active, sort_order)
        VALUES
            (v_shop.id, 'إيجار', 'fixed', true, 10),
            (v_shop.id, 'كهرباء', 'fixed', true, 20),
            (v_shop.id, 'إنترنت', 'fixed', true, 30),
            (v_shop.id, 'مرتبات', 'fixed', true, 40),
            (v_shop.id, 'توصيل', 'variable', true, 50),
            (v_shop.id, 'تغليف', 'variable', true, 60),
            (v_shop.id, 'تسويق', 'variable', true, 70),
            (v_shop.id, 'هوالك', 'variable', true, 80),
            (v_shop.id, 'صيانة', 'variable', true, 90),
            (v_shop.id, 'أخرى', 'variable', true, 100)
        ON CONFLICT (shop_id, name) DO NOTHING;

        -- Seed closing.view & closing.manage RBAC permissions
        INSERT INTO public.role_permissions (shop_id, role_key, permission_key, allowed)
        VALUES
            (v_shop.id, 'admin', 'closing.view', true),
            (v_shop.id, 'accountant', 'closing.view', true),
            (v_shop.id, 'cashier', 'closing.view', false),
            (v_shop.id, 'admin', 'closing.manage', true),
            (v_shop.id, 'accountant', 'closing.manage', false),
            (v_shop.id, 'cashier', 'closing.manage', false)
        ON CONFLICT (shop_id, role_key, permission_key) DO UPDATE
        SET allowed = EXCLUDED.allowed;
    END LOOP;
END $$;

-- ============================================================================
-- 10. Closed-Day & Closed-Month Lock Helper + Non-Invasive Enforcement Triggers
-- ============================================================================

CREATE OR REPLACE FUNCTION public.is_date_locked(p_shop_id UUID, p_date DATE)
RETURNS BOOLEAN AS $$
DECLARE
    v_month TEXT;
BEGIN
    IF p_shop_id IS NULL OR p_date IS NULL THEN
        RETURN false;
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.daily_closes
        WHERE shop_id = p_shop_id
          AND close_date = p_date
          AND status = 'closed'
    ) THEN
        RETURN true;
    END IF;

    v_month := to_char(p_date, 'YYYY-MM');
    IF EXISTS (
        SELECT 1 FROM public.monthly_closes
        WHERE shop_id = p_shop_id
          AND month_key = v_month
          AND status = 'closed'
    ) THEN
        RETURN true;
    END IF;

    RETURN false;
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp;

CREATE OR REPLACE FUNCTION public.enforce_closing_date_lock_trigger()
RETURNS TRIGGER AS $$
DECLARE
    v_col TEXT := TG_ARGV[0];
    v_shop_id UUID;
    v_target_date DATE;
    v_old_date DATE;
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

-- Attach lock triggers to transactional tables (only blocks closed dates; open days untouched)
DROP TRIGGER IF EXISTS trg_lock_closed_sales_invoices ON public.sales_invoices;
CREATE TRIGGER trg_lock_closed_sales_invoices
    BEFORE INSERT OR UPDATE OR DELETE ON public.sales_invoices
    FOR EACH ROW EXECUTE FUNCTION public.enforce_closing_date_lock_trigger('created_at');

DROP TRIGGER IF EXISTS trg_lock_closed_sales_returns ON public.sales_returns;
CREATE TRIGGER trg_lock_closed_sales_returns
    BEFORE INSERT OR UPDATE OR DELETE ON public.sales_returns
    FOR EACH ROW EXECUTE FUNCTION public.enforce_closing_date_lock_trigger('created_at');

DROP TRIGGER IF EXISTS trg_lock_closed_purchase_invoices ON public.purchase_invoices;
CREATE TRIGGER trg_lock_closed_purchase_invoices
    BEFORE INSERT OR UPDATE OR DELETE ON public.purchase_invoices
    FOR EACH ROW EXECUTE FUNCTION public.enforce_closing_date_lock_trigger('created_at');

DROP TRIGGER IF EXISTS trg_lock_closed_expenses ON public.expenses;
CREATE TRIGGER trg_lock_closed_expenses
    BEFORE INSERT OR UPDATE OR DELETE ON public.expenses
    FOR EACH ROW EXECUTE FUNCTION public.enforce_closing_date_lock_trigger('expense_date');

DROP TRIGGER IF EXISTS trg_lock_closed_supplier_payments ON public.supplier_payments;
CREATE TRIGGER trg_lock_closed_supplier_payments
    BEFORE INSERT OR UPDATE OR DELETE ON public.supplier_payments
    FOR EACH ROW EXECUTE FUNCTION public.enforce_closing_date_lock_trigger('payment_date');

DROP TRIGGER IF EXISTS trg_lock_closed_customer_transactions ON public.customer_transactions;
CREATE TRIGGER trg_lock_closed_customer_transactions
    BEFORE INSERT OR UPDATE OR DELETE ON public.customer_transactions
    FOR EACH ROW EXECUTE FUNCTION public.enforce_closing_date_lock_trigger('created_at');

DROP TRIGGER IF EXISTS trg_lock_closed_employee_transactions ON public.employee_transactions;
CREATE TRIGGER trg_lock_closed_employee_transactions
    BEFORE INSERT OR UPDATE OR DELETE ON public.employee_transactions
    FOR EACH ROW EXECUTE FUNCTION public.enforce_closing_date_lock_trigger('date');

DROP TRIGGER IF EXISTS trg_lock_closed_shipping_settlements ON public.shipping_settlements;
CREATE TRIGGER trg_lock_closed_shipping_settlements
    BEFORE INSERT OR UPDATE OR DELETE ON public.shipping_settlements
    FOR EACH ROW EXECUTE FUNCTION public.enforce_closing_date_lock_trigger('settlement_date');

-- ============================================================================
-- 11. RPCs: Owner-Only Daily Reopen, Shipping Company Assignment, Auto-Post Recurring
-- ============================================================================

-- 11a. Owner-only reopen of a closed day (requires reason, blocked if month is closed)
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
    v_month TEXT := to_char(p_close_date, 'YYYY-MM');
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

    IF v_shop_id IS NULL OR v_role <> 'admin' THEN
        RAISE EXCEPTION 'إعادة فتح اليوم المغلق متاحة للمالك (Admin) فقط' USING ERRCODE = '42501';
    END IF;

    IF char_length(v_reason) < 3 THEN
        RAISE EXCEPTION 'يجب إدخال سبب واضح لإعادة فتح اليوم المغلق (3 أحرف على الأقل)' USING ERRCODE = '22023';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.monthly_closes
        WHERE shop_id = v_shop_id AND month_key = v_month AND status = 'closed'
    ) THEN
        RAISE EXCEPTION 'لا يمكن إعادة فتح يوم (%) لأن شهر (%) مقفل بالكامل', p_close_date, v_month
            USING ERRCODE = '23514';
    END IF;

    SELECT * INTO v_row
    FROM public.daily_closes
    WHERE shop_id = v_shop_id AND close_date = p_close_date
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'لا يوجد إقفال مسجل لتاريخ (%)', p_close_date USING ERRCODE = 'P0002';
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
        v_shop_id, 'daily_closes', v_row.id, 'REOPEN',
        jsonb_build_object('status', v_row.status, 'close_date', p_close_date),
        jsonb_build_object(
            'status', 'reopened',
            'close_date', p_close_date,
            'reason', v_reason,
            'details', format('إعادة فتح إقفال يوم %s بواسطة %s — السبب: %s', p_close_date, COALESCE(v_actor_name, 'المالك'), v_reason)
        ),
        v_uid, COALESCE(v_actor_name, 'المالك'), 'admin'
    );

    RETURN jsonb_build_object(
        'ok', true,
        'close_date', p_close_date,
        'status', 'reopened',
        'reopen_reason', v_reason
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- 11b. Set free-text shipping_company on an online order (admin only, respects close lock)
CREATE OR REPLACE FUNCTION public.admin_set_online_order_shipping_company(
    p_order_id UUID,
    p_shipping_company TEXT
)
RETURNS JSONB AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_shop_id UUID;
    v_role TEXT;
    v_order RECORD;
    v_company TEXT := NULLIF(trim(COALESCE(p_shipping_company, '')), '');
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'يجب تسجيل الدخول' USING ERRCODE = '42501';
    END IF;

    SELECT shop_id, CASE WHEN role = 'owner' THEN 'admin' ELSE role END
    INTO v_shop_id, v_role
    FROM public.profiles
    WHERE id = v_uid AND is_active = true
    LIMIT 1;

    IF v_shop_id IS NULL OR v_role <> 'admin' THEN
        RAISE EXCEPTION 'تعديل شركة الشحن للطلب الأونلاين متاح لمدير النظام (Admin) فقط' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_order
    FROM public.online_orders
    WHERE id = p_order_id AND shop_id = v_shop_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'الطلب غير موجود' USING ERRCODE = 'P0002';
    END IF;

    IF public.is_date_locked(v_shop_id, COALESCE(v_order.delivered_at, v_order.created_at)::date) THEN
        RAISE EXCEPTION 'لا يمكن تعديل شركة الشحن لطلب بتاريخ مقفل ضمن الإقفال اليومي أو الشهري' USING ERRCODE = '23514';
    END IF;

    UPDATE public.online_orders
    SET shipping_company = v_company,
        updated_at = now()
    WHERE id = v_order.id AND shop_id = v_shop_id;

    RETURN jsonb_build_object(
        'ok', true,
        'order_id', v_order.id,
        'shipping_company', v_company
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- 11c. Auto-post due recurring monthly expenses for the current month (idempotent)
CREATE OR REPLACE FUNCTION public.post_due_recurring_expenses(
    p_target_date DATE DEFAULT CURRENT_DATE
)
RETURNS JSONB AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_shop_id UUID;
    v_month TEXT := to_char(p_target_date, 'YYYY-MM');
    v_month_start DATE := date_trunc('month', p_target_date)::date;
    v_month_end DATE := (date_trunc('month', p_target_date) + INTERVAL '1 month - 1 day')::date;
    v_max_day INTEGER := EXTRACT(DAY FROM v_month_end)::integer;
    v_today_day INTEGER := EXTRACT(DAY FROM p_target_date)::integer;
    v_tpl RECORD;
    v_due_day INTEGER;
    v_post_date DATE;
    v_exp_id UUID;
    v_posted_count INTEGER := 0;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'يجب تسجيل الدخول' USING ERRCODE = '42501';
    END IF;

    v_shop_id := public.get_current_user_shop_id();
    IF v_shop_id IS NULL THEN
        RAISE EXCEPTION 'المستخدم غير مرتبط بمتجر' USING ERRCODE = '42501';
    END IF;

    FOR v_tpl IN
        SELECT *
        FROM public.recurring_expense_templates
        WHERE shop_id = v_shop_id
          AND active = true
        ORDER BY day_of_month ASC, created_at ASC
    LOOP
        v_due_day := LEAST(v_tpl.day_of_month, v_max_day);
        IF v_due_day <= v_today_day THEN
            IF NOT EXISTS (
                SELECT 1 FROM public.recurring_expense_postings
                WHERE template_id = v_tpl.id AND posted_month = v_month
            ) THEN
                v_post_date := v_month_start + (v_due_day - 1);
                -- If the scheduled day is already closed, land the posting on p_target_date (if open)
                IF public.is_date_locked(v_shop_id, v_post_date) THEN
                    IF public.is_date_locked(v_shop_id, p_target_date) THEN
                        CONTINUE;
                    END IF;
                    v_post_date := p_target_date;
                END IF;

                v_exp_id := gen_random_uuid();
                INSERT INTO public.expenses (
                    id, shop_id, type, category, amount, payment_method, expense_date, notes, created_by
                ) VALUES (
                    v_exp_id,
                    v_shop_id,
                    v_tpl.cost_type,
                    v_tpl.category_name,
                    v_tpl.amount,
                    v_tpl.payment_method,
                    v_post_date,
                    COALESCE(NULLIF(trim(COALESCE(v_tpl.note, '')), ''), format('مصروف شهري متكرر تلقائي (%s)', v_month)),
                    v_uid
                );

                INSERT INTO public.recurring_expense_postings (
                    shop_id, template_id, expense_id, posted_month, posted_date, posted_amount
                ) VALUES (
                    v_shop_id, v_tpl.id, v_exp_id, v_month, v_post_date, v_tpl.amount
                );

                UPDATE public.recurring_expense_templates
                SET last_posted_month = v_month,
                    updated_at = now()
                WHERE id = v_tpl.id AND shop_id = v_shop_id;

                v_posted_count := v_posted_count + 1;
            END IF;
        END IF;
    END LOOP;

    RETURN jsonb_build_object('ok', true, 'posted_count', v_posted_count, 'month', v_month);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- ============================================================================
-- 12. RLS Policies & Least-Privilege Grants for All New Tables & RPCs
-- ============================================================================

ALTER TABLE public.expense_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recurring_expense_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recurring_expense_postings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shipping_settlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_closes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monthly_closes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.closing_adjustments ENABLE ROW LEVEL SECURITY;

-- expense_categories
DROP POLICY IF EXISTS "Shop members view expense_categories" ON public.expense_categories;
CREATE POLICY "Shop members view expense_categories"
    ON public.expense_categories FOR SELECT TO authenticated
    USING (shop_id = public.get_current_user_shop_id());

DROP POLICY IF EXISTS "Authorized users manage expense_categories" ON public.expense_categories;
CREATE POLICY "Authorized users manage expense_categories"
    ON public.expense_categories FOR ALL TO authenticated
    USING (
        shop_id = public.get_current_user_shop_id()
        AND (
            public.get_current_user_role() = 'admin'
            OR public.has_permission('expenses.create')
            OR public.has_permission('closing.manage')
        )
    )
    WITH CHECK (
        shop_id = public.get_current_user_shop_id()
        AND (
            public.get_current_user_role() = 'admin'
            OR public.has_permission('expenses.create')
            OR public.has_permission('closing.manage')
        )
    );

-- recurring_expense_templates & postings
DROP POLICY IF EXISTS "Shop members view recurring_expense_templates" ON public.recurring_expense_templates;
CREATE POLICY "Shop members view recurring_expense_templates"
    ON public.recurring_expense_templates FOR SELECT TO authenticated
    USING (
        shop_id = public.get_current_user_shop_id()
        AND (
            public.get_current_user_role() = 'admin'
            OR public.has_permission('expenses.view')
            OR public.has_permission('closing.view')
        )
    );

DROP POLICY IF EXISTS "Authorized users manage recurring_expense_templates" ON public.recurring_expense_templates;
CREATE POLICY "Authorized users manage recurring_expense_templates"
    ON public.recurring_expense_templates FOR ALL TO authenticated
    USING (
        shop_id = public.get_current_user_shop_id()
        AND (
            public.get_current_user_role() = 'admin'
            OR public.has_permission('expenses.create')
            OR public.has_permission('closing.manage')
        )
    )
    WITH CHECK (
        shop_id = public.get_current_user_shop_id()
        AND (
            public.get_current_user_role() = 'admin'
            OR public.has_permission('expenses.create')
            OR public.has_permission('closing.manage')
        )
    );

DROP POLICY IF EXISTS "Shop members view recurring_expense_postings" ON public.recurring_expense_postings;
CREATE POLICY "Shop members view recurring_expense_postings"
    ON public.recurring_expense_postings FOR SELECT TO authenticated
    USING (shop_id = public.get_current_user_shop_id());

-- shipping_settlements
DROP POLICY IF EXISTS "Shop members view shipping_settlements" ON public.shipping_settlements;
CREATE POLICY "Shop members view shipping_settlements"
    ON public.shipping_settlements FOR SELECT TO authenticated
    USING (
        shop_id = public.get_current_user_shop_id()
        AND (
            public.get_current_user_role() = 'admin'
            OR public.has_permission('closing.view')
            OR public.has_permission('online_orders.view')
        )
    );

DROP POLICY IF EXISTS "Authorized users manage shipping_settlements" ON public.shipping_settlements;
CREATE POLICY "Authorized users manage shipping_settlements"
    ON public.shipping_settlements FOR ALL TO authenticated
    USING (
        shop_id = public.get_current_user_shop_id()
        AND (
            public.get_current_user_role() = 'admin'
            OR public.has_permission('closing.manage')
        )
    )
    WITH CHECK (
        shop_id = public.get_current_user_shop_id()
        AND (
            public.get_current_user_role() = 'admin'
            OR public.has_permission('closing.manage')
        )
    );

-- daily_closes
DROP POLICY IF EXISTS "Shop members view daily_closes" ON public.daily_closes;
CREATE POLICY "Shop members view daily_closes"
    ON public.daily_closes FOR SELECT TO authenticated
    USING (
        shop_id = public.get_current_user_shop_id()
        AND (
            public.get_current_user_role() = 'admin'
            OR public.has_permission('closing.view')
            OR public.has_permission('drawer.view')
        )
    );

DROP POLICY IF EXISTS "Authorized users insert daily_closes" ON public.daily_closes;
CREATE POLICY "Authorized users insert daily_closes"
    ON public.daily_closes FOR INSERT TO authenticated
    WITH CHECK (
        shop_id = public.get_current_user_shop_id()
        AND status = 'closed'
        AND (
            public.get_current_user_role() = 'admin'
            OR public.has_permission('closing.manage')
        )
    );

DROP POLICY IF EXISTS "Authorized users reclose reopened daily_closes" ON public.daily_closes;
CREATE POLICY "Authorized users reclose reopened daily_closes"
    ON public.daily_closes FOR UPDATE TO authenticated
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

-- monthly_closes
DROP POLICY IF EXISTS "Shop members view monthly_closes" ON public.monthly_closes;
CREATE POLICY "Shop members view monthly_closes"
    ON public.monthly_closes FOR SELECT TO authenticated
    USING (
        shop_id = public.get_current_user_shop_id()
        AND (
            public.get_current_user_role() = 'admin'
            OR public.has_permission('closing.view')
            OR public.has_permission('reports.view')
        )
    );

DROP POLICY IF EXISTS "Authorized users insert monthly_closes" ON public.monthly_closes;
CREATE POLICY "Authorized users insert monthly_closes"
    ON public.monthly_closes FOR INSERT TO authenticated
    WITH CHECK (
        shop_id = public.get_current_user_shop_id()
        AND status = 'closed'
        AND (
            public.get_current_user_role() = 'admin'
            OR public.has_permission('closing.manage')
        )
    );

-- closing_adjustments
DROP POLICY IF EXISTS "Shop members view closing_adjustments" ON public.closing_adjustments;
CREATE POLICY "Shop members view closing_adjustments"
    ON public.closing_adjustments FOR SELECT TO authenticated
    USING (
        shop_id = public.get_current_user_shop_id()
        AND (
            public.get_current_user_role() = 'admin'
            OR public.has_permission('closing.view')
        )
    );

DROP POLICY IF EXISTS "Authorized users insert closing_adjustments" ON public.closing_adjustments;
CREATE POLICY "Authorized users insert closing_adjustments"
    ON public.closing_adjustments FOR INSERT TO authenticated
    WITH CHECK (
        shop_id = public.get_current_user_shop_id()
        AND (
            public.get_current_user_role() = 'admin'
            OR public.has_permission('closing.manage')
        )
    );

REVOKE ALL ON TABLE
    public.expense_categories,
    public.recurring_expense_templates,
    public.recurring_expense_postings,
    public.shipping_settlements,
    public.daily_closes,
    public.monthly_closes,
    public.closing_adjustments
FROM PUBLIC, anon;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.expense_categories,
    public.recurring_expense_templates,
    public.shipping_settlements
TO authenticated;

GRANT SELECT ON TABLE public.recurring_expense_postings TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.daily_closes TO authenticated;
GRANT SELECT, INSERT ON TABLE public.monthly_closes, public.closing_adjustments TO authenticated;

GRANT ALL ON TABLE
    public.expense_categories,
    public.recurring_expense_templates,
    public.recurring_expense_postings,
    public.shipping_settlements,
    public.daily_closes,
    public.monthly_closes,
    public.closing_adjustments
TO service_role;

REVOKE EXECUTE ON FUNCTION public.is_date_locked(UUID, DATE) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.reopen_daily_close(DATE, TEXT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_set_online_order_shipping_company(UUID, TEXT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.post_due_recurring_expenses(DATE) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.is_date_locked(UUID, DATE) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reopen_daily_close(DATE, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_set_online_order_shipping_company(UUID, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.post_due_recurring_expenses(DATE) TO authenticated, service_role;

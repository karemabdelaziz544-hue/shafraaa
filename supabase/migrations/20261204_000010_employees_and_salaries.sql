-- ============================================================================
-- Migration 10: Employees, Employee Transactions & Monthly Payroll
--
-- IMPORTANT: Do NOT apply directly to production before review & backup.
-- ============================================================================

-- 1. Employees Table
CREATE TABLE IF NOT EXISTS public.employees (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 120),
    phone TEXT,
    role TEXT NOT NULL DEFAULT 'موظف',
    salary NUMERIC(12,2) NOT NULL DEFAULT 0.00 CHECK (salary >= 0),
    start_date DATE NOT NULL DEFAULT CURRENT_DATE,
    payday_day INTEGER NOT NULL DEFAULT 1 CHECK (payday_day BETWEEN 1 AND 31),
    active BOOLEAN NOT NULL DEFAULT true,
    note TEXT,
    created_by UUID REFERENCES auth.users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_employees_shop_active
    ON public.employees (shop_id, active)
    WHERE deleted_at IS NULL;

-- 2. Employee Transactions Table
CREATE TABLE IF NOT EXISTS public.employee_transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    employee_id UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
    date DATE NOT NULL DEFAULT CURRENT_DATE,
    type TEXT NOT NULL CHECK (type IN ('advance', 'expense', 'bonus', 'deduction', 'salary_payment')),
    amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
    note TEXT,
    created_by UUID REFERENCES auth.users(id),
    created_by_name TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_employee_transactions_shop_date
    ON public.employee_transactions (shop_id, date DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_employee_transactions_emp_date
    ON public.employee_transactions (employee_id, date DESC, created_at DESC);

-- 3. Seed RBAC Permissions for Employees & Payroll
DO $$
DECLARE
    v_shop RECORD;
BEGIN
    FOR v_shop IN SELECT id FROM public.shops WHERE deleted_at IS NULL LOOP
        INSERT INTO public.role_permissions (shop_id, role_key, permission_key, allowed)
        VALUES
            (v_shop.id, 'admin', 'employees.view', true),
            (v_shop.id, 'accountant', 'employees.view', true),
            (v_shop.id, 'cashier', 'employees.view', false),
            (v_shop.id, 'admin', 'employees.manage', true),
            (v_shop.id, 'accountant', 'employees.manage', false),
            (v_shop.id, 'cashier', 'employees.manage', false)
        ON CONFLICT (shop_id, role_key, permission_key) DO UPDATE
        SET allowed = EXCLUDED.allowed;
    END LOOP;
END $$;

-- 4. RLS Policies & Least-Privilege Grants
ALTER TABLE public.employees ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Shop members view employees" ON public.employees;
CREATE POLICY "Shop members view employees"
    ON public.employees FOR SELECT TO authenticated
    USING (
        shop_id = public.get_current_user_shop_id()
        AND (
            public.get_current_user_role() = 'admin'
            OR public.has_permission('employees.view')
        )
    );

DROP POLICY IF EXISTS "Authorized users manage employees" ON public.employees;
CREATE POLICY "Authorized users manage employees"
    ON public.employees FOR ALL TO authenticated
    USING (
        shop_id = public.get_current_user_shop_id()
        AND (
            public.get_current_user_role() = 'admin'
            OR public.has_permission('employees.manage')
        )
    )
    WITH CHECK (
        shop_id = public.get_current_user_shop_id()
        AND (
            public.get_current_user_role() = 'admin'
            OR public.has_permission('employees.manage')
        )
    );

DROP POLICY IF EXISTS "Shop members view employee_transactions" ON public.employee_transactions;
CREATE POLICY "Shop members view employee_transactions"
    ON public.employee_transactions FOR SELECT TO authenticated
    USING (
        shop_id = public.get_current_user_shop_id()
        AND (
            public.get_current_user_role() = 'admin'
            OR public.has_permission('employees.view')
        )
    );

DROP POLICY IF EXISTS "Authorized users manage employee_transactions" ON public.employee_transactions;
CREATE POLICY "Authorized users manage employee_transactions"
    ON public.employee_transactions FOR ALL TO authenticated
    USING (
        shop_id = public.get_current_user_shop_id()
        AND (
            public.get_current_user_role() = 'admin'
            OR public.has_permission('employees.manage')
        )
    )
    WITH CHECK (
        shop_id = public.get_current_user_shop_id()
        AND (
            public.get_current_user_role() = 'admin'
            OR public.has_permission('employees.manage')
        )
    );

REVOKE ALL ON TABLE public.employees, public.employee_transactions FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.employees, public.employee_transactions TO authenticated;
GRANT ALL ON TABLE public.employees, public.employee_transactions TO service_role;

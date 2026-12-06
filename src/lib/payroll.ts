export type EmployeeTransactionType =
  | 'advance'
  | 'expense'
  | 'bonus'
  | 'deduction'
  | 'salary_payment';

export interface Employee {
  id: string;
  name: string;
  phone: string;
  role: string;
  salary: number;
  startDate: string; // YYYY-MM-DD
  paydayDay: number; // 1..31
  active: boolean;
  note: string;
  createdAt: string;
  deletedAt?: string | null;
}

export interface EmployeeTransaction {
  id: string;
  employeeId: string;
  date: string; // YYYY-MM-DD
  type: EmployeeTransactionType;
  amount: number;
  note: string;
  createdBy: string | null;
  createdByName?: string;
  createdAt: string;
}

export interface EmployeeMonthlyPayroll {
  employeeId: string;
  month: string; // YYYY-MM
  salary: number;
  advances: number;
  expenses: number;
  bonuses: number;
  deductions: number;
  salaryPayments: number;
  /** إجمالي ما تم صرفه فعلياً للموظف هذا الشهر (سلف + مصروفات + دفعات راتب) */
  totalPaidOut: number;
  /** صافي المستحق للشهر قبل خصم دفعات الراتب النهائية: الراتب + المكافآت - الخصومات - السلف - المصروفات */
  netDueBeforeSalaryPayments: number;
  /** المتبقي المستحق للصرف الآن (قد يصبح سالباً إذا تجاوز الصرف المستحق) */
  remainingDue: number;
  transactionsCount: number;
}

export const EMPLOYEE_TX_TYPE_META: Record<
  EmployeeTransactionType,
  {
    label: string;
    description: string;
    effect: 'add' | 'subtract';
    isCashOutflow: boolean;
    badgeVariant: 'success' | 'info' | 'warning' | 'danger' | 'default';
  }
> = {
  advance: {
    label: 'سلفة',
    description: 'مبلغ مسحوب مقدماً من الراتب',
    effect: 'subtract',
    isCashOutflow: true,
    badgeVariant: 'warning',
  },
  expense: {
    label: 'مصروفات',
    description: 'مصروفات منصرفة على حساب الموظف',
    effect: 'subtract',
    isCashOutflow: true,
    badgeVariant: 'info',
  },
  bonus: {
    label: 'مكافأة',
    description: 'حافز أو مكافأة تُضاف لمستحق الموظف',
    effect: 'add',
    isCashOutflow: false,
    badgeVariant: 'success',
  },
  deduction: {
    label: 'خصم / جزاء',
    description: 'خصم إداري أو تأخير يُخصم من الراتب',
    effect: 'subtract',
    isCashOutflow: false,
    badgeVariant: 'danger',
  },
  salary_payment: {
    label: 'صرف راتب',
    description: 'دفعة تسوية / صرف الراتب الشهري',
    effect: 'subtract',
    isCashOutflow: true,
    badgeVariant: 'default',
  },
};

import { DEFAULT_SHOP_TIMEZONE, getShopCurrentMonthKey } from './timezone';

export function getCurrentMonthKey(timeZone: string = DEFAULT_SHOP_TIMEZONE): string {
  return getShopCurrentMonthKey(timeZone);
}

export function formatMonthArabic(monthKey: string): string {
  const [yearStr, monthStr] = monthKey.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) {
    return monthKey;
  }
  const date = new Date(year, month - 1, 1);
  return new Intl.DateTimeFormat('ar-EG', { month: 'long', year: 'numeric' }).format(date);
}

export function computeEmployeeMonthlyPayroll(
  employee: Pick<Employee, 'id' | 'salary'>,
  transactions: EmployeeTransaction[],
  monthKey: string
): EmployeeMonthlyPayroll {
  const monthTxs = transactions.filter(
    (t) => t.employeeId === employee.id && t.date.startsWith(monthKey)
  );

  let advances = 0;
  let expenses = 0;
  let bonuses = 0;
  let deductions = 0;
  let salaryPayments = 0;

  for (const tx of monthTxs) {
    const amt = Number(tx.amount || 0);
    if (tx.type === 'advance') advances += amt;
    else if (tx.type === 'expense') expenses += amt;
    else if (tx.type === 'bonus') bonuses += amt;
    else if (tx.type === 'deduction') deductions += amt;
    else if (tx.type === 'salary_payment') salaryPayments += amt;
  }

  const salary = Number((employee.salary || 0).toFixed(2));
  advances = Number(advances.toFixed(2));
  expenses = Number(expenses.toFixed(2));
  bonuses = Number(bonuses.toFixed(2));
  deductions = Number(deductions.toFixed(2));
  salaryPayments = Number(salaryPayments.toFixed(2));

  const totalPaidOut = Number((advances + expenses + salaryPayments).toFixed(2));
  const netDueBeforeSalaryPayments = Number(
    (salary + bonuses - deductions - advances - expenses).toFixed(2)
  );
  const remainingDue = Number((netDueBeforeSalaryPayments - salaryPayments).toFixed(2));

  return {
    employeeId: employee.id,
    month: monthKey,
    salary,
    advances,
    expenses,
    bonuses,
    deductions,
    salaryPayments,
    totalPaidOut,
    netDueBeforeSalaryPayments,
    remainingDue,
    transactionsCount: monthTxs.length,
  };
}

export function projectRemainingDueAfterTransaction(
  currentRemainingDue: number,
  type: EmployeeTransactionType,
  amount: number
): {
  nextRemainingDue: number;
  willBeNegative: boolean;
  deficitAmount: number;
} {
  const safeAmt = Number.isFinite(amount) && amount > 0 ? Number(amount.toFixed(2)) : 0;
  const delta = EMPLOYEE_TX_TYPE_META[type].effect === 'add' ? safeAmt : -safeAmt;
  const nextRemainingDue = Number((currentRemainingDue + delta).toFixed(2));
  const willBeNegative = nextRemainingDue < 0;
  const deficitAmount = willBeNegative ? Number(Math.abs(nextRemainingDue).toFixed(2)) : 0;
  return { nextRemainingDue, willBeNegative, deficitAmount };
}

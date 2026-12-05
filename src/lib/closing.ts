import type { StockMovement } from '@/lib/stock-ledger';
import type { Employee, EmployeeTransaction } from '@/lib/payroll';

export type ExpenseCostType = 'fixed' | 'variable';

export interface ExpenseCategory {
  id: string;
  name: string;
  costType: ExpenseCostType;
  isActive: boolean;
  sortOrder: number;
}

export interface RecurringExpenseTemplate {
  id: string;
  categoryId?: string | null;
  categoryName: string;
  costType: ExpenseCostType;
  amount: number;
  paymentMethod: 'cash' | 'wallet' | 'instapay' | 'bank';
  dayOfMonth: number; // 1..31
  active: boolean;
  note: string;
  lastPostedMonth?: string | null; // YYYY-MM
  createdAt: string;
}

export interface ShippingSettlement {
  id: string;
  settlementDate: string; // YYYY-MM-DD
  shippingCompany: string;
  amount: number;
  paymentMethod: 'cash' | 'wallet' | 'instapay' | 'bank';
  note: string;
  createdBy?: string | null;
  createdByName?: string;
  createdAt: string;
}

export interface DailyCloseReopenEntry {
  reopenedAt: string;
  reopenedBy?: string | null;
  reopenedByName: string;
  reason: string;
}

export interface DailyCloseRecord {
  id: string;
  closeDate: string; // YYYY-MM-DD
  status: 'closed' | 'reopened';
  orderCount: number;
  grossSales: number;
  returnsAndCancellations: number;
  shippingCashCollected: number;
  shippingSettlementsReceived: number;
  shippingSettlementsCash: number;
  directCashCollected: number;
  transfersTotal: number;
  expensesPaid: number;
  expensesPaidCash: number;
  supplierPayments: number;
  supplierPaymentsCash: number;
  employeeAdvances: number;
  cashReturns: number;
  expectedCash: number;
  countedCash: number;
  cashDifference: number; // > 0 زيادة, < 0 عجز
  note: string;
  closedAt: string;
  closedBy?: string | null;
  closedByName?: string;
  reopenedAt?: string | null;
  reopenedByName?: string | null;
  reopenReason?: string | null;
  reopenHistory: DailyCloseReopenEntry[];
  snapshotJson?: Record<string, any>;
}

export interface ClosingAdjustment {
  id: string;
  adjustmentDate: string; // YYYY-MM-DD (typically today)
  referenceCloseDate?: string | null; // YYYY-MM-DD
  referenceMonth?: string | null; // YYYY-MM
  targetType: 'sale' | 'expense' | 'payment' | 'shipping_settlement' | 'other';
  amountDelta: number;
  affectsCash: boolean;
  note: string;
  createdBy?: string | null;
  createdByName?: string;
  createdAt: string;
}

export interface MonthlyCloseWarning {
  code: 'open_days' | 'no_rent' | 'no_salary' | 'unknown_cost_products' | 'uncategorized_expenses';
  severity: 'blocking' | 'warning';
  title: string;
  detail: string;
  items?: string[];
}

export interface MonthlyCarryForwardBalances {
  stockTotalUnits: number;
  stockKnownCostValue: number;
  stockUnknownCostProductsCount: number;
  suppliersOwedTotal: number;
  employeeAdvancesBalance: number;
}

export interface MonthlyCloseRecord {
  id: string;
  monthKey: string; // YYYY-MM
  status: 'closed' | 'reopened';
  grossSales: number;
  returnsAndDiscounts: number;
  netRevenue: number;
  cogs: number;
  unknownCostProductsCount: number;
  unknownCostUnitsCount: number;
  grossProfit: number;
  variableCosts: number;
  damagesLossAtCost: number;
  contributionMargin: number;
  fixedCosts: number;
  netProfit: number;
  netProfitMarginPct: number;
  warnings: MonthlyCloseWarning[];
  carryForward: MonthlyCarryForwardBalances;
  note: string;
  closedAt: string;
  closedBy?: string | null;
  closedByName?: string;
  reopenedAt?: string | null;
  reopenedByName?: string | null;
  reopenReason?: string | null;
  reopenHistory?: DailyCloseReopenEntry[];
  snapshotJson?: Record<string, any>;
}

export type SalaryRunSettlementStatus = 'payable' | 'settled' | 'overpaid';

export interface MonthlySalaryRunItem {
  id?: string;
  employeeId: string;
  employeeName: string;
  monthlySalary: number;
  advancesAmount: number;
  computedNet: number; // signed: monthlySalary - advancesAmount - alreadyPaidAmount
  approvedNet: number; // >= 0: amount still payable included in the approved expense
  alreadyPaid: boolean; // true when computedNet <= 0 (settled or overpaid)
  alreadyPaidAmount: number;
  settlementStatus: SalaryRunSettlementStatus;
  note: string;
}

export interface MonthlySalaryRun {
  id: string;
  monthKey: string; // YYYY-MM
  status: 'pending' | 'approved';
  totalGrossSalary: number;
  totalAdvances: number;
  totalAlreadyPaid: number;
  totalNetPayable: number;
  includedCount: number;
  alreadyPaidCount: number;
  expenseId?: string | null;
  approvedAt?: string | null;
  approvedBy?: string | null;
  approvedByName?: string | null;
  items: MonthlySalaryRunItem[];
}

export interface MonthlySalaryRunDraftRow {
  employeeId: string;
  employeeName: string;
  roleTitle?: string;
  active: boolean;
  startDate?: string;
  joinedMidMonth: boolean;
  monthlySalary: number;
  advancesAmount: number;
  computedNet: number; // signed: monthlySalary - advancesAmount - alreadyPaidAmount
  approvedNet: number; // >= 0: defaults to Math.max(0, computedNet)
  alreadyPaid: boolean; // true when computedNet <= 0 (settled or overpaid)
  alreadyPaidAmount: number;
  settlementStatus: SalaryRunSettlementStatus;
  note: string;
}

export interface MonthlySalaryRunDraft {
  monthKey: string;
  status: 'pending' | 'approved';
  existingRunId?: string | null;
  expenseId?: string | null;
  approvedAt?: string | null;
  approvedByName?: string | null;
  rows: MonthlySalaryRunDraftRow[];
  totalGrossSalary: number;
  totalAdvances: number;
  totalAlreadyPaid: number;
  totalComputedNet: number;
  totalApprovedNet: number;
  includedCount: number;
  alreadyPaidCount: number;
  alreadyPaidTotal: number;
}

export interface SalaryRunOverrideInput {
  employeeId: string;
  approvedNet: number;
  note?: string;
}

export interface SalaryRunExpenseLike {
  id: string;
  type: 'fixed' | 'variable';
  category: string;
  amount: number;
  paymentMethod: 'cash' | 'wallet' | 'instapay' | 'bank';
  isCash?: boolean;
  date: string;
  notes: string;
  createdBy: string;
  salaryRunId?: string | null;
  salaryRunMonth?: string | null;
}

export const DEFAULT_EXPENSE_CATEGORIES: Omit<ExpenseCategory, 'id'>[] = [
  { name: 'إيجار', costType: 'fixed', isActive: true, sortOrder: 10 },
  { name: 'كهرباء', costType: 'fixed', isActive: true, sortOrder: 20 },
  { name: 'إنترنت', costType: 'fixed', isActive: true, sortOrder: 30 },
  { name: 'مرتبات', costType: 'fixed', isActive: true, sortOrder: 40 },
  { name: 'توصيل', costType: 'variable', isActive: true, sortOrder: 50 },
  { name: 'تغليف', costType: 'variable', isActive: true, sortOrder: 60 },
  { name: 'تسويق', costType: 'variable', isActive: true, sortOrder: 70 },
  { name: 'هوالك', costType: 'variable', isActive: true, sortOrder: 80 },
  { name: 'صيانة', costType: 'variable', isActive: true, sortOrder: 90 },
  { name: 'أخرى', costType: 'variable', isActive: true, sortOrder: 100 },
];

export const round2 = (n: number): number => Number((Number.isFinite(n) ? n : 0).toFixed(2));

export function getTodayDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * التحقق مما إذا كان التاريخ مقفلاً بسبب إقفال يومي أو إقفال شهري
 */
export function checkDateLockStatus(
  dateStr: string,
  dailyCloses: DailyCloseRecord[],
  monthlyCloses: MonthlyCloseRecord[]
): { locked: boolean; scope?: 'daily' | 'monthly'; reason?: string } {
  const dayKey = (dateStr || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) {
    return { locked: false };
  }
  const monthKey = dayKey.slice(0, 7);

  const closedMonth = monthlyCloses.find((m) => m.monthKey === monthKey && m.status === 'closed');
  if (closedMonth) {
    return {
      locked: true,
      scope: 'monthly',
      reason: `شهر ${monthKey} مقفل ضمن الإقفال الشهري ولا يمكن تعديل أي قيود بتاريخه. سجّل قيد تصحيح بتاريخ الشهر الحالي.`,
    };
  }

  const closedDay = dailyCloses.find((d) => d.closeDate === dayKey && d.status === 'closed');
  if (closedDay) {
    return {
      locked: true,
      scope: 'daily',
      reason: `يوم ${dayKey} مقفل ضمن الإقفال اليومي ولا يمكن تعديل قيوده. سجّل قيد تصحيح بتاريخ اليوم مع الإشارة لليوم المغلق، أو أعد فتح اليوم من حساب المالك.`,
    };
  }

  return { locked: false };
}

export interface WeightedCostResult {
  unitCost: number | null;
  isUnknown: boolean;
  source: 'weighted_purchase_avg' | 'product_cost' | 'unknown';
}

/**
 * حساب متوسط التكلفة المرجح للمشتريات حتى تاريخ البيع المحدد.
 * الصنف بدون تكلفة معروفة يُعلَّم كـ unknown ولا يُخمَّن أبداً.
 */
export function computeWeightedAverageUnitCostAtDate(params: {
  productId: string;
  asOfIso: string;
  purchaseInvoices: Array<{
    createdAt: string;
    items: Array<{ productId: string; quantity: number; unitCost: number }>;
  }>;
  stockMovements: StockMovement[];
  productFallbackCost?: number | null;
}): WeightedCostResult {
  const cutoffTs = new Date(params.asOfIso).getTime();
  let totalQty = 0;
  let totalCost = 0;

  for (const inv of params.purchaseInvoices) {
    const invTs = new Date(inv.createdAt).getTime();
    if (Number.isFinite(cutoffTs) && Number.isFinite(invTs) && invTs > cutoffTs) {
      continue;
    }
    for (const item of inv.items) {
      if (item.productId === params.productId && item.quantity > 0 && item.unitCost > 0) {
        totalQty += item.quantity;
        totalCost += item.quantity * item.unitCost;
      }
    }
  }

  // في حال عدم وجود بنود فواتير مشتريات في الذاكرة نراجع حركات التوريد المسجلة في دفتر المخزون حتى تاريخ البيع
  if (totalQty === 0) {
    for (const mv of params.stockMovements) {
      if (mv.productId !== params.productId) continue;
      if (mv.movementType !== 'purchase_in') continue;
      if (mv.quantityDelta <= 0 || mv.unitCost === null || mv.unitCost <= 0) continue;
      const mvTs = new Date(mv.createdAt).getTime();
      if (Number.isFinite(cutoffTs) && Number.isFinite(mvTs) && mvTs > cutoffTs) {
        continue;
      }
      totalQty += mv.quantityDelta;
      totalCost += mv.quantityDelta * mv.unitCost;
    }
  }

  if (totalQty > 0 && totalCost > 0) {
    return {
      unitCost: round2(totalCost / totalQty),
      isUnknown: false,
      source: 'weighted_purchase_avg',
    };
  }

  if (
    params.productFallbackCost !== undefined &&
    params.productFallbackCost !== null &&
    params.productFallbackCost > 0
  ) {
    return {
      unitCost: round2(params.productFallbackCost),
      isUnknown: false,
      source: 'product_cost',
    };
  }

  return {
    unitCost: null,
    isUnknown: true,
    source: 'unknown',
  };
}

export interface ShippingCompanyDailyBreakdown {
  company: string;
  deliveredOrdersCount: number;
  cashCollectedByCompany: number;
  settlementsReceived: number;
  netDelta: number; // collected - settled
}

export interface DailyClosePreview {
  closeDate: string;
  orderCount: number;
  posOrderCount: number;
  onlineOrderCount: number;
  grossSales: number;
  returnsAndCancellations: number;
  shippingCashCollected: number;
  shippingSettlementsReceived: number;
  shippingSettlementsCash: number;
  shippingSettlementsTransfers: number;
  directCashCollected: number;
  transfersTotal: number;
  expensesPaid: number;
  expensesPaidCash: number;
  supplierPayments: number;
  supplierPaymentsCash: number;
  employeeAdvances: number;
  cashReturns: number;
  adjustmentsCashDelta: number;
  expectedCash: number;
  byShippingCompany: ShippingCompanyDailyBreakdown[];
}

export function computeDailyClosePreview(params: {
  closeDate: string;
  salesInvoices: Array<{
    createdAt: string;
    subtotal: number;
    totalAmount: number;
    paidAmount: number;
    paymentMethod: 'cash' | 'wallet' | 'instapay' | 'credit' | 'split';
    status: string;
  }>;
  salesReturns: Array<{
    createdAt: string;
    refundAmount: number;
    refundMethod: 'cash' | 'wallet' | 'instapay' | 'credit';
  }>;
  onlineOrders: Array<{
    createdAt: string;
    deliveredAt?: string | null;
    cancelledAt?: string | null;
    status: string;
    subtotal: number;
    totalAmount: number;
    shippingCompany?: string | null;
  }>;
  shippingSettlements: ShippingSettlement[];
  expenses: Array<{
    date: string;
    amount: number;
    paymentMethod: 'cash' | 'wallet' | 'instapay' | 'bank';
    isCash?: boolean;
  }>;
  supplierPayments: Array<{
    paymentDate: string;
    amount: number;
    paymentMethod: 'cash' | 'wallet' | 'instapay' | 'bank' | 'credit';
  }>;
  employeeTransactions: EmployeeTransaction[];
  closingAdjustments: ClosingAdjustment[];
}): DailyClosePreview {
  const day = params.closeDate;

  const dayPosInvoices = params.salesInvoices.filter(
    (inv) => inv.createdAt.slice(0, 10) === day && inv.status !== 'cancelled'
  );
  const dayPosReturns = params.salesReturns.filter((r) => r.createdAt.slice(0, 10) === day);

  const dayOnlineActive = params.onlineOrders.filter(
    (o) => o.createdAt.slice(0, 10) === day && o.status !== 'cancelled'
  );
  const dayOnlineDelivered = params.onlineOrders.filter(
    (o) => o.status === 'delivered' && (o.deliveredAt || o.createdAt).slice(0, 10) === day
  );
  const dayOnlineCancelled = params.onlineOrders.filter(
    (o) => o.status === 'cancelled' && (o.cancelledAt || o.createdAt).slice(0, 10) === day
  );

  const posOrderCount = dayPosInvoices.length;
  const onlineOrderCount = dayOnlineActive.length;
  const orderCount = posOrderCount + onlineOrderCount;

  const grossSales = round2(
    dayPosInvoices.reduce((s, inv) => s + Number(inv.subtotal || inv.totalAmount || 0), 0) +
      dayOnlineActive.reduce((s, o) => s + Number(o.subtotal || o.totalAmount || 0), 0)
  );

  const returnsAndCancellations = round2(
    dayPosReturns.reduce((s, r) => s + Number(r.refundAmount || 0), 0) +
      dayOnlineCancelled.reduce((s, o) => s + Number(o.totalAmount || 0), 0)
  );

  const cashReturns = round2(
    dayPosReturns
      .filter((r) => r.refundMethod === 'cash')
      .reduce((s, r) => s + Number(r.refundAmount || 0), 0)
  );

  // نقدية شركات الشحن (طلبات تم توصيلها عبر شركة شحن محددة) مقابل نقدية مباشرة
  let shippingCashCollected = 0;
  let directOnlineCash = 0;
  const companyMap = new Map<string, ShippingCompanyDailyBreakdown>();

  for (const ord of dayOnlineDelivered) {
    const company = (ord.shippingCompany || '').trim();
    if (company) {
      shippingCashCollected += Number(ord.totalAmount || 0);
      const prev = companyMap.get(company) || {
        company,
        deliveredOrdersCount: 0,
        cashCollectedByCompany: 0,
        settlementsReceived: 0,
        netDelta: 0,
      };
      prev.deliveredOrdersCount += 1;
      prev.cashCollectedByCompany = round2(prev.cashCollectedByCompany + Number(ord.totalAmount || 0));
      companyMap.set(company, prev);
    } else {
      directOnlineCash += Number(ord.totalAmount || 0);
    }
  }
  shippingCashCollected = round2(shippingCashCollected);

  const daySettlements = params.shippingSettlements.filter((s) => s.settlementDate === day);
  let shippingSettlementsReceived = 0;
  let shippingSettlementsCash = 0;
  let shippingSettlementsTransfers = 0;

  for (const st of daySettlements) {
    const amt = Number(st.amount || 0);
    shippingSettlementsReceived += amt;
    if (st.paymentMethod === 'cash') shippingSettlementsCash += amt;
    else shippingSettlementsTransfers += amt;

    const comp = st.shippingCompany.trim() || 'شركة شحن';
    const prev = companyMap.get(comp) || {
      company: comp,
      deliveredOrdersCount: 0,
      cashCollectedByCompany: 0,
      settlementsReceived: 0,
      netDelta: 0,
    };
    prev.settlementsReceived = round2(prev.settlementsReceived + amt);
    companyMap.set(comp, prev);
  }

  shippingSettlementsReceived = round2(shippingSettlementsReceived);
  shippingSettlementsCash = round2(shippingSettlementsCash);
  shippingSettlementsTransfers = round2(shippingSettlementsTransfers);

  const byShippingCompany = Array.from(companyMap.values()).map((row) => ({
    ...row,
    netDelta: round2(row.cashCollectedByCompany - row.settlementsReceived),
  }));

  let posCashCollected = 0;
  let posTransfers = 0;
  for (const inv of dayPosInvoices) {
    if (inv.paymentMethod === 'cash' || inv.paymentMethod === 'split') {
      posCashCollected += Number(inv.paidAmount || 0);
    } else if (inv.paymentMethod === 'wallet' || inv.paymentMethod === 'instapay') {
      posTransfers += Number(inv.paidAmount || 0);
    }
  }

  const directCashCollected = round2(posCashCollected + directOnlineCash);
  const transfersTotal = round2(posTransfers + shippingSettlementsTransfers);

  const dayExpenses = params.expenses.filter((e) => e.date === day);
  const expensesPaid = round2(dayExpenses.reduce((s, e) => s + Number(e.amount || 0), 0));
  // المصروفات غير النقدية (مثل قيد اعتماد المرتبات isCash = false) لا تخصم من نقدية الدرج المتوقعة
  const expensesPaidCash = round2(
    dayExpenses
      .filter((e) => e.paymentMethod === 'cash' && e.isCash !== false)
      .reduce((s, e) => s + Number(e.amount || 0), 0)
  );

  const daySupplierPayments = params.supplierPayments.filter((p) => p.paymentDate === day);
  const supplierPayments = round2(
    daySupplierPayments.reduce((s, p) => s + Number(p.amount || 0), 0)
  );
  const supplierPaymentsCash = round2(
    daySupplierPayments
      .filter((p) => p.paymentMethod === 'cash')
      .reduce((s, p) => s + Number(p.amount || 0), 0)
  );

  const dayEmpCashOut = params.employeeTransactions.filter(
    (t) =>
      t.date === day &&
      (t.type === 'advance' || t.type === 'expense' || t.type === 'salary_payment')
  );
  const employeeAdvances = round2(dayEmpCashOut.reduce((s, t) => s + Number(t.amount || 0), 0));

  const adjustmentsCashDelta = round2(
    params.closingAdjustments
      .filter((a) => a.adjustmentDate === day && a.affectsCash)
      .reduce((s, a) => s + Number(a.amountDelta || 0), 0)
  );

  const expectedCash = round2(
    directCashCollected +
      shippingSettlementsCash -
      cashReturns -
      expensesPaidCash -
      supplierPaymentsCash -
      employeeAdvances +
      adjustmentsCashDelta
  );

  return {
    closeDate: day,
    orderCount,
    posOrderCount,
    onlineOrderCount,
    grossSales,
    returnsAndCancellations,
    shippingCashCollected,
    shippingSettlementsReceived,
    shippingSettlementsCash,
    shippingSettlementsTransfers,
    directCashCollected,
    transfersTotal,
    expensesPaid,
    expensesPaidCash,
    supplierPayments,
    supplierPaymentsCash,
    employeeAdvances,
    cashReturns,
    adjustmentsCashDelta,
    expectedCash,
    byShippingCompany,
  };
}

export function getDaysInMonthUpToCutoff(monthKey: string, todayKey: string): string[] {
  const [yStr, mStr] = monthKey.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) return [];
  const daysInMonth = new Date(year, month, 0).getDate();
  const isCurrentMonth = todayKey.startsWith(monthKey);
  const maxDay = isCurrentMonth
    ? Math.min(daysInMonth, Number(todayKey.slice(8, 10)) || daysInMonth)
    : daysInMonth;

  const out: string[] = [];
  for (let d = 1; d <= maxDay; d++) {
    out.push(`${monthKey}-${String(d).padStart(2, '0')}`);
  }
  return out;
}

export function getLastDayOfMonth(monthKey: string): string {
  const [yStr, mStr] = (monthKey || '').split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) {
    return `${monthKey}-28`;
  }
  const daysInMonth = new Date(year, month, 0).getDate();
  return `${monthKey}-${String(daysInMonth).padStart(2, '0')}`;
}

/**
 * احتساب مسير مرتبات الشهر من شاشة الموظفين وحركاتهم (السلف والرواتب المصروفة).
 * - لا يُستبعد أي موظف أبداً: صف لكل موظف نشط (أو غير نشط له حركة راتب/سلفة هذا الشهر).
 * - كل صف يعرض: الراتب الشهري، سلف الشهر، المدفوع مسبقاً من الراتب هذا الشهر،
 *   وصافي المتبقي المستحق = الراتب - السلف - المدفوع مسبقاً.
 * - إذا كان الصافي صفراً يُعرض «مسوّى»، وإذا كان سالباً يُعرض «مدفوع بالزيادة»، مع بقاء الصف ظاهراً.
 */
export function computeMonthlySalaryRunDraft(params: {
  monthKey: string;
  employees: Employee[];
  employeeTransactions: EmployeeTransaction[];
  existingRun?: MonthlySalaryRun | null;
}): MonthlySalaryRunDraft {
  const { monthKey, employees, employeeTransactions, existingRun } = params;

  const monthTx = employeeTransactions.filter((t) => t.date.startsWith(monthKey));
  const advancesByEmp = new Map<string, number>();
  const paidByEmp = new Map<string, number>();

  for (const tx of monthTx) {
    if (tx.type === 'advance') {
      advancesByEmp.set(tx.employeeId, round2((advancesByEmp.get(tx.employeeId) || 0) + Number(tx.amount || 0)));
    } else if (tx.type === 'salary_payment') {
      paidByEmp.set(tx.employeeId, round2((paidByEmp.get(tx.employeeId) || 0) + Number(tx.amount || 0)));
    }
  }

  const existingItemsByEmp = new Map<string, MonthlySalaryRunItem>();
  for (const item of existingRun?.items || []) {
    existingItemsByEmp.set(item.employeeId, item);
  }

  const eligibleEmployees = employees
    .filter((e) => e.active || (paidByEmp.get(e.id) || 0) > 0 || (advancesByEmp.get(e.id) || 0) > 0)
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name, 'ar'));

  let totalGrossSalary = 0;
  let totalAdvances = 0;
  let totalAlreadyPaid = 0;
  let totalComputedNet = 0;
  let totalApprovedNet = 0;
  let includedCount = 0;
  let alreadyPaidCount = 0;

  const rows: MonthlySalaryRunDraftRow[] = eligibleEmployees.map((emp) => {
    const monthlySalary = round2(Number(emp.salary || 0));
    const advancesAmount = round2(advancesByEmp.get(emp.id) || 0);
    const alreadyPaidAmount = round2(paidByEmp.get(emp.id) || 0);
    const computedNet = round2(monthlySalary - advancesAmount - alreadyPaidAmount);
    const defaultApprovedNet = round2(Math.max(0, computedNet));
    const settlementStatus: SalaryRunSettlementStatus =
      computedNet < 0 ? 'overpaid' : computedNet === 0 ? 'settled' : 'payable';
    const isSettled = computedNet <= 0;
    const joinedMidMonth = Boolean(
      emp.startDate && emp.startDate.startsWith(monthKey) && emp.startDate.slice(8, 10) !== '01'
    );

    const prev = existingItemsByEmp.get(emp.id);
    const approvedNet =
      prev !== undefined ? round2(Math.max(0, Number(prev.approvedNet))) : defaultApprovedNet;
    const note = prev !== undefined ? prev.note || '' : '';

    totalGrossSalary = round2(totalGrossSalary + monthlySalary);
    totalAdvances = round2(totalAdvances + advancesAmount);
    totalAlreadyPaid = round2(totalAlreadyPaid + alreadyPaidAmount);
    totalComputedNet = round2(totalComputedNet + defaultApprovedNet);
    totalApprovedNet = round2(totalApprovedNet + approvedNet);
    includedCount += 1;
    if (isSettled) {
      alreadyPaidCount += 1;
    }

    return {
      employeeId: emp.id,
      employeeName: emp.name,
      roleTitle: emp.role,
      active: emp.active,
      startDate: emp.startDate,
      joinedMidMonth,
      monthlySalary,
      advancesAmount,
      computedNet,
      approvedNet,
      alreadyPaid: isSettled,
      alreadyPaidAmount,
      settlementStatus,
      note,
    };
  });

  return {
    monthKey,
    status: existingRun?.status === 'approved' ? 'approved' : 'pending',
    existingRunId: existingRun?.id || null,
    expenseId: existingRun?.expenseId || null,
    approvedAt: existingRun?.approvedAt || null,
    approvedByName: existingRun?.approvedByName || null,
    rows,
    totalGrossSalary,
    totalAdvances,
    totalAlreadyPaid,
    totalComputedNet,
    totalApprovedNet,
    includedCount,
    alreadyPaidCount,
    alreadyPaidTotal: totalAlreadyPaid,
  };
}

/**
 * اعتماد مسير المرتبات بشكل Idempotent (حساب نقي يُستخدم محلياً وفي الاختبارات):
 * - يكتب مصروفاً واحداً فقط (غير نقدي isCash = false) بتاريخ آخر يوم في الشهر تحت تصنيف «مرتبات» (ثابت)
 *   بإجمالي المتبقي المستحق فقط، ومرتبطاً بالشهر وبالمسير.
 * - إعادة الاعتماد أو التعديل ثم إعادة الاعتماد تحدّث نفس المصروف ولا تنشئ مصروفاً ثانياً أبداً.
 * - يشترط وجود ملاحظة لكل صف عُدّل صافيه عن الصافي المحسوب (أو عن صفر في حالة المسوّى/المدفوع بالزيادة).
 */
export function applySalaryRunApprovalToLocalState<TExp extends SalaryRunExpenseLike>(params: {
  monthKey: string;
  employees: Employee[];
  employeeTransactions: EmployeeTransaction[];
  overrides?: SalaryRunOverrideInput[];
  existingRuns: MonthlySalaryRun[];
  existingExpenses: TExp[];
  actorName: string;
  actorId?: string | null;
  nowIso?: string;
  newRunId?: string;
  newExpenseId?: string;
}):
  | {
      ok: true;
      run: MonthlySalaryRun;
      runs: MonthlySalaryRun[];
      expenses: TExp[];
      expense: TExp | null;
    }
  | { ok: false; error: string } {
  const { monthKey, employees, employeeTransactions, existingRuns, existingExpenses, actorName } = params;
  if (!/^\d{4}-\d{2}$/.test(monthKey)) {
    return { ok: false, error: 'صيغة الشهر غير صالحة (المطلوب YYYY-MM)' };
  }

  const existingRun = existingRuns.find((r) => r.monthKey === monthKey) || null;
  const draft = computeMonthlySalaryRunDraft({
    monthKey,
    employees,
    employeeTransactions,
    existingRun,
  });

  const overrideMap = new Map<string, SalaryRunOverrideInput>();
  for (const ov of params.overrides || []) {
    overrideMap.set(ov.employeeId, ov);
  }

  const finalItems: MonthlySalaryRunItem[] = [];
  let totalGrossSalary = 0;
  let totalAdvances = 0;
  let totalAlreadyPaid = 0;
  let totalNetPayable = 0;
  let includedCount = 0;
  let alreadyPaidCount = 0;

  for (const row of draft.rows) {
    const defaultApproved = round2(Math.max(0, row.computedNet));
    const ov = overrideMap.get(row.employeeId);
    const approvedNet = ov !== undefined ? round2(Number(ov.approvedNet)) : row.approvedNet;
    const note = (ov !== undefined ? ov.note ?? '' : row.note || '').trim();

    if (!Number.isFinite(approvedNet) || approvedNet < 0) {
      return { ok: false, error: `صافي راتب الموظف "${row.employeeName}" غير صالح ولا يمكن أن يكون سالباً` };
    }

    if (approvedNet !== defaultApproved && note.length < 2) {
      return {
        ok: false,
        error: `يجب إدخال ملاحظة توضح سبب تعديل صافي راتب الموظف "${row.employeeName}"`,
      };
    }

    totalGrossSalary = round2(totalGrossSalary + row.monthlySalary);
    totalAdvances = round2(totalAdvances + row.advancesAmount);
    totalAlreadyPaid = round2(totalAlreadyPaid + row.alreadyPaidAmount);
    totalNetPayable = round2(totalNetPayable + approvedNet);
    includedCount += 1;
    if (row.computedNet <= 0) {
      alreadyPaidCount += 1;
    }

    finalItems.push({
      employeeId: row.employeeId,
      employeeName: row.employeeName,
      monthlySalary: row.monthlySalary,
      advancesAmount: row.advancesAmount,
      computedNet: row.computedNet,
      approvedNet,
      alreadyPaid: row.computedNet <= 0,
      alreadyPaidAmount: row.alreadyPaidAmount,
      settlementStatus: row.settlementStatus,
      note,
    });
  }

  const nowIso = params.nowIso || new Date().toISOString();
  const runId = existingRun?.id || params.newRunId || `srun-${monthKey}`;
  const lastDay = getLastDayOfMonth(monthKey);

  // البحث عن المصروف المرتبط مسبقاً بهذا المسير أو بهذا الشهر لضمان Idempotency
  const existingLinkedExpense =
    existingExpenses.find(
      (e) =>
        (existingRun?.expenseId && e.id === existingRun.expenseId) ||
        e.salaryRunId === runId ||
        (e.salaryRunMonth === monthKey && Boolean(e.salaryRunId))
    ) || null;

  let nextExpenses = existingExpenses.slice();
  let linkedExpense: TExp | null = null;
  let expenseId: string | null = null;

  if (totalNetPayable > 0) {
    expenseId = existingLinkedExpense?.id || params.newExpenseId || `exp-sal-${monthKey}`;
    const noteText = `اعتماد متبقي مسير مرتبات شهر ${monthKey} (${includedCount} موظف، مدفوع مسبقاً ${totalAlreadyPaid} ج.م)`;
    const updatedExpense = {
      ...(existingLinkedExpense || {}),
      id: expenseId,
      type: 'fixed' as const,
      category: 'مرتبات',
      amount: totalNetPayable,
      paymentMethod: existingLinkedExpense?.paymentMethod || ('cash' as const),
      isCash: false,
      date: lastDay,
      notes: noteText,
      createdBy: actorName || 'الإدارة',
      salaryRunId: runId,
      salaryRunMonth: monthKey,
    } as TExp;

    if (existingLinkedExpense) {
      nextExpenses = nextExpenses.map((e) => (e.id === existingLinkedExpense.id ? updatedExpense : e));
    } else {
      nextExpenses = [updatedExpense, ...nextExpenses];
    }
    linkedExpense = updatedExpense;
  } else if (existingLinkedExpense) {
    nextExpenses = nextExpenses.filter((e) => e.id !== existingLinkedExpense.id);
    expenseId = null;
  }

  const approvedRun: MonthlySalaryRun = {
    id: runId,
    monthKey,
    status: 'approved',
    totalGrossSalary,
    totalAdvances,
    totalAlreadyPaid,
    totalNetPayable,
    includedCount,
    alreadyPaidCount,
    expenseId,
    approvedAt: nowIso,
    approvedBy: params.actorId || null,
    approvedByName: actorName || 'الإدارة',
    items: finalItems,
  };

  const nextRuns = existingRun
    ? existingRuns.map((r) => (r.monthKey === monthKey ? approvedRun : r))
    : [approvedRun, ...existingRuns];

  return {
    ok: true,
    run: approvedRun,
    runs: nextRuns,
    expenses: nextExpenses,
    expense: linkedExpense,
  };
}

export interface MonthlyClosePreview {
  monthKey: string;
  openDays: string[];
  closedDaysCount: number;
  totalTrackedDays: number;
  canClose: boolean;
  warnings: MonthlyCloseWarning[];
  // سلم قائمة الدخل بالعربية (Exact Arabic Ladder)
  grossSales: number; // إجمالي المبيعات
  returnsAndDiscounts: number; // ناقص المرتجعات والخصومات
  netRevenue: number; // = صافي الإيراد
  cogs: number; // ناقص تكلفة البضاعة المبيعة
  unknownCostProductsCount: number;
  unknownCostProductNames: string[];
  unknownCostUnitsCount: number;
  grossProfit: number; // = الربح الإجمالي
  variableCosts: number; // ناقص التكاليف المتغيرة
  damagesLossAtCost: number; // خسائر الهوالك بالتكلفة (سطر مستقل من دفتر المخزون)
  damagesUnknownCostUnits: number;
  contributionMargin: number; // = هامش المساهمة
  fixedCosts: number; // ناقص التكاليف الثابتة
  netProfit: number; // = صافي الربح
  netProfitMarginPct: number; // نسبة صافي الربح من صافي الإيراد
  // تفاصيل مساعدة للطباعة والمراجعة
  variableBreakdown: Array<{ category: string; amount: number }>;
  fixedBreakdown: Array<{ category: string; amount: number }>;
  salaryRunStatus: 'pending' | 'approved';
  salaryRunApprovedTotal: number;
  salaryAlreadyPaidTotal: number;
  totalSalaryCostInPnL: number;
  carryForward: MonthlyCarryForwardBalances;
}

export function computeMonthlyClosePreview(params: {
  monthKey: string;
  todayKey?: string;
  dailyCloses: DailyCloseRecord[];
  products: Array<{
    id: string;
    name: string;
    costPrice: number;
    extraCost: number;
    currentStock: number;
  }>;
  salesInvoices: Array<{
    createdAt: string;
    subtotal: number;
    discount: number;
    status: string;
    items: Array<{ productId: string; productName: string; quantity: number; discount: number }>;
  }>;
  salesReturns: Array<{
    createdAt: string;
    refundAmount: number;
    items: Array<{ productId: string; quantity: number; condition: 'sellable' | 'damaged' }>;
  }>;
  onlineOrders: Array<{
    createdAt: string;
    deliveredAt?: string | null;
    status: string;
    subtotal: number;
    items: Array<{ productId: string; productName: string; quantity: number }>;
  }>;
  purchaseInvoices: Array<{
    createdAt: string;
    items: Array<{ productId: string; quantity: number; unitCost: number }>;
  }>;
  stockMovements: StockMovement[];
  expenses: Array<{
    date: string;
    type: 'fixed' | 'variable';
    category: string;
    amount: number;
    salaryRunId?: string | null;
    salaryRunMonth?: string | null;
  }>;
  expenseCategories: ExpenseCategory[];
  suppliers: Array<{ owedBalance: number }>;
  employees: Employee[];
  employeeTransactions: EmployeeTransaction[];
  salaryRuns?: MonthlySalaryRun[];
}): MonthlyClosePreview {
  const monthKey = params.monthKey;
  const todayKey = params.todayKey || getTodayDateKey();
  const productMap = new Map(params.products.map((p) => [p.id, p]));

  // 1. الأيام المفتوحة في الشهر
  const trackedDays = getDaysInMonthUpToCutoff(monthKey, todayKey);
  const closedDaySet = new Set(
    params.dailyCloses
      .filter((d) => d.closeDate.startsWith(monthKey) && d.status === 'closed')
      .map((d) => d.closeDate)
  );
  const openDays = trackedDays.filter((d) => !closedDaySet.has(d));

  // 2. المبيعات والمرتجعات والخصومات وتكلفة البضاعة المبيعة بمتوسط الشراء المرجح حتى تاريخ البيع
  const monthPosSales = params.salesInvoices.filter(
    (inv) => inv.createdAt.startsWith(monthKey) && inv.status !== 'cancelled'
  );
  const monthReturns = params.salesReturns.filter((r) => r.createdAt.startsWith(monthKey));
  const monthOnlineDelivered = params.onlineOrders.filter(
    (o) => o.status === 'delivered' && (o.deliveredAt || o.createdAt).startsWith(monthKey)
  );

  let grossSales = 0;
  let lineAndInvoiceDiscounts = 0;
  let cogs = 0;
  let unknownCostUnitsCount = 0;
  const unknownCostProductNameSet = new Set<string>();

  for (const inv of monthPosSales) {
    grossSales += Number(inv.subtotal || 0);
    lineAndInvoiceDiscounts += Number(inv.discount || 0);
    for (const item of inv.items) {
      const prod = productMap.get(item.productId);
      const fallback = prod ? round2(prod.costPrice + prod.extraCost) : 0;
      const costRes = computeWeightedAverageUnitCostAtDate({
        productId: item.productId,
        asOfIso: inv.createdAt,
        purchaseInvoices: params.purchaseInvoices,
        stockMovements: params.stockMovements,
        productFallbackCost: fallback,
      });
      if (costRes.isUnknown || costRes.unitCost === null) {
        unknownCostUnitsCount += item.quantity;
        unknownCostProductNameSet.add(item.productName || prod?.name || item.productId);
      } else {
        cogs += item.quantity * costRes.unitCost;
      }
    }
  }

  for (const ord of monthOnlineDelivered) {
    grossSales += Number(ord.subtotal || 0);
    const saleIso = ord.deliveredAt || ord.createdAt;
    for (const item of ord.items) {
      const prod = productMap.get(item.productId);
      const fallback = prod ? round2(prod.costPrice + prod.extraCost) : 0;
      const costRes = computeWeightedAverageUnitCostAtDate({
        productId: item.productId,
        asOfIso: saleIso,
        purchaseInvoices: params.purchaseInvoices,
        stockMovements: params.stockMovements,
        productFallbackCost: fallback,
      });
      if (costRes.isUnknown || costRes.unitCost === null) {
        unknownCostUnitsCount += item.quantity;
        unknownCostProductNameSet.add(item.productName || prod?.name || item.productId);
      } else {
        cogs += item.quantity * costRes.unitCost;
      }
    }
  }

  let returnsTotal = 0;
  for (const ret of monthReturns) {
    returnsTotal += Number(ret.refundAmount || 0);
    for (const ri of ret.items) {
      if (ri.condition === 'sellable') {
        const prod = productMap.get(ri.productId);
        const fallback = prod ? round2(prod.costPrice + prod.extraCost) : 0;
        const costRes = computeWeightedAverageUnitCostAtDate({
          productId: ri.productId,
          asOfIso: ret.createdAt,
          purchaseInvoices: params.purchaseInvoices,
          stockMovements: params.stockMovements,
          productFallbackCost: fallback,
        });
        if (!costRes.isUnknown && costRes.unitCost !== null) {
          cogs = Math.max(0, cogs - ri.quantity * costRes.unitCost);
        }
      }
    }
  }

  // إضافة أي أصناف حالية بالمخزون بلا تكلفة معروفة لقائمة التنبيهات
  let stockUnknownCostProductsCount = 0;
  let stockTotalUnits = 0;
  let stockKnownCostValue = 0;
  for (const p of params.products) {
    stockTotalUnits += Number(p.currentStock || 0);
    const totalUnitCost = round2((p.costPrice || 0) + (p.extraCost || 0));
    if (totalUnitCost <= 0) {
      stockUnknownCostProductsCount += 1;
      unknownCostProductNameSet.add(p.name);
    } else {
      stockKnownCostValue += Number(p.currentStock || 0) * totalUnitCost;
    }
  }

  grossSales = round2(grossSales);
  const returnsAndDiscounts = round2(returnsTotal + lineAndInvoiceDiscounts);
  const netRevenue = round2(grossSales - returnsAndDiscounts);
  cogs = round2(cogs);
  const grossProfit = round2(netRevenue - cogs);

  // 3. الهوالك من دفتر حركات المخزون (سطر مستقل بالتكلفة)
  let damagesLossAtCost = 0;
  let damagesUnknownCostUnits = 0;
  const monthDamageMovements = params.stockMovements.filter(
    (m) => m.movementType === 'damage' && m.createdAt.startsWith(monthKey)
  );
  for (const mv of monthDamageMovements) {
    const qty = Math.abs(Number(mv.quantityDelta || 0));
    if (mv.unitCost !== null && mv.unitCost > 0) {
      damagesLossAtCost += qty * mv.unitCost;
    } else {
      const prod = productMap.get(mv.productId);
      const fallback = prod ? round2(prod.costPrice + prod.extraCost) : 0;
      const costRes = computeWeightedAverageUnitCostAtDate({
        productId: mv.productId,
        asOfIso: mv.createdAt,
        purchaseInvoices: params.purchaseInvoices,
        stockMovements: params.stockMovements,
        productFallbackCost: fallback,
      });
      if (!costRes.isUnknown && costRes.unitCost !== null) {
        damagesLossAtCost += qty * costRes.unitCost;
      } else {
        damagesUnknownCostUnits += qty;
        if (prod) unknownCostProductNameSet.add(prod.name);
      }
    }
  }
  damagesLossAtCost = round2(damagesLossAtCost);

  // 4. المصروفات المتغيرة والثابتة + فحص التصنيفات والتحذيرات
  const monthExpenses = params.expenses.filter((e) => e.date.startsWith(monthKey));
  const categoryTypeMap = new Map<string, ExpenseCostType>();
  for (const cat of params.expenseCategories) {
    categoryTypeMap.set(cat.name.trim(), cat.costType);
  }

  const varMap = new Map<string, number>();
  const fixMap = new Map<string, number>();
  let variableCosts = 0;
  let fixedCosts = 0;
  const uncategorizedExpenseLabels: string[] = [];
  let hasRentEntry = false;
  let hasSalaryExpenseEntry = false;

  for (const exp of monthExpenses) {
    const catName = (exp.category || '').trim();
    const knownType = catName ? categoryTypeMap.get(catName) : undefined;
    if (!catName || !knownType) {
      uncategorizedExpenseLabels.push(catName || `مصروف بدون تصنيف (${exp.date})`);
    }
    const effectiveType: ExpenseCostType = knownType || exp.type || 'variable';
    const label = catName || 'غير مصنف';

    if (catName.includes('إيجار') || catName.includes('ايجار')) {
      hasRentEntry = true;
    }
    if (catName.includes('مرتب') || catName.includes('راتب') || catName.includes('رواتب')) {
      hasSalaryExpenseEntry = true;
    }

    if (effectiveType === 'fixed') {
      fixedCosts += Number(exp.amount || 0);
      fixMap.set(label, round2((fixMap.get(label) || 0) + Number(exp.amount || 0)));
    } else {
      variableCosts += Number(exp.amount || 0);
      varMap.set(label, round2((varMap.get(label) || 0) + Number(exp.amount || 0)));
    }
  }

  // إجمالي تكلفة المرتبات في قائمة الدخل = ما صُرف مسبقاً خلال الشهر (salary_payment) + المتبقي المعتمد في مصروف «مرتبات»
  // وتُجمع في بند «مرتبات» واحد فقط تحت التكاليف الثابتة بدون أي ازدواج، بينما السلف لا تُحسب كمصروف مستقل أبداً.
  const monthSalaryPayments = round2(
    params.employeeTransactions
      .filter((t) => t.date.startsWith(monthKey) && t.type === 'salary_payment')
      .reduce((s, t) => s + Number(t.amount || 0), 0)
  );

  if (monthSalaryPayments > 0) {
    fixedCosts += monthSalaryPayments;
    fixMap.set('مرتبات', round2((fixMap.get('مرتبات') || 0) + monthSalaryPayments));
  }

  const approvedSalaryRun = (params.salaryRuns || []).find(
    (r) => r.monthKey === monthKey && r.status === 'approved'
  );
  const salaryRunStatus: 'pending' | 'approved' = approvedSalaryRun ? 'approved' : 'pending';
  const salaryRunApprovedTotal = approvedSalaryRun ? round2(approvedSalaryRun.totalNetPayable) : 0;
  const totalSalaryCostInPnL = round2(fixMap.get('مرتبات') || 0);
  // التحذير يظل ظاهراً قبل اعتماد مسير المرتبات (أو وجود مصروف مرتبات فعلي) ويختفي فور الاعتماد
  const hasSalaryEntry = hasSalaryExpenseEntry || Boolean(approvedSalaryRun);

  variableCosts = round2(variableCosts);
  fixedCosts = round2(fixedCosts);

  const contributionMargin = round2(grossProfit - variableCosts - damagesLossAtCost);
  const netProfit = round2(contributionMargin - fixedCosts);
  const netProfitMarginPct = netRevenue > 0 ? round2((netProfit / netRevenue) * 100) : 0;

  // 5. بناء تحذيرات ما قبل الإقفال الشهري
  const warnings: MonthlyCloseWarning[] = [];

  if (openDays.length > 0) {
    warnings.push({
      code: 'open_days',
      severity: 'blocking',
      title: `يوجد ${openDays.length} يوم مفتوح لم يُقفل بعد في هذا الشهر`,
      detail: 'يجب إقفال جميع الأيام المفتوحة في الإقفال اليومي قبل اعتماد الإقفال الشهري.',
      items: openDays,
    });
  }

  if (!hasRentEntry) {
    warnings.push({
      code: 'no_rent',
      severity: 'warning',
      title: 'لا يوجد قيد إيجار مسجل لهذا الشهر',
      detail: 'تحقق من تسجيل أو ترحيل مصروف الإيجار الشهري الثابت قبل الإقفال.',
    });
  }

  if (!hasSalaryEntry) {
    warnings.push({
      code: 'no_salary',
      severity: 'warning',
      title: 'لم يتم اعتماد مرتبات هذا الشهر بعد',
      detail: 'مسير المرتبات قيد الانتظار ولا يوجد مصروف تحت تصنيف «مرتبات» لهذا الشهر. اعتمد مسير المرتبات أعلاه لترحيل قيد المرتبات الثابت قبل الإقفال.',
    });
  }

  const unknownCostProductNames = Array.from(unknownCostProductNameSet);
  if (unknownCostProductNames.length > 0) {
    warnings.push({
      code: 'unknown_cost_products',
      severity: 'warning',
      title: `يوجد ${unknownCostProductNames.length} صنف بدون تكلفة معروفة (لم تُخمَّن)`,
      detail: 'الأصناف بلا تكلفة شراء لم تُحتسب ضمن تكلفة البضاعة المبيعة، ويُنصح بمراجعة تكلفتها.',
      items: unknownCostProductNames,
    });
  }

  if (uncategorizedExpenseLabels.length > 0) {
    warnings.push({
      code: 'uncategorized_expenses',
      severity: 'warning',
      title: `يوجد ${uncategorizedExpenseLabels.length} مصروف بدون تصنيف معتمد`,
      detail: 'يفضّل ربط كل مصروف بتصنيف ثابت أو متغير لضمان دقة هامش المساهمة.',
      items: uncategorizedExpenseLabels,
    });
  }

  // 6. الأرصدة المرحلة تلقائياً للشهر الجديد (لا حاجة لإجراء افتتاح شهر جديد)
  const suppliersOwedTotal = round2(
    params.suppliers.reduce((s, sup) => s + Number(sup.owedBalance || 0), 0)
  );
  const employeeAdvancesBalance = round2(
    params.employeeTransactions
      .filter((t) => t.date <= `${monthKey}-31` && t.type === 'advance')
      .reduce((s, t) => s + Number(t.amount || 0), 0)
  );

  return {
    monthKey,
    openDays,
    closedDaysCount: closedDaySet.size,
    totalTrackedDays: trackedDays.length,
    canClose: openDays.length === 0,
    warnings,
    grossSales,
    returnsAndDiscounts,
    netRevenue,
    cogs,
    unknownCostProductsCount: unknownCostProductNames.length,
    unknownCostProductNames,
    unknownCostUnitsCount: round2(unknownCostUnitsCount),
    grossProfit,
    variableCosts,
    damagesLossAtCost,
    damagesUnknownCostUnits: round2(damagesUnknownCostUnits),
    contributionMargin,
    fixedCosts,
    netProfit,
    netProfitMarginPct,
    variableBreakdown: Array.from(varMap.entries()).map(([category, amount]) => ({
      category,
      amount,
    })),
    fixedBreakdown: Array.from(fixMap.entries()).map(([category, amount]) => ({
      category,
      amount,
    })),
    salaryRunStatus,
    salaryRunApprovedTotal,
    salaryAlreadyPaidTotal: monthSalaryPayments,
    totalSalaryCostInPnL,
    carryForward: {
      stockTotalUnits: round2(stockTotalUnits),
      stockKnownCostValue: round2(stockKnownCostValue),
      stockUnknownCostProductsCount,
      suppliersOwedTotal,
      employeeAdvancesBalance,
    },
  };
}

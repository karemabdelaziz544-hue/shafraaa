import type { StockMovement } from '@/lib/stock-ledger';
import type { Employee, EmployeeTransaction } from '@/lib/payroll';
import {
  DEFAULT_SHOP_TIMEZONE,
  getShopTodayDateKey,
  toShopDateKey,
  toShopMonthKey,
} from '@/lib/timezone';
import {
  buildWalletBreakdown,
  type ShopWallet,
  type WalletBreakdownRow,
} from '@/lib/wallets';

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
  pendingCollectionsCash?: number;
  pendingCollectionsWallet?: number;
  pendingCollectionsInstapay?: number;
  pendingCollectionsCard?: number;
  note: string;
  closedAt: string;
  closedBy?: string | null;
  closedByName?: string;
  reopenedAt?: string | null;
  reopenedByName?: string | null;
  reopenReason?: string | null;
  reopenHistory: DailyCloseReopenEntry[];
  varianceReason?: string | null;
  varianceConfirmed?: boolean;
  varianceConfirmedBy?: string | null;
  varianceConfirmedAt?: string | null;
  snapshotJson?: Record<string, any>;
}

export const DEFAULT_CLOSING_VARIANCE_THRESHOLD = 100;

export interface ClosingVarianceGateResult {
  allowed: boolean;
  requiresConfirmation: boolean;
  direction: 'overage' | 'shortage' | 'exact';
  absVariance: number;
  threshold: number;
  error: string | null;
}

export function evaluateClosingVarianceGate(params: {
  cashDifference: number;
  threshold?: number;
  varianceReason?: string | null;
  varianceConfirmed?: boolean;
}): ClosingVarianceGateResult {
  const diff = round2(Number(params.cashDifference || 0));
  const absVariance = round2(Math.abs(diff));
  const rawThreshold = Number(params.threshold);
  const threshold = round2(
    Number.isFinite(rawThreshold) && rawThreshold >= 0
      ? rawThreshold
      : DEFAULT_CLOSING_VARIANCE_THRESHOLD
  );
  const direction: 'overage' | 'shortage' | 'exact' =
    diff > 0 ? 'overage' : diff < 0 ? 'shortage' : 'exact';
  const requiresConfirmation = absVariance > threshold;

  if (!requiresConfirmation) {
    return {
      allowed: true,
      requiresConfirmation: false,
      direction,
      absVariance,
      threshold,
      error: null,
    };
  }

  const label = direction === 'overage' ? 'زيادة' : 'عجز';
  const reason = (params.varianceReason || '').trim();
  if (reason.length < 3) {
    return {
      allowed: false,
      requiresConfirmation: true,
      direction,
      absVariance,
      threshold,
      error: `يوجد فارق ${label} بقيمة ${absVariance.toFixed(2)} ج.م يتجاوز الحد المسموح (${threshold.toFixed(2)} ج.م). يجب كتابة سبب واضح للفارق (3 أحرف على الأقل) قبل الإقفال.`,
    };
  }

  if (!params.varianceConfirmed) {
    return {
      allowed: false,
      requiresConfirmation: true,
      direction,
      absVariance,
      threshold,
      error: `يوجد فارق ${label} بقيمة ${absVariance.toFixed(2)} ج.م يتجاوز الحد المسموح (${threshold.toFixed(2)} ج.م). يجب تأكيد مراجعة النقدية المعدودة واعتماد الفارق قبل الإقفال.`,
    };
  }

  return {
    allowed: true,
    requiresConfirmation: true,
    direction,
    absVariance,
    threshold,
    error: null,
  };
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
  paymentMethod: 'cash' | 'wallet' | 'instapay' | 'bank' | 'non_cash';
  isCash?: boolean;
  date: string;
  notes: string;
  createdBy: string;
  createdByName?: string;
  createdAt?: string;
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

export function getTodayDateKey(timeZone: string = DEFAULT_SHOP_TIMEZONE): string {
  return getShopTodayDateKey(timeZone);
}

/**
 * استخراج تكلفة المرتبات الإجمالية المجمّدة لمسير مرتبات معتمد (مصدر واحد لقائمة الدخل وآخر العمليات).
 * إذا كان totalGrossSalary المجمّد يساوي صفراً (مسير قديم قبل Migration 13) نرجع تلقائياً لمجموع رواتب البنود.
 */
export function resolveApprovedRunGrossSalary(run: MonthlySalaryRun | null | undefined): number {
  if (!run) return 0;
  let frozenGross = round2(Number(run.totalGrossSalary || 0));
  if (frozenGross <= 0 && Array.isArray(run.items) && run.items.length > 0) {
    frozenGross = round2(
      run.items.reduce((sum, item) => {
        const itemGross = Number(item.monthlySalary || 0);
        if (itemGross > 0) return sum + itemGross;
        const derived =
          Number(item.computedNet || 0) +
          Number(item.alreadyPaidAmount || 0) +
          Number(item.advancesAmount || 0);
        return sum + Math.max(0, derived);
      }, 0)
    );
  }
  return frozenGross;
}

/**
 * تحديد قيمة بند المصروف المعروض في النشاط الأخير (يستخدم إجمالي الراتب المجمّد لمسير المرتبات المعتمد
 * بدلاً من صافي المتبقي حتى يطابق قائمة الدخل من مصدر واحد).
 */
export function resolveActivityExpenseAmount(
  expense: { amount: number; salaryRunId?: string | null; salaryRunMonth?: string | null },
  salaryRuns: MonthlySalaryRun[] = []
): { amount: number; isApprovedSalaryRun: boolean } {
  if (expense.salaryRunId || expense.salaryRunMonth) {
    const matchedRun = salaryRuns.find(
      (r) =>
        r.status === 'approved' &&
        ((expense.salaryRunId && r.id === expense.salaryRunId) ||
          (expense.salaryRunMonth && r.monthKey === expense.salaryRunMonth))
    );
    if (matchedRun) {
      return {
        amount: resolveApprovedRunGrossSalary(matchedRun),
        isApprovedSalaryRun: true,
      };
    }
  }
  return {
    amount: round2(Number(expense.amount || 0)),
    isApprovedSalaryRun: false,
  };
}

/**
 * التحقق مما إذا كان التاريخ مقفلاً بسبب إقفال يومي أو إقفال شهري
 */
export function checkDateLockStatus(
  dateStr: string,
  dailyCloses: DailyCloseRecord[],
  monthlyCloses: MonthlyCloseRecord[],
  todayKey: string = getTodayDateKey()
): {
  locked: boolean;
  scope?: 'daily' | 'monthly';
  isToday?: boolean;
  lockedDate?: string;
  reason?: string;
} {
  const dayKey = (dateStr || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) {
    return { locked: false };
  }
  const monthKey = dayKey.slice(0, 7);
  const isToday = dayKey === todayKey;

  const closedMonth = monthlyCloses.find((m) => m.monthKey === monthKey && m.status === 'closed');
  if (closedMonth) {
    return {
      locked: true,
      scope: 'monthly',
      isToday,
      lockedDate: dayKey,
      reason: `شهر ${monthKey} مقفل ضمن الإقفال الشهري ولا يمكن تعديل أي قيود بتاريخه. أعد فتح الشهر من حساب المالك أو سجّل قيد تصحيح في شهر مفتوح.`,
    };
  }

  const closedDay = dailyCloses.find((d) => d.closeDate === dayKey && d.status === 'closed');
  if (closedDay) {
    if (isToday) {
      return {
        locked: true,
        scope: 'daily',
        isToday: true,
        lockedDate: dayKey,
        reason: `تم إقفال يوم اليوم (${dayKey}) مسبقاً. اضغط «إعادة فتح اليوم» مع تسجيل السبب لاستكمال العمل على تاريخ اليوم.`,
      };
    }
    return {
      locked: true,
      scope: 'daily',
      isToday: false,
      lockedDate: dayKey,
      reason: `يوم ${dayKey} مقفل ضمن الإقفال اليومي ولا يمكن تعديل قيوده. أعد فتح اليوم من حساب المالك أو سجّل قيد تصحيح بتاريخ يوم مفتوح.`,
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
  openingCash: number;
  cashDebtPayments: number;
  cashWithdrawals: number;
  walletTotal: number;
  walletBreakdown: WalletBreakdownRow[];
  instapayTotal: number;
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
  pendingCollectionsCash: number;
  pendingCollectionsWallet: number;
  pendingCollectionsWalletBreakdown: WalletBreakdownRow[];
  pendingCollectionsInstapay: number;
  pendingCollectionsCard: number;
  adjustmentsCashDelta: number;
  totalCashIn: number;
  totalCashOut: number;
  expectedCash: number;
  byShippingCompany: ShippingCompanyDailyBreakdown[];
}

export function computeDailyClosePreview(params: {
  closeDate: string;
  openingCash?: number;
  drawerSessions?: Array<{
    openedAt: string;
    status: 'open' | 'closed';
    openingCash: number;
    cashDebtPayments: number;
  }>;
  ownerWithdrawals?: Array<{
    date: string;
    amount: number;
    paymentMethod: 'cash' | 'wallet' | 'instapay';
  }>;
  salesInvoices: Array<{
    createdAt: string;
    subtotal: number;
    totalAmount: number;
    paidAmount: number;
    paymentMethod: 'cash' | 'wallet' | 'instapay' | 'credit' | 'split' | 'pending';
    walletId?: string | null;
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
    paymentMethod: 'cash' | 'wallet' | 'instapay' | 'bank' | 'non_cash';
    isCash?: boolean;
    salaryRunId?: string | null;
  }>;
  supplierPayments: Array<{
    paymentDate: string;
    amount: number;
    paymentMethod: 'cash' | 'wallet' | 'instapay' | 'bank' | 'credit';
  }>;
  employeeTransactions: EmployeeTransaction[];
  closingAdjustments: ClosingAdjustment[];
  invoicePayments?: Array<{
    businessDate: string;
    amount: number;
    method: 'cash' | 'wallet' | 'instapay' | 'card';
    walletId?: string | null;
  }>;
  shopWallets?: ShopWallet[];
  timeZone?: string;
}): DailyClosePreview {
  const tz = params.timeZone || DEFAULT_SHOP_TIMEZONE;
  const day = toShopDateKey(params.closeDate, tz);

  // مصدر نقدية واحد موحد مع الدرج: رصيد الافتتاح من أحدث جلسة لنفس اليوم + سداد ديون العملاء نقداً من جلسات نفس اليوم (بتوقيت المحل)
  const dayDrawers = (params.drawerSessions || [])
    .filter((d) => toShopDateKey(d.openedAt, tz) === day)
    .sort((a, b) => new Date(b.openedAt).getTime() - new Date(a.openedAt).getTime());
  const openingCash = round2(
    params.openingCash !== undefined
      ? Number(params.openingCash || 0)
      : dayDrawers.length > 0
      ? Number(dayDrawers[0].openingCash || 0)
      : 0
  );
  const cashDebtPayments = round2(
    dayDrawers.reduce((s, d) => s + Number(d.cashDebtPayments || 0), 0)
  );
  const cashWithdrawals = round2(
    (params.ownerWithdrawals || [])
      .filter((w) => toShopDateKey(w.date, tz) === day && w.paymentMethod === 'cash')
      .reduce((s, w) => s + Number(w.amount || 0), 0)
  );

  const dayPosInvoices = params.salesInvoices.filter(
    (inv) => toShopDateKey(inv.createdAt, tz) === day && inv.status !== 'cancelled'
  );
  const dayPosReturns = params.salesReturns.filter((r) => toShopDateKey(r.createdAt, tz) === day);

  const dayOnlineActive = params.onlineOrders.filter(
    (o) => toShopDateKey(o.createdAt, tz) === day && o.status !== 'cancelled'
  );
  const dayOnlineDelivered = params.onlineOrders.filter(
    (o) => o.status === 'delivered' && toShopDateKey(o.deliveredAt || o.createdAt, tz) === day
  );
  const dayOnlineCancelled = params.onlineOrders.filter(
    (o) => o.status === 'cancelled' && toShopDateKey(o.cancelledAt || o.createdAt, tz) === day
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
  let walletTotal = 0;
  let instapayTotal = 0;
  const walletBreakdownRows: Array<{ walletId?: string | null; amount: number }> = [];
  for (const inv of dayPosInvoices) {
    if (inv.paymentMethod === 'cash' || inv.paymentMethod === 'split') {
      posCashCollected += Number(inv.paidAmount || 0);
    } else if (inv.paymentMethod === 'wallet') {
      const paidAmt = Number(inv.paidAmount || 0);
      posTransfers += paidAmt;
      walletTotal += paidAmt;
      walletBreakdownRows.push({ walletId: inv.walletId ?? null, amount: paidAmt });
    } else if (inv.paymentMethod === 'instapay') {
      posTransfers += Number(inv.paidAmount || 0);
      instapayTotal += Number(inv.paidAmount || 0);
    }
  }
  for (const st of daySettlements) {
    if (st.paymentMethod === 'wallet') {
      const stAmt = Number(st.amount || 0);
      walletTotal += stAmt;
      walletBreakdownRows.push({ walletId: null, amount: stAmt });
    }
    if (st.paymentMethod === 'instapay') instapayTotal += Number(st.amount || 0);
  }
  walletTotal = round2(walletTotal);
  const walletBreakdown = buildWalletBreakdown(walletBreakdownRows, params.shopWallets || []);
  instapayTotal = round2(instapayTotal);

  const directCashCollected = round2(posCashCollected + directOnlineCash);
  const transfersTotal = round2(posTransfers + shippingSettlementsTransfers);

  const dayExpenses = params.expenses.filter((e) => toShopDateKey(e.date, tz) === day);
  const expensesPaid = round2(dayExpenses.reduce((s, e) => s + Number(e.amount || 0), 0));
  // المصروفات غير النقدية (مثل قيد اعتماد المرتبات isCash = false أو paymentMethod = 'non_cash' أو salaryRunId) لا تُخصم أبداً من درج النقدية
  const expensesPaidCash = round2(
    dayExpenses
      .filter(
        (e) =>
          e.paymentMethod === 'cash' &&
          e.isCash !== false &&
          !e.salaryRunId
      )
      .reduce((s, e) => s + Number(e.amount || 0), 0)
  );

  const daySupplierPayments = params.supplierPayments.filter(
    (p) => toShopDateKey(p.paymentDate, tz) === day
  );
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
      toShopDateKey(t.date, tz) === day &&
      (t.type === 'advance' || t.type === 'expense' || t.type === 'salary_payment')
  );
  const employeeAdvances = round2(dayEmpCashOut.reduce((s, t) => s + Number(t.amount || 0), 0));

  const adjustmentsCashDelta = round2(
    params.closingAdjustments
      .filter((a) => toShopDateKey(a.adjustmentDate, tz) === day && a.affectsCash)
      .reduce((s, a) => s + Number(a.amountDelta || 0), 0)
  );

  const dayInvoicePayments = (params.invoicePayments || []).filter(
    (p) => p.businessDate === day
  );
  const pendingCollectionsCash = round2(
    dayInvoicePayments
      .filter((p) => p.method === 'cash')
      .reduce((s, p) => s + Number(p.amount || 0), 0)
  );
  const pendingWalletPayments = dayInvoicePayments.filter((p) => p.method === 'wallet');
  const pendingCollectionsWallet = round2(
    pendingWalletPayments.reduce((s, p) => s + Number(p.amount || 0), 0)
  );
  const pendingCollectionsWalletBreakdown = buildWalletBreakdown(
    pendingWalletPayments.map((p) => ({ walletId: p.walletId ?? null, amount: Number(p.amount || 0) })),
    params.shopWallets || []
  );
  const pendingCollectionsInstapay = round2(
    dayInvoicePayments
      .filter((p) => p.method === 'instapay')
      .reduce((s, p) => s + Number(p.amount || 0), 0)
  );
  const pendingCollectionsCard = round2(
    dayInvoicePayments
      .filter((p) => p.method === 'card')
      .reduce((s, p) => s + Number(p.amount || 0), 0)
  );

  const totalCashIn = round2(
    directCashCollected + cashDebtPayments + shippingSettlementsCash + pendingCollectionsCash
  );
  const totalCashOut = round2(
    cashReturns + expensesPaidCash + supplierPaymentsCash + employeeAdvances + cashWithdrawals
  );

  const expectedCash = round2(openingCash + totalCashIn - totalCashOut + adjustmentsCashDelta);

  return {
    closeDate: day,
    openingCash,
    cashDebtPayments,
    cashWithdrawals,
    walletTotal,
    walletBreakdown,
    instapayTotal,
    pendingCollectionsCash,
    pendingCollectionsWallet,
    pendingCollectionsWalletBreakdown,
    pendingCollectionsInstapay,
    pendingCollectionsCard,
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
    totalCashIn,
    totalCashOut,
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

  if (totalGrossSalary > 0) {
    expenseId = existingLinkedExpense?.id || params.newExpenseId || `exp-sal-${monthKey}`;
    const noteText = `اعتماد مسير مرتبات شهر ${monthKey} — إجمالي الرواتب ${totalGrossSalary} ج.م (${includedCount} موظف، سلف ${totalAdvances} ج.م، مدفوع مسبقاً ${totalAlreadyPaid} ج.م، متبقي ${totalNetPayable} ج.م)`;
    const updatedExpense = {
      ...(existingLinkedExpense || {}),
      id: expenseId,
      type: 'fixed' as const,
      category: 'مرتبات',
      amount: totalGrossSalary,
      paymentMethod: 'non_cash' as const,
      isCash: false,
      date: lastDay,
      notes: noteText,
      createdBy: actorName || 'الإدارة',
      salaryRunId: runId,
      salaryRunMonth: monthKey,
    } as unknown as TExp;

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
  reopenedDays: string[];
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

export interface PeriodPnLResult {
  grossSales: number;
  returnsAndDiscounts: number;
  netRevenue: number;
  cogs: number;
  unknownCostProductsCount: number;
  unknownCostProductNames: string[];
  unknownCostUnitsCount: number;
  grossProfit: number;
  variableCosts: number;
  damagesLossAtCost: number;
  damagesUnknownCostUnits: number;
  contributionMargin: number;
  fixedCosts: number;
  netProfit: number;
  netProfitMarginPct: number;
  variableBreakdown: Array<{ category: string; amount: number }>;
  fixedBreakdown: Array<{ category: string; amount: number }>;
  salaryRunStatus: 'pending' | 'approved';
  salaryRunApprovedTotal: number;
  salaryAlreadyPaidTotal: number;
  totalSalaryCostInPnL: number;
  hasRentEntry: boolean;
  hasSalaryEntry: boolean;
  uncategorizedExpenseLabels: string[];
  stockTotalUnits: number;
  stockKnownCostValue: number;
  stockUnknownCostProductsCount: number;
}

/**
 * مصدر الحقيقة الموحّد لقائمة الدخل والأرباح (يُستخدم في كل من /reports و /closing/monthly).
 * - يخصم المرتجعات والخصومات ويعكس تكلفة المرتجعات السليمة على COGS بمتوسط تكلفة الشراء المرجح.
 * - المرتبات تدخل التكاليف الثابتة فقط بعد اعتماد مسير المرتبات الشهري، وباستخدام إجمالي المرتبات
 *   المجمّد على المسير المعتمد (totalGrossSalary) وليس صافي المتبقي، لأن السلفة حركة نقدية فقط
 *   ولا تُسجَّل في جدول المصروفات ولكنها جزء أصيل من تكلفة راتب الموظف،
 *   بحيث لا يظهر أي راتب قبل الاعتماد ولا تضيع السلف ولا تتكرر أي دفعة تُسجَّل بعد الاعتماد.
 */
export function computePeriodPnL(params: {
  periodMode: 'day' | 'month' | 'year' | 'all';
  periodKey: string; // YYYY-MM-DD when day, YYYY-MM when month, YYYY when year, '' when all
  timeZone?: string;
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
  salaryRuns?: MonthlySalaryRun[];
}): PeriodPnLResult {
  const { periodMode, periodKey } = params;
  const tz = params.timeZone || DEFAULT_SHOP_TIMEZONE;
  const matchesPeriod = (dateOrIso: string): boolean => {
    if (periodMode === 'all') return true;
    if (!dateOrIso) return false;
    if (periodMode === 'day') return toShopDateKey(dateOrIso, tz) === periodKey;
    if (periodMode === 'month') return toShopMonthKey(dateOrIso, tz) === periodKey;
    return toShopMonthKey(dateOrIso, tz).startsWith(periodKey.slice(0, 4));
  };

  const productMap = new Map(params.products.map((p) => [p.id, p]));

  const periodPosSales = params.salesInvoices.filter(
    (inv) => matchesPeriod(inv.createdAt) && inv.status !== 'cancelled'
  );
  const periodReturns = params.salesReturns.filter((r) => matchesPeriod(r.createdAt));
  const periodOnlineDelivered = params.onlineOrders.filter(
    (o) => o.status === 'delivered' && matchesPeriod(o.deliveredAt || o.createdAt)
  );

  let grossSales = 0;
  let lineAndInvoiceDiscounts = 0;
  let cogs = 0;
  let unknownCostUnitsCount = 0;
  const unknownCostProductNameSet = new Set<string>();

  for (const inv of periodPosSales) {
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

  for (const ord of periodOnlineDelivered) {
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
  for (const ret of periodReturns) {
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

  // خسائر الهوالك بالتكلفة من دفتر حركات المخزون
  let damagesLossAtCost = 0;
  let damagesUnknownCostUnits = 0;
  const periodDamageMovements = params.stockMovements.filter(
    (m) => m.movementType === 'damage' && matchesPeriod(m.createdAt)
  );
  for (const mv of periodDamageMovements) {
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

  // مسيرات المرتبات المعتمدة في الفترة — التصفية دائماً بتاريخ المصروف المرتبط (بتوقيت المحل) أو بشهر المسير عند عدم وجود صف مصروف
  const linkedExpenseByRunId = new Map<string, { date: string; amount: number }>();
  for (const exp of params.expenses) {
    if (exp.salaryRunId) {
      linkedExpenseByRunId.set(exp.salaryRunId, { date: exp.date, amount: Number(exp.amount || 0) });
    }
  }
  const approvedRunsInPeriod = (params.salaryRuns || []).filter((r) => {
    if (r.status !== 'approved') return false;
    const linked = linkedExpenseByRunId.get(r.id);
    if (linked && linked.date) {
      return matchesPeriod(linked.date);
    }
    if (periodMode === 'day') {
      return matchesPeriod(getLastDayOfMonth(r.monthKey));
    }
    return matchesPeriod(r.monthKey);
  });
  const approvedRunIdSet = new Set(approvedRunsInPeriod.map((r) => r.id));
  const approvedRunMonthSet = new Set(approvedRunsInPeriod.map((r) => r.monthKey));

  // المصروفات المتغيرة والثابتة (مع استثناء مصروف مسير المرتبات المرتبط لأننا نقرأ الأرقام المجمّدة للمسير)
  const periodExpenses = params.expenses.filter((e) => matchesPeriod(e.date));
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
  let hasManualSalaryExpenseEntry = false;

  for (const exp of periodExpenses) {
    // مصروف مرتبط بمسير مرتبات يُحتسب حصراً عبر الأرقام المجمّدة للمسير المعتمد (لا قبل الاعتماد ولا بشكل مزدوج)
    if (exp.salaryRunId) {
      if (approvedRunIdSet.has(exp.salaryRunId)) {
        continue;
      }
      // إن كان مرتبطاً بمسير غير معتمد لا يدخل في التكاليف الثابتة قبل الاعتماد
      continue;
    }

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
      hasManualSalaryExpenseEntry = true;
    }

    if (effectiveType === 'fixed') {
      fixedCosts += Number(exp.amount || 0);
      fixMap.set(label, round2((fixMap.get(label) || 0) + Number(exp.amount || 0)));
    } else {
      variableCosts += Number(exp.amount || 0);
      varMap.set(label, round2((varMap.get(label) || 0) + Number(exp.amount || 0)));
    }
  }

  // إضافة إجمالي المرتبات المجمّد لمسيرات المرتبات المعتمدة فقط (totalGrossSalary).
  // السلفة حركة نقدية فقط (تُخصم من صافي ما يُصرف للموظف ولا تُكتب في expenses) لكنها تظل جزءاً من
  // تكلفة الراتب الكاملة في قائمة الدخل، وأي دفعة راتب تُسجَّل بعد الاعتماد لا تغيّر هذا الرقم المجمّد.
  let salaryAlreadyPaidTotal = 0;
  let salaryRunApprovedTotal = 0;
  for (const run of approvedRunsInPeriod) {
    const frozenAlreadyPaid = round2(Number(run.totalAlreadyPaid || 0));
    const frozenNetPayable = round2(Number(run.totalNetPayable || 0));
    const frozenGrossSalary = resolveApprovedRunGrossSalary(run);
    salaryAlreadyPaidTotal = round2(salaryAlreadyPaidTotal + frozenAlreadyPaid);
    salaryRunApprovedTotal = round2(salaryRunApprovedTotal + frozenNetPayable);
    if (frozenGrossSalary > 0) {
      fixedCosts += frozenGrossSalary;
      fixMap.set('مرتبات', round2((fixMap.get('مرتبات') || 0) + frozenGrossSalary));
    }
  }

  const salaryRunStatus: 'pending' | 'approved' =
    periodMode === 'month'
      ? approvedRunMonthSet.has(periodKey)
        ? 'approved'
        : 'pending'
      : approvedRunsInPeriod.length > 0
      ? 'approved'
      : 'pending';

  const totalSalaryCostInPnL = round2(fixMap.get('مرتبات') || 0);
  const hasSalaryEntry = hasManualSalaryExpenseEntry || approvedRunsInPeriod.length > 0;

  variableCosts = round2(variableCosts);
  fixedCosts = round2(fixedCosts);

  const contributionMargin = round2(grossProfit - variableCosts - damagesLossAtCost);
  const netProfit = round2(contributionMargin - fixedCosts);
  const netProfitMarginPct = netRevenue > 0 ? round2((netProfit / netRevenue) * 100) : 0;
  const unknownCostProductNames = Array.from(unknownCostProductNameSet);

  return {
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
    salaryAlreadyPaidTotal,
    totalSalaryCostInPnL,
    hasRentEntry,
    hasSalaryEntry,
    uncategorizedExpenseLabels,
    stockTotalUnits: round2(stockTotalUnits),
    stockKnownCostValue: round2(stockKnownCostValue),
    stockUnknownCostProductsCount,
  };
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
  timeZone?: string;
}): MonthlyClosePreview {
  const tz = params.timeZone || DEFAULT_SHOP_TIMEZONE;
  const monthKey = params.monthKey;
  const todayKey = params.todayKey || getTodayDateKey(tz);

  // 1. الأيام المفتوحة أو المُعاد فتحها في الشهر
  const trackedDays = getDaysInMonthUpToCutoff(monthKey, todayKey);
  const closedDaySet = new Set(
    params.dailyCloses
      .filter((d) => d.closeDate.startsWith(monthKey) && d.status === 'closed')
      .map((d) => d.closeDate)
  );
  const reopenedDays = Array.from(
    new Set(
      params.dailyCloses
        .filter((d) => d.closeDate.startsWith(monthKey) && d.status === 'reopened')
        .map((d) => d.closeDate)
    )
  ).sort();
  const openDays = Array.from(
    new Set([
      ...trackedDays.filter((d) => !closedDaySet.has(d)),
      ...reopenedDays,
    ])
  ).sort();

  // 2. حساب قائمة الدخل من الدالة الموحدة (نفس الأرقام تماماً في /reports و /closing/monthly)
  const pnl = computePeriodPnL({
    periodMode: 'month',
    periodKey: monthKey,
    timeZone: tz,
    products: params.products,
    salesInvoices: params.salesInvoices,
    salesReturns: params.salesReturns,
    onlineOrders: params.onlineOrders,
    purchaseInvoices: params.purchaseInvoices,
    stockMovements: params.stockMovements,
    expenses: params.expenses,
    expenseCategories: params.expenseCategories,
    salaryRuns: params.salaryRuns,
  });

  // 3. بناء تحذيرات ما قبل الإقفال الشهري
  const warnings: MonthlyCloseWarning[] = [];

  if (openDays.length > 0) {
    const reopenedNote =
      reopenedDays.length > 0
        ? ` (منها ${reopenedDays.length} يوم مُعاد فتحه لم يُعد إقفاله بعد: ${reopenedDays.join('، ')})`
        : '';
    warnings.push({
      code: 'open_days',
      severity: 'blocking',
      title:
        reopenedDays.length > 0
          ? `يوجد ${openDays.length} يوم مفتوح أو مُعاد فتحه لم يُقفل بعد في هذا الشهر`
          : `يوجد ${openDays.length} يوم مفتوح لم يُقفل بعد في هذا الشهر`,
      detail: `يجب إقفال جميع الأيام المفتوحة وإعادة إقفال أي يوم أُعيد فتحه في الإقفال اليومي قبل اعتماد الإقفال الشهري.${reopenedNote}`,
      items: openDays,
    });
  }

  if (!pnl.hasRentEntry) {
    warnings.push({
      code: 'no_rent',
      severity: 'warning',
      title: 'لا يوجد قيد إيجار مسجل لهذا الشهر',
      detail: 'تحقق من تسجيل أو ترحيل مصروف الإيجار الشهري الثابت قبل الإقفال.',
    });
  }

  if (!pnl.hasSalaryEntry) {
    warnings.push({
      code: 'no_salary',
      severity: 'warning',
      title: 'لم يتم اعتماد مرتبات هذا الشهر بعد',
      detail: 'مسير المرتبات قيد الانتظار ولا تدخل المرتبات في التكاليف الثابتة قبل اعتماد المسير أعلاه.',
    });
  }

  if (pnl.unknownCostProductNames.length > 0) {
    warnings.push({
      code: 'unknown_cost_products',
      severity: 'warning',
      title: `يوجد ${pnl.unknownCostProductNames.length} صنف بدون تكلفة معروفة (لم تُخمَّن)`,
      detail: 'الأصناف بلا تكلفة شراء لم تُحتسب ضمن تكلفة البضاعة المبيعة، ويُنصح بمراجعة تكلفتها.',
      items: pnl.unknownCostProductNames,
    });
  }

  if (pnl.uncategorizedExpenseLabels.length > 0) {
    warnings.push({
      code: 'uncategorized_expenses',
      severity: 'warning',
      title: `يوجد ${pnl.uncategorizedExpenseLabels.length} مصروف بدون تصنيف معتمد`,
      detail: 'يفضّل ربط كل مصروف بتصنيف ثابت أو متغير لضمان دقة هامش المساهمة.',
      items: pnl.uncategorizedExpenseLabels,
    });
  }

  // 4. الأرصدة المرحلة تلقائياً للشهر الجديد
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
    reopenedDays,
    closedDaysCount: closedDaySet.size,
    totalTrackedDays: trackedDays.length,
    canClose: openDays.length === 0,
    warnings,
    grossSales: pnl.grossSales,
    returnsAndDiscounts: pnl.returnsAndDiscounts,
    netRevenue: pnl.netRevenue,
    cogs: pnl.cogs,
    unknownCostProductsCount: pnl.unknownCostProductsCount,
    unknownCostProductNames: pnl.unknownCostProductNames,
    unknownCostUnitsCount: pnl.unknownCostUnitsCount,
    grossProfit: pnl.grossProfit,
    variableCosts: pnl.variableCosts,
    damagesLossAtCost: pnl.damagesLossAtCost,
    damagesUnknownCostUnits: pnl.damagesUnknownCostUnits,
    contributionMargin: pnl.contributionMargin,
    fixedCosts: pnl.fixedCosts,
    netProfit: pnl.netProfit,
    netProfitMarginPct: pnl.netProfitMarginPct,
    variableBreakdown: pnl.variableBreakdown,
    fixedBreakdown: pnl.fixedBreakdown,
    salaryRunStatus: pnl.salaryRunStatus,
    salaryRunApprovedTotal: pnl.salaryRunApprovedTotal,
    salaryAlreadyPaidTotal: pnl.salaryAlreadyPaidTotal,
    totalSalaryCostInPnL: pnl.totalSalaryCostInPnL,
    carryForward: {
      stockTotalUnits: pnl.stockTotalUnits,
      stockKnownCostValue: pnl.stockKnownCostValue,
      stockUnknownCostProductsCount: pnl.stockUnknownCostProductsCount,
      suppliersOwedTotal,
      employeeAdvancesBalance,
    },
  };
}

export interface DailyDrawerRolloverPlan {
  todayKey: string;
  hasTodaySession: boolean;
  todayOpenSessionId: string | null;
  staleOpenSessions: Array<{ id: string; openedDay: string }>;
  suggestedOpeningCash: number;
  openingCashSource: 'previous_daily_close_counted' | 'previous_drawer_actual' | 'previous_drawer_expected' | 'zero';
}

/**
 * سياسة وردية واحدة لكل يوم ميلادي (بتوقيت المحل):
 * - تكتشف أي وردية مفتوحة عابرة لمنتصف الليل من يوم سابق حتى تُغلق على يومها.
 * - تحسب رصيد الافتتاح التلقائي لليوم الجديد من النقدية المعدودة في إقفال اليوم السابق (أو الدرج المغلق السابق).
 */
export function resolveDailyDrawerRollover(params: {
  todayKey?: string;
  timeZone?: string;
  drawerSessions: Array<{
    id: string;
    openedAt: string;
    status: 'open' | 'closed';
    openingCash: number;
    expectedCash: number;
    actualCash?: number | null;
  }>;
  dailyCloses: Array<{
    closeDate: string;
    status: 'closed' | 'reopened';
    countedCash: number;
  }>;
}): DailyDrawerRolloverPlan {
  const tz = params.timeZone || DEFAULT_SHOP_TIMEZONE;
  const todayKey = params.todayKey || getTodayDateKey(tz);

  const todaySessions = params.drawerSessions.filter(
    (s) => toShopDateKey(s.openedAt, tz) === todayKey
  );
  const todayOpen = todaySessions.find((s) => s.status === 'open') || null;
  const staleOpenSessions = params.drawerSessions
    .filter((s) => s.status === 'open' && toShopDateKey(s.openedAt, tz) < todayKey)
    .map((s) => ({ id: s.id, openedDay: toShopDateKey(s.openedAt, tz) }));

  // أولوية رصيد الافتتاح: النقدية المعدودة من أحدث إقفال يومي سابق
  const prevClosedDay = params.dailyCloses
    .filter((d) => d.status === 'closed' && d.closeDate < todayKey)
    .sort((a, b) => b.closeDate.localeCompare(a.closeDate))[0];

  if (prevClosedDay && Number.isFinite(Number(prevClosedDay.countedCash))) {
    return {
      todayKey,
      hasTodaySession: todaySessions.length > 0,
      todayOpenSessionId: todayOpen?.id || null,
      staleOpenSessions,
      suggestedOpeningCash: round2(Number(prevClosedDay.countedCash)),
      openingCashSource: 'previous_daily_close_counted',
    };
  }

  // بديل ثانٍ: أحدث جلسة درج سابقة مغلقة لها عد فعلي
  const prevSessions = params.drawerSessions
    .filter((s) => toShopDateKey(s.openedAt, tz) < todayKey)
    .sort((a, b) => new Date(b.openedAt).getTime() - new Date(a.openedAt).getTime());

  const prevWithActual = prevSessions.find(
    (s) => s.status === 'closed' && s.actualCash !== null && s.actualCash !== undefined
  );
  if (prevWithActual) {
    return {
      todayKey,
      hasTodaySession: todaySessions.length > 0,
      todayOpenSessionId: todayOpen?.id || null,
      staleOpenSessions,
      suggestedOpeningCash: round2(Number(prevWithActual.actualCash)),
      openingCashSource: 'previous_drawer_actual',
    };
  }

  if (prevSessions.length > 0) {
    return {
      todayKey,
      hasTodaySession: todaySessions.length > 0,
      todayOpenSessionId: todayOpen?.id || null,
      staleOpenSessions,
      suggestedOpeningCash: round2(Number(prevSessions[0].expectedCash || 0)),
      openingCashSource: 'previous_drawer_expected',
    };
  }

  return {
    todayKey,
    hasTodaySession: todaySessions.length > 0,
    todayOpenSessionId: todayOpen?.id || null,
    staleOpenSessions,
    suggestedOpeningCash: 0,
    openingCashSource: 'zero',
  };
}

/**
 * المحرك الحسابي والمالي لمحل شفرة
 * المالك: كريم
 * القواعد الصارمة:
 * 1. النقود أرقام عشرية بدقة خانتين (numeric 12,2)
 * 2. الكاش ليس ربحاً: تكلفة وسعر بيع كل بند مخزنة بشكل دائم في بنود الفاتورة
 * 3. المصروفات الثابتة تخصم مرة واحدة فقط عند حساب صافي أرباح الفترة
 * 4. مسحوبات المالك ليست مصروفاً نهائياً
 * 5. صيغة المخزون = رصيد أول + مشتريات - مبيعات + مرتجع سليم - توالف + تسويات معتمدة
 */

import { DEFAULT_SHOP_TIMEZONE, toShopDateKey } from '@/lib/timezone';
import {
  buildWalletBreakdown,
  type ShopWallet,
  type WalletBreakdownRow,
} from '@/lib/wallets';

export interface ProductItem {
  id: string;
  name: string;
  barcode?: string;
  costPrice: number;
  extraCost: number;
  salePrice: number;
  openingStock: number;
  currentStock: number;
  minStockAlert: number;
  category?: string;
}

export interface SaleInvoiceItem {
  id: string;
  productId: string;
  productName: string;
  quantity: number;
  unitCost: number;
  unitPrice: number;
  discount: number;
  lineTotal: number;
  lineCost: number;
  lineProfit: number;
}

export interface ExpenseItem {
  id: string;
  type: 'fixed' | 'variable';
  category: string;
  amount: number;
  paymentMethod: 'cash' | 'wallet' | 'instapay' | 'bank';
  date: string;
  notes?: string;
}

/**
 * 1. حساب هامش الربح كنسبة مئوية من سعر البيع
 * الهامش = ((سعر البيع - (التكلفة + المصاريف الإضافية)) / سعر البيع) * 100
 */
export function calculateProfitMargin(costPrice: number, extraCost: number, salePrice: number): number {
  if (salePrice <= 0) return 0;
  const totalCost = Number((costPrice + extraCost).toFixed(2));
  const profit = Number((salePrice - totalCost).toFixed(2));
  return Number(((profit / salePrice) * 100).toFixed(2));
}

/**
 * 2. حساب إجمالي وتكلفة وربح بند الفاتورة
 */
export function calculateInvoiceLine(
  quantity: number,
  unitCost: number,
  unitPrice: number,
  discount: number = 0
): { lineTotal: number; lineCost: number; lineProfit: number } {
  const lineTotal = Number(Math.max(0, quantity * unitPrice - discount).toFixed(2));
  const lineCost = Number((quantity * unitCost).toFixed(2));
  const lineProfit = Number((lineTotal - lineCost).toFixed(2));
  return { lineTotal, lineCost, lineProfit };
}

/**
 * 3. حساب إجماليات الفاتورة بالكامل
 */
export function calculateInvoiceTotals(
  items: Array<{ quantity: number; unitCost: number; unitPrice: number; discount?: number }>,
  overallDiscount: number = 0,
  paidAmount: number = 0
) {
  let subtotal = 0;
  let totalCost = 0;

  for (const item of items) {
    const line = calculateInvoiceLine(item.quantity, item.unitCost, item.unitPrice, item.discount || 0);
    subtotal += line.lineTotal;
    totalCost += line.lineCost;
  }

  subtotal = Number(subtotal.toFixed(2));
  totalCost = Number(totalCost.toFixed(2));
  const discount = Number(overallDiscount.toFixed(2));
  const totalAmount = Number(Math.max(0, subtotal - discount).toFixed(2));
  const grossProfit = Number((totalAmount - totalCost).toFixed(2));
  const paid = Number(paidAmount.toFixed(2));
  const remainingDebt = Number(Math.max(0, totalAmount - paid).toFixed(2));

  return {
    subtotal,
    discount,
    totalAmount,
    totalCost,
    grossProfit,
    paidAmount: paid,
    remainingDebt,
  };
}

/**
 * 4. معادلة المخزون الصارمة:
 * المخزون = رصيد أول + مشتريات - مبيعات + مرتجع سليم - توالف + تسويات معتمدة
 */
export function calculateStockLevel(params: {
  openingStock: number;
  purchases: number;
  sales: number;
  sellableReturns: number;
  damaged: number;
  approvedAdjustments: number;
}): number {
  const stock =
    params.openingStock +
    params.purchases -
    params.sales +
    params.sellableReturns -
    params.damaged +
    params.approvedAdjustments;
  return Number(stock.toFixed(2));
}

/**
 * 5. حساب فارغ وتكلفة عجز/زيادة الجرد الفعلي
 * الفارق = الجرد الفعلي - رصيد النظام
 */
export function calculateInventoryVariance(countedStock: number, systemStock: number, unitCost: number) {
  const variance = Number((countedStock - systemStock).toFixed(2));
  const varianceCost = Number((variance * unitCost).toFixed(2));
  return {
    variance,
    varianceCost,
    isShortage: variance < 0,
    isSurplus: variance > 0,
    isExact: variance === 0,
  };
}

/**
 * 6. حساب صافي أرباح الفترة:
 * مجمل الربح - المصروفات المتغيرة - المصروفات الثابتة (تخصم مرة واحدة فقط في الفترة) - خسائر الهالك والتوالف
 * تنبيه حاسم: مسحوبات المالك ليست مصروفاً ولا تخصم من صافي الربح!
 */
export function calculatePeriodNetProfit(params: {
  totalGrossProfit: number;
  variableExpenses: number;
  fixedExpenses: number;
  damagedLoss?: number;
}): {
  grossProfit: number;
  totalExpenses: number;
  variableExpenses: number;
  fixedExpenses: number;
  damagedLoss: number;
  netProfit: number;
} {
  const grossProfit = Number(params.totalGrossProfit.toFixed(2));
  const variableExpenses = Number(params.variableExpenses.toFixed(2));
  const fixedExpenses = Number(params.fixedExpenses.toFixed(2));
  const damagedLoss = Number((params.damagedLoss || 0).toFixed(2));

  const totalExpenses = Number((variableExpenses + fixedExpenses).toFixed(2));
  const netProfit = Number((grossProfit - totalExpenses - damagedLoss).toFixed(2));

  return {
    grossProfit,
    totalExpenses,
    variableExpenses,
    fixedExpenses,
    damagedLoss,
    netProfit,
  };
}

/**
 * 7. معادلة تقفيل الدرج اليومي (اليومية):
 * الرصيد المتوقع بالدرج = رصيد أول + الوارد النقدي - المنصرف النقدي
 * الوارد النقدي = مبيعات كاش + سداد ديون عملاء كاش
 * المنصرف النقدي = مصروفات كاش + سداد موردين كاش + مرتجعات كاش + مسحوبات شخصية للمالك كاش
 * الفارق = الفعلي - المتوقع
 * تنبيه: المحافظ الإلكترونية وإنستاباي تتبع بشكل منفصل تماماً عن نقدية الدرج
 */
export function calculateDrawerExpectedCash(params: {
  openingCash: number;
  cashSales: number;
  cashDebtPayments: number;
  cashExpenses: number;
  cashSupplierPayments: number;
  cashReturns: number;
  cashWithdrawals: number;
  cashEmployeePayments?: number;
  cashShippingSettlements?: number;
  adjustmentsCashDelta?: number;
  actualCash?: number;
}): {
  openingCash: number;
  totalCashIn: number;
  totalCashOut: number;
  expectedCash: number;
  actualCash: number | null;
  difference: number | null;
  status: 'balanced' | 'surplus' | 'shortage' | 'open';
} {
  const openingCash = Number(params.openingCash.toFixed(2));
  const cashShippingSettlements = Number((params.cashShippingSettlements || 0).toFixed(2));
  const cashEmployeePayments = Number((params.cashEmployeePayments || 0).toFixed(2));
  const adjustmentsCashDelta = Number((params.adjustmentsCashDelta || 0).toFixed(2));
  const totalCashIn = Number(
    (params.cashSales + params.cashDebtPayments + cashShippingSettlements).toFixed(2)
  );
  const totalCashOut = Number(
    (
      params.cashExpenses +
      params.cashSupplierPayments +
      params.cashReturns +
      params.cashWithdrawals +
      cashEmployeePayments
    ).toFixed(2)
  );

  const expectedCash = Number(
    (openingCash + totalCashIn - totalCashOut + adjustmentsCashDelta).toFixed(2)
  );

  if (params.actualCash === undefined || params.actualCash === null) {
    return {
      openingCash,
      totalCashIn,
      totalCashOut,
      expectedCash,
      actualCash: null,
      difference: null,
      status: 'open',
    };
  }

  const actualCash = Number(params.actualCash.toFixed(2));
  const difference = Number((actualCash - expectedCash).toFixed(2));

  let status: 'balanced' | 'surplus' | 'shortage' = 'balanced';
  if (difference > 0) status = 'surplus';
  else if (difference < 0) status = 'shortage';

  return {
    openingCash,
    totalCashIn,
    totalCashOut,
    expectedCash,
    actualCash,
    difference,
    status,
  };
}

/**
 * 7ب. حساب تسوية فاتورة المشتريات ومديونية المورد وحركة الدرج النقدية:
 * - عند اختيار «آجل بالكامل» (credit): المدفوع = 0 دائماً، المتبقي = كامل الفاتورة دين على حساب المورد، ولا تتحرك أي نقدية.
 * - عند الدفع الجزئي أو الكلي: يُسجَّل المتبقي ديناً على حساب المورد، ولا يُخصم من الدرج إلا المبلغ المدفوع فعلياً إذا كانت الطريقة «نقداً (cash)».
 */
export function computePurchaseInvoiceSettlement(params: {
  totalAmount: number;
  paymentMethod: 'cash' | 'wallet' | 'instapay' | 'credit' | 'bank';
  paidAmount: number;
  currentSupplierOwed: number;
  drawer?: {
    openingCash: number;
    cashSales: number;
    cashDebtPayments: number;
    cashExpenses: number;
    cashSupplierPayments: number;
    cashReturns: number;
    cashWithdrawals: number;
    cashEmployeePayments?: number;
    cashShippingSettlements?: number;
  } | null;
}): {
  totalAmount: number;
  paidAmount: number;
  remainingAmount: number;
  nextSupplierOwed: number;
  shouldCreateSupplierPayment: boolean;
  supplierPaymentMethod: 'cash' | 'wallet' | 'instapay' | 'bank' | null;
  drawerCashDeduction: number;
  nextDrawerCashSupplierPayments: number | null;
  nextDrawerExpectedCash: number | null;
} {
  const total = Number(Math.max(0, Number(params.totalAmount || 0)).toFixed(2));
  const rawPaid = Number.isFinite(params.paidAmount) ? Number(params.paidAmount) : 0;

  // في حالة الآجل بالكامل يكون المدفوع صفراً دائماً بغض النظر عن أي قيمة متبقية في النموذج
  const paid =
    params.paymentMethod === 'credit'
      ? 0
      : Number(Math.min(total, Math.max(0, rawPaid)).toFixed(2));

  const remaining = Number(Math.max(0, total - paid).toFixed(2));
  const nextSupplierOwed = Number((Number(params.currentSupplierOwed || 0) + remaining).toFixed(2));

  const shouldCreateSupplierPayment = paid > 0 && params.paymentMethod !== 'credit';
  const supplierPaymentMethod = shouldCreateSupplierPayment
    ? (params.paymentMethod as 'cash' | 'wallet' | 'instapay' | 'bank')
    : null;

  const drawerCashDeduction = params.paymentMethod === 'cash' && paid > 0 ? paid : 0;

  let nextDrawerCashSupplierPayments: number | null = null;
  let nextDrawerExpectedCash: number | null = null;

  if (params.drawer && drawerCashDeduction > 0) {
    nextDrawerCashSupplierPayments = Number(
      (params.drawer.cashSupplierPayments + drawerCashDeduction).toFixed(2)
    );
    nextDrawerExpectedCash = calculateDrawerExpectedCash({
      openingCash: params.drawer.openingCash,
      cashSales: params.drawer.cashSales,
      cashDebtPayments: params.drawer.cashDebtPayments,
      cashExpenses: params.drawer.cashExpenses,
      cashSupplierPayments: nextDrawerCashSupplierPayments,
      cashReturns: params.drawer.cashReturns,
      cashWithdrawals: params.drawer.cashWithdrawals,
      cashEmployeePayments: params.drawer.cashEmployeePayments || 0,
      cashShippingSettlements: params.drawer.cashShippingSettlements || 0,
    }).expectedCash;
  }

  return {
    totalAmount: total,
    paidAmount: paid,
    remainingAmount: remaining,
    nextSupplierOwed,
    shouldCreateSupplierPayment,
    supplierPaymentMethod,
    drawerCashDeduction,
    nextDrawerCashSupplierPayments,
    nextDrawerExpectedCash,
  };
}

/**
 * 8. فحص حد الائتمان للعميل عند البيع الآجل
 */
export function checkCustomerCreditLimit(
  currentBalance: number,
  newDebtAmount: number,
  creditLimit: number
): {
  isExceeded: boolean;
  totalAfterSale: number;
  excessAmount: number;
} {
  const totalAfterSale = Number((currentBalance + newDebtAmount).toFixed(2));
  const isExceeded = creditLimit > 0 && totalAfterSale > creditLimit;
  const excessAmount = isExceeded ? Number((totalAfterSale - creditLimit).toFixed(2)) : 0;

  return {
    isExceeded,
    totalAfterSale,
    excessAmount,
  };
}

/**
 * 9. قواعد المرتجع الصارمة على بنود الفاتورة:
 * - حساب المتبقي القابل للإرجاع
 * - منع إرجاع كمية أكبر من المتبقي
 * - تحديد حالة الفاتورة (مكتملة / مرتجع جزئي / مرتجع بالكامل)
 * - حساب تعديل دين العميل والرد النقدي
 */
export function calculateReturnableLineState(soldQuantity: number, returnedQuantity: number = 0) {
  const sold = Number(Math.max(0, soldQuantity).toFixed(2));
  const returned = Number(Math.max(0, returnedQuantity).toFixed(2));
  const remainingReturnableQuantity = Number(Math.max(0, sold - returned).toFixed(2));
  return {
    soldQuantity: sold,
    returnedQuantity: returned,
    remainingReturnableQuantity,
    isFullyReturned: remainingReturnableQuantity <= 0,
  };
}

export function validateSaleReturnRequest(params: {
  soldQuantity: number;
  alreadyReturnedQuantity: number;
  requestedQuantity: number;
}): { valid: boolean; error?: string; remainingBeforeReturn: number; remainingAfterReturn: number } {
  const state = calculateReturnableLineState(params.soldQuantity, params.alreadyReturnedQuantity);
  const requested = Number((params.requestedQuantity || 0).toFixed(2));

  if (requested <= 0) {
    return {
      valid: false,
      error: 'يجب أن تكون الكمية المرتجعة أكبر من صفر.',
      remainingBeforeReturn: state.remainingReturnableQuantity,
      remainingAfterReturn: state.remainingReturnableQuantity,
    };
  }

  if (state.remainingReturnableQuantity <= 0) {
    return {
      valid: false,
      error: 'تم إرجاع كامل كمية هذا الصنف مسبقاً ولا توجد كمية متبقية للإرجاع.',
      remainingBeforeReturn: 0,
      remainingAfterReturn: 0,
    };
  }

  if (requested > state.remainingReturnableQuantity) {
    return {
      valid: false,
      error: `الكمية المطلوب إرجاعها (${requested}) أكبر من الكمية المتبقية القابلة للإرجاع (${state.remainingReturnableQuantity}).`,
      remainingBeforeReturn: state.remainingReturnableQuantity,
      remainingAfterReturn: state.remainingReturnableQuantity,
    };
  }

  return {
    valid: true,
    remainingBeforeReturn: state.remainingReturnableQuantity,
    remainingAfterReturn: Number((state.remainingReturnableQuantity - requested).toFixed(2)),
  };
}

export function determineInvoiceReturnStatus(
  items: Array<{ quantity: number; returnedQuantity?: number }>
): 'completed' | 'returned_partial' | 'returned_full' {
  const totalSold = items.reduce((sum, it) => sum + Number(it.quantity || 0), 0);
  const totalReturned = items.reduce((sum, it) => sum + Number(it.returnedQuantity || 0), 0);

  if (totalSold > 0 && totalReturned >= totalSold) {
    return 'returned_full';
  }
  if (totalReturned > 0) {
    return 'returned_partial';
  }
  return 'completed';
}

export function calculateReturnFinancialAdjustments(params: {
  refundAmount: number;
  refundMethod: 'cash' | 'wallet' | 'instapay' | 'credit';
  customerCurrentBalance: number;
  invoiceRemainingAmount: number;
}): {
  cashDrawerDeduction: number;
  customerBalanceReduction: number;
  newCustomerBalance: number;
  invoiceRemainingReduction: number;
  newInvoiceRemaining: number;
} {
  const refund = Number(Math.max(0, params.refundAmount).toFixed(2));
  if (params.refundMethod === 'credit') {
    const customerBalanceReduction = Number(Math.min(Math.max(0, params.customerCurrentBalance), refund).toFixed(2));
    const invoiceRemainingReduction = Number(Math.min(Math.max(0, params.invoiceRemainingAmount), refund).toFixed(2));
    return {
      cashDrawerDeduction: 0,
      customerBalanceReduction,
      newCustomerBalance: Number((Math.max(0, params.customerCurrentBalance - customerBalanceReduction)).toFixed(2)),
      invoiceRemainingReduction,
      newInvoiceRemaining: Number((Math.max(0, params.invoiceRemainingAmount - invoiceRemainingReduction)).toFixed(2)),
    };
  }

  return {
    cashDrawerDeduction: params.refundMethod === 'cash' ? refund : 0,
    customerBalanceReduction: 0,
    newCustomerBalance: Number(Math.max(0, params.customerCurrentBalance).toFixed(2)),
    invoiceRemainingReduction: 0,
    newInvoiceRemaining: Number(Math.max(0, params.invoiceRemainingAmount).toFixed(2)),
  };
}

export interface SupplierStatementEntry {
  id: string;
  date: string;
  dayKey: string;
  type: 'OPENING' | 'INVOICE' | 'PAYMENT';
  title: string;
  reference: string;
  method?: string;
  walletId?: string | null;
  debitOwed: number;
  creditPaid: number;
  runningBalance: number;
  notes?: string;
}

/**
 * كشف حساب المورد بترتيب زمني صحيح (رصيد أول المدة ← فواتير التوريد ← الدفعات في نفس اليوم)
 * مع إعادة احتساب الرصيد التراكمي بدقة بحيث يطابق آخر صف الرصيد المستحق الفعلي للمورد.
 */
export function buildSupplierStatement(params: {
  supplierId: string;
  currentOwedBalance: number;
  purchaseInvoices: Array<{
    id: string;
    supplierId?: string | null;
    invoiceNumber: string;
    totalAmount: number;
    paymentMethod: string;
    notes?: string;
    createdAt: string;
  }>;
  supplierPayments: Array<{
    id: string;
    supplierId: string;
    amount: number;
    paymentMethod: string;
    walletId?: string | null;
    paymentDate?: string;
    notes?: string;
    createdAt: string;
  }>;
  toDateKey?: (raw: string) => string;
}): {
  openingBalance: number;
  closingBalance: number;
  entries: SupplierStatementEntry[];
} {
  const toDay =
    params.toDateKey ||
    ((raw: string) => {
      if (!raw) return '1970-01-01';
      if (/^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) return raw.trim();
      const d = new Date(raw);
      if (isNaN(d.getTime())) return raw.slice(0, 10);
      return d.toISOString().slice(0, 10);
    });

  const supInvoices = params.purchaseInvoices.filter((inv) => inv.supplierId === params.supplierId);
  const supPayments = params.supplierPayments.filter((pay) => pay.supplierId === params.supplierId);

  const sumInvoices = supInvoices.reduce((s, i) => s + Number(i.totalAmount || 0), 0);
  const sumPayments = supPayments.reduce((s, p) => s + Number(p.amount || 0), 0);
  const rawOpening = Number(
    (Number(params.currentOwedBalance || 0) - (sumInvoices - sumPayments)).toFixed(2)
  );
  const openingBalance = Math.abs(rawOpening) < 0.01 ? 0 : rawOpening;

  type RawEntry = Omit<SupplierStatementEntry, 'runningBalance'> & {
    sortTypeRank: number;
    sortTs: number;
  };
  const rawEntries: RawEntry[] = [];

  for (const inv of supInvoices) {
    const dayKey = toDay(inv.createdAt);
    const ts = new Date(inv.createdAt).getTime();
    rawEntries.push({
      id: inv.id,
      date: inv.createdAt,
      dayKey,
      type: 'INVOICE',
      title: `فاتورة توريد بضاعة #${inv.invoiceNumber}`,
      reference: inv.invoiceNumber,
      method: inv.paymentMethod,
      debitOwed: Number(Number(inv.totalAmount || 0).toFixed(2)),
      creditPaid: 0,
      notes: inv.notes,
      sortTypeRank: 1,
      sortTs: Number.isFinite(ts) ? ts : 0,
    });
  }

  for (const pay of supPayments) {
    const dayKey = toDay(pay.paymentDate || pay.createdAt);
    const ts = new Date(pay.createdAt || `${dayKey}T23:59:59Z`).getTime();
    rawEntries.push({
      id: pay.id,
      date: pay.createdAt || pay.paymentDate || dayKey,
      dayKey,
      type: 'PAYMENT',
      title: 'سداد دفعة للمورد',
      reference: pay.notes || 'سداد نقدي/إلكتروني',
      method: pay.paymentMethod,
      walletId: pay.walletId || null,
      debitOwed: 0,
      creditPaid: Number(Number(pay.amount || 0).toFixed(2)),
      notes: pay.notes,
      sortTypeRank: 2,
      sortTs: Number.isFinite(ts) ? ts : 0,
    });
  }

  // الترتيب الزمني الصارم: حسب اليوم تصاعدياً، وفي نفس اليوم الفاتورة قبل الدفعة التي سددتها ثم وقت الإنشاء
  rawEntries.sort((a, b) => {
    const dayCmp = a.dayKey.localeCompare(b.dayKey);
    if (dayCmp !== 0) return dayCmp;
    if (a.sortTypeRank !== b.sortTypeRank) return a.sortTypeRank - b.sortTypeRank;
    return a.sortTs - b.sortTs;
  });

  const entries: SupplierStatementEntry[] = [];
  let running = openingBalance;

  if (openingBalance !== 0) {
    entries.push({
      id: `opening-${params.supplierId}`,
      date: rawEntries[0]?.dayKey || '',
      dayKey: rawEntries[0]?.dayKey || '',
      type: 'OPENING',
      title: 'رصيد أول المدة للمورد',
      reference: 'رصيد افتتاحي',
      debitOwed: openingBalance > 0 ? openingBalance : 0,
      creditPaid: openingBalance < 0 ? Math.abs(openingBalance) : 0,
      runningBalance: openingBalance,
    });
  }

  for (const row of rawEntries) {
    running = Number((running + row.debitOwed - row.creditPaid).toFixed(2));
    entries.push({
      id: row.id,
      date: row.date,
      dayKey: row.dayKey,
      type: row.type,
      title: row.title,
      reference: row.reference,
      method: row.method,
      walletId: row.walletId ?? null,
      debitOwed: row.debitOwed,
      creditPaid: row.creditPaid,
      runningBalance: running,
      notes: row.notes,
    });
  }

  return {
    openingBalance,
    closingBalance: running,
    entries,
  };
}

const roundMoney2 = (n: number): number =>
  Number((Number.isFinite(n) ? n : 0).toFixed(2));

export function formatSalesInvoiceNumber(year: number, seq: number): string {
  const safeYear = Math.trunc(year);
  const safeSeq = Math.max(1, Math.trunc(seq));
  return `INV-${safeYear}-${String(safeSeq).padStart(5, '0')}`;
}

export function parseSalesInvoiceSequence(invoiceNumber: string, year: number): number | null {
  const regex = new RegExp(`^INV-${Math.trunc(year)}-(\\d+)$`);
  const match = String(invoiceNumber || '').trim().match(regex);
  if (!match) return null;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function computeNextLocalSalesInvoiceNumber(
  existingNumbers: string[],
  year: number,
  lastIssuedSeq: number = 0
): { invoiceNumber: string; seq: number } {
  let maxExisting = 0;
  for (const num of existingNumbers) {
    const seq = parseSalesInvoiceSequence(num, year);
    if (seq !== null && seq > maxExisting) {
      maxExisting = seq;
    }
  }
  const safeLastIssued = Number.isFinite(lastIssuedSeq) && lastIssuedSeq > 0 ? Math.trunc(lastIssuedSeq) : 0;
  const nextSeq = Math.max(maxExisting, safeLastIssued) + 1;
  return {
    invoiceNumber: formatSalesInvoiceNumber(year, nextSeq),
    seq: nextSeq,
  };
}

export interface NegativeExpectedCashImpact {
  willBeNegative: boolean;
  currentExpectedCash: number;
  projectedExpectedCash: number;
  deficitAmount: number;
  warningMessage: string | null;
}

export function checkNegativeExpectedCashImpact(params: {
  currentExpectedCash: number;
  cashOutflow: number;
}): NegativeExpectedCashImpact {
  const currentExpectedCash = roundMoney2(Number(params.currentExpectedCash || 0));
  const cashOutflow = roundMoney2(Math.max(0, Number(params.cashOutflow || 0)));
  const projectedExpectedCash = roundMoney2(currentExpectedCash - cashOutflow);

  if (cashOutflow > 0 && projectedExpectedCash < 0) {
    const deficitAmount = roundMoney2(Math.abs(projectedExpectedCash));
    return {
      willBeNegative: true,
      currentExpectedCash,
      projectedExpectedCash,
      deficitAmount,
      warningMessage: `تحذير: هذه العملية النقدية بقيمة ${cashOutflow.toFixed(2)} ج.م ستخفض النقدية المتوقعة بالدرج من ${currentExpectedCash.toFixed(2)} ج.م إلى ${projectedExpectedCash.toFixed(2)} ج.م (عجز نقدي متوقع قدره ${deficitAmount.toFixed(2)} ج.م). هل تريد المتابعة والتأكيد؟`,
    };
  }

  return {
    willBeNegative: false,
    currentExpectedCash,
    projectedExpectedCash,
    deficitAmount: 0,
    warningMessage: null,
  };
}

export interface StocktakeDriftItem {
  productId: string;
  productName: string;
  baselineStock: number;
  liveStock: number;
  countedStock: number;
  deltaSinceOpen: number;
}

export function detectStocktakeBalanceDrift(
  countItems: Array<{
    productId: string;
    productName: string;
    systemStock: number;
    countedStock: number;
  }>,
  liveStockByProductId: Map<string, number>
): { hasDrift: boolean; driftedItems: StocktakeDriftItem[] } {
  const driftedItems: StocktakeDriftItem[] = [];

  for (const item of countItems) {
    const liveStockRaw = liveStockByProductId.get(item.productId);
    if (liveStockRaw === undefined) continue;
    const baselineStock = Number(Number(item.systemStock || 0).toFixed(2));
    const liveStock = Number(Number(liveStockRaw || 0).toFixed(2));
    const deltaSinceOpen = Number((liveStock - baselineStock).toFixed(2));
    if (Math.abs(deltaSinceOpen) > 0.0001) {
      driftedItems.push({
        productId: item.productId,
        productName: item.productName,
        baselineStock,
        liveStock,
        countedStock: Number(Number(item.countedStock || 0).toFixed(2)),
        deltaSinceOpen,
      });
    }
  }

  return {
    hasDrift: driftedItems.length > 0,
    driftedItems,
  };
}

export interface NetInvoiceGrossProfitResult {
  originalGrossProfit: number;
  returnedProfitImpact: number;
  netGrossProfit: number;
  returnedAmount: number;
  hasReturns: boolean;
}

export function computeNetInvoiceGrossProfit(
  invoice: {
    id: string;
    status: string;
    grossProfit: number;
    items: Array<{
      id?: string;
      productId: string;
      quantity: number;
      returnedQuantity?: number;
      unitPrice: number;
      unitCost: number;
      lineTotal: number;
    }>;
  },
  salesReturns: Array<{
    invoiceId?: string | null;
    refundAmount: number;
    items: Array<{
      invoiceItemId?: string | null;
      productId: string;
      quantity: number;
      unitCost?: number;
    }>;
  }> = []
): NetInvoiceGrossProfitResult {
  const originalGrossProfit = roundMoney2(Number(invoice.grossProfit || 0));

  if (invoice.status === 'cancelled') {
    return {
      originalGrossProfit,
      returnedProfitImpact: originalGrossProfit,
      netGrossProfit: 0,
      returnedAmount: 0,
      hasReturns: false,
    };
  }

  const linkedReturns = (salesReturns || []).filter((r) => r.invoiceId === invoice.id);
  const allItemsFullyReturned =
    invoice.items.length > 0 &&
    invoice.items.every((item) => Number(item.returnedQuantity || 0) >= Number(item.quantity || 0) - 0.0001);

  if (invoice.status === 'returned_full' || allItemsFullyReturned) {
    const returnedAmount =
      linkedReturns.length > 0
        ? roundMoney2(linkedReturns.reduce((s, r) => s + Number(r.refundAmount || 0), 0))
        : roundMoney2(invoice.items.reduce((s, it) => s + Number(it.lineTotal || 0), 0));
    return {
      originalGrossProfit,
      returnedProfitImpact: originalGrossProfit,
      netGrossProfit: 0,
      returnedAmount,
      hasReturns: true,
    };
  }

  if (linkedReturns.length > 0) {
    const returnedAmount = roundMoney2(
      linkedReturns.reduce((sum, r) => sum + Number(r.refundAmount || 0), 0)
    );
    let returnedCost = 0;
    for (const ret of linkedReturns) {
      for (const ri of ret.items || []) {
        const matchedItem =
          invoice.items.find((it) => ri.invoiceItemId && it.id === ri.invoiceItemId) ||
          invoice.items.find((it) => it.productId === ri.productId);
        const unitCost =
          Number(ri.unitCost || 0) > 0
            ? Number(ri.unitCost)
            : Number(matchedItem?.unitCost || 0);
        returnedCost += Number(ri.quantity || 0) * unitCost;
      }
    }
    const returnedProfitImpact = roundMoney2(returnedAmount - roundMoney2(returnedCost));
    return {
      originalGrossProfit,
      returnedProfitImpact,
      netGrossProfit: roundMoney2(originalGrossProfit - returnedProfitImpact),
      returnedAmount,
      hasReturns: true,
    };
  }

  const hasItemReturnedQty = invoice.items.some((it) => Number(it.returnedQuantity || 0) > 0);
  if (hasItemReturnedQty) {
    let returnedAmount = 0;
    let returnedProfitImpact = 0;
    for (const it of invoice.items) {
      const retQty = Number(it.returnedQuantity || 0);
      if (retQty <= 0) continue;
      const effectiveUnitPrice =
        Number(it.quantity || 0) > 0 ? Number(it.lineTotal || 0) / Number(it.quantity) : Number(it.unitPrice || 0);
      returnedAmount += retQty * effectiveUnitPrice;
      returnedProfitImpact += retQty * (effectiveUnitPrice - Number(it.unitCost || 0));
    }
    const roundedImpact = roundMoney2(returnedProfitImpact);
    return {
      originalGrossProfit,
      returnedProfitImpact: roundedImpact,
      netGrossProfit: roundMoney2(originalGrossProfit - roundedImpact),
      returnedAmount: roundMoney2(returnedAmount),
      hasReturns: true,
    };
  }

  return {
    originalGrossProfit,
    returnedProfitImpact: 0,
    netGrossProfit: originalGrossProfit,
    returnedAmount: 0,
    hasReturns: false,
  };
}

export interface DrawerSessionMovementTotals {
  openingCash: number;
  cashSales: number;
  walletTotal: number;
  walletBreakdown: WalletBreakdownRow[];
  instapayTotal: number;
  cashReturns: number;
  cashDebtPayments: number;
  cashSupplierPayments: number;
  cashExpenses: number;
  cashWithdrawals: number;
  cashEmployeePayments: number;
  pendingCollectionsCash: number;
  pendingCollectionsWallet: number;
  pendingCollectionsInstapay: number;
  cardTotal: number;
  totalCashIn: number;
  totalCashOut: number;
  expectedCash: number;
  difference: number | null;
}

/**
 * حساب إجماليات جلسة درج واحدة فقط من الحركات الفعلية دون أي تداخل أو تكرار
 * عند فتح أكثر من جلسة درج في نفس اليوم.
 */
export function computeDrawerSessionTotals(params: {
  session: {
    id: string;
    openedAt: string;
    closedAt?: string | null;
    openingCash: number;
    actualCash?: number | null;
  };
  nextSessionOpenedAt?: string | null;
  salesInvoices?: Array<{
    drawerSessionId?: string | null;
    createdAt: string;
    status?: string;
    deletedAt?: string | null;
    paymentMethod: string;
    paidAmount: number;
    walletId?: string | null;
  }>;
  salesReturns?: Array<{
    drawerSessionId?: string | null;
    createdAt: string;
    refundMethod: string;
    refundAmount: number;
  }>;
  customerPayments?: Array<{
    paymentMethod: string;
    amount: number;
    createdAt: string;
  }>;
  supplierPayments?: Array<{
    drawerSessionId?: string | null;
    createdAt?: string;
    paymentDate?: string;
    paymentMethod: string;
    amount: number;
  }>;
  expenses?: Array<{
    drawerSessionId?: string | null;
    createdAt?: string;
    date?: string;
    deletedAt?: string | null;
    paymentMethod: string;
    isCash?: boolean;
    amount: number;
  }>;
  ownerWithdrawals?: Array<{
    drawerSessionId?: string | null;
    createdAt?: string;
    date?: string;
    deletedAt?: string | null;
    paymentMethod: string;
    amount: number;
  }>;
  employeeTransactions?: Array<{
    createdAt?: string;
    date?: string;
    type: string;
    amount: number;
  }>;
  invoicePayments?: Array<{
    drawerSessionId?: string | null;
    businessDate: string;
    method: string;
    amount: number;
    walletId?: string | null;
  }>;
  shopWallets?: ShopWallet[];
  timeZone?: string;
}): DrawerSessionMovementTotals {
  const { session } = params;
  const sessionDateKey = toShopDateKey(
    session.openedAt,
    params.timeZone || DEFAULT_SHOP_TIMEZONE
  );
  const openMs = new Date(session.openedAt).getTime();
  const closeMs = session.closedAt
    ? new Date(session.closedAt).getTime()
    : params.nextSessionOpenedAt
    ? new Date(params.nextSessionOpenedAt).getTime()
    : Number.POSITIVE_INFINITY;

  const inSessionWindow = (ts?: string | null) => {
    if (!ts) return false;
    const ms = new Date(ts).getTime();
    if (!Number.isFinite(ms)) return false;
    return ms >= openMs && ms < closeMs;
  };

  const belongsToSession = (m: {
    drawerSessionId?: string | null;
    createdAt?: string | null;
    fallbackDate?: string | null;
  }) => {
    if (m.drawerSessionId) {
      return m.drawerSessionId === session.id;
    }
    return inSessionWindow(m.createdAt || m.fallbackDate);
  };

  let cashSales = 0;
  let walletTotal = 0;
  let instapayTotal = 0;
  const walletBreakdownRows: Array<{ walletId?: string | null; amount: number }> = [];
  for (const inv of params.salesInvoices || []) {
    if (inv.deletedAt || inv.status === 'cancelled') continue;
    if (!belongsToSession({ drawerSessionId: inv.drawerSessionId, createdAt: inv.createdAt })) continue;
    const paid = Number(inv.paidAmount || 0);
    if (inv.paymentMethod === 'cash') cashSales += paid;
    else if (inv.paymentMethod === 'wallet') {
      walletTotal += paid;
      walletBreakdownRows.push({ walletId: inv.walletId ?? null, amount: paid });
    } else if (inv.paymentMethod === 'instapay') instapayTotal += paid;
  }

  let pendingCollectionsCash = 0;
  let pendingCollectionsWallet = 0;
  let pendingCollectionsInstapay = 0;
  let cardTotal = 0;
  for (const ip of params.invoicePayments || []) {
    const belongs =
      ip.drawerSessionId === session.id ||
      (!ip.drawerSessionId && ip.businessDate === sessionDateKey);
    if (!belongs) continue;
    const amt = Number(ip.amount || 0);
    if (ip.method === 'cash') {
      pendingCollectionsCash += amt;
    } else if (ip.method === 'wallet') {
      pendingCollectionsWallet += amt;
      walletTotal += amt;
      walletBreakdownRows.push({ walletId: ip.walletId ?? null, amount: amt });
    } else if (ip.method === 'instapay') {
      pendingCollectionsInstapay += amt;
      instapayTotal += amt;
    } else if (ip.method === 'card') {
      cardTotal += amt;
    }
  }

  let cashReturns = 0;
  for (const ret of params.salesReturns || []) {
    if (ret.refundMethod !== 'cash') continue;
    if (!belongsToSession({ drawerSessionId: ret.drawerSessionId, createdAt: ret.createdAt })) continue;
    cashReturns += Number(ret.refundAmount || 0);
  }

  let cashDebtPayments = 0;
  for (const cp of params.customerPayments || []) {
    if (cp.paymentMethod !== 'cash') continue;
    if (!inSessionWindow(cp.createdAt)) continue;
    cashDebtPayments += Math.abs(Number(cp.amount || 0));
  }

  let cashSupplierPayments = 0;
  for (const sp of params.supplierPayments || []) {
    if (sp.paymentMethod !== 'cash') continue;
    if (
      !belongsToSession({
        drawerSessionId: sp.drawerSessionId,
        createdAt: sp.createdAt,
        fallbackDate: sp.paymentDate,
      })
    ) {
      continue;
    }
    cashSupplierPayments += Number(sp.amount || 0);
  }

  let cashExpenses = 0;
  for (const exp of params.expenses || []) {
    if (exp.deletedAt) continue;
    if (exp.paymentMethod !== 'cash' || exp.isCash === false) continue;
    if (
      !belongsToSession({
        drawerSessionId: exp.drawerSessionId,
        createdAt: exp.createdAt,
        fallbackDate: exp.date,
      })
    ) {
      continue;
    }
    cashExpenses += Number(exp.amount || 0);
  }

  let cashWithdrawals = 0;
  for (const w of params.ownerWithdrawals || []) {
    if (w.deletedAt) continue;
    if (w.paymentMethod !== 'cash') continue;
    if (
      !belongsToSession({
        drawerSessionId: w.drawerSessionId,
        createdAt: w.createdAt,
        fallbackDate: w.date,
      })
    ) {
      continue;
    }
    cashWithdrawals += Number(w.amount || 0);
  }

  let cashEmployeePayments = 0;
  for (const tx of params.employeeTransactions || []) {
    if (tx.type !== 'advance' && tx.type !== 'salary_payment' && tx.type !== 'expense') continue;
    if (!inSessionWindow(tx.createdAt || tx.date)) continue;
    cashEmployeePayments += Number(tx.amount || 0);
  }

  const openingCash = roundMoney2(Number(session.openingCash || 0));
  const rCashSales = roundMoney2(cashSales);
  const rWalletTotal = roundMoney2(walletTotal);
  const walletBreakdown = buildWalletBreakdown(walletBreakdownRows, params.shopWallets || []);
  const rInstapayTotal = roundMoney2(instapayTotal);
  const rCashReturns = roundMoney2(cashReturns);
  const rCashDebt = roundMoney2(cashDebtPayments);
  const rCashSup = roundMoney2(cashSupplierPayments);
  const rCashExp = roundMoney2(cashExpenses);
  const rCashWth = roundMoney2(cashWithdrawals);
  const rCashEmp = roundMoney2(cashEmployeePayments);
  const rPendingCash = roundMoney2(pendingCollectionsCash);
  const rPendingWallet = roundMoney2(pendingCollectionsWallet);
  const rPendingInstapay = roundMoney2(pendingCollectionsInstapay);
  const rCardTotal = roundMoney2(cardTotal);

  const totalCashIn = roundMoney2(rCashSales + rCashDebt + rPendingCash);
  const totalCashOut = roundMoney2(
    rCashReturns + rCashSup + rCashExp + rCashWth + rCashEmp
  );
  const expectedCash = roundMoney2(openingCash + totalCashIn - totalCashOut);
  const difference =
    session.actualCash !== null && session.actualCash !== undefined && Number.isFinite(Number(session.actualCash))
      ? roundMoney2(Number(session.actualCash) - expectedCash)
      : null;

  return {
    openingCash,
    cashSales: rCashSales,
    walletTotal: rWalletTotal,
    walletBreakdown,
    instapayTotal: rInstapayTotal,
    cashReturns: rCashReturns,
    cashDebtPayments: rCashDebt,
    cashSupplierPayments: rCashSup,
    cashExpenses: rCashExp,
    cashWithdrawals: rCashWth,
    cashEmployeePayments: rCashEmp,
    pendingCollectionsCash: rPendingCash,
    pendingCollectionsWallet: rPendingWallet,
    pendingCollectionsInstapay: rPendingInstapay,
    cardTotal: rCardTotal,
    totalCashIn,
    totalCashOut,
    expectedCash,
    difference,
  };
}

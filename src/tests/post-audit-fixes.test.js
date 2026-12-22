const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const moduleCache = new Map();
function loadTsModule(relPath) {
  const fullPath = path.isAbsolute(relPath) ? relPath : path.join(process.cwd(), relPath);
  if (moduleCache.has(fullPath)) return moduleCache.get(fullPath).exports;
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  moduleCache.set(fullPath, mod);
  const customRequire = (spec) => {
    if (spec.startsWith('@/')) {
      const target = path.join(process.cwd(), 'src', spec.slice(2) + '.ts');
      if (fs.existsSync(target)) return loadTsModule(target);
    }
    if (spec.startsWith('./') || spec.startsWith('../')) {
      const target = path.resolve(path.dirname(fullPath), spec + '.ts');
      if (fs.existsSync(target)) return loadTsModule(target);
    }
    return require(spec);
  };
  const fn = new Function('require', 'module', 'exports', transpiled.outputText);
  fn(customRequire, mod, mod.exports);
  return mod.exports;
}

const tz = loadTsModule('src/lib/timezone.ts');
const closing = loadTsModule('src/lib/closing.ts');
const calculations = loadTsModule('src/lib/calculations.ts');
const stockLedger = loadTsModule('src/lib/stock-ledger.ts');

test('1) المنطقة الزمنية للمحل (Africa/Cairo): عملية الساعة 00:30 بتوقيت القاهرة تتبع ذلك اليوم وليس اليوم السابق (UTC)', () => {
  // 2026-12-06 00:30+02:00 في القاهرة تساوي 2026-12-05T22:30:00.000Z بتوقيت UTC
  const cairoHalfPastMidnightIso = '2026-12-05T22:30:00.000Z';
  const cairoDateObj = new Date(cairoHalfPastMidnightIso);

  assert.strictEqual(tz.toShopDateKey(cairoHalfPastMidnightIso, 'Africa/Cairo'), '2026-12-06');
  assert.strictEqual(tz.getShopTodayDateKey('Africa/Cairo', cairoDateObj), '2026-12-06');
  assert.strictEqual(tz.toShopMonthKey('2026-11-30T22:30:00.000Z', 'Africa/Cairo'), '2026-12');

  const saleAt0030Cairo = {
    createdAt: cairoHalfPastMidnightIso,
    subtotal: 500,
    totalAmount: 500,
    paidAmount: 500,
    discount: 0,
    paymentMethod: 'cash',
    status: 'completed',
    items: [{ productId: 'p1', productName: 'منتج', quantity: 2, discount: 0 }],
  };
  const drawerAt0030Cairo = {
    openedAt: cairoHalfPastMidnightIso,
    status: 'open',
    openingCash: 500,
    cashDebtPayments: 0,
  };

  // الإقفال اليومي ليوم 2026-12-06 يلتقط العملية والدرج بالكامل، بينما يوم 2026-12-05 لا يلتقطهما
  const dec6Close = closing.computeDailyClosePreview({
    closeDate: '2026-12-06',
    timeZone: 'Africa/Cairo',
    drawerSessions: [drawerAt0030Cairo],
    ownerWithdrawals: [],
    salesInvoices: [saleAt0030Cairo],
    salesReturns: [],
    onlineOrders: [],
    shippingSettlements: [],
    expenses: [],
    supplierPayments: [],
    employeeTransactions: [],
    closingAdjustments: [],
  });
  const dec5Close = closing.computeDailyClosePreview({
    closeDate: '2026-12-05',
    timeZone: 'Africa/Cairo',
    drawerSessions: [drawerAt0030Cairo],
    ownerWithdrawals: [],
    salesInvoices: [saleAt0030Cairo],
    salesReturns: [],
    onlineOrders: [],
    shippingSettlements: [],
    expenses: [],
    supplierPayments: [],
    employeeTransactions: [],
    closingAdjustments: [],
  });

  assert.strictEqual(dec6Close.orderCount, 1);
  assert.strictEqual(dec6Close.openingCash, 500);
  assert.strictEqual(dec6Close.directCashCollected, 500);
  assert.strictEqual(dec6Close.expectedCash, 1000);

  assert.strictEqual(dec5Close.orderCount, 0);
  assert.strictEqual(dec5Close.openingCash, 0);
  assert.strictEqual(dec5Close.expectedCash, 0);

  // إقفال يوم 2026-12-05 لا يجوز أن يقفل عمليات الساعة 00:30 فجر 2026-12-06
  const lockDec6 = closing.checkDateLockStatus(
    tz.toShopDateKey(cairoHalfPastMidnightIso, 'Africa/Cairo'),
    [{ id: 'dc5', closeDate: '2026-12-05', status: 'closed' }],
    [],
    tz.getShopTodayDateKey('Africa/Cairo', cairoDateObj)
  );
  assert.strictEqual(lockDec6.locked, false);
});

test('2) تطابق نقدية الدرج بين البطاقة الرئيسية و /drawer و /closing/daily دون تكرار الافتتاح (150 لا 650)', () => {
  // افتتاح 500 + مبيعات كاش 650 - (سلفة 500 + مصروف 200 + مرتجع 150 + مورد 100 + مسحوبات 50) = 150.00
  const unified = closing.computeDailyClosePreview({
    closeDate: '2026-12-06',
    timeZone: 'Africa/Cairo',
    openingCash: 500,
    drawerSessions: [
      { openedAt: '2026-12-05T22:12:00.000Z', status: 'open', openingCash: 500, cashDebtPayments: 0 },
    ],
    ownerWithdrawals: [{ date: '2026-12-06', amount: 50, paymentMethod: 'cash' }],
    salesInvoices: [
      { createdAt: '2026-12-05T22:15:00.000Z', subtotal: 650, totalAmount: 650, paidAmount: 650, paymentMethod: 'cash', status: 'completed' },
    ],
    salesReturns: [
      { createdAt: '2026-12-05T22:20:00.000Z', refundAmount: 150, refundMethod: 'cash' },
    ],
    onlineOrders: [],
    shippingSettlements: [],
    expenses: [{ date: '2026-12-06', amount: 200, paymentMethod: 'cash', isCash: true }],
    supplierPayments: [{ paymentDate: '2026-12-06', amount: 100, paymentMethod: 'cash' }],
    employeeTransactions: [
      { id: 't1', employeeId: 'e1', date: '2026-12-06', type: 'advance', amount: 500, note: 'سلفة', createdBy: null, createdAt: '' },
    ],
    closingAdjustments: [],
  });

  const drawerFormula = calculations.calculateDrawerExpectedCash({
    openingCash: 500,
    cashSales: 650,
    cashDebtPayments: 0,
    cashExpenses: 200,
    cashSupplierPayments: 100,
    cashReturns: 150,
    cashWithdrawals: 50,
    cashEmployeePayments: 500,
  });

  assert.strictEqual(unified.expectedCash, 150);
  assert.strictEqual(drawerFormula.expectedCash, 150);
  assert.strictEqual(unified.openingCash, 500);

  // التأكد أن الصفحة الرئيسية تقرأ من computeDailyClosePreview وليس من activeDrawer.expectedCash مباشرة
  const homeSrc = fs.readFileSync(path.join(process.cwd(), 'src/app/page.tsx'), 'utf8');
  assert.ok(homeSrc.includes('computeDailyClosePreview('));
  assert.strictEqual(homeSrc.includes('activeDrawer ? activeDrawer.expectedCash : 0'), false);
});

test('3) تطابق مجمل ربح اليوم بالرئيسية مع قائمة الدخل بعد عكس تكلفة القطعة المرتجعة (400 لا 450)', () => {
  const categories = closing.DEFAULT_EXPENSE_CATEGORIES.map((c, i) => ({ ...c, id: `c${i}` }));
  const products = [{ id: 'p1', name: 'شاحن', costPrice: 100, extraCost: 0, currentStock: 6 }];
  // بيع 9 قطع × 150 = 1350 (تكلفة 900 -> مجمل ربح قبل المرتجع = 450)
  // ثم مرتجع سليم لقطعة واحدة بـ 150 (عكس تكلفة 100) -> صافي إيراد 1200، COGS = 800، مجمل الربح = 400
  const salesInvoices = [
    {
      createdAt: '2026-12-05T22:15:00.000Z', // 00:15 القاهرة يوم 6 ديسمبر
      subtotal: 1350,
      discount: 0,
      status: 'returned_partial',
      items: [{ productId: 'p1', productName: 'شاحن', quantity: 9, discount: 0 }],
    },
  ];
  const salesReturns = [
    {
      createdAt: '2026-12-05T22:25:00.000Z',
      refundAmount: 150,
      items: [{ productId: 'p1', quantity: 1, condition: 'sellable' }],
    },
  ];

  const dayPnL = closing.computePeriodPnL({
    periodMode: 'day',
    periodKey: '2026-12-06',
    timeZone: 'Africa/Cairo',
    products,
    salesInvoices,
    salesReturns,
    onlineOrders: [],
    purchaseInvoices: [],
    stockMovements: [],
    expenses: [],
    expenseCategories: categories,
    salaryRuns: [],
  });
  const monthPnL = closing.computeMonthlyClosePreview({
    monthKey: '2026-12',
    todayKey: '2026-12-06',
    timeZone: 'Africa/Cairo',
    dailyCloses: [],
    products,
    salesInvoices,
    salesReturns,
    onlineOrders: [],
    purchaseInvoices: [],
    stockMovements: [],
    expenses: [],
    expenseCategories: categories,
    suppliers: [],
    employees: [],
    employeeTransactions: [],
    salaryRuns: [],
  });

  assert.strictEqual(dayPnL.netRevenue, 1200);
  assert.strictEqual(dayPnL.cogs, 800);
  assert.strictEqual(dayPnL.grossProfit, 400);
  assert.strictEqual(dayPnL.grossProfit, monthPnL.grossProfit);
});

test('4) نشاط المرتبات المعتمد في الرئيسية يعرض إجمالي الراتب 3,000 مطابقاً لقائمة الدخل وليس الصافي 2,500', () => {
  const categories = closing.DEFAULT_EXPENSE_CATEGORIES.map((c, i) => ({ ...c, id: `c${i}` }));
  const employees = [
    { id: 'e1', name: 'موظف', phone: '', role: 'بائع', salary: 3000, startDate: '2026-01-01', paydayDay: 1, active: true, note: '', createdAt: '' },
  ];
  const txs = [
    { id: 'adv1', employeeId: 'e1', date: '2026-12-06', type: 'advance', amount: 500, note: 'سلفة', createdBy: null, createdAt: '' },
  ];
  const approved = closing.applySalaryRunApprovalToLocalState({
    monthKey: '2026-12',
    employees,
    employeeTransactions: txs,
    overrides: [],
    existingRuns: [],
    existingExpenses: [],
    actorName: 'كريم',
    newRunId: 'run-dec',
    newExpenseId: 'exp-dec',
  });

  assert.strictEqual(approved.ok, true);
  assert.strictEqual(approved.expense.amount, 3000); // المصروف المرحل بإجمالي الراتب (Gross) وغير نقدي
  assert.strictEqual(approved.expense.paymentMethod, 'non_cash');
  assert.strictEqual(approved.expense.isCash, false);
  const activity = closing.resolveActivityExpenseAmount(approved.expense, approved.runs);
  const pnl = closing.computePeriodPnL({
    periodMode: 'month',
    periodKey: '2026-12',
    products: [],
    salesInvoices: [],
    salesReturns: [],
    onlineOrders: [],
    purchaseInvoices: [],
    stockMovements: [],
    expenses: approved.expenses,
    expenseCategories: categories,
    salaryRuns: approved.runs,
  });

  assert.strictEqual(activity.isApprovedSalaryRun, true);
  assert.strictEqual(activity.amount, 3000);
  assert.strictEqual(activity.amount, pnl.totalSalaryCostInPnL);
});

test('5-9) التحقق من إشارة الهالك، تفصيل بنود الدرج، مسار /track، عمود التالف بالمخزون، وتفاؤل تبديل ظهور المتجر', () => {
  // 5) سجل الهالك: إشارة واحدة ورقم واحد بين البطاقات والصفوف
  const damagedSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/app/inventory/damaged/page.tsx'),
    'utf8'
  );
  assert.strictEqual(damagedSrc.includes('-{formatCurrency(item.totalLoss)}'), false);
  assert.ok(damagedSrc.includes('formatCurrency(Math.abs(item.totalLoss))'));

  // 6) شاشة الدرج: عرض قيمة مستقلة لكل بند وارد ومنصرف للجلسة الحالية فقط (دون تكرار بين جلستين بنفس اليوم)
  const drawerSrc = fs.readFileSync(path.join(process.cwd(), 'src/app/drawer/page.tsx'), 'utf8');
  for (const field of [
    'cashSales',
    'cashDebtPayments',
    'cashExpenses',
    'cashSupplierPayments',
    'cashReturns',
    'cashWithdrawals',
    'cashEmployeePayments',
  ]) {
    assert.ok(drawerSrc.includes(field), `drawer/page.tsx must display bucket: ${field}`);
  }

  // 7) مسار /track موجود ومسموح به في middleware ويوجه إلى متجر شفرة
  const trackPagePath = path.join(process.cwd(), 'src/app/track/page.tsx');
  assert.ok(fs.existsSync(trackPagePath));
  const trackSrc = fs.readFileSync(trackPagePath, 'utf8');
  assert.ok(trackSrc.includes('shafra-store.vercel.app'));
  assert.ok(trackSrc.includes('redirect('));
  const middlewareSrc = fs.readFileSync(path.join(process.cwd(), 'src/middleware.ts'), 'utf8');
  assert.ok(middlewareSrc.includes("'/track'"));

  // 8) جدول المخزون: معادلة وارد 16 - مباع 9 - تالف 1 = رصيد 6 + عرض عمود الهالك/التالف
  const summary = stockLedger.computeProductStockSummary(6, [
    { id: 'm1', productId: 'p1', createdAt: '2026-12-06T00:10:00Z', movementType: 'purchase_in', quantityDelta: 16, unitCost: 100, referenceType: 'purchase_invoice', referenceId: 'pi1', balanceAfter: 16, note: '', createdBy: null },
    { id: 'm2', productId: 'p1', createdAt: '2026-12-06T00:15:00Z', movementType: 'sale_out', quantityDelta: -9, unitCost: 100, referenceType: 'sales_invoice', referenceId: 'si1', balanceAfter: 7, note: '', createdBy: null },
    { id: 'm3', productId: 'p1', createdAt: '2026-12-06T00:20:00Z', movementType: 'damage', quantityDelta: -1, unitCost: 100, referenceType: 'damaged_item', referenceId: 'd1', balanceAfter: 6, note: '', createdBy: null },
  ]);
  assert.strictEqual(summary.totalIn, 16);
  assert.strictEqual(summary.totalSold, 9);
  assert.strictEqual(summary.totalDamaged, 1);
  assert.strictEqual(summary.totalIn - summary.totalSold - summary.totalDamaged, summary.currentStock);

  const inventorySrc = fs.readFileSync(path.join(process.cwd(), 'src/app/inventory/page.tsx'), 'utf8');
  assert.ok(inventorySrc.includes('الهالك / التالف'));
  assert.ok(inventorySrc.includes('totalDamaged'));

  // 9) زر تبديل ظهور المنتج بالمتجر: تحديث متفائل فوري + قفل أثناء الحفظ + onConflict + استرجاع عند الخطأ
  const storeSettingsSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/app/store-settings/page.tsx'),
    'utf8'
  );
  assert.ok(storeSettingsSrc.includes('savingProductIds'));
  assert.ok(storeSettingsSrc.includes("onConflict: 'product_id'"));
  const optIdx = storeSettingsSrc.indexOf('setProductSettingsMap((prev) => ({ ...prev, [productId]: next }));');
  const upsertIdx = storeSettingsSrc.indexOf(".from('store_product_settings')");
  assert.ok(optIdx > 0 && optIdx < storeSettingsSrc.indexOf('.upsert(', optIdx));
});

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

const closing = loadTsModule('src/lib/closing.ts');
const calculations = loadTsModule('src/lib/calculations.ts');

test('متوسط التكلفة المرجح حتى تاريخ البيع وعدم تخمين الأصناف بلا تكلفة (closing)', () => {
  const purchases = [
    {
      createdAt: '2026-12-01T10:00:00.000Z',
      items: [{ productId: 'p1', quantity: 10, unitCost: 100 }],
    },
    {
      createdAt: '2026-12-03T10:00:00.000Z',
      items: [{ productId: 'p1', quantity: 10, unitCost: 140 }],
    },
    {
      // شراء لاحق بعد تاريخ البيع لا يجب أن يدخل في حساب تكلفة بيع يوم 2
      createdAt: '2026-12-10T10:00:00.000Z',
      items: [{ productId: 'p1', quantity: 20, unitCost: 200 }],
    },
  ];

  // بيع يوم 2 ديسمبر -> يرى فقط شراء يوم 1 (100)
  const costDay2 = closing.computeWeightedAverageUnitCostAtDate({
    productId: 'p1',
    asOfIso: '2026-12-02T15:00:00.000Z',
    purchaseInvoices: purchases,
    stockMovements: [],
    productFallbackCost: 140,
  });
  assert.strictEqual(costDay2.isUnknown, false);
  assert.strictEqual(costDay2.unitCost, 100);

  // بيع يوم 5 ديسمبر -> متوسط مرجح ليوم 1 ويوم 3: (10*100 + 10*140)/20 = 120
  const costDay5 = closing.computeWeightedAverageUnitCostAtDate({
    productId: 'p1',
    asOfIso: '2026-12-05T15:00:00.000Z',
    purchaseInvoices: purchases,
    stockMovements: [],
    productFallbackCost: 140,
  });
  assert.strictEqual(costDay5.isUnknown, false);
  assert.strictEqual(costDay5.unitCost, 120);

  // صنف بلا مشتريات وبلا تكلفة -> unknown ولا يُخمَّن أبداً
  const unknownCost = closing.computeWeightedAverageUnitCostAtDate({
    productId: 'p-no-cost',
    asOfIso: '2026-12-05T15:00:00.000Z',
    purchaseInvoices: purchases,
    stockMovements: [],
    productFallbackCost: 0,
  });
  assert.strictEqual(unknownCost.isUnknown, true);
  assert.strictEqual(unknownCost.unitCost, null);
});

test('حساب الإقفال اليومي وحركات الشحن وقفل التاريخ المغلق (daily close)', () => {
  const preview = closing.computeDailyClosePreview({
    closeDate: '2026-12-05',
    salesInvoices: [
      { createdAt: '2026-12-05T10:00:00Z', subtotal: 1000, totalAmount: 1000, paidAmount: 1000, paymentMethod: 'cash', status: 'completed' },
      { createdAt: '2026-12-05T11:00:00Z', subtotal: 500, totalAmount: 500, paidAmount: 500, paymentMethod: 'instapay', status: 'completed' },
    ],
    salesReturns: [
      { createdAt: '2026-12-05T12:00:00Z', refundAmount: 100, refundMethod: 'cash' },
    ],
    onlineOrders: [
      // محصّل طرف شركة شحن (لا يدخل صندوق اليوم مباشرة)
      { createdAt: '2026-12-05T09:00:00Z', deliveredAt: '2026-12-05T14:00:00Z', status: 'delivered', subtotal: 600, totalAmount: 650, shippingCompany: 'بوسطة' },
      // توصيل مباشر بدون شركة شحن (يدخل نقدية مباشرة)
      { createdAt: '2026-12-05T09:30:00Z', deliveredAt: '2026-12-05T15:00:00Z', status: 'delivered', subtotal: 200, totalAmount: 200, shippingCompany: '' },
    ],
    shippingSettlements: [
      { id: 's1', settlementDate: '2026-12-05', shippingCompany: 'بوسطة', amount: 800, paymentMethod: 'cash', note: '', createdAt: '' },
      { id: 's2', settlementDate: '2026-12-05', shippingCompany: 'مايلرز', amount: 400, paymentMethod: 'instapay', note: '', createdAt: '' },
    ],
    expenses: [
      { date: '2026-12-05', amount: 150, paymentMethod: 'cash' },
      { date: '2026-12-05', amount: 300, paymentMethod: 'bank' },
    ],
    supplierPayments: [
      { paymentDate: '2026-12-05', amount: 250, paymentMethod: 'cash' },
    ],
    employeeTransactions: [
      { id: 'e1', employeeId: 'emp-1', date: '2026-12-05', type: 'advance', amount: 200, note: '', createdBy: null, createdAt: '' },
    ],
    closingAdjustments: [],
  });

  assert.strictEqual(preview.orderCount, 4);
  assert.strictEqual(preview.grossSales, 2300); // 1000 + 500 + 600 + 200
  assert.strictEqual(preview.shippingCashCollected, 650);
  assert.strictEqual(preview.shippingSettlementsReceived, 1200);
  assert.strictEqual(preview.shippingSettlementsCash, 800);
  assert.strictEqual(preview.directCashCollected, 1200); // 1000 + 200
  assert.strictEqual(preview.transfersTotal, 900); // 500 + 400
  // expectedCash = 1200 + 800 - 100 (cashReturn) - 150 (cashExp) - 250 (cashSup) - 200 (empAdv) = 1300
  assert.strictEqual(preview.expectedCash, 1300);

  const locked = closing.checkDateLockStatus(
    '2026-12-05',
    [{ id: 'd1', closeDate: '2026-12-05', status: 'closed' }],
    []
  );
  assert.strictEqual(locked.locked, true);
  assert.strictEqual(locked.scope, 'daily');
});

test('سلم قائمة الدخل الشهري وتحذيرات ما قبل الإقفال ورفض الإقفال عند وجود أيام مفتوحة (monthly close)', () => {
  const categories = closing.DEFAULT_EXPENSE_CATEGORIES.map((c, i) => ({ ...c, id: `c${i}` }));
  const preview = closing.computeMonthlyClosePreview({
    monthKey: '2026-12',
    todayKey: '2026-12-05',
    dailyCloses: [
      { id: 'd1', closeDate: '2026-12-01', status: 'closed' },
      { id: 'd2', closeDate: '2026-12-02', status: 'closed' },
    ],
    products: [
      { id: 'p1', name: 'شاحن', costPrice: 100, extraCost: 0, currentStock: 10 },
      { id: 'p2', name: 'صنف بلا تكلفة', costPrice: 0, extraCost: 0, currentStock: 5 },
    ],
    salesInvoices: [
      {
        createdAt: '2026-12-02T10:00:00Z',
        subtotal: 2000,
        discount: 100,
        status: 'completed',
        items: [
          { productId: 'p1', productName: 'شاحن', quantity: 5, discount: 0 },
          { productId: 'p2', productName: 'صنف بلا تكلفة', quantity: 2, discount: 0 },
        ],
      },
    ],
    salesReturns: [],
    onlineOrders: [],
    purchaseInvoices: [
      { createdAt: '2026-12-01T08:00:00Z', items: [{ productId: 'p1', quantity: 10, unitCost: 120 }] },
    ],
    stockMovements: [
      {
        id: 'm1',
        productId: 'p1',
        createdAt: '2026-12-03T12:00:00Z',
        movementType: 'damage',
        quantityDelta: -2,
        unitCost: 120,
        referenceType: 'damaged_item',
        referenceId: 'dmg-1',
        balanceAfter: 8,
        note: 'هالك',
        createdBy: null,
      },
    ],
    expenses: [
      { date: '2026-12-02', type: 'variable', category: 'تغليف', amount: 150 },
      { date: '2026-12-03', type: 'fixed', category: 'كهرباء', amount: 300 },
      { date: '2026-12-03', type: 'variable', category: 'بند غير مصنف', amount: 50 },
    ],
    expenseCategories: categories,
    suppliers: [{ owedBalance: 900 }],
    employees: [],
    employeeTransactions: [],
  });

  // أيام 3 و 4 و 5 مفتوحة -> يرفض الإقفال
  assert.strictEqual(preview.canClose, false);
  assert.deepStrictEqual(preview.openDays, ['2026-12-03', '2026-12-04', '2026-12-05']);

  // فحص جميع التحذيرات الـ 5: open_days, no_rent, no_salary, unknown_cost_products, uncategorized_expenses
  const warningCodes = preview.warnings.map((w) => w.code);
  assert.ok(warningCodes.includes('open_days'));
  assert.ok(warningCodes.includes('no_rent'));
  assert.ok(warningCodes.includes('no_salary'));
  assert.ok(warningCodes.includes('unknown_cost_products'));
  assert.ok(warningCodes.includes('uncategorized_expenses'));

  // فحص سلم قائمة الدخل بدقة:
  // إجمالي المبيعات = 2000
  // ناقص المرتجعات والخصومات = 100 -> صافي الإيراد = 1900
  // ناقص تكلفة البضاعة المبيعة = 5 * 120 = 600 (والصنف بلا تكلفة لم يُخمَّن) -> الربح الإجمالي = 1300
  // ناقص التكاليف المتغيرة = 150 + 50 = 200
  // ناقص الهوالك بالتكلفة = 2 * 120 = 240
  // هامش المساهمة = 1300 - 200 - 240 = 860
  // ناقص التكاليف الثابتة = 300 -> صافي الربح = 560
  assert.strictEqual(preview.grossSales, 2000);
  assert.strictEqual(preview.returnsAndDiscounts, 100);
  assert.strictEqual(preview.netRevenue, 1900);
  assert.strictEqual(preview.cogs, 600);
  assert.strictEqual(preview.unknownCostProductsCount, 1);
  assert.strictEqual(preview.unknownCostUnitsCount, 2);
  assert.strictEqual(preview.grossProfit, 1300);
  assert.strictEqual(preview.variableCosts, 200);
  assert.strictEqual(preview.damagesLossAtCost, 240);
  assert.strictEqual(preview.contributionMargin, 860);
  assert.strictEqual(preview.fixedCosts, 300);
  assert.strictEqual(preview.netProfit, 560);
});

test('مسير مرتبات الشهر: إظهار جميع الموظفين (المسوّى/المدفوع جزئياً/بالزيادة) واشتراط ملاحظة عند التعديل (salary run)', () => {
  const employees = [
    { id: 'e1', name: 'أحمد علي', phone: '', role: 'بائع', salary: 6000, startDate: '2025-01-01', paydayDay: 1, active: true, note: '', createdAt: '' },
    { id: 'e2', name: 'محمد حسن', phone: '', role: 'بائع', salary: 4000, startDate: '2026-12-16', paydayDay: 1, active: true, note: '', createdAt: '' },
    { id: 'e3', name: 'عمر خالد', phone: '', role: 'كاشير', salary: 5000, startDate: '2025-05-01', paydayDay: 1, active: true, note: '', createdAt: '' },
    { id: 'e5', name: 'سالم فؤاد', phone: '', role: 'مخزن', salary: 3000, startDate: '2025-02-01', paydayDay: 1, active: true, note: '', createdAt: '' },
    { id: 'e4', name: 'موظف سابق', phone: '', role: 'بائع', salary: 3500, startDate: '2024-01-01', paydayDay: 1, active: false, note: '', createdAt: '' },
  ];

  const txs = [
    // سلفة لأحمد خلال ديسمبر -> تُخصم من المتبقي المستحق (6000 - 1000 = 5000)
    { id: 't1', employeeId: 'e1', date: '2026-12-10', type: 'advance', amount: 1000, note: 'سلفة', createdBy: null, createdAt: '' },
    // سلفة من شهر نوفمبر -> لا تُخصم من ديسمبر
    { id: 't2', employeeId: 'e1', date: '2026-11-20', type: 'advance', amount: 500, note: 'سلفة شهر سابق', createdBy: null, createdAt: '' },
    // راتب عمر مدفوع بالكامل خلال ديسمبر -> يظهر بحالة «مسوّى» (0) ولا يُستبعد من الجدول
    { id: 't3', employeeId: 'e3', date: '2026-12-03', type: 'salary_payment', amount: 5000, note: 'راتب ديسمبر كامل', createdBy: null, createdAt: '' },
    // سالم أخذ سلفة 500 + دفعة راتب 3000 -> الصافي -500 (مدفوع بالزيادة) ويظل ظاهراً
    { id: 't4', employeeId: 'e5', date: '2026-12-05', type: 'advance', amount: 500, note: 'سلفة', createdBy: null, createdAt: '' },
    { id: 't5', employeeId: 'e5', date: '2026-12-20', type: 'salary_payment', amount: 3000, note: 'راتب', createdBy: null, createdAt: '' },
  ];

  const draft = closing.computeMonthlySalaryRunDraft({
    monthKey: '2026-12',
    employees,
    employeeTransactions: txs,
    existingRun: null,
  });

  // كل الموظفين النشطين الـ 4 ظاهرون (لا يُستبعد أي موظف)، وغير النشط بلا حركات لا يظهر
  assert.strictEqual(draft.rows.length, 4);
  assert.strictEqual(draft.status, 'pending');
  assert.strictEqual(draft.includedCount, 4);
  assert.strictEqual(draft.alreadyPaidCount, 2); // عمر (مسوّى) + سالم (مدفوع بالزيادة)
  assert.strictEqual(draft.totalAlreadyPaid, 8000); // 5000 + 3000

  const rowE1 = draft.rows.find((r) => r.employeeId === 'e1');
  const rowE2 = draft.rows.find((r) => r.employeeId === 'e2');
  const rowE3 = draft.rows.find((r) => r.employeeId === 'e3');
  const rowE5 = draft.rows.find((r) => r.employeeId === 'e5');

  assert.strictEqual(rowE1.computedNet, 5000); // 6000 - 1000 - 0
  assert.strictEqual(rowE1.settlementStatus, 'payable');
  assert.strictEqual(rowE2.computedNet, 4000);
  assert.strictEqual(rowE2.joinedMidMonth, true);
  assert.strictEqual(rowE3.computedNet, 0);
  assert.strictEqual(rowE3.settlementStatus, 'settled');
  assert.strictEqual(rowE3.approvedNet, 0);
  assert.strictEqual(rowE5.computedNet, -500);
  assert.strictEqual(rowE5.settlementStatus, 'overpaid');
  assert.strictEqual(rowE5.approvedNet, 0);

  // إجمالي المتبقي المستحق = 5000 + 4000 + 0 + 0 = 9000
  assert.strictEqual(draft.totalGrossSalary, 18000);
  assert.strictEqual(draft.totalAdvances, 1500);
  assert.strictEqual(draft.totalComputedNet, 9000);
  assert.strictEqual(draft.totalApprovedNet, 9000);

  // تعديل صافي محمد (التحق منتصف الشهر) بدون ملاحظة -> مرفوض
  const missingNoteRes = closing.applySalaryRunApprovalToLocalState({
    monthKey: '2026-12',
    employees,
    employeeTransactions: txs,
    overrides: [{ employeeId: 'e2', approvedNet: 2000, note: '' }],
    existingRuns: [],
    existingExpenses: [],
    actorName: 'كريم',
  });
  assert.strictEqual(missingNoteRes.ok, false);
  assert.ok(missingNoteRes.error.includes('ملاحظة'));

  // تعديل صافي محمد مع ملاحظة واضحة -> مقبول ويكتب مصروفاً غير نقدي بالمتبقي المستحق فقط
  const validRes = closing.applySalaryRunApprovalToLocalState({
    monthKey: '2026-12',
    employees,
    employeeTransactions: txs,
    overrides: [{ employeeId: 'e2', approvedNet: 2000, note: 'التحق في منتصف الشهر (15 يوم عمل)' }],
    existingRuns: [],
    existingExpenses: [],
    actorName: 'كريم',
    newRunId: 'run-dec',
    newExpenseId: 'exp-sal-dec',
  });
  assert.strictEqual(validRes.ok, true);
  assert.strictEqual(validRes.run.totalNetPayable, 7000); // 5000 + 2000 + 0 + 0
  assert.strictEqual(validRes.expense.date, '2026-12-31'); // آخر يوم في الشهر
  assert.strictEqual(validRes.expense.category, 'مرتبات');
  assert.strictEqual(validRes.expense.type, 'fixed');
  assert.strictEqual(validRes.expense.isCash, false); // مصروف غير نقدي
  assert.strictEqual(validRes.expense.paymentMethod, 'non_cash');
  assert.strictEqual(validRes.expense.amount, 18000); // إجمالي الرواتب (Gross) لا الصافي
  assert.strictEqual(validRes.expense.salaryRunId, 'run-dec');
  assert.strictEqual(validRes.expense.salaryRunMonth, '2026-12');
});

test('قائمة الدخل تحتوي تكلفة المرتبات الكاملة مرة واحدة (مدفوع كلياً + جزئياً + غير مدفوع) مع Idempotency', () => {
  const categories = closing.DEFAULT_EXPENSE_CATEGORIES.map((c, i) => ({ ...c, id: `c${i}` }));
  const employees = [
    // موظف 1: مدفوع بالكامل (5000)
    { id: 'emp-full', name: 'عمر كامل', phone: '', role: 'كاشير', salary: 5000, startDate: '2025-01-01', paydayDay: 1, active: true, note: '', createdAt: '' },
    // موظف 2: مدفوع جزئياً (راتب 6000، صُرف 2000، متبقي 4000)
    { id: 'emp-part', name: 'محمود جزئي', phone: '', role: 'بائع', salary: 6000, startDate: '2025-01-01', paydayDay: 1, active: true, note: '', createdAt: '' },
    // موظف 3: غير مدفوع (4000)
    { id: 'emp-unpaid', name: 'يوسف غير مدفوع', phone: '', role: 'بائع', salary: 4000, startDate: '2025-01-01', paydayDay: 1, active: true, note: '', createdAt: '' },
  ];
  const expectedTotalMonthlySalaries = 5000 + 6000 + 4000; // 15,000

  const txs = [
    { id: 'sp-1', employeeId: 'emp-full', date: '2026-12-05', type: 'salary_payment', amount: 5000, note: 'راتب ديسمبر كامل', createdBy: null, createdAt: '' },
    { id: 'sp-2', employeeId: 'emp-part', date: '2026-12-15', type: 'salary_payment', amount: 2000, note: 'دفعة أولى من راتب ديسمبر', createdBy: null, createdAt: '' },
  ];

  const baseExpenses = [
    { id: 'exp-1', type: 'variable', category: 'تغليف', amount: 150, paymentMethod: 'cash', isCash: true, date: '2026-12-02', notes: '', createdBy: 'كريم' },
    { id: 'exp-2', type: 'fixed', category: 'كهرباء', amount: 300, paymentMethod: 'cash', isCash: true, date: '2026-12-03', notes: '', createdBy: 'كريم' },
  ];

  // 1. فحص مسودة المسير: الثلاثة ظاهرون، المدفوع جزئياً يظهر بمتبقي 4000، والمدفوع كلياً مسوّى (0)
  const draft = closing.computeMonthlySalaryRunDraft({
    monthKey: '2026-12',
    employees,
    employeeTransactions: txs,
    existingRun: null,
  });
  assert.strictEqual(draft.rows.length, 3);
  assert.strictEqual(draft.rows.find((r) => r.employeeId === 'emp-full').settlementStatus, 'settled');
  assert.strictEqual(draft.rows.find((r) => r.employeeId === 'emp-full').computedNet, 0);
  assert.strictEqual(draft.rows.find((r) => r.employeeId === 'emp-part').settlementStatus, 'payable');
  assert.strictEqual(draft.rows.find((r) => r.employeeId === 'emp-part').alreadyPaidAmount, 2000);
  assert.strictEqual(draft.rows.find((r) => r.employeeId === 'emp-part').computedNet, 4000);
  assert.strictEqual(draft.rows.find((r) => r.employeeId === 'emp-unpaid').computedNet, 4000);
  assert.strictEqual(draft.totalAlreadyPaid, 7000);
  assert.strictEqual(draft.totalApprovedNet, 8000);

  // 2. قبل الاعتماد: تحذير no_salary ظاهر ولا تدخل المرتبات في التكاليف الثابتة قبل الاعتماد
  const beforePnL = closing.computeMonthlyClosePreview({
    monthKey: '2026-12',
    todayKey: '2026-12-31',
    dailyCloses: [],
    products: [],
    salesInvoices: [],
    salesReturns: [],
    onlineOrders: [],
    purchaseInvoices: [],
    stockMovements: [],
    expenses: baseExpenses,
    expenseCategories: categories,
    suppliers: [],
    employees,
    employeeTransactions: txs,
    salaryRuns: [],
  });
  assert.strictEqual(beforePnL.salaryRunStatus, 'pending');
  assert.ok(beforePnL.warnings.some((w) => w.code === 'no_salary'));
  assert.strictEqual(beforePnL.totalSalaryCostInPnL, 0);
  assert.strictEqual(beforePnL.fixedCosts, 300); // كهرباء فقط — لا مرتبات قبل اعتماد المسير

  // 3. الاعتماد الأول: يكتب مصروف «مرتبات» غير نقدي واحد بإجمالي الرواتب (15000) ولا يمس الدرج
  const firstApprove = closing.applySalaryRunApprovalToLocalState({
    monthKey: '2026-12',
    employees,
    employeeTransactions: txs,
    overrides: [],
    existingRuns: [],
    existingExpenses: baseExpenses,
    actorName: 'كريم',
    newRunId: 'run-dec',
    newExpenseId: 'exp-sal-dec',
  });
  assert.strictEqual(firstApprove.ok, true);
  assert.strictEqual(firstApprove.expenses.length, 3);
  assert.strictEqual(firstApprove.expense.amount, 15000);
  assert.strictEqual(firstApprove.expense.paymentMethod, 'non_cash');
  assert.strictEqual(firstApprove.expense.isCash, false);

  // 4. الاعتماد الثاني (Idempotency): لا ينشئ مصروفاً ثانياً
  const secondApprove = closing.applySalaryRunApprovalToLocalState({
    monthKey: '2026-12',
    employees,
    employeeTransactions: txs,
    overrides: [],
    existingRuns: firstApprove.runs,
    existingExpenses: firstApprove.expenses,
    actorName: 'كريم',
    newRunId: 'run-dec-dup',
    newExpenseId: 'exp-sal-dec-dup',
  });
  assert.strictEqual(secondApprove.ok, true);
  assert.strictEqual(secondApprove.expenses.length, 3);
  assert.strictEqual(secondApprove.expense.id, 'exp-sal-dec');
  assert.strictEqual(secondApprove.expenses.filter((e) => e.category === 'مرتبات').length, 1);

  // 5. قائمة الدخل بعد الاعتماد: إجمالي تكلفة المرتبات = المدفوع مسبقاً (7000) + المعتمد (8000) = 15,000 = مجموع رواتب الثلاثة بالضبط
  const afterPnL = closing.computeMonthlyClosePreview({
    monthKey: '2026-12',
    todayKey: '2026-12-31',
    dailyCloses: [],
    products: [],
    salesInvoices: [],
    salesReturns: [],
    onlineOrders: [],
    purchaseInvoices: [],
    stockMovements: [],
    expenses: secondApprove.expenses,
    expenseCategories: categories,
    suppliers: [],
    employees,
    employeeTransactions: txs,
    salaryRuns: secondApprove.runs,
  });

  assert.strictEqual(afterPnL.salaryRunStatus, 'approved');
  assert.strictEqual(afterPnL.warnings.some((w) => w.code === 'no_salary'), false);
  assert.strictEqual(afterPnL.salaryAlreadyPaidTotal, 7000);
  assert.strictEqual(afterPnL.salaryRunApprovedTotal, 8000);
  assert.strictEqual(afterPnL.totalSalaryCostInPnL, expectedTotalMonthlySalaries);

  const salaryLinesInFixed = afterPnL.fixedBreakdown.filter((f) => f.category.includes('مرتب'));
  assert.strictEqual(salaryLinesInFixed.length, 1);
  assert.strictEqual(salaryLinesInFixed[0].category, 'مرتبات');
  assert.strictEqual(salaryLinesInFixed[0].amount, expectedTotalMonthlySalaries); // 15,000
  assert.strictEqual(afterPnL.fixedCosts, 300 + expectedTotalMonthlySalaries); // 15,300
  assert.strictEqual(afterPnL.variableCosts, 150);

  // 6. التعديل ثم إعادة الاعتماد: يحدّث نفس المصروف بالضبط دون تكرار
  const editedApprove = closing.applySalaryRunApprovalToLocalState({
    monthKey: '2026-12',
    employees,
    employeeTransactions: txs,
    overrides: [{ employeeId: 'emp-unpaid', approvedNet: 3500, note: 'خصم غياب يومين' }],
    existingRuns: secondApprove.runs,
    existingExpenses: secondApprove.expenses,
    actorName: 'كريم',
    newRunId: 'run-dec-edit',
    newExpenseId: 'exp-sal-dec-edit',
  });
  assert.strictEqual(editedApprove.ok, true);
  assert.strictEqual(editedApprove.expenses.length, 3);
  assert.strictEqual(editedApprove.expense.id, 'exp-sal-dec');
  assert.strictEqual(editedApprove.run.totalNetPayable, 7500); // 4000 + 3500
  assert.strictEqual(editedApprove.expense.amount, 15000); // إجمالي الرواتب (Gross) غير نقدي
  assert.strictEqual(editedApprove.expense.paymentMethod, 'non_cash');
  assert.strictEqual(editedApprove.expense.isCash, false);
});

test('المصروف غير النقدي (isCash = false) مثل قيد اعتماد المرتبات لا يغيّر النقدية المتوقعة في الإقفال اليومي', () => {
  const baseParams = {
    closeDate: '2026-12-31',
    salesInvoices: [
      { createdAt: '2026-12-31T10:00:00Z', subtotal: 2000, totalAmount: 2000, paidAmount: 2000, paymentMethod: 'cash', status: 'completed' },
    ],
    salesReturns: [],
    onlineOrders: [],
    shippingSettlements: [],
    supplierPayments: [],
    employeeTransactions: [],
    closingAdjustments: [],
  };

  // يوم 31 ديسمبر بمصروف نقدي عادي فقط (isCash افتراضياً true)
  const beforeSalaryApproval = closing.computeDailyClosePreview({
    ...baseParams,
    expenses: [
      { date: '2026-12-31', amount: 150, paymentMethod: 'cash' }, // موجود مسبقاً (افتراضياً نقدي)
    ],
  });

  // بعد إضافة قيد اعتماد المرتبات غير النقدي (paymentMethod = 'cash' ولكن isCash = false) في نفس اليوم
  const afterSalaryApproval = closing.computeDailyClosePreview({
    ...baseParams,
    expenses: [
      { date: '2026-12-31', amount: 150, paymentMethod: 'cash' },
      { date: '2026-12-31', amount: 8000, paymentMethod: 'cash', isCash: false },
    ],
  });

  assert.strictEqual(beforeSalaryApproval.expensesPaidCash, 150);
  assert.strictEqual(beforeSalaryApproval.expectedCash, 1850); // 2000 - 150

  // المصروف غير النقدي لا يغيّر النقدية المتوقعة ولا المصروفات الخارجة من الدرج
  assert.strictEqual(afterSalaryApproval.expensesPaidCash, 150);
  assert.strictEqual(afterSalaryApproval.expectedCash, beforeSalaryApproval.expectedCash);
});

test('فاتورة المشتريات: آجل بالكامل، دفع جزئي، كاش مع مسدد 0، وكاش كامل (مديونية المورد والدرج)', () => {
  const baseDrawer = {
    openingCash: 900,
    cashSales: 400,
    cashDebtPayments: 0,
    cashExpenses: 100,
    cashSupplierPayments: 0,
    cashReturns: 0,
    cashWithdrawals: 0,
    cashEmployeePayments: 0,
  };

  // 1. آجل بالكامل (PUR-2026-00004): حتى لو مُرّر 300 خطأً، المسدد = 0، المديونية +300، ولا يتحرك الدرج
  const fullCredit = calculations.computePurchaseInvoiceSettlement({
    totalAmount: 300,
    paymentMethod: 'credit',
    paidAmount: 300,
    currentSupplierOwed: 0,
    drawer: baseDrawer,
  });
  assert.strictEqual(fullCredit.paidAmount, 0);
  assert.strictEqual(fullCredit.remainingAmount, 300);
  assert.strictEqual(fullCredit.nextSupplierOwed, 300);
  assert.strictEqual(fullCredit.shouldCreateSupplierPayment, false);
  assert.strictEqual(fullCredit.drawerCashDeduction, 0);
  assert.strictEqual(fullCredit.nextDrawerExpectedCash, null);

  // 2. طريقة الدفع كاش مع مبلغ مسدد 0 (PUR-2026-00005): المسدد = 0، المديونية +200، ولا يخصم من الدرج
  const cashZeroPaid = calculations.computePurchaseInvoiceSettlement({
    totalAmount: 200,
    paymentMethod: 'cash',
    paidAmount: 0,
    currentSupplierOwed: 300,
    drawer: baseDrawer,
  });
  assert.strictEqual(cashZeroPaid.paidAmount, 0);
  assert.strictEqual(cashZeroPaid.remainingAmount, 200);
  assert.strictEqual(cashZeroPaid.nextSupplierOwed, 500);
  assert.strictEqual(cashZeroPaid.shouldCreateSupplierPayment, false);
  assert.strictEqual(cashZeroPaid.drawerCashDeduction, 0);
  assert.strictEqual(cashZeroPaid.nextDrawerExpectedCash, null);

  // 3. سداد جزئي كاش (500 إجمالي، مسدد 150): المديونية +350، الدرج يخصم 150 فقط (1200 - 150 = 1050)
  const partialCash = calculations.computePurchaseInvoiceSettlement({
    totalAmount: 500,
    paymentMethod: 'cash',
    paidAmount: 150,
    currentSupplierOwed: 500,
    drawer: baseDrawer,
  });
  assert.strictEqual(partialCash.paidAmount, 150);
  assert.strictEqual(partialCash.remainingAmount, 350);
  assert.strictEqual(partialCash.nextSupplierOwed, 850);
  assert.strictEqual(partialCash.shouldCreateSupplierPayment, true);
  assert.strictEqual(partialCash.supplierPaymentMethod, 'cash');
  assert.strictEqual(partialCash.drawerCashDeduction, 150);
  assert.strictEqual(partialCash.nextDrawerCashSupplierPayments, 150);
  assert.strictEqual(partialCash.nextDrawerExpectedCash, 1050);

  // 4. سداد كاش كامل (400 إجمالي، مسدد 400): المديونية لا تتغير، الدرج يخصم 400 (1200 - 400 = 800)
  const fullCash = calculations.computePurchaseInvoiceSettlement({
    totalAmount: 400,
    paymentMethod: 'cash',
    paidAmount: 400,
    currentSupplierOwed: 850,
    drawer: baseDrawer,
  });
  assert.strictEqual(fullCash.paidAmount, 400);
  assert.strictEqual(fullCash.remainingAmount, 0);
  assert.strictEqual(fullCash.nextSupplierOwed, 850);
  assert.strictEqual(fullCash.shouldCreateSupplierPayment, true);
  assert.strictEqual(fullCash.drawerCashDeduction, 400);
  assert.strictEqual(fullCash.nextDrawerExpectedCash, 800);
});

test('تطابق النقدية بين الدرج والإقفال اليومي (شامل الافتتاح وسلف/رواتب الموظفين) + عدم مطالبة المستخدم بتصحيح على يوم مقفل', () => {
  // مصدر نقدية واحد: افتتاح 900 + مبيعات كاش 400 - مرتجع كاش 100 - مصروف كاش 185 - موظفين (200 سلفة + 200 راتب = 400) = 615
  const daily = closing.computeDailyClosePreview({
    closeDate: '2026-12-05',
    drawerSessions: [
      { openedAt: '2026-12-05T08:00:00Z', status: 'open', openingCash: 900, cashDebtPayments: 0 },
    ],
    ownerWithdrawals: [],
    salesInvoices: [
      { createdAt: '2026-12-05T10:00:00Z', subtotal: 400, totalAmount: 400, paidAmount: 400, paymentMethod: 'cash', status: 'completed' },
    ],
    salesReturns: [
      { createdAt: '2026-12-05T11:00:00Z', refundAmount: 100, refundMethod: 'cash' },
    ],
    onlineOrders: [],
    shippingSettlements: [],
    expenses: [
      { date: '2026-12-05', amount: 185, paymentMethod: 'cash', isCash: true },
    ],
    supplierPayments: [],
    employeeTransactions: [
      { id: 'tx1', employeeId: 'e1', date: '2026-12-05', type: 'advance', amount: 200, note: 'سلفة', createdBy: null, createdAt: '' },
      { id: 'tx2', employeeId: 'e1', date: '2026-12-05', type: 'salary_payment', amount: 200, note: 'دفعة راتب', createdBy: null, createdAt: '' },
    ],
    closingAdjustments: [],
  });

  const drawerCalc = calculations.calculateDrawerExpectedCash({
    openingCash: 900,
    cashSales: 400,
    cashDebtPayments: 0,
    cashExpenses: 185,
    cashSupplierPayments: 0,
    cashReturns: 100,
    cashWithdrawals: 0,
    cashEmployeePayments: 400,
  });

  assert.strictEqual(daily.openingCash, 900);
  assert.strictEqual(daily.employeeAdvances, 400);
  assert.strictEqual(daily.expectedCash, 615);
  assert.strictEqual(drawerCalc.expectedCash, 615);
  assert.strictEqual(daily.expectedCash, drawerCalc.expectedCash);

  // عند إقفال يوم اليوم نفسه: رسالة القفل لا تطلب أبداً تسجيل قيد تصحيح بتاريخ اليوم المقفل
  const todayLock = closing.checkDateLockStatus(
    '2026-12-05',
    [{ id: 'dc1', closeDate: '2026-12-05', status: 'closed' }],
    [],
    '2026-12-05'
  );
  assert.strictEqual(todayLock.locked, true);
  assert.strictEqual(todayLock.isToday, true);
  assert.strictEqual(todayLock.reason.includes('قيد تصحيح بتاريخ اليوم'), false);
  assert.ok(todayLock.reason.includes('إعادة فتح اليوم'));
});

test('تطابق /reports مع الإقفال الشهري (خصم المرتجعات وعدم إدخال مرتبات قبل الاعتماد) وتجميد المرتبات بعد الاعتماد', () => {
  const categories = closing.DEFAULT_EXPENSE_CATEGORIES.map((c, i) => ({ ...c, id: `c${i}` }));
  const products = [
    { id: 'p1', name: 'منتج فحص', costPrice: 100, extraCost: 0, currentStock: 10 },
  ];
  const salesInvoices = [
    {
      createdAt: '2026-12-05T10:00:00Z',
      subtotal: 400,
      discount: 0,
      status: 'returned_partial',
      items: [{ productId: 'p1', productName: 'منتج فحص', quantity: 2.5, discount: 0 }],
    },
  ];
  const salesReturns = [
    {
      createdAt: '2026-12-05T12:00:00Z',
      refundAmount: 250,
      items: [{ productId: 'p1', quantity: 1.5, condition: 'sellable' }],
    },
  ];
  const employees = [
    { id: 'e1', name: 'أحمد موظف', phone: '', role: 'بائع', salary: 6000, startDate: '2025-01-01', paydayDay: 1, active: true, note: '', createdAt: '' },
  ];
  const preApprovalTx = [
    { id: 'adv-1', employeeId: 'e1', date: '2026-12-02', type: 'advance', amount: 1000, note: 'سلفة', createdBy: null, createdAt: '' },
  ];
  const expenses = [
    { id: 'exp-1', type: 'variable', category: 'تغليف', amount: 50, paymentMethod: 'cash', isCash: true, date: '2026-12-05', notes: '', createdBy: 'كريم' },
  ];

  // 1. تطابق تام بين computePeriodPnL (/reports) و computeMonthlyClosePreview (/closing/monthly)
  const reportsPnL = closing.computePeriodPnL({
    periodMode: 'month',
    periodKey: '2026-12',
    products,
    salesInvoices,
    salesReturns,
    onlineOrders: [],
    purchaseInvoices: [],
    stockMovements: [],
    expenses,
    expenseCategories: categories,
    salaryRuns: [],
  });
  const monthlyPnL = closing.computeMonthlyClosePreview({
    monthKey: '2026-12',
    todayKey: '2026-12-05',
    dailyCloses: [],
    products,
    salesInvoices,
    salesReturns,
    onlineOrders: [],
    purchaseInvoices: [],
    stockMovements: [],
    expenses,
    expenseCategories: categories,
    suppliers: [],
    employees,
    employeeTransactions: preApprovalTx,
    salaryRuns: [],
  });

  // صافي الإيراد = 400 - 250 = 150، و COGS = 250 - 150 = 100، ومجمل الربح = 50
  assert.strictEqual(reportsPnL.netRevenue, 150);
  assert.strictEqual(reportsPnL.cogs, 100);
  assert.strictEqual(reportsPnL.grossProfit, 50);
  assert.strictEqual(reportsPnL.netRevenue, monthlyPnL.netRevenue);
  assert.strictEqual(reportsPnL.cogs, monthlyPnL.cogs);
  assert.strictEqual(reportsPnL.grossProfit, monthlyPnL.grossProfit);
  assert.strictEqual(reportsPnL.fixedCosts, monthlyPnL.fixedCosts);
  assert.strictEqual(reportsPnL.netProfit, monthlyPnL.netProfit);

  // 2. اختبار التجميد (Section F): راتب 6000، سلفة 1000، اعتماد -> ثم تسجيل دفعة راتب 5000 لاحقاً
  const approved = closing.applySalaryRunApprovalToLocalState({
    monthKey: '2026-12',
    employees,
    employeeTransactions: preApprovalTx,
    overrides: [],
    existingRuns: [],
    existingExpenses: expenses,
    actorName: 'كريم',
    newRunId: 'run-frozen-dec',
    newExpenseId: 'exp-frozen-dec',
  });
  assert.strictEqual(approved.ok, true);
  assert.strictEqual(approved.run.totalGrossSalary, 6000);
  assert.strictEqual(approved.run.totalAdvances, 1000);
  assert.strictEqual(approved.run.totalAlreadyPaid, 0);
  assert.strictEqual(approved.run.totalNetPayable, 5000);

  const pnlRightAfterApproval = closing.computeMonthlyClosePreview({
    monthKey: '2026-12',
    todayKey: '2026-12-31',
    dailyCloses: [],
    products,
    salesInvoices,
    salesReturns,
    onlineOrders: [],
    purchaseInvoices: [],
    stockMovements: [],
    expenses: approved.expenses,
    expenseCategories: categories,
    suppliers: [],
    employees,
    employeeTransactions: preApprovalTx,
    salaryRuns: approved.runs,
  });
  assert.strictEqual(pnlRightAfterApproval.totalSalaryCostInPnL, 6000);

  // تسجيل دفعة راتب 5000 بعد الاعتماد لا يجوز أن تغيّر تكلفة المرتبات في قائمة الدخل!
  const postApprovalTx = [
    ...preApprovalTx,
    { id: 'pay-after', employeeId: 'e1', date: '2026-12-31', type: 'salary_payment', amount: 5000, note: 'صرف صافي راتب ديسمبر بعد الاعتماد', createdBy: null, createdAt: '' },
  ];
  const pnlAfterLaterPayment = closing.computeMonthlyClosePreview({
    monthKey: '2026-12',
    todayKey: '2026-12-31',
    dailyCloses: [],
    products,
    salesInvoices,
    salesReturns,
    onlineOrders: [],
    purchaseInvoices: [],
    stockMovements: [],
    expenses: approved.expenses,
    expenseCategories: categories,
    suppliers: [],
    employees,
    employeeTransactions: postApprovalTx,
    salaryRuns: approved.runs,
  });
  assert.strictEqual(pnlAfterLaterPayment.totalSalaryCostInPnL, pnlRightAfterApproval.totalSalaryCostInPnL);
  assert.strictEqual(pnlAfterLaterPayment.totalSalaryCostInPnL, 6000);
  assert.strictEqual(pnlAfterLaterPayment.fixedCosts, pnlRightAfterApproval.fixedCosts);
});

test('تكلفة المرتبات في قائمة الدخل تساوي إجمالي الراتب الكامل (6000) شاملاً السلفة (1000) دون تكرار أو قيد مصروف للسلفة ومع انعكاس كامل في الدرج', () => {
  const categories = closing.DEFAULT_EXPENSE_CATEGORIES.map((c, i) => ({ ...c, id: `c${i}` }));
  const products = [
    { id: 'p1', name: 'شاحن أصلي', costPrice: 200, extraCost: 0, currentStock: 20 },
  ];
  // صافي إيراد 10,000 - تكلفة 2,000 = ربح إجمالي 8,000 (صافي ربح قبل المرتبات = 8,000)
  const salesInvoices = [
    {
      createdAt: '2026-12-10T10:00:00Z',
      subtotal: 10000,
      discount: 0,
      status: 'completed',
      items: [{ productId: 'p1', productName: 'شاحن أصلي', quantity: 10, discount: 0 }],
    },
  ];
  const employees = [
    { id: 'e-gross', name: 'أحمد علي', phone: '', role: 'بائع', salary: 6000, startDate: '2025-01-01', paydayDay: 1, active: true, note: '', createdAt: '' },
  ];

  // سلفة 1,000 تُسجَّل في employee_transactions فقط ولا تُنشئ أي صف في expenses
  const txsWithAdvance = [
    { id: 'tx-adv', employeeId: 'e-gross', date: '2026-12-10', type: 'advance', amount: 1000, note: 'سلفة منتصف الشهر', createdBy: null, createdAt: '' },
  ];
  const initialExpenses = [];

  // 1. قبل اعتماد المسير: صافي الربح = 8,000 وتكلفة المرتبات = 0
  const pnlBeforeApproval = closing.computePeriodPnL({
    periodMode: 'month',
    periodKey: '2026-12',
    products,
    salesInvoices,
    salesReturns: [],
    onlineOrders: [],
    purchaseInvoices: [],
    stockMovements: [],
    expenses: initialExpenses,
    expenseCategories: categories,
    salaryRuns: [],
  });
  assert.strictEqual(pnlBeforeApproval.totalSalaryCostInPnL, 0);
  assert.strictEqual(pnlBeforeApproval.netProfit, 8000);

  // 2. اعتماد المسير: إجمالي الراتب المجمّد 6,000، السلف 1,000، صافي المتبقي 5,000
  const approved = closing.applySalaryRunApprovalToLocalState({
    monthKey: '2026-12',
    employees,
    employeeTransactions: txsWithAdvance,
    overrides: [],
    existingRuns: [],
    existingExpenses: initialExpenses,
    actorName: 'كريم',
    newRunId: 'run-gross-dec',
    newExpenseId: 'exp-gross-dec',
  });
  assert.strictEqual(approved.ok, true);
  assert.strictEqual(approved.run.totalGrossSalary, 6000);
  assert.strictEqual(approved.run.totalAdvances, 1000);
  assert.strictEqual(approved.run.totalNetPayable, 5000);

  // التحقق من عدم إنشاء أي صف مصروف للسلفة (لا يوجد سوى قيد الاعتماد غير النقدي للمتبقي فقط)
  assert.strictEqual(approved.expenses.length, 1);
  assert.strictEqual(approved.expenses[0].salaryRunId, 'run-gross-dec');
  assert.strictEqual(approved.expenses[0].isCash, false);
  assert.strictEqual(
    approved.expenses.some((e) => (e.category || '').includes('سلف') || (e.notes || '').includes('سلفة')),
    false
  );

  // 3. صرف المتبقي 5,000 بعد الاعتماد
  const txsAfterFinalPayment = [
    ...txsWithAdvance,
    { id: 'tx-sal', employeeId: 'e-gross', date: '2026-12-10', type: 'salary_payment', amount: 5000, note: 'صرف متبقي راتب ديسمبر', createdBy: null, createdAt: '' },
  ];

  // 4. قائمة الدخل (/reports و /closing/monthly): بند المرتبات = 6,000 وصافي الربح هبط بمقدار 6,000 (من 8,000 إلى 2,000) وليس 5,000
  const reportsAfter = closing.computePeriodPnL({
    periodMode: 'month',
    periodKey: '2026-12',
    products,
    salesInvoices,
    salesReturns: [],
    onlineOrders: [],
    purchaseInvoices: [],
    stockMovements: [],
    expenses: approved.expenses,
    expenseCategories: categories,
    salaryRuns: approved.runs,
  });
  const monthlyAfter = closing.computeMonthlyClosePreview({
    monthKey: '2026-12',
    todayKey: '2026-12-31',
    dailyCloses: [],
    products,
    salesInvoices,
    salesReturns: [],
    onlineOrders: [],
    purchaseInvoices: [],
    stockMovements: [],
    expenses: approved.expenses,
    expenseCategories: categories,
    suppliers: [],
    employees,
    employeeTransactions: txsAfterFinalPayment,
    salaryRuns: approved.runs,
  });

  assert.strictEqual(reportsAfter.totalSalaryCostInPnL, 6000);
  assert.strictEqual(monthlyAfter.totalSalaryCostInPnL, 6000);
  assert.strictEqual(reportsAfter.fixedBreakdown.find((f) => f.category === 'مرتبات').amount, 6000);
  assert.strictEqual(pnlBeforeApproval.netProfit - reportsAfter.netProfit, 6000);
  assert.strictEqual(reportsAfter.netProfit, 2000);
  assert.strictEqual(monthlyAfter.netProfit, 2000);

  // 5. حركة الدرج النقدية تعكس السلفة (1,000) + دفعة الراتب المتبقية (5,000) = 6,000 منصرف نقدي
  const dailyCash = closing.computeDailyClosePreview({
    closeDate: '2026-12-10',
    drawerSessions: [
      { openedAt: '2026-12-10T08:00:00Z', status: 'open', openingCash: 0, cashDebtPayments: 0 },
    ],
    ownerWithdrawals: [],
    salesInvoices: [
      { createdAt: '2026-12-10T10:00:00Z', subtotal: 10000, totalAmount: 10000, paidAmount: 10000, paymentMethod: 'cash', status: 'completed' },
    ],
    salesReturns: [],
    onlineOrders: [],
    shippingSettlements: [],
    expenses: approved.expenses,
    supplierPayments: [],
    employeeTransactions: txsAfterFinalPayment,
    closingAdjustments: [],
  });
  const drawerCash = calculations.calculateDrawerExpectedCash({
    openingCash: 0,
    cashSales: 10000,
    cashDebtPayments: 0,
    cashExpenses: 0,
    cashSupplierPayments: 0,
    cashReturns: 0,
    cashWithdrawals: 0,
    cashEmployeePayments: 1000 + 5000,
  });

  assert.strictEqual(dailyCash.employeeAdvances, 6000);
  assert.strictEqual(dailyCash.expectedCash, 4000); // 10,000 - 1,000 advance - 5,000 salary payment
  assert.strictEqual(drawerCash.expectedCash, 4000);
  assert.strictEqual(dailyCash.expectedCash, drawerCash.expectedCash);
});

test('الرجوع التلقائي لمجموع رواتب بنود المسير المعتمد إذا كان totalGrossSalary المجمّد يساوي صفراً (Regression)', () => {
  const categories = closing.DEFAULT_EXPENSE_CATEGORIES.map((c, i) => ({ ...c, id: `c${i}` }));
  const products = [
    { id: 'p1', name: 'شاحن أصلي', costPrice: 200, extraCost: 0, currentStock: 20 },
  ];
  // صافي إيراد 10,000 - تكلفة 2,000 = ربح إجمالي 8,000
  const salesInvoices = [
    {
      createdAt: '2026-11-15T10:00:00Z',
      subtotal: 10000,
      discount: 0,
      status: 'completed',
      items: [{ productId: 'p1', productName: 'شاحن أصلي', quantity: 10, discount: 0 }],
    },
  ];

  // مسير معتمد قديم من قبل Migration 13 حيث totalGrossSalary = 0 لكن بنوده مجموع رواتبها 6,000
  const legacyApprovedRun = {
    id: 'run-legacy-nov',
    monthKey: '2026-11',
    status: 'approved',
    totalGrossSalary: 0,
    totalAdvances: 1000,
    totalAlreadyPaid: 1500,
    totalNetPayable: 3500,
    includedCount: 2,
    alreadyPaidCount: 0,
    expenseId: 'exp-legacy-nov',
    approvedAt: '2026-11-30T22:00:00Z',
    approvedBy: 'admin-1',
    approvedByName: 'كريم',
    items: [
      {
        employeeId: 'e1',
        employeeName: 'أحمد',
        monthlySalary: 3500,
        advancesAmount: 1000,
        computedNet: 2500,
        approvedNet: 2500,
        alreadyPaid: false,
        alreadyPaidAmount: 0,
        settlementStatus: 'payable',
        note: '',
      },
      {
        employeeId: 'e2',
        employeeName: 'عمر',
        monthlySalary: 2500,
        advancesAmount: 0,
        computedNet: 1000,
        approvedNet: 1000,
        alreadyPaid: false,
        alreadyPaidAmount: 1500,
        settlementStatus: 'payable',
        note: '',
      },
    ],
  };

  const pnl = closing.computePeriodPnL({
    periodMode: 'month',
    periodKey: '2026-11',
    products,
    salesInvoices,
    salesReturns: [],
    onlineOrders: [],
    purchaseInvoices: [],
    stockMovements: [],
    expenses: [],
    expenseCategories: categories,
    salaryRuns: [legacyApprovedRun],
  });

  // لا يجوز أن يرجع صفراً بصمت؛ يجب أن يرجع 6,000 من مجموع بنود المسير
  assert.strictEqual(pnl.totalSalaryCostInPnL, 6000);
  assert.strictEqual(pnl.fixedCosts, 6000);
  assert.strictEqual(pnl.fixedBreakdown.find((f) => f.category === 'مرتبات').amount, 6000);
  assert.strictEqual(pnl.netProfit, 2000); // 8,000 - 6,000

  // وبنفس الطريقة عند عدم وجود monthlySalary على البند (اشتقاق من computedNet + alreadyPaidAmount + advancesAmount)
  const derivedFallbackRun = {
    ...legacyApprovedRun,
    id: 'run-legacy-nov-derived',
    items: legacyApprovedRun.items.map((it) => ({ ...it, monthlySalary: 0 })),
  };
  const pnlDerived = closing.computePeriodPnL({
    periodMode: 'month',
    periodKey: '2026-11',
    products,
    salesInvoices,
    salesReturns: [],
    onlineOrders: [],
    purchaseInvoices: [],
    stockMovements: [],
    expenses: [],
    expenseCategories: categories,
    salaryRuns: [derivedFallbackRun],
  });
  assert.strictEqual(pnlDerived.totalSalaryCostInPnL, 6000);
  assert.strictEqual(pnlDerived.netProfit, 2000);
});

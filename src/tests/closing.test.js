const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function loadTsModule(relPath) {
  const fullPath = path.join(process.cwd(), relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const fn = new Function('require', 'module', 'exports', transpiled.outputText);
  fn(require, mod, mod.exports);
  return mod.exports;
}

const closing = loadTsModule('src/lib/closing.ts');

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
  assert.strictEqual(validRes.expense.amount, 7000);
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

  // 2. قبل الاعتماد: تحذير no_salary ظاهر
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

  // 3. الاعتماد الأول: يكتب مصروف «مرتبات» غير نقدي واحد فقط بالمتبقي المستحق (8000)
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
  assert.strictEqual(firstApprove.expense.amount, 8000);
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
  assert.strictEqual(editedApprove.expense.amount, 7500); // 4000 + 3500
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

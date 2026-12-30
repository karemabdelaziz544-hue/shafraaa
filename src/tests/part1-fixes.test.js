const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function loadTsModule(relPath, mocks = {}) {
  const fullPath = path.resolve(__dirname, '..', relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: fullPath,
  });

  const mod = { exports: {} };
  const customRequire = (req) => {
    if (mocks[req]) return mocks[req];
    if (req === '@/lib/timezone' || req === './timezone') return loadTsModule('lib/timezone.ts');
    if (req === '@/lib/validation' || req === './validation') return loadTsModule('lib/validation.ts');
    if (req === '@/lib/wallets' || req === './wallets') return loadTsModule('lib/wallets.ts');
    if (req === '@/lib/barcode-generator') {
      return { generateUniqueBarcode: (codes) => `AUTO-${codes.length + 1}` };
    }
    return require(req);
  };

  const fn = new Function('require', 'module', 'exports', outputText);
  fn(customRequire, mod, mod.exports);
  return mod.exports;
}

const closing = loadTsModule('lib/closing.ts');
const calculations = loadTsModule('lib/calculations.ts');
const validation = loadTsModule('lib/validation.ts');
const rbac = loadTsModule('lib/rbac.ts');
const excelImporter = loadTsModule('lib/excel-importer.ts');

test('1) اعتماد المرتبات يرحل إجمالي الراتب (Gross) كـ non_cash / isCash=false ولا يمس الإقفال اليومي', () => {
  const employees = [
    { id: 'emp-1', name: 'علي', phone: '01011112222', role: 'كاشير', salary: 3000, startDate: '2026-01-01', paydayDay: 1, active: true, note: '', createdAt: '' },
  ];
  const txs = [
    { id: 'adv-1', employeeId: 'emp-1', date: '2026-12-06', type: 'advance', amount: 200, note: 'سلفة', createdBy: null, createdAt: '' },
    { id: 'sp-1', employeeId: 'emp-1', date: '2026-12-10', type: 'salary_payment', amount: 300, note: 'دفعة', createdBy: null, createdAt: '' },
  ];

  const approved = closing.applySalaryRunApprovalToLocalState({
    monthKey: '2026-12',
    employees,
    employeeTransactions: txs,
    overrides: [],
    existingRuns: [],
    existingExpenses: [],
    actorName: 'كريم',
    newRunId: 'run-2026-12',
    newExpenseId: 'exp-2026-12',
  });

  assert.strictEqual(approved.ok, true);
  assert.strictEqual(approved.run.totalGrossSalary, 3000);
  assert.strictEqual(approved.run.totalNetPayable, 2500);
  assert.strictEqual(approved.expense.amount, 3000);
  assert.strictEqual(approved.expense.paymentMethod, 'non_cash');
  assert.strictEqual(approved.expense.isCash, false);
  assert.strictEqual(approved.expense.date, '2026-12-31');

  // لا يجوز أن يخصم الإقفال اليومي لـ 2026-12-31 قيد المرتبات غير النقدي من الدرج
  const daily = closing.computeDailyClosePreview({
    closeDate: '2026-12-31',
    openingCash: 1000,
    salesInvoices: [],
    salesReturns: [],
    customerPayments: [],
    onlineOrders: [],
    shippingSettlements: [],
    expenses: approved.expenses,
    supplierPayments: [],
    ownerWithdrawals: [],
    employeeTransactions: [],
    closingAdjustments: [],
  });
  assert.strictEqual(daily.expensesPaidCash, 0);
  assert.strictEqual(daily.expectedCash, 1000);
});

test('2) قائمة الدخل الشهرية والسنوية تفلتر المصروفات والمسير بتاريخ المصروف نفسه (لا تسرب بين 2026-12 و 2027-01)', () => {
  const categories = closing.DEFAULT_EXPENSE_CATEGORIES.map((c, i) => ({ ...c, id: `c${i}` }));

  const runs = [
    {
      id: 'run-dec',
      monthKey: '2026-12',
      status: 'approved',
      totalGrossSalary: 2500,
      totalAdvances: 0,
      totalAlreadyPaid: 0,
      totalNetPayable: 2500,
      includedCount: 1,
      alreadyPaidCount: 0,
      expenseId: 'exp-sal-dec',
      approvedAt: '2026-12-31T10:00:00Z',
      approvedBy: 'u1',
      approvedByName: 'كريم',
      items: [{ id: 'i1', employeeId: 'e1', employeeName: 'علي', monthlySalary: 2500, advancesAmount: 0, alreadyPaidAmount: 0, computedNet: 2500, approvedNet: 2500, alreadyPaid: false, settlementStatus: 'payable', note: '' }],
    },
    {
      id: 'run-jan',
      monthKey: '2027-01',
      status: 'approved',
      totalGrossSalary: 3000,
      totalAdvances: 0,
      totalAlreadyPaid: 0,
      totalNetPayable: 3000,
      includedCount: 1,
      alreadyPaidCount: 0,
      expenseId: 'exp-sal-jan',
      approvedAt: '2027-01-31T10:00:00Z',
      approvedBy: 'u1',
      approvedByName: 'كريم',
      items: [{ id: 'i2', employeeId: 'e1', employeeName: 'علي', monthlySalary: 3000, advancesAmount: 0, alreadyPaidAmount: 0, computedNet: 3000, approvedNet: 3000, alreadyPaid: false, settlementStatus: 'payable', note: '' }],
    },
  ];

  const expenses = [
    { id: 'exp-rent', type: 'fixed', category: 'إيجار', amount: 300, paymentMethod: 'cash', isCash: true, date: '2026-12-06', notes: '', createdBy: 'كريم' },
    { id: 'exp-var', type: 'variable', category: 'توصيل', amount: 100, paymentMethod: 'cash', isCash: true, date: '2026-12-06', notes: '', createdBy: 'كريم' },
    { id: 'exp-sal-dec', type: 'fixed', category: 'مرتبات', amount: 2500, paymentMethod: 'non_cash', isCash: false, date: '2026-12-31', notes: '', createdBy: 'كريم', salaryRunId: 'run-dec', salaryRunMonth: '2026-12' },
    { id: 'exp-sal-jan', type: 'fixed', category: 'مرتبات', amount: 3000, paymentMethod: 'non_cash', isCash: false, date: '2027-01-31', notes: '', createdBy: 'كريم', salaryRunId: 'run-jan', salaryRunMonth: '2027-01' },
  ];

  const salesInvoices = [
    {
      id: 'inv-1',
      status: 'completed',
      subtotal: 1000,
      discount: 0,
      totalAmount: 1000,
      createdAt: '2026-12-06T12:00:00Z',
      items: [{ productId: 'p1', productName: 'منتج', quantity: 1, unitPrice: 1000, unitCost: 550, lineTotal: 1000 }],
    },
  ];

  const decPnL = closing.computePeriodPnL({
    periodMode: 'month',
    periodKey: '2026-12',
    products: [{ id: 'p1', name: 'منتج', costPrice: 550, extraCost: 0 }],
    salesInvoices,
    salesReturns: [],
    onlineOrders: [],
    purchaseInvoices: [],
    stockMovements: [],
    expenses,
    expenseCategories: categories,
    salaryRuns: runs,
  });

  // 2026-12: مجمل ربح 450، متغيرة 100، ثابتة 300 + 2500 = 2800 (لا تتضمن 3000 الخاصة بـ 2027-01)
  assert.strictEqual(decPnL.grossProfit, 450);
  assert.strictEqual(decPnL.variableCosts, 100);
  assert.strictEqual(decPnL.fixedCosts, 2800);
  assert.strictEqual(decPnL.netProfit, -2450);

  const year2026PnL = closing.computePeriodPnL({
    periodMode: 'year',
    periodKey: '2026',
    products: [{ id: 'p1', name: 'منتج', costPrice: 550, extraCost: 0 }],
    salesInvoices,
    salesReturns: [],
    onlineOrders: [],
    purchaseInvoices: [],
    stockMovements: [],
    expenses,
    expenseCategories: categories,
    salaryRuns: runs,
  });
  assert.strictEqual(year2026PnL.fixedCosts, 2800);
  assert.strictEqual(year2026PnL.netProfit, -2450);

  const jan2027PnL = closing.computePeriodPnL({
    periodMode: 'month',
    periodKey: '2027-01',
    products: [],
    salesInvoices: [],
    salesReturns: [],
    onlineOrders: [],
    purchaseInvoices: [],
    stockMovements: [],
    expenses,
    expenseCategories: categories,
    salaryRuns: runs,
  });
  assert.strictEqual(jan2027PnL.fixedCosts, 3000);
});

test('3) استيراد Excel يتحقق من تكرار الباركود ووصف القالب يذكر الأعمدة التسعة والحفظ لكل صف على حدة', () => {
  const importPageSrc = fs.readFileSync(
    path.resolve(__dirname, '../app/import/page.tsx'),
    'utf8'
  );
  const storeSrc = fs.readFileSync(
    path.resolve(__dirname, '../lib/store/shop-store.tsx'),
    'utf8'
  );

  // وصف قالب الأصناف يشمل الأعمدة التسعة الفعلية
  assert.ok(importPageSrc.includes('9 أعمدة'));
  assert.ok(importPageSrc.includes('مصاريف إضافية'));
  assert.ok(importPageSrc.includes('حد الطلب'));

  // اختبار فعلي لدالة فحص بيانات الإكسيل: باركود مكرر ضد المخزن + مكرر داخل الملف + صف سليم
  const valRes = excelImporter.validateAndProcessRows(
    [
      { 'اسم الصنف': 'منتج قديم مكرر', 'الباركود': 'BC-EXISTING', 'سعر التكلفة': 100, 'سعر البيع': 150 },
      { 'اسم الصنف': 'منتج جديد 1', 'الباركود': 'BC-NEW-1', 'سعر التكلفة': 50, 'سعر البيع': 90 },
      { 'اسم الصنف': 'منتج جديد 2 مكرر', 'الباركود': 'BC-NEW-1', 'سعر التكلفة': 60, 'سعر البيع': 100 },
    ],
    'products',
    {},
    { existingBarcodes: ['BC-EXISTING'] }
  );
  assert.strictEqual(valRes.validCount, 1);
  assert.strictEqual(valRes.invalidCount, 2);
  assert.ok(valRes.rows[0].errors.some((e) => e.includes('مستخدم بالفعل')));
  assert.ok(valRes.rows[2].errors.some((e) => e.includes('مكرر في صف سابق')));

  // الحفظ لكل صف على حدة حتى تُحفظ الصفوف السليمة عند فشل صف آخر
  assert.ok(storeSrc.includes('skippedReasons'));
  assert.ok(storeSrc.includes('importedCount'));
});

test('4) حظر البيع الآجل أو الدفعة الجزئية بدون عميل في الواجهة والمتجر وقاعدة البيانات', () => {
  const posSrc = fs.readFileSync(path.resolve(__dirname, '../app/sales/new/page.tsx'), 'utf8');
  const storeSrc = fs.readFileSync(path.resolve(__dirname, '../lib/store/shop-store.tsx'), 'utf8');
  const mig16 = fs.readFileSync(
    path.resolve(__dirname, '../../supabase/migrations/20261206_000016_part1_integrity_and_guards.sql'),
    'utf8'
  );

  assert.ok(posSrc.includes("(paymentMethod === 'credit' || remainingDebt > 0) && !selectedCustomerId"));
  assert.ok(storeSrc.includes('يجب اختيار عميل مسجل قبل إتمام بيع آجل أو سداد جزئي يترتب عليه متبقي دين'));
  assert.ok(mig16.includes('trg_block_anonymous_sale_debt'));
});

test('5) مسحوبات المالك: سقف النقدية المتاحة + التعديل والحذف + حماية Migration 16 و RLS', () => {
  const withdrawalsSrc = fs.readFileSync(path.resolve(__dirname, '../app/withdrawals/page.tsx'), 'utf8');
  const storeSrc = fs.readFileSync(path.resolve(__dirname, '../lib/store/shop-store.tsx'), 'utf8');
  const mig16 = fs.readFileSync(
    path.resolve(__dirname, '../../supabase/migrations/20261206_000016_part1_integrity_and_guards.sql'),
    'utf8'
  );

  assert.ok(withdrawalsSrc.includes('updateOwnerWithdrawal'));
  assert.ok(withdrawalsSrc.includes('deleteOwnerWithdrawal'));
  assert.ok(storeSrc.includes('computeAvailableDrawerCashForDate'));
  assert.ok(mig16.includes('trg_enforce_withdrawal_cash_cap'));
  assert.ok(mig16.includes('RBAC update owner_withdrawals'));
});

test('6) النسخة الاحتياطية الكاملة (JSON) تشمل المستخدمين والأدوار والصلاحيات وإعدادات المتجر والإقفالات', () => {
  const backupRouteSrc = fs.readFileSync(
    path.resolve(__dirname, '../app/api/settings/backup/route.ts'),
    'utf8'
  );
  for (const tbl of [
    "'profiles'",
    "'roles'",
    "'role_permissions'",
    "'user_permission_overrides'",
    "'store_settings'",
    "'delivery_governorates'",
    "'store_product_settings'",
    "'online_orders'",
    "'monthly_salary_runs'",
    "'daily_closes'",
    "'monthly_closes'",
    "'audit_logs'",
  ]) {
    assert.ok(backupRouteSrc.includes(tbl), `جدول ${tbl} يجب أن يكون ضمن النسخة الاحتياطية الكاملة`);
  }
});

test('7) كشف حساب المورد بترتيب زمني تصاعدي ورصيد تراكمي صحيح يطابق الرصيد المستحق (300 لا -200)', () => {
  const statement = calculations.buildSupplierStatement({
    supplierId: 'sup-1',
    currentOwedBalance: 300,
    purchaseInvoices: [
      { id: 'pur-1', supplierId: 'sup-1', invoiceNumber: 'PUR-001', totalAmount: 500, paymentMethod: 'credit', createdAt: '2026-12-06T10:00:00Z' },
    ],
    supplierPayments: [
      { id: 'pay-1', supplierId: 'sup-1', amount: 200, paymentMethod: 'cash', paymentDate: '2026-12-06', createdAt: '2026-12-06T12:00:00Z', notes: 'دفعة أولى' },
    ],
  });

  // الترتيب: الفاتورة (+500 → رصيد 500) ثم السداد (-200 → رصيد 300)
  assert.strictEqual(statement.entries.length, 2);
  assert.strictEqual(statement.entries[0].type, 'INVOICE');
  assert.strictEqual(statement.entries[0].runningBalance, 500);
  assert.strictEqual(statement.entries[1].type, 'PAYMENT');
  assert.strictEqual(statement.entries[1].runningBalance, 300);
  assert.strictEqual(statement.closingBalance, 300);

  // حالة وجود رصيد افتتاحي قديم (100) + فاتورة (500) - سداد (200) = 400
  const withOpening = calculations.buildSupplierStatement({
    supplierId: 'sup-2',
    currentOwedBalance: 400,
    purchaseInvoices: [
      { id: 'pur-2', supplierId: 'sup-2', invoiceNumber: 'PUR-002', totalAmount: 500, paymentMethod: 'credit', createdAt: '2026-12-06T10:00:00Z' },
    ],
    supplierPayments: [
      { id: 'pay-2', supplierId: 'sup-2', amount: 200, paymentMethod: 'cash', paymentDate: '2026-12-06', createdAt: '2026-12-06T12:00:00Z', notes: '' },
    ],
  });
  assert.strictEqual(withOpening.openingBalance, 100);
  assert.strictEqual(withOpening.entries[0].type, 'OPENING');
  assert.strictEqual(withOpening.entries[0].runningBalance, 100);
  assert.strictEqual(withOpening.entries[withOpening.entries.length - 1].runningBalance, 400);
});

test('8 & 9 & 10) التحقق العربي من الأرقام المتطرفة وحدود الحقول والهواتف ومنع "abc" واكتشاف التكرار', () => {
  // رقم خارج نطاق NUMERIC(12,2) يظهر رسالة عربية تذكر اسم الحقل
  const overflow = validation.validateNumberField('999999999999', 'سقف الائتمان', {
    min: 0,
    max: validation.MAX_SAFE_MONEY,
  });
  assert.strictEqual(overflow.valid, false);
  assert.ok(overflow.error.includes('سقف الائتمان'));

  // سعر البيع = 0 مرفوض مع رسالة عربية واضحة
  const zeroSale = validation.validateNumberField('0', 'سعر البيع للجمهور', {
    required: true,
    min: 0.01,
    strictlyPositive: true,
  });
  assert.strictEqual(zeroSale.valid, false);
  assert.ok(zeroSale.error.includes('سعر البيع للجمهور'));

  // الهاتف النصي "abc" مرفوض، والهاتف المصري السليم مقبول
  assert.strictEqual(validation.validatePhone('abc').valid, false);
  assert.strictEqual(validation.validatePhone('01012345678').valid, true);
  assert.strictEqual(validation.validatePhone('٠١٠١٢٣٤٥٦٧٨').normalized, '01012345678');

  // كشف تكرار رقم الهاتف
  const dup = validation.findDuplicatePhone('010-1234-5678', [
    { id: 'c1', name: 'عميل 1', phone: '01012345678' },
  ]);
  assert.strictEqual(dup?.id, 'c1');

  // ترجمة رسائل HTML5 للعربية
  const msgRequired = validation.getArabicValidationMessage({
    validity: { valueMissing: true },
  });
  assert.ok(!/[A-Za-z]/.test(msgRequired));
  assert.ok(msgRequired.includes('يرجى'));
});

test('11 & 12) صلاحية تعديل سعر البيع والخصم ومنع السعر <= 0 + مسار /pos يعيد التوجيه إلى /sales/new', () => {
  const posPageSrc = fs.readFileSync(path.resolve(__dirname, '../app/pos/page.tsx'), 'utf8');
  const salesNewSrc = fs.readFileSync(path.resolve(__dirname, '../app/sales/new/page.tsx'), 'utf8');
  const mig16 = fs.readFileSync(
    path.resolve(__dirname, '../../supabase/migrations/20261206_000016_part1_integrity_and_guards.sql'),
    'utf8'
  );

  assert.ok(posPageSrc.includes("redirect('/sales/new')"));
  assert.strictEqual(rbac.canAccessRoute('/pos', { 'pos.view': true }), true);
  assert.strictEqual(rbac.canAccessRoute('/pos', { 'pos.view': false }), false);
  assert.ok(salesNewSrc.includes("can('pos.apply_discount')"));
  assert.ok(mig16.includes('trg_enforce_sale_item_price_guard'));
});

test('13 & 14) حماية تجاهل النماذج عند Escape + زر خروج المرتجع + سجل التدقيق لمتجر الأونلاين والاستيراد', () => {
  const dialogSrc = fs.readFileSync(path.resolve(__dirname, '../components/ui/dialog.tsx'), 'utf8');
  const salesPageSrc = fs.readFileSync(path.resolve(__dirname, '../app/sales/page.tsx'), 'utf8');
  const storeSettingsSrc = fs.readFileSync(path.resolve(__dirname, '../app/store-settings/page.tsx'), 'utf8');
  const storeSrc = fs.readFileSync(path.resolve(__dirname, '../lib/store/shop-store.tsx'), 'utf8');

  assert.ok(dialogSrc.includes('هل تريد تجاهل التعديلات والإغلاق'));
  assert.ok(salesPageSrc.includes('إلغاء وتجاهل'));
  assert.ok(storeSettingsSrc.includes('logStoreAudit'));
  assert.ok(storeSettingsSrc.includes("from('audit_logs').insert"));
  assert.ok(storeSrc.includes("'IMPORT'"));
});

test('15) سياسة وردية درج واحدة لكل يوم ميلادي وترحيل رصيد الافتتاح من النقدية المعدودة لليوم السابق', () => {
  const plan = closing.resolveDailyDrawerRollover({
    todayKey: '2026-12-07',
    timeZone: 'Africa/Cairo',
    drawerSessions: [
      {
        id: 'sess-prev',
        openedAt: '2026-12-06T08:00:00Z',
        status: 'open',
        openingCash: 500,
        expectedCash: 750,
        actualCash: null,
      },
    ],
    dailyCloses: [
      {
        closeDate: '2026-12-06',
        status: 'closed',
        countedCash: 740,
      },
    ],
  });

  // يجب إغلاق الوردية القديمة المفتوحة من 2026-12-06، وفتح وردية واحدة لليوم 2026-12-07 برصيد افتتاح 740
  assert.strictEqual(plan.staleOpenSessions.length, 1);
  assert.strictEqual(plan.staleOpenSessions[0].id, 'sess-prev');
  assert.strictEqual(plan.hasTodaySession, false);
  assert.strictEqual(plan.todayOpenSessionId, null);
  assert.strictEqual(plan.suggestedOpeningCash, 740);
  assert.strictEqual(plan.openingCashSource, 'previous_daily_close_counted');

  // لو توجد وردية مفتوحة اليوم بالفعل لا يتم فتح وردية ثانية
  const sameDayPlan = closing.resolveDailyDrawerRollover({
    todayKey: '2026-12-07',
    timeZone: 'Africa/Cairo',
    drawerSessions: [
      {
        id: 'sess-today',
        openedAt: '2026-12-07T07:00:00Z',
        status: 'open',
        openingCash: 740,
        expectedCash: 740,
        actualCash: null,
      },
    ],
    dailyCloses: [{ closeDate: '2026-12-06', status: 'closed', countedCash: 740 }],
  });
  assert.strictEqual(sameDayPlan.hasTodaySession, true);
  assert.strictEqual(sameDayPlan.todayOpenSessionId, 'sess-today');
});

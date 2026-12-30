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
    return require(req);
  };

  const fn = new Function('require', 'module', 'exports', outputText);
  fn(customRequire, mod, mod.exports);
  return mod.exports;
}

const repoRoot = path.resolve(__dirname, '..', '..');
const readRepoFile = (relPath) => fs.readFileSync(path.join(repoRoot, relPath), 'utf8');

const calculations = loadTsModule('lib/calculations.ts');
const closing = loadTsModule('lib/closing.ts');

const migrationSql = readRepoFile('supabase/migrations/20261219_000019_money_and_closing_fixes.sql');
const storeSrc = readRepoFile('src/lib/store/shop-store.tsx');
const dailyClosePageSrc = readRepoFile('src/app/closing/daily/page.tsx');
const settingsPageSrc = readRepoFile('src/app/settings/page.tsx');
const newSalePageSrc = readRepoFile('src/app/sales/new/page.tsx');
const salesPageSrc = readRepoFile('src/app/sales/page.tsx');
const drawerPageSrc = readRepoFile('src/app/drawer/page.tsx');
const inventoryPageSrc = readRepoFile('src/app/inventory/page.tsx');
const suppliersPageSrc = readRepoFile('src/app/suppliers/page.tsx');
const expensesPageSrc = readRepoFile('src/app/expenses/page.tsx');
const employeeDetailPageSrc = readRepoFile('src/app/employees/[id]/page.tsx');

test('1) Defect #1: atomic unique invoice numbering avoids duplicates under concurrency', async () => {
  // Simulate two parallel allocations sharing an in-memory sequence counter
  let lastSeq = 0;
  const existing = ['INV-2026-00001', 'INV-2026-00006'];

  const allocate = async () => {
    const alloc = calculations.computeNextLocalSalesInvoiceNumber(existing, 2026, lastSeq);
    lastSeq = alloc.seq;
    return alloc.invoiceNumber;
  };

  const [invA, invB] = await Promise.all([allocate(), allocate()]);
  assert.strictEqual(invA, 'INV-2026-00007');
  assert.strictEqual(invB, 'INV-2026-00008');
  assert.notStrictEqual(invA, invB);

  // Verify DB migration guarantees uniqueness, atomic counter, deduplication, and grants
  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS public\.shop_invoice_counters/);
  assert.match(migrationSql, /CREATE UNIQUE INDEX IF NOT EXISTS uq_sales_invoices_shop_invoice_number/);
  assert.match(migrationSql, /ON public\.sales_invoices \(shop_id, invoice_number\)/);
  assert.match(migrationSql, /CREATE OR REPLACE FUNCTION public\.next_sales_invoice_number/);
  assert.match(migrationSql, /ON CONFLICT \(shop_id, invoice_year\) DO UPDATE SET/);
  assert.match(migrationSql, /GRANT ALL ON TABLE public\.shop_invoice_counters TO authenticated, service_role;/);
  assert.match(
    migrationSql,
    /GRANT EXECUTE ON FUNCTION public\.next_sales_invoice_number\(UUID, INTEGER\) TO authenticated, service_role;/
  );
  assert.match(migrationSql, /DISABLE TRIGGER trg_lock_closed_sales_invoices/);
  assert.match(migrationSql, /ENABLE TRIGGER trg_lock_closed_sales_invoices/);

  // Verify store calls the atomic RPC in createSaleInvoice
  assert.match(storeSrc, /sb\.rpc\('next_sales_invoice_number'/);
});

test('2) Defect #2: reopened day can be edited/re-closed with audit log and blocks monthly close', () => {
  const preview = closing.computeMonthlyClosePreview({
    monthKey: '2026-12',
    todayKey: '2026-12-02',
    timeZone: 'Africa/Cairo',
    dailyCloses: [
      { closeDate: '2026-12-01', status: 'closed', countedCash: 500 },
      { closeDate: '2026-12-02', status: 'reopened', countedCash: 450 },
    ],
    products: [],
    salesInvoices: [],
    salesReturns: [],
    onlineOrders: [],
    purchaseInvoices: [],
    stockMovements: [],
    expenses: [],
    expenseCategories: [],
    suppliers: [],
    employees: [],
    employeeTransactions: [],
  });

  assert.strictEqual(preview.canClose, false);
  assert.deepStrictEqual(preview.reopenedDays, ['2026-12-02']);
  assert.ok(preview.openDays.includes('2026-12-02'));
  assert.ok(preview.warnings.some((w) => w.severity === 'blocking' && w.title.includes('مُعاد فتحه')));

  // Verify migration allows closing.manage to reopen any closed day and blocks monthly close when reopened days exist
  assert.match(migrationSql, /CREATE OR REPLACE FUNCTION public\.reopen_daily_close/);
  assert.match(migrationSql, /v_role = 'admin' OR public\.has_permission\('closing\.manage'\)/);
  assert.match(migrationSql, /trg_monthly_close_no_reopened_days/);
  assert.match(migrationSql, /أياماً مُعاد فتحها لم يُعد إقفالها بعد/);

  // Verify UI row action buttons and store RECLOSE_DAY audit with old/new values
  assert.ok(dailyClosePageSrc.includes('إعادة فتح وتعديل'));
  assert.ok(dailyClosePageSrc.includes('تعديل وإعادة إقفال'));
  assert.ok(storeSrc.includes("const auditAction = wasReopened ? 'RECLOSE_DAY' : 'CLOSE_DAY'"));
  assert.ok(storeSrc.includes('counted_cash: existing.countedCash'));
  assert.ok(storeSrc.includes('counted_cash: record.countedCash'));
});

test('3) Defect #3: monthly close blocks writes with a clear Arabic message naming the closed period', () => {
  const status = closing.checkDateLockStatus(
    '2026-12-18',
    [],
    [{ monthKey: '2026-12', status: 'closed' }],
    '2026-12-18'
  );
  assert.strictEqual(status.locked, true);
  assert.strictEqual(status.scope, 'monthly');
  assert.ok(status.reason && status.reason.includes('شهر 2026-12'));
  assert.ok(status.reason.includes('الإقفال الشهري'));

  // Verify DB trigger checks is_month_locked first and names the closed month
  assert.match(migrationSql, /IF public\.is_month_locked\(v_shop_id, v_month_key\) THEN/);
  assert.match(migrationSql, /شهر \(%\) مقفل ضمن الإقفال الشهري/);

  // Verify POS screen shows closed-period alert and keeps cart intact on failure
  assert.ok(newSalePageSrc.includes('isDateLocked(getShopTodayDateKey(shopTimezone))'));
  assert.ok(newSalePageSrc.includes('الفترة الحالية مقفلة'));
  assert.ok(newSalePageSrc.includes('role="alert"'));
  assert.ok(newSalePageSrc.includes('errorToast(errMsg)'));

  // Verify modal error banners exist on suppliers & expenses
  assert.ok(suppliersPageSrc.includes('purchaseError'));
  assert.ok(suppliersPageSrc.includes('paymentError'));
  assert.ok(expensesPageSrc.includes('expenseFormError'));
});

test('4) Defect #4: new drawer session allowed after closed day session & negative expected cash warning', () => {
  // Multi-session same day: computeDailyClosePreview takes the newest session's explicit opening cash
  const dayPreview = closing.computeDailyClosePreview({
    closeDate: '2026-12-18',
    timeZone: 'Africa/Cairo',
    drawerSessions: [
      {
        openedAt: '2026-12-18T08:00:00Z',
        status: 'closed',
        openingCash: 0,
        cashDebtPayments: 0,
      },
      {
        openedAt: '2026-12-18T14:00:00Z',
        status: 'open',
        openingCash: 500,
        cashDebtPayments: 0,
      },
    ],
    salesInvoices: [],
    salesReturns: [],
    onlineOrders: [],
    shippingSettlements: [],
    expenses: [],
    supplierPayments: [],
    employeeTransactions: [],
    closingAdjustments: [],
  });
  assert.strictEqual(dayPreview.openingCash, 500);
  assert.strictEqual(dayPreview.expectedCash, 500);

  // Store allows opening a new session even if today has a closed session
  assert.ok(!storeSrc.includes('مسبقاً وإغلاقها (جلسة #'));
  assert.ok(storeSrc.includes('reopenDrawerSession = async (\n    sessionId?: string,\n    openingCashOverride?: number'));
  assert.ok(drawerPageSrc.includes('فتح وردية درج جديدة'));
  assert.ok(drawerPageSrc.includes('النقدية المتوقعة بالدرج سالبة'));

  // Negative expected cash impact check
  const negImpact = calculations.checkNegativeExpectedCashImpact({
    currentExpectedCash: 0,
    cashOutflow: 200,
  });
  assert.strictEqual(negImpact.willBeNegative, true);
  assert.strictEqual(negImpact.projectedExpectedCash, -200);
  assert.strictEqual(negImpact.deficitAmount, 200);
  assert.ok(negImpact.warningMessage && negImpact.warningMessage.includes('-200.00'));

  const okImpact = calculations.checkNegativeExpectedCashImpact({
    currentExpectedCash: 300,
    cashOutflow: 200,
  });
  assert.strictEqual(okImpact.willBeNegative, false);
  assert.strictEqual(okImpact.projectedExpectedCash, 100);
  assert.strictEqual(okImpact.warningMessage, null);

  // Verify every cash outflow UI calls checkNegativeExpectedCashImpact
  assert.ok(suppliersPageSrc.includes('checkNegativeExpectedCashImpact'));
  assert.ok(expensesPageSrc.includes('checkNegativeExpectedCashImpact'));
  assert.ok(salesPageSrc.includes('checkNegativeExpectedCashImpact'));
  assert.ok(employeeDetailPageSrc.includes('checkNegativeExpectedCashImpact'));
});

test('5) Defect #5: closing variance gate blocks huge overage and shortage above threshold without confirmation & reason', () => {
  // Huge overage blocked without reason or confirmation
  const overageNoReason = closing.evaluateClosingVarianceGate({
    cashDifference: 9399769,
    threshold: 100,
    varianceReason: '',
    varianceConfirmed: false,
  });
  assert.strictEqual(overageNoReason.allowed, false);
  assert.strictEqual(overageNoReason.requiresConfirmation, true);
  assert.strictEqual(overageNoReason.direction, 'overage');
  assert.ok(overageNoReason.error.includes('زيادة'));

  const overageNoConfirm = closing.evaluateClosingVarianceGate({
    cashDifference: 9399769,
    threshold: 100,
    varianceReason: 'إيداع نقدي مضاف خطأً أثناء الجرد',
    varianceConfirmed: false,
  });
  assert.strictEqual(overageNoConfirm.allowed, false);

  const overageAllowed = closing.evaluateClosingVarianceGate({
    cashDifference: 9399769,
    threshold: 100,
    varianceReason: 'إيداع نقدي مضاف خطأً أثناء الجرد',
    varianceConfirmed: true,
  });
  assert.strictEqual(overageAllowed.allowed, true);

  // Shortage above threshold blocked without reason + confirmation
  const shortageBlocked = closing.evaluateClosingVarianceGate({
    cashDifference: -500,
    threshold: 100,
    varianceReason: '',
    varianceConfirmed: false,
  });
  assert.strictEqual(shortageBlocked.allowed, false);
  assert.strictEqual(shortageBlocked.direction, 'shortage');
  assert.ok(shortageBlocked.error.includes('عجز'));

  // Within threshold allowed without extra confirmation
  const withinThreshold = closing.evaluateClosingVarianceGate({
    cashDifference: 50,
    threshold: 100,
    varianceReason: '',
    varianceConfirmed: false,
  });
  assert.strictEqual(withinThreshold.allowed, true);
  assert.strictEqual(withinThreshold.requiresConfirmation, false);

  // Verify migration & UI wiring
  assert.match(migrationSql, /ADD COLUMN IF NOT EXISTS closing_variance_threshold NUMERIC\(12,2\)/);
  assert.match(migrationSql, /ADD COLUMN IF NOT EXISTS variance_reason TEXT/);
  assert.match(migrationSql, /ADD COLUMN IF NOT EXISTS variance_confirmed BOOLEAN/);
  assert.ok(settingsPageSrc.includes('updateClosingVarianceThreshold'));
  assert.ok(dailyClosePageSrc.includes('evaluateClosingVarianceGate'));
});

test('6) Defect #6: stocktake starts empty and rejects approval when live balance drifted since session open', () => {
  const drift = calculations.detectStocktakeBalanceDrift(
    [
      { productId: 'p-1', productName: 'لحم بلدي', systemStock: 4, countedStock: 4 },
      { productId: 'p-2', productName: 'كبدة', systemStock: 10, countedStock: 9.5 },
    ],
    new Map([
      ['p-1', 3],
      ['p-2', 10],
    ])
  );
  assert.strictEqual(drift.hasDrift, true);
  assert.strictEqual(drift.driftedItems.length, 1);
  assert.strictEqual(drift.driftedItems[0].productId, 'p-1');
  assert.strictEqual(drift.driftedItems[0].baselineStock, 4);
  assert.strictEqual(drift.driftedItems[0].liveStock, 3);
  assert.strictEqual(drift.driftedItems[0].deltaSinceOpen, -1);

  const noDrift = calculations.detectStocktakeBalanceDrift(
    [{ productId: 'p-1', productName: 'لحم بلدي', systemStock: 4, countedStock: 3.5 }],
    new Map([['p-1', 4]])
  );
  assert.strictEqual(noDrift.hasDrift, false);
  assert.strictEqual(noDrift.driftedItems.length, 0);

  // Verify UI starts physical count inputs empty and store refuses approval on drift
  assert.ok(inventoryPageSrc.includes('setCountItems({});'));
  assert.ok(!inventoryPageSrc.includes('initialCounts[p.id] = p.currentStock'));
  assert.ok(inventoryPageSrc.includes('placeholder="أدخل العدد"'));
  assert.ok(inventoryPageSrc.includes('detectStocktakeBalanceDrift'));
  assert.ok(storeSrc.includes('detectStocktakeBalanceDrift(count.items, liveStockNumbers)'));
  assert.ok(storeSrc.includes('تم رفض اعتماد الجرد لأن رصيد بعض الأصناف تغيّر بعد فتح الجلسة'));
});

test('7) Defect #7: sales log nets returns into invoice gross profit', () => {
  // Full return -> net gross profit MUST be 0.00 (was 180.00)
  const fullReturnInvoice = {
    id: 'inv-full',
    status: 'returned_full',
    grossProfit: 180,
    items: [
      {
        id: 'item-1',
        productId: 'p-1',
        quantity: 2,
        returnedQuantity: 2,
        unitPrice: 150,
        unitCost: 60,
        lineTotal: 300,
      },
    ],
  };
  const fullProfit = calculations.computeNetInvoiceGrossProfit(fullReturnInvoice, [
    {
      invoiceId: 'inv-full',
      refundAmount: 300,
      items: [{ invoiceItemId: 'item-1', productId: 'p-1', quantity: 2, unitCost: 60 }],
    },
  ]);
  assert.strictEqual(fullProfit.originalGrossProfit, 180);
  assert.strictEqual(fullProfit.netGrossProfit, 0);
  assert.strictEqual(fullProfit.hasReturns, true);

  // Partial return -> 1 of 2 returned -> profit halved from 180 to 90
  const partialInvoice = {
    id: 'inv-part',
    status: 'returned_partial',
    grossProfit: 180,
    items: [
      {
        id: 'item-2',
        productId: 'p-1',
        quantity: 2,
        returnedQuantity: 1,
        unitPrice: 150,
        unitCost: 60,
        lineTotal: 300,
      },
    ],
  };
  const partialProfit = calculations.computeNetInvoiceGrossProfit(partialInvoice, [
    {
      invoiceId: 'inv-part',
      refundAmount: 150,
      items: [{ invoiceItemId: 'item-2', productId: 'p-1', quantity: 1, unitCost: 60 }],
    },
  ]);
  assert.strictEqual(partialProfit.originalGrossProfit, 180);
  assert.strictEqual(partialProfit.netGrossProfit, 90);
  assert.strictEqual(partialProfit.hasReturns, true);

  // No returns -> unchanged gross profit
  const normalInvoice = {
    id: 'inv-ok',
    status: 'completed',
    grossProfit: 180,
    items: [
      {
        id: 'item-3',
        productId: 'p-1',
        quantity: 2,
        returnedQuantity: 0,
        unitPrice: 150,
        unitCost: 60,
        lineTotal: 300,
      },
    ],
  };
  const normalProfit = calculations.computeNetInvoiceGrossProfit(normalInvoice, []);
  assert.strictEqual(normalProfit.netGrossProfit, 180);
  assert.strictEqual(normalProfit.hasReturns, false);

  // Verify sales page uses computeNetInvoiceGrossProfit
  assert.ok(salesPageSrc.includes('computeNetInvoiceGrossProfit(inv, salesReturns)'));
  assert.ok(!salesPageSrc.includes('formatCurrency(inv.grossProfit)'));
});

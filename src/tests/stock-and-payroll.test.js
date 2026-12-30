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

const stockLedger = loadTsModule('src/lib/stock-ledger.ts');
const payroll = loadTsModule('src/lib/payroll.ts');

test('حساب ملخص حركات الصنف وروابط المستندات المرجعية (stock-ledger)', () => {
  const movements = [
    {
      id: 'm1',
      productId: 'p1',
      createdAt: '2026-12-01T10:00:00.000Z',
      movementType: 'adjustment',
      quantityDelta: 10,
      unitCost: 100,
      referenceType: 'opening_balance',
      referenceId: 'p1',
      balanceAfter: 10,
      note: 'رصيد أول المدة',
      createdBy: null,
    },
    {
      id: 'm2',
      productId: 'p1',
      createdAt: '2026-12-02T10:00:00.000Z',
      movementType: 'purchase_in',
      quantityDelta: 50,
      unitCost: 95,
      referenceType: 'purchase_invoice',
      referenceId: 'pur-12345678',
      balanceAfter: 60,
      note: 'فاتورة توريد',
      createdBy: null,
    },
    {
      id: 'm3',
      productId: 'p1',
      createdAt: '2026-12-03T12:00:00.000Z',
      movementType: 'sale_out',
      quantityDelta: -12,
      unitCost: 95,
      referenceType: 'sales_invoice',
      referenceId: 'inv-12345678',
      balanceAfter: 48,
      note: 'فاتورة بيع',
      createdBy: null,
    },
    {
      id: 'm4',
      productId: 'p1',
      createdAt: '2026-12-03T15:00:00.000Z',
      movementType: 'return_in',
      quantityDelta: 2,
      unitCost: 95,
      referenceType: 'sales_return',
      referenceId: 'ret-12345678',
      balanceAfter: 50,
      note: 'مرتجع سليم',
      createdBy: null,
    },
    {
      id: 'm5',
      productId: 'p1',
      createdAt: '2026-12-04T09:00:00.000Z',
      movementType: 'damage',
      quantityDelta: -3,
      unitCost: 95,
      referenceType: 'damaged_item',
      referenceId: 'dmg-12345678',
      balanceAfter: 47,
      note: 'هالك',
      createdBy: null,
    },
  ];

  const sum = stockLedger.computeProductStockSummary(47, movements);
  assert.strictEqual(sum.totalIn, 62); // 10 + 50 + 2
  assert.strictEqual(sum.totalReceived, 50); // purchase_in only
  assert.strictEqual(sum.totalSold, 12);
  assert.strictEqual(sum.totalReturned, 2);
  assert.strictEqual(sum.totalDamaged, 3);
  assert.strictEqual(sum.currentStock, 47);
  assert.strictEqual(sum.lastMovementType, 'damage');
  assert.strictEqual(sum.lastMovementAt, '2026-12-04T09:00:00.000Z');

  const purLink = stockLedger.getStockReferenceLink('purchase_invoice', 'pur-12345678');
  assert.strictEqual(purLink.href, '/suppliers?tab=invoices&invoiceId=pur-12345678');
  assert.strictEqual(purLink.label, 'فاتورة توريد #pur-1234');

  const purResolved = stockLedger.getStockReferenceLink('purchase_invoice', 'pur-12345678', {
    purchaseInvoice: (id) =>
      id === 'pur-12345678'
        ? { invoiceNumber: 'PUR-2026-00012', supplierName: 'شركة النور', createdAt: '2026-12-15T10:00:00Z' }
        : null,
  });
  assert.strictEqual(purResolved.href, '/suppliers?tab=invoices&invoiceId=pur-12345678');
  assert.strictEqual(purResolved.label, 'فاتورة توريد PUR-2026-00012 · شركة النور');

  const purUnresolved = stockLedger.getStockReferenceLink('purchase_invoice', 'pur-missing-99', {
    purchaseInvoice: () => null,
  });
  assert.strictEqual(purUnresolved.href, '/suppliers?tab=invoices&invoiceId=pur-missing-99');
  assert.strictEqual(purUnresolved.label, 'فاتورة توريد #pur-miss');

  const saleLink = stockLedger.getStockReferenceLink('sales_invoice', 'inv-12345678');
  assert.strictEqual(saleLink.href, '/sales?invoiceId=inv-12345678');

  const orderLink = stockLedger.getStockReferenceLink('online_order', 'ord-99');
  assert.strictEqual(orderLink.href, '/online-orders?orderId=ord-99');
});

test('حساب كشف الرواتب الشهري وتحذير تحول المتبقي للسالب (payroll)', () => {
  const emp = { id: 'emp-1', salary: 6000 };
  const txs = [
    { id: 't1', employeeId: 'emp-1', date: '2026-12-02', type: 'advance', amount: 1000, note: '', createdBy: null, createdAt: '' },
    { id: 't2', employeeId: 'emp-1', date: '2026-12-03', type: 'expense', amount: 300, note: '', createdBy: null, createdAt: '' },
    { id: 't3', employeeId: 'emp-1', date: '2026-12-04', type: 'bonus', amount: 500, note: '', createdBy: null, createdAt: '' },
    { id: 't4', employeeId: 'emp-1', date: '2026-12-04', type: 'deduction', amount: 200, note: '', createdBy: null, createdAt: '' },
    // حركة من شهر مختلف لا تدخل في شهر 2026-12
    { id: 't5', employeeId: 'emp-1', date: '2026-11-28', type: 'salary_payment', amount: 6000, note: '', createdBy: null, createdAt: '' },
  ];

  const monthly = payroll.computeEmployeeMonthlyPayroll(emp, txs, '2026-12');
  assert.strictEqual(monthly.salary, 6000);
  assert.strictEqual(monthly.advances, 1000);
  assert.strictEqual(monthly.expenses, 300);
  assert.strictEqual(monthly.bonuses, 500);
  assert.strictEqual(monthly.deductions, 200);
  assert.strictEqual(monthly.salaryPayments, 0);
  assert.strictEqual(monthly.totalPaidOut, 1300);
  assert.strictEqual(monthly.remainingDue, 5000);

  // دفع 5000 بالضبط -> لا يصبح سالباً
  const okPay = payroll.projectRemainingDueAfterTransaction(monthly.remainingDue, 'salary_payment', 5000);
  assert.strictEqual(okPay.nextRemainingDue, 0);
  assert.strictEqual(okPay.willBeNegative, false);
  assert.strictEqual(okPay.deficitAmount, 0);

  // دفع 5500 -> يصبح سالباً بمقدار 500 ويجب التحذير
  const negPay = payroll.projectRemainingDueAfterTransaction(monthly.remainingDue, 'salary_payment', 5500);
  assert.strictEqual(negPay.nextRemainingDue, -500);
  assert.strictEqual(negPay.willBeNegative, true);
  assert.strictEqual(negPay.deficitAmount, 500);

  // مكافأة تزيد المستحق
  const bonusProj = payroll.projectRemainingDueAfterTransaction(monthly.remainingDue, 'bonus', 400);
  assert.strictEqual(bonusProj.nextRemainingDue, 5400);
  assert.strictEqual(bonusProj.willBeNegative, false);
});

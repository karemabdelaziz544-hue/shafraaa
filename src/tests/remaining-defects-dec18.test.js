const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const repoRoot = path.resolve(__dirname, '..', '..');
const readRepo = (rel) => fs.readFileSync(path.join(repoRoot, rel), 'utf8');

function createReactHarness() {
  let states = [];
  let refs = [];
  let memos = [];
  let effects = [];
  let stateIdx = 0;
  let refIdx = 0;
  let memoIdx = 0;
  let effectIdx = 0;
  let currentComponent = null;
  let currentProps = {};
  let lastTree = null;

  const ReactMock = {
    Fragment: Symbol.for('react.fragment'),
    createElement(type, props, ...children) {
      const flatChildren = [];
      const pushChild = (c) => {
        if (Array.isArray(c)) {
          for (const item of c) pushChild(item);
        } else if (c !== null && c !== undefined && c !== false && c !== true) {
          flatChildren.push(c);
        }
      };
      pushChild(children);
      return {
        $$typeof: 'mock.element',
        type,
        props: { ...(props || {}), children: flatChildren },
      };
    },
    useState(initial) {
      const idx = stateIdx++;
      if (!(idx in states)) {
        states[idx] = typeof initial === 'function' ? initial() : initial;
      }
      const setState = (updater) => {
        const prev = states[idx];
        states[idx] = typeof updater === 'function' ? updater(prev) : updater;
      };
      return [states[idx], setState];
    },
    useRef(initial) {
      const idx = refIdx++;
      if (!(idx in refs)) refs[idx] = { current: initial };
      return refs[idx];
    },
    useMemo(factory) {
      const idx = memoIdx++;
      memos[idx] = factory();
      return memos[idx];
    },
    useCallback(fn) {
      return fn;
    },
    useEffect(fn) {
      const idx = effectIdx++;
      effects[idx] = fn;
    },
  };

  function expand(node) {
    if (node === null || node === undefined || typeof node === 'boolean') return null;
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(expand).filter((x) => x !== null);
    if (typeof node === 'object' && node.$$typeof === 'mock.element') {
      if (typeof node.type === 'function') return expand(node.type(node.props));
      const children = (node.props.children || []).map(expand).filter((x) => x !== null);
      return { ...node, props: { ...node.props, children } };
    }
    return node;
  }

  function render(Component, props = {}) {
    currentComponent = Component;
    currentProps = props;
    stateIdx = 0;
    refIdx = 0;
    memoIdx = 0;
    effectIdx = 0;
    effects = [];
    lastTree = expand(Component(props));
    for (const eff of effects) {
      if (typeof eff === 'function') eff();
    }
    return lastTree;
  }

  function rerender() {
    return render(currentComponent, currentProps);
  }

  return { ReactMock, render, rerender };
}

function getText(node) {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(getText).join(' ');
  if (typeof node === 'object' && node.props && node.props.children) {
    return getText(node.props.children);
  }
  return '';
}

function normText(node) {
  return getText(node).replace(/\s+/g, ' ').trim();
}

function findAll(node, predicate, out = []) {
  if (!node || typeof node === 'string' || typeof node === 'number') return out;
  if (Array.isArray(node)) {
    for (const item of node) findAll(item, predicate, out);
    return out;
  }
  if (typeof node === 'object' && node.$$typeof === 'mock.element') {
    if (predicate(node)) out.push(node);
    if (node.props && node.props.children) findAll(node.props.children, predicate, out);
  }
  return out;
}

function loadTsModule(relPath, extraMocks = {}) {
  const fullPath = path.resolve(__dirname, '..', relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
    fileName: fullPath,
  });

  const mod = { exports: {} };
  const customRequire = (req) => {
    if (Object.prototype.hasOwnProperty.call(extraMocks, req)) return extraMocks[req];
    if (req.startsWith('@/lib/')) {
      const sub = req.replace(/^@\//, '');
      const tsPath = path.resolve(__dirname, '..', `${sub}.ts`);
      if (fs.existsSync(tsPath)) return loadTsModule(`${sub}.ts`, extraMocks);
    }
    if (req.startsWith('./')) {
      const dir = path.dirname(relPath);
      const joined = path.join(dir, `${req.slice(2)}.ts`);
      if (fs.existsSync(path.resolve(__dirname, '..', joined))) {
        return loadTsModule(joined, extraMocks);
      }
    }
    return require(req);
  };

  const fn = new Function('require', 'module', 'exports', outputText);
  fn(customRequire, mod, mod.exports);
  return mod.exports;
}

function createCommonUiMocks(ReactMock, shopState, overrides = {}) {
  const passthrough = (tag) => (props) =>
    ReactMock.createElement(tag, props, ...(props.children || []));

  const iconProxy = new Proxy(
    {},
    {
      get: (_t, prop) => {
        if (prop === '__esModule') return true;
        return () => ReactMock.createElement('svg', { 'data-icon': String(prop) });
      },
    }
  );

  const formatters = loadTsModule('lib/formatters.ts');
  const timezone = loadTsModule('lib/timezone.ts');
  const closing = loadTsModule('lib/closing.ts');
  const calculations = loadTsModule('lib/calculations.ts');
  const exportFeedback = loadTsModule('lib/export-feedback.ts');
  const errorMessages = loadTsModule('lib/error-messages.ts');

  return {
    react: Object.assign({ default: ReactMock }, ReactMock),
    'next/link': ({ href, children, ...rest }) =>
      ReactMock.createElement('a', { href, ...rest }, ...(children || [])),
    'next/dynamic': () => () => null,
    'lucide-react': iconProxy,
    xlsx: {
      utils: {
        book_new: () => ({ sheets: {} }),
        json_to_sheet: (rows) => rows,
        book_append_sheet: (wb, sheet, name) => {
          wb.sheets[name] = sheet;
        },
      },
      write: () => new Uint8Array([1, 2, 3, 4]),
      writeFile: () => {},
    },
    '@/lib/store/shop-store': { useShop: () => shopState },
    '@/components/motion/toast-provider': {
      useToast: () => ({ successToast: () => {}, errorToast: () => {} }),
    },
    '@/components/motion/animated-number': {
      AnimatedNumber: ({ value }) => ReactMock.createElement('span', null, formatters.formatCurrency(value)),
    },
    '@/components/ui/button': {
      Button: ({ children, isLoading, saveState, savedText, ...rest }) =>
        ReactMock.createElement('button', { ...rest, 'data-loading': isLoading }, ...(children || [])),
    },
    '@/components/ui/input': {
      Input: (props) => ReactMock.createElement('input', props),
    },
    '@/components/ui/card': {
      Card: passthrough('div'),
      CardHeader: passthrough('div'),
      CardTitle: passthrough('div'),
      CardContent: passthrough('div'),
    },
    '@/components/ui/badge': { Badge: passthrough('span') },
    '@/components/ui/dialog': {
      Dialog: ({ isOpen, title, children }) =>
        isOpen ? ReactMock.createElement('div', { 'data-dialog': title }, ...(children || [])) : null,
    },
    '@/components/ui/skeleton': {
      FormReportSkeleton: () => null,
      Skeleton: () => null,
    },
    '@/lib/design-tokens': { ICON_TOKENS: { strokeWidth: 1.75 } },
    '@/lib/formatters': formatters,
    '@/lib/timezone': timezone,
    './timezone': timezone,
    '@/lib/closing': closing,
    '@/lib/calculations': calculations,
    '@/lib/export-feedback': exportFeedback,
    '@/lib/error-messages': errorMessages,
    ...overrides,
  };
}

test('1) Item 1: gap-free invoice numbering checks live stock & deducts before allocating number, with release helper', () => {
  const storeSrc = readRepo('src/lib/store/shop-store.tsx');
  const mig20 = readRepo('supabase/migrations/20261222_000020_remaining_defects_fixes.sql');

  const deductIdx = storeSrc.indexOf('await applyStockMovementOnServer(sb, {');
  const allocIdx = storeSrc.indexOf("await sb.rpc('next_sales_invoice_number'");
  assert.ok(deductIdx > 0 && allocIdx > 0, 'يجب وجود خصم المخزون وتوليد الرقم في createSaleInvoice');
  assert.ok(deductIdx < allocIdx, 'يجب خصم المخزون قبل تخصيص رقم الفاتورة حتى لا يضيع رقم عند فشل المخزون');
  assert.ok(
    storeSrc.includes("release_unused_sales_invoice_number"),
    'يجب استدعاء release_unused_sales_invoice_number عند فشل إدراج الفاتورة'
  );
  assert.match(mig20, /CREATE TRIGGER trg_zz_assign_sales_invoice_number/);
  assert.match(mig20, /CREATE OR REPLACE FUNCTION public\.release_unused_sales_invoice_number/);
});

test('2) Items 3 & 6: computeDrawerSessionTotals isolates two same-day sessions with zero double-counting', () => {
  const calc = loadTsModule('lib/calculations.ts');

  const sessionA = {
    id: 'sess-1',
    openedAt: '2026-12-18T08:00:00Z',
    closedAt: '2026-12-18T14:00:00Z',
    openingCash: 100,
    actualCash: 350,
  };
  const sessionB = {
    id: 'sess-2',
    openedAt: '2026-12-18T14:05:00Z',
    closedAt: null,
    openingCash: 350, // carried forward from sessionA actualCash
    actualCash: null,
  };

  const sales = [
    { drawerSessionId: 'sess-1', createdAt: '2026-12-18T10:00:00Z', status: 'completed', paymentMethod: 'cash', paidAmount: 300 },
    { drawerSessionId: 'sess-2', createdAt: '2026-12-18T15:00:00Z', status: 'completed', paymentMethod: 'cash', paidAmount: 200 },
  ];
  const expenses = [
    { drawerSessionId: 'sess-1', createdAt: '2026-12-18T11:00:00Z', paymentMethod: 'cash', isCash: true, amount: 50 },
  ];
  const custPayments = [
    // No drawerSessionId column -> matched strictly by timestamp window!
    { paymentMethod: 'cash', amount: 40, createdAt: '2026-12-18T12:00:00Z' },
    { paymentMethod: 'cash', amount: 60, createdAt: '2026-12-18T16:00:00Z' },
  ];

  const totA = calc.computeDrawerSessionTotals({
    session: sessionA,
    salesInvoices: sales,
    expenses,
    customerPayments: custPayments,
  });
  const totB = calc.computeDrawerSessionTotals({
    session: sessionB,
    salesInvoices: sales,
    expenses,
    customerPayments: custPayments,
  });

  // Session A: 100 + 300 + 40 - 50 = 390, actual 350 => diff -40
  assert.strictEqual(totA.cashSales, 300);
  assert.strictEqual(totA.cashDebtPayments, 40);
  assert.strictEqual(totA.cashExpenses, 50);
  assert.strictEqual(totA.expectedCash, 390);
  assert.strictEqual(totA.difference, -40);

  // Session B: 350 + 200 + 60 = 610 (zero leakage from Session A!)
  assert.strictEqual(totB.cashSales, 200);
  assert.strictEqual(totB.cashDebtPayments, 60);
  assert.strictEqual(totB.cashExpenses, 0);
  assert.strictEqual(totB.expectedCash, 610);
  assert.strictEqual(totB.difference, null);

  // Migration 20 defines recompute_drawer_session_totals and triggers on all 7 movement tables
  const mig20 = readRepo('supabase/migrations/20261222_000020_remaining_defects_fixes.sql');
  assert.match(mig20, /CREATE OR REPLACE FUNCTION public\.recompute_drawer_session_totals/);
  for (const tbl of [
    'sales_invoices',
    'sales_returns',
    'customer_transactions',
    'supplier_payments',
    'expenses',
    'owner_withdrawals',
    'employee_transactions',
  ]) {
    assert.ok(mig20.includes(`ON public.${tbl}`), `يجب وجود Trigger لإعادة حساب الدرج على جدول ${tbl}`);
  }
});

test('3) Item 6: /reports Excel export includes جلسات الدرج sheet reading stored drawer_sessions columns', () => {
  const harness = createReactHarness();
  let capturedWorkbook = null;
  const xlsxMock = {
    utils: {
      book_new: () => {
        capturedWorkbook = { sheets: {} };
        return capturedWorkbook;
      },
      json_to_sheet: (rows) => rows,
      book_append_sheet: (wb, sheet, name) => {
        wb.sheets[name] = sheet;
      },
    },
    writeFile: () => {},
  };

  const shopState = {
    currentUserName: 'المدير',
    shopName: 'متجر تجريبي',
    shopTimezone: 'Africa/Cairo',
    products: [],
    customers: [],
    suppliers: [],
    salesInvoices: [],
    salesReturns: [],
    onlineOrders: [],
    purchaseInvoices: [],
    stockMovements: [],
    expenses: [],
    expenseCategories: [],
    monthlySalaryRuns: [],
    shopOwners: [],
    ownerWithdrawals: [],
    damagedItems: [],
    drawerSessions: [
      {
        id: 'd-1',
        sessionNumber: 4,
        status: 'closed',
        openedAt: '2026-12-05T22:12:47Z',
        closedAt: '2026-12-07T02:08:15Z',
        openingCash: 500,
        cashSales: 1150,
        cashDebtPayments: 0,
        cashReturns: 150,
        cashSupplierPayments: 200,
        cashExpenses: 450,
        cashWithdrawals: 1600,
        cashEmployeePayments: 500,
        expectedCash: -1250,
        actualCash: null,
        difference: null,
        walletTotal: 0,
        instapayTotal: 0,
      },
    ],
    can: () => true,
    isInitialLoading: false,
  };

  const mod = loadTsModule(
    'app/reports/page.tsx',
    createCommonUiMocks(harness.ReactMock, shopState, { xlsx: xlsxMock })
  );
  const tree = harness.render(mod.default);
  const exportBtn = findAll(tree, (el) => el.type === 'button' && normText(el).includes('تصدير إكسيل'))[0];
  assert.ok(exportBtn);
  exportBtn.props.onClick();

  assert.ok(capturedWorkbook && Array.isArray(capturedWorkbook.sheets['جلسات الدرج']));
  const row = capturedWorkbook.sheets['جلسات الدرج'][0];
  assert.strictEqual(row['رقم الجلسة'], 4);
  assert.strictEqual(row['النقدية المتوقعة'], -1250);
  assert.strictEqual(row['مسحوبات المالك'], 1600);
});

test('4) Items 4 & 5: /drawer rejects negative opening/closing balances and requires confirmation + reason for large surplus', async () => {
  const mig20 = readRepo('supabase/migrations/20261222_000020_remaining_defects_fixes.sql');
  assert.match(mig20, /chk_drawer_sessions_opening_non_negative/);
  assert.match(mig20, /chk_drawer_sessions_actual_non_negative/);

  // 4a) Negative opening balance rejected with clear Arabic error
  const openHarness = createReactHarness();
  let openCalls = 0;
  const openState = {
    currentUserName: 'المدير',
    closingVarianceThreshold: 100,
    activeDrawer: null,
    drawerSessions: [],
    salesInvoices: [],
    salesReturns: [],
    customerPayments: [],
    expenses: [],
    supplierPayments: [],
    employeeTransactions: [],
    ownerWithdrawals: [],
    openNewDrawerSession: async () => {
      openCalls++;
      return { ok: true };
    },
    closeDrawerSession: async () => ({ ok: true }),
    reopenDrawerSession: async () => ({ ok: true }),
    can: () => true,
    isInitialLoading: false,
  };
  const dMod1 = loadTsModule('app/drawer/page.tsx', createCommonUiMocks(openHarness.ReactMock, openState));
  let tree1 = openHarness.render(dMod1.default);
  findAll(tree1, (el) => el.type === 'button' && normText(el).includes('فتح وردية درج جديدة'))[0].props.onClick();
  tree1 = openHarness.rerender();
  findAll(tree1, (el) => el.type === 'input' && el.props.id === 'drawer-opening-cash-input')[0].props.onChange({
    target: { value: '-50' },
  });
  tree1 = openHarness.rerender();
  await findAll(tree1, (el) => el.type === 'form')[0].props.onSubmit({ preventDefault() {} });
  tree1 = openHarness.rerender();
  assert.strictEqual(openCalls, 0);
  assert.ok(normText(tree1).includes('لا يمكن فتح وردية الدرج برصيد افتتاحي سالب'));

  // 4b) Negative closing balance rejected + 5) Large surplus blocked without reason & checkbox
  const closeHarness = createReactHarness();
  let closeCalls = [];
  const closeState = {
    ...openState,
    activeDrawer: {
      id: 'd-open',
      sessionNumber: 1,
      status: 'open',
      openedAt: '2026-12-22T08:00:00Z',
      openingCash: 100,
      cashSales: 0,
      cashDebtPayments: 0,
      cashReturns: 0,
      cashSupplierPayments: 0,
      cashExpenses: 0,
      cashWithdrawals: 0,
      cashEmployeePayments: 0,
      walletTotal: 0,
      instapayTotal: 0,
      expectedCash: 100,
    },
    closeDrawerSession: async (actual, notes, opts) => {
      closeCalls.push({ actual, notes, opts });
      return { ok: true };
    },
  };
  const dMod2 = loadTsModule('app/drawer/page.tsx', createCommonUiMocks(closeHarness.ReactMock, closeState));
  let tree2 = closeHarness.render(dMod2.default);
  findAll(tree2, (el) => el.type === 'button' && normText(el).includes('تقفيل اليومية وإغلاق الدرج'))[0].props.onClick();
  tree2 = closeHarness.rerender();

  // Negative closing cash rejected
  findAll(tree2, (el) => el.type === 'input' && el.props.id === 'drawer-actual-cash-input')[0].props.onChange({
    target: { value: '-10' },
  });
  tree2 = closeHarness.rerender();
  await findAll(tree2, (el) => el.type === 'form')[0].props.onSubmit({ preventDefault() {} });
  tree2 = closeHarness.rerender();
  assert.strictEqual(closeCalls.length, 0);
  assert.ok(normText(tree2).includes('لا يمكن إغلاق الدرج برصيد فعلي سالب'));

  // Large surplus (1000 vs 100 expected = +900 > 100 threshold) blocked without reason & confirm
  findAll(tree2, (el) => el.type === 'input' && el.props.id === 'drawer-actual-cash-input')[0].props.onChange({
    target: { value: '1000' },
  });
  tree2 = closeHarness.rerender();
  assert.ok(normText(tree2).includes('تأكيد إلزامي'));
  await findAll(tree2, (el) => el.type === 'form')[0].props.onSubmit({ preventDefault() {} });
  tree2 = closeHarness.rerender();
  assert.strictEqual(closeCalls.length, 0);

  // Provide reason + explicit confirmation checkbox -> allowed!
  findAll(tree2, (el) => el.type === 'input' && el.props.id === 'drawer-closing-notes-input')[0].props.onChange({
    target: { value: 'زيادة بسبب فكة مضافة يدوياً' },
  });
  findAll(tree2, (el) => el.type === 'input' && el.props.id === 'drawer-variance-confirm')[0].props.onChange({
    target: { checked: true },
  });
  tree2 = closeHarness.rerender();
  await findAll(tree2, (el) => el.type === 'form')[0].props.onSubmit({ preventDefault() {} });
  assert.strictEqual(closeCalls.length, 1);
  assert.strictEqual(closeCalls[0].actual, 1000);
  assert.strictEqual(closeCalls[0].opts.varianceConfirmed, true);
});

test('5) Item 10: /store-settings removes dead buttons, explains blocked open, validates empty category, uses onConflict', () => {
  const src = readRepo('src/app/store-settings/page.tsx');
  assert.ok(src.includes("onConflict: 'shop_id'"), 'يجب استخدام onConflict: shop_id في store_settings.upsert');
  assert.ok(src.includes('يرجى إدخال اسم القسم الجديد أولاً.'), 'يجب إظهار خطأ واضح عند إضافة قسم فارغ');
  assert.ok(src.includes('الانتقال إلى أسعار التوصيل'), 'يجب وجود زر ينقل المستخدم مباشرة إلى أسعار التوصيل');
  assert.ok(
    src.includes('محظور من الظهور بالمتجر تلقائياً'),
    'الأقسام المحظورة يجب أن تعرض تنبيهاً بدلاً من أزرار معطلة ميتة'
  );
  assert.ok(!src.includes('disabled={cat.is_store_locked || isBusy'), 'لا يجب بقاء أزرار معطلة ميتة للأقسام المحظورة');
  assert.ok(
    !src.includes('disabled={isBusy || (!isOpen && (activeGovsCount === 0 || unconfiguredActiveGovs > 0))}'),
    'زر فتح المتجر يجب أن يوضح السبب عند الضغط بدلاً من أن يكون ميتاً بصمت'
  );
});

test('6) Item 11: DELETE /api/admin/users/[id] removes user_invitations row for deleted user', () => {
  const routeSrc = readRepo('src/app/api/admin/users/[id]/route.ts');
  assert.ok(routeSrc.includes(".from('user_invitations')"), 'يجب حذف الدعوة من user_invitations عند حذف المستخدم');
  assert.ok(routeSrc.includes(".delete()"), 'يجب استدعاء delete() على user_invitations');
  assert.ok(routeSrc.includes(".ilike('email'"), 'يجب مطابقة البريد الإلكتروني بدون حساسية لحالة الأحرف');
});

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const REPO_ROOT = path.resolve(__dirname, '../..');

function readRepo(relPath) {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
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
    if (Object.prototype.hasOwnProperty.call(extraMocks, req)) {
      return extraMocks[req];
    }
    if (req.startsWith('@/lib/')) {
      const sub = req.replace(/^@\//, '');
      const tsPath = path.resolve(__dirname, '..', `${sub}.ts`);
      if (fs.existsSync(tsPath)) {
        return loadTsModule(`${sub}.ts`, extraMocks);
      }
    }
    if (req.startsWith('@/components/')) {
      const sub = req.replace(/^@\//, '');
      const tsxPath = path.resolve(__dirname, '..', `${sub}.tsx`);
      if (fs.existsSync(tsxPath)) {
        return loadTsModule(`${sub}.tsx`, extraMocks);
      }
    }
    return require(req);
  };

  const fn = new Function('require', 'module', 'exports', outputText);
  fn(customRequire, mod, mod.exports);
  return mod.exports;
}

function createReactHarness() {
  let states = [];
  let stateIdx = 0;
  let refs = [];
  let refIdx = 0;
  let memos = [];
  let memoIdx = 0;
  let currentComponent = null;
  let currentProps = {};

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
      return [
        states[idx],
        (updater) => {
          states[idx] = typeof updater === 'function' ? updater(states[idx]) : updater;
        },
      ];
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
    useEffect() {},
  };

  function expand(node) {
    if (node === null || node === undefined || typeof node === 'boolean') return null;
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(expand).filter((x) => x !== null);
    if (typeof node === 'object' && node.$$typeof === 'mock.element') {
      if (typeof node.type === 'function') {
        return expand(node.type(node.props));
      }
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
    return expand(Component(props));
  }

  function rerender(nextProps = currentProps) {
    return render(currentComponent, nextProps);
  }

  return { ReactMock, render, rerender };
}

function getText(node) {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(getText).join('');
  if (typeof node === 'object' && node.props && node.props.children) {
    return getText(node.props.children);
  }
  return '';
}

function findAll(node, predicate, out = []) {
  if (!node || typeof node === 'string' || typeof node === 'number') return out;
  if (Array.isArray(node)) {
    for (const item of node) findAll(item, predicate, out);
    return out;
  }
  if (typeof node === 'object' && node.$$typeof === 'mock.element') {
    if (predicate(node)) out.push(node);
    if (node.props && node.props.children) {
      findAll(node.props.children, predicate, out);
    }
  }
  return out;
}

function createCommonMocks(ReactMock, shopState) {
  const passthrough = (tag) => ({ children, ...rest }) =>
    ReactMock.createElement(tag, rest, ...(children || []));

  const iconProxy = new Proxy(
    {},
    {
      get: (_target, prop) => {
        if (prop === '__esModule') return true;
        return () => ReactMock.createElement('svg', { 'data-icon': String(prop) });
      },
    }
  );

  return {
    react: Object.assign({ default: ReactMock }, ReactMock),
    'next/link': ({ href, children, ...rest }) =>
      ReactMock.createElement('a', { href, ...rest }, ...(children || [])),
    'next/dynamic': () => () => null,
    'lucide-react': iconProxy,
    '@/lib/store/shop-store': { useShop: () => shopState },
    '@/components/ui/button': { Button: passthrough('button') },
    '@/components/ui/input': { Input: (props) => ReactMock.createElement('input', props) },
    '@/components/ui/card': {
      Card: passthrough('div'),
      CardHeader: passthrough('div'),
      CardTitle: passthrough('h3'),
      CardContent: passthrough('div'),
    },
    '@/components/ui/badge': { Badge: passthrough('span') },
    '@/components/ui/dialog': {
      Dialog: ({ isOpen, title, children }) =>
        isOpen
          ? ReactMock.createElement(
              'div',
              { 'data-dialog': 'open' },
              ReactMock.createElement('h3', null, title),
              ...(children || [])
            )
          : null,
    },
    '@/components/ui/skeleton': {
      FormReportSkeleton: () => null,
      TableSkeletonRows: () => null,
    },
    '@/lib/formatters': {
      formatCurrency: (n) => `${Number(n || 0).toFixed(2)} ج.م`,
      formatNumber: (n) => String(n ?? 0),
      formatArabicDate: (d) => String(d),
      formatArabicDateTime: (d) => String(d),
      formatUserGreeting: (name) => (name ? `أهلًا يا ${name}` : 'أهلًا بك'),
    },
    '@/lib/timezone': {
      DEFAULT_SHOP_TIMEZONE: 'Africa/Cairo',
      getShopTodayDateKey: () => '2026-12-29',
      toShopDateKey: (v) => String(v || '').slice(0, 10),
    },
  };
}

test('D1) Migration 0030 تنشئ invoice_payments وتضيف أعمدة daily_closes الأربع وتستبدل الدالتين دون تعديل customer_transactions أو drawer_sessions أو monthly_closes', () => {
  const mig30 = readRepo('supabase/migrations/20261229_000030_invoice_payments.sql');
  const codeOnly = mig30
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');

  assert.ok(mig30.includes('CREATE TABLE IF NOT EXISTS public.invoice_payments'));
  assert.ok(mig30.includes("method TEXT NOT NULL CHECK (method IN ('cash', 'wallet', 'instapay', 'card'))"));
  assert.ok(mig30.includes('amount NUMERIC(12,2) NOT NULL CHECK (amount > 0)'));
  assert.ok(mig30.includes('business_date DATE NOT NULL'));
  assert.ok(mig30.includes('idx_invoice_payments_shop_business_date'));
  assert.ok(mig30.includes('idx_invoice_payments_invoice_id'));

  // RLS للقراءة فقط (دون سياسات INSERT/UPDATE/DELETE)
  const rlsSection = codeOnly.slice(0, codeOnly.indexOf('ALTER TABLE public.daily_closes'));
  assert.ok(mig30.includes('ALTER TABLE public.invoice_payments ENABLE ROW LEVEL SECURITY;'));
  assert.ok(mig30.includes('FOR SELECT TO authenticated'));
  assert.ok(mig30.includes("public.has_permission('sales.view')"));
  assert.ok(mig30.includes("public.has_permission('pos.view')"));
  assert.ok(mig30.includes("public.has_permission('customers.collect_payment')"));
  assert.ok(mig30.includes("public.has_permission('dashboard.view')"));
  assert.ok(!/FOR\s+(INSERT|UPDATE|DELETE)\b/i.test(rlsSection));
  assert.ok(mig30.includes('REVOKE ALL ON public.invoice_payments FROM PUBLIC, anon;'));
  assert.ok(mig30.includes('GRANT SELECT ON public.invoice_payments TO authenticated;'));
  assert.ok(mig30.includes('GRANT ALL ON public.invoice_payments TO service_role;'));

  // أعمدة daily_closes الأربعة
  assert.ok(mig30.includes('ALTER TABLE public.daily_closes'));
  assert.ok(mig30.includes('ADD COLUMN IF NOT EXISTS pending_collections_cash NUMERIC(12,2) NOT NULL DEFAULT 0.00'));
  assert.ok(mig30.includes('ADD COLUMN IF NOT EXISTS pending_collections_wallet NUMERIC(12,2) NOT NULL DEFAULT 0.00'));
  assert.ok(mig30.includes('ADD COLUMN IF NOT EXISTS pending_collections_instapay NUMERIC(12,2) NOT NULL DEFAULT 0.00'));
  assert.ok(mig30.includes('ADD COLUMN IF NOT EXISTS pending_collections_card NUMERIC(12,2) NOT NULL DEFAULT 0.00'));

  // استبدال الدالتين وعدم تعديل الجداول الأخرى
  assert.ok(mig30.includes('CREATE OR REPLACE FUNCTION public.recompute_drawer_session_totals('));
  assert.ok(mig30.includes('CREATE OR REPLACE FUNCTION public.collect_invoice_payment('));
  assert.ok(!/ALTER\s+TABLE\s+(IF\s+EXISTS\s+)?(public\.)?customer_transactions\b/i.test(codeOnly));
  assert.ok(!/INSERT\s+INTO\s+(public\.)?customer_transactions\b/i.test(codeOnly));
  assert.ok(!/ALTER\s+TABLE\s+(IF\s+EXISTS\s+)?(public\.)?drawer_sessions\b/i.test(codeOnly));
  assert.ok(!/ALTER\s+TABLE\s+(IF\s+EXISTS\s+)?(public\.)?monthly_closes\b/i.test(codeOnly));
});

test('D2) collect_invoice_payment يسجل business_date ويعمل بدون جلسة درج مفتوحة ولا يعدّل paid_amount', () => {
  const mig30 = readRepo('supabase/migrations/20261229_000030_invoice_payments.sql');
  const start = mig30.indexOf('CREATE OR REPLACE FUNCTION public.collect_invoice_payment(');
  assert.ok(start > -1);
  const fnSql = mig30.slice(start);

  assert.ok(fnSql.includes("IF p_method NOT IN ('cash', 'wallet', 'instapay', 'card') THEN"));
  assert.ok(fnSql.includes('v_business_date := (now() AT TIME ZONE v_shop_tz)::date;'));
  assert.ok(fnSql.includes('v_resolved_session_id := NULL;'));
  assert.ok(fnSql.includes("AND status = 'open'"));
  assert.ok(fnSql.includes('INSERT INTO public.invoice_payments ('));
  assert.ok(fnSql.includes("IF COALESCE(v_invoice.payment_method, '') <> 'pending' THEN"));
  assert.ok(fnSql.includes('IF v_resolved_session_id IS NOT NULL THEN'));
  assert.ok(fnSql.includes('PERFORM public.recompute_drawer_session_totals(v_resolved_session_id);'));
  assert.ok(fnSql.includes("'business_date', v_business_date"));
  assert.ok(fnSql.includes("'drawer_session_id', v_resolved_session_id"));
  assert.ok(!/UPDATE\s+public\.sales_invoices\s+SET[\s\S]*?\bpaid_amount\s*=/i.test(fnSql));
});

test('D3) recompute_drawer_session_totals و computeDrawerSessionTotals يجمعان تحصيلات الفواتير حسب الجلسة أو business_date ويستبعدان فيزا من النقدية المتوقعة', () => {
  const mig30 = readRepo('supabase/migrations/20261229_000030_invoice_payments.sql');
  const start = mig30.indexOf('CREATE OR REPLACE FUNCTION public.recompute_drawer_session_totals(');
  const end = mig30.indexOf('CREATE OR REPLACE FUNCTION public.collect_invoice_payment(');
  assert.ok(start > -1 && end > start);
  const fnSql = mig30.slice(start, end);

  assert.ok(fnSql.includes('FROM public.invoice_payments'));
  assert.ok(fnSql.includes('drawer_session_id = v_session.id'));
  assert.ok(fnSql.includes('drawer_session_id IS NULL'));
  assert.ok(fnSql.includes('AND business_date = v_session_date'));
  assert.ok(fnSql.includes('+ v_inv_pay_cash'));
  assert.ok(!fnSql.includes('+ v_inv_pay_card'));
  assert.ok(fnSql.includes("'card_total', round(v_inv_pay_card::numeric, 2)"));
  assert.ok(fnSql.includes("'pending_collections_cash', round(v_inv_pay_cash::numeric, 2)"));

  const calc = loadTsModule('lib/calculations.ts');
  const totals = calc.computeDrawerSessionTotals({
    session: {
      id: 'ds-1',
      openedAt: '2026-12-29T08:00:00Z',
      closedAt: null,
      openingCash: 200,
      actualCash: null,
    },
    timeZone: 'Africa/Cairo',
    salesInvoices: [],
    salesReturns: [],
    customerPayments: [],
    supplierPayments: [],
    expenses: [],
    ownerWithdrawals: [],
    employeeTransactions: [],
    invoicePayments: [
      { drawerSessionId: 'ds-1', businessDate: '2026-12-29', method: 'cash', amount: 50 },
      { drawerSessionId: null, businessDate: '2026-12-29', method: 'cash', amount: 70 },
      { drawerSessionId: null, businessDate: '2026-12-29', method: 'wallet', amount: 30 },
      { drawerSessionId: 'ds-1', businessDate: '2026-12-29', method: 'instapay', amount: 40 },
      { drawerSessionId: null, businessDate: '2026-12-29', method: 'card', amount: 90 },
      { drawerSessionId: null, businessDate: '2026-12-28', method: 'cash', amount: 500 },
    ],
  });

  assert.strictEqual(totals.pendingCollectionsCash, 120);
  assert.strictEqual(totals.pendingCollectionsWallet, 30);
  assert.strictEqual(totals.pendingCollectionsInstapay, 40);
  assert.strictEqual(totals.cardTotal, 90);
  assert.strictEqual(totals.walletTotal, 30);
  assert.strictEqual(totals.instapayTotal, 40);
  assert.strictEqual(totals.totalCashIn, 120);
  assert.strictEqual(totals.expectedCash, 320); // 200 + 120 فقط (لا محفظة ولا إنستاباي ولا فيزا ولا يوم آخر)
});

test('D4) computeDailyClosePreview يشمل الفئات الأربع حتى بدون جلسة درج مفتوحة، وواجهات التحصيل والإقفال والإيصال تدعم فيزا', () => {
  const closing = loadTsModule('lib/closing.ts');
  const preview = closing.computeDailyClosePreview({
    closeDate: '2026-12-29',
    timeZone: 'Africa/Cairo',
    openingCash: 100,
    drawerSessions: [], // لا توجد جلسة درج مفتوحة
    salesInvoices: [],
    salesReturns: [],
    onlineOrders: [],
    shippingSettlements: [],
    expenses: [],
    supplierPayments: [],
    employeeTransactions: [],
    closingAdjustments: [],
    invoicePayments: [
      { businessDate: '2026-12-29', method: 'cash', amount: 100 },
      { businessDate: '2026-12-29', method: 'wallet', amount: 60 },
      { businessDate: '2026-12-29', method: 'instapay', amount: 40 },
      { businessDate: '2026-12-29', method: 'card', amount: 80 },
      { businessDate: '2026-12-28', method: 'cash', amount: 999 },
    ],
  });

  assert.strictEqual(preview.pendingCollectionsCash, 100);
  assert.strictEqual(preview.pendingCollectionsWallet, 60);
  assert.strictEqual(preview.pendingCollectionsInstapay, 40);
  assert.strictEqual(preview.pendingCollectionsCard, 80);
  assert.strictEqual(preview.totalCashIn, 100);
  assert.strictEqual(preview.expectedCash, 200);

  // شاشة الإقفال اليومي تعرض الفئات الأربع في الملخص وفي السجل المحفوظ
  const hDaily = createReactHarness();
  const dailyMod = loadTsModule(
    'app/closing/daily/page.tsx',
    createCommonMocks(hDaily.ReactMock, {
      salesInvoices: [],
      salesReturns: [],
      onlineOrders: [],
      shippingSettlements: [],
      expenses: [],
      supplierPayments: [],
      employeeTransactions: [],
      drawerSessions: [],
      ownerWithdrawals: [],
      invoicePayments: [
        { id: 'ip-1', invoiceId: 'i1', amount: 100, method: 'cash', businessDate: '2026-12-29', createdAt: '' },
        { id: 'ip-2', invoiceId: 'i2', amount: 60, method: 'wallet', businessDate: '2026-12-29', createdAt: '' },
        { id: 'ip-3', invoiceId: 'i3', amount: 40, method: 'instapay', businessDate: '2026-12-29', createdAt: '' },
        { id: 'ip-4', invoiceId: 'i4', amount: 80, method: 'card', businessDate: '2026-12-29', createdAt: '' },
      ],
      dailyCloses: [
        {
          id: 'dc-1',
          closeDate: '2026-12-28',
          status: 'closed',
          orderCount: 1,
          grossSales: 200,
          returnsAndCancellations: 0,
          shippingCashCollected: 0,
          shippingSettlementsReceived: 0,
          shippingSettlementsCash: 0,
          directCashCollected: 0,
          transfersTotal: 0,
          expensesPaid: 0,
          expensesPaidCash: 0,
          supplierPayments: 0,
          supplierPaymentsCash: 0,
          employeeAdvances: 0,
          cashReturns: 0,
          expectedCash: 100,
          countedCash: 100,
          cashDifference: 0,
          pendingCollectionsCash: 50,
          pendingCollectionsWallet: 20,
          pendingCollectionsInstapay: 10,
          pendingCollectionsCard: 30,
          note: '',
          closedAt: '2026-12-28T22:00:00Z',
          reopenHistory: [],
        },
      ],
      monthlyCloses: [],
      closingAdjustments: [],
      closingVarianceThreshold: 100,
      addShippingSettlement: async () => ({ ok: true }),
      closeDay: async () => ({ ok: true }),
      reopenClosedDay: async () => ({ ok: true }),
      addClosingAdjustment: async () => ({ ok: true }),
      userRole: 'admin',
      can: () => true,
      isInitialLoading: false,
      shopTimezone: 'Africa/Cairo',
    })
  );
  const dailyText = getText(hDaily.render(dailyMod.default));
  assert.ok(dailyText.includes('تحصيلات الفواتير المعلقة'));
  assert.ok(dailyText.includes('كاش (يدخل الصندوق)'));
  assert.ok(dailyText.includes('محفظة (خارج الصندوق)'));
  assert.ok(dailyText.includes('إنستاباي (خارج الصندوق)'));
  assert.ok(dailyText.includes('فيزا (خارج الصندوق)'));
  assert.ok(dailyText.includes('ك:50 م:20 إ:10 ف:30'));

  // حوار التحصيل في /sales و /delivery يحتوي الطرق الأربع شاملة «فيزا»
  const hSales = createReactHarness();
  const salesMod = loadTsModule(
    'app/sales/page.tsx',
    createCommonMocks(hSales.ReactMock, {
      products: [],
      salesInvoices: [
        {
          id: 'inv-card-1',
          invoiceNumber: 'INV-C1',
          customerId: 'c1',
          customerName: 'أحمد',
          items: [],
          subtotal: 100,
          discount: 0,
          totalAmount: 100,
          totalCost: 0,
          grossProfit: 0,
          paidAmount: 0,
          remainingAmount: 100,
          paymentMethod: 'pending',
          status: 'completed',
          createdAt: '2026-12-29T10:00:00Z',
        },
      ],
      salesReturns: [],
      ownerName: 'المالك',
      shopName: 'السطوحي',
      liveExpectedCash: 0,
      features: { preparations: true, returns: false, delivery: true },
      getProductPreparations: () => [],
      deliveryOrders: [],
      customers: [],
      addCustomer: async () => ({ ok: false }),
      createSaleReturn: async () => ({ ok: false }),
      cancelSaleInvoice: async () => ({ ok: false }),
      editSaleInvoice: async () => ({ ok: false }),
      createDeliveryOrder: async () => ({ ok: false }),
      collectInvoicePayment: async () => ({ ok: true }),
      can: (p) => p === 'customers.collect_payment',
      isInitialLoading: false,
    })
  );
  let salesTree = hSales.render(salesMod.default);
  findAll(salesTree, (el) => el.type === 'button' && getText(el).includes('تحصيل'))[0].props.onClick();
  salesTree = hSales.rerender();
  const collectDialogText = getText(findAll(salesTree, (el) => el.props['data-dialog'] === 'open')[0]);
  assert.ok(collectDialogText.includes('كاش'));
  assert.ok(collectDialogText.includes('محفظة'));
  assert.ok(collectDialogText.includes('إنستاباي'));
  assert.ok(collectDialogText.includes('فيزا'));

  // الإيصال يعرض «فيزا» عند التحصيل من invoicePayments
  const hPrint = createReactHarness();
  const printMod = loadTsModule(
    'components/invoice-print-view.tsx',
    createCommonMocks(hPrint.ReactMock, {
      shopName: 'السطوحي',
      shopAddress: 'دمياط الجديدة',
      customerPayments: [],
      invoicePayments: [
        { id: 'ip-c', invoiceId: 'inv-c', amount: 150, method: 'card', businessDate: '2026-12-29', createdAt: '' },
      ],
    })
  );
  const printText = getText(
    hPrint.render(printMod.InvoicePrintView, {
      invoice: {
        id: 'inv-c',
        invoiceNumber: 'INV-CARD',
        customerName: 'سارة',
        items: [],
        subtotal: 150,
        discount: 0,
        totalAmount: 150,
        paidAmount: 0,
        remainingAmount: 0,
        paymentMethod: 'pending',
        createdAt: '2026-12-29T10:00:00Z',
      },
      onClose: () => {},
    })
  );
  assert.ok(printText.includes('طريقة السداد: فيزا'));
  assert.ok(printText.includes('150.00'));
});

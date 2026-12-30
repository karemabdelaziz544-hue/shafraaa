const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const REPO_ROOT = path.resolve(__dirname, '../..');

function readRepo(relPath) {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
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
    'framer-motion': {
      AnimatePresence: passthrough('div'),
      m: { div: passthrough('div') },
    },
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
      PosSkeleton: () => null,
      TableSkeletonRows: () => null,
    },
    '@/components/motion/toast-provider': {
      useToast: () => ({ successToast() {}, errorToast() {} }),
    },
    '@/lib/motion': { LIST_ITEM_TRANSITION: {} },
    '@/lib/formatters': {
      formatCurrency: (n) => `${Number(n || 0).toFixed(2)} ج.م`,
      formatArabicDateTime: (d) => String(d),
    },
    '@/lib/timezone': { getShopTodayDateKey: () => '2026-12-29' },
    '@/lib/validation': {
      findDuplicatePhone: () => null,
      validatePhone: () => ({ valid: true, normalized: '' }),
    },
  };
}

test('1) حارس createSaleReturn يرفض المرتجع عند تعطيل features.returns وروابط التنقل الافتراضية تحمله', () => {
  const storeSrc = readRepo('src/lib/store/shop-store.tsx');
  assert.ok(storeSrc.includes("if (!features.returns) {"));
  assert.ok(storeSrc.includes("return { ok: false, error: 'الاسترجاع غير مفعّل لنوع نشاط هذا المحل.' };"));

  const sidebarSrc = readRepo('src/components/layout/desktop-sidebar.tsx');
  assert.ok(sidebarSrc.includes("{ href: '/sales', label: 'سجل الفواتير'"));
  assert.ok(sidebarSrc.includes('features = { preparations: false, returns: true, delivery: false }'));
  assert.ok(!sidebarSrc.includes('سجل الفواتير والمرتجع'));

  const mobileNavSrc = readRepo('src/components/layout/mobile-bottom-nav.tsx');
  assert.ok(mobileNavSrc.includes('features = { preparations: false, returns: true, delivery: false }'));
});

test('2) /sales يخفي المرتجع للمطعم ويبقي شارات الحالة التاريخية ويعرض اسم التجهيز فقط ويتيح إلغاء الفاتورة', async () => {
  const cancelledCalls = [];
  const harness = createReactHarness();
  const shopState = {
    products: [{ id: 'p1', unit: 'كيلو' }],
    salesInvoices: [
      {
        id: 'inv-rest-1',
        invoiceNumber: 'INV-2026-00050',
        customerId: null,
        customerName: 'عميل نقدي',
        paymentMethod: 'cash',
        status: 'returned_partial',
        subtotal: 215,
        discount: 0,
        totalAmount: 215,
        totalCost: 120,
        grossProfit: 95,
        paidAmount: 215,
        remainingAmount: 0,
        createdAt: '2026-12-29T12:00:00Z',
        items: [
          {
            id: 'item-1',
            productId: 'p1',
            productName: 'سمك بوري',
            preparationName: 'مشوي',
            preparationPrice: 15,
            quantity: 1,
            returnedQuantity: 0,
            unitCost: 120,
            unitPrice: 215,
            discount: 0,
            lineTotal: 215,
            lineCost: 120,
            lineProfit: 95,
          },
        ],
      },
    ],
    salesReturns: [],
    ownerName: 'خالد وليد',
    shopName: 'السطوحي',
    liveExpectedCash: 500,
    features: { preparations: true, returns: false },
    createSaleReturn: async () => ({ ok: false, error: 'blocked' }),
    cancelSaleInvoice: async (id, reason) => {
      cancelledCalls.push({ id, reason });
      return { ok: true };
    },
    can: () => true,
    isInitialLoading: false,
  };

  const mod = loadTsModule('app/sales/page.tsx', createCommonMocks(harness.ReactMock, shopState));
  let tree = harness.render(mod.default);
  const listText = getText(tree);

  assert.ok(listText.includes('سجل فواتير المبيعات'));
  assert.ok(!listText.includes('سجل فواتير المبيعات والمرتجع'));
  assert.ok(!listText.includes('وسجل المرتجعات'));
  assert.ok(listText.includes('مرتجع جزئي'), 'يجب الإبقاء على شارة الحالة التاريخية');
  assert.ok(listText.includes('التفاصيل'));
  assert.ok(!listText.includes('التفاصيل والمرتجع'));

  const detailsBtn = findAll(tree, (el) => el.type === 'button' && getText(el).trim() === 'التفاصيل')[0];
  assert.ok(detailsBtn);
  detailsBtn.props.onClick();
  tree = harness.rerender();

  const detailText = getText(tree);
  assert.ok(detailText.includes('مشوي'), 'يجب عرض اسم التجهيز');
  assert.ok(!detailText.includes('+15 ج.م'), 'لا يجب عرض زيادة سعر التجهيز على المستند');
  assert.ok(!detailText.includes('سجل المرتجعات على هذه الفاتورة'), 'لا يجب عرض سجل المرتجعات للمطعم');
  assert.ok(!findAll(tree, (el) => el.type === 'button' && getText(el).trim() === 'إرجاع').length);

  // اختبار حوار إلغاء الفاتورة والتحقق من شرط 10 أحرف
  const cancelBtn = findAll(tree, (el) => el.type === 'button' && getText(el).includes('إلغاء الفاتورة'))[0];
  assert.ok(cancelBtn, 'زر إلغاء الفاتورة يجب أن يظهر لمن يملك sales.cancel');
  cancelBtn.props.onClick();
  tree = harness.rerender();

  const confirmDisabledBtn = findAll(tree, (el) => el.type === 'button' && getText(el).includes('تأكيد إلغاء الفاتورة'))[0];
  assert.ok(confirmDisabledBtn);
  assert.strictEqual(confirmDisabledBtn.props.disabled, true, 'زر التأكيد يجب أن يكون معطلاً قبل 10 أحرف');

  const reasonBox = findAll(tree, (el) => el.type === 'textarea' && el.props.id === 'cancel-invoice-reason')[0];
  assert.ok(reasonBox);
  reasonBox.props.onChange({ target: { value: 'طلب ملغى بناء على رغبة العميل' } });
  tree = harness.rerender();

  const confirmEnabledBtn = findAll(tree, (el) => el.type === 'button' && getText(el).includes('تأكيد إلغاء الفاتورة'))[0];
  assert.strictEqual(confirmEnabledBtn.props.disabled, false);
  await confirmEnabledBtn.props.onClick();
  assert.deepStrictEqual(cancelledCalls, [
    { id: 'inv-rest-1', reason: 'طلب ملغى بناء على رغبة العميل' },
  ]);
});

test('3) قالب الإيصال يحذف المسؤول وسياسة 14 يوم وسعر التجهيز ويعرض العنوان عند وجوده فقط', () => {
  const sampleInvoice = {
    invoiceNumber: 'INV-2026-00011',
    createdAt: '2026-12-29T12:00:00Z',
    customerName: 'عميل نقدي',
    paymentMethod: 'cash',
    subtotal: 215,
    discount: 0,
    totalAmount: 215,
    paidAmount: 215,
    remainingAmount: 0,
    items: [
      {
        id: 'i1',
        productName: 'سمك بوري',
        preparationName: 'مشوي',
        preparationPrice: 15,
        quantity: 1,
        unitPrice: 215,
        lineTotal: 215,
      },
    ],
  };

  // مع عنوان غير فارغ
  const h1 = createReactHarness();
  const m1 = loadTsModule(
    'components/invoice-print-view.tsx',
    createCommonMocks(h1.ReactMock, { shopName: 'السطوحي', shopAddress: 'دمياط الجديدة، سوق الكفراوي' })
  );
  const t1 = getText(h1.render(m1.InvoicePrintView, { invoice: sampleInvoice, onClose: () => {} }));
  assert.ok(t1.includes('السطوحي'));
  assert.ok(t1.includes('دمياط الجديدة، سوق الكفراوي'));
  assert.ok(t1.includes('التجهيز: مشوي'));
  assert.ok(t1.includes('شكرًا لتعاملكم مع السطوحي!'));
  assert.ok(!t1.includes('المسؤول'));
  assert.ok(!t1.includes('إدارة التجزئة'));
  assert.ok(!t1.includes('ترد وتستبدل'));
  assert.ok(!t1.includes('+15 ج.م'));

  // مع عنوان فارغ: لا يظهر أي سطر عنوان أو عنصر بديل
  const h2 = createReactHarness();
  const m2 = loadTsModule(
    'components/invoice-print-view.tsx',
    createCommonMocks(h2.ReactMock, { shopName: 'السطوحي', shopAddress: '   ' })
  );
  const tree2 = h2.render(m2.InvoicePrintView, { invoice: sampleInvoice, onClose: () => {} });
  const headerDiv = findAll(tree2, (el) => el.type === 'div' && el.props.className && el.props.className.includes('text-center space-y-1 border-b'))[0];
  assert.ok(headerDiv);
  const headerParagraphs = findAll(headerDiv, (el) => el.type === 'p');
  assert.strictEqual(headerParagraphs.length, 2, 'الترويسة تحتوي التاريخ ورقم الفاتورة فقط عند خلو العنوان');
});

test('3b) الإيصال يعرض بيانات التوصيل عند وجود طلب دليفري دون ملاحظة المطبخ أو وقت التسليم', () => {
  const sampleInvoice = {
    id: 'inv-del-print-1',
    invoiceNumber: 'INV-2026-00099',
    createdAt: '2026-12-29T12:00:00Z',
    customerName: 'محمود',
    paymentMethod: 'pending',
    subtotal: 200,
    discount: 0,
    totalAmount: 200,
    paidAmount: 0,
    remainingAmount: 200,
    items: [
      {
        id: 'i1',
        productName: 'سمك بوري',
        preparationName: 'مشوي',
        preparationPrice: 0,
        quantity: 1,
        unitPrice: 200,
        lineTotal: 200,
      },
    ],
  };

  const hWith = createReactHarness();
  const mWith = loadTsModule(
    'components/invoice-print-view.tsx',
    createCommonMocks(hWith.ReactMock, {
      shopName: 'السطوحي',
      shopAddress: 'دمياط الجديدة',
      deliveryOrders: [
        {
          invoiceId: sampleInvoice.id,
          customerName: 'محمود',
          customerPhone: '01099998888',
          customerAddress: 'دمياط الجديدة، شارع 12',
          notes: 'رن الجرس مرتين',
          kitchenNote: 'بدون بصل',
          promisedTime: '19:30',
        },
      ],
    })
  );
  const tWith = getText(hWith.render(mWith.InvoicePrintView, { invoice: sampleInvoice, onClose: () => {} }));
  assert.ok(tWith.includes('بيانات التوصيل'));
  assert.ok(tWith.includes('محمود'));
  assert.ok(tWith.includes('01099998888'));
  assert.ok(tWith.includes('دمياط الجديدة، شارع 12'));
  assert.ok(tWith.includes('رن الجرس مرتين'));
  assert.ok(!tWith.includes('بدون بصل'), 'لا يجب طباعة ملاحظة المطبخ على إيصال العميل');
  assert.ok(!tWith.includes('7:30 م'), 'لا يجب طباعة وقت التسليم الموعود على إيصال العميل');

  const hWithout = createReactHarness();
  const mWithout = loadTsModule(
    'components/invoice-print-view.tsx',
    createCommonMocks(hWithout.ReactMock, {
      shopName: 'السطوحي',
      shopAddress: 'دمياط الجديدة',
      deliveryOrders: [],
    })
  );
  const tWithout = getText(
    hWithout.render(mWithout.InvoicePrintView, { invoice: sampleInvoice, onClose: () => {} })
  );
  assert.ok(!tWithout.includes('بيانات التوصيل'));
});

test('3c) أنماط الطباعة تضبط أحجام الخطوط بالـ pt لكل فئات Tailwind داخل الإيصال الحراري', () => {
  const sampleInvoice = {
    id: 'inv-print-css-1',
    invoiceNumber: 'INV-2026-00100',
    createdAt: '2026-12-30T10:00:00Z',
    customerName: 'عميل نقدي',
    paymentMethod: 'cash',
    subtotal: 100,
    discount: 0,
    totalAmount: 100,
    paidAmount: 100,
    remainingAmount: 0,
    items: [],
  };

  const h = createReactHarness();
  const mod = loadTsModule(
    'components/invoice-print-view.tsx',
    createCommonMocks(h.ReactMock, { shopName: 'السطوحي', shopAddress: '' })
  );
  const tree = h.render(mod.InvoicePrintView, { invoice: sampleInvoice, onClose: () => {} });
  const styleEl = findAll(tree, (el) => el.type === 'style')[0];
  assert.ok(styleEl, 'يجب وجود عنصر style لأنماط الطباعة');
  const css = getText(styleEl);

  assert.match(css, /#printable-receipt\s+\.text-\\\[10px\\\]\s*\{\s*font-size:\s*9\.5pt\s*!important;/);
  assert.match(css, /#printable-receipt\s+\.text-\\\[11px\\\]\s*\{\s*font-size:\s*10pt\s*!important;/);
  assert.match(css, /#printable-receipt\s+\.text-xs\s*\{\s*font-size:\s*11pt\s*!important;/);
  assert.match(css, /#printable-receipt\s+\.text-sm\s*\{\s*font-size:\s*12pt\s*!important;/);
  assert.match(css, /#printable-receipt\s+\.text-base\s*\{\s*font-size:\s*13\.5pt\s*!important;/);
  assert.match(css, /#printable-receipt\s+\.text-lg\s*\{\s*font-size:\s*15pt\s*!important;/);
});

test('4) نقطة البيع تفتح نافذة تأكيد قبل حفظ الفاتورة والرجوع يبقي السلة سليمة', async () => {
  const createdPayloads = [];
  const harness = createReactHarness();
  const product = {
    id: 'p1',
    name: 'سمك بلطي',
    barcode: '1111',
    categoryId: null,
    category: 'أسماك',
    preparationIds: [],
    costPrice: 60,
    extraCost: 0,
    salePrice: 100,
    openingStock: 10,
    currentStock: 10,
    minStockAlert: 1,
    unit: 'كيلو',
    createdAt: '',
  };
  const shopState = {
    products: [product],
    categories: [],
    preparations: [],
    features: { preparations: true, returns: false },
    getProductPreparations: () => [],
    customers: [],
    shopName: 'السطوحي',
    shopTimezone: 'Africa/Cairo',
    isDateLocked: () => ({ locked: false }),
    createSaleInvoice: async (payload) => {
      createdPayloads.push(payload);
      return { ok: true, invoice: { id: 'inv-1', items: [] } };
    },
    activeDrawer: { id: 'd1', status: 'open', openedAt: '2026-12-29T08:00:00Z' },
    drawerSessions: [],
    reopenDrawerSession: async () => ({ ok: true }),
    addCustomer: async () => ({ ok: false }),
    can: () => true,
    isInitialLoading: false,
  };

  const mod = loadTsModule('app/sales/new/page.tsx', createCommonMocks(harness.ReactMock, shopState));
  let tree = harness.render(mod.default);

  const cardBtn = findAll(tree, (el) => el.type === 'button' && getText(el).includes('سمك بلطي'))[0];
  cardBtn.props.onClick();
  tree = harness.rerender();

  const completeBtn = findAll(tree, (el) => el.type === 'button' && getText(el).includes('إتمام وحفظ الفاتورة'))[0];
  completeBtn.props.onClick();
  tree = harness.rerender();

  assert.strictEqual(createdPayloads.length, 0);
  const dialog = findAll(tree, (el) => el.props['data-dialog'] === 'open')[0];
  assert.ok(dialog);
  assert.ok(getText(dialog).includes('هتفوّت فاتورة بـ 100.00 ج.م فيها 1 صنف. متأكد؟'));

  // الضغط على «رجوع» يغلق النافذة ويبقي السلة سليمة
  const backBtn = findAll(dialog, (el) => el.type === 'button' && getText(el).trim() === 'رجوع')[0];
  backBtn.props.onClick();
  tree = harness.rerender();
  assert.strictEqual(findAll(tree, (el) => el.props['data-dialog'] === 'open').length, 0);
  assert.ok(getText(tree).includes('سلة الفاتورة (1 أصناف)'));
  assert.strictEqual(createdPayloads.length, 0);

  // التأكيد يحفظ الفاتورة مرة واحدة
  const completeBtn2 = findAll(tree, (el) => el.type === 'button' && getText(el).includes('إتمام وحفظ الفاتورة'))[0];
  completeBtn2.props.onClick();
  tree = harness.rerender();
  const confirmBtn = findAll(tree, (el) => el.type === 'button' && getText(el).includes('تأكيد وإتمام البيع'))[0];
  await confirmBtn.props.onClick();
  assert.strictEqual(createdPayloads.length, 1);
});

test('5) ميجريشن 0026 و RBAC: sales.cancel و cancel_sale_invoice مع رفض الفاتورة المرتجعة وعدم تعديل أي جدول', () => {
  const rbac = loadTsModule('lib/rbac.ts');
  assert.ok(rbac.ALL_PERMISSIONS.includes('sales.cancel'));
  assert.ok(!rbac.DEFAULT_ROLE_PERMISSIONS.cashier.includes('sales.cancel'));
  assert.ok(!rbac.DEFAULT_ROLE_PERMISSIONS.accountant.includes('sales.cancel'));
  assert.ok(rbac.DEFAULT_ROLE_PERMISSIONS.admin.includes('sales.cancel'));

  const sql = readRepo('supabase/migrations/20261229_000026_cancel_sale_invoice.sql');
  assert.ok(sql.includes("'sales.cancel'"));
  assert.ok(sql.includes('CREATE OR REPLACE FUNCTION public.cancel_sale_invoice('));
  assert.ok(sql.includes("char_length(v_reason) < 10"));
  assert.ok(
    sql.includes(
      'لا يمكن إلغاء فاتورة عليها مرتجع. لا توجد طريقة لعكس المرتجع في النظام، فصحّحها من سجل المرتجعات أو راجع الإدارة.'
    )
  );
  assert.ok(sql.includes('public.record_stock_movement('));
  assert.ok(sql.includes("SET status = 'cancelled'"));
  assert.ok(sql.includes('public.recompute_drawer_session_totals('));
  assert.ok(sql.includes("'CANCEL'"));
  assert.ok(sql.includes('REVOKE ALL ON FUNCTION public.cancel_sale_invoice(UUID, TEXT) FROM PUBLIC, anon;'));
  assert.ok(sql.includes('GRANT EXECUTE ON FUNCTION public.cancel_sale_invoice(UUID, TEXT) TO authenticated, service_role;'));
  assert.ok(!/ALTER\s+TABLE/i.test(sql), 'ميجريشن 0026 لا يجب أن تعدل أي جدول');
  assert.ok(!/CREATE\s+TABLE/i.test(sql), 'ميجريشن 0026 لا يجب أن تنشئ أي جدول');
});

test('6) ربط عنوان المحل (address) عبر API الإعدادات والمتجر وشاشة الإعدادات', () => {
  const settingsApiSrc = readRepo('src/app/api/settings/shop/route.ts');
  assert.ok(settingsApiSrc.includes('hasAddress'));
  assert.ok(settingsApiSrc.includes('rawAddress.length > 200'));
  assert.ok(settingsApiSrc.includes('dbUpdates.address = rawAddress'));
  assert.ok(settingsApiSrc.includes('SETTINGS_UPDATE'));

  const syncSrc = readRepo('src/lib/supabase/shop-sync.ts');
  assert.ok(syncSrc.includes('shopAddress: string;'));
  assert.ok(syncSrc.includes('.address'));

  const storeSrc = readRepo('src/lib/store/shop-store.tsx');
  assert.ok(storeSrc.includes('shopAddress: string;'));
  assert.ok(storeSrc.includes('updateShopAddress'));
  assert.ok(storeSrc.includes('setShopAddress('));

  const settingsPageSrc = readRepo('src/app/settings/page.tsx');
  assert.ok(settingsPageSrc.includes('عنوان المحل'));
  assert.ok(settingsPageSrc.includes('حفظ عنوان المحل'));
  assert.ok(settingsPageSrc.includes('maxLength={200}'));
});

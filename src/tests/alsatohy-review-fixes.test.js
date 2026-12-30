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
    if (req.startsWith('./') || req.startsWith('../')) {
      const resolvedBase = path.resolve(path.dirname(fullPath), req);
      const tsPath = `${resolvedBase}.ts`;
      if (fs.existsSync(tsPath)) {
        const rel = path.relative(path.resolve(__dirname, '..'), tsPath);
        return loadTsModule(rel, extraMocks);
      }
      const tsxPath = `${resolvedBase}.tsx`;
      if (fs.existsSync(tsxPath)) {
        const rel = path.relative(path.resolve(__dirname, '..'), tsxPath);
        return loadTsModule(rel, extraMocks);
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

function createDeferred() {
  let resolve;
  const promise = new Promise((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function createCommonMocks(ReactMock, shopState, toastSpy) {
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
    xlsx: { utils: { book_new: () => ({}), json_to_sheet: () => ({}), book_append_sheet() {} } },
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
              { 'data-dialog': 'open', 'data-title': title },
              ReactMock.createElement('h3', null, title),
              ...(children || [])
            )
          : null,
    },
    '@/components/ui/skeleton': {
      PosSkeleton: () => null,
      TableSkeletonRows: () => null,
      TablePageSkeleton: () => null,
      FormReportSkeleton: () => null,
    },
    '@/components/motion/toast-provider': {
      useToast: () => ({
        successToast: (msg) => toastSpy && toastSpy.success.push(msg),
        errorToast: (msg) => toastSpy && toastSpy.error.push(msg),
      }),
    },
    '@/lib/motion': { LIST_ITEM_TRANSITION: {} },
    '@/lib/formatters': {
      formatCurrency: (n) => `${Number(n || 0).toFixed(2)} ج.م`,
      formatNumber: (n) => String(n ?? 0),
      formatArabicDate: (d) => String(d),
      formatArabicDateTime: (d) => String(d),
      formatArabicDateParts: (d) => ({ date: String(d || ''), time: '' }),
      formatUserGreeting: (name) => (name ? `أهلًا يا ${name}` : 'أهلًا بك'),
    },
    '@/lib/timezone': {
      DEFAULT_SHOP_TIMEZONE: 'Africa/Cairo',
      getShopTodayDateKey: () => '2026-12-30',
      getShopCurrentMonthKey: () => '2026-12',
      toShopDateKey: (v) => String(v || '').slice(0, 10),
      shiftShopDateKey: (key, delta) => {
        const dt = new Date(`${key}T12:00:00Z`);
        dt.setUTCDate(dt.getUTCDate() + delta);
        return dt.toISOString().slice(0, 10);
      },
    },
    '@/lib/export-feedback': {
      triggerPrintDialog: () => ({ ok: true, message: 'ok' }),
      triggerWorkbookDownload: () => ({ ok: true, message: 'ok' }),
    },
  };
}

test('B) قفل الشهر يمنع جميع حركات الموظفين ويُبقي نافذة صرف الراتب مفتوحة برسالة عربية واضحة', async () => {
  const storeSrc = readRepo('src/lib/store/shop-store.tsx');
  const addStart = storeSrc.indexOf('const addEmployeeTransaction = async (');
  const addEnd = storeSrc.indexOf('const deleteEmployeeTransaction = async (', addStart);
  const addBody = storeSrc.slice(addStart, addEnd);
  assert.ok(
    addBody.includes("monthlyCloses.some((m) => m.monthKey === txMonthKey && m.status === 'closed')"),
    'addEmployeeTransaction يجب أن يفحص قفل الشهر قبل أي كتابة'
  );
  assert.ok(
    addBody.includes('مقفل بالفعل؛ مسير المرتبات للقراءة فقط حتى إعادة فتح الشهر.'),
    'يجب إعادة الرسالة العربية لقفل الشهر'
  );
  const delStart = addEnd;
  const delEnd = storeSrc.indexOf('const updateOnlineOrderShippingCompany = async (', delStart);
  const delBody = storeSrc.slice(delStart, delEnd);
  assert.ok(
    delBody.includes("monthlyCloses.some((m) => m.monthKey === txMonthKey && m.status === 'closed')"),
    'deleteEmployeeTransaction يجب أن يفحص قفل الشهر قبل الحذف'
  );

  // التحقق من واجهة /employees/payroll عند قفل الشهر
  let calls = 0;
  const toasts = { success: [], error: [] };
  const h = createReactHarness();
  const payrollMod = loadTsModule(
    'app/employees/payroll/page.tsx',
    createCommonMocks(
      h.ReactMock,
      {
        employees: [{ id: 'e1', name: 'أحمد', role: 'كاشير', salary: 3000, paydayDay: 1, active: true }],
        employeeTransactions: [],
        monthlyCloses: [{ id: 'mc-1', monthKey: '2026-12', status: 'closed' }],
        addEmployeeTransaction: async () => {
          calls++;
          return { ok: true };
        },
        can: () => true,
        isInitialLoading: false,
        shopTimezone: 'Africa/Cairo',
      },
      toasts
    )
  );
  let tree = h.render(payrollMod.default);
  findAll(tree, (el) => el.type === 'button' && getText(el).includes('صرف'))[0].props.onClick();
  tree = h.rerender();
  const form = findAll(tree, (el) => el.type === 'form')[0];
  await form.props.onSubmit({ preventDefault() {} });
  tree = h.rerender();

  assert.strictEqual(calls, 0, 'لا يجب الكتابة عند إقفال الشهر');
  const dialog = findAll(tree, (el) => el.props['data-dialog'] === 'open')[0];
  assert.ok(dialog, 'يجب إبقاء نافذة صرف الراتب مفتوحة عند الرفض');
  assert.ok(getText(dialog).includes('شهر 2026-12 مقفل بالفعل'));
});

test('C) فاتورة الدليفري تحفظ اسم العميل الحقيقي (بدون «عميل») وتعرضه في السجل والتفاصيل والإيصال', async () => {
  const storeSrc = readRepo('src/lib/store/shop-store.tsx');
  const csStart = storeSrc.indexOf('const createSaleInvoice = async (');
  const csEnd = storeSrc.indexOf('const createSaleReturn = async (', csStart);
  const csBody = storeSrc.slice(csStart, csEnd);
  assert.ok(!csBody.includes("|| 'عميل'"), 'يجب إزالة الـ fallback الصامت "عميل"');
  assert.ok(csBody.includes("تعذر تحديد اسم العميل للفاتورة."));

  const capturedInvoices = [];
  const toasts = { success: [], error: [] };
  const hPos = createReactHarness();
  const posMod = loadTsModule(
    'app/sales/new/page.tsx',
    createCommonMocks(
      hPos.ReactMock,
      {
        products: [
          {
            id: 'p1',
            name: 'سمك بلطي',
            barcode: '123',
            categoryId: null,
            category: 'أسماك',
            preparationIds: [],
            costPrice: 50,
            extraCost: 0,
            salePrice: 100,
            openingStock: 10,
            currentStock: 10,
            minStockAlert: 1,
            unit: 'كيلو',
            createdAt: '',
          },
        ],
        categories: [],
        features: { preparations: true, returns: false, delivery: true },
        getProductPreparations: () => [],
        customers: [], // لا يحتوي بعد على العميل الذي سيُنشأ الآن
        shopName: 'السطوحي',
        shopTimezone: 'Africa/Cairo',
        isDateLocked: () => ({ locked: false }),
        addCustomer: async () => ({ ok: true, customer: { id: 'c-new', name: 'خالد وليد', phone: '01036616151', currentBalance: 0 } }),
        createSaleInvoice: async (payload) => {
          capturedInvoices.push(payload);
          return {
            ok: true,
            invoice: {
              id: 'inv-real-1',
              invoiceNumber: 'INV-2026-00050',
              customerId: payload.customerId,
              customerName: payload.customerName,
              subtotal: 100,
              discount: 0,
              totalAmount: 100,
              paidAmount: 0,
              remainingAmount: 100,
              paymentMethod: 'pending',
              status: 'completed',
              createdAt: '2026-12-30T10:00:00Z',
              items: [],
            },
          };
        },
        createDeliveryOrder: async () => ({ ok: true, deliveryId: 'del-50' }),
        activeDrawer: { id: 'd1', status: 'open', openedAt: '2026-12-30T08:00:00Z' },
        drawerSessions: [],
        reopenDrawerSession: async () => ({ ok: true }),
        can: () => true,
        isInitialLoading: false,
      },
      toasts
    )
  );

  let tree = hPos.render(posMod.default);
  findAll(tree, (el) => el.type === 'button' && getText(el).trim() === 'دليفري')[0].props.onClick();
  tree = hPos.rerender();
  findAll(tree, (el) => el.type === 'button' && getText(el).includes('سمك بلطي'))[0].props.onClick();
  findAll(tree, (el) => el.type === 'input' && el.props.id === 'pos-delivery-name')[0].props.onChange({ target: { value: 'خالد وليد' } });
  findAll(tree, (el) => el.type === 'input' && el.props.id === 'pos-delivery-phone')[0].props.onChange({ target: { value: '01036616151' } });
  findAll(tree, (el) => el.type === 'input' && el.props.id === 'pos-delivery-address')[0].props.onChange({ target: { value: 'دمياط الجديدة، سوق الكفراوي' } });
  tree = hPos.rerender();
  findAll(tree, (el) => el.type === 'button' && getText(el).includes('إتمام وحفظ الفاتورة'))[0].props.onClick();
  tree = hPos.rerender();
  await findAll(tree, (el) => el.type === 'button' && getText(el).includes('تأكيد وإتمام البيع'))[0].props.onClick();

  assert.strictEqual(capturedInvoices.length, 1);
  assert.strictEqual(capturedInvoices[0].customerId, 'c-new');
  assert.strictEqual(capturedInvoices[0].customerName, 'خالد وليد');

  // سجل الفواتير والإيصال يعرضان «خالد وليد»
  const savedInv = {
    id: 'inv-real-1',
    invoiceNumber: 'INV-2026-00050',
    customerId: 'c-new',
    customerName: 'خالد وليد',
    subtotal: 100,
    discount: 0,
    totalAmount: 100,
    paidAmount: 0,
    remainingAmount: 100,
    paymentMethod: 'pending',
    status: 'completed',
    createdAt: '2026-12-30T10:00:00Z',
    items: [],
  };
  const hSales = createReactHarness();
  const salesMod = loadTsModule(
    'app/sales/page.tsx',
    createCommonMocks(hSales.ReactMock, {
      products: [],
      salesInvoices: [savedInv],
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
      collectInvoicePayment: async () => ({ ok: false }),
      can: () => true,
      isInitialLoading: false,
    })
  );
  let sTree = hSales.render(salesMod.default);
  assert.ok(getText(sTree).includes('خالد وليد'));
  findAll(sTree, (el) => el.type === 'button' && getText(el).includes('التفاصيل'))[0].props.onClick();
  sTree = hSales.rerender();
  assert.ok(getText(findAll(sTree, (el) => el.props['data-dialog'] === 'open')[0]).includes('خالد وليد'));

  const hPrint = createReactHarness();
  const printMod = loadTsModule(
    'components/invoice-print-view.tsx',
    createCommonMocks(hPrint.ReactMock, { shopName: 'السطوحي', shopAddress: '', deliveryOrders: [] })
  );
  const printText = getText(hPrint.render(printMod.InvoicePrintView, { invoice: savedInv, onClose: () => {} }));
  assert.ok(printText.includes('العميل: خالد وليد'));
});

test('D) الشاشات الخمس تغلق النافذة وتصفر الحقول في نفس اللحظة وتتجاهل النقر المزدوج أثناء الحفظ', async () => {
  // 1) نقطة البيع (دليفري)
  {
    const d1 = createDeferred();
    let calls = 0;
    const toasts = { success: [], error: [] };
    const h = createReactHarness();
    const mod = loadTsModule(
      'app/sales/new/page.tsx',
      createCommonMocks(
        h.ReactMock,
        {
          products: [{ id: 'p1', name: 'سمك', barcode: '', categoryId: null, category: 'عام', preparationIds: [], costPrice: 10, extraCost: 0, salePrice: 50, openingStock: 5, currentStock: 5, minStockAlert: 1, unit: 'كيلو', createdAt: '' }],
          categories: [],
          features: { preparations: true, returns: false, delivery: true },
          getProductPreparations: () => [],
          customers: [{ id: 'c1', name: 'محمود', phone: '01012345678', currentBalance: 0 }],
          shopName: 'السطوحي',
          shopTimezone: 'Africa/Cairo',
          isDateLocked: () => ({ locked: false }),
          addCustomer: async () => ({ ok: false }),
          createSaleInvoice: () => {
            calls++;
            return d1.promise;
          },
          createDeliveryOrder: async () => ({ ok: true, deliveryId: 'del-1' }),
          activeDrawer: { id: 'd1', status: 'open', openedAt: '2026-12-30T08:00:00Z' },
          drawerSessions: [],
          reopenDrawerSession: async () => ({ ok: true }),
          can: () => true,
          isInitialLoading: false,
        },
        toasts
      )
    );
    let tree = h.render(mod.default);
    findAll(tree, (el) => el.type === 'button' && getText(el).trim() === 'دليفري')[0].props.onClick();
    tree = h.rerender();
    findAll(tree, (el) => el.type === 'button' && getText(el).includes('سمك'))[0].props.onClick();
    findAll(tree, (el) => el.type === 'input' && el.props.id === 'pos-delivery-name')[0].props.onChange({ target: { value: 'محمود' } });
    findAll(tree, (el) => el.type === 'input' && el.props.id === 'pos-delivery-phone')[0].props.onChange({ target: { value: '01012345678' } });
    findAll(tree, (el) => el.type === 'input' && el.props.id === 'pos-delivery-address')[0].props.onChange({ target: { value: 'شارع النيل 5' } });
    tree = h.rerender();
    findAll(tree, (el) => el.type === 'button' && getText(el).includes('إتمام وحفظ الفاتورة'))[0].props.onClick();
    tree = h.rerender();
    const confirmBtn = findAll(tree, (el) => el.type === 'button' && getText(el).includes('تأكيد وإتمام البيع'))[0];
    const p1 = confirmBtn.props.onClick();
    const p2 = confirmBtn.props.onClick();
    assert.strictEqual(calls, 1, 'POS يجب أن يتجاهل الضغطة الثانية أثناء الحفظ');
    d1.resolve({ ok: true, invoice: { id: 'inv-1', invoiceNumber: 'INV-1', customerName: 'محمود', items: [] } });
    await Promise.all([p1, p2]);
    tree = h.rerender();
    assert.strictEqual(findAll(tree, (el) => el.props['data-dialog'] === 'open').length, 0, 'POS يجب إغلاق حوار التأكيد فوراً');
    assert.ok(toasts.success.length >= 1, 'POS يجب إظهار toast نجاح');
  }

  // 2) الهالك (/inventory/damaged)
  {
    const d1 = createDeferred();
    let calls = 0;
    const toasts = { success: [], error: [] };
    const h = createReactHarness();
    const mod = loadTsModule(
      'app/inventory/damaged/page.tsx',
      createCommonMocks(
        h.ReactMock,
        {
          products: [{ id: 'p1', name: 'سمك', costPrice: 20, extraCost: 0, currentStock: 5, unit: 'كيلو' }],
          damagedItems: [],
          addDamagedItem: () => {
            calls++;
            return d1.promise;
          },
          can: () => true,
          isInitialLoading: false,
          shopTimezone: 'Africa/Cairo',
          currentUserName: 'المدير',
        },
        toasts
      )
    );
    let tree = h.render(mod.default);
    findAll(tree, (el) => el.type === 'button' && getText(el).includes('تسجيل صنف هالك'))[0].props.onClick();
    tree = h.rerender();
    const form = findAll(tree, (el) => el.type === 'form')[0];
    const p1 = form.props.onSubmit({ preventDefault() {} });
    const p2 = form.props.onSubmit({ preventDefault() {} });
    assert.strictEqual(calls, 1, 'الهالك يجب أن يتجاهل الضغطة الثانية أثناء الحفظ');
    d1.resolve({ ok: true });
    await Promise.all([p1, p2]);
    tree = h.rerender();
    assert.strictEqual(findAll(tree, (el) => el.props['data-dialog'] === 'open').length, 0, 'الهالك يجب إغلاق النافذة فوراً');
    assert.ok(toasts.success.length >= 1, 'الهالك يجب إظهار toast نجاح');
  }

  // 3) فاتورة المشتريات (/suppliers)
  {
    const d1 = createDeferred();
    let calls = 0;
    const toasts = { success: [], error: [] };
    const h = createReactHarness();
    const mod = loadTsModule(
      'app/suppliers/page.tsx',
      createCommonMocks(
        h.ReactMock,
        {
          shopTimezone: 'Africa/Cairo',
          suppliers: [{ id: 's1', name: 'مورد 1', phone: '01011112222', owedBalance: 0 }],
          products: [{ id: 'p1', name: 'سمك', costPrice: 20, extraCost: 0, salePrice: 40, currentStock: 5, unit: 'كيلو' }],
          purchaseInvoices: [],
          supplierPayments: [],
          liveExpectedCash: 1000,
          currentUserName: 'المدير',
          addSupplier: async () => ({ ok: true }),
          addSupplierPayment: async () => ({ ok: true }),
          createPurchaseInvoice: () => {
            calls++;
            return d1.promise;
          },
          can: () => true,
          isInitialLoading: false,
        },
        toasts
      )
    );
    let tree = h.render(mod.default);
    findAll(tree, (el) => el.type === 'button' && getText(el).includes('فاتورة توريد'))[0].props.onClick();
    tree = h.rerender();
    // تعبئة بند واحد داخل النافذة والضغط على «آجل (0)» لتجنب طلب المبلغ المسدد
    let pDlg = findAll(tree, (el) => el.props['data-dialog'] === 'open')[0];
    findAll(pDlg, (el) => el.type === 'select')[0].props.onChange({ target: { value: 'p1' } });
    tree = h.rerender();
    pDlg = findAll(tree, (el) => el.props['data-dialog'] === 'open')[0];
    findAll(pDlg, (el) => el.type === 'button' && getText(el).includes('آجل (0)'))[0].props.onClick();
    tree = h.rerender();
    const form = findAll(tree, (el) => el.type === 'form')[0];
    const p1 = form.props.onSubmit({ preventDefault() {} });
    const p2 = form.props.onSubmit({ preventDefault() {} });
    assert.strictEqual(calls, 1, 'المشتريات يجب أن تتجاهل الضغطة الثانية أثناء الحفظ');
    d1.resolve({ ok: true });
    await Promise.all([p1, p2]);
    tree = h.rerender();
    assert.strictEqual(findAll(tree, (el) => el.props['data-dialog'] === 'open').length, 0, 'المشتريات يجب إغلاق النافذة فوراً');
    assert.ok(toasts.success.length >= 1, 'المشتريات يجب إظهار toast نجاح');
  }

  // 4) مسحوبات المالك (/withdrawals)
  {
    const d1 = createDeferred();
    let calls = 0;
    const toasts = { success: [], error: [] };
    const h = createReactHarness();
    const mod = loadTsModule(
      'app/withdrawals/page.tsx',
      createCommonMocks(
        h.ReactMock,
        {
          shopTimezone: 'Africa/Cairo',
          shopOwners: [{ id: 'o1', name: 'خالد', isActive: true }],
          ownerWithdrawals: [],
          drawerSessions: [{ id: 'd1', openedAt: '2026-12-30T08:00:00Z', status: 'open', openingCash: 1000, cashDebtPayments: 0 }],
          salesInvoices: [],
          salesReturns: [],
          onlineOrders: [],
          shippingSettlements: [],
          expenses: [],
          supplierPayments: [],
          employeeTransactions: [],
          closingAdjustments: [],
          invoicePayments: [],
          addOwnerWithdrawal: () => {
            calls++;
            return d1.promise;
          },
          updateOwnerWithdrawal: async () => ({ ok: true }),
          deleteOwnerWithdrawal: async () => ({ ok: true }),
          isDateLocked: () => ({ locked: false }),
          can: () => true,
          isInitialLoading: false,
        },
        toasts
      )
    );
    let tree = h.render(mod.default);
    findAll(tree, (el) => el.type === 'button' && getText(el).includes('تسجيل سحب'))[0].props.onClick();
    tree = h.rerender();
    findAll(tree, (el) => el.type === 'input' && el.props.type === 'number')[0].props.onChange({ target: { value: '100' } });
    tree = h.rerender();
    const form = findAll(tree, (el) => el.type === 'form')[0];
    const p1 = form.props.onSubmit({ preventDefault() {} });
    const p2 = form.props.onSubmit({ preventDefault() {} });
    assert.strictEqual(calls, 1, 'المسحوبات يجب أن تتجاهل الضغطة الثانية أثناء الحفظ');
    d1.resolve({ ok: true });
    await Promise.all([p1, p2]);
    tree = h.rerender();
    assert.strictEqual(findAll(tree, (el) => el.props['data-dialog'] === 'open').length, 0, 'المسحوبات يجب إغلاق النافذة فوراً');
    assert.ok(toasts.success.length >= 1, 'المسحوبات يجب إظهار toast نجاح');
  }

  // 5) صرف الراتب (/employees/payroll)
  {
    const d1 = createDeferred();
    let calls = 0;
    const toasts = { success: [], error: [] };
    const h = createReactHarness();
    const mod = loadTsModule(
      'app/employees/payroll/page.tsx',
      createCommonMocks(
        h.ReactMock,
        {
          employees: [{ id: 'e1', name: 'أحمد', role: 'كاشير', salary: 3000, paydayDay: 1, active: true }],
          employeeTransactions: [],
          monthlyCloses: [],
          addEmployeeTransaction: () => {
            calls++;
            return d1.promise;
          },
          can: () => true,
          isInitialLoading: false,
          shopTimezone: 'Africa/Cairo',
        },
        toasts
      )
    );
    let tree = h.render(mod.default);
    findAll(tree, (el) => el.type === 'button' && getText(el).includes('صرف'))[0].props.onClick();
    tree = h.rerender();
    const form = findAll(tree, (el) => el.type === 'form')[0];
    const p1 = form.props.onSubmit({ preventDefault() {} });
    const p2 = form.props.onSubmit({ preventDefault() {} });
    assert.strictEqual(calls, 1, 'الرواتب يجب أن تتجاهل الضغطة الثانية أثناء الحفظ');
    d1.resolve({ ok: true });
    await Promise.all([p1, p2]);
    tree = h.rerender();
    assert.strictEqual(findAll(tree, (el) => el.props['data-dialog'] === 'open').length, 0, 'الرواتب يجب إغلاق النافذة فوراً');
    assert.ok(toasts.success.length >= 1, 'الرواتب يجب إظهار toast نجاح');
  }
});

test('E) صفحة الدرج تفصّل تحصيلات الفواتير المعلقة كاش وخارج الدرج لتطابق الإجمالي', () => {
  const h = createReactHarness();
  const drawerMod = loadTsModule(
    'app/drawer/page.tsx',
    createCommonMocks(h.ReactMock, {
      currentUserName: 'المدير',
      shopTimezone: 'Africa/Cairo',
      closingVarianceThreshold: 100,
      activeDrawer: {
        id: 'ds-1',
        sessionNumber: 1,
        openedAt: '2026-12-30T08:00:00Z',
        closedAt: null,
        status: 'open',
        openingCash: 500,
        cashSales: 0,
        cashDebtPayments: 0,
        cashExpenses: 0,
        cashSupplierPayments: 0,
        cashReturns: 0,
        cashWithdrawals: 0,
        cashEmployeePayments: 0,
        walletTotal: 0,
        instapayTotal: 0,
        expectedCash: 500,
        actualCash: null,
        difference: null,
      },
      drawerSessions: [],
      salesInvoices: [
        { id: 'i1', drawerSessionId: 'ds-1', createdAt: '2026-12-30T09:00:00Z', status: 'completed', paymentMethod: 'cash', paidAmount: 300 },
      ],
      salesReturns: [],
      customerPayments: [
        { id: 'cp1', paymentMethod: 'cash', amount: 100, createdAt: '2026-12-30T09:30:00Z' },
      ],
      invoicePayments: [
        { id: 'ip1', drawerSessionId: 'ds-1', businessDate: '2026-12-30', method: 'cash', amount: 200 },
        { id: 'ip2', drawerSessionId: 'ds-1', businessDate: '2026-12-30', method: 'wallet', amount: 75 },
        { id: 'ip3', drawerSessionId: 'ds-1', businessDate: '2026-12-30', method: 'instapay', amount: 50 },
        { id: 'ip4', drawerSessionId: 'ds-1', businessDate: '2026-12-30', method: 'card', amount: 125 },
      ],
      expenses: [
        { id: 'ex1', drawerSessionId: 'ds-1', createdAt: '2026-12-30T10:00:00Z', date: '2026-12-30', paymentMethod: 'cash', isCash: true, amount: 150 },
      ],
      supplierPayments: [],
      employeeTransactions: [],
      ownerWithdrawals: [],
      openNewDrawerSession: async () => ({ ok: true }),
      closeDrawerSession: async () => ({ ok: true }),
      reopenDrawerSession: async () => ({ ok: true }),
      can: () => true,
      isInitialLoading: false,
    })
  );

  const text = getText(h.render(drawerMod.default));
  assert.ok(text.includes('950.00 ج.م'), 'المتوقع = 500 + (300 + 100 + 200) - 150 = 950');
  assert.ok(text.includes('+600.00 ج.م'), 'إجمالي الوارد كاش = 300 + 100 + 200 = 600');
  assert.ok(text.includes('المبيعات النقدية:300.00 ج.م'));
  assert.ok(text.includes('سداد ديون العملاء:100.00 ج.م'));
  assert.ok(text.includes('تحصيلات الفواتير المعلقة (كاش):200.00 ج.م'));
  assert.ok(text.includes('250.00 ج.م'), 'خارج الدرج = 75 + 50 + 125 = 250');
  assert.ok(text.includes('فيزا (خارج الدرج):125.00 ج.م'));
});

test('F) رفض حفظ مسودة الجرد في يوم مقفل يظهر رسالة الجرد الخاصة داخل النافذة ولا يكتب شيئاً', async () => {
  const storeSrc = readRepo('src/lib/store/shop-store.tsx');
  const spStart = storeSrc.indexOf('const savePhysicalCountDraft = async (');
  const spEnd = storeSrc.indexOf('const approvePhysicalCount = async (', spStart);
  const spBody = storeSrc.slice(spStart, spEnd);
  assert.ok(spBody.includes('الجرد الفعلي يحتاج أن يكون اليوم مفتوحاً'));

  let saveCalls = 0;
  const h = createReactHarness();
  const invMod = loadTsModule(
    'app/inventory/page.tsx',
    createCommonMocks(h.ReactMock, {
      currentUserName: 'المدير',
      shopTimezone: 'Africa/Cairo',
      products: [{ id: 'p1', name: 'سمك', costPrice: 20, extraCost: 0, openingStock: 5, currentStock: 5, unit: 'كيلو' }],
      stockMovements: [],
      physicalCounts: [],
      savePhysicalCountDraft: async () => {
        saveCalls++;
        return { ok: true };
      },
      approvePhysicalCount: async () => ({ ok: true }),
      isDateLocked: () => ({ locked: true, scope: 'daily', isToday: true, lockedDate: '2026-12-30' }),
      can: () => true,
      isInitialLoading: false,
    })
  );

  let tree = h.render(invMod.default);
  findAll(tree, (el) => el.type === 'button' && getText(el).includes('بدء جرد فعلي جديد'))[0].props.onClick();
  tree = h.rerender();
  findAll(tree, (el) => el.type === 'input' && el.props.type === 'number')[0].props.onChange({ target: { value: '4' } });
  tree = h.rerender();
  await findAll(tree, (el) => el.type === 'button' && getText(el).includes('حفظ مسودة الجرد للمراجعة'))[0].props.onClick();
  tree = h.rerender();

  assert.strictEqual(saveCalls, 0, 'لا يجب استدعاء الحفظ عند قفل اليوم');
  const alertEl = findAll(tree, (el) => el.props && el.props.role === 'alert')[0];
  assert.ok(alertEl, 'يجب عرض رسالة الرفض inline داخل نافذة الجرد');
  assert.ok(getText(alertEl).includes('الجرد الفعلي يحتاج أن يكون اليوم مفتوحاً'));
});

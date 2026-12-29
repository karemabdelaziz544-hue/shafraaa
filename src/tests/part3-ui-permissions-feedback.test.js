const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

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
      if (!(idx in refs)) {
        refs[idx] = { current: initial };
      }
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
      get: (_target, prop) => {
        if (prop === '__esModule') return true;
        return () => ReactMock.createElement('svg', { 'data-icon': String(prop) });
      },
    }
  );

  const formatters = loadTsModule('lib/formatters.ts');
  const timezone = loadTsModule('lib/timezone.ts');
  const exportFeedback = loadTsModule('lib/export-feedback.ts');

  const motionProxy = {
    AnimatePresence: ({ children }) => ReactMock.createElement(ReactMock.Fragment, null, ...(children || [])),
    m: new Proxy(
      {},
      {
        get: (_t, prop) => (props) =>
          ReactMock.createElement(String(prop), props, ...(props.children || [])),
      }
    ),
  };

  return {
    react: Object.assign({ default: ReactMock }, ReactMock),
    'next/link': ({ href, children, ...rest }) =>
      ReactMock.createElement('a', { href, ...rest }, ...(children || [])),
    'next/dynamic': () => () => null,
    'lucide-react': iconProxy,
    'framer-motion': motionProxy,
    xlsx: {
      utils: {
        book_new: () => ({}),
        json_to_sheet: (rows) => ({ rows }),
        book_append_sheet: () => { },
      },
      write: () => new Uint8Array([1, 2, 3, 4]),
      writeFile: () => { },
    },
    '@/lib/store/shop-store': {
      useShop: () => shopState,
    },
    '@/components/layout/theme-provider': {
      useTheme: () => ({ theme: 'light', setTheme: () => { } }),
    },
    '@/components/motion/toast-provider': {
      useToast: () => ({
        successToast: () => { },
        errorToast: () => { },
      }),
    },
    '@/components/motion/animated-number': {
      AnimatedNumber: ({ value }) => ReactMock.createElement('span', null, formatters.formatCurrency(value)),
    },
    '@/lib/motion': {
      LIST_ITEM_TRANSITION: { initial: {}, animate: {}, exit: {}, transition: {} },
    },
    '@/components/ui/button': {
      Button: ({ children, isLoading, saveState, savedText, ...rest }) =>
        ReactMock.createElement('button', { ...rest, 'data-loading': isLoading }, ...(children || [])),
    },
    '@/components/ui/input': {
      Input: ({ label, ...rest }) => ReactMock.createElement('input', { ...rest, 'aria-label': label }),
    },
    '@/components/ui/card': {
      Card: passthrough('div'),
      CardHeader: passthrough('div'),
      CardTitle: passthrough('div'),
      CardContent: passthrough('div'),
    },
    '@/components/ui/badge': {
      Badge: passthrough('span'),
    },
    '@/components/ui/dialog': {
      Dialog: ({ isOpen, title, children }) =>
        isOpen
          ? ReactMock.createElement('div', { 'data-dialog': title }, ...(children || []))
          : null,
    },
    '@/components/ui/skeleton': {
      TableSkeletonRows: () => null,
      FormReportSkeleton: () => null,
      PosSkeleton: () => null,
      TablePageSkeleton: () => null,
      Skeleton: () => null,
    },
    '@/lib/design-tokens': {
      ICON_TOKENS: { strokeWidth: 1.75 },
    },
    '@/lib/formatters': formatters,
    '@/lib/timezone': timezone,
    './timezone': timezone,
    '@/lib/export-feedback': exportFeedback,
    ...overrides,
  };
}

test('1) formatUserGreeting greets signed-in user and falls back to neutral greeting when unloaded', () => {
  const formatters = loadTsModule('lib/formatters.ts');
  assert.strictEqual(formatters.formatUserGreeting('اختبار كاشير'), 'أهلًا يا اختبار كاشير');
  assert.strictEqual(formatters.formatUserGreeting(''), 'أهلًا بك');
  assert.strictEqual(formatters.formatUserGreeting('   '), 'أهلًا بك');
  assert.strictEqual(formatters.formatUserGreeting(null), 'أهلًا بك');
  assert.strictEqual(formatters.formatUserGreeting(undefined), 'أهلًا بك');
  assert.strictEqual(formatters.formatUserGreeting('المستخدم'), 'أهلًا بك');
});

test('2) /customers, /reports, /drawer, /settings show signed-in cashier name or neutral greeting, never ownerName', () => {
  const pages = [
    'app/customers/page.tsx',
    'app/reports/page.tsx',
    'app/drawer/page.tsx',
    'app/settings/page.tsx',
  ];

  for (const pagePath of pages) {
    const cashierHarness = createReactHarness();
    const cashierState = {
      shopId: 'shop-1',
      shopName: 'متجر تجريبي',
      shopTimezone: 'Africa/Cairo',
      ownerName: 'كريم عبدالعزيز',
      currentUserName: 'اختبار كاشير',
      userEmail: 'cashier.test@shafraa-test.com',
      userRole: 'cashier',
      isSupabaseConfigured: true,
      cloudStatus: 'connected',
      cloudError: null,
      refreshFromCloud: async () => true,
      exportDatabaseJSON: () => '{}',
      restoreDatabaseJSON: () => true,
      resetToSampleData: () => { },
      updateSessionTimeout: async () => ({ ok: true }),
      updateClosingVarianceThreshold: async () => ({ ok: true }),
      updateShopName: async () => ({ ok: true }),
      addShopOwner: async () => ({ ok: true }),
      updateShopOwner: async () => ({ ok: true }),
      deleteShopOwner: async () => ({ ok: true }),
      customers: [],
      products: [],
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
      drawerSessions: [],
      shippingSettlements: [],
      employeeTransactions: [],
      closingAdjustments: [],
      activeDrawer: null,
      addCustomer: async () => ({ ok: true }),
      addCustomerPayment: async () => ({ ok: true }),
      openNewDrawerSession: async () => ({ ok: true }),
      closeDrawerSession: async () => ({ ok: true }),
      reopenDrawerSession: async () => ({ ok: true }),
      can: () => true,
      isInitialLoading: false,
    };

    const modCashier = loadTsModule(pagePath, createCommonUiMocks(cashierHarness.ReactMock, cashierState));
    const txtCashier = normText(cashierHarness.render(modCashier.default));
    assert.ok(
      txtCashier.includes('أهلًا يا اختبار كاشير'),
      `${pagePath}: يجب أن يرحب بالكاشير المسجل`
    );
    assert.ok(
      !txtCashier.includes('أهلًا يا كريم'),
      `${pagePath}: لا يجب أن يظهر اسم المالك كريم`
    );

    // عند عدم تحميل الملف الشخصي بعد، يجب إظهار ترحيب محايد وليس اسم المالك
    const loadingHarness = createReactHarness();
    const loadingState = { ...cashierState, currentUserName: '' };
    const modLoading = loadTsModule(pagePath, createCommonUiMocks(loadingHarness.ReactMock, loadingState));
    const txtLoading = normText(loadingHarness.render(modLoading.default));
    assert.ok(
      txtLoading.includes('أهلًا بك'),
      `${pagePath}: يجب إظهار ترحيب محايد عند عدم تحميل الاسم`
    );
    assert.ok(
      !txtLoading.includes('أهلًا يا كريم'),
      `${pagePath}: لا يجب أن يظهر اسم المالك قبل تحميل الملف الشخصي`
    );
  }
});

test('3) POS /sales/new disables discount input and excludes discount when lacking pos.apply_discount', () => {
  const harness = createReactHarness();
  const today = new Date().toISOString().slice(0, 10);
  const product = {
    id: 'p-1',
    name: 'منتج اختبار',
    barcode: '12345',
    category: 'عام',
    costPrice: 50,
    extraCost: 0,
    salePrice: 100,
    currentStock: 10,
    minStockAlert: 1,
    unit: 'قطعة',
  };

  const shopState = {
    products: [product],
    customers: [],
    shopName: 'متجر تجريبي',
    shopTimezone: 'Africa/Cairo',
    isDateLocked: () => ({ locked: false }),
    createSaleInvoice: async () => ({ ok: true }),
    activeDrawer: {
      id: 'd-1',
      openedAt: `${today}T08:00:00Z`,
      status: 'open',
      openingCash: 500,
    },
    drawerSessions: [],
    reopenDrawerSession: async () => ({ ok: true }),
    addCustomer: async () => ({ ok: true }),
    can: (perm) => perm !== 'pos.apply_discount',
    isInitialLoading: false,
  };

  const posMod = loadTsModule('app/sales/new/page.tsx', createCommonUiMocks(harness.ReactMock, shopState));
  let tree = harness.render(posMod.default);

  const discountInput = findAll(
    tree,
    (el) => el.type === 'input' && el.props.id === 'pos-overall-discount'
  )[0];
  assert.ok(discountInput, 'حقل الخصم يجب أن يوجد كـ input[type=number]');
  assert.strictEqual(discountInput.props.type, 'number');
  assert.strictEqual(discountInput.props.disabled, true);
  assert.strictEqual(discountInput.props.readOnly, true);
  assert.strictEqual(discountInput.props.value, '0');

  // محاولة الكتابة في حقل الخصم لا تغير القيمة
  discountInput.props.onChange({ target: { value: '5' } });
  tree = harness.rerender();
  const afterDiscountInput = findAll(
    tree,
    (el) => el.type === 'input' && el.props.id === 'pos-overall-discount'
  )[0];
  assert.strictEqual(afterDiscountInput.props.value, '0');

  const fullText = normText(tree);
  assert.ok(fullText.includes('الخصم غير مصرح به لحسابك'));
  const occurrences = fullText.split('الخصم غير مصرح به').length - 1;
  assert.strictEqual(occurrences, 1, 'يجب إظهار رسالة واضحة واحدة فقط');
});

test('4) Reports, Payroll, and Import show explicit feedback on print and Excel export', () => {
  let printed = 0;
  let downloaded = 0;
  const prevWindow = global.window;
  const prevDocument = global.document;
  const prevURL = global.URL;
  global.window = {
    print: () => {
      printed++;
    },
  };
  global.document = {
    body: {
      appendChild: () => { },
      removeChild: () => { },
    },
    createElement: () => ({
      href: '',
      download: '',
      style: {},
      click: () => {
        downloaded++;
      },
      parentNode: null,
    }),
  };
  global.URL = {
    createObjectURL: () => 'blob:mock-url',
    revokeObjectURL: () => { },
  };

  try {
    // 4a) Reports
    const rHarness = createReactHarness();
    const rState = {
      currentUserName: 'اختبار',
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
      can: () => true,
      isInitialLoading: false,
    };
    const rMod = loadTsModule('app/reports/page.tsx', createCommonUiMocks(rHarness.ReactMock, rState));
    let rTree = rHarness.render(rMod.default);

    const exportBtn = findAll(rTree, (el) => el.type === 'button' && normText(el).includes('تصدير إكسيل'))[0];
    assert.ok(exportBtn);
    exportBtn.props.onClick();
    rTree = rHarness.rerender();
    assert.strictEqual(downloaded, 1);
    assert.ok(normText(rTree).includes('تم تحميل الملف'));

    const printBtn = findAll(rTree, (el) => el.type === 'button' && normText(el).includes('طباعة PDF'))[0];
    assert.ok(printBtn);
    printBtn.props.onClick();
    rTree = rHarness.rerender();
    assert.strictEqual(printed, 1);
    assert.ok(normText(rTree).includes('تم فتح نافذة الطباعة'));

    // 4b) Payroll
    const pHarness = createReactHarness();
    const pState = {
      employees: [],
      employeeTransactions: [],
      addEmployeeTransaction: async () => ({ ok: true }),
      can: () => true,
      isInitialLoading: false,
      shopTimezone: 'Africa/Cairo',
    };
    const pMod = loadTsModule('app/employees/payroll/page.tsx', createCommonUiMocks(pHarness.ReactMock, pState));
    let pTree = pHarness.render(pMod.default);
    const pExportBtn = findAll(pTree, (el) => el.type === 'button' && normText(el).includes('تصدير Excel'))[0];
    assert.ok(pExportBtn);
    pExportBtn.props.onClick();
    pTree = pHarness.rerender();
    assert.strictEqual(downloaded, 2);
    assert.ok(normText(pTree).includes('تم تحميل الملف'));

    const pPrintBtn = findAll(pTree, (el) => el.type === 'button' && normText(el).includes('طباعة'))[0];
    assert.ok(pPrintBtn);
    pPrintBtn.props.onClick();
    pTree = pHarness.rerender();
    assert.strictEqual(printed, 2);
    assert.ok(normText(pTree).includes('تم فتح نافذة الطباعة'));

    // 4c) Import
    const iHarness = createReactHarness();
    const iState = {
      importDataFromExcel: async () => ({ ok: true }),
      products: [],
      customers: [],
      suppliers: [],
      currentUserName: 'اختبار',
      can: () => true,
    };
    const iMocks = createCommonUiMocks(iHarness.ReactMock, iState, {
      '@/lib/excel-importer': {
        parseExcelWorkbook: async () => [],
        revalidateSheetPreview: (s) => s,
        generateProductsTemplate: () => new Blob(['xlsx'], { type: 'application/octet-stream' }),
        generateCustomersTemplate: () => new Blob(['xlsx'], { type: 'application/octet-stream' }),
        generateSuppliersTemplate: () => new Blob(['xlsx'], { type: 'application/octet-stream' }),
        generateOpeningStockTemplate: () => new Blob(['xlsx'], { type: 'application/octet-stream' }),
        generateShopTemplateWorkbook: () => new Blob(['xlsx'], { type: 'application/octet-stream' }),
      },
    });
    const iMod = loadTsModule('app/import/page.tsx', iMocks);
    let iTree = iHarness.render(iMod.default);
    const tplBtn = findAll(
      iTree,
      (el) => el.type === 'button' && normText(el).includes('تحميل نموذج المنتجات')
    )[0];
    assert.ok(tplBtn);
    tplBtn.props.onClick();
    iTree = iHarness.rerender();
    assert.strictEqual(downloaded, 3);
    assert.ok(normText(iTree).includes('تم تحميل الملف'));
  } finally {
    global.window = prevWindow;
    global.document = prevDocument;
    global.URL = prevURL;
  }
});

test('5) /settings connection check shows explicit message + timestamp, and validates empty owner / unchanged shop name', async () => {
  let refreshCalls = 0;
  const harness = createReactHarness();
  const state = {
    shopId: 'shop-1',
    shopName: 'متجر تجريبي',
    shopTimezone: 'Africa/Cairo',
    currentUserName: 'المدير',
    ownerName: 'كريم',
    userEmail: 'demo@shafra.com',
    userRole: 'admin',
    isSupabaseConfigured: true,
    cloudStatus: 'connected',
    cloudError: null,
    refreshFromCloud: async () => {
      refreshCalls++;
      return true;
    },
    exportDatabaseJSON: () => '{}',
    restoreDatabaseJSON: () => true,
    resetToSampleData: () => { },
    can: () => true,
    sessionTimeoutMinutes: 120,
    updateSessionTimeout: async () => ({ ok: true }),
    closingVarianceThreshold: 100,
    updateClosingVarianceThreshold: async () => ({ ok: true }),
    updateShopName: async () => ({ ok: true }),
    shopOwners: [{ id: 'own-1', name: 'كريم', isActive: true, createdAt: '' }],
    ownerWithdrawals: [],
    addShopOwner: async () => ({ ok: true }),
    updateShopOwner: async () => ({ ok: true }),
    deleteShopOwner: async () => ({ ok: true }),
  };

  const mod = loadTsModule('app/settings/page.tsx', createCommonUiMocks(harness.ReactMock, state));
  let tree = harness.render(mod.default);

  const checkBtn = findAll(
    tree,
    (el) => el.type === 'button' && normText(el).includes('فحص الاتصال الآن')
  )[0];
  assert.ok(checkBtn, 'زر فحص الاتصال الآن يجب أن يكون موجوداً');
  await checkBtn.props.onClick();
  tree = harness.rerender();
  assert.strictEqual(refreshCalls, 1);
  const afterCheck = normText(tree);
  assert.ok(afterCheck.includes('تم فحص الاتصال بقاعدة البيانات بنجاح'));
  assert.ok(afterCheck.includes('آخر فحص:'));

  // حفظ اسم المحل بدون تغيير يعرض تنبيهاً واضحاً
  const shopNameForm = findAll(
    tree,
    (el) => el.type === 'form' && normText(el).includes('حفظ اسم المحل')
  )[0];
  await shopNameForm.props.onSubmit({ preventDefault() { } });
  tree = harness.rerender();
  assert.ok(normText(tree).includes('مطابق للاسم الحالي'));

  // إضافة مالك باسم فارغ يعرض رسالة تحقق واضحة
  const ownerForm = findAll(
    tree,
    (el) => el.type === 'form' && normText(el).includes('إضافة مالك')
  )[0];
  await ownerForm.props.onSubmit({ preventDefault() { } });
  tree = harness.rerender();
  assert.ok(normText(tree).includes('يرجى إدخال اسم المالك الجديد.'));
});

test('6) localizeAuthAndValidationError maps duplicate email & English errors to Arabic', () => {
  const errLib = loadTsModule('lib/error-messages.ts');
  const dup = 'A user with this email address has already been registered';
  assert.strictEqual(errLib.isDuplicateEmailError(dup), true);
  assert.strictEqual(
    errLib.localizeAuthAndValidationError(dup),
    'هذا البريد الإلكتروني مسجل بالفعل في النظام.'
  );
  assert.strictEqual(
    errLib.localizeAuthAndValidationError('Invalid login credentials'),
    'بيانات الدخول غير صحيحة. تأكد من البريد الإلكتروني وكلمة المرور.'
  );
  assert.strictEqual(
    errLib.localizeAuthAndValidationError('Password should be at least 6 characters'),
    'كلمة المرور ضعيفة أو أقصر من الحد الأدنى المسموح (6 أحرف على الأقل).'
  );
  assert.strictEqual(
    errLib.localizeAuthAndValidationError('رسالة عربية مخصصة'),
    'رسالة عربية مخصصة'
  );
});

test('7) shop-store uses hydrationSeqRef and forceRefresh to prevent stale overwrites', () => {
  const storeSrc = fs.readFileSync(path.resolve(__dirname, '../lib/store/shop-store.tsx'), 'utf8');
  assert.ok(storeSrc.includes('hydrationSeqRef'));
  assert.ok(storeSrc.includes('forceRefresh: true'));
  assert.ok(storeSrc.includes('localizeAuthAndValidationError'));
  assert.ok(storeSrc.includes("successToast('تم حفظ مسودة الجرد الفعلي بنجاح')"));
});


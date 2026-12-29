const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

/**
 * مشغّل خفيف ومحدد لمكونات React الوظيفية داخل node:test بدون الحاجة لـ jsdom،
 * ينفّذ كود صفحات .tsx الفعلي مع useState/useRef/useMemo/useEffect ويفحص شجرة العناصر المولَّدة.
 */
function createReactHarness() {
  let states = [];
  let refs = [];
  let memos = [];
  let stateIdx = 0;
  let refIdx = 0;
  let memoIdx = 0;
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
    lastTree = expand(Component(props));
    return lastTree;
  }

  function rerender() {
    return render(currentComponent, currentProps);
  }

  return { ReactMock, render, rerender, getTree: () => lastTree };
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

function createCommonUiMocks(ReactMock, shopState) {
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

  const motionProxy = new Proxy(
    {},
    {
      get: (_target, prop) => passthrough(String(prop)),
    }
  );

  const formatters = loadTsModule('lib/formatters.ts');

  return {
    react: Object.assign({ default: ReactMock }, ReactMock),
    'next/dynamic': () => () => null,
    'next/link': ({ href, children, ...rest }) =>
      ReactMock.createElement('a', { href, ...rest }, ...(children || [])),
    'framer-motion': {
      AnimatePresence: ({ children }) => ReactMock.createElement(ReactMock.Fragment, null, ...(children || [])),
      m: motionProxy,
    },
    'lucide-react': iconProxy,
    xlsx: { utils: {}, writeFile: () => {} },
    '@/lib/store/shop-store': {
      useShop: () => shopState,
    },
    '@/components/motion/toast-provider': {
      useToast: () => ({
        successToast: () => {},
        errorToast: () => {},
      }),
    },
    '@/components/motion/animated-number': {
      AnimatedNumber: ({ value }) => ReactMock.createElement('span', null, formatters.formatCurrency(value)),
    },
    '@/components/ui/button': {
      Button: ({ children, ...rest }) => ReactMock.createElement('button', rest, ...(children || [])),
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
      PosSkeleton: () => null,
      TableSkeletonRows: () => null,
      FormReportSkeleton: () => null,
      Skeleton: () => null,
    },
    '@/lib/motion': {
      LIST_ITEM_TRANSITION: { initial: {}, animate: {}, exit: {}, transition: {} },
    },
    '@/lib/design-tokens': {
      ICON_TOKENS: { strokeWidth: 1.75 },
    },
    '@/lib/formatters': formatters,
  };
}

const formatters = loadTsModule('lib/formatters.ts');

test('1) الكاشير يقبل الكمية العشرية 0.75، إجمالي البند يساوي السعر × 0.75، ويعرض وحدة المنتج بدلاً من ثابت', async () => {
  const harness = createReactHarness();
  const createdSales = [];

  const meatProduct = {
    id: 'prod-meat',
    name: 'لحم بتلو طازج',
    barcode: '1001',
    category: 'لحوم',
    costPrice: 300,
    extraCost: 0,
    salePrice: 400,
    openingStock: 10,
    currentStock: 10,
    minStockAlert: 2,
    unit: 'كيلو',
    createdAt: '2026-12-01T10:00:00Z',
  };

  const fallbackProduct = {
    id: 'prod-no-unit',
    name: 'فحم شواء',
    barcode: '1002',
    category: 'إضافات',
    costPrice: 30,
    extraCost: 0,
    salePrice: 50,
    openingStock: 5,
    currentStock: 5,
    minStockAlert: 1,
    unit: '',
    createdAt: '2026-12-01T10:00:00Z',
  };

  const shopState = {
    products: [meatProduct, fallbackProduct],
    customers: [],
    shopName: 'جزارة الأمانة',
    shopTimezone: 'Africa/Cairo',
    isDateLocked: () => ({ locked: false }),
    activeDrawer: { id: 'drw-1', status: 'open' },
    drawerSessions: [],
    reopenDrawerSession: async () => {},
    addCustomer: async () => ({ ok: true }),
    createSaleInvoice: async (payload) => {
      createdSales.push(payload);
      return { ok: true, invoice: { id: 'inv-1', invoiceNumber: 'INV-1', items: [] } };
    },
    can: () => true,
    isInitialLoading: false,
  };

  const mod = loadTsModule('app/sales/new/page.tsx', createCommonUiMocks(harness.ReactMock, shopState));
  const NewSalePage = mod.default;

  let tree = harness.render(NewSalePage);

  // إضافة «لحم بتلو طازج» إلى السلة بالنقر على بطاقته
  const meatCard = findAll(tree, (el) => (el.type === 'div' || el.type === 'button') && typeof el.props.onClick === 'function' && getText(el).includes('لحم بتلو طازج'))[0];
  assert.ok(meatCard, 'بطاقة المنتج يجب أن تكون موجودة في الكاشير');
  meatCard.props.onClick();
  tree = harness.rerender();

  // التحقق من وجود حقل الإدخال العشري بين زري - و + بخصائصه الصحيحة
  const qtyInput = findAll(
    tree,
    (el) =>
      el.type === 'input' &&
      el.props.type === 'number' &&
      el.props.inputMode === 'decimal' &&
      el.props.step === '0.001' &&
      el.props.min === '0.001'
  )[0];
  assert.ok(qtyInput, 'حقل الكمية العشري يجب أن يظهر بـ type="number" و inputMode="decimal" و step="0.001" و min="0.001"');
  assert.strictEqual(qtyInput.props.value, 1);

  // التحقق من عرض وحدة المنتج (ج.م/كيلو) وعدم طباعة ج.م/قطعة
  const renderedBefore = getText(tree);
  assert.ok(renderedBefore.includes('ج.م/كيلو'), 'يجب عرض وحدة المنتج «ج.م/كيلو»');
  assert.ok(!renderedBefore.includes('ج.م/قطعة'), 'لا يجب طباعة «ج.م/قطعة» لصنف وحدته كيلو');

  // إدخال الكمية العشرية 0.75
  qtyInput.props.onChange({ target: { value: '0.75' } });
  tree = harness.rerender();

  const expectedLineTotal = formatters.formatCurrency(400 * 0.75); // 300.00 ج.م
  assert.ok(
    getText(tree).includes(expectedLineTotal),
    `إجمالي البند والفاتورة يجب أن يساوي السعر × 0.75 (${expectedLineTotal})`
  );

  // التحقق من عمل زري + و - مع الكميات العشرية
  const plusBtn = findAll(tree, (el) => el.type === 'button' && getText(el).trim() === '+')[0];
  const minusBtn = findAll(tree, (el) => el.type === 'button' && getText(el).trim() === '-')[0];
  assert.ok(plusBtn && minusBtn, 'أزرار + و - يجب أن تظل موجودة وتعمل');

  plusBtn.props.onClick();
  tree = harness.rerender();
  assert.ok(getText(tree).includes(formatters.formatCurrency(400 * 1.75)), 'زر + يرفع الكمية إلى 1.75');

  minusBtn.props.onClick();
  tree = harness.rerender();
  assert.ok(getText(tree).includes(expectedLineTotal), 'زر - يعيد الكمية إلى 0.75');

  // حفظ الفاتورة: الضغط الأول يفتح نافذة التأكيد دون الحفظ، ثم «تأكيد وإتمام البيع» يرسل 0.75 و 300 إلى createSaleInvoice
  const completeBtn = findAll(tree, (el) => el.type === 'button' && getText(el).includes('إتمام وحفظ الفاتورة'))[0];
  assert.ok(completeBtn, 'زر إتمام وحفظ الفاتورة يجب أن يكون موجوداً');
  completeBtn.props.onClick();
  tree = harness.rerender();

  assert.strictEqual(createdSales.length, 0, 'لا يجب حفظ الفاتورة قبل التأكيد');
  const confirmSaleBtn = findAll(tree, (el) => el.type === 'button' && getText(el).includes('تأكيد وإتمام البيع'))[0];
  assert.ok(confirmSaleBtn, 'زر تأكيد وإتمام البيع يجب أن يظهر في نافذة التأكيد');
  await confirmSaleBtn.props.onClick();

  assert.strictEqual(createdSales.length, 1);
  assert.strictEqual(createdSales[0].items[0].quantity, 0.75);
  assert.strictEqual(createdSales[0].items[0].unitPrice, 400);
  assert.strictEqual(createdSales[0].paidAmount, 300);

  // التحقق من إعادة التعيين إلى 1 عند تفريغ الحقل + السقوط الافتراضي إلى «قطعة» عند غياب الوحدة
  tree = harness.rerender();
  const meatCard2 = findAll(tree, (el) => (el.type === 'div' || el.type === 'button') && typeof el.props.onClick === 'function' && getText(el).includes('لحم بتلو طازج'))[0];
  meatCard2.props.onClick();
  tree = harness.rerender();

  const qtyInput2 = findAll(tree, (el) => el.type === 'input' && el.props.step === '0.001')[0];
  qtyInput2.props.onChange({ target: { value: '2.5' } });
  tree = harness.rerender();
  assert.ok(getText(tree).includes(formatters.formatCurrency(400 * 2.5)));

  const qtyInput3 = findAll(tree, (el) => el.type === 'input' && el.props.step === '0.001')[0];
  qtyInput3.props.onChange({ target: { value: '' } });
  tree = harness.rerender();
  const qtyInput4 = findAll(tree, (el) => el.type === 'input' && el.props.step === '0.001')[0];
  qtyInput4.props.onBlur();
  tree = harness.rerender();

  const qtyInputAfterClear = findAll(tree, (el) => el.type === 'input' && el.props.step === '0.001')[0];
  assert.strictEqual(qtyInputAfterClear.props.value, 1, 'تفريغ الحقل يجب أن يعيد الكمية إلى 1');

  // إضافة منتج بلا وحدة للتحقق من Fallback «قطعة»
  const fallbackCard = findAll(tree, (el) => (el.type === 'div' || el.type === 'button') && typeof el.props.onClick === 'function' && getText(el).includes('فحم شواء'))[0];
  fallbackCard.props.onClick();
  tree = harness.rerender();
  assert.ok(getText(tree).includes('ج.م/قطعة'), 'عند غياب وحدة المنتج يجب السقوط الافتراضي إلى «ج.م/قطعة»');
});

test('2) فاتورة المشتريات (الموردين) تقبل الكمية العشرية 12.5 دون تقريبها بـ parseInt', async () => {
  const harness = createReactHarness();
  const createdPurchases = [];

  const supplier = {
    id: 'sup-1',
    name: 'مزرعة النيل للحوم',
    phone: '01012345678',
    owedBalance: 0,
    createdAt: '2026-12-01T10:00:00Z',
  };
  const product = {
    id: 'prod-meat',
    name: 'لحم كندوز',
    barcode: '2001',
    category: 'لحوم',
    costPrice: 280,
    extraCost: 0,
    salePrice: 360,
    openingStock: 0,
    currentStock: 0,
    minStockAlert: 5,
    unit: 'كيلو',
    createdAt: '2026-12-01T10:00:00Z',
  };

  const shopState = {
    shopTimezone: 'Africa/Cairo',
    suppliers: [supplier],
    products: [product],
    purchaseInvoices: [],
    supplierPayments: [],
    addSupplier: async () => ({ ok: true }),
    addSupplierPayment: async () => ({ ok: true }),
    createPurchaseInvoice: async (payload) => {
      createdPurchases.push(payload);
      return { ok: true };
    },
    can: () => true,
    isInitialLoading: false,
  };

  const mod = loadTsModule('app/suppliers/page.tsx', createCommonUiMocks(harness.ReactMock, shopState));
  const SuppliersPage = mod.default;

  let tree = harness.render(SuppliersPage);

  // فتح نافذة تسجيل فاتورة شراء
  const openPurchaseBtn = findAll(
    tree,
    (el) => el.type === 'button' && getText(el).trim() === 'فاتورة توريد'
  )[0];
  assert.ok(openPurchaseBtn, 'زر فتح فاتورة التوريد يجب أن يكون موجوداً');
  openPurchaseBtn.props.onClick();
  tree = harness.rerender();

  // فحص النموذج وحقل الكمية العشري
  const purchaseDialog = findAll(
    tree,
    (el) => el.props && typeof el.props['data-dialog'] === 'string' && el.props['data-dialog'].includes('تسجيل فاتورة توريد')
  )[0];
  assert.ok(purchaseDialog, 'نافذة فاتورة التوريد يجب أن تفتح');

  const form = findAll(purchaseDialog, (el) => el.type === 'form')[0];
  assert.strictEqual(form.props.noValidate, true, 'نموذج فاتورة التوريد يجب أن يحتوي noValidate حتى لا يحظر المتصفح الكسور');

  const productSelect = findAll(purchaseDialog, (el) => el.type === 'select')[0];
  productSelect.props.onChange({ target: { value: 'prod-meat' } });
  tree = harness.rerender();

  const qtyInput = findAll(
    tree,
    (el) => el.type === 'input' && el.props.type === 'number' && el.props.step === '0.001' && el.props.min === '0.001'
  )[0];
  assert.ok(qtyInput, 'حقل الكمية في فاتورة التوريد يجب أن يضبط step="0.001" و min="0.001"');

  qtyInput.props.onChange({ target: { value: '12.5' } });
  tree = harness.rerender();

  // الضغط على «سداد كامل» لحساب الإجمالي 12.5 × 280 = 3500
  const payFullBtn = findAll(tree, (el) => el.type === 'button' && getText(el).includes('سداد كامل'))[0];
  assert.ok(payFullBtn, 'زر سداد كامل يجب أن يكون موجوداً');
  payFullBtn.props.onClick();
  tree = harness.rerender();

  assert.ok(
    getText(tree).includes(formatters.formatCurrency(12.5 * 280)),
    'إجمالي البند والفاتورة يجب أن يعكس 12.5 × 280'
  );

  // إرسال الفاتورة والتحقق من استلام quantity = 12.5
  const updatedForm = findAll(tree, (el) => el.type === 'form' && el.props.noValidate)[0];
  await updatedForm.props.onSubmit({ preventDefault() {} });

  assert.strictEqual(createdPurchases.length, 1);
  assert.strictEqual(createdPurchases[0].items[0].quantity, 12.5);
  assert.strictEqual(createdPurchases[0].paidAmount, 3500);
});

test('3) شاشة الهالك والتوالف تقبل الكمية العشرية 0.5 وتعرض «وحدة» للإجمالي الشهري', async () => {
  const harness = createReactHarness();
  const savedDamages = [];

  const product = {
    id: 'prod-meat',
    name: 'لحم ضاني',
    barcode: '3001',
    category: 'لحوم',
    costPrice: 320,
    extraCost: 0,
    salePrice: 420,
    openingStock: 10,
    currentStock: 10,
    minStockAlert: 2,
    unit: 'كيلو',
    createdAt: '2026-12-01T10:00:00Z',
  };

  const shopState = {
    products: [product],
    damagedItems: [
      {
        id: 'dmg-1',
        productId: 'prod-meat',
        productName: 'لحم ضاني',
        quantity: 0.5,
        unitCost: 320,
        totalLoss: 160,
        reason: 'تلف أثناء النقل والتخزين',
        date: '2026-12-10',
        createdAt: '2026-12-10T10:00:00Z',
      },
    ],
    addDamagedItem: async (payload) => {
      savedDamages.push(payload);
      return { ok: true };
    },
    can: () => true,
    isInitialLoading: false,
    shopTimezone: 'Africa/Cairo',
    ownerName: 'كريم',
  };

  const mod = loadTsModule('app/inventory/damaged/page.tsx', createCommonUiMocks(harness.ReactMock, shopState));
  const DamagedPage = mod.default;

  let tree = harness.render(DamagedPage);

  // بطاقة إجمالي الشهر التجميعية تستخدم «وحدة» بدلاً من «قطعة»
  assert.ok(getText(tree).includes('وحدة'), 'بطاقة إجمالي الهالك الشهري يجب أن تعرض «وحدة»');
  assert.ok(!getText(tree).includes('قطعة'), 'لا يجب وجود كلمة «قطعة» ثابتة في شاشة الهالك');

  // فتح نافذة تسجيل هالك جديد
  const openAddBtn = findAll(
    tree,
    (el) => el.type === 'button' && getText(el).includes('تسجيل صنف هالك')
  )[0];
  assert.ok(openAddBtn, 'زر تسجيل صنف هالك يجب أن يكون موجوداً');
  openAddBtn.props.onClick();
  tree = harness.rerender();

  const form = findAll(tree, (el) => el.type === 'form')[0];
  assert.strictEqual(form.props.noValidate, true, 'نموذج الهالك يجب أن يحتوي noValidate');

  const qtyInput = findAll(
    tree,
    (el) => el.type === 'input' && el.props.type === 'number' && el.props.step === '0.001' && el.props.min === '0.001'
  )[0];
  assert.ok(qtyInput, 'حقل الكمية التالفة يجب أن يضبط step="0.001" و min="0.001"');

  qtyInput.props.onChange({ target: { value: '0.5' } });
  tree = harness.rerender();

  assert.ok(
    getText(tree).includes(formatters.formatCurrency(0.5 * 320)),
    'إجمالي خسارة الهالك يجب أن يعرض 0.5 × 320'
  );

  const updatedForm = findAll(tree, (el) => el.type === 'form')[0];
  await updatedForm.props.onSubmit({ preventDefault() {} });

  assert.strictEqual(savedDamages.length, 1);
  assert.strictEqual(savedDamages[0].quantity, 0.5);
  assert.strictEqual(savedDamages[0].unitCost, 320);
});

test('4) تسميات الوحدات تعرض وحدة المنتج عند وجود صنف واحد وتعرض «وحدة» عند التجميع عبر الأصناف', () => {
  // أ) صفحة التقارير: أكثر الأصناف مبيعاً تعرض وحدة المنتج (كيلو) أو «قطعة» كسقوط افتراضي
  const reportsHarness = createReactHarness();
  const reportsShop = {
    ownerName: 'كريم',
    shopName: 'جزارة الأمانة',
    products: [
      { id: 'p-kilo', name: 'لحم مفروم', costPrice: 250, extraCost: 0, salePrice: 340, currentStock: 8, minStockAlert: 1, unit: 'كيلو' },
      { id: 'p-blank', name: 'تتبيلة', costPrice: 10, extraCost: 0, salePrice: 20, currentStock: 20, minStockAlert: 2, unit: '' },
    ],
    customers: [],
    suppliers: [],
    salesInvoices: [
      {
        id: 'si-1',
        invoiceNumber: 'INV-10',
        customerName: 'عميل نقدي',
        paymentMethod: 'cash',
        status: 'completed',
        subtotal: 295,
        discount: 0,
        totalAmount: 295,
        totalCost: 207.5,
        grossProfit: 87.5,
        paidAmount: 295,
        remainingAmount: 0,
        createdAt: new Date().toISOString(),
        items: [
          { id: 'it-1', productId: 'p-kilo', productName: 'لحم مفروم', quantity: 0.75, unitCost: 250, unitPrice: 340, discount: 0, lineTotal: 255, lineCost: 187.5, lineProfit: 67.5 },
          { id: 'it-2', productId: 'p-blank', productName: 'تتبيلة', quantity: 2, unitCost: 10, unitPrice: 20, discount: 0, lineTotal: 40, lineCost: 20, lineProfit: 20 },
        ],
      },
    ],
    salesReturns: [],
    onlineOrders: [],
    purchaseInvoices: [],
    stockMovements: [],
    expenses: [],
    expenseCategories: [],
    monthlySalaryRuns: [],
    ownerWithdrawals: [],
    damagedItems: [],
    can: () => true,
    isInitialLoading: false,
    shopTimezone: 'Africa/Cairo',
  };

  const reportsMod = loadTsModule('app/reports/page.tsx', createCommonUiMocks(reportsHarness.ReactMock, reportsShop));
  const reportsTree = reportsHarness.render(reportsMod.default);
  const reportsText = getText(reportsTree);
  assert.ok(reportsText.includes('الكمية المباعة: 0.75 كيلو'), 'تقرير الأكثر مبيعاً يجب أن يعرض وحدة المنتج «كيلو»');
  assert.ok(reportsText.includes('الكمية المباعة: 2 قطعة'), 'تقرير الأكثر مبيعاً يسقط افتراضياً إلى «قطعة» عند غياب وحدة الصنف');

  // ب) صفحة سجل المبيعات والمرتجعات: تعرض وحدة المنتج في سجل المرتجعات ونافذة تسجيل المرتجع
  const salesHarness = createReactHarness();
  const salesShop = {
    products: [
      { id: 'p-kilo', name: 'لحم مفروم', costPrice: 250, extraCost: 0, salePrice: 340, currentStock: 8, minStockAlert: 1, unit: 'كيلو' },
    ],
    salesInvoices: [
      {
        id: 'si-1',
        invoiceNumber: 'INV-10',
        customerId: null,
        customerName: 'عميل نقدي',
        paymentMethod: 'cash',
        status: 'returned_partial',
        subtotal: 340,
        discount: 0,
        totalAmount: 340,
        totalCost: 250,
        grossProfit: 90,
        paidAmount: 340,
        remainingAmount: 0,
        createdAt: '2026-12-10T10:00:00Z',
        items: [
          {
            id: 'it-1',
            productId: 'p-kilo',
            productName: 'لحم مفروم',
            barcode: '111',
            quantity: 1,
            returnedQuantity: 0.25,
            unitCost: 250,
            unitPrice: 340,
            discount: 0,
            lineTotal: 340,
            lineCost: 250,
            lineProfit: 90,
          },
        ],
      },
    ],
    salesReturns: [
      {
        id: 'ret-1',
        returnNumber: 'RET-1',
        invoiceId: 'si-1',
        refundAmount: 85,
        refundMethod: 'cash',
        reason: 'فرق وزن',
        createdAt: '2026-12-10T11:00:00Z',
        items: [
          {
            id: 'ri-1',
            productId: 'p-kilo',
            productName: 'لحم مفروم',
            quantity: 0.25,
            unitRefundPrice: 340,
            unitCost: 250,
            condition: 'sellable',
          },
        ],
      },
    ],
    ownerName: 'كريم',
    shopName: 'جزارة الأمانة',
    createSaleReturn: async () => ({ ok: true }),
    can: () => true,
    isInitialLoading: false,
  };

  const salesMod = loadTsModule('app/sales/page.tsx', createCommonUiMocks(salesHarness.ReactMock, salesShop));
  let salesTree = salesHarness.render(salesMod.default);

  // فتح تفاصيل الفاتورة
  const detailsBtn = findAll(salesTree, (el) => el.type === 'button' && getText(el).includes('التفاصيل والمرتجع'))[0];
  detailsBtn.props.onClick();
  salesTree = salesHarness.rerender();

  assert.ok(
    getText(salesTree).includes('لحم مفروم (0.25 كيلو - سليم)'),
    'سجل المرتجعات يجب أن يعرض وحدة المنتج «كيلو»'
  );

  // فتح نافذة تسجيل المرتجع
  const returnBtn = findAll(salesTree, (el) => el.type === 'button' && getText(el).trim() === 'إرجاع')[0];
  returnBtn.props.onClick();
  salesTree = salesHarness.rerender();

  assert.ok(
    getText(salesTree).includes('الحد الأقصى المتاح للإرجاع الآن: 0.75 كيلو'),
    'نافذة تسجيل المرتجع يجب أن تعرض وحدة المنتج «كيلو»'
  );

  // ج) التحقق من استخدام «وحدة» في الأرقام التجميعية عبر الأصناف
  const monthlyCloseSrc = fs.readFileSync(path.resolve(__dirname, '../app/closing/monthly/page.tsx'), 'utf8');
  const monthlyPrintSrc = fs.readFileSync(path.resolve(__dirname, '../app/closing/monthly/print/page.tsx'), 'utf8');
  const onlineOrdersSrc = fs.readFileSync(path.resolve(__dirname, '../app/online-orders/page.tsx'), 'utf8');
  const inventorySrc = fs.readFileSync(path.resolve(__dirname, '../app/inventory/page.tsx'), 'utf8');

  assert.ok(monthlyCloseSrc.includes('formatNumber(carryForward.stockTotalUnits)} وحدة)'));
  assert.ok(!monthlyCloseSrc.includes('قطعة'));
  assert.ok(monthlyPrintSrc.includes('formatNumber(carryForward.stockTotalUnits)} وحدة)'));
  assert.ok(!monthlyPrintSrc.includes('قطعة'));
  assert.ok(onlineOrdersSrc.includes('{ord.totalPieces} وحدة)'));
  assert.ok(onlineOrdersSrc.includes('{selectedOrder.totalPieces} وحدة):'));
  assert.ok(!onlineOrdersSrc.includes('قطعة'));
  assert.ok(inventorySrc.includes('{totalItemsCount} وحدة'));
  assert.ok(!inventorySrc.includes('قطعة'));
});

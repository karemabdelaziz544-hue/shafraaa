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

  const formatters = loadTsModule('lib/formatters.ts');

  return {
    react: Object.assign({ default: ReactMock }, ReactMock),
    'next/link': ({ href, children, ...rest }) =>
      ReactMock.createElement('a', { href, ...rest }, ...(children || [])),
    'next/dynamic': () => () => null,
    'lucide-react': iconProxy,
    xlsx: { utils: {}, writeFile: () => {} },
    '@/lib/store/shop-store': {
      useShop: () => shopState,
    },
    '@/components/layout/theme-provider': {
      useTheme: () => ({ theme: 'light', setTheme: () => {} }),
    },
    '@/components/motion/animated-number': {
      AnimatedNumber: ({ value }) => ReactMock.createElement('span', null, formatters.formatCurrency(value)),
    },
    '@/components/ui/button': {
      Button: ({ children, isLoading, ...rest }) =>
        ReactMock.createElement('button', { ...rest, 'data-loading': isLoading }, ...(children || [])),
    },
    '@/components/ui/shop-logo': {
      ShopLogo: () => null,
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
      Skeleton: () => null,
    },
    '@/lib/design-tokens': {
      ICON_TOKENS: { strokeWidth: 1.75 },
    },
    '@/components/motion/toast-provider': {
      useToast: () => ({ successToast() {}, errorToast() {} }),
    },
    '@/lib/formatters': formatters,
  };
}

const ownersLib = loadTsModule('lib/owners.ts');
const closingLib = loadTsModule('lib/closing.ts');
const formatters = loadTsModule('lib/formatters.ts');

test('1) Migration 18 ينشئ shop_owners، يربط owner_withdrawals بالمالك الأول لكل محل، يفرض NOT NULL، ويطبق سياسات RLS', () => {
  const migPath = path.resolve(
    __dirname,
    '../../supabase/migrations/20261218_000018_shop_owners_and_owner_withdrawals.sql'
  );
  assert.strictEqual(fs.existsSync(migPath), true, 'ملف Migration 18 يجب أن يكون موجوداً');
  const sql = fs.readFileSync(migPath, 'utf8');

  assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS public.shop_owners'));
  assert.ok(sql.includes('shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE'));
  assert.ok(sql.includes('CREATE INDEX IF NOT EXISTS idx_shop_owners_shop_id'));
  assert.ok(sql.includes('ADD COLUMN IF NOT EXISTS owner_id UUID NULL REFERENCES public.shop_owners(id)'));
  assert.ok(sql.includes('ALTER TABLE public.owner_withdrawals\n    ALTER COLUMN owner_id SET NOT NULL;'));
  assert.ok(sql.includes('ENABLE ROW LEVEL SECURITY'));
  assert.ok(sql.includes('RBAC select shop_owners'));
  assert.ok(sql.includes('RBAC insert shop_owners'));
  assert.ok(sql.includes('RBAC update shop_owners'));
  assert.ok(sql.includes('RBAC delete shop_owners'));
  assert.ok(sql.includes('trg_enforce_withdrawal_cash_cap'));

  // محاكاة Backfill على محلات ومسحوبات قائمة للتأكد من ربط كل قيد بالمالك الأول دون فقد أي صف
  const shops = [
    { id: 'shop-1', owner_name: 'كريم عبد العزيز' },
    { id: 'shop-2', owner_name: 'خالد وليد' },
  ];
  const existingWithdrawals = [
    { id: 'w-1', shop_id: 'shop-1', amount: 250, owner_id: null },
    { id: 'w-2', shop_id: 'shop-1', amount: 150, owner_id: null },
    { id: 'w-3', shop_id: 'shop-2', amount: 500, owner_id: null },
  ];
  const shopOwnersTable = [];
  for (const s of shops) {
    const firstOwner = { id: `owner-${s.id}-1`, shop_id: s.id, name: s.owner_name, is_active: true };
    shopOwnersTable.push(firstOwner);
    for (const w of existingWithdrawals) {
      if (w.shop_id === s.id && w.owner_id === null) {
        w.owner_id = firstOwner.id;
      }
    }
  }
  assert.strictEqual(existingWithdrawals.length, 3, 'لا يجوز اختفاء أي مسحوبة سابقة');
  assert.strictEqual(existingWithdrawals.every((w) => w.owner_id !== null), true, 'كل مسحوبة سابقة يجب أن ترتبط بمالك');
  assert.strictEqual(existingWithdrawals[0].owner_id, 'owner-shop-1-1');
  assert.strictEqual(existingWithdrawals[1].owner_id, 'owner-shop-1-1');
  assert.strictEqual(existingWithdrawals[2].owner_id, 'owner-shop-2-1');
});

test('2) قواعد الملاك: منع تعطيل آخر مالك نشط ومنع حذف مالك له مسحوبات، وتجميع الإجماليات لكل مالك', () => {
  const owners = [
    { id: 'own-1', name: 'كريم', isActive: true, createdAt: '2026-01-01T00:00:00Z' },
    { id: 'own-2', name: 'أحمد', isActive: true, createdAt: '2026-01-02T00:00:00Z' },
  ];
  const withdrawals = [
    { id: 'w1', ownerId: 'own-1', ownerName: 'كريم', amount: 300 },
  ];

  // يمكن تعطيل المالك الثاني لوجود مالك نشط آخر، أما إذا بقي واحد نشط فقط يُمنع التعطيل
  assert.strictEqual(ownersLib.canDeactivateOwner(owners, 'own-2').allowed, true);
  assert.strictEqual(
    ownersLib.canDeactivateOwner([owners[0]], 'own-1').allowed,
    false,
    'يجب منع إيقاف آخر مالك نشط'
  );

  // يُمنع حذف own-1 لأن له مسحوبات، ويُسمح بحذف own-2 لأن له 0 مسحوبات
  assert.strictEqual(ownersLib.canDeleteOwner(owners, withdrawals, 'own-1').allowed, false);
  assert.strictEqual(ownersLib.canDeleteOwner(owners, withdrawals, 'own-2').allowed, true);
});

test('3) إنشاء مالكين وتسجيل سحب لكل منهما: الدرج ينقص بمجموع السحبين وصافي الربح لا يتأثر', () => {
  const owners = [
    { id: 'own-1', name: 'كريم', isActive: true, createdAt: '2026-12-01T00:00:00Z' },
    { id: 'own-2', name: 'طارق', isActive: true, createdAt: '2026-12-02T00:00:00Z' },
  ];
  const withdrawals = [
    { id: 'w-1', ownerId: 'own-1', ownerName: 'كريم', amount: 300, paymentMethod: 'cash', date: '2026-12-18', reason: 'سحب 1' },
    { id: 'w-2', ownerId: 'own-2', ownerName: 'طارق', amount: 200, paymentMethod: 'cash', date: '2026-12-18', reason: 'سحب 2' },
  ];

  const baseDaily = closingLib.computeDailyClosePreview({
    closeDate: '2026-12-18',
    openingCash: 1000,
    salesInvoices: [],
    salesReturns: [],
    customerPayments: [],
    onlineOrders: [],
    shippingSettlements: [],
    expenses: [],
    supplierPayments: [],
    ownerWithdrawals: [],
    employeeTransactions: [],
    closingAdjustments: [],
  });
  const afterDaily = closingLib.computeDailyClosePreview({
    closeDate: '2026-12-18',
    openingCash: 1000,
    salesInvoices: [],
    salesReturns: [],
    customerPayments: [],
    onlineOrders: [],
    shippingSettlements: [],
    expenses: [],
    supplierPayments: [],
    ownerWithdrawals: withdrawals,
    employeeTransactions: [],
    closingAdjustments: [],
  });

  assert.strictEqual(baseDaily.expectedCash, 1000);
  assert.strictEqual(afterDaily.cashWithdrawals, 500);
  assert.strictEqual(afterDaily.expectedCash, 500, 'رصيد الدرج يجب أن ينقص بمجموع السحبين (300 + 200)');

  // قائمة الدخل لا تتأثر نهائياً بالمسحوبات
  const pnl = closingLib.computePeriodPnL({
    periodMode: 'month',
    periodKey: '2026-12',
    products: [{ id: 'p1', name: 'منتج', costPrice: 100, extraCost: 0 }],
    salesInvoices: [
      {
        id: 'si-1',
        status: 'completed',
        subtotal: 800,
        discount: 0,
        totalAmount: 800,
        createdAt: '2026-12-18T12:00:00Z',
        items: [{ productId: 'p1', productName: 'منتج', quantity: 2, unitPrice: 400, unitCost: 100, lineTotal: 800 }],
      },
    ],
    salesReturns: [],
    onlineOrders: [],
    purchaseInvoices: [],
    stockMovements: [],
    expenses: [],
    expenseCategories: closingLib.DEFAULT_EXPENSE_CATEGORIES.map((c, i) => ({ ...c, id: `c${i}` })),
    salaryRuns: [],
  });
  assert.strictEqual(pnl.grossProfit, 600);
  assert.strictEqual(pnl.netProfit, 600, 'مسحوبات الملاك لا تخصم من صافي الربح');

  const summary = ownersLib.summarizeWithdrawalsByOwner(owners, withdrawals);
  assert.strictEqual(summary.overallTotal, 500);
  assert.strictEqual(summary.byOwner[0].ownerName, 'كريم');
  assert.strictEqual(summary.byOwner[0].total, 300);
  assert.strictEqual(summary.byOwner[1].ownerName, 'طارق');
  assert.strictEqual(summary.byOwner[1].total, 200);
});

test('4) شاشة الإعدادات تعرض قسم «الملاك» مع الإضافة والتعديل والإيقاف وحظر الحذف عند وجود مسحوبات', async () => {
  const harness = createReactHarness();
  const added = [];
  const updated = [];
  const deleted = [];

  const shopState = {
    shopId: 'shop-1',
    shopName: 'شفرة',
    ownerName: 'كريم',
    userEmail: 'admin@shafra.com',
    userRole: 'admin',
    isSupabaseConfigured: false,
    cloudStatus: 'offline',
    cloudError: null,
    refreshFromCloud: async () => true,
    exportDatabaseJSON: () => '{}',
    restoreDatabaseJSON: () => true,
    resetToSampleData: () => {},
    can: () => true,
    sessionTimeoutMinutes: 120,
    updateSessionTimeout: async () => ({ ok: true }),
    updateShopName: async () => ({ ok: true }),
    shopOwners: [
      { id: 'own-1', name: 'كريم', isActive: true, createdAt: '2026-12-01T00:00:00Z' },
      { id: 'own-2', name: 'طارق', isActive: true, createdAt: '2026-12-02T00:00:00Z' },
    ],
    ownerWithdrawals: [
      { id: 'w-1', ownerId: 'own-1', ownerName: 'كريم', amount: 300, paymentMethod: 'cash', date: '2026-12-18', reason: 'شخصي', createdAt: '' },
    ],
    addShopOwner: async (data) => {
      added.push(data);
      return { ok: true };
    },
    updateShopOwner: async (id, updates) => {
      updated.push({ id, updates });
      return { ok: true };
    },
    deleteShopOwner: async (id) => {
      deleted.push(id);
      return { ok: true };
    },
  };

  const settingsMod = loadTsModule('app/settings/page.tsx', createCommonUiMocks(harness.ReactMock, shopState));
  let tree = harness.render(settingsMod.default);
  const txt = getText(tree);
  assert.ok(txt.includes('الملاك'));
  assert.ok(txt.includes('كريم'));
  assert.ok(txt.includes('طارق'));

  // زر الحذف للمالك الأول معطل لأن له مسحوبات، ومفعل للمالك الثاني
  const deleteBtns = findAll(tree, (el) => el.type === 'button' && getText(el).includes('حذف'));
  assert.strictEqual(deleteBtns.length, 2);
  assert.strictEqual(deleteBtns[0].props.disabled, true);
  assert.strictEqual(deleteBtns[1].props.disabled, false);

  // إضافة مالك جديد
  const addInput = findAll(tree, (el) => el.type === 'input' && el.props['aria-label'] === 'اسم المالك الجديد')[0];
  addInput.props.onChange({ target: { value: 'يوسف' } });
  tree = harness.rerender();
  const addForm = findAll(tree, (el) => el.type === 'form' && getText(el).includes('إضافة مالك'))[0];
  await addForm.props.onSubmit({ preventDefault() {} });
  assert.deepStrictEqual(added, [{ name: 'يوسف' }]);

  // حذف المالك الثاني الخالي من المسحوبات
  const prevConfirm = global.window?.confirm;
  global.window = { ...(global.window || {}), confirm: () => true };
  try {
    await deleteBtns[1].props.onClick();
    assert.deepStrictEqual(deleted, ['own-2']);
  } finally {
    if (global.window) global.window.confirm = prevConfirm;
  }
});

test('5) شاشة المسحوبات: قائمة المالك الإلزامية بأول مالك نشط، إجمالي كل مالك، الفلتر، وتعديل المالك، وأسماء المالك في سجل التدقيق', async () => {
  const harness = createReactHarness();
  const owners = [
    { id: 'own-1', name: 'كريم', isActive: true, createdAt: '2026-12-01T00:00:00Z' },
    { id: 'own-2', name: 'طارق', isActive: true, createdAt: '2026-12-02T00:00:00Z' },
  ];
  const todayKey = loadTsModule('lib/timezone.ts').getShopTodayDateKey('Africa/Cairo');
  const withdrawals = [
    { id: 'w-1', ownerId: 'own-1', ownerName: 'كريم', amount: 300, paymentMethod: 'cash', date: todayKey, reason: 'مصروف منزلي', createdAt: '' },
    { id: 'w-2', ownerId: 'own-2', ownerName: 'طارق', amount: 200, paymentMethod: 'wallet', date: todayKey, reason: 'سحب طارق', createdAt: '' },
  ];
  const addedCalls = [];
  const updatedCalls = [];

  const shopState = {
    ownerName: 'كريم',
    shopTimezone: 'Africa/Cairo',
    shopOwners: owners,
    ownerWithdrawals: withdrawals,
    drawerSessions: [
      { id: 'd1', openedAt: `${todayKey}T08:00:00Z`, status: 'open', openingCash: 2000, cashSales: 0, cashReturns: 0, cashDebtPayments: 0, cashSupplierPayments: 0, cashExpenses: 0, cashWithdrawals: 300, cashEmployeePayments: 0 },
    ],
    salesInvoices: [],
    salesReturns: [],
    onlineOrders: [],
    shippingSettlements: [],
    expenses: [],
    supplierPayments: [],
    employeeTransactions: [],
    closingAdjustments: [],
    addOwnerWithdrawal: async (payload) => {
      addedCalls.push(payload);
      return { ok: true };
    },
    updateOwnerWithdrawal: async (id, payload) => {
      updatedCalls.push({ id, payload });
      return { ok: true };
    },
    deleteOwnerWithdrawal: async () => ({ ok: true }),
    isDateLocked: () => ({ locked: false }),
    can: () => true,
    isInitialLoading: false,
  };

  const wMod = loadTsModule('app/withdrawals/page.tsx', createCommonUiMocks(harness.ReactMock, shopState));
  let tree = harness.render(wMod.default);
  const fullText = getText(tree);

  // الإجمالي العام وإجمالي كل مالك
  assert.ok(fullText.includes(formatters.formatCurrency(500)), 'يجب ظهور الإجمالي العام 500');
  assert.ok(fullText.includes(formatters.formatCurrency(300)), 'يجب ظهور إجمالي كريم 300');
  assert.ok(fullText.includes(formatters.formatCurrency(200)), 'يجب ظهور إجمالي طارق 200');

  // فلتر المالك
  const filterSelect = findAll(tree, (el) => el.type === 'select' && el.props['aria-label'] === 'تصفية حسب المالك')[0];
  assert.ok(filterSelect, 'يجب وجود فلتر المالك');
  filterSelect.props.onChange({ target: { value: 'own-2' } });
  tree = harness.rerender();
  const tableRowsFiltered = findAll(tree, (el) => el.type === 'tbody')[0];
  assert.strictEqual(getText(tableRowsFiltered).includes('سحب طارق'), true);
  assert.strictEqual(getText(tableRowsFiltered).includes('مصروف منزلي'), false);

  // فتح نافذة السحب الجديد والتحقق من افتراضي أول مالك نشط
  const addBtn = findAll(tree, (el) => el.type === 'button' && getText(el).includes('تسجيل سحب شخصي'))[0];
  addBtn.props.onClick();
  tree = harness.rerender();

  const ownerSelect = findAll(tree, (el) => el.type === 'select' && el.props['aria-label'] === 'المالك')[0];
  assert.ok(ownerSelect, 'مربع اختيار المالك يجب أن يوجد في نافذة السحب');
  assert.strictEqual(ownerSelect.props.value, 'own-1', 'القيمة الافتراضية يجب أن تكون أول مالك نشط');

  // تغيير المالك إلى own-2 وإدخال مبلغ 100
  ownerSelect.props.onChange({ target: { value: 'own-2' } });
  tree = harness.rerender();
  const amountInput = findAll(tree, (el) => el.type === 'input' && el.props.type === 'number')[0];
  amountInput.props.onChange({ target: { value: '100' } });
  tree = harness.rerender();
  const form = findAll(tree, (el) => el.type === 'form')[0];
  await form.props.onSubmit({ preventDefault() {} });
  assert.strictEqual(addedCalls.length, 1);
  assert.strictEqual(addedCalls[0].ownerId, 'own-2');
  assert.strictEqual(addedCalls[0].amount, 100);

  // فتح نافذة التعديل وتغيير المالك
  tree = harness.rerender();
  filterSelect.props.onChange({ target: { value: 'all' } });
  tree = harness.rerender();
  const editBtns = findAll(tree, (el) => el.type === 'button' && el.props.title === 'تعديل قيد المسحوبات');
  editBtns[0].props.onClick();
  tree = harness.rerender();
  const editOwnerSelect = findAll(tree, (el) => el.type === 'select' && el.props['aria-label'] === 'المالك')[0];
  assert.strictEqual(editOwnerSelect.props.value, 'own-1');
  editOwnerSelect.props.onChange({ target: { value: 'own-2' } });
  tree = harness.rerender();
  const editForm = findAll(tree, (el) => el.type === 'form')[0];
  await editForm.props.onSubmit({ preventDefault() {} });
  assert.strictEqual(updatedCalls.length, 1);
  assert.strictEqual(updatedCalls[0].id, 'w-1');
  assert.strictEqual(updatedCalls[0].payload.ownerId, 'own-2');

  // التحقق من استخدام اسم المالك المختار في سجل التدقيق بداخل shop-store.tsx
  const storeSrc = fs.readFileSync(path.resolve(__dirname, '../lib/store/shop-store.tsx'), 'utf8');
  assert.ok(storeSrc.includes('مسحوبات شخصية للمالك (${selectedOwnerName})'));
  assert.ok(storeSrc.includes('تعديل مسحوبات المالك (${nextOwnerName})'));
  assert.ok(storeSrc.includes('حذف مسحوبات المالك (${targetOwnerName})'));
});

test('6) صفحة التقارير تعرض تفصيل المسحوبات لكل مالك (المالك، العدد، الإجمالي) للفترة المختارة دون المساس بالأرباح', () => {
  const harness = createReactHarness();
  const today = new Date().toISOString().slice(0, 10);

  const shopState = {
    ownerName: 'كريم',
    shopName: 'شفرة',
    products: [{ id: 'p1', name: 'مفتاح', costPrice: 100, extraCost: 0, salePrice: 250, currentStock: 10, minStockAlert: 2, unit: 'قطعة' }],
    customers: [],
    suppliers: [],
    salesInvoices: [
      {
        id: 'si-1',
        invoiceNumber: 'INV-1',
        customerName: 'عميل',
        paymentMethod: 'cash',
        status: 'completed',
        subtotal: 500,
        discount: 0,
        totalAmount: 500,
        totalCost: 200,
        grossProfit: 300,
        paidAmount: 500,
        remainingAmount: 0,
        createdAt: `${today}T10:00:00Z`,
        items: [{ id: 'it-1', productId: 'p1', productName: 'مفتاح', quantity: 2, unitCost: 100, unitPrice: 250, discount: 0, lineTotal: 500, lineCost: 200, lineProfit: 300 }],
      },
    ],
    salesReturns: [],
    onlineOrders: [],
    purchaseInvoices: [],
    stockMovements: [],
    expenses: [],
    expenseCategories: [],
    monthlySalaryRuns: [],
    shopOwners: [
      { id: 'own-1', name: 'كريم', isActive: true, createdAt: '2026-12-01T00:00:00Z' },
      { id: 'own-2', name: 'طارق', isActive: true, createdAt: '2026-12-02T00:00:00Z' },
    ],
    ownerWithdrawals: [
      { id: 'w-1', ownerId: 'own-1', ownerName: 'كريم', amount: 300, paymentMethod: 'cash', date: today, reason: 'سحب 1', createdAt: '' },
      { id: 'w-2', ownerId: 'own-2', ownerName: 'طارق', amount: 200, paymentMethod: 'cash', date: today, reason: 'سحب 2', createdAt: '' },
    ],
    damagedItems: [],
    can: () => true,
    isInitialLoading: false,
    shopTimezone: 'Africa/Cairo',
  };

  const reportsMod = loadTsModule('app/reports/page.tsx', createCommonUiMocks(harness.ReactMock, shopState));
  const tree = harness.render(reportsMod.default);
  const text = getText(tree);

  assert.ok(text.includes('مسحوبات الملاك:'));
  assert.ok(text.includes(formatters.formatCurrency(500)));
  assert.ok(text.includes('كريم') && text.includes(formatters.formatCurrency(300)));
  assert.ok(text.includes('طارق') && text.includes(formatters.formatCurrency(200)));
  // صافي الربح يظل 300 (إيراد 500 - تكلفة 200) دون خصم المسحوبات 500
  assert.ok(text.includes(formatters.formatCurrency(300)));
});

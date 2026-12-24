const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const EXPECTED_NOT_READY_MSG =
  'لا يمكن تفعيل المتجر قبل تحديد أسعار التوصيل لكل محافظات الشحن النشطة. صاحب الداشبورد يحددها من إعدادات المتجر الإلكتروني.';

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
    return require(req);
  };

  const fn = new Function('require', 'module', 'exports', outputText);
  fn(customRequire, mod, mod.exports);
  return mod.exports;
}

function createReactHarness() {
  let states = [];
  let stateIdx = 0;
  let memos = [];
  let memoIdx = 0;
  let effects = [];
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
    useCallback(fn, deps) {
      const idx = memoIdx++;
      const prev = memos[idx];
      const changed =
        !prev || !deps || !prev.deps || deps.some((d, i) => d !== prev.deps[i]);
      if (changed) {
        memos[idx] = { value: fn, deps };
      }
      return memos[idx].value;
    },
    useMemo(fn, deps) {
      const idx = memoIdx++;
      const prev = memos[idx];
      const changed =
        !prev || !deps || !prev.deps || deps.some((d, i) => d !== prev.deps[i]);
      if (changed) {
        memos[idx] = { value: fn(), deps };
      }
      return memos[idx].value;
    },
    useEffect(fn, deps) {
      const idx = effectIdx++;
      const prev = effects[idx];
      const changed =
        !prev || !deps || !prev.deps || deps.some((d, i) => d !== prev.deps[i]);
      if (changed) {
        effects[idx] = { fn, deps, run: true };
      } else {
        effects[idx] = { ...prev, run: false };
      }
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
    memoIdx = 0;
    effectIdx = 0;
    lastTree = expand(Component(props));
    for (const eff of effects) {
      if (eff && eff.run && typeof eff.fn === 'function') eff.fn();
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

function createUiMocks(ReactMock, toasts) {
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
    'lucide-react': iconProxy,
    '@/components/ui/button': {
      Button: ({ children, isLoading, variant, size, ...rest }) =>
        ReactMock.createElement(
          'button',
          { ...rest, 'data-variant': variant, 'data-loading': isLoading },
          ...(children || [])
        ),
    },
    '@/components/ui/card': {
      Card: passthrough('div'),
      CardContent: passthrough('div'),
      CardHeader: passthrough('div'),
      CardTitle: passthrough('h2'),
    },
    '@/components/ui/badge': {
      Badge: ({ variant, children, ...rest }) =>
        ReactMock.createElement('span', { ...rest, 'data-badge': variant }, ...(children || [])),
    },
    '@/components/ui/dialog': {
      Dialog: ({ isOpen, children }) =>
        isOpen ? ReactMock.createElement('div', { 'data-dialog': 'open' }, ...(children || [])) : null,
    },
    '@/components/ui/input': {
      Input: (props) => ReactMock.createElement('input', props),
    },
    '@/components/ui/skeleton': {
      TableSkeletonRows: () => ReactMock.createElement('div', { 'data-skeleton': 'table' }),
      FormReportSkeleton: () => ReactMock.createElement('div', { 'data-skeleton': 'form' }),
    },
    '@/components/motion/toast-provider': {
      useToast: () => ({
        successToast: (msg) => toasts.push({ ok: true, msg }),
        errorToast: (msg) => toasts.push({ ok: false, msg }),
      }),
    },
    '@/lib/design-tokens': { ICON_TOKENS: { strokeWidth: 1.75 } },
    '@/lib/formatters': {
      formatArabicDate: (d) => String(d),
      formatArabicDateTime: (d) => String(d),
      formatCurrency: (n) => String(n),
    },
    '@/lib/rbac': {
      ROLE_LABELS: { admin: 'مدير', cashier: 'كاشير', accountant: 'محاسب' },
      normalizeRoleKey: (r) => r || 'cashier',
    },
  };
}

async function flushMicrotasks() {
  await new Promise((resolve) => setTimeout(resolve, 10));
}

test('1) حساب جاهزية المتجر وحالات العرض الثلاث (مفتوح / مقفول / غير جاهز للتفعيل)', () => {
  const mod = loadTsModule('lib/platform/store-readiness.ts');

  assert.strictEqual(mod.STORE_NOT_READY_ACTIVATION_MESSAGE, EXPECTED_NOT_READY_MSG);
  assert.strictEqual(mod.PLATFORM_STORE_STATE_LABELS.open, 'المتجر مفتوح');
  assert.strictEqual(mod.PLATFORM_STORE_STATE_LABELS.closed, 'المتجر مقفول');
  assert.strictEqual(mod.PLATFORM_STORE_STATE_LABELS.not_ready, 'المتجر غير جاهز للتفعيل');

  // مفتوح دائماً يعيد open
  assert.strictEqual(mod.resolvePlatformStoreState(true, true), 'open');
  assert.strictEqual(mod.resolvePlatformStoreState(true, false), 'open');

  // مقفول + كل المحافظات النشطة مسعّرة (والمحافظة غير النشطة غير مسعّرة مسموح بها) -> closed
  const readyGovs = [
    { is_active: true, is_fee_configured: true },
    { is_active: true, is_fee_configured: true },
    { is_active: false, is_fee_configured: false },
  ];
  const rReady = mod.computeStoreReadiness(readyGovs);
  assert.strictEqual(rReady.isReady, true);
  assert.strictEqual(rReady.activeCount, 2);
  assert.strictEqual(rReady.unconfiguredCount, 0);
  assert.strictEqual(mod.resolvePlatformStoreState(false, rReady.isReady), 'closed');

  // مقفول + وجود محافظة نشطة غير مسعّرة -> not_ready
  const partialGovs = [
    { is_active: true, is_fee_configured: true },
    { is_active: true, is_fee_configured: false },
  ];
  const rPartial = mod.computeStoreReadiness(partialGovs);
  assert.strictEqual(rPartial.isReady, false);
  assert.strictEqual(rPartial.unconfiguredCount, 1);
  assert.strictEqual(mod.resolvePlatformStoreState(false, rPartial.isReady), 'not_ready');

  // مقفول + صفر محافظات نشطة -> not_ready
  const rEmpty = mod.computeStoreReadiness([{ is_active: false, is_fee_configured: true }]);
  assert.strictEqual(rEmpty.isReady, false);
  assert.strictEqual(rEmpty.activeCount, 0);
  assert.strictEqual(mod.resolvePlatformStoreState(false, rEmpty.isReady), 'not_ready');
});

test('2) /platform/shops يعرض الحالات الثلاث، يمنع طلب PATCH للداشبورد غير الجاهز برسالة عربية، ويلتقط أي خطأ API آخر', async () => {
  const prevFetch = global.fetch;
  const fetchCalls = [];
  const toasts = [];

  global.fetch = async (url, init = {}) => {
    fetchCalls.push({ url, method: init.method || 'GET' });
    if (url === '/api/platform/shops') {
      return {
        ok: true,
        async json() {
          return {
            ok: true,
            shops: [
              {
                id: 's-open',
                name: 'محل مفتوح',
                ownerName: 'أحمد',
                ownerEmail: 'open@example.com',
                phone: null,
                currency: 'EGP',
                timezone: 'Africa/Cairo',
                createdAt: '2026-12-01T00:00:00Z',
                isOpen: true,
                storeReady: true,
                storeState: 'open',
                userCount: 1,
              },
              {
                id: 's-closed',
                name: 'محل مقفول',
                ownerName: 'محمد',
                ownerEmail: 'closed@example.com',
                phone: null,
                currency: 'EGP',
                timezone: 'Africa/Cairo',
                createdAt: '2026-12-02T00:00:00Z',
                isOpen: false,
                storeReady: true,
                storeState: 'closed',
                userCount: 2,
              },
              {
                id: 's-not-ready',
                name: 'محل جديد',
                ownerName: 'خالد',
                ownerEmail: 'new@example.com',
                phone: null,
                currency: 'EGP',
                timezone: 'Africa/Cairo',
                createdAt: '2026-12-03T00:00:00Z',
                isOpen: false,
                storeReady: false,
                storeState: 'not_ready',
                userCount: 1,
              },
            ],
          };
        },
      };
    }

    if (url === '/api/platform/shops/s-closed/status') {
      return {
        ok: false,
        status: 500,
        async json() {
          return { ok: false, error: 'تعذر تحديث الحالة حالياً بسبب عطل مؤقت.' };
        },
      };
    }

    throw new Error(`Unexpected fetch: ${url}`);
  };

  try {
    const harness = createReactHarness();
    const mod = loadTsModule(
      'components/platform/platform-shops-client.tsx',
      createUiMocks(harness.ReactMock, toasts)
    );

    harness.render(mod.PlatformShopsClient);
    await flushMicrotasks();
    let tree = harness.rerender();

    const text = getText(tree);
    assert.ok(text.includes('المتجر مفتوح'));
    assert.ok(text.includes('المتجر مقفول'));
    assert.ok(text.includes('المتجر غير جاهز للتفعيل'));

    // البحث عن صف الداشبورد غير الجاهز ثم الضغط على زر «تفعيل»
    const rows = findAll(tree, (el) => el.type === 'tr' && getText(el).includes('محل جديد'));
    assert.strictEqual(rows.length, 1);
    const notReadyActivateBtn = findAll(
      rows[0],
      (el) => el.type === 'button' && getText(el).includes('تفعيل')
    )[0];
    assert.ok(notReadyActivateBtn, 'زر التفعيل يجب أن يظل متاحاً');
    assert.ok(!notReadyActivateBtn.props.disabled);

    await notReadyActivateBtn.props.onClick();
    tree = harness.rerender();

    assert.strictEqual(
      fetchCalls.filter((c) => c.method === 'PATCH').length,
      0,
      'لا يجب إرسال طلب PATCH عند عدم جاهزية المتجر'
    );
    const alertBox = findAll(tree, (el) => el.props.role === 'alert')[0];
    assert.ok(alertBox);
    assert.ok(getText(alertBox).includes(EXPECTED_NOT_READY_MSG));

    // تجربة خطأ API آخر (500) على داشبورد جاهز للتفعيل -> يُعرض في منطقة الخطأ دون انهيار
    const closedRows = findAll(tree, (el) => el.type === 'tr' && getText(el).includes('محل مقفول'));
    const closedActivateBtn = findAll(
      closedRows[0],
      (el) => el.type === 'button' && getText(el).includes('تفعيل')
    )[0];
    await closedActivateBtn.props.onClick();
    await flushMicrotasks();
    tree = harness.rerender();

    assert.strictEqual(
      fetchCalls.filter((c) => c.url === '/api/platform/shops/s-closed/status' && c.method === 'PATCH').length,
      1
    );
    const alertBox2 = findAll(tree, (el) => el.props.role === 'alert')[0];
    assert.ok(getText(alertBox2).includes('تعذر تحديث الحالة حالياً بسبب عطل مؤقت.'));
  } finally {
    global.fetch = prevFetch;
  }
});

test('3) صفحة تفاصيل الداشبورد تعرض الحالة وتمنع طلب PATCH للداشبورد غير الجاهز برسالة عربية وتلتقط أخطاء الخادم', async () => {
  const prevFetch = global.fetch;
  const patchCalls = [];
  let shouldReturnReady = false;

  global.fetch = async (url, init = {}) => {
    if ((init.method || 'GET') === 'PATCH') {
      patchCalls.push(url);
      return {
        ok: false,
        status: 500,
        async json() {
          throw new Error('non-json 500');
        },
      };
    }

    return {
      ok: true,
      async json() {
        return {
          ok: true,
          shop: {
            id: 's-1',
            name: 'محل التجربة',
            owner_name: 'خالد',
            phone: null,
            currency: 'EGP',
            timezone: 'Africa/Cairo',
            created_at: '2026-12-03T00:00:00Z',
            isOpen: false,
            storeReady: shouldReturnReady,
            storeState: shouldReturnReady ? 'closed' : 'not_ready',
            closedMessage: '',
          },
          summary: {
            productsCount: 0,
            customersCount: 0,
            salesCount: 0,
            recentRevenue: 0,
            usersCount: 1,
            latestDrawer: null,
          },
          users: [],
          products: [],
          sales: [],
        };
      },
    };
  };

  try {
    // أ) غير جاهز للتفعيل
    const h1 = createReactHarness();
    const mod1 = loadTsModule(
      'components/platform/platform-shop-dashboard-client.tsx',
      createUiMocks(h1.ReactMock, [])
    );
    h1.render(mod1.PlatformShopDashboardClient, { shopId: 's-1' });
    await flushMicrotasks();
    let tree1 = h1.rerender();
    assert.ok(getText(tree1).includes('المتجر غير جاهز للتفعيل'));
    const btn1 = findAll(
      tree1,
      (el) => el.type === 'button' && getText(el).includes('تفعيل الداشبورد')
    )[0];
    assert.ok(btn1);
    await btn1.props.onClick();
    tree1 = h1.rerender();
    assert.strictEqual(patchCalls.length, 0);
    assert.ok(getText(tree1).includes(EXPECTED_NOT_READY_MSG));

    // ب) جاهز لكن الخادم يرجع 500 غير JSON
    shouldReturnReady = true;
    const h2 = createReactHarness();
    const mod2 = loadTsModule(
      'components/platform/platform-shop-dashboard-client.tsx',
      createUiMocks(h2.ReactMock, [])
    );
    h2.render(mod2.PlatformShopDashboardClient, { shopId: 's-1' });
    await flushMicrotasks();
    let tree2 = h2.rerender();
    assert.ok(getText(tree2).includes('المتجر مقفول'));
    const btn2 = findAll(
      tree2,
      (el) => el.type === 'button' && getText(el).includes('تفعيل الداشبورد')
    )[0];
    await btn2.props.onClick();
    await flushMicrotasks();
    tree2 = h2.rerender();
    assert.strictEqual(patchCalls.length, 1);
    const alert2 = findAll(tree2, (el) => el.props.role === 'alert')[0];
    assert.ok(alert2);
    assert.ok(getText(alert2).includes('تعذر تغيير حالة الداشبورد.'));
  } finally {
    global.fetch = prevFetch;
  }
});

test('4) مسار PATCH /api/platform/shops/[id]/status يرفض تفعيل داشبورد غير جاهز بـ 400 ولا يعدّل store_settings', async () => {
  let upsertCalled = false;

  const mockAdminSb = {
    from(table) {
      if (table === 'shops') {
        return {
          select() {
            return {
              eq() {
                return {
                  is() {
                    return {
                      async maybeSingle() {
                        return { data: { id: 's-new', name: 'محل جديد' }, error: null };
                      },
                    };
                  },
                };
              },
            };
          },
        };
      }
      if (table === 'delivery_governorates') {
        return {
          select() {
            return {
              async eq() {
                return {
                  data: [
                    { is_active: true, is_fee_configured: false },
                    { is_active: true, is_fee_configured: true },
                  ],
                  error: null,
                };
              },
            };
          },
        };
      }
      if (table === 'store_settings') {
        return {
          async upsert() {
            upsertCalled = true;
            return { error: null };
          },
        };
      }
      return { async insert() { return { error: null }; } };
    },
  };

  class MockNextResponse {
    constructor(body, init = {}) {
      this.body = body;
      this.status = init.status || 200;
    }
    static json(body, init = {}) {
      return new MockNextResponse(body, init);
    }
  }

  const routeMod = loadTsModule('app/api/platform/shops/[id]/status/route.ts', {
    'next/server': { NextResponse: MockNextResponse },
    '@/lib/supabase/server': {
      requirePlatformAdmin: async () => ({
        ok: true,
        ctx: { userId: 'admin-1', fullName: 'مدير المنصة' },
      }),
      createAdminSupabaseClient: () => mockAdminSb,
    },
  });

  const res = await routeMod.PATCH(
    {
      async json() {
        return { isOpen: true };
      },
    },
    { params: { id: 's-new' } }
  );

  assert.strictEqual(res.status, 400);
  assert.strictEqual(res.body.ok, false);
  assert.strictEqual(res.body.code, 'store_not_ready');
  assert.strictEqual(res.body.error, EXPECTED_NOT_READY_MSG);
  assert.strictEqual(upsertCalled, false);
});

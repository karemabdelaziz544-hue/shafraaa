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
      if (fs.existsSync(`${resolvedBase}.ts`)) {
        return loadTsModule(path.relative(path.resolve(__dirname, '..'), `${resolvedBase}.ts`), extraMocks);
      }
      if (fs.existsSync(`${resolvedBase}.tsx`)) {
        return loadTsModule(path.relative(path.resolve(__dirname, '..'), `${resolvedBase}.tsx`), extraMocks);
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

test('1) Migration 0033 توسع القيود الأربعة وتبذر دور kitchen وتحدث seed_shop_rbac دون تعديل الميجريشنات السابقة', () => {
  const mig33 = readRepo('supabase/migrations/20261230_000033_kitchen_role.sql');

  // القيود الأربعة
  assert.ok(mig33.includes("profiles_role_check"));
  assert.ok(mig33.includes("CHECK (role IN ('admin', 'owner', 'cashier', 'accountant', 'kitchen'))"));
  assert.ok(mig33.includes("roles_role_key_check"));
  assert.ok(mig33.includes("CHECK (role_key IN ('admin', 'cashier', 'accountant', 'kitchen'))"));
  assert.ok(mig33.includes("role_permissions_role_key_check"));
  assert.ok(mig33.includes("user_invitations_role_check"));

  // تحديث seed_shop_rbac وبذر المحلات الموجودة
  assert.ok(mig33.includes('CREATE OR REPLACE FUNCTION public.seed_shop_rbac(p_shop_id UUID)'));
  assert.ok(mig33.includes("kitchen_defaults TEXT[] := ARRAY["));
  assert.ok(mig33.includes("'delivery.view', 'delivery.update_status'"));
  assert.ok(mig33.includes("SELECT id, 'kitchen', 'المطبخ', 'متابعة طلبات الدليفري وتجهيزها فقط'"));
  assert.ok(mig33.includes('PERFORM public.seed_shop_rbac(s.id);'));

  // عدم المساس بالميجريشنات السابقة 0006, 0028, 0031, 0032
  for (const prev of [
    'supabase/migrations/20261125_000006_rbac_audit_security.sql',
    'supabase/migrations/20261229_000028_delivery_module.sql',
    'supabase/migrations/20261229_000031_delivery_kitchen_note.sql',
    'supabase/migrations/20261229_000032_delivery_promised_time.sql',
  ]) {
    assert.ok(!readRepo(prev).includes("'kitchen'"), `${prev} لا يجب تعديله لإضافة kitchen`);
  }
});

test('2) PUT /api/admin/roles يقبل kitchen ويطبع «المطبخ» في التدقيق ويرفض admin', async () => {
  const upsertedRows = [];
  const auditRows = [];
  const rolesRoute = loadTsModule('app/api/admin/roles/route.ts', {
    'next/server': {
      NextResponse: {
        json: (body, init) => ({ body, status: init?.status || 200 }),
      },
    },
    '@/lib/supabase/server': {
      requireServerAuth: async () => ({
        ok: true,
        ctx: {
          shopId: 'shop-1',
          userId: 'admin-1',
          fullName: 'المدير',
          role: 'admin',
          supabase: {
            from: (table) => {
              if (table === 'role_permissions') {
                return {
                  upsert: async (rows) => {
                    upsertedRows.push(...rows);
                    return { error: null };
                  },
                };
              }
              if (table === 'audit_logs') {
                return {
                  insert: async (row) => {
                    auditRows.push(row);
                    return { error: null };
                  },
                };
              }
              return {};
            },
          },
        },
      }),
    },
  });

  // قبول kitchen
  const okRes = await rolesRoute.PUT({
    json: async () => ({
      roleKey: 'kitchen',
      permissions: { 'delivery.view': true, 'delivery.update_status': true },
    }),
  });
  assert.strictEqual(okRes.status, 200);
  assert.strictEqual(okRes.body.ok, true);
  assert.ok(upsertedRows.some((r) => r.role_key === 'kitchen' && r.permission_key === 'delivery.view' && r.allowed === true));
  assert.ok(upsertedRows.some((r) => r.role_key === 'kitchen' && r.permission_key === 'reports.view' && r.allowed === false));
  assert.ok(auditRows[0].new_data.details.includes('المطبخ'));

  // رفض admin
  const adminRes = await rolesRoute.PUT({
    json: async () => ({ roleKey: 'admin', permissions: {} }),
  });
  assert.strictEqual(adminRes.status, 400);
  assert.strictEqual(adminRes.body.ok, false);
});

test('3) شاشة /users تعرض خيار «المطبخ» في المصفوفة ونموذجي الإنشاء والتعديل، وإنشاء متجر جديد يبذر 4 أدوار', () => {
  const usersSrc = readRepo('src/app/users/page.tsx');
  assert.ok(usersSrc.includes("kitchen: Object.fromEntries("));
  assert.ok(usersSrc.includes("useState<'cashier' | 'accountant' | 'kitchen'>('cashier')"));
  assert.ok(usersSrc.includes("(['cashier', 'accountant', 'kitchen'] as const)"));
  const kitchenOptionMatches = usersSrc.match(/<option value="kitchen">\{ROLE_LABELS\.kitchen\}<\/option>/g);
  assert.strictEqual(kitchenOptionMatches ? kitchenOptionMatches.length : 0, 2, 'يجب وجود خيار المطبخ في الإنشاء والتعديل');
  assert.ok(usersSrc.includes("u.role === 'kitchen' ? 'warning'"));

  const constants = loadTsModule('lib/platform/constants.ts');
  assert.strictEqual(constants.DEFAULT_SHOP_ROLES.length, 4);
  assert.ok(constants.DEFAULT_SHOP_ROLES.some((r) => r.role_key === 'kitchen' && r.display_name === 'المطبخ'));

  const createShopSrc = readRepo('src/lib/platform/create-shop.ts');
  assert.ok(createShopSrc.includes("['admin', 'cashier', 'accountant', 'kitchen'] as RoleKey[]"));
});

test('4) Header يخفي شارة الدرج لمن لا يملك drawer.view ويظهرها لمن يملكها، و/delivery يقيّد «إلغاء» بـ sales.view ويستخدم شريط 6 شرائح', () => {
  const passthrough = (tag, R) => ({ children, ...rest }) => R.createElement(tag, rest, ...(children || []));
  const iconProxy = new Proxy(
    {},
    { get: (_t, prop) => (prop === '__esModule' ? true : () => null) }
  );

  const renderHeader = (perms) => {
    const h = createReactHarness();
    const headerMod = loadTsModule('components/layout/header.tsx', {
      react: Object.assign({ default: h.ReactMock }, h.ReactMock),
      'next/link': ({ href, children, ...rest }) => h.ReactMock.createElement('a', { href, ...rest }, ...(children || [])),
      'next/navigation': { usePathname: () => '/delivery', useRouter: () => ({ push() {} }) },
      'lucide-react': iconProxy,
      '@/lib/store/shop-store': {
        useShop: () => ({
          activeDrawer: { id: 'd1' },
          currentUserName: 'المطبخ',
          shopName: 'السطوحي',
          userRole: 'kitchen',
          can: (k) => Boolean(perms[k]),
          isAuthenticated: true,
          isSupabaseConfigured: true,
          newOnlineOrdersCount: 0,
          signOut: async () => {},
        }),
      },
      '@/components/ui/button': { Button: passthrough('button', h.ReactMock) },
      '@/components/ui/theme-toggle': { ThemeToggle: () => null },
      '@/components/layout/desktop-sidebar': { NAV_ITEMS: [{ href: '/delivery', label: 'الدليفري' }] },
      '@/lib/formatters': { formatArabicDate: () => '30 ديسمبر 2026' },
      '@/lib/design-tokens': { ICON_TOKENS: { strokeWidth: 1.75 } },
    });
    return getText(h.render(headerMod.Header));
  };

  assert.ok(!renderHeader({ 'delivery.view': true }).includes('الدرج مفتوح'));
  assert.ok(renderHeader({ 'drawer.view': true }).includes('الدرج مفتوح'));

  // /delivery: إظهار الملغاة + استبعاد المسلّمة + إخفاء زر «إلغاء» عن المطبخ وإظهاره للكاشير
  const orders = [
    { id: 'd-rec', invoiceId: 'i1', customerName: 'عميل نشط', customerPhone: '01012345678', customerAddress: 'عنوان 123', notes: '', kitchenNote: '', promisedTime: '', status: 'received', receivedAt: '2026-12-30T10:00:00Z', createdAt: '2026-12-30T10:00:00Z' },
    { id: 'd-del', invoiceId: 'i2', customerName: 'عميل مُسلّم', customerPhone: '01012345678', customerAddress: 'عنوان 123', notes: '', kitchenNote: '', promisedTime: '', status: 'delivered', receivedAt: '2026-12-30T08:00:00Z', deliveredAt: '2026-12-30T09:00:00Z', createdAt: '2026-12-30T08:00:00Z' },
    { id: 'd-can', invoiceId: 'i3', customerName: 'عميل ملغاة', customerPhone: '01012345678', customerAddress: 'عنوان 123', notes: '', kitchenNote: '', promisedTime: '', status: 'cancelled', cancelledReason: 'اعتذر العميل', receivedAt: '2026-12-30T07:00:00Z', createdAt: '2026-12-30T07:00:00Z' },
  ];
  const invoices = [
    { id: 'i1', invoiceNumber: 'INV-1', totalAmount: 100, remainingAmount: 100, status: 'completed', items: [] },
    { id: 'i2', invoiceNumber: 'INV-2', totalAmount: 100, remainingAmount: 0, status: 'completed', items: [] },
    { id: 'i3', invoiceNumber: 'INV-3', totalAmount: 100, remainingAmount: 100, status: 'cancelled', items: [] },
  ];

  const makeDeliveryHarness = (perms) => {
    const h = createReactHarness();
    const mod = loadTsModule('app/delivery/page.tsx', {
      react: Object.assign({ default: h.ReactMock }, h.ReactMock),
      'next/link': ({ href, children, ...rest }) => h.ReactMock.createElement('a', { href, ...rest }, ...(children || [])),
      'lucide-react': iconProxy,
      '@/lib/store/shop-store': {
        useShop: () => ({
          deliveryOrders: orders,
          deliveryOrderEvents: [],
          salesInvoices: invoices,
          features: { preparations: true, returns: false, delivery: true },
          updateDeliveryStatus: async () => ({ ok: true }),
          collectInvoicePayment: async () => ({ ok: true }),
          can: (k) => Boolean(perms[k]),
          isInitialLoading: false,
        }),
      },
      '@/components/ui/button': { Button: passthrough('button', h.ReactMock) },
      '@/components/ui/card': { Card: passthrough('div', h.ReactMock), CardContent: passthrough('div', h.ReactMock) },
      '@/components/ui/badge': { Badge: passthrough('span', h.ReactMock) },
      '@/components/ui/dialog': {
        Dialog: ({ isOpen, title, children }) =>
          isOpen ? h.ReactMock.createElement('div', { 'data-dialog': 'open' }, h.ReactMock.createElement('h3', null, title), ...(children || [])) : null,
      },
      '@/lib/formatters': {
        formatCurrency: (n) => `${Number(n || 0).toFixed(2)} ج.م`,
        formatArabicDateTime: (v) => String(v),
      },
      '@/lib/design-tokens': { ICON_TOKENS: { strokeWidth: 1.75 } },
    });
    return { h, mod };
  };

  // مستخدم مطبخ
  const kitchenCtx = makeDeliveryHarness({ 'delivery.view': true, 'delivery.update_status': true });
  const getChip = (tree, label) =>
    findAll(
      tree,
      (el) => el.type === 'button' && el.props['aria-pressed'] !== undefined && getText(el).includes(label)
    )[0];

  let kTree = kitchenCtx.h.render(kitchenCtx.mod.default);
  let kText = getText(kTree);
  assert.strictEqual(getChip(kTree, 'النشطة').props['aria-pressed'], true);
  assert.ok(kText.includes('عميل نشط'));
  assert.ok(!kText.includes('عميل مُسلّم'), 'الطلبات المسلمة مستبعدة من «النشطة»');
  assert.ok(!kText.includes('عميل ملغاة'), 'الطلبات الملغاة مستبعدة من «النشطة»');

  // الضغط على شريحة «تم التسليم» يعرض الطلب للقراءة فقط
  getChip(kTree, 'تم التسليم').props.onClick();
  kTree = kitchenCtx.h.rerender();
  assert.ok(getText(kTree).includes('عميل مُسلّم'), 'يجب ظهور المسلّم عند اختيار «تم التسليم»');
  findAll(kTree, (el) => el.type === 'button' && getText(el).includes('INV-2'))[0].props.onClick();
  kTree = kitchenCtx.h.rerender();
  const delPopupBtns = findAll(
    findAll(kTree, (el) => el.props['data-dialog'] === 'open')[0],
    (el) => el.type === 'button'
  ).map((b) => getText(b).trim());
  assert.ok(!delPopupBtns.includes('تم التجهيز'));
  assert.ok(!delPopupBtns.includes('في الطريق'));
  assert.ok(!delPopupBtns.includes('تم التسليم'));
  assert.ok(!delPopupBtns.includes('إلغاء'));

  // الضغط على شريحة «ملغاة» يعرض الطلب الملغى وسببه بدون أزرار إجراءات
  getChip(kTree, 'ملغاة').props.onClick();
  kTree = kitchenCtx.h.rerender();
  assert.ok(getText(kTree).includes('عميل ملغاة'), 'يجب ظهور الملغاة عند اختيار «ملغاة»');
  findAll(kTree, (el) => el.type === 'button' && getText(el).includes('INV-3'))[0].props.onClick();
  kTree = kitchenCtx.h.rerender();
  const canPopup = findAll(kTree, (el) => el.props['data-dialog'] === 'open')[0];
  assert.ok(getText(canPopup).includes('اعتذر العميل'));
  const canPopupBtns = findAll(canPopup, (el) => el.type === 'button').map((b) => getText(b).trim());
  assert.ok(!canPopupBtns.includes('تم التجهيز'));
  assert.ok(!canPopupBtns.includes('في الطريق'));
  assert.ok(!canPopupBtns.includes('تم التسليم'));
  assert.ok(!canPopupBtns.includes('إلغاء'));

  // العودة إلى «النشطة» وفتح نافذة الطلب النشط: لا يوجد «إلغاء» للمطبخ
  getChip(kTree, 'النشطة').props.onClick();
  kTree = kitchenCtx.h.rerender();
  findAll(kTree, (el) => el.type === 'button' && getText(el).includes('INV-1'))[0].props.onClick();
  kTree = kitchenCtx.h.rerender();
  const kPopupText = getText(findAll(kTree, (el) => el.props['data-dialog'] === 'open')[0]);
  assert.ok(!kPopupText.includes('إلغاء'), 'المطبخ لا يملك زر إلغاء الطلب');

  // مستخدم كاشير (يملك sales.view): يرى زر «إلغاء»
  const cashierCtx = makeDeliveryHarness({ 'delivery.view': true, 'delivery.update_status': true, 'sales.view': true });
  let cTree = cashierCtx.h.render(cashierCtx.mod.default);
  findAll(cTree, (el) => el.type === 'button' && getText(el).includes('INV-1'))[0].props.onClick();
  cTree = cashierCtx.h.rerender();
  const cPopupText = getText(findAll(cTree, (el) => el.props['data-dialog'] === 'open')[0]);
  assert.ok(cPopupText.includes('إلغاء'), 'الكاشير يحتفظ بزر إلغاء الطلب');
});

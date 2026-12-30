const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const REPO_ROOT = path.resolve(__dirname, '../..');

function readRepo(relPath) {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

function createMemoryStorage() {
  const map = new Map();
  return {
    get length() {
      return map.size;
    },
    key(i) {
      return Array.from(map.keys())[i] ?? null;
    },
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(String(k), String(v));
    },
    removeItem(k) {
      map.delete(String(k));
    },
    keys() {
      return Array.from(map.keys());
    },
  };
}

function createReactHarness() {
  const states = [];
  let stateIdx = 0;
  const refs = [];
  let refIdx = 0;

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
      return factory();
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
    stateIdx = 0;
    refIdx = 0;
    return expand(Component(props));
  }

  return { ReactMock, render };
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
    if (req.startsWith('./') || req.startsWith('../')) {
      const baseDir = path.dirname(fullPath);
      const resolvedTs = path.resolve(baseDir, `${req}.ts`);
      if (fs.existsSync(resolvedTs)) {
        return loadTsModule(path.relative(path.resolve(__dirname, '..'), resolvedTs), extraMocks);
      }
      const resolvedTsx = path.resolve(baseDir, `${req}.tsx`);
      if (fs.existsSync(resolvedTsx)) {
        return loadTsModule(path.relative(path.resolve(__dirname, '..'), resolvedTsx), extraMocks);
      }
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

const iconProxy = new Proxy(
  {},
  { get: (_t, prop) => (prop === '__esModule' ? true : () => null) }
);

const snap = loadTsModule('lib/tenant-snapshot.ts');

test('1) Snapshot written for shop A is ignored and discarded when shop B or legacy key is read', () => {
  const storage = createMemoryStorage();
  const payloadA = {
    shopId: 'shop-shafra',
    shopName: 'شفرة',
    shopLogoUrl: 'https://cdn.example.com/shop-shafra/logo.png',
    salesInvoices: [{ id: 'inv-A', totalAmount: 999 }],
    customers: [{ id: 'cust-A', name: 'عميل شفرة' }],
    products: [{ id: 'prod-A', name: 'صنف شفرة' }],
    permissions: { 'settings.manage': true },
  };

  assert.strictEqual(snap.writeShopSnapshot(storage, 'user-A', payloadA), true);
  assert.deepStrictEqual(storage.keys(), ['shafra_snapshot_user-A_shop-shafra']);

  // Matching user + shop reads correctly
  const okRead = snap.readShopSnapshot(storage, 'user-A', 'shop-shafra');
  assert.strictEqual(okRead.shopName, 'شفرة');
  assert.strictEqual(okRead.salesInvoices[0].id, 'inv-A');

  // Different shop or user gets null
  assert.strictEqual(snap.readShopSnapshot(storage, 'user-B', 'shop-satohy'), null);
  assert.strictEqual(snap.readShopSnapshot(storage, 'user-A', 'shop-satohy'), null);
  assert.strictEqual(snap.readShopSnapshot(storage, 'user-A', null), null);

  // Tampered key storing shop A's payload under shop B's key is discarded and removed
  const tamperedKey = snap.buildShopSnapshotKey('user-B', 'shop-satohy');
  storage.setItem(
    tamperedKey,
    JSON.stringify({
      _meta: { version: 2, userId: 'user-B', shopId: 'shop-satohy' },
      payload: payloadA,
    })
  );
  assert.strictEqual(snap.readShopSnapshot(storage, 'user-B', 'shop-satohy'), null);
  assert.strictEqual(storage.getItem(tamperedKey), null);

  // Legacy user-only key (shafra_snapshot_user-B) is removed and never read
  storage.setItem('shafra_snapshot_user-B', JSON.stringify(payloadA));
  assert.strictEqual(snap.readShopSnapshot(storage, 'user-B', 'shop-satohy'), null);
  assert.strictEqual(storage.getItem('shafra_snapshot_user-B'), null);
});

test('2) AppShell renders loading skeleton with NO shop name, NO logo, and NO shop figures while identity is unresolved', () => {
  const renderShell = (overrides) => {
    const h = createReactHarness();
    const passthrough = (tag) => ({ children, ...rest }) =>
      h.ReactMock.createElement(tag, rest, ...(children || []));
    const mod = loadTsModule('components/layout/app-shell.tsx', {
      react: Object.assign({ default: h.ReactMock }, h.ReactMock),
      'next/navigation': { usePathname: () => '/', useRouter: () => ({ replace() {}, prefetch() {} }) },
      'lucide-react': iconProxy,
      '@/lib/store/shop-store': {
        useShop: () => ({
          shopId: null,
          shopName: '',
          shopLogoUrl: null,
          isAuthChecking: false,
          isAuthenticated: true,
          isSupabaseConfigured: true,
          permissions: { 'dashboard.view': true },
          cloudError: null,
          syncError: null,
          clearSyncError() {},
          closedTodayPrompt: null,
          dismissClosedTodayPrompt() {},
          reopenClosedDay: async () => ({ ok: true }),
          can: () => true,
          userRole: 'admin',
          isPlatformAdmin: false,
          refreshFromCloud: async () => true,
          ...overrides,
        }),
      },
      '@/components/layout/desktop-sidebar': { DesktopSidebar: () => h.ReactMock.createElement('aside', { 'data-sidebar': '1' }, 'SIDEBAR_SHOWN') },
      '@/components/layout/mobile-bottom-nav': { MobileBottomNav: () => null },
      '@/components/layout/header': { Header: () => h.ReactMock.createElement('header', { 'data-header': '1' }, 'HEADER_SHOWN') },
      '@/components/layout/shop-favicon': { ShopFavicon: () => null },
      '@/components/motion/top-progress-bar': { TopProgressBar: () => null },
      '@/components/motion/route-transition': { RouteTransition: passthrough('div') },
      '@/components/ui/skeleton': {
        DashboardSkeleton: () => h.ReactMock.createElement('div', { 'data-skeleton': '1' }, 'LOADING'),
      },
    });
    return h.render(mod.AppShell, {
      children: [h.ReactMock.createElement('div', { 'data-page': '1' }, 'PAGE_CONTENT')],
    });
  };

  // Unresolved shopId with empty name
  const unresolvedEmpty = renderShell({ shopId: null, shopName: '', shopLogoUrl: null });
  assert.strictEqual(findAll(unresolvedEmpty, (e) => e.props['data-skeleton'] === '1').length, 1);
  assert.strictEqual(findAll(unresolvedEmpty, (e) => e.props['data-sidebar'] === '1').length, 0);
  assert.strictEqual(findAll(unresolvedEmpty, (e) => e.props['data-header'] === '1').length, 0);
  assert.strictEqual(findAll(unresolvedEmpty, (e) => e.type === 'img').length, 0);

  // Even if stale name/logo were somehow in memory while shopId is null -> still blocked
  const unresolvedStale = renderShell({
    shopId: null,
    shopName: 'شفرة',
    shopLogoUrl: 'https://cdn.example.com/shop-shafra/logo.png',
  });
  const staleText = getText(unresolvedStale);
  assert.strictEqual(findAll(unresolvedStale, (e) => e.props['data-skeleton'] === '1').length, 1);
  assert.ok(!staleText.includes('شفرة'));
  assert.ok(!staleText.includes('SIDEBAR_SHOWN'));
  assert.ok(!staleText.includes('HEADER_SHOWN'));
});

test('3) Client-side navigation after shop switch keeps current shop name and logo without reload', () => {
  const storage = createMemoryStorage();
  // Write Shop A (شفرة) then switch to Shop B (السطوحي)
  snap.writeShopSnapshot(storage, 'user-A', {
    shopId: 'shop-shafra',
    shopName: 'شفرة',
    shopLogoUrl: 'https://cdn.example.com/shop-shafra/logo.png',
  });
  snap.writeShopSnapshot(storage, 'user-B', {
    shopId: 'shop-satohy',
    shopName: 'السطوحي',
    shopLogoUrl: 'https://cdn.example.com/shop-satohy/logo.png?v=2',
  });

  // Only Shop B's snapshot key survives
  assert.deepStrictEqual(storage.keys(), ['shafra_snapshot_user-B_shop-satohy']);
  const active = snap.readShopSnapshot(storage, 'user-B', 'shop-satohy');

  for (const route of ['/', '/sales', '/settings']) {
    const h = createReactHarness();
    const mocks = {
      react: Object.assign({ default: h.ReactMock }, h.ReactMock),
      'next/link': ({ href, children, ...rest }) =>
        h.ReactMock.createElement('a', { href, ...rest }, ...(children || [])),
      'next/navigation': { usePathname: () => route, useRouter: () => ({ push() {} }) },
      'lucide-react': iconProxy,
      '@/components/ui/button': {
        Button: ({ children, ...rest }) => h.ReactMock.createElement('button', rest, ...(children || [])),
        cn: (...args) => args.filter(Boolean).join(' '),
      },
      '@/components/ui/theme-toggle': { ThemeToggle: () => null },
      '@/lib/store/shop-store': {
        useShop: () => ({
          userId: 'user-B',
          userEmail: 'owner@satohy.com',
          shopId: active.shopId,
          shopName: active.shopName,
          shopLogoUrl: active.shopLogoUrl,
          currentUserName: 'خالد وليد',
          userRole: 'admin',
          isPlatformAdmin: false,
          activeDrawer: null,
          newOnlineOrdersCount: 0,
          isSupabaseConfigured: true,
          isAuthenticated: true,
          features: { preparations: true, returns: false, delivery: true },
          can: () => true,
          signOut: async () => {},
        }),
      },
      '@/lib/formatters': { formatArabicDate: () => '30 ديسمبر 2026' },
    };

    const sidebarMod = loadTsModule('components/layout/desktop-sidebar.tsx', mocks);
    const headerMod = loadTsModule('components/layout/header.tsx', {
      ...mocks,
      '@/components/layout/desktop-sidebar': { NAV_ITEMS: [{ href: route, label: 'صفحة' }] },
    });

    const sidebarTree = h.render(sidebarMod.DesktopSidebar);
    const headerTree = h.render(headerMod.Header);

    assert.ok(getText(sidebarTree).includes('السطوحي'));
    assert.ok(!getText(sidebarTree).includes('شفرة'));
    assert.ok(!getText(headerTree).includes('شفرة'));

    const sImg = findAll(sidebarTree, (e) => e.type === 'img')[0];
    const hImg = findAll(headerTree, (e) => e.type === 'img')[0];
    assert.strictEqual(sImg.props.src, 'https://cdn.example.com/shop-satohy/logo.png?v=2');
    assert.strictEqual(hImg.props.src, 'https://cdn.example.com/shop-satohy/logo.png?v=2');
  }
});

test('4) Signing out clears all snapshot keys and patchShopSnapshot refuses cross-shop mutation', () => {
  const storage = createMemoryStorage();
  storage.setItem('shafra_snapshot_user-A', JSON.stringify({ shopId: 'shop-shafra' }));
  storage.setItem('shafra_snapshot_user-A_shop-shafra', JSON.stringify({ _meta: { version: 2, userId: 'user-A', shopId: 'shop-shafra' }, payload: { shopId: 'shop-shafra', shopName: 'شفرة' } }));
  storage.setItem('shafra_snapshot_user-B_shop-satohy', JSON.stringify({ _meta: { version: 2, userId: 'user-B', shopId: 'shop-satohy' }, payload: { shopId: 'shop-satohy', shopName: 'السطوحي' } }));
  storage.setItem('shafra_theme_mode', 'dark');

  // patchShopSnapshot refuses to mutate a mismatched shop key
  assert.strictEqual(
    snap.patchShopSnapshot(storage, 'user-B', 'shop-shafra', { shopLogoUrl: 'https://evil.test/x.png' }),
    false
  );

  // clearAllShopSnapshots removes every shafra_snapshot_* key while keeping theme prefs
  snap.clearAllShopSnapshots(storage);
  assert.deepStrictEqual(storage.keys(), ['shafra_theme_mode']);
});

test('5) shop-store clears shop identity/state on sign-out, awaits setSession on login, and checks session drift on route changes', () => {
  const storeSrc = readRepo('src/lib/store/shop-store.tsx');

  // No unguarded raw shafra_snapshot_ reads/writes remain in shop-store.tsx
  assert.ok(!storeSrc.includes('sessionStorage.getItem(`shafra_snapshot_'));
  assert.ok(!storeSrc.includes('sessionStorage.setItem(`shafra_snapshot_'));
  assert.ok(!storeSrc.includes('sessionStorage.removeItem(`shafra_snapshot_'));

  // clearShopState resets shop identity & wallet/payment fields
  const clearIdx = storeSrc.indexOf('const clearShopState = useCallback');
  const clearBlock = storeSrc.slice(clearIdx, clearIdx + 1600);
  assert.ok(clearBlock.includes("setShopName(supabase ? '' : 'محل شفرة')"));
  assert.ok(clearBlock.includes('setShopLogoUrl(null)'));
  assert.ok(clearBlock.includes('setShopWallets([])'));
  assert.ok(clearBlock.includes('setCustomerPayments([])'));
  assert.ok(clearBlock.includes('setInvoicePayments([])'));

  // completeFastLogin awaits setSession before hydrating in background
  assert.match(storeSrc, /await supabase\.auth\s*\.setSession\(/);

  // Route-change drift guard checks supabase.auth.getSession() on pathname change
  assert.match(storeSrc, /loadedUserRef\.current && sessionUser\.id !== loadedUserRef\.current/);
});

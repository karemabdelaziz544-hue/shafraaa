const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function createReactHarness() {
  let states = [];
  let stateIdx = 0;
  let effects = [];
  let effectIdx = 0;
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
    useEffect(fn, deps) {
      const idx = effectIdx++;
      const prev = effects[idx];
      const changed =
        !prev ||
        !deps ||
        !prev.deps ||
        deps.length !== prev.deps.length ||
        deps.some((d, i) => d !== prev.deps[i]);
      if (changed) {
        effects[idx] = { deps };
        fn();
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
    effectIdx = 0;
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
    if (req.startsWith('./')) {
      const targetTs = path.resolve(path.dirname(fullPath), `${req}.ts`);
      const targetTsx = path.resolve(path.dirname(fullPath), `${req}.tsx`);
      if (fs.existsSync(targetTs)) {
        return loadTsModule(path.relative(path.resolve(__dirname, '..'), targetTs), extraMocks);
      }
      if (fs.existsSync(targetTsx)) {
        return loadTsModule(path.relative(path.resolve(__dirname, '..'), targetTsx), extraMocks);
      }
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

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      map.set(k, String(v));
    },
    removeItem: (k) => {
      map.delete(k);
    },
    dump: () => Object.fromEntries(map.entries()),
  };
}

function setupSidebarModule(h, { pathname = '/', shopState, storage }) {
  global.window = { localStorage: storage };
  global.document = { documentElement: { dataset: {} } };
  const iconProxy = new Proxy(
    {},
    {
      get: (_t, prop) => {
        if (prop === '__esModule') return true;
        return () => h.ReactMock.createElement('svg', { 'data-icon': String(prop) });
      },
    }
  );
  const passthrough = (tag) => ({ children, ...rest }) =>
    h.ReactMock.createElement(tag, rest, ...(children || []));

  const mocks = {
    react: Object.assign({ default: h.ReactMock }, h.ReactMock),
    'next/link': ({ href, children, ...rest }) =>
      h.ReactMock.createElement('a', { href, ...rest }, ...(children || [])),
    'next/navigation': { usePathname: () => pathname },
    'framer-motion': {
      AnimatePresence: passthrough('div'),
      m: { div: passthrough('div') },
    },
    'lucide-react': iconProxy,
    '@/components/ui/button': {
      cn: (...args) => args.filter(Boolean).join(' '),
    },
    '@/components/ui/shop-logo': {
      ShopLogo: () => null,
    },
    '@/lib/store/shop-store': {
      useShop: () => shopState,
    },
  };

  const desktopMod = loadTsModule('components/layout/desktop-sidebar.tsx', mocks);
  const mobileMod = loadTsModule('components/layout/mobile-bottom-nav.tsx', mocks);
  return { desktopMod, mobileMod };
}

test('1) Owner sees all six sections in order; only «التشغيل اليومي» defaults to open', () => {
  const storage = createMemoryStorage();
  const h = createReactHarness();
  const { desktopMod } = setupSidebarModule(h, {
    pathname: '/',
    storage,
    shopState: {
      userId: 'owner-1',
      userEmail: 'owner@test.com',
      shopName: 'السطوحي',
      currentUserName: 'المالك',
      userRole: 'admin',
      isPlatformAdmin: false,
      can: () => true,
      features: { preparations: true, returns: true, delivery: true },
      isSupabaseConfigured: true,
      isAuthenticated: true,
      newOnlineOrdersCount: 2,
      signOut: async () => {},
    },
  });

  const tree = h.render(desktopMod.DesktopSidebar);
  const sections = findAll(tree, (el) => Boolean(el.props['data-sidebar-section']));
  assert.deepStrictEqual(
    sections.map((s) => s.props['data-sidebar-section']),
    ['daily-ops', 'products-inventory', 'parties', 'money-closing', 'team', 'system']
  );

  const headers = findAll(
    tree,
    (el) => el.type === 'button' && el.props['aria-controls']?.startsWith('sidebar-section-')
  );
  assert.deepStrictEqual(
    headers.map((btn) => getText(btn).trim()),
    ['التشغيل اليومي', 'المنتجات والمخزون', 'الأطراف', 'الفلوس والإقفال', 'الفريق', 'النظام']
  );
  assert.strictEqual(headers[0].props['aria-expanded'], true);
  for (let i = 1; i < headers.length; i++) {
    assert.strictEqual(headers[i].props['aria-expanded'], false);
  }
  // Every route is preserved in NAV_ITEMS
  assert.strictEqual(desktopMod.NAV_ITEMS.length, 25);
});

test('2) Empty sections do not render: cashier with daily-ops permissions sees only «التشغيل اليومي»', () => {
  const storage = createMemoryStorage();
  const h = createReactHarness();
  const dailyOpsPerms = new Set(['pos.view', 'sales.view', 'online_orders.view', 'delivery.view']);
  const { desktopMod } = setupSidebarModule(h, {
    pathname: '/sales/new',
    storage,
    shopState: {
      userId: 'cashier-1',
      shopName: 'السطوحي',
      currentUserName: 'كاشير',
      userRole: 'cashier',
      can: (k) => dailyOpsPerms.has(k),
      features: { preparations: false, returns: true, delivery: true },
      isSupabaseConfigured: true,
      isAuthenticated: true,
      newOnlineOrdersCount: 0,
      signOut: async () => {},
    },
  });

  const tree = h.render(desktopMod.DesktopSidebar);
  const sections = findAll(tree, (el) => Boolean(el.props['data-sidebar-section']));
  assert.strictEqual(sections.length, 1);
  assert.strictEqual(sections[0].props['data-sidebar-section'], 'daily-ops');
  assert.ok(getText(sections[0]).includes('التشغيل اليومي'));

  // Zero permissions -> zero sections
  const hNone = createReactHarness();
  const noneCtx = setupSidebarModule(hNone, {
    pathname: '/no-permission',
    storage,
    shopState: {
      userId: 'nobody',
      shopName: 'السطوحي',
      currentUserName: 'مستخدم',
      userRole: 'cashier',
      can: () => false,
      features: { preparations: false, returns: true, delivery: false },
      isSupabaseConfigured: true,
      isAuthenticated: true,
      newOnlineOrdersCount: 0,
      signOut: async () => {},
    },
  });
  const noneTree = hNone.render(noneCtx.desktopMod.DesktopSidebar);
  assert.strictEqual(
    findAll(noneTree, (el) => Boolean(el.props['data-sidebar-section'])).length,
    0
  );
});

test('3) Section holding active route opens even when stored state is collapsed; toggling hides items and writes localStorage', () => {
  const storage = createMemoryStorage();
  storage.setItem(
    'shafraaa.sidebar.sections',
    JSON.stringify({
      'owner-1': {
        'daily-ops': true,
        'products-inventory': false,
        parties: true,
        'money-closing': false,
        team: false,
        system: false,
      },
    })
  );

  const h = createReactHarness();
  const { desktopMod } = setupSidebarModule(h, {
    pathname: '/products/abc-123',
    storage,
    shopState: {
      userId: 'owner-1',
      shopName: 'السطوحي',
      currentUserName: 'المالك',
      userRole: 'admin',
      can: () => true,
      features: { preparations: true, returns: true, delivery: true },
      isSupabaseConfigured: true,
      isAuthenticated: true,
      newOnlineOrdersCount: 0,
      signOut: async () => {},
    },
  });

  let tree = h.render(desktopMod.DesktopSidebar);
  // Flush post-effect commit pass (mirrors React running useEffect after initial mount)
  tree = h.rerender();
  const productsBtn = findAll(
    tree,
    (el) => el.type === 'button' && el.props['aria-controls'] === 'sidebar-section-products-inventory'
  )[0];
  assert.strictEqual(productsBtn.props['aria-expanded'], true, 'القسم النشط يُفتح حتى لو محفوظ مطوياً');
  assert.ok(findAll(tree, (el) => el.props.id === 'sidebar-section-products-inventory').length === 1);
  assert.ok(getText(tree).includes('المنتجات والأسعار'));

  // Collapse «الأطراف» (currently open from storage) -> hides items & persists
  const partiesBtn = findAll(
    tree,
    (el) => el.type === 'button' && el.props['aria-controls'] === 'sidebar-section-parties'
  )[0];
  assert.strictEqual(partiesBtn.props['aria-expanded'], true);
  partiesBtn.props.onClick();
  tree = h.rerender();

  const partiesBtnAfter = findAll(
    tree,
    (el) => el.type === 'button' && el.props['aria-controls'] === 'sidebar-section-parties'
  )[0];
  assert.strictEqual(partiesBtnAfter.props['aria-expanded'], false);
  assert.strictEqual(findAll(tree, (el) => el.props.id === 'sidebar-section-parties').length, 0);

  const persisted = JSON.parse(storage.getItem('shafraaa.sidebar.sections'));
  assert.strictEqual(persisted['owner-1'].parties, false);
});

test('4) Mobile bottom bar keeps 4 primary links; «المزيد» sheet renders the 6 collapsible sections', () => {
  const storage = createMemoryStorage();
  const h = createReactHarness();
  const { mobileMod } = setupSidebarModule(h, {
    pathname: '/suppliers',
    storage,
    shopState: {
      userId: 'owner-1',
      can: () => true,
      features: { preparations: true, returns: true, delivery: true },
      newOnlineOrdersCount: 0,
    },
  });

  let tree = h.render(mobileMod.MobileBottomNav);
  const bottomNav = findAll(tree, (el) => el.type === 'nav')[0];
  const quickLinks = findAll(bottomNav, (el) => el.type === 'a');
  assert.deepStrictEqual(
    quickLinks.map((a) => a.props.href),
    ['/', '/sales/new', '/products', '/drawer']
  );

  // Open «المزيد» sheet
  const moreBtn = findAll(bottomNav, (el) => el.type === 'button')[0];
  moreBtn.props.onClick();
  tree = h.rerender();

  const mobileSections = findAll(tree, (el) => Boolean(el.props['data-mobile-sidebar-section']));
  assert.deepStrictEqual(
    mobileSections.map((s) => s.props['data-mobile-sidebar-section']),
    ['daily-ops', 'products-inventory', 'parties', 'money-closing', 'team', 'system']
  );
  // Active route /suppliers opens «الأطراف»
  const partiesHeader = findAll(
    tree,
    (el) => el.type === 'button' && el.props['aria-controls'] === 'mobile-sidebar-section-parties'
  )[0];
  assert.strictEqual(partiesHeader.props['aria-expanded'], true);
});

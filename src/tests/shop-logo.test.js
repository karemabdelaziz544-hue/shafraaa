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
    currentComponent = Component;
    currentProps = props;
    stateIdx = 0;
    refIdx = 0;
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

function createCommonMocks(ReactMock, shopOverrides = {}) {
  const passthrough = (tag) => ({ children, ...rest }) =>
    ReactMock.createElement(tag, rest, ...(children || []));

  const defaultShop = {
    shopId: 'shop-123',
    userId: 'user-1',
    userEmail: 'owner@test.com',
    shopName: 'السطوحي',
    shopAddress: 'دمياط الجديدة',
    shopLogoUrl: null,
    businessType: 'general',
    features: { preparations: false, returns: true, delivery: false },
    shopTimezone: 'Africa/Cairo',
    closingVarianceThreshold: 100,
    currentUserName: 'خالد وليد',
    userRole: 'admin',
    isPlatformAdmin: false,
    isAuthenticated: true,
    isSupabaseConfigured: true,
    activeDrawer: { id: 'd1' },
    newOnlineOrdersCount: 0,
    cloudStatus: 'connected',
    cloudError: null,
    shopOwners: [],
    ownerWithdrawals: [],
    shopWallets: [],
    customerPayments: [],
    invoicePayments: [],
    deliveryOrders: [],
    sessionTimeoutMinutes: 60,
    can: () => true,
    signOut: async () => {},
    refreshFromCloud: async () => true,
    exportDatabaseJSON: () => '{}',
    restoreDatabaseJSON: () => true,
    resetToSampleData: () => {},
    updateSessionTimeout: async () => ({ ok: true }),
    updateClosingVarianceThreshold: async () => ({ ok: true }),
    updateShopName: async () => ({ ok: true }),
    updateShopAddress: async () => ({ ok: true }),
    updateBusinessType: async () => ({ ok: true }),
    uploadShopLogo: async () => ({ ok: true }),
    removeShopLogo: async () => ({ ok: true }),
    addShopOwner: async () => ({ ok: true }),
    updateShopOwner: async () => ({ ok: true }),
    deleteShopOwner: async () => ({ ok: true }),
    addShopWallet: async () => ({ ok: true }),
    updateShopWallet: async () => ({ ok: true }),
    deactivateShopWallet: async () => ({ ok: true }),
    ...shopOverrides,
  };

  return {
    react: Object.assign({ default: ReactMock }, ReactMock),
    'next/link': ({ href, children, ...rest }) =>
      ReactMock.createElement('a', { href, ...rest }, ...(children || [])),
    'next/navigation': {
      usePathname: () => '/',
      useRouter: () => ({ push() {} }),
    },
    'lucide-react': iconProxy,
    '@/lib/store/shop-store': { useShop: () => defaultShop },
    '@/components/layout/theme-provider': {
      useTheme: () => ({ theme: 'light', setTheme: () => {} }),
    },
    '@/components/ui/button': {
      Button: passthrough('button'),
      cn: (...args) => args.filter(Boolean).join(' '),
    },
    '@/components/ui/card': {
      Card: passthrough('div'),
      CardHeader: passthrough('div'),
      CardTitle: passthrough('h3'),
      CardContent: passthrough('div'),
    },
    '@/components/ui/badge': { Badge: passthrough('span') },
    '@/components/ui/theme-toggle': { ThemeToggle: () => null },
    '@/lib/formatters': {
      formatArabicDate: () => '30 ديسمبر 2026',
      formatArabicDateTime: () => '30 ديسمبر 2026 - 12:00 م',
      formatCurrency: (n) => `${n} ج.م`,
      formatUserGreeting: (name) => `أهلًا يا ${name || 'مستخدم'}`,
    },
    '@/lib/export-feedback': { triggerBlobDownload: () => ({ ok: true, message: 'ok' }) },
    '@/lib/timezone': { getShopTodayDateKey: () => '2026-12-30' },
  };
}

test('1) Migration 0035 adds nullable logo_url and creates shop-logos bucket with folder-scoped RLS', () => {
  const sql = readRepo('supabase/migrations/20261230_000035_shop_logo.sql');
  assert.match(sql, /ALTER\s+TABLE\s+public\.shops\s+ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+logo_url\s+TEXT\s+NULL\s*;/i);
  assert.match(sql, /'shop-logos'/);
  assert.match(sql, /2097152/);
  assert.match(sql, /image\/png/);
  assert.match(sql, /image\/jpeg/);
  assert.match(sql, /image\/webp/);
  assert.match(sql, /\(storage\.foldername\(name\)\)\[1\]\s*=\s*public\.get_current_user_shop_id\(\)::text/);
  assert.match(sql, /public\.has_permission\('settings\.manage'\)/);
});

test('2) validateShopLogoFile rejects invalid types and >2MB files with Arabic messages, accepts png/jpg/webp', () => {
  const mod = loadTsModule('lib/shop-logo.ts');

  const gif = mod.validateShopLogoFile({ type: 'image/gif', name: 'logo.gif', size: 1000 });
  assert.strictEqual(gif.ok, false);
  assert.match(gif.error, /PNG|JPG|WebP/);

  const svg = mod.validateShopLogoFile({ type: 'image/svg+xml', name: 'logo.svg', size: 500 });
  assert.strictEqual(svg.ok, false);
  assert.match(svg.error, /PNG|JPG|WebP/);

  const pdf = mod.validateShopLogoFile({ type: 'application/pdf', name: 'logo.pdf', size: 500 });
  assert.strictEqual(pdf.ok, false);
  assert.match(pdf.error, /PNG|JPG|WebP/);

  const big = mod.validateShopLogoFile({
    type: 'image/png',
    name: 'logo.png',
    size: 2 * 1024 * 1024 + 1,
  });
  assert.strictEqual(big.ok, false);
  assert.match(big.error, /٢ ميجا/);

  const png = mod.validateShopLogoFile({ type: 'image/png', name: 'logo.png', size: 512000 });
  assert.deepStrictEqual(png, { ok: true, ext: 'png', contentType: 'image/png' });

  const jpg = mod.validateShopLogoFile({ type: 'image/jpeg', name: 'logo.jpg', size: 512000 });
  assert.deepStrictEqual(jpg, { ok: true, ext: 'jpg', contentType: 'image/jpeg' });

  const webp = mod.validateShopLogoFile({ type: 'image/webp', name: 'logo.webp', size: 512000 });
  assert.deepStrictEqual(webp, { ok: true, ext: 'webp', contentType: 'image/webp' });
});

test('3) buildShopLogoPath and uploadShopLogoToStorage write to shop-logos/{shop_id}/logo.{ext} and never fallback to base64', async () => {
  const logoMod = loadTsModule('lib/shop-logo.ts');
  assert.strictEqual(
    logoMod.buildShopLogoPath('shop-abc', 'png'),
    'shop-abc/logo.png'
  );
  assert.strictEqual(
    logoMod.buildShopLogoPath('shop-abc', 'webp'),
    'shop-abc/logo.webp'
  );

  const syncMod = loadTsModule('lib/supabase/shop-sync.ts');
  const calls = [];
  const fakeSupabase = {
    storage: {
      from(bucket) {
        return {
          async upload(objPath, file, opts) {
            calls.push({ op: 'upload', bucket, objPath, file, opts });
            return { error: null };
          },
          getPublicUrl(objPath) {
            calls.push({ op: 'getPublicUrl', bucket, objPath });
            return { data: { publicUrl: `https://example.supabase.co/storage/v1/object/public/${bucket}/${objPath}` } };
          },
        };
      },
    },
  };

  const okRes = await syncMod.uploadShopLogoToStorage(
    fakeSupabase,
    'shop-abc',
    { size: 123 },
    'jpg',
    'image/jpeg'
  );
  assert.strictEqual(okRes.ok, true);
  assert.strictEqual(okRes.path, 'shop-abc/logo.jpg');
  assert.ok(okRes.publicUrl.startsWith('https://example.supabase.co/storage/v1/object/public/shop-logos/shop-abc/logo.jpg?v='));
  assert.strictEqual(calls[0].bucket, 'shop-logos');
  assert.strictEqual(calls[0].objPath, 'shop-abc/logo.jpg');
  assert.strictEqual(calls[0].opts.upsert, true);
  assert.strictEqual(calls[0].opts.contentType, 'image/jpeg');

  const missingBucketSupabase = {
    storage: {
      from() {
        return {
          async upload() {
            return { error: { message: 'Bucket not found' } };
          },
        };
      },
    },
  };
  const errRes = await syncMod.uploadShopLogoToStorage(
    missingBucketSupabase,
    'shop-abc',
    { size: 123 },
    'png',
    'image/png'
  );
  assert.strictEqual(errRes.ok, false);
  assert.match(errRes.error, /0035/);
});

test('4) DesktopSidebar and Header render logo img when set, letter tile when missing, and fall back on image error', () => {
  // DesktopSidebar with logo
  const hs1 = createReactHarness();
  const sidebarWithLogo = loadTsModule(
    'components/layout/desktop-sidebar.tsx',
    createCommonMocks(hs1.ReactMock, {
      shopName: 'السطوحي',
      shopLogoUrl: 'https://cdn.example.com/shop-123/logo.png',
    })
  );
  let tree = hs1.render(sidebarWithLogo.DesktopSidebar);
  let imgs = findAll(tree, (el) => el.type === 'img');
  assert.strictEqual(imgs.length, 1);
  assert.strictEqual(imgs[0].props.src, 'https://cdn.example.com/shop-123/logo.png');

  // Trigger image error -> falls back to letter tile
  imgs[0].props.onError();
  tree = hs1.rerender();
  assert.strictEqual(findAll(tree, (el) => el.type === 'img').length, 0);
  const fallbacksAfterErr = findAll(
    tree,
    (el) => el.props && el.props['data-shop-logo-fallback'] === 'true'
  );
  assert.strictEqual(fallbacksAfterErr.length, 1);
  assert.strictEqual(getText(fallbacksAfterErr[0]), 'ا');
  assert.ok(fallbacksAfterErr[0].props.className.includes('bg-primary-tint'));
  assert.ok(fallbacksAfterErr[0].props.className.includes('text-primary'));

  // DesktopSidebar without logo
  const hs2 = createReactHarness();
  const sidebarNoLogo = loadTsModule(
    'components/layout/desktop-sidebar.tsx',
    createCommonMocks(hs2.ReactMock, { shopName: 'محل شفرة', shopLogoUrl: null })
  );
  const noLogoTree = hs2.render(sidebarNoLogo.DesktopSidebar);
  assert.strictEqual(findAll(noLogoTree, (el) => el.type === 'img').length, 0);
  const noLogoFallback = findAll(
    noLogoTree,
    (el) => el.props && el.props['data-shop-logo-fallback'] === 'true'
  );
  assert.strictEqual(noLogoFallback.length, 1);
  assert.strictEqual(getText(noLogoFallback[0]), 'ش');

  // Header with logo & error fallback
  const hh1 = createReactHarness();
  const headerWithLogo = loadTsModule('components/layout/header.tsx', {
    ...createCommonMocks(hh1.ReactMock, {
      shopName: 'السطوحي',
      shopLogoUrl: 'https://cdn.example.com/shop-123/logo.webp',
    }),
    '@/components/layout/desktop-sidebar': { NAV_ITEMS: [{ href: '/', label: 'الرئيسية' }] },
  });
  let hTree = hh1.render(headerWithLogo.Header);
  let hImgs = findAll(hTree, (el) => el.type === 'img');
  assert.strictEqual(hImgs.length, 1);
  assert.strictEqual(hImgs[0].props.src, 'https://cdn.example.com/shop-123/logo.webp');

  hImgs[0].props.onError();
  hTree = hh1.rerender();
  assert.strictEqual(findAll(hTree, (el) => el.type === 'img').length, 0);
  const hFallback = findAll(
    hTree,
    (el) => el.props && el.props['data-shop-logo-fallback'] === 'true'
  );
  assert.strictEqual(hFallback.length, 1);
  assert.ok(hFallback[0].props.className.includes('bg-primary-tint'));

  // Header without logo
  const hh2 = createReactHarness();
  const headerNoLogo = loadTsModule('components/layout/header.tsx', {
    ...createCommonMocks(hh2.ReactMock, { shopName: 'السطوحي', shopLogoUrl: null }),
    '@/components/layout/desktop-sidebar': { NAV_ITEMS: [{ href: '/', label: 'الرئيسية' }] },
  });
  const hNoLogoTree = hh2.render(headerNoLogo.Header);
  assert.strictEqual(findAll(hNoLogoTree, (el) => el.type === 'img').length, 0);
  assert.strictEqual(
    findAll(hNoLogoTree, (el) => el.props && el.props['data-shop-logo-fallback'] === 'true').length,
    1
  );
});

test('5) InvoicePrintView renders 40px centered logo only when set and keeps header <p> count unchanged', () => {
  const sampleInvoice = {
    id: 'inv-logo-1',
    invoiceNumber: 'INV-2026-00010',
    createdAt: '2026-12-30T12:00:00Z',
    customerName: 'عميل نقدي',
    paymentMethod: 'cash',
    subtotal: 100,
    discount: 0,
    totalAmount: 100,
    paidAmount: 100,
    remainingAmount: 0,
    items: [],
  };

  // With logo, empty address
  const hWith = createReactHarness();
  const mWith = loadTsModule(
    'components/invoice-print-view.tsx',
    createCommonMocks(hWith.ReactMock, {
      shopName: 'السطوحي',
      shopAddress: '',
      shopLogoUrl: 'https://cdn.example.com/shop-123/logo.png',
    })
  );
  const treeWith = hWith.render(mWith.InvoicePrintView, { invoice: sampleInvoice, onClose: () => {} });
  const headerWith = findAll(
    treeWith,
    (el) => el.type === 'div' && el.props.className && el.props.className.includes('text-center space-y-1 border-b')
  )[0];
  assert.ok(headerWith);
  assert.strictEqual(findAll(headerWith, (el) => el.type === 'img').length, 1);
  assert.strictEqual(findAll(headerWith, (el) => el.type === 'p').length, 2);

  // Without logo, empty address -> no img and no fallback tile
  const hWithout = createReactHarness();
  const mWithout = loadTsModule(
    'components/invoice-print-view.tsx',
    createCommonMocks(hWithout.ReactMock, {
      shopName: 'السطوحي',
      shopAddress: '',
      shopLogoUrl: null,
    })
  );
  const treeWithout = hWithout.render(mWithout.InvoicePrintView, {
    invoice: sampleInvoice,
    onClose: () => {},
  });
  const headerWithout = findAll(
    treeWithout,
    (el) => el.type === 'div' && el.props.className && el.props.className.includes('text-center space-y-1 border-b')
  )[0];
  assert.ok(headerWithout);
  assert.strictEqual(findAll(headerWithout, (el) => el.type === 'img').length, 0);
  assert.strictEqual(
    findAll(headerWithout, (el) => el.props && el.props['data-shop-logo-fallback'] === 'true').length,
    0
  );
  assert.strictEqual(findAll(headerWithout, (el) => el.type === 'p').length, 2);
});

test('6) SettingsPage gates logo upload/remove on settings.manage and shows Arabic hint & controls', async () => {
  // Admin with settings.manage and no logo
  const h1 = createReactHarness();
  const m1 = loadTsModule(
    'app/settings/page.tsx',
    createCommonMocks(h1.ReactMock, {
      shopLogoUrl: null,
      can: (perm) => perm === 'settings.manage' || perm === 'settings.view',
    })
  );
  const t1 = getText(h1.render(m1.default));
  assert.ok(t1.includes('ارفع لوجو المحل'));
  assert.ok(t1.includes('صورة مربعة أفضل، وأقل من ٢ ميجا.'));
  assert.ok(!t1.includes('شيل اللوجو'));

  // With logo -> «شيل اللوجو» appears
  const h2 = createReactHarness();
  const m2 = loadTsModule(
    'app/settings/page.tsx',
    createCommonMocks(h2.ReactMock, {
      shopLogoUrl: 'https://cdn.example.com/shop-123/logo.png',
      can: (perm) => perm === 'settings.manage' || perm === 'settings.view',
    })
  );
  const t2 = getText(h2.render(m2.default));
  assert.ok(t2.includes('ارفع لوجو المحل'));
  assert.ok(t2.includes('شيل اللوجو'));

  // Without settings.manage -> controls hidden
  const h3 = createReactHarness();
  const m3 = loadTsModule(
    'app/settings/page.tsx',
    createCommonMocks(h3.ReactMock, {
      shopLogoUrl: 'https://cdn.example.com/shop-123/logo.png',
      userRole: 'cashier',
      can: (perm) => perm === 'settings.view',
    })
  );
  const t3 = getText(h3.render(m3.default));
  assert.ok(!t3.includes('ارفع لوجو المحل'));
  assert.ok(!t3.includes('شيل اللوجو'));
});

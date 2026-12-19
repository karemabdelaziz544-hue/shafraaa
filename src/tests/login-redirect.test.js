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
  let cleanups = [];
  let currentComponent = null;
  let currentProps = {};

  const ReactMock = {
    Fragment: Symbol.for('react.fragment'),
    Suspense: ({ children }) => ReactMock.createElement(ReactMock.Fragment, null, ...(children || [])),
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

  function runEffects() {
    for (const cleanup of cleanups) {
      if (typeof cleanup === 'function') cleanup();
    }
    cleanups = [];
    for (const fn of effects) {
      if (typeof fn === 'function') {
        const maybeCleanup = fn();
        if (typeof maybeCleanup === 'function') cleanups.push(maybeCleanup);
      }
    }
  }

  function render(Component, props = {}) {
    currentComponent = Component;
    currentProps = props;
    stateIdx = 0;
    effectIdx = 0;
    effects = [];
    const raw = currentComponent(currentProps);
    const expanded = expand(raw);
    runEffects();
    return expanded;
  }

  function rerender() {
    return render(currentComponent, currentProps);
  }

  function unmount() {
    for (const cleanup of cleanups) {
      if (typeof cleanup === 'function') cleanup();
    }
    cleanups = [];
  }

  return { ReactMock, render, rerender, unmount };
}

function findAll(node, predicate, out = []) {
  if (!node) return out;
  if (Array.isArray(node)) {
    for (const item of node) findAll(item, predicate, out);
    return out;
  }
  if (typeof node === 'object' && node.$$typeof === 'mock.element') {
    if (predicate(node)) out.push(node);
    findAll(node.props.children, predicate, out);
  }
  return out;
}

function getText(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(getText).join(' ');
  if (typeof node === 'object' && node.$$typeof === 'mock.element') {
    return getText(node.props.children);
  }
  return '';
}

function loadLoginModule(ReactMock, { routerReplace, shopCtx }) {
  const fullPath = path.resolve(__dirname, '../components/auth/login-client.tsx');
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

  const mocks = {
    react: Object.assign({ default: ReactMock }, ReactMock),
    'next/link': ({ href, children, ...rest }) =>
      ReactMock.createElement('a', { href, ...rest }, ...(children || [])),
    'next/navigation': {
      useRouter: () => ({ replace: routerReplace || (() => {}), push: () => {} }),
      useSearchParams: () => new URLSearchParams(),
    },
    'lucide-react': iconProxy,
    '@/components/ui/button': {
      Button: ({ children, isLoading, ...rest }) =>
        ReactMock.createElement('button', { ...rest, 'data-loading': Boolean(isLoading) }, ...(children || [])),
    },
    '@/components/ui/card': {
      Card: passthrough('div'),
      CardHeader: passthrough('div'),
      CardTitle: passthrough('h1'),
      CardContent: passthrough('div'),
    },
    '@/lib/supabase/client': {
      createClient: () => ({ auth: {} }),
    },
    '@/lib/store/shop-store': {
      useShop: () => shopCtx,
    },
    '@/lib/design-tokens': {
      ICON_TOKENS: { strokeWidth: 1.75 },
    },
  };

  const mod = { exports: {} };
  const fn = new Function('require', 'module', 'exports', outputText);
  fn((req) => {
    if (mocks[req]) return mocks[req];
    return require(req);
  }, mod, mod.exports);
  return mod.exports;
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('1) resolveSafeRedirectTarget accepts internal paths and rejects external URLs or /login', () => {
  const harness = createReactHarness();
  const mod = loadLoginModule(harness.ReactMock, {
    shopCtx: { completeFastLogin: async () => {}, shopName: 'شفرة' },
  });

  assert.strictEqual(mod.resolveSafeRedirectTarget('/'), '/');
  assert.strictEqual(mod.resolveSafeRedirectTarget('/sales/new'), '/sales/new');
  assert.strictEqual(mod.resolveSafeRedirectTarget('/sales/new?tab=1'), '/sales/new?tab=1');
  assert.strictEqual(mod.resolveSafeRedirectTarget('https://evil.example/phish'), '/');
  assert.strictEqual(mod.resolveSafeRedirectTarget('//evil.example/phish'), '/');
  assert.strictEqual(mod.resolveSafeRedirectTarget('/login'), '/');
  assert.strictEqual(mod.resolveSafeRedirectTarget('/login?timeout=1'), '/');
  assert.strictEqual(mod.resolveSafeRedirectTarget(''), '/');
  assert.strictEqual(mod.resolveSafeRedirectTarget(null, '/sales/new'), '/sales/new');
});

test('2) successful sign-in calls completeFastLogin, soft-redirects, falls back to hardNavigate, then shows visible error + manual link if still stuck', async () => {
  const prevFetch = global.fetch;
  const prevWindow = global.window;
  global.window = { location: { pathname: '/login', assign: () => {} } };
  global.fetch = async () => ({
    ok: true,
    json: async () => ({
      ok: true,
      redirectTo: '/sales/new',
      user: { id: 'u-1', email: 'cashier@shafra.com' },
      session: { access_token: 'tok', refresh_token: 'ref' },
      bootstrap: {
        shopId: 's-1',
        shopName: 'شفرة',
        ownerName: 'كريم',
        fullName: 'كاشير',
        role: 'cashier',
        sessionTimeoutMinutes: 120,
        permissions: { 'pos.view': true },
      },
    }),
  });

  const routerCalls = [];
  const hardCalls = [];
  let fastLoginCalls = 0;
  const harness = createReactHarness();

  try {
    const mod = loadLoginModule(harness.ReactMock, {
      routerReplace: (url) => routerCalls.push(url),
      shopCtx: {
        completeFastLogin: async () => {
          fastLoginCalls += 1;
        },
        shopName: 'شفرة',
        isAuthenticated: false,
        isAuthChecking: false,
      },
    });

    let tree = harness.render(mod.LoginClient, {
      initialShopName: 'شفرة',
      redirectFallbackMs: 25,
      redirectErrorMs: 70,
      hardNavigate: (url) => hardCalls.push(url),
    });

    const emailInput = findAll(tree, (el) => el.type === 'input' && el.props.type === 'email')[0];
    const passInput = findAll(tree, (el) => el.type === 'input' && el.props.type === 'password')[0];
    emailInput.props.onChange({ target: { value: 'cashier@shafra.com' } });
    passInput.props.onChange({ target: { value: 'Secret123!' } });
    tree = harness.rerender();

    const form = findAll(tree, (el) => el.type === 'form')[0];
    await form.props.onSubmit({ preventDefault() {} });

    assert.strictEqual(fastLoginCalls, 1);
    assert.deepStrictEqual(routerCalls, ['/sales/new']);
    assert.strictEqual(hardCalls.length, 0);

    // Wait for hard-navigation fallback while still on /login
    await wait(40);
    assert.deepStrictEqual(hardCalls, ['/sales/new']);

    // Wait for error watchdog while still on /login
    await wait(50);
    tree = harness.rerender();
    const submitBtn = findAll(tree, (el) => el.type === 'button' && el.props.type === 'submit')[0];
    assert.strictEqual(submitBtn.props['data-loading'], false, 'يجب إيقاف حالة التحميل عند تعثر الانتقال التلقائي');

    const text = getText(tree);
    assert.ok(text.includes('تم تسجيل الدخول بنجاح، لكن تعذر الانتقال التلقائي'));
    const continueLink = findAll(
      tree,
      (el) => el.type === 'a' && el.props.href === '/sales/new'
    )[0];
    assert.ok(continueLink, 'يجب عرض رابط يدوي للمتابعة إلى المسار المطلوب');
    assert.ok(getText(continueLink).includes('المتابعة إلى لوحة التحكم'));
    harness.unmount();
  } finally {
    global.fetch = prevFetch;
    global.window = prevWindow;
  }
});

test('3) when session already exists on /login, LoginFormContent redirects immediately', () => {
  const prevWindow = global.window;
  global.window = { location: { pathname: '/login', assign: () => {} } };
  const routerCalls = [];
  const harness = createReactHarness();

  try {
    const mod = loadLoginModule(harness.ReactMock, {
      routerReplace: (url) => routerCalls.push(url),
      shopCtx: {
        completeFastLogin: async () => {},
        shopName: 'شفرة',
        isAuthenticated: true,
        isAuthChecking: false,
        permissions: { 'dashboard.view': false, 'pos.view': true },
      },
    });

    harness.render(mod.LoginClient, {
      initialShopName: 'شفرة',
      redirectFallbackMs: 500,
      redirectErrorMs: 1000,
    });

    assert.deepStrictEqual(routerCalls, ['/sales/new']);
    harness.unmount();
  } finally {
    global.window = prevWindow;
  }
});

test('4) login request timeout stops loading and shows Arabic error message', async () => {
  const prevFetch = global.fetch;
  global.fetch = (_url, opts) =>
    new Promise((_resolve, reject) => {
      if (opts && opts.signal) {
        opts.signal.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      }
    });

  const harness = createReactHarness();
  try {
    const mod = loadLoginModule(harness.ReactMock, {
      shopCtx: {
        completeFastLogin: async () => {},
        shopName: 'شفرة',
        isAuthenticated: false,
        isAuthChecking: false,
      },
    });

    let tree = harness.render(mod.LoginClient, {
      initialShopName: 'شفرة',
      requestTimeoutMs: 30,
    });

    const emailInput = findAll(tree, (el) => el.type === 'input' && el.props.type === 'email')[0];
    const passInput = findAll(tree, (el) => el.type === 'input' && el.props.type === 'password')[0];
    emailInput.props.onChange({ target: { value: 'demo@shafra.com' } });
    passInput.props.onChange({ target: { value: 'DemoShafra2026!' } });
    tree = harness.rerender();

    const form = findAll(tree, (el) => el.type === 'form')[0];
    await form.props.onSubmit({ preventDefault() {} });

    tree = harness.rerender();
    const submitBtn = findAll(tree, (el) => el.type === 'button' && el.props.type === 'submit')[0];
    assert.strictEqual(submitBtn.props['data-loading'], false);
    assert.ok(getText(tree).includes('انتهت مهلة الاتصال بالخادم أثناء تسجيل الدخول'));
    harness.unmount();
  } finally {
    global.fetch = prevFetch;
  }
});

test('5) rbac invariants stay intact on login-client.tsx (no router.refresh and no signUp)', () => {
  const src = fs.readFileSync(
    path.resolve(__dirname, '../components/auth/login-client.tsx'),
    'utf8'
  );
  assert.strictEqual(src.includes('router.refresh()'), false);
  assert.strictEqual(src.includes('signUp'), false);
});

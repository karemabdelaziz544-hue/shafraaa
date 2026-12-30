const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const repoRoot = path.resolve(__dirname, '..', '..');
const readRepo = (rel) => fs.readFileSync(path.join(repoRoot, rel), 'utf8');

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
    if (Object.prototype.hasOwnProperty.call(extraMocks, req)) return extraMocks[req];
    if (req.startsWith('@/lib/')) {
      const sub = req.replace(/^@\//, '');
      const tsPath = path.resolve(__dirname, '..', `${sub}.ts`);
      if (fs.existsSync(tsPath)) return loadTsModule(`${sub}.ts`, extraMocks);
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

  new Function('require', 'module', 'exports', outputText)(customRequire, mod, mod.exports);
  return mod.exports;
}

function createFakeAdminSb(options = {}) {
  const calls = [];
  const state = {
    shops: [],
    store_settings: [],
    shop_owners: [],
    user_invitations: [],
    profiles: [...(options.existingProfiles || [])],
    roles: [],
    role_permissions: [],
    delivery_governorates: [],
    expense_categories: [],
    authUsers: [...(options.existingAuthUsers || [])],
    deletedUsers: [],
    deletedShops: [],
    lastInviteRedirect: null,
  };

  const makeTable = (tableName) => ({
    select() {
      const filters = [];
      const builder = {
        ilike(col, val) {
          filters.push((r) => String(r[col] || '').toLowerCase() === String(val).toLowerCase());
          return builder;
        },
        eq(col, val) {
          filters.push((r) => r[col] === val);
          return builder;
        },
        limit() {
          return builder;
        },
        async maybeSingle() {
          const found = (state[tableName] || []).find((r) => filters.every((f) => f(r))) || null;
          return { data: found, error: null };
        },
      };
      return builder;
    },
    insert(payload) {
      calls.push(`insert:${tableName}`);
      if (options.failAt === `insert:${tableName}`) {
        const res = { data: null, error: { message: `Forced failure on ${tableName}` } };
        return {
          ...res,
          select: () => ({ single: async () => res }),
          then: (resolve) => resolve(res),
        };
      }
      const rows = Array.isArray(payload) ? payload : [payload];
      const inserted = rows.map((r, i) => ({
        id: r.id || `${tableName}-${state[tableName].length + i + 1}`,
        ...r,
      }));
      state[tableName].push(...inserted);
      const res = { data: Array.isArray(payload) ? inserted : inserted[0], error: null };
      return {
        ...res,
        select: () => ({ single: async () => res }),
        then: (resolve) => resolve(res),
      };
    },
    upsert(payload) {
      calls.push(`upsert:${tableName}`);
      if (options.failAt === `upsert:${tableName}`) {
        return Promise.resolve({ data: null, error: { message: `Forced upsert failure on ${tableName}` } });
      }
      const rows = Array.isArray(payload) ? payload : [payload];
      state[tableName].push(...rows);
      return Promise.resolve({ data: rows, error: null });
    },
    update(patch) {
      calls.push(`update:${tableName}`);
      const filters = [];
      const builder = {
        eq(col, val) {
          filters.push((r) => r[col] === val);
          return builder;
        },
        ilike(col, val) {
          filters.push((r) => String(r[col] || '').toLowerCase() === String(val).toLowerCase());
          return Promise.resolve({ data: null, error: null }).then(() => {
            for (const row of state[tableName] || []) {
              if (filters.every((f) => f(row))) Object.assign(row, patch);
            }
            return { data: null, error: null };
          });
        },
      };
      return builder;
    },
    delete() {
      return {
        eq(col, val) {
          if (tableName === 'shops') state.deletedShops.push(val);
          state[tableName] = (state[tableName] || []).filter((r) => r[col] !== val);
          return Promise.resolve({ error: null });
        },
      };
    },
  });

  const adminSb = {
    from: (tableName) => makeTable(tableName),
    auth: {
      admin: {
        async listUsers() {
          return { data: { users: state.authUsers }, error: null };
        },
        async inviteUserByEmail(email, opts) {
          calls.push('auth:inviteUserByEmail');
          state.lastInviteRedirect = opts?.redirectTo || null;
          if (options.failAt === 'auth:invite') {
            return { data: null, error: { message: options.inviteError || 'Invite failed' } };
          }
          const user = { id: 'auth-new-owner-1', email };
          state.authUsers.push(user);
          return { data: { user }, error: null };
        },
        async createUser({ email }) {
          calls.push('auth:createUser');
          const user = { id: 'auth-new-owner-1', email };
          state.authUsers.push(user);
          return { data: { user }, error: null };
        },
        async deleteUser(id) {
          state.deletedUsers.push(id);
          state.authUsers = state.authUsers.filter((u) => u.id !== id);
          return { error: null };
        },
      },
    },
  };

  return { adminSb, state, calls };
}

test('1) Migration 21 adds is_platform_admin default false, grants ONLY شفرة owner, and protects escalation', () => {
  const sql = readRepo('supabase/migrations/20261223_000021_platform_admin_and_shop_onboarding.sql');
  assert.match(sql, /ADD COLUMN IF NOT EXISTS is_platform_admin BOOLEAN NOT NULL DEFAULT false/);
  assert.match(sql, /id = 'a538c8aa-f357-41ef-b37c-941a66460614'/);
  assert.match(sql, /shop_id = 'c4549f4d-ff9f-41e0-9c60-d96b2492e207'/);
  assert.match(sql, /lower\(email\) = 'karemabdelaziz211@gmail\.com'/);
  assert.match(sql, /CREATE TRIGGER trg_protect_profile_platform_admin/);
  assert.match(sql, /'isPlatformAdmin', COALESCE\(v_prof\.is_platform_admin, false\)/);
});

test('2) Server-side enforcement covers /platform layout, middleware (before admin early exit), and all API routes', () => {
  const serverSrc = readRepo('src/lib/supabase/server.ts');
  const middlewareSrc = readRepo('src/middleware.ts');
  const layoutSrc = readRepo('src/app/platform/layout.tsx');
  const sidebarSrc = readRepo('src/components/layout/desktop-sidebar.tsx');

  assert.ok(serverSrc.includes('export async function requirePlatformAdmin()'));
  assert.ok(layoutSrc.includes('requirePlatformAdmin()'));
  assert.ok(layoutSrc.includes("redirect('/no-permission')"));

  // middleware checks /platform BEFORE role === 'admin' early exit
  const platformCheckIdx = middlewareSrc.indexOf('if (isPlatformRoute)');
  const adminExitIdx = middlewareSrc.indexOf("if (role === 'admin')");
  assert.ok(platformCheckIdx > 0 && adminExitIdx > 0 && platformCheckIdx < adminExitIdx);

  // Every API route under /api/platform calls requirePlatformAdmin()
  for (const rel of [
    'src/app/api/platform/shops/route.ts',
    'src/app/api/platform/shops/[id]/route.ts',
    'src/app/api/platform/shops/[id]/status/route.ts',
  ]) {
    const src = readRepo(rel);
    assert.ok(src.includes('requirePlatformAdmin()'), `${rel} must call requirePlatformAdmin()`);
  }

  // Sidebar shows الداشبوردات only for platform admins
  assert.ok(sidebarSrc.includes('{isPlatformAdmin && ('));
  assert.ok(sidebarSrc.includes('/platform/shops'));
  assert.ok(sidebarSrc.includes('الداشبوردات'));

  const shopsClientSrc = readRepo('src/components/platform/platform-shops-client.tsx');
  assert.ok(shopsClientSrc.includes('إدارة الداشبوردات'));
  assert.ok(shopsClientSrc.includes('داشبورد جديد'));
  assert.ok(shopsClientSrc.includes('اسم المحل'));
  assert.ok(shopsClientSrc.includes('فتح الداشبورد'));

  const shopDetailSrc = readRepo('src/components/platform/platform-shop-dashboard-client.tsx');
  assert.ok(shopDetailSrc.includes('إيقاف الداشبورد'));
  assert.ok(shopDetailSrc.includes('تفعيل الداشبورد'));
});

test('3) getSiteOrigin uses NEXT_PUBLIC_SITE_URL or request origin, and shafraaa-healix5 never appears', () => {
  const prevEnv = process.env.NEXT_PUBLIC_SITE_URL;
  try {
    process.env.NEXT_PUBLIC_SITE_URL = 'https://custom.shafraa.example/';
    const siteUrl = loadTsModule('lib/site-url.ts');
    assert.strictEqual(
      siteUrl.getSiteOrigin({ url: 'http://localhost:3000/api/x' }),
      'https://custom.shafraa.example'
    );
    assert.strictEqual(
      siteUrl.buildAuthCallbackUrl('/reset-password', { url: 'http://localhost:3000/api/x' }),
      'https://custom.shafraa.example/auth/callback?next=/reset-password'
    );

    delete process.env.NEXT_PUBLIC_SITE_URL;
    assert.strictEqual(
      siteUrl.getSiteOrigin({
        url: 'http://localhost:3000/api/platform/shops',
        headers: new Map([
          ['x-forwarded-proto', 'https'],
          ['x-forwarded-host', 'pos.example.com'],
        ]),
      }),
      'https://pos.example.com'
    );
  } finally {
    if (prevEnv === undefined) delete process.env.NEXT_PUBLIC_SITE_URL;
    else process.env.NEXT_PUBLIC_SITE_URL = prevEnv;
  }

  // Ensure hardcoded legacy domain does not exist anywhere in src/ or supabase/
  const walk = (dir) => {
    let files = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) files = files.concat(walk(full));
      else if (/\.(ts|tsx|js|mjs|sql)$/.test(entry.name) && !full.endsWith('platform-create-shop.test.js')) {
        files.push(full);
      }
    }
    return files;
  };
  for (const file of [...walk(path.join(repoRoot, 'src')), ...walk(path.join(repoRoot, 'supabase'))]) {
    const content = fs.readFileSync(file, 'utf8');
    assert.ok(!content.includes('shafraaa-healix5.vercel.app'), `Found forbidden domain in ${file}`);
  }
});

test('4) createShopWithOwner runs all 6 steps in order and seeds EGP/Cairo, is_open=false, 27 govs, 10 expense cats, 49 admin perms', async () => {
  const { createShopWithOwner } = loadTsModule('lib/platform/create-shop.ts');
  const { adminSb, state, calls } = createFakeAdminSb();

  const res = await createShopWithOwner(adminSb, {
    shopName: 'متجر النور',
    ownerName: 'أحمد حسن',
    ownerEmail: 'ahmed@noor.example',
    ownerPhone: '01012345678',
    siteOrigin: 'https://pos.example.com',
    actorUserId: 'platform-admin-1',
  });

  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.rolledBack, false);
  assert.strictEqual(state.shops[0].currency, 'EGP');
  assert.strictEqual(state.shops[0].timezone, 'Africa/Cairo');
  assert.strictEqual(state.store_settings[0].is_open, false);
  assert.strictEqual(state.shop_owners.length, 1);
  assert.strictEqual(state.lastInviteRedirect, 'https://pos.example.com/auth/callback?next=/reset-password');
  assert.strictEqual(state.profiles[0].role, 'admin');
  assert.strictEqual(state.profiles[0].is_platform_admin, false);
  assert.strictEqual(state.roles.length, 4);
  assert.ok(state.roles.some((r) => r.role_key === 'kitchen' && r.display_name === 'المطبخ'));
  assert.strictEqual(
    state.role_permissions.filter((rp) => rp.role_key === 'kitchen' && rp.allowed === true).length,
    2
  );
  assert.strictEqual(
    state.role_permissions.filter((rp) => rp.role_key === 'admin' && rp.allowed === true).length,
    49
  );
  assert.strictEqual(state.delivery_governorates.length, 27);
  assert.ok(state.delivery_governorates.every((g) => g.is_fee_configured === false));
  assert.strictEqual(state.expense_categories.length, 10);

  // Confirm exact step order
  assert.deepStrictEqual(calls.slice(0, 7), [
    'insert:shops',
    'insert:store_settings',
    'insert:shop_owners',
    'insert:user_invitations',
    'auth:inviteUserByEmail',
    'upsert:profiles',
    'update:user_invitations',
  ]);
});

test('5) createShopWithOwner rejects duplicate email with exact Arabic message and zero rows created', async () => {
  const { createShopWithOwner } = loadTsModule('lib/platform/create-shop.ts');
  const { adminSb, state } = createFakeAdminSb({
    existingAuthUsers: [{ id: 'existing-1', email: 'taken@example.com' }],
  });

  const res = await createShopWithOwner(adminSb, {
    shopName: 'متجر مكرر',
    ownerName: 'صاحب مكرر',
    ownerEmail: 'taken@example.com',
    siteOrigin: 'https://pos.example.com',
    actorUserId: 'platform-admin-1',
  });

  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.status, 409);
  assert.strictEqual(res.error, 'يوجد مستخدم مسجل بهذا البريد الإلكتروني بالفعل');
  assert.strictEqual(state.shops.length, 0);
  assert.strictEqual(state.shop_owners.length, 0);
});

test('6) createShopWithOwner rolls back auth user and shop when step 5 (seed_governorates) fails', async () => {
  const { createShopWithOwner } = loadTsModule('lib/platform/create-shop.ts');
  const { adminSb, state } = createFakeAdminSb({ failAt: 'upsert:delivery_governorates' });

  const res = await createShopWithOwner(adminSb, {
    shopName: 'متجر فاشل',
    ownerName: 'مالك تجريبي',
    ownerEmail: 'fail@example.com',
    siteOrigin: 'https://pos.example.com',
    actorUserId: 'platform-admin-1',
  });

  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.rolledBack, true);
  assert.strictEqual(res.failedStep, 'seed_governorates');
  assert.ok(res.error.includes('تهيئة المحافظات الـ 27 للتوصيل'));
  assert.strictEqual(state.deletedUsers.length, 1);
  assert.strictEqual(state.deletedShops.length, 1);
  assert.strictEqual(state.shops.length, 0);
});

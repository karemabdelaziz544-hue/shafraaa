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
    return require(req);
  };

  const fn = new Function('require', 'module', 'exports', outputText);
  fn(customRequire, mod, mod.exports);
  return mod.exports;
}

test('1) كل BusinessType له مدخل في BUSINESS_FEATURES، والتجهيزات مفعّلة للمطعم فقط', () => {
  const bt = loadTsModule('lib/business-types.ts');

  const keys = bt.BUSINESS_TYPES.map((t) => t.key);
  assert.deepStrictEqual(keys, ['general', 'restaurant', 'clothes', 'grocery']);

  for (const key of keys) {
    assert.ok(
      Object.prototype.hasOwnProperty.call(bt.BUSINESS_FEATURES, key),
      `BUSINESS_FEATURES must contain ${key}`
    );
    const features = bt.getBusinessFeatures(key);
    assert.strictEqual(typeof features.preparations, 'boolean');
    assert.strictEqual(typeof features.returns, 'boolean');
    assert.strictEqual(typeof features.delivery, 'boolean');
    if (key === 'restaurant') {
      assert.strictEqual(features.preparations, true);
      assert.strictEqual(features.returns, false);
      assert.strictEqual(features.delivery, true);
    } else {
      assert.strictEqual(features.preparations, false);
      assert.strictEqual(features.returns, true);
      assert.strictEqual(features.delivery, false);
    }
  }

  assert.strictEqual(bt.getBusinessTypeLabel('general'), 'عام');
  assert.strictEqual(bt.getBusinessTypeLabel('restaurant'), 'مطعم');
  assert.strictEqual(bt.getBusinessTypeLabel('clothes'), 'ملابس');
  assert.strictEqual(bt.getBusinessTypeLabel('grocery'), 'بقالة');
  assert.strictEqual(bt.getBusinessTypeLabel('unknown'), 'عام');
});

test('2) normalizeBusinessType يعيد general للقيم الفارغة/غير المعروفة ويعيد المفتاح الصحيح للقيم الصالحة', () => {
  const bt = loadTsModule('lib/business-types.ts');

  assert.strictEqual(bt.normalizeBusinessType(null), 'general');
  assert.strictEqual(bt.normalizeBusinessType(undefined), 'general');
  assert.strictEqual(bt.normalizeBusinessType(''), 'general');
  assert.strictEqual(bt.normalizeBusinessType('   '), 'general');
  assert.strictEqual(bt.normalizeBusinessType('unknown'), 'general');
  assert.strictEqual(bt.normalizeBusinessType(123), 'general');

  assert.strictEqual(bt.normalizeBusinessType('GENERAL'), 'general');
  assert.strictEqual(bt.normalizeBusinessType('  Restaurant  '), 'restaurant');
  assert.strictEqual(bt.normalizeBusinessType('clothes'), 'clothes');
  assert.strictEqual(bt.normalizeBusinessType('Grocery'), 'grocery');

  assert.strictEqual(bt.isValidBusinessType('restaurant'), true);
  assert.strictEqual(bt.isValidBusinessType('GENERAL'), true);
  assert.strictEqual(bt.isValidBusinessType('unknown'), false);
  assert.strictEqual(bt.isValidBusinessType(''), false);
});

test('3) ملف الميجريشن 23 يحتوي على business_type والافتراضي general والقيم الأربع وقيد الفحص', () => {
  const sql = readRepo('supabase/migrations/20261229_000023_shop_business_type.sql');
  assert.ok(sql.includes('business_type'));
  assert.ok(sql.includes("DEFAULT 'general'"));
  assert.ok(sql.includes('chk_shops_business_type'));
  assert.ok(sql.includes("'general'"));
  assert.ok(sql.includes("'restaurant'"));
  assert.ok(sql.includes("'clothes'"));
  assert.ok(sql.includes("'grocery'"));
});

test('4) التحقق من ربط businessType و features عبر shop-sync و shop-store و settings و platform', () => {
  const syncSrc = readRepo('src/lib/supabase/shop-sync.ts');
  assert.ok(syncSrc.includes('normalizeBusinessType'));
  assert.ok(syncSrc.includes('business_type'));
  assert.ok(syncSrc.includes('businessType'));

  const storeSrc = readRepo('src/lib/store/shop-store.tsx');
  assert.ok(storeSrc.includes('getBusinessFeatures(businessType)'));
  assert.ok(storeSrc.includes('updateBusinessType'));
  assert.ok(storeSrc.includes('features: BusinessFeatures'));
  assert.ok(storeSrc.includes('businessType?: BusinessType'));

  const settingsApiSrc = readRepo('src/app/api/settings/shop/route.ts');
  assert.ok(settingsApiSrc.includes('isValidBusinessType'));
  assert.ok(settingsApiSrc.includes('dbUpdates.business_type'));
  assert.ok(settingsApiSrc.includes('SETTINGS_UPDATE'));

  const settingsPageSrc = readRepo('src/app/settings/page.tsx');
  assert.ok(settingsPageSrc.includes('نوع النشاط'));
  assert.ok(settingsPageSrc.includes('حفظ نوع النشاط'));
  assert.ok(settingsPageSrc.includes('BUSINESS_TYPES'));
  assert.ok(settingsPageSrc.includes('نوع النشاط بيحدد الميزات اللي بتظهر في الداشبورد. التجهيزات للمطاعم.'));

  const createShopSrc = readRepo('src/lib/platform/create-shop.ts');
  assert.ok(createShopSrc.includes('businessType?: BusinessType'));
  assert.ok(createShopSrc.includes('business_type: businessType'));

  const platformApiSrc = readRepo('src/app/api/platform/shops/route.ts');
  assert.ok(platformApiSrc.includes('business_type'));
  assert.ok(platformApiSrc.includes('businessType: normalizeBusinessType(shop.business_type)'));

  const platformClientSrc = readRepo('src/components/platform/platform-shops-client.tsx');
  assert.ok(platformClientSrc.includes('BUSINESS_TYPES'));
  assert.ok(platformClientSrc.includes('نوع النشاط'));
  assert.ok(platformClientSrc.includes('النوع'));
  assert.ok(platformClientSrc.includes('getBusinessTypeLabel(shop.businessType)'));
});

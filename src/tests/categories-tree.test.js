const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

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

const sampleCategories = [
  { id: 'root-parts', name: 'قطع غيار', parentId: null, sortOrder: 20 },
  { id: 'root-acc', name: 'إكسسوارات', parentId: null, sortOrder: 10 },
  { id: 'sub-keys', name: 'مفاتيح', parentId: 'root-parts', sortOrder: 10 },
  { id: 'sub-locks', name: 'كوالين', parentId: 'root-parts', sortOrder: 20 },
  { id: 'leaf-std', name: 'عادي', parentId: 'sub-keys', sortOrder: 20 },
  { id: 'leaf-laser', name: 'ليزر', parentId: 'sub-keys', sortOrder: 10 },
  { id: 'sub-acc-keys', name: 'مفاتيح', parentId: 'root-acc', sortOrder: 10 },
];

const sampleProducts = [
  { id: 'p1', categoryId: 'root-parts' },
  { id: 'p2', categoryId: 'sub-keys' },
  { id: 'p3', categoryId: 'leaf-std' },
  { id: 'p4', categoryId: 'leaf-laser' },
  { id: 'p5', categoryId: 'leaf-laser', deletedAt: '2026-12-01T00:00:00Z' },
  { id: 'p6', categoryId: 'root-acc' },
];

test('1) بناء مسار القسم (getCategoryPath) يفصل بـ › ويحمي من القيم الفارغة والدورات', () => {
  const lib = loadTsModule('lib/categories-tree.ts');

  assert.strictEqual(lib.getCategoryPath(sampleCategories, null), '');
  assert.strictEqual(lib.getCategoryPath(sampleCategories, 'missing'), '');
  assert.strictEqual(lib.getCategoryPath(sampleCategories, 'root-parts'), 'قطع غيار');
  assert.strictEqual(lib.getCategoryPath(sampleCategories, 'leaf-std'), 'قطع غيار › مفاتيح › عادي');

  // حماية ضد الدورات المغلقة
  const cyclic = [
    { id: 'a', name: 'أ', parentId: 'b', sortOrder: 1 },
    { id: 'b', name: 'ب', parentId: 'a', sortOrder: 2 },
  ];
  assert.ok(lib.getCategoryPath(cyclic, 'a').length > 0);
});

test('2) بناء الشجرة وترتيبها حسب sortOrder وحساب أعداد الأصناف المباشرة والفرعية', () => {
  const lib = loadTsModule('lib/categories-tree.ts');
  const tree = lib.buildCategoryTree(sampleCategories, sampleProducts);

  assert.strictEqual(tree.length, 2);
  assert.strictEqual(tree[0].id, 'root-acc', 'sortOrder 10 يسبق 20');
  assert.strictEqual(tree[1].id, 'root-parts');

  const partsNode = tree[1];
  assert.strictEqual(partsNode.ownProductCount, 1);
  assert.strictEqual(partsNode.descendantProductCount, 3, 'يتجاهل الصنف المحذوف p5');
  assert.strictEqual(partsNode.totalProductCount, 4);

  const keysNode = partsNode.children[0];
  assert.strictEqual(keysNode.id, 'sub-keys');
  assert.strictEqual(keysNode.children[0].id, 'leaf-laser', 'ليزر (10) قبل عادي (20)');
  assert.strictEqual(keysNode.children[1].id, 'leaf-std');

  const subtreeIds = lib.getCategorySubtreeIds(sampleCategories, 'root-parts');
  assert.deepStrictEqual(
    new Set(subtreeIds),
    new Set(['root-parts', 'sub-keys', 'sub-locks', 'leaf-std', 'leaf-laser'])
  );
});

test('3) رفض الدورات المغلقة (self-parent / descendant) وتجاوز عمق 10 مستويات', () => {
  const lib = loadTsModule('lib/categories-tree.ts');

  // نفس القسم
  assert.strictEqual(lib.wouldCreateCategoryCycle(sampleCategories, 'root-parts', 'root-parts'), true);
  // ابن مباشر
  assert.strictEqual(lib.wouldCreateCategoryCycle(sampleCategories, 'root-parts', 'sub-keys'), true);
  // حفيد
  assert.strictEqual(lib.wouldCreateCategoryCycle(sampleCategories, 'root-parts', 'leaf-std'), true);
  // فرع مختلف مسموح
  assert.strictEqual(lib.wouldCreateCategoryCycle(sampleCategories, 'sub-keys', 'root-acc'), false);

  // عمق > 10 مستويات
  const chain = Array.from({ length: 10 }, (_, i) => ({
    id: `n${i + 1}`,
    name: `مستوى ${i + 1}`,
    parentId: i === 0 ? null : `n${i}`,
    sortOrder: 10,
  }));
  const tooDeep = lib.checkCategoryMoveValidity(chain, '__new__', 'n10');
  assert.strictEqual(tooDeep.valid, false);
  assert.ok(tooDeep.reason.includes('10'));

  // نقل قسم له أبناء بحيث يتجاوز المجموع 10 مستويات
  const extra = [
    ...chain.slice(0, 8),
    { id: 'mover', name: 'متحرك', parentId: null, sortOrder: 10 },
    { id: 'mchild', name: 'ابن', parentId: 'mover', sortOrder: 10 },
    { id: 'mgrand', name: 'حفيد', parentId: 'mchild', sortOrder: 10 },
  ];
  const moveCheck = lib.checkCategoryMoveValidity(extra, 'mover', 'n8');
  assert.strictEqual(moveCheck.valid, false);
  assert.ok(moveCheck.reason.includes('10'));
});

test('4) منع تكرار اسم القسم تحت نفس الأب والسماح بنفس الاسم تحت أب مختلف', () => {
  const lib = loadTsModule('lib/categories-tree.ts');

  assert.strictEqual(lib.hasDuplicateSiblingName(sampleCategories, 'مفاتيح', 'root-parts'), true);
  assert.strictEqual(lib.hasDuplicateSiblingName(sampleCategories, '  مفاتيح  ', 'root-parts'), true);
  assert.strictEqual(
    lib.hasDuplicateSiblingName(sampleCategories, 'مفاتيح', 'root-parts', 'sub-keys'),
    false,
    'تعديل نفس السجل لا يُعتبر تكراراً'
  );
  assert.strictEqual(
    lib.hasDuplicateSiblingName(sampleCategories, 'كوالين', 'root-acc'),
    false,
    'نفس الاسم تحت أب مختلف مسموح'
  );
});

test('5) حراس حذف القسم يذكرون عدد الأقسام الفرعية وعدد الأصناف بدقة', () => {
  const lib = loadTsModule('lib/categories-tree.ts');

  // لديه أبناء + أصناف
  const both = lib.getCategoryDeleteBlockReason(sampleCategories, sampleProducts, 'root-parts');
  assert.strictEqual(both.canDelete, false);
  assert.strictEqual(both.childCount, 2);
  assert.strictEqual(both.productCount, 1);
  assert.ok(both.message.includes('2'));
  assert.ok(both.message.includes('1'));

  // لديه أصناف فقط
  const onlyProds = lib.getCategoryDeleteBlockReason(sampleCategories, sampleProducts, 'leaf-std');
  assert.strictEqual(onlyProds.canDelete, false);
  assert.strictEqual(onlyProds.childCount, 0);
  assert.strictEqual(onlyProds.productCount, 1);
  assert.ok(onlyProds.message.includes('1'));

  // فارغ تماماً -> مسموح
  const empty = lib.getCategoryDeleteBlockReason(sampleCategories, sampleProducts, 'sub-locks');
  assert.strictEqual(empty.canDelete, true);
  assert.strictEqual(empty.childCount, 0);
  assert.strictEqual(empty.productCount, 0);
});

test('6) ملف الميجريشن 22 ومخزن المتجر يفرضان category_id إلزامياً وRPC v2 دون المساس بالقيود المستبعدة', () => {
  const migrationPath = path.resolve(
    __dirname,
    '../../supabase/migrations/20261229_000022_product_categories_tree.sql'
  );
  const sql = fs.readFileSync(migrationPath, 'utf8');

  assert.ok(sql.includes('ADD COLUMN IF NOT EXISTS parent_id UUID'));
  assert.ok(sql.includes('ADD COLUMN IF NOT EXISTS sort_order INTEGER'));
  assert.ok(sql.includes('ux_categories_shop_parent_name'));
  assert.ok(sql.includes('enforce_category_tree_integrity'));
  assert.ok(sql.includes('public.category_path(p_category_id UUID)'));
  assert.ok(sql.includes('ALTER COLUMN category_id SET NOT NULL'));
  assert.ok(sql.includes('ON DELETE RESTRICT'));
  assert.ok(sql.includes('sync_product_category_trigger'));
  assert.ok(sql.includes('create_product_with_opening_stock_v2'));
  assert.ok(sql.includes("'categories.view'"));
  assert.ok(sql.includes("'categories.manage'"));
  assert.ok(!sql.includes('DROP FUNCTION public.create_product_with_opening_stock('));

  const storeSrc = fs.readFileSync(path.resolve(__dirname, '../lib/store/shop-store.tsx'), 'utf8');
  assert.ok(storeSrc.includes("create_product_with_opening_stock_v2"));
  assert.ok(storeSrc.includes("يجب اختيار قسم للصنف"));
  assert.ok(storeSrc.includes('dbUpdates.category_id = safeUpdates.categoryId'));
});

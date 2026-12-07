const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const XLSX = require('xlsx');

function loadTsModule(relPath) {
  const fullPath = path.resolve(__dirname, '..', relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: fullPath,
  });

  const mod = { exports: {} };
  const customRequire = (req) => {
    if (req === './validation' || req === '@/lib/validation') {
      return loadTsModule('lib/validation.ts');
    }
    return require(req);
  };

  const fn = new Function('require', 'module', 'exports', outputText);
  fn(customRequire, mod, mod.exports);
  return mod.exports;
}

const excelImporter = loadTsModule('lib/excel-importer.ts');

function buildMockFileFromRows(rows, sheetName) {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  return {
    name: `${sheetName}.xlsx`,
    arrayBuffer: async () => buf,
  };
}

test('1) معاينة ملف منتجات بـ 3 صفوف (ورقة Sheet1 عامة): 1 صالح، 2 غير صالحين (باركود موجود + تكلفة سالبة)', async () => {
  const rows = [
    {
      'اسم الصنف': 'منتج نظيف للاختبار',
      'الباركود': '6229990001111',
      'القسم': 'إلكترونيات',
      'سعر التكلفة': 50,
      'مصاريف إضافية': 5,
      'سعر البيع': 90,
      'رصيد أول المدة': 10,
      'حد الطلب': 3,
      'الوحدة': 'قطعة',
    },
    {
      'اسم الصنف': 'منتج بباركود مكرر',
      'الباركود': 6227884375497, // رقم كما يحفظه Excel أحياناً
      'القسم': 'إلكترونيات',
      'سعر التكلفة': 40,
      'مصاريف إضافية': 0,
      'سعر البيع': 80,
      'رصيد أول المدة': 5,
      'حد الطلب': 2,
      'الوحدة': 'قطعة',
    },
    {
      'اسم الصنف': 'منتج بتكلفة سالبة',
      'الباركود': '6229990003333',
      'القسم': 'إلكترونيات',
      'سعر التكلفة': -10,
      'مصاريف إضافية': 0,
      'سعر البيع': 80,
      'رصيد أول المدة': 5,
      'حد الطلب': 2,
      'الوحدة': 'قطعة',
    },
  ];

  // اسم الورقة Sheet1 (ليس عربياً) يجب أن يُكتشف تلقائياً كـ products من الأعمدة
  const mockFile = buildMockFileFromRows(rows, 'Sheet1');
  const previews = await excelImporter.parseExcelWorkbook(mockFile, {
    existingBarcodes: ['6227884375497'],
  });

  assert.strictEqual(previews.length, 1);
  assert.strictEqual(previews[0].detectedEntity, 'products');

  const val = previews[0].validationResult;
  assert.strictEqual(val.totalRows, 3);
  assert.strictEqual(val.validCount, 1);
  assert.strictEqual(val.invalidCount, 2);

  // الصف 1 صالح
  assert.strictEqual(val.rows[0].isValid, true);
  assert.strictEqual(val.validData.length, 1);
  assert.strictEqual(val.validData[0].barcode, '6229990001111');
  assert.strictEqual(val.validData[0].openingStock, 10);

  // الصف 2 مرفوض بسبب الباركود الموجود في المتجر
  assert.strictEqual(val.rows[1].isValid, false);
  assert.ok(val.rows[1].errors.some((e) => e.includes('6227884375497') && e.includes('مستخدم بالفعل')));

  // الصف 3 مرفوض بسبب التكلفة السالبة
  assert.strictEqual(val.rows[2].isValid, false);
  assert.ok(val.rows[2].errors.some((e) => e.includes('التكلفة') && e.includes('سالباً')));
});

test('2) معاينة ملف بأعمدة إنجليزية (Cost Price / Sale Price) وكشف القيم الخارجة عن النطاق والباركود المكرر داخل الملف', async () => {
  const rows = [
    { Name: 'Clean Item', Barcode: '6228880001', 'Cost Price': 100, 'Sale Price': 150, Quantity: 4 },
    { Name: 'Dup In File', Barcode: '6228880001', 'Cost Price': 100, 'Sale Price': 150, Quantity: 4 },
    { Name: 'Overflow Price', Barcode: '6228880002', 'Cost Price': 10, 'Sale Price': 99999999999, Quantity: 1 },
    { Name: 'Zero Price', Barcode: '6228880003', 'Cost Price': 10, 'Sale Price': 0, Quantity: 1 },
    { Name: 'Negative Stock', Barcode: '6228880004', 'Cost Price': 10, 'Sale Price': 20, Quantity: -3 },
  ];

  const mockFile = buildMockFileFromRows(rows, 'Products');
  const previews = await excelImporter.parseExcelWorkbook(mockFile, { existingBarcodes: [] });

  assert.strictEqual(previews[0].detectedEntity, 'products');
  assert.strictEqual(previews[0].mappedColumns.costPrice, 'Cost Price');
  assert.strictEqual(previews[0].mappedColumns.salePrice, 'Sale Price');

  const val = previews[0].validationResult;
  assert.strictEqual(val.totalRows, 5);
  assert.strictEqual(val.validCount, 1);
  assert.strictEqual(val.invalidCount, 4);
  assert.ok(val.rows[1].errors.some((e) => e.includes('مكرر في صف سابق')));
  assert.ok(val.rows[2].errors.some((e) => e.includes('سعر البيع') && e.includes('الحد الأقصى')));
  assert.ok(val.rows[3].errors.some((e) => e.includes('سعر البيع') && e.includes('أكبر من صفر')));
  assert.ok(val.rows[4].errors.some((e) => e.includes('رصيد أول المدة')));
});

test('3) شيت غير معروف النوع (general) لا يُعتبر صالحاً أبداً بصمت ويمكن إعادة تدقيقه بعد تغيير النوع', async () => {
  const rows = [{ colA: 'foo', colB: 'bar' }];
  const mockFile = buildMockFileFromRows(rows, 'RandomTab');
  const previews = await excelImporter.parseExcelWorkbook(mockFile, {});

  assert.strictEqual(previews[0].detectedEntity, 'general');
  assert.strictEqual(previews[0].validationResult.validCount, 0);
  assert.strictEqual(previews[0].validationResult.invalidCount, 1);
  assert.ok(previews[0].validationResult.rows[0].errors[0].includes('لم يتم التعرف'));

  // إعادة التدقيق عند تحويل النوع إلى products ما زالت ترفض الصف لغياب الأعمدة المطلوبة
  const revalidated = excelImporter.revalidateSheetPreview(previews[0], 'products', {});
  assert.strictEqual(revalidated.detectedEntity, 'products');
  assert.strictEqual(revalidated.validationResult.validCount, 0);
  assert.strictEqual(revalidated.validationResult.invalidCount, 1);
});

test('4) التحقق من الحفظ الجزئي وتقرير "تم استيراد N صف، وتم تخطي M صف" وعدم السماح بعودة صامتة وكتابة سجل التدقيق', () => {
  const importPageSrc = fs.readFileSync(path.resolve(__dirname, '../app/import/page.tsx'), 'utf8');
  const storeSrc = fs.readFileSync(path.resolve(__dirname, '../lib/store/shop-store.tsx'), 'utf8');

  // شارة النجاح "جميع الصفوف سليمة" لا تظهر إلا عند invalidCount === 0 && validCount > 0
  assert.ok(importPageSrc.includes('valResult.invalidCount > 0 ?'));
  assert.ok(importPageSrc.includes('valResult.validCount > 0 ?'));
  // رسالة النتيجة المطلوبة حرفياً
  assert.ok(importPageSrc.includes('تم استيراد ${saved} صف، وتم تخطي ${totalSkipped} صف'));
  // عدم السماح بأن يعيد importDataFromExcel { ok: true } لنوع غير مدعوم
  assert.ok(storeSrc.includes('نوع الشيت (${type || \'غير معروف\'}) غير مدعوم'));
  // كتابة سجل تدقيق يشمل اسم الملف وعدد المستورد وعدد المتخطى والمستخدم
  assert.ok(storeSrc.includes('file_name: fileLabel'));
  assert.ok(storeSrc.includes('imported_count: importedCount'));
  assert.ok(storeSrc.includes('skipped_count: totalSkippedCount'));
});

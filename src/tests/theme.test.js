const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

function collectFiles(dir, exts = ['.ts', '.tsx']) {
  const out = [];
  for (const entry of fs.readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (fs.statSync(full).isDirectory()) {
      out.push(...collectFiles(full, exts));
    } else if (exts.some((ext) => entry.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

test('9. اختبار نظام التصميم الموحد (shafra-theme.css) وخلو المكونات من ألوان hex أو كلاسات Tailwind قديمة', () => {
  const themeSrc = fs.readFileSync(path.join(process.cwd(), 'src/styles/shafra-theme.css'), 'utf8');
  for (const hex of ['#F15A29', '#D94A1C', '#FFF1EB', '#0E0E10', '#6B6B75', '#F6F6F7', '#FFFFFF', '#ECECEF', '#0B0B0D', '#16161A', '#1E1E24', '#26262B', '#F5F5F5', '#9A9AA2']) {
    assert.ok(themeSrc.includes(hex), `يجب وجود اللون ${hex} في shafra-theme.css`);
  }
  assert.ok(themeSrc.includes(':root'), 'يجب تعريف متغيرات الوضع الفاتح :root');
  assert.ok(themeSrc.includes('.dark'), 'يجب تعريف متغيرات الوضع الداكن .dark');
  assert.ok(themeSrc.includes('--radius-card: 20px'), 'يجب تعريف نصف قطر البطاقات 20px');
  assert.ok(themeSrc.includes('--radius-control: 12px'), 'يجب تعريف نصف قطر الأزرار والمدخلات 12px');
  assert.ok(themeSrc.includes('--radius-pill: 999px'), 'يجب تعريف نصف قطر الشارات 999px');

  const globalsSrc = fs.readFileSync(path.join(process.cwd(), 'src/app/globals.css'), 'utf8');
  assert.ok(globalsSrc.includes('../styles/shafra-theme.css'), 'يجب استيراد shafra-theme.css');
  assert.ok(globalsSrc.includes('stroke-width: 1.75'), 'يجب توحيد سُمك خط Lucide إلى 1.75');
  assert.ok(globalsSrc.includes('@media print'), 'يجب وجود أنماط الطباعة @media print');

  const manifest = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'public/manifest.json'), 'utf8'));
  assert.strictEqual(manifest.background_color, '#F6F6F7');
  assert.strictEqual(manifest.theme_color, '#F15A29');

  const legacyClassPattern =
    /\b(?:bg|text|border|ring|from|to|via|fill|stroke|shadow)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|brand|white|black)(?:-\d+)?(?:\/\d+)?\b/;
  const hexInComponentPattern = /#[0-9a-fA-F]{3,8}\b/;

  const uiFiles = [
    ...collectFiles(path.join(process.cwd(), 'src/app')),
    ...collectFiles(path.join(process.cwd(), 'src/components')),
  ];

  for (const file of uiFiles) {
    const src = fs.readFileSync(file, 'utf8');
    const rel = path.relative(process.cwd(), file);
    const match = src.match(legacyClassPattern);
    assert.strictEqual(
      match,
      null,
      `يوجد لون Tailwind قديم غير موحد في ${rel}: ${match ? match[0] : ''}`
    );

    const hexMatch = src.match(hexInComponentPattern);
    assert.strictEqual(
      hexMatch,
      null,
      `توجد قيمة hex صريحة داخل مكون ${rel}: ${hexMatch ? hexMatch[0] : ''}`
    );

    const emojiMatch = src.match(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
    assert.strictEqual(
      emojiMatch,
      null,
      `توجد أيقونة إيموجي مختلطة في ${rel}: ${emojiMatch ? emojiMatch[0] : ''}`
    );
  }
});

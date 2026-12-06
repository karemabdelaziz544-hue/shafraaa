/**
 * دوال التاريخ والمنطقة الزمنية الخاصة بالمحل (Shop Timezone — الافتراضي: Africa/Cairo)
 * تضمن عدم استخدام تاريخ UTC للعمليات أو الإقفالات أو النماذج بين منتصف الليل والساعة 2 صباحاً.
 */

export const DEFAULT_SHOP_TIMEZONE = 'Africa/Cairo';

const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_ONLY_REGEX = /^\d{4}-\d{2}$/;

function resolveTimeZone(timeZone?: string | null): string {
  const candidate = (timeZone || '').trim();
  if (!candidate) return DEFAULT_SHOP_TIMEZONE;
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: candidate });
    return candidate;
  } catch {
    return DEFAULT_SHOP_TIMEZONE;
  }
}

/**
 * تحويل أي Date أو ISO timestamp إلى مفتاح يوم YYYY-MM-DD حسب المنطقة الزمنية للمحل.
 * القيم التي تكون بالفعل YYYY-MM-DD (تاريخ بلا وقت) تُعاد كما هي دون تحويل.
 */
export function toShopDateKey(
  input?: Date | string | number | null,
  timeZone: string = DEFAULT_SHOP_TIMEZONE
): string {
  if (input === null || input === undefined || input === '') return '';
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (DATE_ONLY_REGEX.test(trimmed)) return trimmed;
  }
  const date = input instanceof Date ? input : new Date(input);
  if (isNaN(date.getTime())) {
    return typeof input === 'string' ? input.slice(0, 10) : '';
  }
  const tz = resolveTimeZone(timeZone);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const y = parts.find((p) => p.type === 'year')?.value || '0000';
  const m = parts.find((p) => p.type === 'month')?.value || '01';
  const d = parts.find((p) => p.type === 'day')?.value || '01';
  return `${y}-${m}-${d}`;
}

/**
 * تحويل أي Date أو ISO timestamp أو YYYY-MM-DD إلى مفتاح شهر YYYY-MM حسب المنطقة الزمنية للمحل.
 */
export function toShopMonthKey(
  input?: Date | string | number | null,
  timeZone: string = DEFAULT_SHOP_TIMEZONE
): string {
  if (input === null || input === undefined || input === '') return '';
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (MONTH_ONLY_REGEX.test(trimmed)) return trimmed;
    if (DATE_ONLY_REGEX.test(trimmed)) return trimmed.slice(0, 7);
  }
  const dayKey = toShopDateKey(input, timeZone);
  return dayKey.slice(0, 7);
}

/**
 * تاريخ اليوم الحالي (YYYY-MM-DD) حسب المنطقة الزمنية للمحل (Africa/Cairo افتراضياً).
 */
export function getShopTodayDateKey(
  timeZone: string = DEFAULT_SHOP_TIMEZONE,
  now: Date = new Date()
): string {
  return toShopDateKey(now, timeZone);
}

/**
 * الشهر الحالي (YYYY-MM) حسب المنطقة الزمنية للمحل (Africa/Cairo افتراضياً).
 */
export function getShopCurrentMonthKey(
  timeZone: string = DEFAULT_SHOP_TIMEZONE,
  now: Date = new Date()
): string {
  return toShopMonthKey(now, timeZone);
}

/**
 * إزاحة مفتاح يوم YYYY-MM-DD بعدد أيام معين (+/-) دون أخطاء التوقيت الصيفي أو UTC.
 */
export function shiftShopDateKey(dateKey: string, deltaDays: number): string {
  if (!DATE_ONLY_REGEX.test(dateKey)) return dateKey;
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays, 12, 0, 0));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

import {
  DEFAULT_SHOP_TIMEZONE,
  toShopDateKey,
  shiftShopDateKey,
} from '@/lib/timezone';

/**
 * منطق طلبات الدليفري للمطاعم (Pure TS - بدون React أو Supabase).
 * يتحقق من صحة بيانات الطلب، التحولات المسموحة للحالة، وحساب الوقت المنقضي.
 */

export type DeliveryStatus =
  | 'received'
  | 'ready'
  | 'dispatched'
  | 'delivered'
  | 'cancelled';

export type DeliveryPaymentMode = 'now' | 'on_delivery';

export type DeliveryCollectMethod = 'cash' | 'wallet' | 'instapay' | 'card';

export interface InvoicePayment {
  id: string;
  invoiceId: string;
  customerId?: string | null;
  amount: number;
  method: DeliveryCollectMethod;
  businessDate: string; // YYYY-MM-DD in shop timezone
  drawerSessionId?: string | null;
  walletId?: string | null;
  notes?: string;
  createdBy?: string | null;
  createdAt: string;
}

export interface DeliveryOrder {
  id: string;
  invoiceId: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  notes: string;
  kitchenNote: string;
  promisedTime: string;
  driverName: string;
  paymentMode: DeliveryPaymentMode;
  status: DeliveryStatus;
  receivedAt: string;
  readyAt?: string | null;
  dispatchedAt?: string | null;
  deliveredAt?: string | null;
  cancelledAt?: string | null;
  cancelledReason?: string | null;
  createdBy?: string | null;
  createdAt: string;
  updatedAt?: string;
}

export interface DeliveryOrderEvent {
  id: string;
  deliveryId: string;
  fromStatus?: DeliveryStatus | null;
  toStatus: DeliveryStatus;
  note?: string | null;
  changedBy?: string | null;
  createdAt: string;
}

export const DELIVERY_STATUS_ORDER: DeliveryStatus[] = [
  'received',
  'ready',
  'dispatched',
  'delivered',
  'cancelled',
];

export const DELIVERY_STATUS_LABELS: Record<DeliveryStatus, string> = {
  received: 'تم الاستلام',
  ready: 'تم التجهيز',
  dispatched: 'في الطريق',
  delivered: 'تم التسليم',
  cancelled: 'ملغي',
};

export const ALLOWED_DELIVERY_TRANSITIONS: Record<DeliveryStatus, DeliveryStatus[]> = {
  received: ['ready', 'cancelled'],
  ready: ['dispatched', 'cancelled'],
  dispatched: ['delivered'],
  delivered: [],
  cancelled: [],
};

export const DELIVERY_PAYMENT_METHOD_LABELS: Record<DeliveryCollectMethod, string> = {
  cash: 'كاش',
  wallet: 'محفظة',
  instapay: 'إنستاباي',
  card: 'فيزا',
};

export const EGYPT_MOBILE_RE = /^01[0125][0-9]{8}$/;

export function normalizeArabicDigits(raw: string): string {
  const arabicDigits = '٠١٢٣٤٥٦٧٨٩';
  return String(raw || '').replace(/[٠-٩]/g, (ch) => {
    const idx = arabicDigits.indexOf(ch);
    return idx >= 0 ? String(idx) : ch;
  });
}

export function canTransitionDeliveryStatus(
  from: DeliveryStatus,
  to: DeliveryStatus
): boolean {
  const allowed = ALLOWED_DELIVERY_TRANSITIONS[from] || [];
  return allowed.includes(to);
}

export function validateDeliveryTransition(
  from: DeliveryStatus,
  to: DeliveryStatus,
  note?: string | null
): { ok: boolean; error?: string } {
  const fromLabel = DELIVERY_STATUS_LABELS[from] || from;
  if (from === 'delivered' || from === 'cancelled') {
    return {
      ok: false,
      error: `لا يمكن تغيير حالة الطلب لأنه حالياً «${fromLabel}».`,
    };
  }
  if (!canTransitionDeliveryStatus(from, to)) {
    const toLabel = DELIVERY_STATUS_LABELS[to] || to;
    return {
      ok: false,
      error: `لا يمكن نقل الطلب من حالة «${fromLabel}» إلى «${toLabel}».`,
    };
  }
  if (to === 'cancelled') {
    const trimmed = String(note || '').trim();
    if (trimmed.length < 5) {
      return {
        ok: false,
        error: 'يرجى كتابة سبب إلغاء واضح (5 أحرف على الأقل).',
      };
    }
  }
  return { ok: true };
}

export const KITCHEN_NOTE_MAX_LENGTH = 300;

export function validateKitchenNote(
  raw: string | null | undefined
): { ok: boolean; value: string; error?: string } {
  const value = String(raw || '').trim();
  if (value.length > KITCHEN_NOTE_MAX_LENGTH) {
    return {
      ok: false,
      value,
      error: 'ملاحظة المطبخ يجب ألا تتجاوز 300 حرف.',
    };
  }
  return { ok: true, value };
}

export const DELIVERY_TIME_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

export function validateDeliveryTime(
  raw: string | null | undefined
): { ok: boolean; value: string; error?: string } {
  const value = String(raw || '').trim();
  if (!value) {
    return { ok: true, value: '' };
  }
  if (!DELIVERY_TIME_RE.test(value)) {
    return {
      ok: false,
      value,
      error: 'يرجى إدخال وقت تسليم صحيح بصيغة الساعة:الدقيقة.',
    };
  }
  return { ok: true, value };
}

export function formatDeliveryTime12h(value: string | null | undefined): string {
  const trimmed = String(value || '').trim();
  if (!DELIVERY_TIME_RE.test(trimmed)) return '';
  const [hStr, mStr] = trimmed.split(':');
  const hh = Number(hStr);
  const period = hh < 12 ? 'ص' : 'م';
  const hour12 = hh % 12 === 0 ? 12 : hh % 12;
  return `${hour12}:${mStr} ${period}`;
}

export function validateDeliveryOrderInput(input: {
  name?: string | null;
  phone?: string | null;
  address?: string | null;
  paymentMode?: string | null;
}): {
  ok: boolean;
  error?: string;
  normalized?: {
    name: string;
    phone: string;
    address: string;
    paymentMode: DeliveryPaymentMode;
  };
} {
  const name = String(input.name || '').trim();
  if (name.length < 2) {
    return { ok: false, error: 'يرجى إدخال اسم العميل (حرفين على الأقل).' };
  }

  const phone = normalizeArabicDigits(String(input.phone || ''))
    .replace(/[\s\-()]/g, '')
    .trim();
  if (!EGYPT_MOBILE_RE.test(phone)) {
    return {
      ok: false,
      error: 'رقم الهاتف غير صحيح: أدخل رقم موبايل مصري من 11 رقماً يبدأ بـ 010 أو 011 أو 012 أو 015.',
    };
  }

  const address = String(input.address || '').trim();
  if (address.length < 5 || address.length > 500) {
    return {
      ok: false,
      error: 'يرجى إدخال عنوان التوصيل بالتفصيل (من 5 إلى 500 حرف).',
    };
  }

  const mode = input.paymentMode;
  if (mode !== 'now' && mode !== 'on_delivery') {
    return { ok: false, error: 'يرجى اختيار طريقة الدفع (دفع الآن أو عند التسليم).' };
  }

  return {
    ok: true,
    normalized: {
      name,
      phone,
      address,
      paymentMode: mode,
    },
  };
}

export const DELIVERY_OVERDUE_MINUTES = 90;

const BIDI_MARKS_RE = /[\u200B-\u200F\u202A-\u202E\u061C\uFEFF]/g;

function getLocalMinutesOfDay(
  input: Date | string | number,
  timeZone: string = DEFAULT_SHOP_TIMEZONE
): number | null {
  const date = input instanceof Date ? input : new Date(input);
  if (!Number.isFinite(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  let hh = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const mm = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  if (hh === 24) hh = 0;
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return null;
  return hh * 60 + mm;
}

export function getElapsedMinutes(isoDate: string, nowMs: number = Date.now()): number {
  const parsed = Date.parse(isoDate);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, Math.floor((nowMs - parsed) / 60000));
}

export function getDeliveryDurationMinutes(createdAt: string, endAt: string): number {
  const start = Date.parse(createdAt);
  const end = Date.parse(endAt);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.max(0, Math.floor((end - start) / 60000));
}

export function formatDurationArabic(minutes: number): string {
  const safe = Math.max(0, Math.floor(minutes));
  if (safe < 1) return 'أقل من دقيقة';
  if (safe === 1) return 'دقيقة';
  if (safe === 2) return 'دقيقتين';
  if (safe <= 10) return `${safe} دقائق`;
  if (safe < 60) return `${safe} دقيقة`;
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;
  if (mins === 0) return `${hours} ساعة`;
  return `${hours} ساعة و${mins} دقيقة`;
}

export function formatElapsedMinutesArabic(minutes: number): string {
  const safe = Math.max(0, Math.floor(minutes));
  if (safe < 1) return 'الآن';
  if (safe === 1) return 'منذ دقيقة';
  if (safe === 2) return 'منذ دقيقتين';
  if (safe <= 10) return `منذ ${safe} دقائق`;
  if (safe < 60) return `منذ ${safe} دقيقة`;
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;
  if (mins === 0) return `منذ ${hours} ساعة`;
  return `منذ ${hours} ساعة و${mins} دقيقة`;
}

export function formatArabicTime12h(
  isoDate: string | null | undefined,
  timeZone: string = DEFAULT_SHOP_TIMEZONE
): string {
  if (!isoDate) return '';
  const localMins = getLocalMinutesOfDay(isoDate, timeZone);
  if (localMins === null) return '';
  const hh = String(Math.floor(localMins / 60)).padStart(2, '0');
  const mm = String(localMins % 60).padStart(2, '0');
  return formatDeliveryTime12h(`${hh}:${mm}`);
}

export function formatArabicDateShort(
  isoDate: string | null | undefined,
  timeZone: string = DEFAULT_SHOP_TIMEZONE
): string {
  if (!isoDate) return '';
  const date = new Date(isoDate);
  if (!Number.isFinite(date.getTime())) return '';
  return new Intl.DateTimeFormat('ar-EG', {
    timeZone,
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
    .format(date)
    .replace(BIDI_MARKS_RE, '');
}

export function isDeliveryOverdue(
  status: DeliveryStatus,
  createdAt: string,
  promisedTime?: string | null,
  nowMs: number = Date.now(),
  timeZone: string = DEFAULT_SHOP_TIMEZONE
): boolean {
  if (status === 'delivered' || status === 'cancelled') return false;
  const trimmedPromised = String(promisedTime || '').trim();
  if (DELIVERY_TIME_RE.test(trimmedPromised)) {
    const [hStr, mStr] = trimmedPromised.split(':');
    const promMinutes = Number(hStr) * 60 + Number(mStr);
    const createdDateKey = toShopDateKey(createdAt, timeZone);
    const nowDateKey = toShopDateKey(nowMs, timeZone);
    if (!createdDateKey || !nowDateKey) return false;
    const createdMinutes = getLocalMinutesOfDay(createdAt, timeZone);
    const nowMinutes = getLocalMinutesOfDay(nowMs, timeZone);
    if (createdMinutes === null || nowMinutes === null) return false;
    const promisedDateKey =
      promMinutes < createdMinutes && createdMinutes - promMinutes > 12 * 60
        ? shiftShopDateKey(createdDateKey, 1)
        : createdDateKey;
    if (nowDateKey > promisedDateKey) return true;
    if (nowDateKey < promisedDateKey) return false;
    return nowMinutes > promMinutes;
  }
  return getElapsedMinutes(createdAt, nowMs) > DELIVERY_OVERDUE_MINUTES;
}

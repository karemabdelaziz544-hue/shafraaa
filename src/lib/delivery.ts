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

export function getElapsedMinutes(isoDate: string, nowMs: number = Date.now()): number {
  const parsed = Date.parse(isoDate);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, Math.floor((nowMs - parsed) / 60000));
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

export function isDeliveryOverdue(
  status: DeliveryStatus,
  createdAt: string,
  nowMs: number = Date.now()
): boolean {
  if (status !== 'received' && status !== 'ready') return false;
  return getElapsedMinutes(createdAt, nowMs) > 20;
}

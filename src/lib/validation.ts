/**
 * دوال التحقق العربية الموحدة للأرقام والهواتف وحقول النماذج (بدلاً من رسائل المتصفح الإنجليزية)
 */

export const MAX_SAFE_MONEY = 999999999.99; // سقف NUMERIC(12,2) في PostgreSQL

const ARABIC_INDIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

export function normalizeDigits(raw: string): string {
  return String(raw || '').replace(/[٠-٩]/g, (ch) => {
    const idx = ARABIC_INDIC_DIGITS.indexOf(ch);
    return idx >= 0 ? String(idx) : ch;
  });
}

export function normalizePhone(raw: string | null | undefined): string {
  if (!raw) return '';
  const digitsConverted = normalizeDigits(raw).trim();
  const hasPlus = digitsConverted.startsWith('+');
  const onlyDigits = digitsConverted.replace(/[^\d]/g, '');
  return hasPlus ? `+${onlyDigits}` : onlyDigits;
}

export interface PhoneValidationResult {
  valid: boolean;
  normalized: string;
  error?: string;
}

/**
 * التحقق من صحة رقم الهاتف المصري أو الدولي ومنع النصوص العشوائية مثل "abc".
 */
export function validatePhone(
  raw: string | null | undefined,
  options: { required?: boolean; label?: string } = {}
): PhoneValidationResult {
  const label = options.label || 'رقم الهاتف';
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    if (options.required) {
      return { valid: false, normalized: '', error: `يرجى إدخال ${label}` };
    }
    return { valid: true, normalized: '' };
  }

  // رفض أي حروف غير الأرقام والمسافات والشرطات والأقواس وعلامة +
  const converted = normalizeDigits(trimmed);
  if (/[^0-9+\-\s()]/.test(converted)) {
    return {
      valid: false,
      normalized: '',
      error: `${label} غير صالح: يجب أن يحتوي على أرقام فقط (مثال: 01012345678)`,
    };
  }

  const normalized = normalizePhone(converted);
  const digitsOnly = normalized.replace(/^\+/, '');

  // رقم موبايل مصري (010 / 011 / 012 / 015 + 8 أرقام) أو +201...
  const isEgyptianMobile = /^01[0125]\d{8}$/.test(digitsOnly) || /^201[0125]\d{8}$/.test(digitsOnly);
  // رقم أرضي مصري (يبدأ بـ 0 وطوله 9-10 أرقام)
  const isEgyptianLandline = /^0[2-9]\d{7,8}$/.test(digitsOnly);
  // رقم دولي صالح (10 إلى 15 رقماً)
  const isInternational = normalized.startsWith('+') && digitsOnly.length >= 10 && digitsOnly.length <= 15;

  if (!isEgyptianMobile && !isEgyptianLandline && !isInternational) {
    return {
      valid: false,
      normalized,
      error: `${label} غير صحيح: أدخل رقم موبايل مصري صحيح (11 رقماً يبدأ بـ 010 أو 011 أو 012 أو 015) أو رقماً أرضياً صحيحاً`,
    };
  }

  return { valid: true, normalized };
}

export function findDuplicatePhone<T extends { id: string; name: string; phone?: string | null }>(
  rawPhone: string | null | undefined,
  records: T[],
  excludeId?: string | null
): T | null {
  const target = normalizePhone(rawPhone);
  if (!target) return null;
  for (const rec of records) {
    if (excludeId && rec.id === excludeId) continue;
    const existing = normalizePhone(rec.phone);
    if (existing && existing === target) {
      return rec;
    }
  }
  return null;
}

export interface NumberValidationResult {
  valid: boolean;
  value: number;
  error?: string;
}

export function validateNumberField(
  raw: string | number | null | undefined,
  fieldLabel: string,
  options: {
    required?: boolean;
    min?: number;
    max?: number;
    strictlyPositive?: boolean;
  } = {}
): NumberValidationResult {
  const max = options.max ?? MAX_SAFE_MONEY;
  const min = options.min ?? 0;
  const rawStr = raw === null || raw === undefined ? '' : normalizeDigits(String(raw)).trim();

  if (rawStr === '') {
    if (options.required) {
      return { valid: false, value: 0, error: `يرجى إدخال قيمة صالحة في حقل "${fieldLabel}"` };
    }
    return { valid: true, value: 0 };
  }

  const num = Number(rawStr);
  if (!Number.isFinite(num)) {
    return { valid: false, value: 0, error: `قيمة حقل "${fieldLabel}" يجب أن تكون رقماً صحيحاً` };
  }

  if (options.strictlyPositive && num <= 0) {
    return {
      valid: false,
      value: num,
      error: `قيمة حقل "${fieldLabel}" يجب أن تكون أكبر من صفر`,
    };
  }

  if (num < min) {
    return {
      valid: false,
      value: num,
      error: `قيمة حقل "${fieldLabel}" يجب أن تكون أكبر من أو تساوي ${min}`,
    };
  }

  if (num > max) {
    return {
      valid: false,
      value: num,
      error: `قيمة حقل "${fieldLabel}" تتجاوز الحد الأقصى المسموح (${max.toLocaleString('en-US')})`,
    };
  }

  return { valid: true, value: Number(num.toFixed(2)) };
}

/**
 * تحويل رسائل HTML5 القياسية (الإنجليزية) إلى رسائل عربية واضحة عند تفعيل التحقق على أي نموذج.
 */
export function getArabicValidationMessage(
  el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
): string {
  const v = el.validity;
  if (v.valueMissing) return 'يرجى ملء هذا الحقل المطلوب';
  if (v.typeMismatch) {
    if (el instanceof HTMLInputElement && el.type === 'email') {
      return 'يرجى إدخال بريد إلكتروني صحيح';
    }
    return 'صيغة القيمة المدخلة غير صحيحة';
  }
  if (v.rangeUnderflow) {
    const min = el instanceof HTMLInputElement ? el.min : '0';
    return `يجب أن تكون القيمة أكبر من أو تساوي ${min || '0'}`;
  }
  if (v.rangeOverflow) {
    const max = el instanceof HTMLInputElement ? el.max : '';
    return max ? `القيمة تتجاوز الحد الأقصى المسموح (${max})` : 'القيمة المدخلة أكبر من الحد المسموح';
  }
  if (v.stepMismatch) return 'يرجى إدخال رقم صحيح أو عشري مطابق للخطوة المسموحة';
  if (v.tooShort) return 'النص المدخل أقصر من الحد الأدنى المطلوب';
  if (v.tooLong) return 'النص المدخل أطول من الحد الأقصى المسموح';
  if (v.patternMismatch) return 'صيغة القيمة المدخلة غير مطابقة للمطلوب';
  return 'يرجى التحقق من صحة البيانات المدخلة في هذا الحقل';
}

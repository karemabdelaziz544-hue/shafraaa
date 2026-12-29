/**
 * خريطة نوع النشاط والميزات المفعّلة لكل متجر (المصدر الوحيد للحقيقة).
 * يجب إضافة أي ميزة مستقبلية مرتبطة بنوع النشاط هنا فقط، وعدم كتابة شروط نوع النشاط داخل الصفحات.
 */

export type BusinessType = 'general' | 'restaurant' | 'clothes' | 'grocery';

export const DEFAULT_BUSINESS_TYPE: BusinessType = 'general';

export interface BusinessTypeDefinition {
  key: BusinessType;
  label: string;
  description: string;
}

export const BUSINESS_TYPES: BusinessTypeDefinition[] = [
  { key: 'general', label: 'عام', description: 'متجر تجزئة عام' },
  { key: 'restaurant', label: 'مطعم', description: 'مطاعم وأسماك وجزارة' },
  { key: 'clothes', label: 'ملابس', description: 'محلات ملابس' },
  { key: 'grocery', label: 'بقالة', description: 'بقالة وسوبرماركت' },
];

/**
 * خريطة الميزات المرتبطة بنوع النشاط.
 * كل ميزة مستقبلية مقيدة بنوع النشاط تُضاف كحقل جديد هنا.
 */
export interface BusinessFeatures {
  preparations: boolean;
  returns: boolean;
  delivery: boolean;
}

export const BUSINESS_FEATURES: Record<BusinessType, BusinessFeatures> = {
  general: { preparations: false, returns: true, delivery: false },
  restaurant: { preparations: true, returns: false, delivery: true },
  clothes: { preparations: false, returns: true, delivery: false },
  grocery: { preparations: false, returns: true, delivery: false },
};

const VALID_BUSINESS_TYPE_SET = new Set<string>(BUSINESS_TYPES.map((t) => t.key));

export function isValidBusinessType(value: unknown): value is BusinessType {
  if (typeof value !== 'string') return false;
  return VALID_BUSINESS_TYPE_SET.has(value.trim().toLowerCase());
}

export function normalizeBusinessType(value: unknown): BusinessType {
  if (typeof value !== 'string') return DEFAULT_BUSINESS_TYPE;
  const cleaned = value.trim().toLowerCase();
  if (VALID_BUSINESS_TYPE_SET.has(cleaned)) {
    return cleaned as BusinessType;
  }
  return DEFAULT_BUSINESS_TYPE;
}

export function getBusinessFeatures(type: unknown): BusinessFeatures {
  const normalized = normalizeBusinessType(type);
  return BUSINESS_FEATURES[normalized];
}

export function getBusinessTypeLabel(value: unknown): string {
  const normalized = normalizeBusinessType(value);
  const found = BUSINESS_TYPES.find((t) => t.key === normalized);
  return found ? found.label : 'عام';
}

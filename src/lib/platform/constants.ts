export interface GovernorateSeed {
  code: string;
  name_ar: string;
  sort_order: number;
}

export const EGYPT_GOVERNORATES: GovernorateSeed[] = [
  { code: 'CAI', name_ar: 'القاهرة', sort_order: 1 },
  { code: 'GIZ', name_ar: 'الجيزة', sort_order: 2 },
  { code: 'ALX', name_ar: 'الإسكندرية', sort_order: 3 },
  { code: 'QLY', name_ar: 'القليوبية', sort_order: 4 },
  { code: 'SHR', name_ar: 'الشرقية', sort_order: 5 },
  { code: 'DKH', name_ar: 'الدقهلية', sort_order: 6 },
  { code: 'BHR', name_ar: 'البحيرة', sort_order: 7 },
  { code: 'GHR', name_ar: 'الغربية', sort_order: 8 },
  { code: 'MNF', name_ar: 'المنوفية', sort_order: 9 },
  { code: 'KFS', name_ar: 'كفر الشيخ', sort_order: 10 },
  { code: 'DMT', name_ar: 'دمياط', sort_order: 11 },
  { code: 'PTS', name_ar: 'بورسعيد', sort_order: 12 },
  { code: 'ISM', name_ar: 'الإسماعيلية', sort_order: 13 },
  { code: 'SUZ', name_ar: 'السويس', sort_order: 14 },
  { code: 'FYM', name_ar: 'الفيوم', sort_order: 15 },
  { code: 'BNS', name_ar: 'بني سويف', sort_order: 16 },
  { code: 'MNY', name_ar: 'المنيا', sort_order: 17 },
  { code: 'AST', name_ar: 'أسيوط', sort_order: 18 },
  { code: 'SHG', name_ar: 'سوهاج', sort_order: 19 },
  { code: 'QNA', name_ar: 'قنا', sort_order: 20 },
  { code: 'LXR', name_ar: 'الأقصر', sort_order: 21 },
  { code: 'ASW', name_ar: 'أسوان', sort_order: 22 },
  { code: 'RDS', name_ar: 'البحر الأحمر', sort_order: 23 },
  { code: 'WAD', name_ar: 'الوادي الجديد', sort_order: 24 },
  { code: 'MTR', name_ar: 'مطروح', sort_order: 25 },
  { code: 'NSI', name_ar: 'شمال سيناء', sort_order: 26 },
  { code: 'SSI', name_ar: 'جنوب سيناء', sort_order: 27 },
];

export type CreateShopStepKey =
  | 'create_shop'
  | 'create_shop_owner'
  | 'create_auth_and_invite'
  | 'create_profile_and_permissions'
  | 'seed_governorates'
  | 'seed_expense_categories';

export interface CreateShopStepDefinition {
  key: CreateShopStepKey;
  label: string;
}

export const PLATFORM_CREATE_SHOP_STEPS: CreateShopStepDefinition[] = [
  { key: 'create_shop', label: 'إنشاء الداشبورد وإعداداته الافتراضية' },
  { key: 'create_shop_owner', label: 'إنشاء سجل المالك في جدول الملاك' },
  { key: 'create_auth_and_invite', label: 'إنشاء حساب المالك وإرسال دعوة تعيين كلمة المرور' },
  { key: 'create_profile_and_permissions', label: 'إنشاء ملف المالك وصلاحيات النظام' },
  { key: 'seed_governorates', label: 'تهيئة المحافظات الـ 27 للتوصيل' },
  { key: 'seed_expense_categories', label: 'تهيئة تصنيفات المصروفات الافتراضية' },
];

export interface CreateShopStepState extends CreateShopStepDefinition {
  status: 'pending' | 'running' | 'done' | 'error';
  error?: string;
}

export const DEFAULT_SHOP_ROLES = [
  {
    role_key: 'admin',
    display_name: 'مدير النظام (المالك)',
    description: 'صلاحيات كاملة لإدارة المحل والمستخدمين',
    is_system: true,
  },
  {
    role_key: 'cashier',
    display_name: 'كاشير',
    description: 'نقطة البيع والفواتير الخاصة والعملاء',
    is_system: true,
  },
  {
    role_key: 'accountant',
    display_name: 'محاسب',
    description: 'المصروفات والموردين والتقارير والمخزون وتاريخ الدرج',
    is_system: true,
  },
  {
    role_key: 'kitchen',
    display_name: 'المطبخ',
    description: 'متابعة طلبات الدليفري وتجهيزها فقط',
    is_system: true,
  },
] as const;

export const DUPLICATE_SHOP_OWNER_EMAIL_MSG =
  'يوجد مستخدم مسجل بهذا البريد الإلكتروني بالفعل';

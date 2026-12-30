import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  Product,
  Preparation,
  Customer,
  Supplier,
  SupplierPayment,
  DamagedItem,
  SaleInvoice,
  SaleReturn,
  PurchaseInvoice,
  Expense,
  OwnerWithdrawal,
  PhysicalCount,
  DrawerSession,
  AuditLog,
  OnlineOrder,
} from '@/lib/store/shop-store';
import { normalizeMovementType, type StockMovement } from '@/lib/stock-ledger';
import type { Employee, EmployeeTransaction } from '@/lib/payroll';
import type { ShopOwner } from '@/lib/owners';
import type { ShopWallet } from '@/lib/wallets';
import type { Category } from '@/lib/categories-tree';
import type {
  DeliveryCollectMethod,
  DeliveryOrder,
  DeliveryOrderEvent,
  DeliveryPaymentMode,
  DeliveryStatus,
  InvoicePayment,
} from '@/lib/delivery';
import {
  DEFAULT_EXPENSE_CATEGORIES,
  type ExpenseCategory,
  type RecurringExpenseTemplate,
  type ShippingSettlement,
  type DailyCloseRecord,
  type MonthlyCloseRecord,
  type MonthlySalaryRun,
  type ClosingAdjustment,
} from '@/lib/closing';
import {
  ALL_PERMISSIONS,
  normalizeRoleKey,
  redactCostAndProfitFromInvoice,
  redactCostAndProfitFromProduct,
  resolveEffectivePermissions,
  type PermissionKey,
  type RoleKey,
} from '@/lib/rbac';
import { localizeAuthAndValidationError } from '@/lib/error-messages';
import {
  SHOP_LOGO_BUCKET,
  buildShopLogoPath,
  isMissingLogoBucketError,
  type ShopLogoExt,
} from '@/lib/shop-logo';

export function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function assertSupabaseOk<T extends { error: any }>(res: T, actionLabel: string): T {
  if (res.error) {
    const code = res.error.code ? ` [${res.error.code}]` : '';
    const msg = localizeAuthAndValidationError(
      res.error.message,
      'حدث خطأ غير معروف في قاعدة البيانات'
    );
    throw new Error(`${actionLabel}${code}: ${msg}`);
  }
  return res;
}

export async function uploadInvoicePhotoToStorage(
  supabase: SupabaseClient,
  shopId: string,
  invoiceId: string,
  dataUrl: string
): Promise<string | null> {
  if (!dataUrl || !dataUrl.startsWith('data:')) return dataUrl || null;
  try {
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    const ext = blob.type.includes('png') ? 'png' : 'jpg';
    const path = `${shopId}/${invoiceId}.${ext}`;
    const { error } = await supabase.storage
      .from('invoice-attachments')
      .upload(path, blob, { upsert: true, contentType: blob.type || 'image/jpeg' });
    if (error) {
      console.warn('Storage upload fallback:', error.message);
      return dataUrl;
    }
    const { data } = supabase.storage.from('invoice-attachments').getPublicUrl(path);
    return data?.publicUrl || dataUrl;
  } catch (e) {
    console.warn('Storage upload exception:', e);
    return dataUrl;
  }
}

export type UploadShopLogoResult =
  | { ok: true; publicUrl: string; path: string }
  | { ok: false; error: string };

export async function uploadShopLogoToStorage(
  supabase: SupabaseClient,
  shopId: string,
  file: Blob | File,
  ext: ShopLogoExt,
  contentType: string
): Promise<UploadShopLogoResult> {
  const path = buildShopLogoPath(shopId, ext);
  try {
    const { error } = await supabase.storage
      .from(SHOP_LOGO_BUCKET)
      .upload(path, file, { upsert: true, contentType });
    if (error) {
      if (isMissingLogoBucketError(error)) {
        return {
          ok: false,
          error:
            'حاوية لوجو المحل (shop-logos) غير مفعّلة بعد؛ يرجى تطبيق التحديث 0035 أولاً.',
        };
      }
      return {
        ok: false,
        error: localizeAuthAndValidationError(error.message, 'تعذر رفع لوجو المحل.'),
      };
    }
    const { data } = supabase.storage.from(SHOP_LOGO_BUCKET).getPublicUrl(path);
    if (!data?.publicUrl) {
      return { ok: false, error: 'تعذر الحصول على رابط اللوجو بعد الرفع.' };
    }
    const sep = data.publicUrl.includes('?') ? '&' : '?';
    return {
      ok: true,
      publicUrl: `${data.publicUrl}${sep}v=${Date.now()}`,
      path,
    };
  } catch (e: any) {
    return {
      ok: false,
      error: localizeAuthAndValidationError(e?.message, 'تعذر رفع لوجو المحل.'),
    };
  }
}

import { DEFAULT_SHOP_TIMEZONE } from '@/lib/timezone';
import {
  getBusinessFeatures,
  normalizeBusinessType,
  type BusinessType,
} from '@/lib/business-types';

export interface LoadedShopPayload {
  shopId: string;
  shopName: string;
  shopAddress: string;
  shopLogoUrl: string | null;
  businessType: BusinessType;
  shopTimezone: string;
  closingVarianceThreshold: number;
  ownerName: string;
  currentUserName: string;
  userRole: RoleKey;
  isPlatformAdmin?: boolean;
  permissions: Record<PermissionKey, boolean>;
  sessionTimeoutMinutes: number;
  products: Product[];
  categories: Category[];
  preparations: Preparation[];
  customers: Customer[];
  customerPayments?: Array<{
    id: string;
    customerId?: string | null;
    amount: number;
    paymentMethod: 'cash' | 'wallet' | 'instapay';
    referenceId?: string | null;
    createdAt: string;
  }>;
  suppliers: Supplier[];
  supplierPayments: SupplierPayment[];
  damagedItems: DamagedItem[];
  salesInvoices: SaleInvoice[];
  salesReturns: SaleReturn[];
  purchaseInvoices: PurchaseInvoice[];
  expenses: Expense[];
  shopOwners: ShopOwner[];
  shopWallets: ShopWallet[];
  ownerWithdrawals: OwnerWithdrawal[];
  physicalCounts: PhysicalCount[];
  drawerSessions: DrawerSession[];
  auditLogs: AuditLog[];
  onlineOrders: OnlineOrder[];
  deliveryOrders: DeliveryOrder[];
  deliveryOrderEvents: DeliveryOrderEvent[];
  invoicePayments: InvoicePayment[];
  stockMovements: StockMovement[];
  employees: Employee[];
  employeeTransactions: EmployeeTransaction[];
  expenseCategories: ExpenseCategory[];
  recurringExpenseTemplates: RecurringExpenseTemplate[];
  shippingSettlements: ShippingSettlement[];
  dailyCloses: DailyCloseRecord[];
  monthlyCloses: MonthlyCloseRecord[];
  monthlySalaryRuns: MonthlySalaryRun[];
  closingAdjustments: ClosingAdjustment[];
}

export interface LoadShopResult {
  payload: LoadedShopPayload | null;
  deactivated?: boolean;
  error?: string;
}

export async function loadShopDataFromSupabase(
  supabase: SupabaseClient,
  userId: string
): Promise<LoadShopResult> {
  let profile: any = null;
  let profError: any = null;
  const primaryProfRes = await supabase
    .from('profiles')
    .select('id, shop_id, full_name, role, is_active, is_platform_admin, shops(*)')
    .eq('id', userId)
    .maybeSingle();
  if (primaryProfRes.error && primaryProfRes.error.code === '42703') {
    const fallbackProfRes = await supabase
      .from('profiles')
      .select('id, shop_id, full_name, role, is_active, shops(*)')
      .eq('id', userId)
      .maybeSingle();
    profile = fallbackProfRes.data;
    profError = fallbackProfRes.error;
  } else {
    profile = primaryProfRes.data;
    profError = primaryProfRes.error;
  }

  if (profError) {
    const code = profError.code ? ` (${profError.code})` : '';
    return {
      payload: null,
      error: `تعذر قراءة ملف المستخدم وصلاحية المتجر${code}: ${profError.message}`,
    };
  }

  if (!profile?.shop_id) {
    return {
      payload: null,
      error: 'هذا الحساب غير مربوط بمتجر (لا يوجد سجل في جدول profiles). يرجى تشغيل ملف الميجريشن وتخصيص shop_id للحساب.',
    };
  }

  if (profile.is_active === false) {
    return {
      payload: null,
      deactivated: true,
      error: 'تم إيقاف هذا الحساب من قِبل مدير النظام.',
    };
  }

  const shopId = profile.shop_id as string;
  const shopRow = Array.isArray(profile.shops) ? profile.shops[0] : profile.shops;
  const shopName = (shopRow as { name?: string } | null)?.name || 'محل شفرة';
  const shopAddress = ((shopRow as { address?: string | null } | null)?.address || '').trim();
  const rawLogoUrl = (shopRow as { logo_url?: string | null } | null)?.logo_url;
  const shopLogoUrl =
    typeof rawLogoUrl === 'string' && rawLogoUrl.trim().length > 0 ? rawLogoUrl.trim() : null;
  const businessType = normalizeBusinessType(
    (shopRow as { business_type?: string | null } | null)?.business_type
  );
  const shopTimezone =
    ((shopRow as { timezone?: string } | null)?.timezone || '').trim() || DEFAULT_SHOP_TIMEZONE;
  const rawClosingThreshold = Number(
    (shopRow as { closing_variance_threshold?: number | string | null } | null)
      ?.closing_variance_threshold
  );
  const closingVarianceThreshold =
    Number.isFinite(rawClosingThreshold) && rawClosingThreshold >= 0 ? rawClosingThreshold : 100;
  const currentUserName = (profile.full_name || '').trim();
  const sessionTimeoutMinutes = Number(
    (shopRow as { session_timeout_minutes?: number } | null)?.session_timeout_minutes || 120
  );
  const userRole = normalizeRoleKey(profile.role as string);

  // توحيد اسم المالك من ملف المالك (profiles.full_name) بدلاً من القيمة القديمة في shops.owner_name
  let resolvedOwnerName =
    userRole === 'admin' && profile.full_name
      ? profile.full_name
      : (shopRow as { owner_name?: string } | null)?.owner_name || profile.full_name || 'كريم';

  if (userRole !== 'admin') {
    const { data: ownerProf } = await supabase
      .from('profiles')
      .select('full_name')
      .eq('shop_id', shopId)
      .in('role', ['admin', 'owner'])
      .eq('is_active', true)
      .limit(1)
      .maybeSingle();
    if (ownerProf?.full_name) {
      resolvedOwnerName = ownerProf.full_name;
    }
  }
  const ownerName = resolvedOwnerName;

  // تحميل صلاحيات الدور والاستثناءات الخاصة بالمستخدم
  let permissions: Record<PermissionKey, boolean>;
  if (userRole === 'admin') {
    permissions = resolveEffectivePermissions({ role: 'admin' });
  } else {
    const [rolePermsRes, overridesRes] = await Promise.all([
      supabase
        .from('role_permissions')
        .select('permission_key, allowed')
        .eq('shop_id', shopId)
        .eq('role_key', userRole),
      supabase
        .from('user_permission_overrides')
        .select('permission_key, allowed')
        .eq('shop_id', shopId)
        .eq('user_id', userId),
    ]);

    const rolePermMap: Partial<Record<PermissionKey, boolean>> = {};
    (rolePermsRes.data || []).forEach((rp: { permission_key: string; allowed: boolean }) => {
      if (ALL_PERMISSIONS.includes(rp.permission_key as PermissionKey)) {
        rolePermMap[rp.permission_key as PermissionKey] = Boolean(rp.allowed);
      }
    });

    const overrideMap: Partial<Record<PermissionKey, boolean>> = {};
    (overridesRes.data || []).forEach((ov: { permission_key: string; allowed: boolean }) => {
      if (ALL_PERMISSIONS.includes(ov.permission_key as PermissionKey)) {
        overrideMap[ov.permission_key as PermissionKey] = Boolean(ov.allowed);
      }
    });

    permissions = resolveEffectivePermissions({
      role: userRole,
      rolePermissions: rolePermMap,
      userOverrides: overrideMap,
    });
  }

  const canSeeCostProfit = Boolean(permissions['finance.view_cost_profit']);
  const canReadProducts =
    permissions['products.view'] ||
    permissions['pos.view'] ||
    permissions['inventory.view'] ||
    permissions['reports.view'] ||
    permissions['suppliers.manage'] ||
    permissions['dashboard.view'];
  const canReadCustomers =
    permissions['customers.view'] ||
    permissions['pos.view'] ||
    permissions['reports.view'] ||
    permissions['dashboard.view'];
  const canReadSuppliers =
    permissions['suppliers.view'] ||
    permissions['reports.view'] ||
    permissions['dashboard.view'];
  const canReadInventory = permissions['inventory.view'] || permissions['reports.view'];
  const businessFeatures = getBusinessFeatures(businessType);
  const canReadSales =
    permissions['sales.view'] ||
    permissions['sales.view_all'] ||
    permissions['reports.view'] ||
    permissions['dashboard.view'];
  const useDeliveryInvoiceView = Boolean(
    !canReadSales && businessFeatures.delivery && permissions['delivery.view']
  );
  const canReadExpenses =
    permissions['expenses.view'] || permissions['reports.view'] || permissions['dashboard.view'];
  const canReadWithdrawals = permissions['withdrawals.view'] || permissions['reports.view'];
  const canReadShopOwners =
    canReadWithdrawals || Boolean(permissions['settings.view']) || Boolean(permissions['settings.manage']);
  const canReadDrawer =
    permissions['drawer.view'] ||
    permissions['pos.view'] ||
    permissions['expenses.create'] ||
    permissions['suppliers.manage'] ||
    permissions['dashboard.view'] ||
    permissions['reports.view'];
  const canReadAudit = permissions['audit.view'] || permissions['users.manage'];
  const canReadOnlineOrders = Boolean(permissions['online_orders.view']);
  const canReadStockMovements =
    permissions['products.view'] ||
    permissions['inventory.view'] ||
    permissions['reports.view'] ||
    permissions['online_orders.view'];
  const canReadEmployees =
    Boolean(permissions['employees.view']) || Boolean(permissions['employees.manage']);
  const canReadClosing =
    Boolean(permissions['closing.view']) ||
    Boolean(permissions['closing.manage']) ||
    Boolean(permissions['reports.view']) ||
    Boolean(permissions['drawer.view']) ||
    Boolean(permissions['expenses.view']);

  const canReadCategories = Boolean(
    permissions['products.view'] || permissions['categories.view'] || permissions['pos.view']
  );

  const canReadPreparations = Boolean(
    businessFeatures.preparations &&
      (permissions['preparations.manage'] ||
        permissions['products.view'] ||
        permissions['pos.view'])
  );
  const canReadDelivery = Boolean(
    businessFeatures.delivery &&
      (permissions['delivery.view'] ||
        permissions['pos.view'] ||
        permissions['sales.view'] ||
        permissions['dashboard.view'])
  );

  const productSelectCols = canSeeCostProfit
    ? '*'
    : 'id, shop_id, name, barcode, category_id, category_name, sale_price, opening_stock, current_stock, min_stock_alert, unit, created_at, deleted_at';

  const salesSelectCols = canSeeCostProfit
    ? '*, sales_invoice_items(*)'
    : 'id, shop_id, invoice_number, customer_id, customer_name, subtotal, discount, total_amount, paid_amount, remaining_amount, payment_method, wallet_id, status, drawer_session_id, notes, created_by, created_by_name, created_at, deleted_at, sales_invoice_items(id, shop_id, invoice_id, product_id, product_name, barcode, preparation_id, preparation_name, preparation_price, quantity, returned_quantity, unit_price, discount, line_total)';
  const salesSelectColsLegacy =
    'id, shop_id, invoice_number, customer_id, customer_name, subtotal, discount, total_amount, paid_amount, remaining_amount, payment_method, status, drawer_session_id, notes, created_by, created_by_name, created_at, deleted_at, sales_invoice_items(id, shop_id, invoice_id, product_id, product_name, barcode, quantity, returned_quantity, unit_price, discount, line_total)';

  const okEmpty = { data: [] as any[], error: null as any };

  const [
    productsRes,
    customersRes,
    suppliersRes,
    supPayRes,
    damagedRes,
    salesRes,
    returnsRes,
    purchasesRes,
    expensesRes,
    withdrawalsRes,
    countsRes,
    drawersRes,
    logsRes,
    onlineOrdersRes,
    stockMovementsRes,
    employeesRes,
    employeeTxRes,
    expenseCatsRes,
    recurringTplRes,
    shippingSettleRes,
    dailyClosesRes,
    monthlyClosesRes,
    closingAdjRes,
    salaryRunsRes,
    shopOwnersRes,
    shopWalletsRes,
    customerPaymentsRes,
    categoriesRes,
    preparationsRes,
    productPreparationsRes,
    deliveryOrdersRes,
    deliveryOrderEventsRes,
    invoicePaymentsRes,
  ] = await Promise.all([
    canReadProducts
      ? supabase
        .from('products')
        .select(productSelectCols)
        .eq('shop_id', shopId)
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
      : Promise.resolve(okEmpty),
    canReadCustomers
      ? supabase
        .from('customers')
        .select('id, shop_id, name, phone, credit_limit, current_balance, notes, created_at')
        .eq('shop_id', shopId)
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
      : Promise.resolve(okEmpty),
    canReadSuppliers
      ? supabase
        .from('suppliers')
        .select('id, shop_id, name, phone, owed_balance, notes, created_at')
        .eq('shop_id', shopId)
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
      : Promise.resolve(okEmpty),
    permissions['suppliers.view'] || permissions['reports.view']
      ? supabase
        .from('supplier_payments')
        .select('*')
        .eq('shop_id', shopId)
        .order('payment_date', { ascending: false })
        .order('created_at', { ascending: false })
      : Promise.resolve(okEmpty),
    canReadInventory
      ? supabase
        .from('damaged_items')
        .select('*')
        .eq('shop_id', shopId)
        .order('created_at', { ascending: false })
      : Promise.resolve(okEmpty),
    canReadSales
      ? (async () => {
        const buildQuery = (cols: string) => {
          let q = supabase
            .from('sales_invoices')
            .select(cols)
            .eq('shop_id', shopId)
            .is('deleted_at', null)
            .order('created_at', { ascending: false });
          if (!permissions['sales.view_all'] && !permissions['reports.view'] && !permissions['dashboard.view']) {
            q = q.eq('created_by', userId);
          }
          return q;
        };
        const primary = await buildQuery(salesSelectCols);
        if (!canSeeCostProfit && primary.error && primary.error.code === '42703') {
          return buildQuery(salesSelectColsLegacy);
        }
        return primary;
      })()
      : useDeliveryInvoiceView
      ? supabase
        .from('delivery_invoice_view')
        .select('*')
        .eq('shop_id', shopId)
        .order('created_at', { ascending: false })
      : Promise.resolve(okEmpty),
    canReadSales
      ? (() => {
        let q = supabase
          .from('sales_returns')
          .select('*, sales_return_items(*)')
          .eq('shop_id', shopId)
          .order('created_at', { ascending: false });
        if (!permissions['sales.view_all'] && !permissions['reports.view']) {
          q = q.eq('created_by', userId);
        }
        return q;
      })()
      : Promise.resolve(okEmpty),
    permissions['suppliers.view'] || permissions['reports.view']
      ? supabase
        .from('purchase_invoices')
        .select('*, purchase_invoice_items(*)')
        .eq('shop_id', shopId)
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
      : Promise.resolve(okEmpty),
    canReadExpenses
      ? supabase
        .from('expenses')
        .select('*')
        .eq('shop_id', shopId)
        .is('deleted_at', null)
        .order('expense_date', { ascending: false })
      : Promise.resolve(okEmpty),
    canReadWithdrawals
      ? supabase
        .from('owner_withdrawals')
        .select('*')
        .eq('shop_id', shopId)
        .is('deleted_at', null)
        .order('withdrawal_date', { ascending: false })
      : Promise.resolve(okEmpty),
    canReadInventory
      ? supabase
        .from('physical_inventory_counts')
        .select('*, physical_inventory_items(*)')
        .eq('shop_id', shopId)
        .order('created_at', { ascending: false })
      : Promise.resolve(okEmpty),
    canReadDrawer
      ? supabase
        .from('drawer_sessions')
        .select('*')
        .eq('shop_id', shopId)
        .order('opened_at', { ascending: false })
      : Promise.resolve(okEmpty),
    canReadAudit
      ? supabase
        .from('audit_logs')
        .select('*')
        .eq('shop_id', shopId)
        .order('created_at', { ascending: false })
        .limit(150)
      : Promise.resolve(okEmpty),
    canReadOnlineOrders
      ? supabase
        .from('online_orders')
        .select('*, online_order_items(*)')
        .eq('shop_id', shopId)
        .order('created_at', { ascending: false })
        .limit(200)
      : Promise.resolve(okEmpty),
    canReadStockMovements
      ? supabase
        .from('stock_movements')
        .select('*')
        .eq('shop_id', shopId)
        .order('created_at', { ascending: false })
        .limit(1500)
      : Promise.resolve(okEmpty),
    canReadEmployees
      ? supabase
        .from('employees')
        .select('*')
        .eq('shop_id', shopId)
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
      : Promise.resolve(okEmpty),
    canReadEmployees
      ? supabase
        .from('employee_transactions')
        .select('*')
        .eq('shop_id', shopId)
        .order('date', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(1000)
      : Promise.resolve(okEmpty),
    canReadExpenses || canReadClosing
      ? supabase
        .from('expense_categories')
        .select('*')
        .eq('shop_id', shopId)
        .order('sort_order', { ascending: true })
        .order('name', { ascending: true })
      : Promise.resolve(okEmpty),
    canReadExpenses || canReadClosing
      ? supabase
        .from('recurring_expense_templates')
        .select('*')
        .eq('shop_id', shopId)
        .order('day_of_month', { ascending: true })
      : Promise.resolve(okEmpty),
    canReadClosing || canReadOnlineOrders
      ? supabase
        .from('shipping_settlements')
        .select('*')
        .eq('shop_id', shopId)
        .order('settlement_date', { ascending: false })
        .limit(500)
      : Promise.resolve(okEmpty),
    supabase
      .from('daily_closes')
      .select('*')
      .eq('shop_id', shopId)
      .order('close_date', { ascending: false })
      .limit(400),
    supabase
      .from('monthly_closes')
      .select('*')
      .eq('shop_id', shopId)
      .order('month_key', { ascending: false })
      .limit(60),
    canReadClosing
      ? supabase
        .from('closing_adjustments')
        .select('*')
        .eq('shop_id', shopId)
        .order('adjustment_date', { ascending: false })
        .limit(400)
      : Promise.resolve(okEmpty),
    canReadClosing || canReadEmployees
      ? supabase
        .from('monthly_salary_runs')
        .select('*, monthly_salary_run_items(*)')
        .eq('shop_id', shopId)
        .order('month_key', { ascending: false })
        .limit(60)
      : Promise.resolve(okEmpty),
    canReadShopOwners
      ? supabase
        .from('shop_owners')
        .select('*')
        .eq('shop_id', shopId)
        .is('deleted_at', null)
        .order('created_at', { ascending: true })
      : Promise.resolve(okEmpty),
    supabase
      .from('shop_wallets')
      .select('*')
      .eq('shop_id', shopId)
      .is('deleted_at', null)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true }),
    canReadDrawer || canReadCustomers
      ? supabase
        .from('customer_transactions')
        .select('id, customer_id, amount, payment_method, reference_id, created_at')
        .eq('shop_id', shopId)
        .eq('transaction_type', 'payment')
        .order('created_at', { ascending: false })
        .limit(1000)
      : Promise.resolve(okEmpty),
    canReadCategories
      ? (async () => {
        const primary = await supabase
          .from('categories')
          .select('id, name, parent_id, sort_order')
          .eq('shop_id', shopId)
          .is('deleted_at', null)
          .order('sort_order', { ascending: true })
          .order('name', { ascending: true });
        if (primary.error && primary.error.code === '42703') {
          const fallback = await supabase
            .from('categories')
            .select('id, name')
            .eq('shop_id', shopId)
            .is('deleted_at', null)
            .order('name', { ascending: true });
          return {
            data: (fallback.data || []).map((c: any) => ({
              id: c.id,
              name: c.name,
              parent_id: null,
              sort_order: 100,
            })),
            error: fallback.error,
          };
        }
        return primary;
      })()
      : Promise.resolve(okEmpty),
    canReadPreparations
      ? supabase
        .from('preparations')
        .select('id, name, price_delta, sort_order, is_active, created_at, deleted_at')
        .eq('shop_id', shopId)
        .is('deleted_at', null)
        .order('sort_order', { ascending: true })
        .order('name', { ascending: true })
      : Promise.resolve(okEmpty),
    canReadPreparations
      ? supabase
        .from('product_preparations')
        .select('product_id, preparation_id')
        .eq('shop_id', shopId)
      : Promise.resolve(okEmpty),
    canReadDelivery
      ? supabase
        .from('delivery_orders')
        .select('*')
        .eq('shop_id', shopId)
        .order('created_at', { ascending: true })
        .limit(500)
      : Promise.resolve(okEmpty),
    canReadDelivery
      ? supabase
        .from('delivery_order_events')
        .select('*')
        .eq('shop_id', shopId)
        .order('created_at', { ascending: true })
        .limit(1000)
      : Promise.resolve(okEmpty),
    permissions['sales.view'] ||
    permissions['pos.view'] ||
    permissions['customers.collect_payment'] ||
    permissions['dashboard.view']
      ? supabase
        .from('invoice_payments')
        .select('*')
        .eq('shop_id', shopId)
        .order('created_at', { ascending: false })
        .limit(1000)
      : Promise.resolve(okEmpty),
  ]);

  const isMissingTableErr = (err: any) =>
    Boolean(err && (err.code === '42P01' || err.code === 'PGRST205'));
  const isMissingPrepErr = (err: any) =>
    Boolean(err && (err.code === '42P01' || err.code === '42703' || err.code === 'PGRST205'));

  const ignoreMissingPreparations = isMissingPrepErr(preparationsRes.error);
  const ignoreMissingProductPreps = isMissingPrepErr(productPreparationsRes.error);
  const ignoreMissingDeliveryOrders = isMissingPrepErr(deliveryOrdersRes.error);
  const ignoreMissingDeliveryEvents = isMissingPrepErr(deliveryOrderEventsRes.error);
  const ignoreMissingInvoicePayments = isMissingPrepErr(invoicePaymentsRes.error);

  const ignoreMissingOnlineTable = isMissingTableErr(onlineOrdersRes.error);
  const ignoreMissingStockMovements = isMissingTableErr(stockMovementsRes.error);
  const ignoreMissingEmployees = isMissingTableErr(employeesRes.error);
  const ignoreMissingEmployeeTx = isMissingTableErr(employeeTxRes.error);
  const ignoreMissingExpenseCats = isMissingTableErr(expenseCatsRes.error);
  const ignoreMissingRecurringTpls = isMissingTableErr(recurringTplRes.error);
  const ignoreMissingShippingSettle = isMissingTableErr(shippingSettleRes.error);
  const ignoreMissingDailyCloses = isMissingTableErr(dailyClosesRes.error);
  const ignoreMissingMonthlyCloses = isMissingTableErr(monthlyClosesRes.error);
  const ignoreMissingClosingAdj = isMissingTableErr(closingAdjRes.error);
  const ignoreMissingSalaryRuns = isMissingTableErr(salaryRunsRes.error);
  const ignoreMissingShopOwners = isMissingTableErr(shopOwnersRes.error);
  const ignoreMissingShopWallets = isMissingTableErr(shopWalletsRes.error);

  const tableErrors = [
    { name: 'products', err: productsRes.error },
    { name: 'categories', err: categoriesRes.error },
    { name: 'customers', err: customersRes.error },
    { name: 'suppliers', err: suppliersRes.error },
    { name: 'supplier_payments', err: supPayRes.error },
    { name: 'damaged_items', err: damagedRes.error },
    { name: 'sales_invoices', err: useDeliveryInvoiceView && isMissingPrepErr(salesRes.error) ? null : salesRes.error },
    { name: 'sales_returns', err: returnsRes.error },
    { name: 'purchase_invoices', err: purchasesRes.error },
    { name: 'expenses', err: expensesRes.error },
    { name: 'owner_withdrawals', err: withdrawalsRes.error },
    { name: 'physical_inventory_counts', err: countsRes.error },
    { name: 'drawer_sessions', err: drawersRes.error },
    { name: 'audit_logs', err: logsRes.error },
    { name: 'online_orders', err: ignoreMissingOnlineTable ? null : onlineOrdersRes.error },
    { name: 'stock_movements', err: ignoreMissingStockMovements ? null : stockMovementsRes.error },
    { name: 'employees', err: ignoreMissingEmployees ? null : employeesRes.error },
    { name: 'employee_transactions', err: ignoreMissingEmployeeTx ? null : employeeTxRes.error },
    { name: 'expense_categories', err: ignoreMissingExpenseCats ? null : expenseCatsRes.error },
    { name: 'recurring_expense_templates', err: ignoreMissingRecurringTpls ? null : recurringTplRes.error },
    { name: 'shipping_settlements', err: ignoreMissingShippingSettle ? null : shippingSettleRes.error },
    { name: 'daily_closes', err: ignoreMissingDailyCloses ? null : dailyClosesRes.error },
    { name: 'monthly_closes', err: ignoreMissingMonthlyCloses ? null : monthlyClosesRes.error },
    { name: 'closing_adjustments', err: ignoreMissingClosingAdj ? null : closingAdjRes.error },
    { name: 'monthly_salary_runs', err: ignoreMissingSalaryRuns ? null : salaryRunsRes.error },
    { name: 'shop_owners', err: ignoreMissingShopOwners ? null : shopOwnersRes.error },
    { name: 'shop_wallets', err: ignoreMissingShopWallets ? null : shopWalletsRes.error },
  ].filter((t) => t.err);

  if (tableErrors.length > 0) {
    const first = tableErrors[0];
    const code = first.err?.code ? ` (${first.err.code})` : '';
    return {
      payload: null,
      error: `فشل قراءة جدول ${first.name}${code}: ${first.err?.message || 'صلاحيات قاعدة البيانات مرفوضة'}. يرجى تشغيل ملف الميجريشن 6 (RBAC & RLS).`,
    };
  }

  const suppliers: Supplier[] = (suppliersRes.data || []).map((s: any) => ({
    id: s.id,
    name: s.name,
    company: s.company || '',
    phone: s.phone || '',
    owedBalance: Number(s.owed_balance || 0),
    notes: s.notes || '',
    createdAt: s.created_at,
    deletedAt: s.deleted_at,
  }));

  const supplierMap = new Map(suppliers.map((s) => [s.id, s.name]));

  const preparations: Preparation[] = ignoreMissingPreparations
    ? []
    : (preparationsRes.data || [])
        .filter((pr: any) => !pr.deleted_at)
        .map((pr: any) => ({
          id: pr.id,
          name: pr.name,
          priceDelta: Number(pr.price_delta || 0),
          sortOrder: Number.isFinite(Number(pr.sort_order)) ? Number(pr.sort_order) : 100,
          isActive: pr.is_active !== false,
          createdAt: pr.created_at,
          deletedAt: pr.deleted_at ?? null,
        }));

  const validPrepIds = new Set(preparations.map((pr) => pr.id));
  const prepIdsByProduct = new Map<string, string[]>();
  if (!ignoreMissingProductPreps) {
    for (const link of productPreparationsRes.data || []) {
      if (!link?.product_id || !link?.preparation_id) continue;
      if (!validPrepIds.has(link.preparation_id)) continue;
      const list = prepIdsByProduct.get(link.product_id) || [];
      if (!list.includes(link.preparation_id)) list.push(link.preparation_id);
      prepIdsByProduct.set(link.product_id, list);
    }
  }

  const products: Product[] = (productsRes.data || []).map((p: any) =>
    redactCostAndProfitFromProduct(
      {
        id: p.id,
        name: p.name,
        barcode: p.barcode || '',
        categoryId: p.category_id ?? null,
        category: p.category_name || 'عام',
        preparationIds: prepIdsByProduct.get(p.id) || [],
        costPrice: canSeeCostProfit ? Number(p.cost_price || 0) : 0,
        extraCost: canSeeCostProfit ? Number(p.extra_cost || 0) : 0,
        salePrice: Number(p.sale_price || 0),
        openingStock: Number(p.opening_stock || 0),
        currentStock: Number(p.current_stock || 0),
        minStockAlert: Number(p.min_stock_alert || 5),
        unit: p.unit || 'قطعة',
        createdAt: p.created_at,
        deletedAt: p.deleted_at,
      },
      canSeeCostProfit
    )
  );

  const customers: Customer[] = (customersRes.data || []).map((c: any) => ({
    id: c.id,
    name: c.name,
    phone: c.phone || '',
    creditLimit: Number(c.credit_limit || 0),
    currentBalance: Number(c.current_balance || 0),
    notes: c.notes || '',
    createdAt: c.created_at,
    deletedAt: c.deleted_at,
  }));

  const supplierPayments: SupplierPayment[] = (supPayRes.data || []).map((sp: any) => ({
    id: sp.id,
    supplierId: sp.supplier_id,
    supplierName: supplierMap.get(sp.supplier_id) || 'مورد',
    amount: Number(sp.amount || 0),
    paymentMethod: sp.payment_method || 'cash',
    walletId: sp.wallet_id || null,
    paymentDate: sp.payment_date || String(sp.created_at).slice(0, 10),
    notes: sp.notes || '',
    drawerSessionId: sp.drawer_session_id,
    createdBy: sp.created_by || null,
    createdByName: sp.created_by_name || undefined,
    createdAt: sp.created_at,
  }));

  const damagedItems: DamagedItem[] = (damagedRes.data || []).map((d: any) => ({
    id: d.id,
    productId: d.product_id,
    productName: d.product_name,
    quantity: Number(d.quantity || 0),
    unitCost: canSeeCostProfit ? Number(d.unit_cost || 0) : 0,
    totalLoss: canSeeCostProfit ? Number(d.total_loss || 0) : 0,
    reason: d.reason,
    notes: d.notes || '',
    date: d.damage_date || String(d.created_at).slice(0, 10),
    createdBy: d.created_by || null,
    createdByName: d.created_by_name || undefined,
    createdAt: d.created_at,
  }));

  const salesInvoices: SaleInvoice[] = useDeliveryInvoiceView
    ? (isMissingPrepErr(salesRes.error) ? [] : (salesRes.data || [])).map((inv: any) => ({
        id: inv.id,
        invoiceNumber: inv.invoice_number,
        customerId: null,
        customerName: inv.customer_name || 'عميل نقدي',
        items: (Array.isArray(inv.items) ? inv.items : []).map((item: any) => ({
          id: item.id,
          productId: '',
          productName: item.product_name,
          barcode: '',
          preparationId: null,
          preparationName: item.preparation_name ?? null,
          preparationPrice: 0,
          quantity: Number(item.quantity || 0),
          returnedQuantity: 0,
          unitCost: 0,
          unitPrice: Number(item.unit_price || 0),
          discount: 0,
          lineTotal: Number((Number(item.quantity || 0) * Number(item.unit_price || 0)).toFixed(2)),
          lineCost: 0,
          lineProfit: 0,
        })),
        subtotal: Number(inv.subtotal || 0),
        discount: Number(inv.discount || 0),
        totalAmount: Number(inv.total_amount || 0),
        totalCost: 0,
        grossProfit: 0,
        paidAmount: Number(inv.paid_amount || 0),
        remainingAmount: Number(inv.remaining_amount || 0),
        paymentMethod: inv.payment_method,
        walletId: inv.wallet_id || null,
        drawerSessionId: null,
        notes: '',
        status: inv.status || 'completed',
        createdBy: null,
        createdAt: inv.created_at,
      }))
    : (salesRes.data || []).map((inv: any) =>
    redactCostAndProfitFromInvoice(
      {
        id: inv.id,
        invoiceNumber: inv.invoice_number,
        customerId: inv.customer_id,
        customerName: inv.customer_name || 'عميل نقدي',
        items: (inv.sales_invoice_items || []).map((item: any) => ({
          id: item.id,
          productId: item.product_id,
          productName: item.product_name,
          barcode: item.barcode || '',
          preparationId: item.preparation_id ?? null,
          preparationName: item.preparation_name ?? null,
          preparationPrice: Number(item.preparation_price || 0),
          quantity: Number(item.quantity || 0),
          returnedQuantity: Number(item.returned_quantity || 0),
          unitCost: canSeeCostProfit ? Number(item.unit_cost || 0) : 0,
          unitPrice: Number(item.unit_price || 0),
          discount: Number(item.discount || 0),
          lineTotal: Number(item.line_total || 0),
          lineCost: canSeeCostProfit ? Number(item.line_cost || 0) : 0,
          lineProfit: canSeeCostProfit ? Number(item.line_profit || 0) : 0,
        })),
        subtotal: Number(inv.subtotal || 0),
        discount: Number(inv.discount || 0),
        totalAmount: Number(inv.total_amount || 0),
        totalCost: canSeeCostProfit ? Number(inv.total_cost || 0) : 0,
        grossProfit: canSeeCostProfit ? Number(inv.gross_profit || 0) : 0,
        paidAmount: Number(inv.paid_amount || 0),
        remainingAmount: Number(inv.remaining_amount || 0),
        paymentMethod: inv.payment_method,
        walletId: inv.wallet_id || null,
        drawerSessionId: inv.drawer_session_id,
        notes: inv.notes || '',
        status: inv.status || 'completed',
        createdBy: inv.created_by || null,
        createdByName: inv.created_by_name || undefined,
        createdAt: inv.created_at,
        deletedAt: inv.deleted_at,
      },
      canSeeCostProfit
    )
  );

  const salesReturns: SaleReturn[] = (returnsRes.data || []).map((ret: any) => ({
    id: ret.id,
    returnNumber: ret.return_number,
    invoiceId: ret.invoice_id || null,
    customerId: ret.customer_id || null,
    refundAmount: Number(ret.refund_amount || 0),
    refundMethod: ret.refund_method === 'credit_balance' ? 'credit' : ret.refund_method,
    drawerSessionId: ret.drawer_session_id || null,
    reason: ret.reason || '',
    createdBy: ret.created_by || null,
    createdByName: ret.created_by_name || ownerName,
    createdAt: ret.created_at,
    items: (ret.sales_return_items || []).map((ri: any) => ({
      id: ri.id,
      invoiceItemId: ri.invoice_item_id || null,
      productId: ri.product_id,
      productName: ri.product_name,
      quantity: Number(ri.quantity || 0),
      unitRefundPrice: Number(ri.unit_refund_price || 0),
      unitCost: canSeeCostProfit ? Number(ri.unit_cost || 0) : 0,
      condition: ri.condition || 'sellable',
    })),
  }));

  const purchaseInvoices: PurchaseInvoice[] = (purchasesRes.data || []).map((inv: any) => ({
    id: inv.id,
    invoiceNumber: inv.invoice_number,
    supplierId: inv.supplier_id,
    supplierName: inv.supplier_name || 'مورد',
    items: (inv.purchase_invoice_items || []).map((item: any) => ({
      id: item.id,
      productId: item.product_id,
      productName: item.product_name,
      quantity: Number(item.quantity || 0),
      unitCost: Number(item.unit_cost || 0),
      lineTotal: Number(item.line_total || 0),
    })),
    totalAmount: Number(inv.total_amount || 0),
    paidAmount: Number(inv.paid_amount || 0),
    remainingAmount: Number(inv.remaining_amount || 0),
    paymentMethod: inv.payment_method,
    drawerSessionId: inv.drawer_session_id,
    notes: inv.notes || '',
    invoicePhotoUrl: inv.invoice_photo_url || null,
    createdBy: inv.created_by || null,
    createdByName: inv.created_by_name || undefined,
    createdAt: inv.created_at,
    deletedAt: inv.deleted_at,
  }));

  const expenses: Expense[] = (expensesRes.data || []).map((e: any) => ({
    id: e.id,
    type: e.type,
    category: e.category,
    amount: Number(e.amount || 0),
    paymentMethod: e.payment_method,
    isCash: e.is_cash !== false,
    date: e.expense_date,
    notes: e.notes || '',
    drawerSessionId: e.drawer_session_id,
    createdBy: e.created_by || null,
    createdByName: e.created_by_name || undefined,
    createdAt: e.created_at,
    deletedAt: e.deleted_at,
    salaryRunId: e.salary_run_id || null,
    salaryRunMonth: e.salary_run_month || null,
  }));

  const mappedOwners: ShopOwner[] = (shopOwnersRes.data || []).map((o: any) => ({
    id: o.id,
    shopId: o.shop_id,
    name: o.name,
    isActive: o.is_active !== false,
    createdAt: o.created_at,
    deletedAt: o.deleted_at || null,
  }));

  const shopWallets: ShopWallet[] = ignoreMissingShopWallets
    ? []
    : (shopWalletsRes.data || []).map((w: any) => ({
        id: w.id,
        shopId: w.shop_id,
        name: w.name,
        phone: w.phone || undefined,
        isActive: w.is_active !== false,
        sortOrder: Number.isFinite(Number(w.sort_order)) ? Number(w.sort_order) : 0,
        createdAt: w.created_at,
        deletedAt: w.deleted_at || null,
      }));

  const shopOwners: ShopOwner[] =
    mappedOwners.length > 0
      ? mappedOwners
      : ignoreMissingShopOwners
        ? [
          {
            id: `fallback-owner-${shopId}`,
            shopId,
            name: ownerName,
            isActive: true,
            createdAt: new Date(0).toISOString(),
            deletedAt: null,
          },
        ]
        : [];

  const ownerNameById = new Map(shopOwners.map((o) => [o.id, o.name]));
  const fallbackOwnerId = shopOwners[0]?.id || '';

  const ownerWithdrawals: OwnerWithdrawal[] = (withdrawalsRes.data || []).map((w: any) => {
    const resolvedOwnerId = w.owner_id || fallbackOwnerId;
    const resolvedOwnerName =
      (w.owner_id && ownerNameById.get(w.owner_id)) ||
      (fallbackOwnerId && ownerNameById.get(fallbackOwnerId)) ||
      w.created_by_name ||
      ownerName;
    return {
      id: w.id,
      ownerId: resolvedOwnerId,
      ownerName: resolvedOwnerName,
      amount: Number(w.amount || 0),
      paymentMethod: w.payment_method,
      date: w.withdrawal_date,
      reason: w.reason || '',
      drawerSessionId: w.drawer_session_id,
      createdBy: w.created_by || null,
      createdAt: w.created_at,
      deletedAt: w.deleted_at,
    };
  });

  const physicalCounts: PhysicalCount[] = (countsRes.data || []).map((c: any) => ({
    id: c.id,
    countNumber: Number(c.count_number || 1),
    countDate: c.count_date,
    status: c.status,
    items: (c.physical_inventory_items || []).map((item: any) => ({
      id: item.id,
      productId: item.product_id,
      productName: item.product_name,
      systemStock: Number(item.system_stock || 0),
      countedStock: Number(item.counted_stock || 0),
      variance: Number(item.variance || 0),
      unitCost: canSeeCostProfit ? Number(item.unit_cost || 0) : 0,
      varianceCost: canSeeCostProfit ? Number(item.variance_cost || 0) : 0,
    })),
    totalVarianceCost: canSeeCostProfit ? Number(c.total_variance_cost || 0) : 0,
    notes: c.notes || '',
    approvedAt: c.approved_at,
    approvedBy: c.approved_by,
    createdAt: c.created_at,
  }));

  const drawerSessions: DrawerSession[] = (drawersRes.data || []).map((d: any) => ({
    id: d.id,
    sessionNumber: Number(d.session_number || 1),
    openedAt: d.opened_at,
    closedAt: d.closed_at,
    status: d.status,
    openingCash: Number(d.opening_cash || 0),
    cashSales: Number(d.cash_sales || 0),
    cashReturns: Number(d.cash_returns || 0),
    cashDebtPayments: Number(d.cash_customer_debt_payments || 0),
    cashSupplierPayments: Number(d.cash_supplier_payments || 0),
    cashExpenses: Number(d.cash_expenses || 0),
    cashWithdrawals: Number(d.cash_withdrawals || 0),
    cashEmployeePayments: Number(d.cash_employee_payments || 0),
    expectedCash: Number(d.expected_cash || 0),
    actualCash: d.actual_cash !== null && d.actual_cash !== undefined ? Number(d.actual_cash) : null,
    difference: d.difference !== null && d.difference !== undefined ? Number(d.difference) : null,
    walletTotal: Number(d.wallet_total || 0),
    instapayTotal: Number(d.instapay_total || 0),
    closingNotes: d.closing_notes || '',
    openedByName: d.opened_by_name || undefined,
    closedByName: d.closed_by_name || undefined,
    reopenedAt: d.reopened_at,
    reopenedBy: d.reopened_by_name || d.reopened_by,
  }));

  const auditLogs: AuditLog[] = (logsRes.data || []).map((l: any) => ({
    id: l.id,
    action: l.action,
    tableName: l.table_name,
    details: (l.new_data && l.new_data.details) || `${l.action} on ${l.table_name}`,
    changedBy: l.changed_by || null,
    actorName: l.actor_name || undefined,
    actorRole: l.actor_role || undefined,
    createdAt: l.created_at,
  }));

  const onlineOrders: OnlineOrder[] = (onlineOrdersRes.data || []).map((o: any) => ({
    id: o.id,
    orderNumber: o.order_number,
    customerName: o.customer_name,
    customerPhone: o.customer_phone,
    governorateId: o.governorate_id,
    governorateName: o.governorate_name,
    customerAddress: o.customer_address,
    notes: o.notes || '',
    paymentMethod: 'cod',
    status: o.status || 'new',
    itemsCount: Number(o.items_count || 0),
    totalPieces: Number(o.total_pieces || 0),
    subtotal: Number(o.subtotal || 0),
    deliveryFee: Number(o.delivery_fee || 0),
    totalAmount: Number(o.total_amount || 0),
    stockDeducted: Boolean(o.stock_deducted),
    confirmedAt: o.confirmed_at || null,
    shippedAt: o.shipped_at || null,
    deliveredAt: o.delivered_at || null,
    cancelledAt: o.cancelled_at || null,
    cancelledReason: o.cancelled_reason || null,
    shippingCompany: o.shipping_company || '',
    createdAt: o.created_at,
    items: (o.online_order_items || []).map((it: any) => ({
      id: it.id,
      productId: it.product_id,
      productName: it.product_name,
      quantity: Number(it.quantity || 0),
      unitPrice: Number(it.unit_price || 0),
      lineTotal: Number(it.line_total || 0),
    })),
  }));

  const stockMovements: StockMovement[] = (stockMovementsRes.data || []).map((m: any) => ({
    id: m.id,
    productId: m.product_id,
    createdAt: m.created_at,
    movementType: normalizeMovementType(m.movement_type),
    quantityDelta: Number(m.quantity_delta || 0),
    unitCost:
      canSeeCostProfit && m.unit_cost !== null && m.unit_cost !== undefined
        ? Number(m.unit_cost)
        : null,
    referenceType: m.reference_type || (m.order_id ? 'online_order' : null),
    referenceId: m.reference_id || m.order_id || null,
    balanceAfter: Number(m.balance_after ?? m.stock_after ?? 0),
    note: m.note || '',
    createdBy: m.created_by || null,
  }));

  const employees: Employee[] = (employeesRes.data || []).map((e: any) => ({
    id: e.id,
    name: e.name,
    phone: e.phone || '',
    role: e.role || 'موظف',
    salary: Number(e.salary || 0),
    startDate: e.start_date || String(e.created_at).slice(0, 10),
    paydayDay: Number(e.payday_day || 1),
    active: e.active !== false,
    note: e.note || '',
    createdAt: e.created_at,
    deletedAt: e.deleted_at || null,
  }));

  const employeeTransactions: EmployeeTransaction[] = (employeeTxRes.data || []).map((t: any) => ({
    id: t.id,
    employeeId: t.employee_id,
    date: t.date || String(t.created_at).slice(0, 10),
    type: t.type,
    amount: Number(t.amount || 0),
    note: t.note || '',
    createdBy: t.created_by || null,
    createdByName: t.created_by_name || undefined,
    createdAt: t.created_at,
  }));

  const expenseCategories: ExpenseCategory[] =
    (expenseCatsRes.data || []).length > 0
      ? (expenseCatsRes.data || []).map((c: any) => ({
        id: c.id,
        name: c.name,
        costType: c.cost_type === 'fixed' ? 'fixed' : 'variable',
        isActive: c.is_active !== false,
        sortOrder: Number(c.sort_order || 100),
      }))
      : DEFAULT_EXPENSE_CATEGORIES.map((c, idx) => ({ ...c, id: `default-exp-cat-${idx + 1}` }));

  const recurringExpenseTemplates: RecurringExpenseTemplate[] = (recurringTplRes.data || []).map(
    (t: any) => ({
      id: t.id,
      categoryId: t.category_id || null,
      categoryName: t.category_name,
      costType: t.cost_type === 'fixed' ? 'fixed' : 'variable',
      amount: Number(t.amount || 0),
      paymentMethod: t.payment_method || 'cash',
      dayOfMonth: Number(t.day_of_month || 1),
      active: t.active !== false,
      note: t.note || '',
      lastPostedMonth: t.last_posted_month || null,
      createdAt: t.created_at,
    })
  );

  const shippingSettlements: ShippingSettlement[] = (shippingSettleRes.data || []).map((s: any) => ({
    id: s.id,
    settlementDate: s.settlement_date,
    shippingCompany: s.shipping_company,
    amount: Number(s.amount || 0),
    paymentMethod: s.payment_method || 'cash',
    note: s.note || '',
    createdBy: s.created_by || null,
    createdByName: s.created_by_name || undefined,
    createdAt: s.created_at,
  }));

  const dailyCloses: DailyCloseRecord[] = (dailyClosesRes.data || []).map((d: any) => ({
    id: d.id,
    closeDate: d.close_date,
    status: d.status === 'reopened' ? 'reopened' : 'closed',
    orderCount: Number(d.order_count || 0),
    grossSales: Number(d.gross_sales || 0),
    returnsAndCancellations: Number(d.returns_and_cancellations || 0),
    shippingCashCollected: Number(d.shipping_cash_collected || 0),
    shippingSettlementsReceived: Number(d.shipping_settlements_received || 0),
    shippingSettlementsCash: Number(d.shipping_settlements_cash || 0),
    directCashCollected: Number(d.direct_cash_collected || 0),
    transfersTotal: Number(d.transfers_total || 0),
    expensesPaid: Number(d.expenses_paid || 0),
    expensesPaidCash: Number(d.expenses_paid_cash || 0),
    supplierPayments: Number(d.supplier_payments || 0),
    supplierPaymentsCash: Number(d.supplier_payments_cash || 0),
    employeeAdvances: Number(d.employee_advances || 0),
    cashReturns: Number(d.cash_returns || 0),
    expectedCash: Number(d.expected_cash || 0),
    countedCash: Number(d.counted_cash || 0),
    cashDifference: Number(d.cash_difference || 0),
    pendingCollectionsCash: Number(d.pending_collections_cash ?? d.snapshot_json?.pendingCollectionsCash ?? 0),
    pendingCollectionsWallet: Number(d.pending_collections_wallet ?? d.snapshot_json?.pendingCollectionsWallet ?? 0),
    pendingCollectionsInstapay: Number(d.pending_collections_instapay ?? d.snapshot_json?.pendingCollectionsInstapay ?? 0),
    pendingCollectionsCard: Number(d.pending_collections_card ?? d.snapshot_json?.pendingCollectionsCard ?? 0),
    note: d.note || '',
    closedAt: d.closed_at,
    closedBy: d.closed_by || null,
    closedByName: d.closed_by_name || undefined,
    reopenedAt: d.reopened_at || null,
    reopenedByName: d.reopened_by_name || null,
    reopenReason: d.reopen_reason || null,
    reopenHistory: Array.isArray(d.reopen_history) ? d.reopen_history : [],
    varianceReason: d.variance_reason || d.snapshot_json?.varianceReason || null,
    varianceConfirmed: Boolean(d.variance_confirmed ?? d.snapshot_json?.varianceConfirmed ?? false),
    varianceConfirmedBy: d.variance_confirmed_by || null,
    varianceConfirmedAt: d.variance_confirmed_at || null,
    snapshotJson: d.snapshot_json || {},
  }));

  const monthlyCloses: MonthlyCloseRecord[] = (monthlyClosesRes.data || []).map((m: any) => ({
    id: m.id,
    monthKey: m.month_key,
    status: m.status === 'reopened' ? 'reopened' : 'closed',
    grossSales: Number(m.gross_sales || 0),
    returnsAndDiscounts: Number(m.returns_and_discounts || 0),
    netRevenue: Number(m.net_revenue || 0),
    cogs: Number(m.cogs || 0),
    unknownCostProductsCount: Number(m.unknown_cost_products_count || 0),
    unknownCostUnitsCount: Number(m.unknown_cost_units_count || 0),
    grossProfit: Number(m.gross_profit || 0),
    variableCosts: Number(m.variable_costs || 0),
    damagesLossAtCost: Number(m.damages_loss_at_cost || 0),
    contributionMargin: Number(m.contribution_margin || 0),
    fixedCosts: Number(m.fixed_costs || 0),
    netProfit: Number(m.net_profit || 0),
    netProfitMarginPct: Number(m.net_profit_margin_pct || 0),
    warnings: Array.isArray(m.warnings_json) ? m.warnings_json : [],
    carryForward: m.carry_forward_json || {
      stockTotalUnits: 0,
      stockKnownCostValue: 0,
      stockUnknownCostProductsCount: 0,
      suppliersOwedTotal: 0,
      employeeAdvancesBalance: 0,
    },
    note: m.note || '',
    closedAt: m.closed_at,
    closedBy: m.closed_by || null,
    closedByName: m.closed_by_name || undefined,
    reopenedAt: m.reopened_at || null,
    reopenedByName: m.reopened_by_name || null,
    reopenReason: m.reopen_reason || null,
    reopenHistory: Array.isArray(m.reopen_history) ? m.reopen_history : [],
    snapshotJson: m.snapshot_json || {},
  }));

  const monthlySalaryRuns: MonthlySalaryRun[] = (salaryRunsRes.data || []).map((r: any) => ({
    id: r.id,
    monthKey: r.month_key,
    status: r.status === 'approved' ? 'approved' : 'pending',
    totalGrossSalary: Number(r.total_gross_salary || 0),
    totalAdvances: Number(r.total_advances || 0),
    totalAlreadyPaid: Number(r.total_already_paid || 0),
    totalNetPayable: Number(r.total_net_payable || 0),
    includedCount: Number(r.included_count || 0),
    alreadyPaidCount: Number(r.already_paid_count || 0),
    expenseId: r.expense_id || null,
    approvedAt: r.approved_at || null,
    approvedBy: r.approved_by || null,
    approvedByName: r.approved_by_name || null,
    items: (r.monthly_salary_run_items || [])
      .map((it: any) => {
        const computed = Number(it.computed_net || 0);
        const settlementStatus =
          it.settlement_status === 'overpaid' || it.settlement_status === 'settled' || it.settlement_status === 'payable'
            ? it.settlement_status
            : computed < 0
              ? 'overpaid'
              : computed === 0
                ? 'settled'
                : 'payable';
        return {
          id: it.id,
          employeeId: it.employee_id,
          employeeName: it.employee_name,
          monthlySalary: Number(it.monthly_salary || 0),
          advancesAmount: Number(it.advances_amount || 0),
          computedNet: computed,
          approvedNet: Number(it.approved_net || 0),
          alreadyPaid: Boolean(it.already_paid),
          alreadyPaidAmount: Number(it.already_paid_amount || 0),
          settlementStatus,
          note: it.note || '',
        };
      })
      .sort((a: { employeeName: string }, b: { employeeName: string }) =>
        a.employeeName.localeCompare(b.employeeName, 'ar')
      ),
  }));

  const closingAdjustments: ClosingAdjustment[] = (closingAdjRes.data || []).map((a: any) => ({
    id: a.id,
    adjustmentDate: a.adjustment_date,
    referenceCloseDate: a.reference_close_date || null,
    referenceMonth: a.reference_month || null,
    targetType: a.target_type || 'other',
    amountDelta: Number(a.amount_delta || 0),
    affectsCash: a.affects_cash !== false,
    note: a.note || '',
    createdBy: a.created_by || null,
    createdByName: a.created_by_name || undefined,
    createdAt: a.created_at,
  }));

  const categories: Category[] = (categoriesRes.data || []).map((c: any) => ({
    id: c.id,
    name: c.name,
    parentId: c.parent_id ?? null,
    sortOrder: Number.isFinite(Number(c.sort_order)) ? Number(c.sort_order) : 100,
  }));

  const deliveryOrders: DeliveryOrder[] = ignoreMissingDeliveryOrders
    ? []
    : (deliveryOrdersRes.data || []).map((d: any) => ({
        id: d.id,
        invoiceId: d.invoice_id,
        customerId: d.customer_id,
        customerName: d.customer_name || '',
        customerPhone: d.customer_phone || '',
        customerAddress: d.customer_address || '',
        notes: d.notes || '',
        kitchenNote: d.kitchen_note || '',
        promisedTime: typeof d.promised_time === 'string' ? d.promised_time.slice(0, 5) : '',
        driverName: d.driver_name || '',
        paymentMode: (d.payment_mode === 'now' ? 'now' : 'on_delivery') as DeliveryPaymentMode,
        status: (d.status || 'received') as DeliveryStatus,
        receivedAt: d.received_at || d.created_at,
        readyAt: d.ready_at || null,
        dispatchedAt: d.dispatched_at || null,
        deliveredAt: d.delivered_at || null,
        cancelledAt: d.cancelled_at || null,
        cancelledReason: d.cancelled_reason || null,
        createdBy: d.created_by || null,
        createdAt: d.created_at,
        updatedAt: d.updated_at || d.created_at,
      }));

  const deliveryOrderEvents: DeliveryOrderEvent[] = ignoreMissingDeliveryEvents
    ? []
    : (deliveryOrderEventsRes.data || []).map((ev: any) => ({
        id: ev.id,
        deliveryId: ev.delivery_id,
        fromStatus: (ev.from_status || null) as DeliveryStatus | null,
        toStatus: (ev.to_status || 'received') as DeliveryStatus,
        note: ev.note || null,
        changedBy: ev.changed_by || null,
        createdAt: ev.created_at,
      }));

  const invoicePayments: InvoicePayment[] = ignoreMissingInvoicePayments
    ? []
    : (invoicePaymentsRes.data || []).map((ip: any) => ({
        id: ip.id,
        invoiceId: ip.invoice_id,
        customerId: ip.customer_id || null,
        amount: Number(ip.amount || 0),
        method: (ip.method === 'wallet' || ip.method === 'instapay' || ip.method === 'card'
          ? ip.method
          : 'cash') as DeliveryCollectMethod,
        businessDate: String(ip.business_date || '').slice(0, 10),
        drawerSessionId: ip.drawer_session_id || null,
        walletId: ip.wallet_id || null,
        notes: ip.notes || '',
        createdBy: ip.created_by || null,
        createdAt: ip.created_at,
      }));

  return {
    payload: {
      shopId,
      shopName,
      shopAddress,
      shopLogoUrl,
      businessType,
      shopTimezone,
      closingVarianceThreshold,
      ownerName,
      currentUserName,
      userRole,
      isPlatformAdmin: Boolean(profile.is_platform_admin),
      permissions,
      sessionTimeoutMinutes,
      products,
      categories,
      preparations,
      customers,
      customerPayments: (customerPaymentsRes.data || []).map((cp: any) => ({
        id: cp.id,
        customerId: cp.customer_id || null,
        amount: Math.abs(Number(cp.amount || 0)),
        paymentMethod: (cp.payment_method === 'wallet' || cp.payment_method === 'instapay'
          ? cp.payment_method
          : 'cash') as 'cash' | 'wallet' | 'instapay',
        referenceId: cp.reference_id || null,
        createdAt: cp.created_at,
      })),
      suppliers,
      supplierPayments,
      damagedItems,
      salesInvoices,
      salesReturns,
      purchaseInvoices,
      expenses,
      shopOwners,
      shopWallets,
      ownerWithdrawals,
      physicalCounts,
      drawerSessions,
      auditLogs,
      onlineOrders,
      deliveryOrders,
      deliveryOrderEvents,
      invoicePayments,
      stockMovements,
      employees,
      employeeTransactions,
      expenseCategories,
      recurringExpenseTemplates,
      shippingSettlements,
      dailyCloses,
      monthlyCloses,
      monthlySalaryRuns,
      closingAdjustments,
    },
  };
}

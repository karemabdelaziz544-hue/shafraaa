
'use client';

import React, { createContext, useContext, useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import {
  calculateInvoiceLine,
  calculateInvoiceTotals,
  calculateDrawerExpectedCash,
  computeDrawerSessionTotals,
  computePurchaseInvoiceSettlement,
  checkCustomerCreditLimit,
  validateSaleReturnRequest,
  determineInvoiceReturnStatus,
  calculateReturnFinancialAdjustments,
  computeNextLocalSalesInvoiceNumber,
  detectStocktakeBalanceDrift,
  type StocktakeDriftItem,
} from '@/lib/calculations';
import { generateUniqueBarcode } from '@/lib/barcode-generator';
import { createClient } from '@/lib/supabase/client';
import { useToast } from '@/components/motion/toast-provider';
import {
  assertSupabaseOk,
  generateUuid,
  loadShopDataFromSupabase,
  uploadInvoicePhotoToStorage,
  uploadShopLogoToStorage,
} from '@/lib/supabase/shop-sync';
import { SHOP_LOGO_BUCKET, validateShopLogoFile } from '@/lib/shop-logo';
import {
  clearAllShopSnapshots,
  patchShopSnapshot,
  readShopSnapshot,
  writeShopSnapshot,
} from '@/lib/tenant-snapshot';
import {
  getDefaultHomeRoute,
  hasPermission,
  normalizeRoleKey,
  resolveEffectivePermissions,
  sanitizeExportDataByPermission,
  type PermissionKey,
  type RoleKey,
} from '@/lib/rbac';
import { isSessionTimedOut } from '@/lib/auth-security';
import { localizeAuthAndValidationError } from '@/lib/error-messages';
import type { StockMovement, StockMovementType, StockReferenceType } from '@/lib/stock-ledger';
import type { Employee, EmployeeTransaction, EmployeeTransactionType } from '@/lib/payroll';
import {
  canDeactivateOwner,
  canDeleteOwner,
  getDefaultActiveOwner,
  type ShopOwner,
} from '@/lib/owners';
import {
  buildWalletBreakdown,
  getActiveWallets,
  type ShopWallet,
  type WalletBreakdownRow,
} from '@/lib/wallets';
import { validatePhone } from '@/lib/validation';
export type { ShopWallet, WalletBreakdownRow };
import {
  validateDeliveryOrderInput,
  validateDeliveryTransition,
  validateDeliveryTime,
  validateKitchenNote,
  type DeliveryOrder,
  type DeliveryOrderEvent,
  type DeliveryStatus,
  type DeliveryPaymentMode,
  type DeliveryCollectMethod,
  type InvoicePayment,
} from '@/lib/delivery';
export type {
  DeliveryOrder,
  DeliveryOrderEvent,
  DeliveryStatus,
  DeliveryPaymentMode,
  DeliveryCollectMethod,
  InvoicePayment,
};
import {
  DEFAULT_SHOP_TIMEZONE,
  getShopCurrentMonthKey,
  getShopTodayDateKey,
  shiftShopDateKey,
  toShopDateKey,
} from '@/lib/timezone';
import {
  DEFAULT_EXPENSE_CATEGORIES,
  DEFAULT_CLOSING_VARIANCE_THRESHOLD,
  applySalaryRunApprovalToLocalState,
  checkDateLockStatus,
  computeDailyClosePreview,
  computeMonthlyClosePreview,
  evaluateClosingVarianceGate,
  getTodayDateKey,
  resolveDailyDrawerRollover,
  round2,
  type ExpenseCategory,
  type ExpenseCostType,
  type RecurringExpenseTemplate,
  type ShippingSettlement,
  type DailyCloseRecord,
  type MonthlyCloseRecord,
  type MonthlySalaryRun,
  type MonthlySalaryRunItem,
  type SalaryRunOverrideInput,
  type ClosingAdjustment,
} from '@/lib/closing';

export type { StockMovement, StockMovementType, StockReferenceType } from '@/lib/stock-ledger';
export type { Employee, EmployeeTransaction, EmployeeTransactionType } from '@/lib/payroll';
export type { ShopOwner } from '@/lib/owners';
export type {
  ExpenseCategory,
  ExpenseCostType,
  RecurringExpenseTemplate,
  ShippingSettlement,
  DailyCloseRecord,
  MonthlyCloseRecord,
  MonthlySalaryRun,
  MonthlySalaryRunItem,
  SalaryRunSettlementStatus,
  SalaryRunOverrideInput,
  ClosingAdjustment,
} from '@/lib/closing';

import {
  DEFAULT_BUSINESS_TYPE,
  getBusinessFeatures,
  normalizeBusinessType,
  type BusinessFeatures,
  type BusinessType,
} from '@/lib/business-types';
import {
  checkCategoryMoveValidity,
  getCategoryDeleteBlockReason,
  getCategoryPath as computeCategoryPath,
  getCategorySubtreeIds as computeCategorySubtreeIds,
  hasDuplicateSiblingName,
  sortCategories,
  type Category,
} from '@/lib/categories-tree';
export type { Category };

export interface Preparation {
  id: string;
  name: string;
  priceDelta: number;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  deletedAt?: string | null;
}

export interface Product {
  id: string;
  name: string;
  barcode: string;
  categoryId: string | null;
  category: string;
  preparationIds: string[];
  costPrice: number;
  extraCost: number;
  salePrice: number;
  openingStock: number;
  currentStock: number;
  minStockAlert: number;
  unit: string;
  createdAt: string;
  deletedAt?: string | null;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  creditLimit: number;
  currentBalance: number; // دين على العميل
  notes?: string;
  createdAt: string;
  deletedAt?: string | null;
}

export interface Supplier {
  id: string;
  name: string;
  company?: string;
  phone: string;
  owedBalance: number; // مستحق للمورد
  notes?: string;
  createdAt: string;
  deletedAt?: string | null;
}

export interface SupplierPayment {
  id: string;
  supplierId: string;
  supplierName: string;
  amount: number;
  paymentMethod: 'cash' | 'wallet' | 'instapay' | 'bank' | 'credit';
  walletId?: string | null;
  paymentDate: string; // YYYY-MM-DD
  notes?: string;
  drawerSessionId?: string | null;
  createdBy?: string | null;
  createdByName?: string;
  createdAt: string;
}

export interface DamagedItem {
  id: string;
  productId?: string | null;
  productName: string;
  quantity: number;
  unitCost: number;
  totalLoss: number; // quantity * unitCost
  reason: string;
  notes?: string;
  date: string; // YYYY-MM-DD
  createdBy?: string | null;
  createdByName?: string;
  createdAt: string;
}

export interface SaleInvoiceItem {
  id: string;
  productId: string;
  productName: string;
  barcode: string;
  preparationId?: string | null;
  preparationName?: string | null;
  preparationPrice?: number;
  quantity: number;
  returnedQuantity?: number;
  unitCost: number;
  unitPrice: number;
  discount: number;
  lineTotal: number;
  lineCost: number;
  lineProfit: number;
}

export interface SaleReturnItem {
  id: string;
  invoiceItemId?: string | null;
  productId: string;
  productName: string;
  quantity: number;
  unitRefundPrice: number;
  unitCost: number;
  condition: 'sellable' | 'damaged';
}

export interface SaleReturn {
  id: string;
  returnNumber: string;
  invoiceId?: string | null;
  customerId?: string | null;
  refundAmount: number;
  refundMethod: 'cash' | 'wallet' | 'instapay' | 'credit';
  drawerSessionId?: string | null;
  reason: string;
  createdBy?: string | null;
  createdByName?: string;
  createdAt: string;
  items: SaleReturnItem[];
}

export interface SaleInvoice {
  id: string;
  invoiceNumber: string;
  customerId?: string | null;
  customerName: string;
  items: SaleInvoiceItem[];
  subtotal: number;
  discount: number;
  totalAmount: number;
  totalCost: number;
  grossProfit: number;
  paidAmount: number;
  remainingAmount: number;
  paymentMethod: 'cash' | 'wallet' | 'instapay' | 'credit' | 'split' | 'pending';
  walletId?: string | null;
  drawerSessionId?: string | null;
  notes?: string;
  status: 'completed' | 'returned_partial' | 'returned_full' | 'cancelled';
  createdBy?: string | null;
  createdByName?: string;
  createdAt: string;
  deletedAt?: string | null;
}

export interface PurchaseInvoiceItem {
  id: string;
  productId: string;
  productName: string;
  quantity: number;
  unitCost: number;
  lineTotal: number;
}

export interface PurchaseInvoice {
  id: string;
  invoiceNumber: string;
  supplierId?: string | null;
  supplierName: string;
  items: PurchaseInvoiceItem[];
  totalAmount: number;
  paidAmount: number;
  remainingAmount: number;
  paymentMethod: 'cash' | 'wallet' | 'instapay' | 'credit' | 'bank';
  drawerSessionId?: string | null;
  notes?: string;
  invoicePhotoUrl?: string | null;
  createdBy?: string | null;
  createdByName?: string;
  createdAt: string;
  deletedAt?: string | null;
}

export interface Expense {
  id: string;
  type: 'fixed' | 'variable';
  category: string;
  amount: number;
  paymentMethod: 'cash' | 'wallet' | 'instapay' | 'bank' | 'non_cash';
  isCash?: boolean;
  date: string;
  notes?: string;
  drawerSessionId?: string | null;
  createdBy?: string | null;
  createdByName?: string;
  createdAt: string;
  deletedAt?: string | null;
  salaryRunId?: string | null;
  salaryRunMonth?: string | null;
}

export interface OwnerWithdrawal {
  id: string;
  ownerId: string;
  ownerName: string;
  amount: number;
  paymentMethod: 'cash' | 'wallet' | 'instapay';
  date: string;
  reason: string;
  drawerSessionId?: string | null;
  createdBy?: string | null;
  createdAt: string;
  deletedAt?: string | null;
}

export interface PhysicalCountItem {
  id: string;
  productId: string;
  productName: string;
  systemStock: number;
  countedStock: number;
  variance: number;
  unitCost: number;
  varianceCost: number;
}

export interface PhysicalCount {
  id: string;
  countNumber: number;
  countDate: string;
  status: 'draft' | 'approved' | 'rejected';
  items: PhysicalCountItem[];
  totalVarianceCost: number;
  notes?: string;
  approvedAt?: string | null;
  approvedBy?: string | null;
  createdAt: string;
}

export interface DrawerSession {
  id: string;
  sessionNumber: number;
  openedAt: string;
  closedAt?: string | null;
  status: 'open' | 'closed';
  openingCash: number;
  cashSales: number;
  cashReturns: number;
  cashDebtPayments: number;
  cashSupplierPayments: number;
  cashExpenses: number;
  cashWithdrawals: number;
  cashEmployeePayments?: number;
  expectedCash: number;
  actualCash?: number | null;
  difference?: number | null;
  walletTotal: number;
  walletBreakdown?: WalletBreakdownRow[];
  instapayTotal: number;
  closingNotes?: string;
  openedByName?: string;
  closedByName?: string;
  reopenedAt?: string | null;
  reopenedBy?: string | null;
}

export interface AuditLog {
  id: string;
  action: string;
  tableName: string;
  details: string;
  changedBy?: string | null;
  actorName?: string;
  actorRole?: string;
  createdAt: string;
}

export type OnlineOrderStatus = 'new' | 'confirmed' | 'shipped' | 'delivered' | 'cancelled';

export interface OnlineOrderItem {
  id: string;
  productId: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface OnlineOrder {
  id: string;
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  governorateId: string;
  governorateName: string;
  customerAddress: string;
  notes?: string;
  paymentMethod: 'cod';
  status: OnlineOrderStatus;
  itemsCount: number;
  totalPieces: number;
  subtotal: number;
  deliveryFee: number;
  totalAmount: number;
  stockDeducted: boolean;
  confirmedAt?: string | null;
  shippedAt?: string | null;
  deliveredAt?: string | null;
  cancelledAt?: string | null;
  cancelledReason?: string | null;
  shippingCompany?: string;
  createdAt: string;
  items: OnlineOrderItem[];
}

export interface ActionResult {
  ok: boolean;
  error?: string;
}

export interface EditSaleInvoiceLineInput {
  id?: string | null;
  productId: string;
  quantity: number;
  unitPrice: number;
  preparationId?: string | null;
}

interface ShopContextType {
  shopId: string | null;
  userId: string | null;
  shopName: string;
  shopAddress: string;
  shopLogoUrl: string | null;
  businessType: BusinessType;
  features: BusinessFeatures;
  shopTimezone: string;
  closingVarianceThreshold: number;
  updateClosingVarianceThreshold: (threshold: number) => Promise<ActionResult>;
  ownerName: string;
  currentUserName: string;
  userEmail: string | null;
  userRole: RoleKey;
  isPlatformAdmin?: boolean;
  permissions: Record<PermissionKey, boolean>;
  can: (permission: PermissionKey) => boolean;
  sessionTimeoutMinutes: number;
  updateSessionTimeout: (minutes: number) => Promise<ActionResult>;
  updateShopName: (newName: string) => Promise<ActionResult>;
  updateShopAddress: (newAddress: string) => Promise<ActionResult>;
  uploadShopLogo: (file: File) => Promise<ActionResult>;
  removeShopLogo: () => Promise<ActionResult>;
  updateBusinessType: (type: BusinessType) => Promise<ActionResult>;
  completeFastLogin: (payload: {
    user: { id: string; email?: string | null };
    session?: { access_token: string; refresh_token: string } | null;
    bootstrap: {
      shopId: string;
      shopName: string;
      shopAddress?: string;
      shopLogoUrl?: string | null;
      businessType?: BusinessType;
      ownerName: string;
      fullName: string;
      role: RoleKey;
      isPlatformAdmin?: boolean;
      sessionTimeoutMinutes: number;
      permissions: Record<PermissionKey, boolean>;
    };
  }) => Promise<void>;
  isSupabaseConfigured: boolean;
  cloudStatus: 'connected' | 'error' | 'offline';
  cloudError: string | null;
  syncError: string | null;
  clearSyncError: () => void;
  closedTodayPrompt: { closeDate: string; message: string } | null;
  dismissClosedTodayPrompt: () => void;
  isSaving: boolean;
  isInitialLoading: boolean;
  isAuthChecking: boolean;
  isAuthenticated: boolean;
  refreshFromCloud: () => Promise<boolean>;
  signOut: (reason?: string) => Promise<void>;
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
  activeDrawer: DrawerSession | null;
  liveExpectedCash: number;
  auditLogs: AuditLog[];
  onlineOrders: OnlineOrder[];
  newOnlineOrdersCount: number;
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
  updateOnlineOrderStatus: (
    orderId: string,
    newStatus: Exclude<OnlineOrderStatus, 'new'>
  ) => Promise<ActionResult>;
  updateOnlineOrderShippingCompany: (
    orderId: string,
    shippingCompany: string
  ) => Promise<ActionResult>;

  // Actions
  addCategory: (input: {
    name: string;
    parentId?: string | null;
    sortOrder?: number;
  }) => Promise<ActionResult & { category?: Category }>;
  updateCategory: (
    id: string,
    updates: { name?: string; parentId?: string | null; sortOrder?: number }
  ) => Promise<ActionResult>;
  deleteCategory: (id: string) => Promise<ActionResult>;
  getCategoryPath: (id: string | null | undefined) => string;
  getCategorySubtreeIds: (id: string | null | undefined) => string[];

  addProduct: (
    product: Omit<Product, 'id' | 'createdAt' | 'currentStock' | 'preparationIds'> & {
      preparationIds?: string[];
    }
  ) => Promise<ActionResult>;
  updateProduct: (id: string, updates: Partial<Product>) => Promise<ActionResult>;
  addPreparation: (input: {
    name: string;
    priceDelta?: number;
    sortOrder?: number;
    isActive?: boolean;
  }) => Promise<ActionResult & { preparation?: Preparation }>;
  updatePreparation: (
    id: string,
    updates: { name?: string; priceDelta?: number; sortOrder?: number; isActive?: boolean }
  ) => Promise<ActionResult>;
  deletePreparation: (id: string) => Promise<ActionResult>;
  setProductPreparations: (productId: string, ids: string[]) => Promise<ActionResult>;
  getProductPreparations: (product: Product | null | undefined) => Preparation[];
  adjustProductStock: (data: {
    productId: string;
    quantityDelta: number;
    note: string;
    movementType?: StockMovementType;
    unitCost?: number | null;
  }) => Promise<ActionResult>;
  deleteProduct: (id: string) => Promise<ActionResult>;

  addCustomer: (
    customer: Omit<Customer, 'id' | 'createdAt' | 'currentBalance'> & { initialBalance?: number }
  ) => Promise<ActionResult & { customer?: Customer }>;
  updateCustomer: (id: string, updates: Partial<Customer>) => Promise<ActionResult>;
  addCustomerPayment: (
    customerId: string,
    amount: number,
    method: 'cash' | 'wallet' | 'instapay',
    notes?: string
  ) => Promise<ActionResult>;

  addSupplier: (
    supplier: Omit<Supplier, 'id' | 'createdAt' | 'owedBalance'> & { initialBalance?: number }
  ) => Promise<ActionResult & { supplier?: Supplier }>;
  updateSupplier: (id: string, updates: Partial<Supplier>) => Promise<ActionResult>;
  addSupplierPayment: (
    supplierIdOrData:
      | string
      | {
        supplierId: string;
        amount: number;
        method: 'cash' | 'wallet' | 'instapay' | 'bank';
        date?: string;
        notes?: string;
        walletId?: string | null;
      },
    amount?: number,
    method?: 'cash' | 'wallet' | 'instapay' | 'bank',
    notes?: string
  ) => Promise<ActionResult>;

  createSaleInvoice: (data: {
    customerId?: string | null;
    customerName?: string;
    items: Array<{
      productId: string;
      preparationId?: string | null;
      quantity: number;
      unitPrice?: number;
      discount?: number;
    }>;
    overallDiscount?: number;
    paymentMethod: 'cash' | 'wallet' | 'instapay' | 'credit' | 'split' | 'pending';
    walletId?: string | null;
    paidAmount: number;
    notes?: string;
  }) => Promise<{ ok: boolean; invoice: SaleInvoice | null; warning?: string; error?: string }>;

  createSaleReturn: (data: {
    invoiceId: string;
    invoiceItemId: string;
    productId: string;
    quantity: number;
    refundAmount: number;
    refundMethod: 'cash' | 'wallet' | 'instapay' | 'credit';
    isSellable: boolean;
    reason: string;
  }) => Promise<ActionResult>;

  cancelSaleInvoice: (invoiceId: string, reason: string) => Promise<ActionResult>;
  editSaleInvoice: (
    invoiceId: string,
    reason: string,
    lines: EditSaleInvoiceLineInput[]
  ) => Promise<ActionResult & { overpaidAmount?: number }>;

  createDeliveryOrder: (input: {
    invoiceId: string;
    customerId: string;
    name: string;
    phone: string;
    address: string;
    notes?: string;
    kitchenNote?: string;
    promisedTime?: string;
    paymentMode: DeliveryPaymentMode;
    driverName?: string;
  }) => Promise<ActionResult & { deliveryId?: string }>;

  updateDeliveryStatus: (
    deliveryId: string,
    status: DeliveryStatus,
    note?: string
  ) => Promise<ActionResult>;

  collectInvoicePayment: (input: {
    invoiceId: string;
    amount: number;
    method: DeliveryCollectMethod;
    walletId?: string | null;
    notes?: string;
  }) => Promise<ActionResult & { businessDate?: string; drawerSessionId?: string | null }>;

  createPurchaseInvoice: (data: {
    supplierId?: string | null;
    supplierName: string;
    items: Array<{
      productId?: string;
      productName?: string;
      isNew?: boolean;
      quantity: number;
      unitCost: number;
      salePrice?: number;
    }>;
    paymentMethod: 'cash' | 'wallet' | 'instapay' | 'credit' | 'bank';
    paidAmount: number;
    invoicePhotoUrl?: string | null;
    notes?: string;
  }) => Promise<ActionResult>;

  addDamagedItem: (data: {
    productId?: string | null;
    productName?: string;
    quantity: number;
    unitCost?: number;
    reason: string;
    date?: string;
    notes?: string;
  }) => Promise<ActionResult>;

  addExpense: (data: Omit<Expense, 'id' | 'createdAt'>) => Promise<ActionResult>;
  updateExpense: (
    id: string,
    updates: Partial<Pick<Expense, 'type' | 'category' | 'amount' | 'paymentMethod' | 'date' | 'notes'>>
  ) => Promise<ActionResult>;
  addExpenseCategory: (data: { name: string; costType: ExpenseCostType }) => Promise<ActionResult>;
  updateExpenseCategory: (
    id: string,
    updates: Partial<Pick<ExpenseCategory, 'name' | 'costType' | 'isActive'>>
  ) => Promise<ActionResult>;
  deleteExpenseCategory: (id: string) => Promise<ActionResult>;
  addRecurringExpenseTemplate: (
    data: Omit<RecurringExpenseTemplate, 'id' | 'createdAt' | 'lastPostedMonth'>
  ) => Promise<ActionResult>;
  updateRecurringExpenseTemplate: (
    id: string,
    updates: Partial<RecurringExpenseTemplate>
  ) => Promise<ActionResult>;
  deleteRecurringExpenseTemplate: (id: string) => Promise<ActionResult>;
  postDueRecurringExpenses: () => Promise<ActionResult & { postedCount?: number }>;

  addShippingSettlement: (data: {
    settlementDate: string;
    shippingCompany: string;
    amount: number;
    paymentMethod: 'cash' | 'wallet' | 'instapay' | 'bank';
    note?: string;
  }) => Promise<ActionResult>;
  closeDay: (data: {
    closeDate: string;
    countedCash: number;
    note?: string;
    varianceReason?: string;
    varianceConfirmed?: boolean;
  }) => Promise<ActionResult>;
  reopenClosedDay: (data: { closeDate: string; reason: string }) => Promise<ActionResult>;
  addClosingAdjustment: (data: {
    referenceCloseDate?: string | null;
    referenceMonth?: string | null;
    targetType: ClosingAdjustment['targetType'];
    amountDelta: number;
    affectsCash?: boolean;
    note: string;
  }) => Promise<ActionResult>;
  closeMonth: (data: { monthKey: string; note?: string }) => Promise<ActionResult>;
  reopenClosedMonth: (data: { monthKey: string; reason: string }) => Promise<ActionResult>;
  approveMonthlySalaryRun: (data: {
    monthKey: string;
    items: SalaryRunOverrideInput[];
  }) => Promise<ActionResult>;
  isDateLocked: (dateStr: string) => { locked: boolean; scope?: 'daily' | 'monthly'; reason?: string };

  addShopOwner: (data: { name: string }) => Promise<ActionResult & { owner?: ShopOwner }>;
  updateShopOwner: (id: string, updates: { name?: string; isActive?: boolean }) => Promise<ActionResult>;
  deleteShopOwner: (id: string) => Promise<ActionResult>;
  addShopWallet: (data: { name: string; phone?: string }) => Promise<ActionResult & { wallet?: ShopWallet }>;
  updateShopWallet: (
    id: string,
    updates: { name?: string; phone?: string | null; isActive?: boolean }
  ) => Promise<ActionResult>;
  deactivateShopWallet: (id: string) => Promise<ActionResult>;
  addOwnerWithdrawal: (
    data: Omit<OwnerWithdrawal, 'id' | 'createdAt' | 'ownerName' | 'ownerId'> & { ownerId?: string }
  ) => Promise<ActionResult>;
  updateOwnerWithdrawal: (
    id: string,
    updates: Partial<Pick<OwnerWithdrawal, 'ownerId' | 'amount' | 'paymentMethod' | 'date' | 'reason'>>
  ) => Promise<ActionResult>;
  deleteOwnerWithdrawal: (id: string) => Promise<ActionResult>;

  addEmployee: (data: Omit<Employee, 'id' | 'createdAt' | 'deletedAt'>) => Promise<ActionResult & { employee?: Employee }>;
  updateEmployee: (id: string, updates: Partial<Employee>) => Promise<ActionResult>;
  deleteEmployee: (id: string) => Promise<ActionResult>;
  addEmployeeTransaction: (data: {
    employeeId: string;
    date: string;
    type: EmployeeTransactionType;
    amount: number;
    note?: string;
  }) => Promise<ActionResult>;
  deleteEmployeeTransaction: (id: string) => Promise<ActionResult>;

  savePhysicalCountDraft: (
    items: Array<{ productId: string; countedStock: number }>,
    notes?: string
  ) => Promise<ActionResult & { countId?: string }>;
  approvePhysicalCount: (
    countId: string
  ) => Promise<ActionResult & { driftedItems?: StocktakeDriftItem[] }>;

  openNewDrawerSession: (openingCash: number) => Promise<ActionResult>;
  closeDrawerSession: (
    actualCash: number,
    closingNotes?: string,
    opts?: { varianceConfirmed?: boolean; varianceReason?: string }
  ) => Promise<ActionResult>;
  reopenDrawerSession: (sessionId?: string, openingCashOverride?: number) => Promise<ActionResult>;

  importDataFromExcel: (
    type: string,
    data: any[],
    meta?: {
      fileName?: string;
      sheetName?: string;
      previewSkippedCount?: number;
      previewSkippedReasons?: string[];
    }
  ) => Promise<
    ActionResult & { importedCount?: number; skippedCount?: number; skippedReasons?: string[] }
  >;
  exportDatabaseJSON: () => string;
  restoreDatabaseJSON: (json: string) => boolean;
  resetToSampleData: () => void;
}

const STORAGE_KEY = 'shafraaa_store_v1';

const defaultDrawer: DrawerSession = {
  id: 'drawer-default-1',
  sessionNumber: 1,
  openedAt: new Date().toISOString(),
  status: 'open',
  openingCash: 500,
  cashSales: 0,
  cashReturns: 0,
  cashDebtPayments: 0,
  cashSupplierPayments: 0,
  cashExpenses: 0,
  cashWithdrawals: 0,
  expectedCash: 500,
  actualCash: null,
  difference: null,
  walletTotal: 0,
  instapayTotal: 0,
};

const defaultCategories: Category[] = [
  { id: 'cat-general', name: 'عام', parentId: null, sortOrder: 10 },
  { id: 'cat-cables', name: 'كابلات', parentId: null, sortOrder: 20 },
  { id: 'cat-accessories', name: 'إكسسوارات', parentId: null, sortOrder: 30 },
  { id: 'cat-keychains', name: 'ميداليات', parentId: null, sortOrder: 40 },
];

const defaultProducts: Product[] = [
  {
    id: 'prod-1',
    name: 'شاحن سامسونج أصلي 25W سريع',
    barcode: '6221001001',
    categoryId: 'cat-general',
    category: 'عام',
    preparationIds: [],
    costPrice: 180,
    extraCost: 5,
    salePrice: 260,
    openingStock: 25,
    currentStock: 22,
    minStockAlert: 5,
    unit: 'قطعة',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'prod-2',
    name: 'سماعة بلوتوث لاسلكية Pro',
    barcode: '6221001002',
    categoryId: 'cat-general',
    category: 'عام',
    preparationIds: [],
    costPrice: 120,
    extraCost: 0,
    salePrice: 195,
    openingStock: 15,
    currentStock: 14,
    minStockAlert: 4,
    unit: 'قطعة',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'prod-3',
    name: 'كابل شحن تايب سي قماش مصفح 1.2M',
    barcode: '6221001003',
    categoryId: 'cat-cables',
    category: 'كابلات',
    preparationIds: [],
    costPrice: 25,
    extraCost: 2,
    salePrice: 55,
    openingStock: 50,
    currentStock: 46,
    minStockAlert: 10,
    unit: 'قطعة',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'prod-4',
    name: 'جراب سيليكون شفاف مقاوم للصدمات',
    barcode: '6221001004',
    categoryId: 'cat-accessories',
    category: 'إكسسوارات',
    preparationIds: [],
    costPrice: 15,
    extraCost: 0,
    salePrice: 40,
    openingStock: 30,
    currentStock: 3,
    minStockAlert: 5,
    unit: 'قطعة',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'prod-5',
    name: 'ميدالية جلد طبيعي بشعار سيارة (تكلفة غير مسجلة)',
    barcode: '6221001005',
    categoryId: 'cat-keychains',
    category: 'ميداليات',
    preparationIds: [],
    costPrice: 0,
    extraCost: 0,
    salePrice: 85,
    openingStock: 10,
    currentStock: 8,
    minStockAlert: 3,
    unit: 'قطعة',
    createdAt: new Date().toISOString(),
  },
];

const defaultCustomers: Customer[] = [
  {
    id: 'cust-1',
    name: 'أحمد محمود (المهندس)',
    phone: '01012345678',
    creditLimit: 1500,
    currentBalance: 1650,
    notes: 'عميل دائم',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'cust-2',
    name: 'محمد عبد الله',
    phone: '01123456789',
    creditLimit: 800,
    currentBalance: 300,
    notes: '',
    createdAt: new Date().toISOString(),
  },
];

const defaultSuppliers: Supplier[] = [
  {
    id: 'supp-1',
    name: 'شركة النور للإلكترونيات والتوريد',
    company: 'النور تيك',
    phone: '01223344556',
    owedBalance: 4200,
    notes: 'مستحق فاتورة شواحن',
    createdAt: new Date().toISOString(),
  },
];

const defaultSupplierPayments: SupplierPayment[] = [
  {
    id: 'spay-1',
    supplierId: 'supp-1',
    supplierName: 'شركة النور للإلكترونيات والتوريد',
    amount: 1500,
    paymentMethod: 'cash',
    paymentDate: shiftShopDateKey(getShopTodayDateKey(), -5),
    notes: 'سداد دفعة نقدية تحت حساب توريد شواحن',
    createdAt: new Date(Date.now() - 5 * 86400000).toISOString(),
  },
];

const defaultDamagedItems: DamagedItem[] = [
  {
    id: 'dmg-1',
    productId: 'prod-3',
    productName: 'كابل شحن تايب سي قماش مصفح 1.2M',
    quantity: 2,
    unitCost: 27,
    totalLoss: 54,
    reason: 'قطع داخلي في السلك أثناء التجربة',
    notes: 'هالك وتالف نهائي لا يصلح للبيع',
    date: shiftShopDateKey(getShopTodayDateKey(), -2),
    createdAt: new Date(Date.now() - 2 * 86400000).toISOString(),
  },
];

const _now = Date.now();
const _dayMs = 86400000;
const _curMonth = getShopCurrentMonthKey();

const defaultStockMovements: StockMovement[] = [
  {
    id: 'mov-1',
    productId: 'prod-1',
    createdAt: new Date(_now - 12 * _dayMs).toISOString(),
    movementType: 'adjustment',
    quantityDelta: 10,
    unitCost: 185,
    referenceType: 'opening_balance',
    referenceId: 'prod-1',
    balanceAfter: 10,
    note: 'رصيد أول المدة عند التأسيس',
    createdBy: null,
    createdByName: 'كريم',
  },
  {
    id: 'mov-2',
    productId: 'prod-1',
    createdAt: new Date(_now - 9 * _dayMs).toISOString(),
    movementType: 'purchase_in',
    quantityDelta: 25,
    unitCost: 180,
    referenceType: 'purchase_invoice',
    referenceId: 'pur-demo-1',
    balanceAfter: 35,
    note: 'فاتورة توريد #PUR-2026-00001 - شركة النور للإلكترونيات',
    createdBy: null,
    createdByName: 'كريم',
  },
  {
    id: 'mov-3',
    productId: 'prod-1',
    createdAt: new Date(_now - 7 * _dayMs).toISOString(),
    movementType: 'sale_out',
    quantityDelta: -4,
    unitCost: 185,
    referenceType: 'sales_invoice',
    referenceId: 'inv-demo-1',
    balanceAfter: 31,
    note: 'فاتورة بيع #INV-2026-00012 - عميل نقدي',
    createdBy: null,
    createdByName: 'كريم',
  },
  {
    id: 'mov-4',
    productId: 'prod-1',
    createdAt: new Date(_now - 5 * _dayMs).toISOString(),
    movementType: 'sale_out',
    quantityDelta: -3,
    unitCost: 185,
    referenceType: 'sales_invoice',
    referenceId: 'inv-demo-2',
    balanceAfter: 28,
    note: 'فاتورة بيع #INV-2026-00015 - أحمد محمود',
    createdBy: null,
    createdByName: 'كريم',
  },
  {
    id: 'mov-5',
    productId: 'prod-1',
    createdAt: new Date(_now - 4 * _dayMs).toISOString(),
    movementType: 'return_in',
    quantityDelta: 1,
    unitCost: 185,
    referenceType: 'sales_return',
    referenceId: 'ret-demo-1',
    balanceAfter: 29,
    note: 'مرتجع سليم من فاتورة #INV-2026-00015',
    createdBy: null,
    createdByName: 'كريم',
  },
  {
    id: 'mov-6',
    productId: 'prod-1',
    createdAt: new Date(_now - 2 * _dayMs).toISOString(),
    movementType: 'sale_out',
    quantityDelta: -5,
    unitCost: 185,
    referenceType: 'online_order',
    referenceId: 'ord-demo-1',
    balanceAfter: 24,
    note: 'طلب أونلاين #SHF-9A4B2C11',
    createdBy: null,
    createdByName: 'المتجر الإلكتروني',
  },
  {
    id: 'mov-7',
    productId: 'prod-1',
    createdAt: new Date(_now - 1 * _dayMs).toISOString(),
    movementType: 'damage',
    quantityDelta: -1,
    unitCost: 185,
    referenceType: 'damaged_item',
    referenceId: 'dmg-demo-1',
    balanceAfter: 23,
    note: 'تلف كابل الشاحن أثناء الفحص بالمحل',
    createdBy: null,
    createdByName: 'كريم',
  },
  {
    id: 'mov-8',
    productId: 'prod-1',
    createdAt: new Date(_now - 3600000 * 4).toISOString(),
    movementType: 'sale_out',
    quantityDelta: -1,
    unitCost: 185,
    referenceType: 'sales_invoice',
    referenceId: 'inv-demo-3',
    balanceAfter: 22,
    note: 'فاتورة بيع #INV-2026-00019 - عميل نقدي',
    createdBy: null,
    createdByName: 'كريم',
  },
  {
    id: 'mov-9',
    productId: 'prod-2',
    createdAt: new Date(_now - 8 * _dayMs).toISOString(),
    movementType: 'purchase_in',
    quantityDelta: 15,
    unitCost: 120,
    referenceType: 'purchase_invoice',
    referenceId: 'pur-demo-1',
    balanceAfter: 15,
    note: 'فاتورة توريد #PUR-2026-00001',
    createdBy: null,
    createdByName: 'كريم',
  },
  {
    id: 'mov-10',
    productId: 'prod-2',
    createdAt: new Date(_now - 3 * _dayMs).toISOString(),
    movementType: 'sale_out',
    quantityDelta: -1,
    unitCost: 120,
    referenceType: 'sales_invoice',
    referenceId: 'inv-demo-2',
    balanceAfter: 14,
    note: 'فاتورة بيع #INV-2026-00015',
    createdBy: null,
    createdByName: 'كريم',
  },
  {
    id: 'mov-11',
    productId: 'prod-3',
    createdAt: new Date(_now - 10 * _dayMs).toISOString(),
    movementType: 'purchase_in',
    quantityDelta: 50,
    unitCost: 27,
    referenceType: 'purchase_invoice',
    referenceId: 'pur-demo-1',
    balanceAfter: 50,
    note: 'فاتورة توريد #PUR-2026-00001',
    createdBy: null,
    createdByName: 'كريم',
  },
  {
    id: 'mov-12',
    productId: 'prod-3',
    createdAt: new Date(_now - 4 * _dayMs).toISOString(),
    movementType: 'sale_out',
    quantityDelta: -2,
    unitCost: 27,
    referenceType: 'sales_invoice',
    referenceId: 'inv-demo-2',
    balanceAfter: 48,
    note: 'فاتورة بيع #INV-2026-00015',
    createdBy: null,
    createdByName: 'كريم',
  },
  {
    id: 'mov-13',
    productId: 'prod-3',
    createdAt: new Date(_now - 2 * _dayMs).toISOString(),
    movementType: 'damage',
    quantityDelta: -2,
    unitCost: 27,
    referenceType: 'damaged_item',
    referenceId: 'dmg-1',
    balanceAfter: 46,
    note: 'قطع داخلي في السلك أثناء التجربة',
    createdBy: null,
    createdByName: 'كريم',
  },
  {
    id: 'mov-14',
    productId: 'prod-4',
    createdAt: new Date(_now - 11 * _dayMs).toISOString(),
    movementType: 'purchase_in',
    quantityDelta: 30,
    unitCost: 15,
    referenceType: 'purchase_invoice',
    referenceId: 'pur-demo-1',
    balanceAfter: 30,
    note: 'فاتورة توريد #PUR-2026-00001',
    createdBy: null,
    createdByName: 'كريم',
  },
  {
    id: 'mov-15',
    productId: 'prod-4',
    createdAt: new Date(_now - 3 * _dayMs).toISOString(),
    movementType: 'sale_out',
    quantityDelta: -27,
    unitCost: 15,
    referenceType: 'sales_invoice',
    referenceId: 'inv-demo-1',
    balanceAfter: 3,
    note: 'بيع جملة إكسسوارات #INV-2026-00012',
    createdBy: null,
    createdByName: 'كريم',
  },
];

const defaultEmployees: Employee[] = [
  {
    id: 'emp-1',
    name: 'محمود سعيد عبد الرحمن',
    phone: '01098765432',
    role: 'فني برمجة مفاتيح',
    salary: 7500,
    startDate: '2025-03-01',
    paydayDay: 1,
    active: true,
    note: 'فني أول لبرمجة ريموتات ومفاتيح السيارات',
    createdAt: new Date(_now - 60 * _dayMs).toISOString(),
  },
  {
    id: 'emp-2',
    name: 'يوسف طارق حسن',
    phone: '01145678901',
    role: 'كاشير ومبيعات',
    salary: 5200,
    startDate: '2025-09-15',
    paydayDay: 5,
    active: true,
    note: 'الوردية المسائية وخدمة العملاء',
    createdAt: new Date(_now - 45 * _dayMs).toISOString(),
  },
  {
    id: 'emp-3',
    name: 'عمر خالد إبراهيم',
    phone: '01287654321',
    role: 'مسؤول مخزن وتوصيل',
    salary: 4800,
    startDate: '2026-01-10',
    paydayDay: 1,
    active: true,
    note: 'استلام البضاعة وتجهيز الطلبات الأونلاين',
    createdAt: new Date(_now - 30 * _dayMs).toISOString(),
  },
];

const defaultEmployeeTransactions: EmployeeTransaction[] = [
  {
    id: 'etx-1',
    employeeId: 'emp-1',
    date: `${_curMonth}-03`,
    type: 'advance',
    amount: 1500,
    note: 'سلفة شخصية منتصف الأسبوع',
    createdBy: null,
    createdByName: 'كريم',
    createdAt: new Date(_now - 5 * _dayMs).toISOString(),
  },
  {
    id: 'etx-2',
    employeeId: 'emp-1',
    date: `${_curMonth}-04`,
    type: 'bonus',
    amount: 600,
    note: 'مكافأة إنجاز برمجة 8 ريموتات سيارات',
    createdBy: null,
    createdByName: 'كريم',
    createdAt: new Date(_now - 2 * _dayMs).toISOString(),
  },
  {
    id: 'etx-3',
    employeeId: 'emp-2',
    date: `${_curMonth}-02`,
    type: 'advance',
    amount: 1000,
    note: 'سلفة على الراتب',
    createdBy: null,
    createdByName: 'كريم',
    createdAt: new Date(_now - 4 * _dayMs).toISOString(),
  },
  {
    id: 'etx-4',
    employeeId: 'emp-2',
    date: `${_curMonth}-03`,
    type: 'expense',
    amount: 250,
    note: 'مصروفات ومواصلات منصرفة',
    createdBy: null,
    createdByName: 'كريم',
    createdAt: new Date(_now - 3 * _dayMs).toISOString(),
  },
  {
    id: 'etx-5',
    employeeId: 'emp-2',
    date: `${_curMonth}-04`,
    type: 'deduction',
    amount: 150,
    note: 'خصم تأخير يومين',
    createdBy: null,
    createdByName: 'كريم',
    createdAt: new Date(_now - 1 * _dayMs).toISOString(),
  },
  {
    id: 'etx-6',
    employeeId: 'emp-3',
    date: `${_curMonth}-01`,
    type: 'salary_payment',
    amount: 4800,
    note: `صرف راتب شهر ${_curMonth}`,
    createdBy: null,
    createdByName: 'كريم',
    createdAt: new Date(_now - 3 * _dayMs).toISOString(),
  },
];

const _todayKey = getShopTodayDateKey();
const _yesterdayKey = shiftShopDateKey(_todayKey, -1);
const _twoDaysAgoKey = shiftShopDateKey(_todayKey, -2);

const defaultShopOwners: ShopOwner[] = [
  {
    id: 'owner-1',
    name: 'كريم',
    isActive: true,
    createdAt: new Date(_now - 365 * _dayMs).toISOString(),
    deletedAt: null,
  },
];

const defaultExpenseCategories: ExpenseCategory[] = DEFAULT_EXPENSE_CATEGORIES.map((c, idx) => ({
  ...c,
  id: `exp-cat-${idx + 1}`,
}));

const defaultRecurringTemplates: RecurringExpenseTemplate[] = [
  {
    id: 'rec-tpl-1',
    categoryId: 'exp-cat-1',
    categoryName: 'إيجار',
    costType: 'fixed',
    amount: 6500,
    paymentMethod: 'cash',
    dayOfMonth: 1,
    active: true,
    note: 'إيجار المحل الشهري',
    lastPostedMonth: null,
    createdAt: new Date(_now - 30 * _dayMs).toISOString(),
  },
  {
    id: 'rec-tpl-2',
    categoryId: 'exp-cat-3',
    categoryName: 'إنترنت',
    costType: 'fixed',
    amount: 450,
    paymentMethod: 'instapay',
    dayOfMonth: 5,
    active: true,
    note: 'اشتراك الإنترنت الأرضي الشهري',
    lastPostedMonth: _curMonth,
    createdAt: new Date(_now - 30 * _dayMs).toISOString(),
  },
  {
    id: 'rec-tpl-3',
    categoryId: 'exp-cat-2',
    categoryName: 'كهرباء',
    costType: 'fixed',
    amount: 1200,
    paymentMethod: 'cash',
    dayOfMonth: 10,
    active: true,
    note: 'تقدير فاتورة الكهرباء الشهرية (قابل للتعديل بعد الفاتورة)',
    lastPostedMonth: null,
    createdAt: new Date(_now - 30 * _dayMs).toISOString(),
  },
];

const defaultSalesInvoices: SaleInvoice[] = [
  {
    id: 'inv-demo-today-1',
    invoiceNumber: 'INV-2026-00021',
    customerId: 'cust-1',
    customerName: 'أحمد محمود (المهندس)',
    items: [
      {
        id: 'sii-1',
        productId: 'prod-1',
        productName: 'شاحن سامسونج أصلي 25W سريع',
        barcode: '6221001001',
        quantity: 3,
        returnedQuantity: 0,
        unitCost: 185,
        unitPrice: 260,
        discount: 0,
        lineTotal: 780,
        lineCost: 555,
        lineProfit: 225,
      },
      {
        id: 'sii-2',
        productId: 'prod-3',
        productName: 'كابل شحن تايب سي قماش مصفح 1.2M',
        barcode: '6221001003',
        quantity: 6,
        returnedQuantity: 0,
        unitCost: 27,
        unitPrice: 55,
        discount: 0,
        lineTotal: 330,
        lineCost: 162,
        lineProfit: 168,
      },
    ],
    subtotal: 1110,
    discount: 30,
    totalAmount: 1080,
    totalCost: 717,
    grossProfit: 363,
    paidAmount: 1080,
    remainingAmount: 0,
    paymentMethod: 'cash',
    drawerSessionId: 'drawer-default-1',
    notes: '',
    status: 'completed',
    createdByName: 'كريم',
    createdAt: `${_todayKey}T10:15:00.000Z`,
  },
  {
    id: 'inv-demo-today-2',
    invoiceNumber: 'INV-2026-00022',
    customerId: null,
    customerName: 'عميل نقدي',
    items: [
      {
        id: 'sii-3',
        productId: 'prod-2',
        productName: 'سماعة بلوتوث لاسلكية Pro',
        barcode: '6221001002',
        quantity: 4,
        returnedQuantity: 0,
        unitCost: 120,
        unitPrice: 195,
        discount: 0,
        lineTotal: 780,
        lineCost: 480,
        lineProfit: 300,
      },
      {
        id: 'sii-4',
        productId: 'prod-5',
        productName: 'ميدالية جلد طبيعي بشعار سيارة (تكلفة غير مسجلة)',
        barcode: '6221001005',
        quantity: 2,
        returnedQuantity: 0,
        unitCost: 0,
        unitPrice: 85,
        discount: 0,
        lineTotal: 170,
        lineCost: 0,
        lineProfit: 170,
      },
    ],
    subtotal: 950,
    discount: 0,
    totalAmount: 950,
    totalCost: 480,
    grossProfit: 470,
    paidAmount: 950,
    remainingAmount: 0,
    paymentMethod: 'instapay',
    drawerSessionId: 'drawer-default-1',
    notes: 'تحويل إنستاباي',
    status: 'completed',
    createdByName: 'كريم',
    createdAt: `${_todayKey}T11:30:00.000Z`,
  },
  {
    id: 'inv-demo-yest-1',
    invoiceNumber: 'INV-2026-00020',
    customerId: null,
    customerName: 'عميل نقدي',
    items: [
      {
        id: 'sii-5',
        productId: 'prod-1',
        productName: 'شاحن سامسونج أصلي 25W سريع',
        barcode: '6221001001',
        quantity: 5,
        returnedQuantity: 0,
        unitCost: 185,
        unitPrice: 260,
        discount: 0,
        lineTotal: 1300,
        lineCost: 925,
        lineProfit: 375,
      },
    ],
    subtotal: 1300,
    discount: 50,
    totalAmount: 1250,
    totalCost: 925,
    grossProfit: 325,
    paidAmount: 1250,
    remainingAmount: 0,
    paymentMethod: 'cash',
    drawerSessionId: 'drawer-default-1',
    notes: '',
    status: 'completed',
    createdByName: 'كريم',
    createdAt: `${_yesterdayKey}T14:20:00.000Z`,
  },
];

const defaultOnlineOrders: OnlineOrder[] = [
  {
    id: 'ord-demo-today-1',
    orderNumber: 'SHF-8F31A2C4',
    customerName: 'سارة علي محمد',
    customerPhone: '01099887766',
    governorateId: 'gov-1',
    governorateName: 'القاهرة',
    customerAddress: 'مدينة نصر، شارع عباس العقاد',
    notes: '',
    paymentMethod: 'cod',
    status: 'delivered',
    itemsCount: 2,
    totalPieces: 3,
    subtotal: 650,
    deliveryFee: 55,
    totalAmount: 705,
    stockDeducted: true,
    shippingCompany: 'بوسطة',
    deliveredAt: `${_todayKey}T12:00:00.000Z`,
    createdAt: `${_todayKey}T09:10:00.000Z`,
    items: [
      { id: 'ooi-1', productId: 'prod-1', productName: 'شاحن سامسونج أصلي 25W سريع', quantity: 2, unitPrice: 260, lineTotal: 520 },
      { id: 'ooi-2', productId: 'prod-4', productName: 'جراب سيليكون شفاف مقاوم للصدمات', quantity: 1, unitPrice: 130, lineTotal: 130 },
    ],
  },
  {
    id: 'ord-demo-today-2',
    orderNumber: 'SHF-5B19D0E2',
    customerName: 'كريم هاني محمود',
    customerPhone: '01122334455',
    governorateId: 'gov-2',
    governorateName: 'الجيزة',
    customerAddress: 'المهندسين، شارع جامعة الدول',
    notes: '',
    paymentMethod: 'cod',
    status: 'delivered',
    itemsCount: 1,
    totalPieces: 2,
    subtotal: 390,
    deliveryFee: 55,
    totalAmount: 445,
    stockDeducted: true,
    shippingCompany: 'مايلرز',
    deliveredAt: `${_todayKey}T13:15:00.000Z`,
    createdAt: `${_todayKey}T10:00:00.000Z`,
    items: [
      { id: 'ooi-3', productId: 'prod-2', productName: 'سماعة بلوتوث لاسلكية Pro', quantity: 2, unitPrice: 195, lineTotal: 390 },
    ],
  },
];

const defaultShippingSettlements: ShippingSettlement[] = [
  {
    id: 'settle-demo-1',
    settlementDate: _todayKey,
    shippingCompany: 'بوسطة',
    amount: 1450,
    paymentMethod: 'cash',
    note: 'تسوية دفعة طلبات الأسبوع السابق نقداً',
    createdByName: 'كريم',
    createdAt: `${_todayKey}T13:45:00.000Z`,
  },
];

const defaultExpenses: Expense[] = [
  {
    id: 'exp-demo-1',
    type: 'variable',
    category: 'تغليف',
    amount: 180,
    paymentMethod: 'cash',
    date: _todayKey,
    notes: 'أكياس وعلب شحن للطلبات',
    createdByName: 'كريم',
    createdAt: `${_todayKey}T10:40:00.000Z`,
  },
  {
    id: 'exp-demo-2',
    type: 'variable',
    category: 'توصيل',
    amount: 120,
    paymentMethod: 'cash',
    date: _todayKey,
    notes: 'مندوب توصيل داخلي',
    createdByName: 'كريم',
    createdAt: `${_todayKey}T11:20:00.000Z`,
  },
  {
    id: 'exp-demo-3',
    type: 'fixed',
    category: 'إنترنت',
    amount: 450,
    paymentMethod: 'instapay',
    date: `${_curMonth}-02`,
    notes: 'اشتراك الإنترنت الشهري',
    createdByName: 'كريم',
    createdAt: `${_curMonth}-02T09:00:00.000Z`,
  },
  {
    id: 'exp-demo-4',
    type: 'variable',
    category: 'ضيافة عملاء',
    amount: 95,
    paymentMethod: 'cash',
    date: _yesterdayKey,
    notes: 'بند غير مربوط بتصنيف معتمد للتحقق من التحذيرات',
    createdByName: 'كريم',
    createdAt: `${_yesterdayKey}T16:00:00.000Z`,
  },
];

const defaultDailyCloses: DailyCloseRecord[] = [
  {
    id: 'dclose-demo-1',
    closeDate: _yesterdayKey,
    status: 'closed',
    orderCount: 4,
    grossSales: 2450,
    returnsAndCancellations: 120,
    shippingCashCollected: 840,
    shippingSettlementsReceived: 1200,
    shippingSettlementsCash: 1200,
    directCashCollected: 1250,
    transfersTotal: 360,
    expensesPaid: 245,
    expensesPaidCash: 245,
    supplierPayments: 500,
    supplierPaymentsCash: 500,
    employeeAdvances: 0,
    cashReturns: 120,
    expectedCash: 1585,
    countedCash: 1585,
    cashDifference: 0,
    pendingCollectionsCash: 0,
    pendingCollectionsWallet: 0,
    pendingCollectionsInstapay: 0,
    pendingCollectionsCard: 0,
    note: 'إقفال يوم متطابق بالكامل',
    closedAt: `${_yesterdayKey}T22:15:00.000Z`,
    closedByName: 'كريم',
    reopenHistory: [],
  },
  {
    id: 'dclose-demo-2',
    closeDate: _twoDaysAgoKey,
    status: 'closed',
    orderCount: 6,
    grossSales: 3820,
    returnsAndCancellations: 0,
    shippingCashCollected: 1150,
    shippingSettlementsReceived: 0,
    shippingSettlementsCash: 0,
    directCashCollected: 2670,
    transfersTotal: 540,
    expensesPaid: 310,
    expensesPaidCash: 310,
    supplierPayments: 0,
    supplierPaymentsCash: 0,
    employeeAdvances: 500,
    cashReturns: 0,
    expectedCash: 1860,
    countedCash: 1820,
    cashDifference: -40,
    pendingCollectionsCash: 0,
    pendingCollectionsWallet: 0,
    pendingCollectionsInstapay: 0,
    pendingCollectionsCard: 0,
    note: 'عجز طفيف 40 ج.م في الفكة',
    closedAt: `${_twoDaysAgoKey}T22:30:00.000Z`,
    closedByName: 'كريم',
    reopenHistory: [],
  },
];

const ShopContext = createContext<ShopContextType | undefined>(undefined);

export function ShopProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { successToast, errorToast } = useToast();
  const supabase = useMemo(() => createClient(), []);
  const isSupabaseConfigured = Boolean(supabase);

  const [shopId, setShopId] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [userRole, setUserRole] = useState<RoleKey>('admin');
  const [isPlatformAdmin, setIsPlatformAdmin] = useState<boolean>(false);
  const [permissions, setPermissions] = useState<Record<PermissionKey, boolean>>(() =>
    resolveEffectivePermissions({ role: 'admin' })
  );
  const [currentUserName, setCurrentUserName] = useState<string>(() => (supabase ? '' : 'كريم'));
  const [sessionTimeoutMinutes, setSessionTimeoutMinutes] = useState<number>(120);
  const lastActivityRef = useRef<number>(Date.now());
  const [shopName, setShopName] = useState(() => (supabase ? '' : 'محل شفرة'));
  const [shopAddress, setShopAddress] = useState('');
  const [shopLogoUrl, setShopLogoUrl] = useState<string | null>(null);
  const [businessType, setBusinessType] = useState<BusinessType>(DEFAULT_BUSINESS_TYPE);
  const features = useMemo(() => getBusinessFeatures(businessType), [businessType]);
  const [shopTimezone, setShopTimezone] = useState<string>(DEFAULT_SHOP_TIMEZONE);
  const [closingVarianceThreshold, setClosingVarianceThreshold] = useState<number>(
    DEFAULT_CLOSING_VARIANCE_THRESHOLD
  );
  const localInvoiceSeqByYearRef = useRef<Record<number, number>>({});
  const [ownerName, setOwnerName] = useState(() => (supabase ? '' : 'كريم'));
  const [isAuthChecking, setIsAuthChecking] = useState<boolean>(Boolean(supabase));
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(!supabase);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [closedTodayPrompt, setClosedTodayPrompt] = useState<{
    closeDate: string;
    message: string;
  } | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  const can = useCallback(
    (perm: PermissionKey) => hasPermission(permissions, perm),
    [permissions]
  );

  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [preparations, setPreparations] = useState<Preparation[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customerPayments, setCustomerPayments] = useState<
    Array<{
      id: string;
      customerId?: string | null;
      amount: number;
      paymentMethod: 'cash' | 'wallet' | 'instapay';
      referenceId?: string | null;
      createdAt: string;
    }>
  >([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [supplierPayments, setSupplierPayments] = useState<SupplierPayment[]>([]);
  const [damagedItems, setDamagedItems] = useState<DamagedItem[]>([]);
  const [salesInvoices, setSalesInvoices] = useState<SaleInvoice[]>([]);
  const [salesReturns, setSalesReturns] = useState<SaleReturn[]>([]);
  const [purchaseInvoices, setPurchaseInvoices] = useState<PurchaseInvoice[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [shopOwners, setShopOwners] = useState<ShopOwner[]>(defaultShopOwners);
  const [shopWallets, setShopWallets] = useState<ShopWallet[]>([]);
  const [ownerWithdrawals, setOwnerWithdrawals] = useState<OwnerWithdrawal[]>([]);
  const [physicalCounts, setPhysicalCounts] = useState<PhysicalCount[]>([]);
  const [drawerSessions, setDrawerSessions] = useState<DrawerSession[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [onlineOrders, setOnlineOrders] = useState<OnlineOrder[]>([]);
  const [deliveryOrders, setDeliveryOrders] = useState<DeliveryOrder[]>([]);
  const [deliveryOrderEvents, setDeliveryOrderEvents] = useState<DeliveryOrderEvent[]>([]);
  const [invoicePayments, setInvoicePayments] = useState<InvoicePayment[]>([]);
  const [stockMovements, setStockMovements] = useState<StockMovement[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [employeeTransactions, setEmployeeTransactions] = useState<EmployeeTransaction[]>([]);
  const [expenseCategories, setExpenseCategories] = useState<ExpenseCategory[]>(defaultExpenseCategories);
  const [recurringExpenseTemplates, setRecurringExpenseTemplates] = useState<RecurringExpenseTemplate[]>([]);
  const [shippingSettlements, setShippingSettlements] = useState<ShippingSettlement[]>([]);
  const [dailyCloses, setDailyCloses] = useState<DailyCloseRecord[]>([]);
  const [monthlyCloses, setMonthlyCloses] = useState<MonthlyCloseRecord[]>([]);
  const [monthlySalaryRuns, setMonthlySalaryRuns] = useState<MonthlySalaryRun[]>([]);
  const [closingAdjustments, setClosingAdjustments] = useState<ClosingAdjustment[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);

  const newOnlineOrdersCount = useMemo(
    () => onlineOrders.filter((o) => o.status === 'new').length,
    [onlineOrders]
  );

  const cloudStatus: 'connected' | 'error' | 'offline' = !isSupabaseConfigured
    ? 'offline'
    : cloudError || (isAuthenticated && !shopId && !isAuthChecking)
      ? 'error'
      : 'connected';

  const clearSyncError = useCallback(() => setSyncError(null), []);
  const dismissClosedTodayPrompt = useCallback(() => setClosedTodayPrompt(null), []);

  const clearShopState = useCallback(() => {
    setShopId(null);
    setShopName(supabase ? '' : 'محل شفرة');
    setShopAddress('');
    setShopLogoUrl(null);
    setBusinessType(DEFAULT_BUSINESS_TYPE);
    setShopTimezone(DEFAULT_SHOP_TIMEZONE);
    setClosingVarianceThreshold(DEFAULT_CLOSING_VARIANCE_THRESHOLD);
    setOwnerName(supabase ? '' : 'كريم');
    setUserRole(supabase ? 'cashier' : 'admin');
    setIsPlatformAdmin(false);
    setPermissions(
      supabase
        ? resolveEffectivePermissions({ role: 'cashier', rolePermissions: {} })
        : resolveEffectivePermissions({ role: 'admin' })
    );
    setCloudError(null);
    setSyncError(null);
    setClosedTodayPrompt(null);
    setProducts([]);
    setCategories([]);
    setPreparations([]);
    setCustomers([]);
    setCustomerPayments([]);
    setSuppliers([]);
    setSupplierPayments([]);
    setDamagedItems([]);
    setSalesInvoices([]);
    setSalesReturns([]);
    setPurchaseInvoices([]);
    setExpenses([]);
    setShopOwners(supabase ? [] : defaultShopOwners);
    setShopWallets([]);
    setOwnerWithdrawals([]);
    setPhysicalCounts([]);
    setDrawerSessions([]);
    setAuditLogs([]);
    setOnlineOrders([]);
    setDeliveryOrders([]);
    setDeliveryOrderEvents([]);
    setInvoicePayments([]);
    setStockMovements([]);
    setEmployees([]);
    setEmployeeTransactions([]);
    setExpenseCategories(supabase ? [] : defaultExpenseCategories);
    setRecurringExpenseTemplates([]);
    setShippingSettlements([]);
    setDailyCloses([]);
    setMonthlyCloses([]);
    setMonthlySalaryRuns([]);
    setClosingAdjustments([]);
  }, [supabase]);

  const inFlightHydrationRef = useRef<{ uid: string; seq: number; promise: Promise<boolean> } | null>(null);
  const hydrationSeqRef = useRef<number>(0);
  const loadedUserRef = useRef<string | null>(null);
  const loadedShopRef = useRef<string | null>(null);

  const signOut = useCallback(async (reason?: string) => {
    hydrationSeqRef.current += 1;
    inFlightHydrationRef.current = null;
    loadedUserRef.current = null;
    loadedShopRef.current = null;
    try {
      if (typeof window !== 'undefined') {
        clearAllShopSnapshots(window.sessionStorage);
      }
    } catch {
      // تجاهل أخطاء التخزين المؤقت
    }
    clearShopState();
    setUserId(null);
    setUserEmail(null);
    setCurrentUserName(supabase ? '' : 'كريم');
    setIsAuthenticated(false);
    if (supabase) {
      await supabase.auth.signOut();
    }
    const target =
      reason === 'deactivated'
        ? '/login?deactivated=1'
        : reason === 'timeout'
          ? '/login?timeout=1'
          : '/login';
    router.replace(target);
  }, [supabase, clearShopState, router]);

  const applyHydratedPayload = useCallback(
    (p: NonNullable<Awaited<ReturnType<typeof loadShopDataFromSupabase>>['payload']>, email?: string | null) => {
      setShopId(p.shopId);
      setShopName(p.shopName);
      setShopAddress((p.shopAddress || '').trim());
      setShopLogoUrl(p.shopLogoUrl || null);
      setBusinessType(normalizeBusinessType(p.businessType));
      setShopTimezone(p.shopTimezone || DEFAULT_SHOP_TIMEZONE);
      setClosingVarianceThreshold(
        Number.isFinite(p.closingVarianceThreshold) && p.closingVarianceThreshold >= 0
          ? p.closingVarianceThreshold
          : DEFAULT_CLOSING_VARIANCE_THRESHOLD
      );
      setOwnerName(p.ownerName);
      setCurrentUserName(p.currentUserName);
      setUserRole(p.userRole);
      setIsPlatformAdmin(Boolean(p.isPlatformAdmin));
      setPermissions(p.permissions);
      setSessionTimeoutMinutes(p.sessionTimeoutMinutes || 120);
      setUserEmail(email || null);
      setCloudError(null);
      setProducts(p.products);
      setCategories(p.categories || []);
      setPreparations(p.preparations || []);
      setCustomers(p.customers);
      setCustomerPayments(p.customerPayments || []);
      setSuppliers(p.suppliers);
      setSupplierPayments(p.supplierPayments);
      setDamagedItems(p.damagedItems);
      setSalesInvoices(p.salesInvoices);
      setSalesReturns(p.salesReturns);
      setPurchaseInvoices(p.purchaseInvoices);
      setExpenses(p.expenses);
      setShopOwners(p.shopOwners?.length ? p.shopOwners : defaultShopOwners);
      setShopWallets(Array.isArray(p.shopWallets) ? p.shopWallets : []);
      setOwnerWithdrawals(p.ownerWithdrawals);
      setPhysicalCounts(p.physicalCounts);
      setDrawerSessions(p.drawerSessions);
      setAuditLogs(p.auditLogs);
      setOnlineOrders(p.onlineOrders || []);
      setDeliveryOrders(p.deliveryOrders || []);
      setDeliveryOrderEvents(p.deliveryOrderEvents || []);
      setInvoicePayments(p.invoicePayments || []);
      setStockMovements(p.stockMovements || []);
      setEmployees(p.employees || []);
      setEmployeeTransactions(p.employeeTransactions || []);
      setExpenseCategories(p.expenseCategories?.length ? p.expenseCategories : defaultExpenseCategories);
      setRecurringExpenseTemplates(p.recurringExpenseTemplates || []);
      setShippingSettlements(p.shippingSettlements || []);
      setDailyCloses(p.dailyCloses || []);
      setMonthlyCloses(p.monthlyCloses || []);
      setMonthlySalaryRuns(p.monthlySalaryRuns || []);
      setClosingAdjustments(p.closingAdjustments || []);
      setIsLoaded(true);
    },
    []
  );

  const hydrateFromSupabase = useCallback(
    async (
      uid: string,
      email?: string | null,
      opts?: { silent?: boolean; forceRefresh?: boolean; expectedShopId?: string | null }
    ): Promise<boolean> => {
      if (!supabase) return false;
      if (
        !opts?.forceRefresh &&
        inFlightHydrationRef.current &&
        inFlightHydrationRef.current.uid === uid
      ) {
        return inFlightHydrationRef.current.promise;
      }

      const seq = ++hydrationSeqRef.current;

      // عند تبديل المستخدم: نمسح كل بيانات وذواكر المحل السابق فوراً قبل أي قراءة
      if (loadedUserRef.current && loadedUserRef.current !== uid) {
        loadedUserRef.current = null;
        loadedShopRef.current = null;
        if (typeof window !== 'undefined') {
          clearAllShopSnapshots(window.sessionStorage);
        }
        clearShopState();
      }

      // تحميل فوري من ذاكرة الجلسة المؤقتة فقط عند تطابق (userId + shopId) معاً
      let usedFastSnapshot = false;
      if (
        !opts?.silent &&
        loadedUserRef.current !== uid &&
        opts?.expectedShopId &&
        typeof window !== 'undefined'
      ) {
        const cached = readShopSnapshot<
          NonNullable<Awaited<ReturnType<typeof loadShopDataFromSupabase>>['payload']>
        >(window.sessionStorage, uid, opts.expectedShopId);
        if (
          cached &&
          cached.shopId === opts.expectedShopId &&
          Array.isArray(cached.customers) &&
          Array.isArray(cached.suppliers)
        ) {
          loadedUserRef.current = uid;
          loadedShopRef.current = cached.shopId;
          applyHydratedPayload(cached, email);
          setIsAuthChecking(false);
          usedFastSnapshot = true;
        }
      }

      if (!opts?.silent && !usedFastSnapshot) {
        setIsAuthChecking(true);
      }

      const task = (async () => {
        try {
          const result = await loadShopDataFromSupabase(supabase, uid);
          if (result.deactivated) {
            if (typeof window !== 'undefined') {
              clearAllShopSnapshots(window.sessionStorage);
            }
            errorToast(result.error || 'تم إيقاف هذا الحساب من قِبل مدير النظام');
            await supabase.auth.signOut();
            clearShopState();
            loadedUserRef.current = null;
            loadedShopRef.current = null;
            setUserId(null);
            setUserEmail(null);
            setIsAuthenticated(false);
            router.replace('/login?deactivated=1');
            return false;
          }
          if (result.payload) {
            if (seq !== hydrationSeqRef.current) {
              return true;
            }
            if (loadedShopRef.current && loadedShopRef.current !== result.payload.shopId) {
              if (typeof window !== 'undefined') {
                clearAllShopSnapshots(window.sessionStorage);
              }
              clearShopState();
            }
            loadedUserRef.current = uid;
            loadedShopRef.current = result.payload.shopId;
            applyHydratedPayload(result.payload, email);
            if (typeof window !== 'undefined') {
              writeShopSnapshot(window.sessionStorage, uid, result.payload);
            }
            return true;
          } else {
            if (seq !== hydrationSeqRef.current) {
              return false;
            }
            loadedShopRef.current = null;
            setShopId(null);
            setShopName('');
            setShopLogoUrl(null);
            setCloudError(
              localizeAuthAndValidationError(
                result.error,
                'فشل تحميل بيانات المتجر من Supabase'
              )
            );
            return false;
          }
        } catch (err: any) {
          if (seq !== hydrationSeqRef.current) {
            return false;
          }
          loadedShopRef.current = null;
          setShopId(null);
          setShopName('');
          setShopLogoUrl(null);
          setCloudError(
            localizeAuthAndValidationError(
              err?.message,
              'حدث خطأ أثناء الاتصال بـ Supabase'
            )
          );
          return false;
        } finally {
          if (seq === hydrationSeqRef.current) {
            inFlightHydrationRef.current = null;
            setIsLoaded(true);
            setIsAuthChecking(false);
          }
        }
      })();

      inFlightHydrationRef.current = { uid, seq, promise: task };
      return task;
    },
    [supabase, clearShopState, router, errorToast, applyHydratedPayload]
  );

  const refreshFromCloud = useCallback(async (): Promise<boolean> => {
    if (!supabase || !userId) return false;
    return hydrateFromSupabase(userId, userEmail, {
      silent: true,
      forceRefresh: true,
      expectedShopId: shopId,
    });
  }, [supabase, userId, userEmail, shopId, hydrateFromSupabase]);

  const completeFastLogin = useCallback(
    async (payload: {
      user: { id: string; email?: string | null };
      session?: { access_token: string; refresh_token: string } | null;
      bootstrap: {
        shopId: string;
        shopName: string;
        shopAddress?: string;
        shopLogoUrl?: string | null;
        businessType?: BusinessType;
        ownerName: string;
        fullName: string;
        role: RoleKey;
        isPlatformAdmin?: boolean;
        sessionTimeoutMinutes: number;
        permissions: Record<PermissionKey, boolean>;
      };
    }) => {
      const { user, session, bootstrap } = payload;
      const switchingTenant =
        loadedUserRef.current !== user.id || loadedShopRef.current !== bootstrap.shopId;

      hydrationSeqRef.current += 1;
      inFlightHydrationRef.current = null;

      if (switchingTenant && typeof window !== 'undefined') {
        clearAllShopSnapshots(window.sessionStorage);
      }
      clearShopState();

      loadedUserRef.current = user.id;
      loadedShopRef.current = bootstrap.shopId;
      setUserId(user.id);
      setUserEmail(user.email || null);
      setShopId(bootstrap.shopId);
      setShopName(bootstrap.shopName);
      setShopAddress((bootstrap.shopAddress || '').trim());
      setShopLogoUrl(bootstrap.shopLogoUrl ? bootstrap.shopLogoUrl.trim() : null);
      setBusinessType(normalizeBusinessType(bootstrap.businessType));
      setOwnerName(bootstrap.ownerName);
      setCurrentUserName(bootstrap.fullName);
      setUserRole(bootstrap.role);
      setIsPlatformAdmin(Boolean(bootstrap.isPlatformAdmin));
      setPermissions(bootstrap.permissions);
      setSessionTimeoutMinutes(bootstrap.sessionTimeoutMinutes || 120);
      setCloudError(null);
      setIsAuthenticated(true);
      setIsAuthChecking(false);
      setIsLoaded(true);

      if (typeof window !== 'undefined') {
        const cached = readShopSnapshot<
          NonNullable<Awaited<ReturnType<typeof loadShopDataFromSupabase>>['payload']>
        >(window.sessionStorage, user.id, bootstrap.shopId);
        if (cached && cached.shopId === bootstrap.shopId) {
          applyHydratedPayload(
            {
              ...cached,
              shopName: bootstrap.shopName,
              shopLogoUrl: bootstrap.shopLogoUrl ? bootstrap.shopLogoUrl.trim() : null,
            },
            user.email
          );
        }
      }

      // مزامنة عميل المتصفح أولاً ثم جلب بيانات المحل الحالي بالجلسة الجديدة
      if (supabase) {
        if (session?.access_token && session?.refresh_token) {
          await supabase.auth
            .setSession({
              access_token: session.access_token,
              refresh_token: session.refresh_token,
            })
            .catch(() => null);
        }
        void hydrateFromSupabase(user.id, user.email, {
          silent: true,
          forceRefresh: true,
          expectedShopId: bootstrap.shopId,
        });
      }
    },
    [supabase, clearShopState, applyHydratedPayload, hydrateFromSupabase]
  );

  const updateShopName = useCallback(
    async (newName: string): Promise<ActionResult> => {
      const trimmed = newName.trim();
      if (trimmed.length < 2 || trimmed.length > 80) {
        return { ok: false, error: 'يجب أن يكون اسم المحل بين حرفين و 80 حرفاً.' };
      }

      if (userRole !== 'admin') {
        return { ok: false, error: 'تعديل اسم المحل متاح لمدير النظام (Admin) فقط.' };
      }

      if (!supabase) {
        setShopName(trimmed);
        return { ok: true };
      }

      try {
        const res = await fetch('/api/settings/shop', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ shopName: trimmed }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          return { ok: false, error: data.error || 'تعذر حفظ اسم المحل' };
        }
        const savedName = data.shopName || trimmed;
        setShopName(savedName);
        if (typeof window !== 'undefined') {
          patchShopSnapshot(window.sessionStorage, userId, shopId, { shopName: savedName });
        }
        return { ok: true };
      } catch {
        return { ok: false, error: 'تعذر الاتصال بالخادم لحفظ اسم المحل' };
      }
    },
    [supabase, userRole, userId, shopId]
  );

  const updateShopAddress = useCallback(
    async (newAddress: string): Promise<ActionResult> => {
      const trimmed = newAddress.trim();
      if (trimmed.length > 200) {
        return { ok: false, error: 'يجب ألا يتجاوز عنوان المحل 200 حرف.' };
      }

      if (userRole !== 'admin') {
        return { ok: false, error: 'تعديل عنوان المحل متاح لمدير النظام (Admin) فقط.' };
      }

      if (!supabase) {
        setShopAddress(trimmed);
        return { ok: true };
      }

      try {
        const res = await fetch('/api/settings/shop', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ address: trimmed }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          return { ok: false, error: data.error || 'تعذر حفظ عنوان المحل' };
        }
        const savedAddress = typeof data.address === 'string' ? data.address : trimmed;
        setShopAddress(savedAddress);
        if (typeof window !== 'undefined') {
          patchShopSnapshot(window.sessionStorage, userId, shopId, { shopAddress: savedAddress });
        }
        return { ok: true };
      } catch {
        return { ok: false, error: 'تعذر الاتصال بالخادم لحفظ عنوان المحل' };
      }
    },
    [supabase, userRole, userId, shopId]
  );

  const uploadShopLogo = useCallback(
    async (file: File): Promise<ActionResult> => {
      if (!can('settings.manage')) {
        return { ok: false, error: 'ليس لديك صلاحية تعديل إعدادات المحل.' };
      }

      const validation = validateShopLogoFile(file);
      if (!validation.ok) {
        return validation;
      }

      if (!supabase) {
        try {
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(new Error('تعذر قراءة ملف الصورة.'));
            reader.readAsDataURL(file);
          });
          setShopLogoUrl(dataUrl);
          setAuditLogs((prev) => [
            {
              id: generateUuid(),
              action: 'SETTINGS_UPDATE',
              tableName: 'shops',
              details: 'تحديث لوجو المحل',
              changedBy: userId || 'local-user',
              actorName: currentUserName,
              actorRole: userRole,
              createdAt: new Date().toISOString(),
            },
            ...prev.slice(0, 299),
          ]);
          return { ok: true };
        } catch (err: any) {
          return { ok: false, error: err?.message || 'تعذر قراءة صورة اللوجو.' };
        }
      }

      if (!shopId) {
        return { ok: false, error: 'تعذر تحديد معرف المحل الحالي.' };
      }

      const uploadRes = await uploadShopLogoToStorage(
        supabase,
        shopId,
        file,
        validation.ext,
        validation.contentType
      );
      if (!uploadRes.ok) {
        return { ok: false, error: uploadRes.error };
      }

      try {
        const res = await fetch('/api/settings/shop', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ logoUrl: uploadRes.publicUrl }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) {
          return { ok: false, error: data.error || 'تعذر حفظ لوجو المحل.' };
        }
        const savedLogoUrl =
          typeof data.logoUrl === 'string' && data.logoUrl.trim()
            ? data.logoUrl.trim()
            : uploadRes.publicUrl;
        setShopLogoUrl(savedLogoUrl);
        if (typeof window !== 'undefined') {
          patchShopSnapshot(window.sessionStorage, userId, shopId, { shopLogoUrl: savedLogoUrl });
        }
        return { ok: true };
      } catch {
        return { ok: false, error: 'تعذر الاتصال بالخادم لحفظ لوجو المحل.' };
      }
    },
    [supabase, shopId, userId, currentUserName, userRole, can]
  );

  const removeShopLogo = useCallback(async (): Promise<ActionResult> => {
    if (!can('settings.manage')) {
      return { ok: false, error: 'ليس لديك صلاحية تعديل إعدادات المحل.' };
    }

    if (!supabase) {
      setShopLogoUrl(null);
      setAuditLogs((prev) => [
        {
          id: generateUuid(),
          action: 'SETTINGS_UPDATE',
          tableName: 'shops',
          details: 'إزالة لوجو المحل',
          changedBy: userId || 'local-user',
          actorName: currentUserName,
          actorRole: userRole,
          createdAt: new Date().toISOString(),
        },
        ...prev.slice(0, 299),
      ]);
      return { ok: true };
    }

    try {
      const res = await fetch('/api/settings/shop', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ logoUrl: null }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        return { ok: false, error: data.error || 'تعذر إزالة لوجو المحل.' };
      }
      if (shopId) {
        try {
          await supabase.storage
            .from(SHOP_LOGO_BUCKET)
            .remove([`${shopId}/logo.png`, `${shopId}/logo.jpg`, `${shopId}/logo.webp`]);
        } catch {
          // non-blocking cleanup
        }
      }
      setShopLogoUrl(null);
      if (typeof window !== 'undefined') {
        patchShopSnapshot(window.sessionStorage, userId, shopId, { shopLogoUrl: null });
      }
      return { ok: true };
    } catch {
      return { ok: false, error: 'تعذر الاتصال بالخادم لإزالة لوجو المحل.' };
    }
  }, [supabase, shopId, userId, currentUserName, userRole, can]);

  const updateBusinessType = useCallback(
    async (nextType: BusinessType): Promise<ActionResult> => {
      if (userRole !== 'admin') {
        return { ok: false, error: 'تعديل نوع النشاط متاح لمدير النظام (Admin) فقط.' };
      }
      const normalized = normalizeBusinessType(nextType);

      if (!supabase) {
        setBusinessType(normalized);
        return { ok: true };
      }

      try {
        const res = await fetch('/api/settings/shop', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ businessType: normalized }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          return { ok: false, error: data.error || 'تعذر حفظ نوع النشاط' };
        }
        const savedType = normalizeBusinessType(data.businessType || normalized);
        setBusinessType(savedType);
        if (typeof window !== 'undefined') {
          patchShopSnapshot(window.sessionStorage, userId, shopId, { businessType: savedType });
        }
        return { ok: true };
      } catch {
        return { ok: false, error: 'تعذر الاتصال بالخادم لحفظ نوع النشاط' };
      }
    },
    [supabase, userRole, userId, shopId]
  );

  const updateClosingVarianceThreshold = useCallback(
    async (threshold: number): Promise<ActionResult> => {
      const allowed = userRole === 'admin' || can('settings.manage') || can('closing.manage');
      if (!allowed) {
        const msg = 'ليس لديك صلاحية تعديل حد فارق الإقفال اليومي.';
        errorToast(msg);
        return { ok: false, error: msg };
      }
      const parsed = round2(Number(threshold));
      if (!Number.isFinite(parsed) || parsed < 0) {
        const msg = 'يجب إدخال قيمة صالحة لحد الفارق (0 أو أكثر).';
        errorToast(msg);
        return { ok: false, error: msg };
      }
      if (!supabase) {
        setClosingVarianceThreshold(parsed);
        pushLocalAudit(
          'UPDATE',
          'shops',
          `تحديث حد فارق الإقفال اليومي إلى ${parsed.toFixed(2)} ج.م`
        );
        successToast(`تم تحديث حد فارق الإقفال إلى ${parsed.toFixed(2)} ج.م`);
        return { ok: true };
      }
      if (!shopId || !userId) {
        return { ok: false, error: 'الحساب غير مرتبط بمتجر نشط.' };
      }
      const prevThreshold = closingVarianceThreshold;
      setClosingVarianceThreshold(parsed);
      const { error } = await supabase
        .from('shops')
        .update({ closing_variance_threshold: parsed })
        .eq('id', shopId);
      if (error) {
        setClosingVarianceThreshold(prevThreshold);
        const msg = `تعذر حفظ حد فارق الإقفال: ${error.message}`;
        errorToast(msg);
        return { ok: false, error: msg };
      }
      await insertAuditRow(
        supabase,
        shopId,
        userId,
        'UPDATE',
        'shops',
        `تحديث حد فارق الإقفال اليومي من ${prevThreshold.toFixed(2)} إلى ${parsed.toFixed(2)} ج.م`,
        shopId
      );
      successToast(`تم تحديث حد فارق الإقفال إلى ${parsed.toFixed(2)} ج.م`);
      return { ok: true };
    },
    [supabase, shopId, userId, userRole, can, closingVarianceThreshold, errorToast, successToast]
  );

  // التحقق من مهلة الجلسة وحالة تفعيل الحساب بشكل دوري عند تفعيل Supabase
  useEffect(() => {
    if (!supabase || !isAuthenticated || !userId) return;

    const bumpActivity = () => {
      lastActivityRef.current = Date.now();
    };
    lastActivityRef.current = Date.now();

    const events: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'scroll', 'touchstart'];
    events.forEach((ev) => window.addEventListener(ev, bumpActivity, { passive: true }));

    const interval = setInterval(async () => {
      if (isSessionTimedOut(lastActivityRef.current, sessionTimeoutMinutes)) {
        errorToast('انتهت مهلة الجلسة بسبب عدم النشاط، يرجى تسجيل الدخول مرة أخرى');
        await signOut('timeout');
        return;
      }
      // التحقق الفوري من حالة التفعيل على الخادم
      const { data: prof } = await supabase
        .from('profiles')
        .select('is_active')
        .eq('id', userId)
        .maybeSingle();
      if (prof && prof.is_active === false) {
        errorToast('تم إيقاف هذا الحساب من قِبل مدير النظام');
        await signOut('deactivated');
      }
    }, 30000);

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, bumpActivity));
      clearInterval(interval);
    };
  }, [supabase, isAuthenticated, userId, sessionTimeoutMinutes, signOut, errorToast]);

  // التحقق من جلسة Supabase وتحميل بيانات المتجر المعزول
  useEffect(() => {
    if (!supabase) {
      try {
        const stored = localStorage.getItem(STORAGE_KEY);
        if (stored) {
          const parsed = JSON.parse(stored);
          setProducts(
            (parsed.products || defaultProducts).map((pr: Product) => ({
              ...pr,
              preparationIds: Array.isArray(pr.preparationIds) ? pr.preparationIds : [],
            }))
          );
          setCategories(parsed.categories || defaultCategories);
          setPreparations(Array.isArray(parsed.preparations) ? parsed.preparations : []);
          setCustomers(parsed.customers || defaultCustomers);
          setSuppliers(parsed.suppliers || defaultSuppliers);
          setSupplierPayments(parsed.supplierPayments || defaultSupplierPayments);
          setDamagedItems(parsed.damagedItems || defaultDamagedItems);
          setSalesInvoices(parsed.salesInvoices || defaultSalesInvoices);
          setSalesReturns(parsed.salesReturns || []);
          setPurchaseInvoices(parsed.purchaseInvoices || []);
          setExpenses(parsed.expenses || defaultExpenses);
          setShopOwners(parsed.shopOwners?.length ? parsed.shopOwners : defaultShopOwners);
          setShopWallets(Array.isArray(parsed.shopWallets) ? parsed.shopWallets : []);
          setOwnerWithdrawals(parsed.ownerWithdrawals || []);
          setPhysicalCounts(parsed.physicalCounts || []);
          setDrawerSessions(parsed.drawerSessions || [defaultDrawer]);
          setAuditLogs(parsed.auditLogs || []);
          setOnlineOrders(parsed.onlineOrders || defaultOnlineOrders);
          setStockMovements(parsed.stockMovements || defaultStockMovements);
          setEmployees(parsed.employees || defaultEmployees);
          setEmployeeTransactions(parsed.employeeTransactions || defaultEmployeeTransactions);
          setExpenseCategories(parsed.expenseCategories || defaultExpenseCategories);
          setRecurringExpenseTemplates(parsed.recurringExpenseTemplates || defaultRecurringTemplates);
          setShippingSettlements(parsed.shippingSettlements || defaultShippingSettlements);
          setDailyCloses(parsed.dailyCloses || defaultDailyCloses);
          setMonthlyCloses(parsed.monthlyCloses || []);
          setMonthlySalaryRuns(parsed.monthlySalaryRuns || []);
          setClosingAdjustments(parsed.closingAdjustments || []);
        } else {
          setProducts(defaultProducts);
          setCategories(defaultCategories);
          setPreparations([]);
          setCustomers(defaultCustomers);
          setSuppliers(defaultSuppliers);
          setSupplierPayments(defaultSupplierPayments);
          setDamagedItems(defaultDamagedItems);
          setSalesInvoices(defaultSalesInvoices);
          setExpenses(defaultExpenses);
          setShopOwners(defaultShopOwners);
          setOnlineOrders(defaultOnlineOrders);
          setDrawerSessions([defaultDrawer]);
          setDeliveryOrders([]);
          setDeliveryOrderEvents([]);
          setStockMovements(defaultStockMovements);
          setEmployees(defaultEmployees);
          setEmployeeTransactions(defaultEmployeeTransactions);
          setExpenseCategories(defaultExpenseCategories);
          setRecurringExpenseTemplates(defaultRecurringTemplates);
          setShippingSettlements(defaultShippingSettlements);
          setDailyCloses(defaultDailyCloses);
          setMonthlyCloses([]);
          setMonthlySalaryRuns([]);
          setClosingAdjustments([]);
          setAuditLogs([
            {
              id: 'log-1',
              action: 'SETUP',
              tableName: 'system',
              details: 'تم تجهيز نظام محل شفرة بنجاح',
              createdAt: new Date().toISOString(),
            },
          ]);
        }
      } catch (e) {
        console.error('Error loading shop data from storage:', e);
        setProducts(defaultProducts);
        setCustomers(defaultCustomers);
        setSuppliers(defaultSuppliers);
        setSupplierPayments(defaultSupplierPayments);
        setDamagedItems(defaultDamagedItems);
        setDrawerSessions([defaultDrawer]);
        setSalesInvoices(defaultSalesInvoices);
        setExpenses(defaultExpenses);
        setOnlineOrders(defaultOnlineOrders);
        setDeliveryOrders([]);
        setDeliveryOrderEvents([]);
        setStockMovements(defaultStockMovements);
        setEmployees(defaultEmployees);
        setEmployeeTransactions(defaultEmployeeTransactions);
        setExpenseCategories(defaultExpenseCategories);
        setRecurringExpenseTemplates(defaultRecurringTemplates);
        setShippingSettlements(defaultShippingSettlements);
        setDailyCloses(defaultDailyCloses);
        setMonthlyCloses([]);
        setMonthlySalaryRuns([]);
        setClosingAdjustments([]);
      }
      setIsAuthenticated(true);
      setIsAuthChecking(false);
      setIsLoaded(true);
      return;
    }

    let isMounted = true;

    // استخدام getSession أولاً لبدء جلب الجداول فوراً بدون تأخير إضافي لجولة getUser
    supabase.auth.getSession().then(async ({ data }) => {
      if (!isMounted) return;
      const sessionUser = data?.session?.user;
      if (sessionUser) {
        setUserId(sessionUser.id);
        setUserEmail(sessionUser.email || null);
        setIsAuthenticated(true);
        void hydrateFromSupabase(sessionUser.id, sessionUser.email);
        return;
      }

      const { data: userData } = await supabase.auth.getUser();
      if (!isMounted) return;
      const user = userData?.user;
      if (!user) {
        setUserId(null);
        setUserEmail(null);
        setIsAuthenticated(false);
        clearShopState();
        setIsAuthChecking(false);
        setIsLoaded(true);
      } else {
        setUserId(user.id);
        setUserEmail(user.email || null);
        setIsAuthenticated(true);
        void hydrateFromSupabase(user.id, user.email);
      }
    });

    const { data: authSub } = supabase.auth.onAuthStateChange((event, session) => {
      if (!isMounted) return;
      const user = session?.user;
      if (!user || event === 'SIGNED_OUT') {
        hydrationSeqRef.current += 1;
        inFlightHydrationRef.current = null;
        loadedUserRef.current = null;
        loadedShopRef.current = null;
        if (typeof window !== 'undefined') {
          clearAllShopSnapshots(window.sessionStorage);
        }
        setUserId(null);
        setUserEmail(null);
        setIsAuthenticated(false);
        clearShopState();
        setIsAuthChecking(false);
      } else if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
        const userChanged = Boolean(loadedUserRef.current && loadedUserRef.current !== user.id);
        if (userChanged) {
          hydrationSeqRef.current += 1;
          inFlightHydrationRef.current = null;
          loadedUserRef.current = null;
          loadedShopRef.current = null;
          if (typeof window !== 'undefined') {
            clearAllShopSnapshots(window.sessionStorage);
          }
          clearShopState();
        }
        setUserId(user.id);
        setUserEmail(user.email || null);
        setIsAuthenticated(true);
        const alreadyLoadedSameUser = !userChanged && loadedUserRef.current === user.id;
        void hydrateFromSupabase(user.id, user.email, {
          silent: alreadyLoadedSameUser,
          forceRefresh: userChanged,
        });
      }
    });

    return () => {
      isMounted = false;
      authSub.subscription.unsubscribe();
    };
  }, [supabase, clearShopState, hydrateFromSupabase]);

  // التحقق عند كل تنقل بين الصفحات من أن جلسة المتصفح لم تتبدل لمستخدم/محل آخر
  useEffect(() => {
    if (!supabase || !isAuthenticated) return;
    const isPublicAuthPath =
      pathname === '/login' ||
      pathname === '/forgot-password' ||
      pathname === '/reset-password' ||
      pathname === '/auth/callback';
    if (isPublicAuthPath) return;

    let cancelled = false;
    supabase.auth.getSession().then(({ data }) => {
      if (cancelled) return;
      const sessionUser = data?.session?.user;
      if (!sessionUser) {
        hydrationSeqRef.current += 1;
        inFlightHydrationRef.current = null;
        loadedUserRef.current = null;
        loadedShopRef.current = null;
        if (typeof window !== 'undefined') {
          clearAllShopSnapshots(window.sessionStorage);
        }
        clearShopState();
        setUserId(null);
        setUserEmail(null);
        setIsAuthenticated(false);
        setIsAuthChecking(false);
        return;
      }
      if (loadedUserRef.current && sessionUser.id !== loadedUserRef.current) {
        hydrationSeqRef.current += 1;
        inFlightHydrationRef.current = null;
        loadedUserRef.current = null;
        loadedShopRef.current = null;
        if (typeof window !== 'undefined') {
          clearAllShopSnapshots(window.sessionStorage);
        }
        clearShopState();
        setUserId(sessionUser.id);
        setUserEmail(sessionUser.email || null);
        setIsAuthChecking(true);
        void hydrateFromSupabase(sessionUser.id, sessionUser.email, { forceRefresh: true });
      }
    }).catch(() => null);

    return () => {
      cancelled = true;
    };
  }, [pathname, supabase, isAuthenticated, clearShopState, hydrateFromSupabase]);

  // توجيه غير المسجلين إلى صفحة الدخول، والمسجلين إلى الصفحة الافتراضية المسموحة لدورهم
  useEffect(() => {
    if (!supabase || isAuthChecking) return;
    const isPublicAuthPath =
      pathname === '/login' ||
      pathname === '/forgot-password' ||
      pathname === '/reset-password' ||
      pathname === '/auth/callback';
    if (!isAuthenticated && !isPublicAuthPath) {
      router.replace('/login');
    } else if (isAuthenticated && pathname === '/login') {
      router.replace(getDefaultHomeRoute(permissions));
    }
  }, [supabase, isAuthChecking, isAuthenticated, pathname, router, permissions]);

  // حفظ البيانات تلقائياً في التخزين المحلي فقط عند العمل دون Supabase
  useEffect(() => {
    if (!isLoaded || supabase) return;
    try {
      const stateToSave = {
        products,
        categories,
        preparations,
        customers,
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
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(stateToSave));
    } catch (e) {
      console.error('Failed to save store state to localStorage:', e);
    }
  }, [
    isLoaded,
    supabase,
    products,
    categories,
    preparations,
    customers,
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
  ]);

  const denyIfUnauthorized = (perm: PermissionKey): ActionResult | null => {
    if (!can(perm)) {
      const msg = 'غير مصرح لك بتنفيذ هذا الإجراء حسب صلاحيات حسابك';
      errorToast(msg);
      return { ok: false, error: msg };
    }
    return null;
  };

  const isDateLocked = useCallback(
    (dateStr: string) =>
      checkDateLockStatus(
        toShopDateKey(dateStr, shopTimezone),
        dailyCloses,
        monthlyCloses,
        getTodayDateKey(shopTimezone)
      ),
    [dailyCloses, monthlyCloses, shopTimezone]
  );

  const denyIfDateLocked = (dateStr: string): ActionResult | null => {
    const check = checkDateLockStatus(
      toShopDateKey(dateStr, shopTimezone),
      dailyCloses,
      monthlyCloses,
      getTodayDateKey(shopTimezone)
    );
    if (check.locked) {
      const msg =
        check.reason ||
        'هذا التاريخ مقفل ضمن الإقفال اليومي أو الشهري.';
      if (check.isToday && check.scope === 'daily' && check.lockedDate) {
        setClosedTodayPrompt({ closeDate: check.lockedDate, message: msg });
      }
      errorToast(msg);
      return { ok: false, error: msg };
    }
    return null;
  };

  const updateSessionTimeout = async (minutes: number): Promise<ActionResult> => {
    const denied = denyIfUnauthorized('settings.manage');
    if (denied) return denied;
    const safeMinutes = Math.max(5, Math.min(1440, Math.round(minutes || 120)));
    if (!supabase) {
      setSessionTimeoutMinutes(safeMinutes);
      successToast(`تم تحديث مهلة الجلسة إلى ${safeMinutes} دقيقة`);
      return { ok: true };
    }
    try {
      const res = await fetch('/api/settings/security', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionTimeoutMinutes: safeMinutes }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        errorToast(json.error || 'تعذر حفظ مهلة الجلسة');
        return { ok: false, error: json.error || 'تعذر حفظ مهلة الجلسة' };
      }
      setSessionTimeoutMinutes(safeMinutes);
      await refreshFromCloud();
      successToast(`تم تحديث مهلة الجلسة إلى ${safeMinutes} دقيقة`);
      return { ok: true };
    } catch (err: any) {
      const msg = err?.message || 'تعذر الاتصال بالخادم';
      errorToast(msg);
      return { ok: false, error: msg };
    }
  };

  // تنفيذ حقيقي ومؤكد لعمليات الكتابة في Supabase مع إعادة القراءة وإشعارات التوست
  const runSupabaseWrite = useCallback(
    async (
      actionLabel: string,
      fn: (sb: NonNullable<typeof supabase>, sId: string, uId: string) => Promise<void>,
      successMsg?: string
    ): Promise<ActionResult> => {
      if (!supabase) return { ok: true };
      if (!shopId || !userId) {
        const msg =
          cloudError ||
          'تعذر الحفظ: الحساب غير مربوط بمتجر أو صلاحيات Supabase غير مفعلة. يرجى مراجعة الإعدادات.';
        setSyncError(msg);
        errorToast(msg);
        return { ok: false, error: msg };
      }
      setIsSaving(true);
      setSyncError(null);
      try {
        await fn(supabase, shopId, userId);
        await hydrateFromSupabase(userId, userEmail, { silent: true, forceRefresh: true });
        successToast(successMsg || `تم ${actionLabel} وحفظ البيانات بنجاح`);
        return { ok: true };
      } catch (err: any) {
        const msg = localizeAuthAndValidationError(
          err?.message,
          `فشل تنفيذ "${actionLabel}" في قاعدة البيانات`
        );
        console.error(`Supabase write failed (${actionLabel}):`, err);
        setSyncError(msg);
        errorToast(msg);
        return { ok: false, error: msg };
      } finally {
        setIsSaving(false);
      }
    },
    [supabase, shopId, userId, userEmail, cloudError, hydrateFromSupabase, successToast, errorToast]
  );

  const todayCalendarKey = getTodayDateKey(shopTimezone);
  const activeDrawer =
    drawerSessions.find(
      (s) => s.status === 'open' && toShopDateKey(s.openedAt, shopTimezone) === todayCalendarKey
    ) || null;

  const liveExpectedCash = useMemo(() => {
    if (!activeDrawer) return 0;
    const totals = computeDrawerSessionTotals({
      session: activeDrawer,
      timeZone: shopTimezone,
      salesInvoices: salesInvoices.filter((s) => !s.deletedAt),
      salesReturns,
      customerPayments,
      invoicePayments,
      supplierPayments,
      expenses: expenses.filter((e) => !e.deletedAt),
      ownerWithdrawals: ownerWithdrawals.filter((w) => !w.deletedAt),
      employeeTransactions,
      shopWallets,
    });
    return totals.expectedCash;
  }, [
    activeDrawer,
    shopTimezone,
    salesInvoices,
    salesReturns,
    customerPayments,
    invoicePayments,
    supplierPayments,
    expenses,
    ownerWithdrawals,
    employeeTransactions,
    shopWallets,
  ]);

  const syncDrawerSessionTotalsOnServer = useCallback(
    async (
      sb: NonNullable<typeof supabase>,
      sId: string,
      sessionId: string | null | undefined
    ) => {
      if (!sessionId) return;
      try {
        const rpcRes = await sb.rpc('recompute_drawer_session_totals', {
          p_session_id: sessionId,
        });
        if (!rpcRes.error) {
          const payload = rpcRes.data as {
            wallet_total?: number;
            wallet_breakdown?: Array<{ wallet_id?: string | null; name?: string; total?: number }>;
          } | null;
          if (payload && Array.isArray(payload.wallet_breakdown)) {
            const mappedBreakdown: WalletBreakdownRow[] = payload.wallet_breakdown.map((row) => ({
              walletId: row.wallet_id ?? null,
              name: String(row.name || 'غير محدد'),
              total: Number(row.total || 0),
            }));
            setDrawerSessions((prev) =>
              prev.map((d) =>
                d.id === sessionId ? { ...d, walletBreakdown: mappedBreakdown } : d
              )
            );
          } else if (payload && payload.wallet_total !== undefined) {
            const fallbackBreakdown = buildWalletBreakdown(
              [{ walletId: null, amount: Number(payload.wallet_total || 0) }],
              shopWallets
            );
            setDrawerSessions((prev) =>
              prev.map((d) =>
                d.id === sessionId ? { ...d, walletBreakdown: fallbackBreakdown } : d
              )
            );
          }
          return;
        }
        const missingRpc =
          rpcRes.error.code === '42883' || rpcRes.error.code === 'PGRST202';
        if (!missingRpc) {
          console.warn('recompute_drawer_session_totals warning:', rpcRes.error.message);
          return;
        }

        // Fallback before Migration 20 is applied: recompute exact session totals from movements
        const { data: sessionRow } = await sb
          .from('drawer_sessions')
          .select('id, opened_at, closed_at, opening_cash, actual_cash')
          .eq('id', sessionId)
          .eq('shop_id', sId)
          .maybeSingle();
        if (!sessionRow) return;

        const { data: nextSess } = await sb
          .from('drawer_sessions')
          .select('opened_at')
          .eq('shop_id', sId)
          .gt('opened_at', sessionRow.opened_at)
          .order('opened_at', { ascending: true })
          .limit(1)
          .maybeSingle();

        const [sInv, sRet, cPay, spPay, expR, wthR, empR] = await Promise.all([
          sb
            .from('sales_invoices')
            .select('drawer_session_id, created_at, status, deleted_at, payment_method, paid_amount')
            .eq('shop_id', sId)
            .is('deleted_at', null),
          sb
            .from('sales_returns')
            .select('drawer_session_id, created_at, refund_method, refund_amount')
            .eq('shop_id', sId),
          sb
            .from('customer_transactions')
            .select('payment_method, amount, created_at')
            .eq('shop_id', sId)
            .eq('transaction_type', 'payment'),
          sb
            .from('supplier_payments')
            .select('drawer_session_id, created_at, payment_date, payment_method, amount')
            .eq('shop_id', sId),
          sb
            .from('expenses')
            .select('drawer_session_id, created_at, expense_date, deleted_at, payment_method, is_cash, amount')
            .eq('shop_id', sId)
            .is('deleted_at', null),
          sb
            .from('owner_withdrawals')
            .select('drawer_session_id, created_at, withdrawal_date, deleted_at, payment_method, amount')
            .eq('shop_id', sId)
            .is('deleted_at', null),
          sb
            .from('employee_transactions')
            .select('created_at, date, type, amount')
            .eq('shop_id', sId),
        ]);

        const computed = computeDrawerSessionTotals({
          session: {
            id: sessionRow.id,
            openedAt: sessionRow.opened_at,
            closedAt: sessionRow.closed_at,
            openingCash: Number(sessionRow.opening_cash || 0),
            actualCash:
              sessionRow.actual_cash !== null && sessionRow.actual_cash !== undefined
                ? Number(sessionRow.actual_cash)
                : null,
          },
          nextSessionOpenedAt: nextSess?.opened_at || null,
          salesInvoices: (sInv.data || []).map((r: any) => ({
            drawerSessionId: r.drawer_session_id,
            createdAt: r.created_at,
            status: r.status,
            deletedAt: r.deleted_at,
            paymentMethod: r.payment_method,
            paidAmount: Number(r.paid_amount || 0),
          })),
          salesReturns: (sRet.data || []).map((r: any) => ({
            drawerSessionId: r.drawer_session_id,
            createdAt: r.created_at,
            refundMethod: r.refund_method,
            refundAmount: Number(r.refund_amount || 0),
          })),
          customerPayments: (cPay.data || []).map((r: any) => ({
            paymentMethod: r.payment_method,
            amount: Math.abs(Number(r.amount || 0)),
            createdAt: r.created_at,
          })),
          supplierPayments: (spPay.data || []).map((r: any) => ({
            drawerSessionId: r.drawer_session_id,
            createdAt: r.created_at,
            paymentDate: r.payment_date,
            paymentMethod: r.payment_method,
            amount: Number(r.amount || 0),
          })),
          expenses: (expR.data || []).map((r: any) => ({
            drawerSessionId: r.drawer_session_id,
            createdAt: r.created_at,
            date: r.expense_date,
            deletedAt: r.deleted_at,
            paymentMethod: r.payment_method,
            isCash: r.is_cash !== false,
            amount: Number(r.amount || 0),
          })),
          ownerWithdrawals: (wthR.data || []).map((r: any) => ({
            drawerSessionId: r.drawer_session_id,
            createdAt: r.created_at,
            date: r.withdrawal_date,
            deletedAt: r.deleted_at,
            paymentMethod: r.payment_method,
            amount: Number(r.amount || 0),
          })),
          employeeTransactions: (empR.data || []).map((r: any) => ({
            createdAt: r.created_at,
            date: r.date,
            type: r.type,
            amount: Number(r.amount || 0),
          })),
        });

        await sb
          .from('drawer_sessions')
          .update({
            cash_sales: computed.cashSales,
            wallet_total: computed.walletTotal,
            instapay_total: computed.instapayTotal,
            cash_returns: computed.cashReturns,
            cash_customer_debt_payments: computed.cashDebtPayments,
            cash_supplier_payments: computed.cashSupplierPayments,
            cash_expenses: computed.cashExpenses,
            cash_withdrawals: computed.cashWithdrawals,
            cash_employee_payments: computed.cashEmployeePayments,
            expected_cash: computed.expectedCash,
            difference: computed.difference,
          })
          .eq('id', sessionId)
          .eq('shop_id', sId);
      } catch (e) {
        console.warn('syncDrawerSessionTotalsOnServer failed:', e);
      }
    },
    []
  );

  const rolloverAttemptedDateRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isLoaded || isAuthChecking || !isAuthenticated) return;
    if (!can('drawer.open_close')) return;
    if (rolloverAttemptedDateRef.current === todayCalendarKey) return;

    const plan = resolveDailyDrawerRollover({
      todayKey: todayCalendarKey,
      timeZone: shopTimezone,
      drawerSessions,
      dailyCloses,
    });

    if (plan.hasTodaySession && plan.staleOpenSessions.length === 0) {
      rolloverAttemptedDateRef.current = todayCalendarKey;
      return;
    }

    rolloverAttemptedDateRef.current = todayCalendarKey;

    const runRollover = async () => {
      const nowIso = new Date().toISOString();
      // 1. إغلاق أي وردية عابرة لمنتصف الليل من يوم سابق على حساب يومها
      if (plan.staleOpenSessions.length > 0) {
        if (!supabase) {
          setDrawerSessions((prev) =>
            prev.map((d) => {
              const stale = plan.staleOpenSessions.find((st) => st.id === d.id);
              if (!stale) return d;
              const prevDayPreview = computeDailyClosePreview({
                closeDate: stale.openedDay,
                timeZone: shopTimezone,
                openingCash: d.openingCash,
                drawerSessions: prev,
                ownerWithdrawals: ownerWithdrawals.filter((w) => !w.deletedAt),
                salesInvoices: salesInvoices.filter((s) => !s.deletedAt),
                salesReturns,
                onlineOrders,
                shippingSettlements,
                expenses: expenses.filter((e) => !e.deletedAt),
                supplierPayments,
                employeeTransactions,
                closingAdjustments,
                invoicePayments,
              });
              return {
                ...d,
                status: 'closed' as const,
                closedAt: nowIso,
                expectedCash: prevDayPreview.expectedCash,
                closingNotes: d.closingNotes || `إغلاق تلقائي عند انتهاء يوم ${stale.openedDay}`,
              };
            })
          );
        } else if (shopId && userId) {
          for (const stale of plan.staleOpenSessions) {
            const staleSession = drawerSessions.find((d) => d.id === stale.id);
            if (!staleSession) continue;
            const prevDayPreview = computeDailyClosePreview({
              closeDate: stale.openedDay,
              timeZone: shopTimezone,
              openingCash: staleSession.openingCash,
              drawerSessions,
              ownerWithdrawals: ownerWithdrawals.filter((w) => !w.deletedAt),
              salesInvoices: salesInvoices.filter((s) => !s.deletedAt),
              salesReturns,
              onlineOrders,
              shippingSettlements,
              expenses: expenses.filter((e) => !e.deletedAt),
              supplierPayments,
              employeeTransactions,
              closingAdjustments,
              invoicePayments,
            });
            await supabase
              .from('drawer_sessions')
              .update({
                status: 'closed',
                closed_at: nowIso,
                expected_cash: prevDayPreview.expectedCash,
                closing_notes: `إغلاق تلقائي عند انتهاء يوم ${stale.openedDay}`,
                closed_by: userId,
                closed_by_name: currentUserName,
              })
              .eq('id', stale.id)
              .eq('shop_id', shopId);
            await syncDrawerSessionTotalsOnServer(supabase, shopId, stale.id);
          }
        }
      }

      // 2. فتح وردية اليوم الجديد تلقائياً برصيد النقدية المعدودة من اليوم السابق
      if (!plan.hasTodaySession) {
        const opening = round2(Math.max(0, plan.suggestedOpeningCash));
        const newId = generateUuid();
        const nextSessionNumber =
          drawerSessions.reduce((max, s) => Math.max(max, Number(s.sessionNumber || 0)), 0) + 1;
        const newSession: DrawerSession = {
          id: newId,
          sessionNumber: nextSessionNumber,
          openedAt: nowIso,
          status: 'open',
          openingCash: opening,
          cashSales: 0,
          cashReturns: 0,
          cashDebtPayments: 0,
          cashSupplierPayments: 0,
          cashExpenses: 0,
          cashWithdrawals: 0,
          cashEmployeePayments: 0,
          expectedCash: opening,
          actualCash: null,
          difference: null,
          walletTotal: 0,
          instapayTotal: 0,
          openedByName: currentUserName,
        };
        if (!supabase) {
          setDrawerSessions((prev) => [newSession, ...prev]);
        } else if (shopId && userId) {
          const { error } = await supabase.from('drawer_sessions').insert({
            id: newId,
            shop_id: shopId,
            status: 'open',
            opened_at: nowIso,
            opening_cash: opening,
            expected_cash: opening,
            opened_by: userId,
            opened_by_name: currentUserName,
          });
          if (!error) {
            await hydrateFromSupabase(userId, userEmail);
          }
        }
      } else if (plan.staleOpenSessions.length > 0 && supabase && userId) {
        await hydrateFromSupabase(userId, userEmail);
      }
    };

    void runRollover();
  }, [
    isLoaded,
    isAuthChecking,
    isAuthenticated,
    todayCalendarKey,
    shopTimezone,
    drawerSessions,
    dailyCloses,
    can,
    supabase,
    shopId,
    userId,
    userEmail,
    currentUserName,
    ownerWithdrawals,
    salesInvoices,
    salesReturns,
    onlineOrders,
    shippingSettlements,
    expenses,
    supplierPayments,
    employeeTransactions,
    closingAdjustments,
    hydrateFromSupabase,
  ]);

  const insertAuditRow = async (
    sb: NonNullable<typeof supabase>,
    sId: string,
    uId: string,
    action: string,
    tableName: string,
    details: string,
    recordId?: string
  ) => {
    const id = generateUuid();
    await sb.from('audit_logs').insert({
      id,
      shop_id: sId,
      table_name: tableName,
      record_id: recordId || id,
      action,
      new_data: { details },
      changed_by: uId,
      actor_name: currentUserName,
      actor_role: userRole,
    });
  };

  const pushLocalAudit = (action: string, tableName: string, details: string) => {
    const newLog: AuditLog = {
      id: generateUuid(),
      action,
      tableName,
      details,
      changedBy: userId || 'local-user',
      actorName: currentUserName,
      actorRole: userRole,
      createdAt: new Date().toISOString(),
    };
    setAuditLogs((prev) => [newLog, ...prev.slice(0, 299)]);
  };

  // الدالة المشتركة الوحيدة لتعديل المخزون وتسجيل سطر في جدول stock_movements
  const applyStockMovementOnServer = async (
    sb: NonNullable<typeof supabase>,
    params: {
      productId: string;
      movementType: StockMovementType;
      quantityDelta: number;
      unitCost?: number | null;
      referenceType?: StockReferenceType | null;
      referenceId?: string | null;
      note?: string | null;
      allowZeroBase?: boolean;
      actionLabel?: string;
    }
  ) => {
    const delta = Number(params.quantityDelta.toFixed(2));
    if (!Number.isFinite(delta) || delta === 0) return;
    assertSupabaseOk(
      await sb.rpc('apply_stock_movement', {
        p_product_id: params.productId,
        p_movement_type: params.movementType,
        p_quantity_delta: delta,
        p_unit_cost:
          params.unitCost !== undefined && params.unitCost !== null
            ? Number(params.unitCost.toFixed(2))
            : null,
        p_reference_type: params.referenceType || null,
        p_reference_id: params.referenceId || null,
        p_note: params.note || null,
        p_allow_zero_base: Boolean(params.allowZeroBase),
      }),
      params.actionLabel || 'تسجيل حركة المخزون'
    );
  };

  const recordLocalStockMovements = (
    entries: Array<{
      productId: string;
      movementType: StockMovementType;
      quantityDelta: number;
      unitCost?: number | null;
      referenceType?: StockReferenceType | null;
      referenceId?: string | null;
      balanceAfter: number;
      note?: string;
    }>
  ) => {
    const nowIso = new Date().toISOString();
    const newRows: StockMovement[] = entries
      .filter((e) => Number(e.quantityDelta.toFixed(2)) !== 0)
      .map((e) => ({
        id: generateUuid(),
        productId: e.productId,
        createdAt: nowIso,
        movementType: e.movementType,
        quantityDelta: Number(e.quantityDelta.toFixed(2)),
        unitCost:
          e.unitCost !== undefined && e.unitCost !== null ? Number(e.unitCost.toFixed(2)) : null,
        referenceType: e.referenceType || null,
        referenceId: e.referenceId || null,
        balanceAfter: Number(e.balanceAfter.toFixed(2)),
        note: e.note || '',
        createdBy: userId || null,
        createdByName: currentUserName,
      }));
    if (newRows.length > 0) {
      setStockMovements((prev) => [...newRows, ...prev]);
    }
  };

  // 0. شجرة أقسام المنتجات
  const getCategoryPath = useCallback(
    (id: string | null | undefined) => computeCategoryPath(categories, id),
    [categories]
  );

  const getCategorySubtreeIds = useCallback(
    (id: string | null | undefined) => computeCategorySubtreeIds(categories, id),
    [categories]
  );

  const addCategory = async (input: {
    name: string;
    parentId?: string | null;
    sortOrder?: number;
  }): Promise<ActionResult & { category?: Category }> => {
    const denied = denyIfUnauthorized('categories.manage');
    if (denied) return denied;

    const cleanName = (input.name || '').trim();
    if (!cleanName) {
      const msg = 'يجب إدخال اسم القسم.';
      errorToast(msg);
      return { ok: false, error: msg };
    }

    const parentId = input.parentId || null;
    if (parentId) {
      const parentExists = categories.some((c) => c.id === parentId);
      if (!parentExists) {
        const msg = 'القسم الأب غير موجود.';
        errorToast(msg);
        return { ok: false, error: msg };
      }
      const depthCheck = checkCategoryMoveValidity(categories, '__new__', parentId);
      if (!depthCheck.valid) {
        const msg = depthCheck.reason || 'تعذر إضافة القسم الفرعي.';
        errorToast(msg);
        return { ok: false, error: msg };
      }
    }

    if (hasDuplicateSiblingName(categories, cleanName, parentId)) {
      const msg = `يوجد قسم بنفس الاسم "${cleanName}" تحت نفس القسم الأب بالفعل.`;
      errorToast(msg);
      return { ok: false, error: msg };
    }

    const siblingOrders = categories
      .filter((c) => (c.parentId || null) === parentId)
      .map((c) => c.sortOrder ?? 100);
    const nextOrder =
      input.sortOrder !== undefined
        ? Number(input.sortOrder)
        : siblingOrders.length > 0
          ? Math.max(...siblingOrders) + 10
          : 100;

    const newCategory: Category = {
      id: generateUuid(),
      name: cleanName,
      parentId,
      sortOrder: nextOrder,
    };

    if (!supabase) {
      setCategories((prev) => sortCategories([...prev, newCategory]));
      pushLocalAudit('CREATE', 'categories', `إضافة قسم جديد: ${cleanName}`);
      successToast(`تم إضافة القسم "${cleanName}" بنجاح`);
      return { ok: true, category: newCategory };
    }

    const prevCategories = categories;
    setCategories((prev) => sortCategories([...prev, newCategory]));

    const res = await runSupabaseWrite('إضافة قسم', async (sb, sId, uId) => {
      assertSupabaseOk(
        await sb.from('categories').insert({
          id: newCategory.id,
          shop_id: sId,
          name: newCategory.name,
          parent_id: newCategory.parentId,
          sort_order: newCategory.sortOrder,
        }),
        'إضافة القسم'
      );
      await insertAuditRow(
        sb,
        sId,
        uId,
        'CREATE',
        'categories',
        `إضافة قسم جديد: ${newCategory.name}`,
        newCategory.id
      );
    });

    if (!res.ok) {
      setCategories(prevCategories);
      return res;
    }
    return { ok: true, category: newCategory };
  };

  const updateCategory = async (
    id: string,
    updates: { name?: string; parentId?: string | null; sortOrder?: number }
  ): Promise<ActionResult> => {
    const denied = denyIfUnauthorized('categories.manage');
    if (denied) return denied;

    const current = categories.find((c) => c.id === id);
    if (!current) {
      const msg = 'القسم غير موجود.';
      errorToast(msg);
      return { ok: false, error: msg };
    }

    const nextName = updates.name !== undefined ? updates.name.trim() : current.name;
    if (!nextName) {
      const msg = 'يجب إدخال اسم القسم.';
      errorToast(msg);
      return { ok: false, error: msg };
    }

    const nextParentId = updates.parentId !== undefined ? updates.parentId || null : current.parentId;
    const nextSortOrder =
      updates.sortOrder !== undefined ? Number(updates.sortOrder) : current.sortOrder;

    if (updates.parentId !== undefined) {
      const moveCheck = checkCategoryMoveValidity(categories, id, nextParentId);
      if (!moveCheck.valid) {
        const msg = moveCheck.reason || 'لا يمكن نقل القسم إلى هذا الموقع.';
        errorToast(msg);
        return { ok: false, error: msg };
      }
    }

    if (hasDuplicateSiblingName(categories, nextName, nextParentId, id)) {
      const msg = `يوجد قسم بنفس الاسم "${nextName}" تحت نفس القسم الأب بالفعل.`;
      errorToast(msg);
      return { ok: false, error: msg };
    }

    const prevCategories = categories;
    const prevProducts = products;
    const renamed = nextName !== current.name;

    setCategories((prev) =>
      sortCategories(
        prev.map((c) =>
          c.id === id
            ? { ...c, name: nextName, parentId: nextParentId, sortOrder: nextSortOrder }
            : c
        )
      )
    );
    if (renamed) {
      setProducts((prev) =>
        prev.map((p) => (p.categoryId === id ? { ...p, category: nextName } : p))
      );
    }

    if (!supabase) {
      pushLocalAudit('UPDATE', 'categories', `تعديل قسم: ${current.name} ← ${nextName}`);
      successToast('تم حفظ تعديل القسم بنجاح');
      return { ok: true };
    }

    const res = await runSupabaseWrite('تعديل قسم', async (sb, sId, uId) => {
      const dbUpdates: Record<string, any> = {};
      if (updates.name !== undefined) dbUpdates.name = nextName;
      if (updates.parentId !== undefined) dbUpdates.parent_id = nextParentId;
      if (updates.sortOrder !== undefined) dbUpdates.sort_order = nextSortOrder;

      assertSupabaseOk(
        await sb.from('categories').update(dbUpdates).eq('id', id).eq('shop_id', sId),
        'تعديل القسم'
      );
      await insertAuditRow(
        sb,
        sId,
        uId,
        'UPDATE',
        'categories',
        `تعديل قسم "${current.name}"${renamed ? ` إلى "${nextName}"` : ''}`,
        id
      );
    });

    if (!res.ok) {
      setCategories(prevCategories);
      if (renamed) setProducts(prevProducts);
    }
    return res;
  };

  const deleteCategory = async (id: string): Promise<ActionResult> => {
    const denied = denyIfUnauthorized('categories.manage');
    if (denied) return denied;

    const current = categories.find((c) => c.id === id);
    if (!current) {
      const msg = 'القسم غير موجود.';
      errorToast(msg);
      return { ok: false, error: msg };
    }

    const guard = getCategoryDeleteBlockReason(
      categories,
      products.filter((p) => !p.deletedAt),
      id
    );
    if (!guard.canDelete) {
      const msg = guard.message || 'لا يمكن حذف هذا القسم حالياً.';
      errorToast(msg);
      return { ok: false, error: msg };
    }

    const prevCategories = categories;
    setCategories((prev) => prev.filter((c) => c.id !== id));

    if (!supabase) {
      pushLocalAudit('DELETE', 'categories', `حذف قسم: ${current.name}`);
      successToast(`تم حذف القسم "${current.name}" بنجاح`);
      return { ok: true };
    }

    const res = await runSupabaseWrite('حذف قسم', async (sb, sId, uId) => {
      assertSupabaseOk(
        await sb
          .from('categories')
          .update({ deleted_at: new Date().toISOString() })
          .eq('id', id)
          .eq('shop_id', sId),
        'حذف القسم'
      );
      await insertAuditRow(
        sb,
        sId,
        uId,
        'DELETE',
        'categories',
        `حذف قسم (Soft Delete): ${current.name}`,
        id
      );
    });

    if (!res.ok) setCategories(prevCategories);
    return res;
  };

  // 0b. التجهيزات (مفعّلة لأنشطة المطاعم فقط)
  const denyIfPreparationsDisabled = (): ActionResult | null => {
    if (!features.preparations) {
      const msg = 'التجهيزات غير مفعّلة لنوع نشاط هذا المحل';
      errorToast(msg);
      return { ok: false, error: msg };
    }
    return null;
  };

  const sortPreparationsList = (list: Preparation[]): Preparation[] =>
    [...list].sort((a, b) => {
      const diff = (a.sortOrder ?? 100) - (b.sortOrder ?? 100);
      if (diff !== 0) return diff;
      return (a.name || '').localeCompare(b.name || '', 'ar');
    });

  const getProductPreparations = useCallback(
    (product: Product | null | undefined): Preparation[] => {
      if (!features.preparations || !product || !Array.isArray(product.preparationIds) || product.preparationIds.length === 0) {
        return [];
      }
      const allowed = new Set(product.preparationIds);
      return sortPreparationsList(
        preparations.filter((pr) => !pr.deletedAt && pr.isActive && allowed.has(pr.id))
      );
    },
    [features.preparations, preparations]
  );

  const addPreparation = async (input: {
    name: string;
    priceDelta?: number;
    sortOrder?: number;
    isActive?: boolean;
  }): Promise<ActionResult & { preparation?: Preparation }> => {
    const disabled = denyIfPreparationsDisabled();
    if (disabled) return disabled;
    const denied = denyIfUnauthorized('preparations.manage');
    if (denied) return denied;

    const cleanName = (input.name || '').trim();
    if (!cleanName) {
      const msg = 'يرجى إدخال اسم التجهيز.';
      errorToast(msg);
      return { ok: false, error: msg };
    }

    const dup = preparations.some(
      (pr) => !pr.deletedAt && pr.name.trim().toLowerCase() === cleanName.toLowerCase()
    );
    if (dup) {
      const msg = `التجهيز "${cleanName}" موجود بالفعل.`;
      errorToast(msg);
      return { ok: false, error: msg };
    }

    const priceDelta = Number((input.priceDelta ?? 0).toFixed(2));
    if (!Number.isFinite(priceDelta) || priceDelta < 0) {
      const msg = 'قيمة زيادة السعر يجب أن تكون صفراً أو أكبر.';
      errorToast(msg);
      return { ok: false, error: msg };
    }

    const existingOrders = preparations.filter((pr) => !pr.deletedAt).map((pr) => pr.sortOrder ?? 100);
    const nextOrder =
      input.sortOrder !== undefined
        ? Number(input.sortOrder)
        : existingOrders.length > 0
          ? Math.max(...existingOrders) + 10
          : 100;

    const newPrep: Preparation = {
      id: generateUuid(),
      name: cleanName,
      priceDelta,
      sortOrder: nextOrder,
      isActive: input.isActive !== false,
      createdAt: new Date().toISOString(),
      deletedAt: null,
    };

    if (!supabase) {
      setPreparations((prev) => sortPreparationsList([...prev, newPrep]));
      pushLocalAudit('CREATE', 'preparations', `إضافة تجهيز جديد: ${cleanName}`);
      successToast(`تم إضافة التجهيز "${cleanName}" بنجاح`);
      return { ok: true, preparation: newPrep };
    }

    const prevPreparations = preparations;
    setPreparations((prev) => sortPreparationsList([...prev, newPrep]));

    const res = await runSupabaseWrite('إضافة تجهيز', async (sb, sId, uId) => {
      assertSupabaseOk(
        await sb.from('preparations').insert({
          id: newPrep.id,
          shop_id: sId,
          name: newPrep.name,
          price_delta: newPrep.priceDelta,
          sort_order: newPrep.sortOrder,
          is_active: newPrep.isActive,
        }),
        'إضافة التجهيز'
      );
      await insertAuditRow(
        sb,
        sId,
        uId,
        'CREATE',
        'preparations',
        `إضافة تجهيز جديد: ${newPrep.name}`,
        newPrep.id
      );
    });

    if (!res.ok) {
      setPreparations(prevPreparations);
      return res;
    }
    return { ok: true, preparation: newPrep };
  };

  const updatePreparation = async (
    id: string,
    updates: { name?: string; priceDelta?: number; sortOrder?: number; isActive?: boolean }
  ): Promise<ActionResult> => {
    const disabled = denyIfPreparationsDisabled();
    if (disabled) return disabled;
    const denied = denyIfUnauthorized('preparations.manage');
    if (denied) return denied;

    const current = preparations.find((pr) => pr.id === id && !pr.deletedAt);
    if (!current) {
      const msg = 'التجهيز غير موجود.';
      errorToast(msg);
      return { ok: false, error: msg };
    }

    const nextName = updates.name !== undefined ? updates.name.trim() : current.name;
    if (!nextName) {
      const msg = 'يرجى إدخال اسم التجهيز.';
      errorToast(msg);
      return { ok: false, error: msg };
    }

    const dup = preparations.some(
      (pr) => !pr.deletedAt && pr.id !== id && pr.name.trim().toLowerCase() === nextName.toLowerCase()
    );
    if (dup) {
      const msg = `التجهيز "${nextName}" موجود بالفعل.`;
      errorToast(msg);
      return { ok: false, error: msg };
    }

    const nextDelta =
      updates.priceDelta !== undefined ? Number(updates.priceDelta.toFixed(2)) : current.priceDelta;
    if (!Number.isFinite(nextDelta) || nextDelta < 0) {
      const msg = 'قيمة زيادة السعر يجب أن تكون صفراً أو أكبر.';
      errorToast(msg);
      return { ok: false, error: msg };
    }

    const nextSortOrder =
      updates.sortOrder !== undefined ? Number(updates.sortOrder) : current.sortOrder;
    const nextIsActive = updates.isActive !== undefined ? updates.isActive : current.isActive;

    const prevPreparations = preparations;
    setPreparations((prev) =>
      sortPreparationsList(
        prev.map((pr) =>
          pr.id === id
            ? {
                ...pr,
                name: nextName,
                priceDelta: nextDelta,
                sortOrder: nextSortOrder,
                isActive: nextIsActive,
              }
            : pr
        )
      )
    );

    if (!supabase) {
      pushLocalAudit('UPDATE', 'preparations', `تعديل تجهيز: ${current.name} ← ${nextName}`);
      successToast('تم حفظ تعديل التجهيز بنجاح');
      return { ok: true };
    }

    const res = await runSupabaseWrite('تعديل تجهيز', async (sb, sId, uId) => {
      const dbUpdates: Record<string, any> = { updated_at: new Date().toISOString() };
      if (updates.name !== undefined) dbUpdates.name = nextName;
      if (updates.priceDelta !== undefined) dbUpdates.price_delta = nextDelta;
      if (updates.sortOrder !== undefined) dbUpdates.sort_order = nextSortOrder;
      if (updates.isActive !== undefined) dbUpdates.is_active = nextIsActive;

      assertSupabaseOk(
        await sb.from('preparations').update(dbUpdates).eq('id', id).eq('shop_id', sId),
        'تعديل التجهيز'
      );
      await insertAuditRow(
        sb,
        sId,
        uId,
        'UPDATE',
        'preparations',
        `تعديل تجهيز "${current.name}"`,
        id
      );
    });

    if (!res.ok) setPreparations(prevPreparations);
    return res;
  };

  const deletePreparation = async (id: string): Promise<ActionResult> => {
    const disabled = denyIfPreparationsDisabled();
    if (disabled) return disabled;
    const denied = denyIfUnauthorized('preparations.manage');
    if (denied) return denied;

    const current = preparations.find((pr) => pr.id === id && !pr.deletedAt);
    if (!current) {
      const msg = 'التجهيز غير موجود.';
      errorToast(msg);
      return { ok: false, error: msg };
    }

    const prevPreparations = preparations;
    const prevProducts = products;
    setPreparations((prev) => prev.filter((pr) => pr.id !== id));
    setProducts((prev) =>
      prev.map((p) =>
        p.preparationIds?.includes(id)
          ? { ...p, preparationIds: p.preparationIds.filter((pid) => pid !== id) }
          : p
      )
    );

    if (!supabase) {
      pushLocalAudit('DELETE', 'preparations', `حذف تجهيز: ${current.name}`);
      successToast(`تم حذف التجهيز "${current.name}" بنجاح`);
      return { ok: true };
    }

    const res = await runSupabaseWrite('حذف تجهيز', async (sb, sId, uId) => {
      assertSupabaseOk(
        await sb
          .from('preparations')
          .update({ deleted_at: new Date().toISOString(), updated_at: new Date().toISOString() })
          .eq('id', id)
          .eq('shop_id', sId),
        'حذف التجهيز'
      );
      await insertAuditRow(
        sb,
        sId,
        uId,
        'DELETE',
        'preparations',
        `حذف تجهيز (Soft Delete): ${current.name}`,
        id
      );
    });

    if (!res.ok) {
      setPreparations(prevPreparations);
      setProducts(prevProducts);
    }
    return res;
  };

  const setProductPreparations = async (
    productId: string,
    ids: string[]
  ): Promise<ActionResult> => {
    const disabled = denyIfPreparationsDisabled();
    if (disabled) return disabled;
    const denied = denyIfUnauthorized('preparations.manage');
    if (denied) return denied;

    const prod = products.find((p) => p.id === productId && !p.deletedAt);
    if (!prod) {
      const msg = 'الصنف غير موجود.';
      errorToast(msg);
      return { ok: false, error: msg };
    }

    const validIds = new Set(preparations.filter((pr) => !pr.deletedAt).map((pr) => pr.id));
    const cleanIds = Array.from(new Set(ids.filter((pid) => validIds.has(pid))));

    const prevProducts = products;
    setProducts((prev) =>
      prev.map((p) => (p.id === productId ? { ...p, preparationIds: cleanIds } : p))
    );

    if (!supabase) {
      pushLocalAudit(
        'UPDATE',
        'product_preparations',
        `تحديث تجهيزات الصنف "${prod.name}" (${cleanIds.length})`
      );
      successToast('تم حفظ تجهيزات الصنف بنجاح');
      return { ok: true };
    }

    const res = await runSupabaseWrite('تحديث تجهيزات الصنف', async (sb, sId, uId) => {
      assertSupabaseOk(
        await sb
          .from('product_preparations')
          .delete()
          .eq('shop_id', sId)
          .eq('product_id', productId),
        'مسح روابط التجهيزات السابقة'
      );
      if (cleanIds.length > 0) {
        assertSupabaseOk(
          await sb.from('product_preparations').insert(
            cleanIds.map((prepId) => ({
              shop_id: sId,
              product_id: productId,
              preparation_id: prepId,
            }))
          ),
          'ربط التجهيزات بالصنف'
        );
      }
      await insertAuditRow(
        sb,
        sId,
        uId,
        'UPDATE',
        'product_preparations',
        `تحديث تجهيزات الصنف "${prod.name}" (${cleanIds.length})`,
        productId
      );
    });

    if (!res.ok) setProducts(prevProducts);
    return res;
  };

  // 1. المنتجات
  const addProduct = async (
    data: Omit<Product, 'id' | 'createdAt' | 'currentStock' | 'preparationIds'> & {
      preparationIds?: string[];
    }
  ): Promise<ActionResult> => {
    const denied = denyIfUnauthorized('products.create');
    if (denied) return denied;

    const cleanCategoryId = (data.categoryId || '').trim();
    if (!cleanCategoryId) {
      const msg = 'يجب اختيار قسم للصنف';
      errorToast(msg);
      return { ok: false, error: msg };
    }

    const matchedCategory = categories.find((c) => c.id === cleanCategoryId);
    const resolvedCategoryName = matchedCategory?.name || data.category || 'عام';
    const requestedPrepIds =
      features.preparations && Array.isArray(data.preparationIds)
        ? Array.from(new Set(data.preparationIds.filter(Boolean)))
        : [];

    const cleanBarcode = (data.barcode || '').trim();
    if (cleanBarcode) {
      const dup = products.find(
        (p) => !p.deletedAt && (p.barcode || '').trim().toLowerCase() === cleanBarcode.toLowerCase()
      );
      if (dup) {
        const msg = `الباركود "${cleanBarcode}" مستخدم بالفعل للصنف "${dup.name}". لا يمكن تكرار نفس الباركود داخل المتجر.`;
        errorToast(msg);
        return { ok: false, error: msg };
      }
    }

    const openingQty = Number((data.openingStock || 0).toFixed(2));
    if (openingQty > 0) {
      const locked = denyIfDateLocked(getTodayDateKey(shopTimezone));
      if (locked) return locked;
    }

    const prodId = generateUuid();
    const unitCost = Number(((data.costPrice || 0) + (data.extraCost || 0)).toFixed(2));
    const newProduct: Product = {
      ...data,
      categoryId: cleanCategoryId,
      category: resolvedCategoryName,
      preparationIds: requestedPrepIds,
      barcode: cleanBarcode,
      id: prodId,
      openingStock: openingQty,
      currentStock: openingQty,
      createdAt: new Date().toISOString(),
    };

    if (!supabase) {
      setProducts((prev) => [newProduct, ...prev]);
      if (openingQty > 0) {
        recordLocalStockMovements([
          {
            productId: prodId,
            movementType: 'adjustment',
            quantityDelta: openingQty,
            unitCost,
            referenceType: 'opening_balance',
            referenceId: prodId,
            balanceAfter: openingQty,
            note: 'رصيد أول المدة عند إنشاء الصنف',
          },
        ]);
      }
      pushLocalAudit('CREATE', 'products', `إضافة منتج جديد: ${newProduct.name}`);
      successToast(`تم إضافة الصنف "${newProduct.name}" بنجاح`);
      return { ok: true };
    }

    const res = await runSupabaseWrite('إضافة منتج', async (sb, sId) => {
      const rpcData = assertSupabaseOk(
        await sb.rpc('create_product_with_opening_stock_v2', {
          p_name: newProduct.name,
          p_barcode: cleanBarcode || null,
          p_category_id: cleanCategoryId,
          p_cost_price: newProduct.costPrice,
          p_extra_cost: newProduct.extraCost,
          p_sale_price: newProduct.salePrice,
          p_opening_stock: newProduct.openingStock,
          p_min_stock_alert: newProduct.minStockAlert,
          p_unit: newProduct.unit || 'قطعة',
        }),
        'إضافة المنتج وتسجيل رصيد أول المدة ذرياً'
      ) as { product_id?: string } | null;

      const createdProductId = rpcData?.product_id;
      if (features.preparations && requestedPrepIds.length > 0 && createdProductId && can('preparations.manage')) {
        assertSupabaseOk(
          await sb.from('product_preparations').insert(
            requestedPrepIds.map((prepId) => ({
              shop_id: sId,
              product_id: createdProductId,
              preparation_id: prepId,
            }))
          ),
          'ربط التجهيزات بالصنف الجديد'
        );
      }

      if (createdProductId) {
        const persistedProduct: Product = { ...newProduct, id: createdProductId };
        setProducts((prev) =>
          prev.some((p) => p.id === createdProductId) ? prev : [persistedProduct, ...prev]
        );
      }
    });
    return res;
  };

  // تعديل يدوي لرصيد منتج عبر الدالة المشتركة الوحيدة
  const adjustProductStock = async (data: {
    productId: string;
    quantityDelta: number;
    note: string;
    movementType?: StockMovementType;
    unitCost?: number | null;
  }): Promise<ActionResult> => {
    const denied =
      !can('inventory.manage') && !can('products.edit')
        ? denyIfUnauthorized('inventory.manage')
        : null;
    if (denied) return denied;
    const lockedToday = denyIfDateLocked(getTodayDateKey(shopTimezone));
    if (lockedToday) return lockedToday;

    const delta = Number(data.quantityDelta.toFixed(2));
    if (!Number.isFinite(delta) || delta === 0) {
      return { ok: false, error: 'يجب إدخال كمية تعديل غير صفرية.' };
    }

    const prod = products.find((p) => p.id === data.productId);
    if (!prod) {
      return { ok: false, error: 'الصنف غير موجود.' };
    }

    const nextStock = Number((prod.currentStock + delta).toFixed(2));
    if (nextStock < 0) {
      return {
        ok: false,
        error: `لا يمكن تنفيذ التعديل: الرصيد الحالي (${prod.currentStock}) سيصبح سالباً (${nextStock}).`,
      };
    }

    const mvType: StockMovementType = data.movementType || 'adjustment';
    const unitCost =
      data.unitCost !== undefined && data.unitCost !== null
        ? Number(data.unitCost.toFixed(2))
        : Number((prod.costPrice + prod.extraCost).toFixed(2));
    const cleanNote = data.note.trim() || 'تعديل يدوي لرصيد المخزون';

    if (!supabase) {
      setProducts((prev) =>
        prev.map((p) => (p.id === prod.id ? { ...p, currentStock: nextStock } : p))
      );
      recordLocalStockMovements([
        {
          productId: prod.id,
          movementType: mvType,
          quantityDelta: delta,
          unitCost,
          referenceType: 'manual_edit',
          referenceId: prod.id,
          balanceAfter: nextStock,
          note: cleanNote,
        },
      ]);
      pushLocalAudit(
        'ADJUST_STOCK',
        'stock_movements',
        `تعديل يدوي لمخزون "${prod.name}" بمقدار ${delta > 0 ? `+${delta}` : delta} (${cleanNote})`
      );
      successToast('تم تسجيل حركة تعديل المخزون بنجاح');
      return { ok: true };
    }

    return runSupabaseWrite('تعديل مخزون الصنف', async (sb, sId, uId) => {
      await applyStockMovementOnServer(sb, {
        productId: prod.id,
        movementType: mvType,
        quantityDelta: delta,
        unitCost,
        referenceType: 'manual_edit',
        referenceId: prod.id,
        note: cleanNote,
        allowZeroBase: delta > 0,
        actionLabel: `تعديل رصيد "${prod.name}"`,
      });
      await insertAuditRow(
        sb,
        sId,
        uId,
        'ADJUST_STOCK',
        'stock_movements',
        `تعديل يدوي لمخزون "${prod.name}" بمقدار ${delta > 0 ? `+${delta}` : delta} (${cleanNote})`,
        prod.id
      );
    });
  };

  const updateProduct = async (id: string, updates: Partial<Product>): Promise<ActionResult> => {
    const denied = denyIfUnauthorized('products.edit');
    if (denied) return denied;
    if (updates.barcode !== undefined) {
      const cleanBarcode = updates.barcode.trim();
      if (cleanBarcode) {
        const dup = products.find(
          (p) =>
            !p.deletedAt &&
            p.id !== id &&
            (p.barcode || '').trim().toLowerCase() === cleanBarcode.toLowerCase()
        );
        if (dup) {
          const msg = `الباركود "${cleanBarcode}" مستخدم بالفعل للصنف "${dup.name}". لا يمكن تكرار نفس الباركود داخل المتجر.`;
          errorToast(msg);
          return { ok: false, error: msg };
        }
      }
    }
    // منع تمرير currentStock عند تعديل بيانات/سعر الصنف حتى لا يمسح خصومات البيع أو الأونلاين بالخطأ
    const { currentStock: _omitCurrentStock, ...rawUpdates } = updates;
    const safeUpdates: Partial<Product> = { ...rawUpdates };
    if (safeUpdates.categoryId) {
      const cat = categories.find((c) => c.id === safeUpdates.categoryId);
      if (cat && safeUpdates.category === undefined) {
        safeUpdates.category = cat.name;
      }
    }
    if (!supabase) {
      setProducts((prev) => prev.map((p) => (p.id === id ? { ...p, ...safeUpdates } : p)));
      pushLocalAudit('UPDATE', 'products', `تعديل بيانات المنتج معرف: ${id}`);
      successToast('تم حفظ تعديل الصنف بنجاح');
      return { ok: true };
    }

    const prevProducts = products;
    setProducts((prev) => prev.map((p) => (p.id === id ? { ...p, ...safeUpdates } : p)));

    const res = await runSupabaseWrite('تعديل منتج', async (sb, sId, uId) => {
      const dbUpdates: Record<string, any> = { updated_at: new Date().toISOString() };
      if (safeUpdates.name !== undefined) dbUpdates.name = safeUpdates.name;
      if (safeUpdates.barcode !== undefined) dbUpdates.barcode = safeUpdates.barcode;
      if (safeUpdates.categoryId) {
        dbUpdates.category_id = safeUpdates.categoryId;
      } else if (safeUpdates.category !== undefined) {
        dbUpdates.category_name = safeUpdates.category;
      }
      if (safeUpdates.costPrice !== undefined) dbUpdates.cost_price = safeUpdates.costPrice;
      if (safeUpdates.extraCost !== undefined) dbUpdates.extra_cost = safeUpdates.extraCost;
      if (safeUpdates.salePrice !== undefined) dbUpdates.sale_price = safeUpdates.salePrice;
      if (safeUpdates.minStockAlert !== undefined) dbUpdates.min_stock_alert = safeUpdates.minStockAlert;
      if (safeUpdates.unit !== undefined) dbUpdates.unit = safeUpdates.unit;
      assertSupabaseOk(
        await sb.from('products').update(dbUpdates).eq('id', id).eq('shop_id', sId),
        'تعديل المنتج'
      );
      if (features.preparations && safeUpdates.preparationIds !== undefined && can('preparations.manage')) {
        const cleanPrepIds = Array.from(new Set(safeUpdates.preparationIds.filter(Boolean)));
        assertSupabaseOk(
          await sb
            .from('product_preparations')
            .delete()
            .eq('shop_id', sId)
            .eq('product_id', id),
          'مسح روابط التجهيزات السابقة'
        );
        if (cleanPrepIds.length > 0) {
          assertSupabaseOk(
            await sb.from('product_preparations').insert(
              cleanPrepIds.map((prepId) => ({
                shop_id: sId,
                product_id: id,
                preparation_id: prepId,
              }))
            ),
            'تحديث روابط التجهيزات'
          );
        }
      }
      await insertAuditRow(sb, sId, uId, 'UPDATE', 'products', `تعديل بيانات المنتج معرف: ${id}`, id);
    });
    if (!res.ok) setProducts(prevProducts);
    return res;
  };

  const deleteProduct = async (id: string): Promise<ActionResult> => {
    const denied = denyIfUnauthorized('products.delete');
    if (denied) return denied;
    const deletedAt = new Date().toISOString();
    if (!supabase) {
      setProducts((prev) => prev.map((p) => (p.id === id ? { ...p, deletedAt } : p)));
      pushLocalAudit('DELETE', 'products', `حذف منتج معرف: ${id}`);
      successToast('تم حذف الصنف بنجاح');
      return { ok: true };
    }

    const prevProducts = products;
    setProducts((prev) => prev.map((p) => (p.id === id ? { ...p, deletedAt } : p)));

    const res = await runSupabaseWrite('حذف منتج', async (sb, sId, uId) => {
      assertSupabaseOk(
        await sb.from('products').update({ deleted_at: deletedAt }).eq('id', id).eq('shop_id', sId),
        'حذف المنتج'
      );
      await insertAuditRow(sb, sId, uId, 'DELETE', 'products', `حذف منتج (Soft Delete) معرف: ${id}`, id);
    });
    if (!res.ok) setProducts(prevProducts);
    return res;
  };

  // 2. العملاء
  const addCustomer = async (
    data: Omit<Customer, 'id' | 'createdAt' | 'currentBalance'> & { initialBalance?: number }
  ): Promise<ActionResult & { customer?: Customer }> => {
    const denied = denyIfUnauthorized('customers.create');
    if (denied) return denied;
    const custId = generateUuid();
    const newCustomer: Customer = {
      id: custId,
      name: data.name,
      phone: data.phone || '',
      creditLimit: data.creditLimit || 0,
      currentBalance: data.initialBalance || 0,
      notes: data.notes || '',
      createdAt: new Date().toISOString(),
    };

    if (!supabase) {
      setCustomers((prev) => [newCustomer, ...prev]);
      pushLocalAudit('CREATE', 'customers', `إضافة عميل جديد: ${newCustomer.name}`);
      successToast(`تم إضافة العميل "${newCustomer.name}"`);
      return { ok: true, customer: newCustomer };
    }

    const prevCustomers = customers;
    setCustomers((prev) => [newCustomer, ...prev]);

    const res = await runSupabaseWrite('إضافة عميل', async (sb, sId, uId) => {
      assertSupabaseOk(
        await sb.from('customers').insert({
          id: custId,
          shop_id: sId,
          name: newCustomer.name,
          phone: newCustomer.phone || null,
          credit_limit: newCustomer.creditLimit,
          current_balance: newCustomer.currentBalance,
          notes: newCustomer.notes || null,
        }),
        'إضافة العميل'
      );
      await insertAuditRow(sb, sId, uId, 'CREATE', 'customers', `إضافة عميل جديد: ${newCustomer.name}`, custId);
    });
    if (!res.ok) setCustomers(prevCustomers);
    return { ...res, customer: res.ok ? newCustomer : undefined };
  };

  const updateCustomer = async (id: string, updates: Partial<Customer>): Promise<ActionResult> => {
    const denied = denyIfUnauthorized('customers.edit');
    if (denied) return denied;
    if (!supabase) {
      setCustomers((prev) => prev.map((c) => (c.id === id ? { ...c, ...updates } : c)));
      return { ok: true };
    }

    return runSupabaseWrite('تعديل عميل', async (sb, sId) => {
      const dbUpdates: Record<string, any> = { updated_at: new Date().toISOString() };
      if (updates.name !== undefined) dbUpdates.name = updates.name;
      if (updates.phone !== undefined) dbUpdates.phone = updates.phone;
      if (updates.creditLimit !== undefined) dbUpdates.credit_limit = updates.creditLimit;
      if (updates.currentBalance !== undefined) dbUpdates.current_balance = updates.currentBalance;
      if (updates.notes !== undefined) dbUpdates.notes = updates.notes;
      assertSupabaseOk(
        await sb.from('customers').update(dbUpdates).eq('id', id).eq('shop_id', sId),
        'تعديل بيانات العميل'
      );
    });
  };

  const addCustomerPayment = async (
    customerId: string,
    amount: number,
    method: 'cash' | 'wallet' | 'instapay',
    notes?: string
  ): Promise<ActionResult> => {
    const denied = denyIfUnauthorized('customers.collect_payment');
    if (denied) return denied;
    const locked = denyIfDateLocked(getTodayDateKey(shopTimezone));
    if (locked) return locked;
    const targetCust = customers.find((c) => c.id === customerId);
    const updatedBal = targetCust
      ? Number(Math.max(0, targetCust.currentBalance - amount).toFixed(2))
      : 0;

    let updatedDrawerPayload: Record<string, number> | null = null;
    if (activeDrawer) {
      const newCashDebt =
        method === 'cash' ? activeDrawer.cashDebtPayments + amount : activeDrawer.cashDebtPayments;
      const newWallet =
        method === 'wallet' ? activeDrawer.walletTotal + amount : activeDrawer.walletTotal;
      const newInstapay =
        method === 'instapay' ? activeDrawer.instapayTotal + amount : activeDrawer.instapayTotal;
      const expected = calculateDrawerExpectedCash({
        openingCash: activeDrawer.openingCash,
        cashSales: activeDrawer.cashSales,
        cashDebtPayments: newCashDebt,
        cashExpenses: activeDrawer.cashExpenses,
        cashSupplierPayments: activeDrawer.cashSupplierPayments,
        cashReturns: activeDrawer.cashReturns,
        cashWithdrawals: activeDrawer.cashWithdrawals,
        cashEmployeePayments: activeDrawer.cashEmployeePayments || 0,
      }).expectedCash;

      updatedDrawerPayload = {
        cash_customer_debt_payments: newCashDebt,
        wallet_total: newWallet,
        instapay_total: newInstapay,
        expected_cash: expected,
      };
    }

    if (!supabase) {
      setCustomers((prev) =>
        prev.map((c) => (c.id === customerId ? { ...c, currentBalance: updatedBal } : c))
      );
      if (activeDrawer && updatedDrawerPayload) {
        setDrawerSessions((prev) =>
          prev.map((d) =>
            d.id === activeDrawer.id
              ? {
                ...d,
                cashDebtPayments: updatedDrawerPayload!.cash_customer_debt_payments,
                walletTotal: updatedDrawerPayload!.wallet_total,
                instapayTotal: updatedDrawerPayload!.instapay_total,
                expectedCash: updatedDrawerPayload!.expected_cash,
              }
              : d
          )
        );
      }
      pushLocalAudit('PAYMENT', 'customers', `تحصيل سداد دين عميل بقيمة ${amount} ج.م`);
      return { ok: true };
    }

    const activeDrawerId = activeDrawer?.id || null;
    return runSupabaseWrite('تحصيل سداد عميل', async (sb, sId, uId) => {
      assertSupabaseOk(
        await sb
          .from('customers')
          .update({ current_balance: updatedBal })
          .eq('id', customerId)
          .eq('shop_id', sId),
        'تحديث رصيد العميل'
      );
      assertSupabaseOk(
        await sb.from('customer_transactions').insert({
          shop_id: sId,
          customer_id: customerId,
          transaction_type: 'payment',
          amount: -Math.abs(amount),
          payment_method: method,
          notes: notes || null,
          created_by: uId,
        }),
        'تسجيل حركة العميل'
      );
      if (activeDrawerId) {
        await syncDrawerSessionTotalsOnServer(sb, sId, activeDrawerId);
      }
      await insertAuditRow(
        sb,
        sId,
        uId,
        'PAYMENT',
        'customers',
        `تحصيل سداد دين عميل بقيمة ${amount} ج.م بطريقة ${method} (${notes || ''})`,
        customerId
      );
    });
  };

  // 3. الموردين
  const addSupplier = async (
    data: Omit<Supplier, 'id' | 'createdAt' | 'owedBalance'> & { initialBalance?: number }
  ): Promise<ActionResult & { supplier?: Supplier }> => {
    const denied = denyIfUnauthorized('suppliers.manage');
    if (denied) return denied;
    const suppId = generateUuid();
    const newSupplier: Supplier = {
      id: suppId,
      name: data.name,
      company: data.company || '',
      phone: data.phone || '',
      owedBalance: data.initialBalance || 0,
      notes: data.notes || '',
      createdAt: new Date().toISOString(),
    };

    if (!supabase) {
      setSuppliers((prev) => [newSupplier, ...prev]);
      pushLocalAudit('CREATE', 'suppliers', `إضافة مورد جديد: ${newSupplier.name}`);
      return { ok: true, supplier: newSupplier };
    }

    const res = await runSupabaseWrite('إضافة مورد', async (sb, sId, uId) => {
      assertSupabaseOk(
        await sb.from('suppliers').insert({
          id: suppId,
          shop_id: sId,
          name: newSupplier.name,
          company: newSupplier.company || null,
          phone: newSupplier.phone || null,
          owed_balance: newSupplier.owedBalance,
          notes: newSupplier.notes || null,
        }),
        'إضافة المورد'
      );
      await insertAuditRow(sb, sId, uId, 'CREATE', 'suppliers', `إضافة مورد جديد: ${newSupplier.name}`, suppId);
    });
    return { ...res, supplier: res.ok ? newSupplier : undefined };
  };

  const updateSupplier = async (id: string, updates: Partial<Supplier>): Promise<ActionResult> => {
    if (!supabase) {
      setSuppliers((prev) => prev.map((s) => (s.id === id ? { ...s, ...updates } : s)));
      return { ok: true };
    }

    return runSupabaseWrite('تعديل مورد', async (sb, sId) => {
      const dbUpdates: Record<string, any> = { updated_at: new Date().toISOString() };
      if (updates.name !== undefined) dbUpdates.name = updates.name;
      if (updates.company !== undefined) dbUpdates.company = updates.company;
      if (updates.phone !== undefined) dbUpdates.phone = updates.phone;
      if (updates.owedBalance !== undefined) dbUpdates.owed_balance = updates.owedBalance;
      if (updates.notes !== undefined) dbUpdates.notes = updates.notes;
      assertSupabaseOk(
        await sb.from('suppliers').update(dbUpdates).eq('id', id).eq('shop_id', sId),
        'تعديل بيانات المورد'
      );
    });
  };

  const addSupplierPayment = async (
    supplierIdOrData:
      | string
      | {
        supplierId: string;
        amount: number;
        method: 'cash' | 'wallet' | 'instapay' | 'bank';
        date?: string;
        notes?: string;
        walletId?: string | null;
      },
    amountArg?: number,
    methodArg?: 'cash' | 'wallet' | 'instapay' | 'bank',
    notesArg?: string
  ): Promise<ActionResult> => {
    const denied = denyIfUnauthorized('suppliers.manage');
    if (denied) return denied;
    let targetSupplierId: string;
    let amount: number;
    let method: 'cash' | 'wallet' | 'instapay' | 'bank';
    let date: string;
    let notes: string;
    let requestedWalletId: string | null = null;

    if (typeof supplierIdOrData === 'object') {
      targetSupplierId = supplierIdOrData.supplierId;
      amount = Number((supplierIdOrData.amount || 0).toFixed(2));
      method = supplierIdOrData.method || 'cash';
      date = supplierIdOrData.date || getTodayDateKey(shopTimezone);
      notes = supplierIdOrData.notes || '';
      requestedWalletId = supplierIdOrData.walletId || null;
    } else {
      targetSupplierId = supplierIdOrData;
      amount = Number((amountArg || 0).toFixed(2));
      method = methodArg || 'cash';
      date = getTodayDateKey(shopTimezone);
      notes = notesArg || '';
    }

    if (amount <= 0) return { ok: false, error: 'يجب إدخال مبلغ سداد صحيح أكبر من صفر' };
    if (method === 'wallet' && getActiveWallets(shopWallets).length > 0 && !requestedWalletId) {
      return { ok: false, error: 'اختار المحفظة المستلمة أولاً.' };
    }
    const locked = denyIfDateLocked(date);
    if (locked) return locked;

    const supplier = suppliers.find((s) => s.id === targetSupplierId);
    const supplierName = supplier?.name || 'مورد';
    const nextOwedBalance = supplier
      ? Number((supplier.owedBalance - amount).toFixed(2))
      : -amount;

    const spayId = generateUuid();
    const resolvedWalletId = method === 'wallet' ? requestedWalletId : null;
    const newPayment: SupplierPayment = {
      id: spayId,
      supplierId: targetSupplierId,
      supplierName,
      amount,
      paymentMethod: method,
      walletId: resolvedWalletId,
      paymentDate: date,
      notes,
      drawerSessionId: activeDrawer?.id || null,
      createdAt: new Date().toISOString(),
    };

    let updatedSupCash: { cash_supplier_payments: number; expected_cash: number } | null = null;
    if (activeDrawer && method === 'cash') {
      const newSupplierPays = activeDrawer.cashSupplierPayments + amount;
      const expected = calculateDrawerExpectedCash({
        openingCash: activeDrawer.openingCash,
        cashSales: activeDrawer.cashSales,
        cashDebtPayments: activeDrawer.cashDebtPayments,
        cashExpenses: activeDrawer.cashExpenses,
        cashSupplierPayments: newSupplierPays,
        cashReturns: activeDrawer.cashReturns,
        cashWithdrawals: activeDrawer.cashWithdrawals,
        cashEmployeePayments: activeDrawer.cashEmployeePayments || 0,
      }).expectedCash;
      updatedSupCash = { cash_supplier_payments: newSupplierPays, expected_cash: expected };
    }

    if (!supabase) {
      setSuppliers((prev) =>
        prev.map((s) => (s.id === targetSupplierId ? { ...s, owedBalance: nextOwedBalance } : s))
      );
      setSupplierPayments((prev) => [newPayment, ...prev]);
      if (activeDrawer && updatedSupCash) {
        setDrawerSessions((prev) =>
          prev.map((d) =>
            d.id === activeDrawer.id
              ? {
                ...d,
                cashSupplierPayments: updatedSupCash!.cash_supplier_payments,
                expectedCash: updatedSupCash!.expected_cash,
              }
              : d
          )
        );
      }
      pushLocalAudit('PAYMENT', 'suppliers', `سداد دفعة للمورد ${supplierName} بقيمة ${amount} ج.م`);
      return { ok: true };
    }

    const activeDrawerId = activeDrawer?.id || null;
    return runSupabaseWrite('سداد دفعة للمورد', async (sb, sId, uId) => {
      assertSupabaseOk(
        await sb
          .from('suppliers')
          .update({ owed_balance: nextOwedBalance })
          .eq('id', targetSupplierId)
          .eq('shop_id', sId),
        'تحديث رصيد المورد'
      );
      let supPayInsertRes = await sb.from('supplier_payments').insert({
        id: spayId,
        shop_id: sId,
        supplier_id: targetSupplierId,
        amount,
        payment_method: method,
        wallet_id: resolvedWalletId,
        payment_date: date,
        notes: notes || null,
        drawer_session_id: activeDrawerId,
        created_by: uId,
        created_by_name: currentUserName,
      });
      if (supPayInsertRes.error?.code === '42703' && !resolvedWalletId) {
        supPayInsertRes = await sb.from('supplier_payments').insert({
          id: spayId,
          shop_id: sId,
          supplier_id: targetSupplierId,
          amount,
          payment_method: method,
          payment_date: date,
          notes: notes || null,
          drawer_session_id: activeDrawerId,
          created_by: uId,
          created_by_name: currentUserName,
        });
      }
      assertSupabaseOk(supPayInsertRes, 'تسجيل سداد المورد');
      if (activeDrawerId) {
        await syncDrawerSessionTotalsOnServer(sb, sId, activeDrawerId);
      }
      await insertAuditRow(
        sb,
        sId,
        uId,
        'PAYMENT',
        'suppliers',
        `سداد دفعة للمورد ${supplierName} بقيمة ${amount} ج.م بطريقة ${method} بتاريخ ${date} (${notes || ''})`,
        spayId
      );
    });
  };

  // 4. فاتورة البيع
  const createSaleInvoice = async (data: {
    customerId?: string | null;
    customerName?: string;
    items: Array<{
      productId: string;
      preparationId?: string | null;
      quantity: number;
      unitPrice?: number;
      discount?: number;
    }>;
    overallDiscount?: number;
    paymentMethod: 'cash' | 'wallet' | 'instapay' | 'credit' | 'split' | 'pending';
    walletId?: string | null;
    paidAmount: number;
    notes?: string;
  }): Promise<{ ok: boolean; invoice: SaleInvoice | null; warning?: string; error?: string }> => {
    const denied = denyIfUnauthorized('pos.create');
    if (denied) return { ok: false, invoice: null, error: denied.error };
    const locked = denyIfDateLocked(getTodayDateKey(shopTimezone));
    if (locked) return { ok: false, invoice: null, error: locked.error };

    if (
      data.paymentMethod === 'wallet' &&
      getActiveWallets(shopWallets).length > 0 &&
      !data.walletId
    ) {
      return { ok: false, invoice: null, error: 'اختار المحفظة المستلمة أولاً.' };
    }

    const hasAnyDiscount =
      (data.overallDiscount || 0) > 0 || data.items.some((i) => (i.discount || 0) > 0);
    if (hasAnyDiscount && !can('pos.apply_discount')) {
      const msg = 'لا تملك صلاحية تطبيق خصم على الفاتورة';
      errorToast(msg);
      return { ok: false, invoice: null, error: msg };
    }

    if (!activeDrawer || activeDrawer.status !== 'open') {
      return {
        ok: false,
        invoice: null,
        warning: 'الدرج مقفل حالياً! لا يمكن إنشاء فواتير بيع جديدة حتى يتم إعادة فتح الدرج من قبل المالك.',
        error: 'الدرج مقفل حالياً! لا يمكن إنشاء فواتير بيع جديدة قبل فتح الدرج.',
      };
    }

    let warning: string | undefined;
    const processedItems: SaleInvoiceItem[] = [];
    const requestedMap = new Map<
      string,
      { id: string; name: string; quantity: number; localStock: number }
    >();

    for (const item of data.items) {
      if (!Number.isFinite(item.quantity) || item.quantity <= 0) {
        return {
          ok: false,
          invoice: null,
          error: 'يجب أن تكون الكمية المباعة أكبر من صفر.',
        };
      }
      const prod = products.find((p) => p.id === item.productId);
      if (!prod) {
        return {
          ok: false,
          invoice: null,
          error: 'أحد الأصناف المختارة في السلة غير موجود.',
        };
      }

      const prevEntry = requestedMap.get(prod.id);
      const nextRequestedQty = Number(((prevEntry?.quantity || 0) + item.quantity).toFixed(2));
      requestedMap.set(prod.id, {
        id: prod.id,
        name: prod.name,
        quantity: nextRequestedQty,
        localStock: prod.currentStock,
      });

      let preparationId: string | null = null;
      let preparationName: string | null = null;
      let preparationPrice = 0;

      if (item.preparationId) {
        if (!features.preparations) {
          return {
            ok: false,
            invoice: null,
            error: 'التجهيزات غير مفعّلة لنوع نشاط هذا المحل',
          };
        }
        const matchedPrep = preparations.find(
          (pr) => pr.id === item.preparationId && !pr.deletedAt && pr.isActive
        );
        const isLinkedToProduct =
          Boolean(matchedPrep) &&
          Array.isArray(prod.preparationIds) &&
          prod.preparationIds.includes(item.preparationId);

        if (!matchedPrep || !isLinkedToProduct) {
          return {
            ok: false,
            invoice: null,
            error: `التجهيز المختار غير صالح أو غير مرتبط بالصنف "${prod.name}".`,
          };
        }

        preparationId = matchedPrep.id;
        preparationName = matchedPrep.name;
        preparationPrice = Number((matchedPrep.priceDelta || 0).toFixed(2));
      }

      const expectedUnitPrice = Number((Number(prod.salePrice) + preparationPrice).toFixed(2));
      const unitCost = Number((prod.costPrice + prod.extraCost).toFixed(2));
      const unitPrice = item.unitPrice !== undefined ? Number(item.unitPrice) : expectedUnitPrice;
      const discount = Number(item.discount || 0);

      // حظر أي بند بسعر صفر أو سالب (مطلقاً)
      if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
        return {
          ok: false,
          invoice: null,
          error: `سعر بيع الصنف "${prod.name}" يجب أن يكون أكبر من صفر.`,
        };
      }

      // تقييد تعديل سعر الوحدة أو الخصم بصلاحية pos.apply_discount
      const priceWasEdited = Math.abs(unitPrice - expectedUnitPrice) > 0.009;
      if ((priceWasEdited || discount > 0) && !can('pos.apply_discount')) {
        return {
          ok: false,
          invoice: null,
          error: 'ليس لديك صلاحية تعديل سعر البيع أو تطبيق خصم على الفاتورة.',
        };
      }

      const lineTotal = Number(Math.max(0, item.quantity * unitPrice - discount).toFixed(2));
      const lineCost = Number((item.quantity * unitCost).toFixed(2));
      const lineProfit = Number((lineTotal - lineCost).toFixed(2));

      processedItems.push({
        id: generateUuid(),
        productId: prod.id,
        productName: prod.name,
        barcode: prod.barcode,
        preparationId,
        preparationName,
        preparationPrice,
        quantity: item.quantity,
        returnedQuantity: 0,
        unitCost,
        unitPrice,
        discount,
        lineTotal,
        lineCost,
        lineProfit,
      });
    }

    if (processedItems.length === 0) {
      return {
        ok: false,
        invoice: null,
        error: 'لا توجد أصناف صالحة في السلة لإصدار الفاتورة.',
      };
    }

    const sortedStockDeductions = Array.from(requestedMap.values()).sort((a, b) =>
      a.id.localeCompare(b.id)
    );

    // في الوضع المحلي فقط نفحص الرصيد المحلي مباشرة؛ أما مع Supabase فالمرجع النهائي هو القفل الذري بالقاعدة
    if (!supabase) {
      for (const req of sortedStockDeductions) {
        if (req.localStock <= 0) {
          return {
            ok: false,
            invoice: null,
            error: `لا يمكن إتمام البيع: رصيد الصنف "${req.name}" الحالي صفر.`,
          };
        }
        if (req.localStock < req.quantity) {
          return {
            ok: false,
            invoice: null,
            error: `لا يمكن إتمام البيع: الكمية المطلوبة (${req.quantity}) من "${req.name}" أكبر من الرصيد المتاح (${req.localStock}).`,
          };
        }
      }
    }

    const totals = calculateInvoiceTotals(
      processedItems.map((i) => ({
        quantity: i.quantity,
        unitCost: i.unitCost,
        unitPrice: i.unitPrice,
        discount: i.discount,
      })),
      data.overallDiscount || 0,
      data.paidAmount
    );

    if (Number(data.overallDiscount || 0) > 0 && !can('pos.apply_discount')) {
      return {
        ok: false,
        invoice: null,
        error: 'ليس لديك صلاحية تطبيق خصم إضافي على الفاتورة.',
      };
    }

    // حظر إنشاء أي دين أو بيع آجل/سداد جزئي على «عميل نقدي» بدون حساب عميل مسجل
    if (!data.customerId && (data.paymentMethod === 'credit' || totals.remainingDebt > 0)) {
      const msg =
        'يجب اختيار عميل مسجل قبل إتمام بيع آجل أو سداد جزئي يترتب عليه متبقي دين.';
      errorToast(msg);
      return {
        ok: false,
        invoice: null,
        error: msg,
      };
    }

    const invoiceYear = Number(getTodayDateKey(shopTimezone).slice(0, 4));
    const localAlloc = computeNextLocalSalesInvoiceNumber(
      salesInvoices.map((s) => s.invoiceNumber),
      invoiceYear,
      localInvoiceSeqByYearRef.current[invoiceYear] || 0
    );
    localInvoiceSeqByYearRef.current[invoiceYear] = localAlloc.seq;
    let invoiceNumber = localAlloc.invoiceNumber;
    const invId = generateUuid();

    const explicitCustomerName = (data.customerName || '').trim();
    let resolvedCustomerName = 'عميل نقدي';
    if (data.customerId) {
      const lookedUpName =
        explicitCustomerName ||
        (customers.find((c) => c.id === data.customerId)?.name || '').trim();
      if (!lookedUpName) {
        const msg = 'تعذر تحديد اسم العميل للفاتورة.';
        errorToast(msg);
        return { ok: false, invoice: null, error: msg };
      }
      resolvedCustomerName = lookedUpName;
    } else if (explicitCustomerName) {
      resolvedCustomerName = explicitCustomerName;
    }

    const newInvoice: SaleInvoice = {
      id: invId,
      invoiceNumber,
      customerId: data.customerId || null,
      customerName: resolvedCustomerName,
      items: processedItems,
      subtotal: totals.subtotal,
      discount: totals.discount,
      totalAmount: totals.totalAmount,
      totalCost: totals.totalCost,
      grossProfit: totals.grossProfit,
      paidAmount: totals.paidAmount,
      remainingAmount: totals.remainingDebt,
      paymentMethod: data.paymentMethod,
      walletId: data.paymentMethod === 'wallet' ? (data.walletId || null) : null,
      drawerSessionId: activeDrawer.id,
      notes: data.notes || '',
      status: 'completed',
      createdBy: userId,
      createdByName: currentUserName,
      createdAt: new Date().toISOString(),
    };

    const stockUpdates = processedItems.map((soldItem) => {
      const prod = products.find((p) => p.id === soldItem.productId)!;
      return {
        id: prod.id,
        nextStock: Number((prod.currentStock - soldItem.quantity).toFixed(2)),
      };
    });

    let nextCustomerBalance: number | null = null;
    if (data.customerId && totals.remainingDebt > 0 && data.paymentMethod !== 'pending') {
      const targetCust = customers.find((c) => c.id === data.customerId);
      if (targetCust) {
        nextCustomerBalance = Number((targetCust.currentBalance + totals.remainingDebt).toFixed(2));
        const check = checkCustomerCreditLimit(
          targetCust.currentBalance,
          totals.remainingDebt,
          targetCust.creditLimit
        );
        if (check.isExceeded) {
          warning =
            (warning ? warning + ' | ' : '') +
            `تنبيه ائتمان: العميل تجاوز حد الائتمان بمبلغ ${check.excessAmount} ج.م!`;
        }
      }
    }

    const isCash = data.paymentMethod === 'cash';
    const isWallet = data.paymentMethod === 'wallet';
    const isInstapay = data.paymentMethod === 'instapay';
    const cashAdd = isCash ? totals.paidAmount : data.paymentMethod === 'split' ? totals.paidAmount : 0;
    const walletAdd = isWallet ? totals.paidAmount : 0;
    const instapayAdd = isInstapay ? totals.paidAmount : 0;

    const nextCashSales = activeDrawer.cashSales + cashAdd;
    const nextWalletTotal = activeDrawer.walletTotal + walletAdd;
    const nextInstapayTotal = activeDrawer.instapayTotal + instapayAdd;
    const expected = calculateDrawerExpectedCash({
      openingCash: activeDrawer.openingCash,
      cashSales: nextCashSales,
      cashDebtPayments: activeDrawer.cashDebtPayments,
      cashExpenses: activeDrawer.cashExpenses,
      cashSupplierPayments: activeDrawer.cashSupplierPayments,
      cashReturns: activeDrawer.cashReturns,
      cashWithdrawals: activeDrawer.cashWithdrawals,
      cashEmployeePayments: activeDrawer.cashEmployeePayments || 0,
    }).expectedCash;

    const drawerUpdatePayload = {
      cash_sales: nextCashSales,
      wallet_total: nextWalletTotal,
      instapay_total: nextInstapayTotal,
      expected_cash: expected,
    };

    if (!supabase) {
      setProducts((prev) =>
        prev.map((p) => {
          const upd = stockUpdates.find((u) => u.id === p.id);
          return upd ? { ...p, currentStock: upd.nextStock } : p;
        })
      );
      recordLocalStockMovements(
        processedItems.map((soldItem) => {
          const upd = stockUpdates.find((u) => u.id === soldItem.productId);
          return {
            productId: soldItem.productId,
            movementType: 'sale_out',
            quantityDelta: -soldItem.quantity,
            unitCost: soldItem.unitCost,
            referenceType: 'sales_invoice',
            referenceId: invId,
            balanceAfter: upd ? upd.nextStock : 0,
            note: `فاتورة بيع #${invoiceNumber} - ${newInvoice.customerName}`,
          };
        })
      );
      if (data.customerId && nextCustomerBalance !== null) {
        setCustomers((prev) =>
          prev.map((c) => (c.id === data.customerId ? { ...c, currentBalance: nextCustomerBalance! } : c))
        );
      }
      setDrawerSessions((prev) =>
        prev.map((d) =>
          d.id === activeDrawer.id
            ? {
              ...d,
              cashSales: nextCashSales,
              walletTotal: nextWalletTotal,
              instapayTotal: nextInstapayTotal,
              expectedCash: expected,
            }
            : d
        )
      );
      setSalesInvoices((prev) => [newInvoice, ...prev]);
      pushLocalAudit('CREATE', 'sales_invoices', `إنشاء فاتورة بيع ${invoiceNumber}`);
      return { ok: true, invoice: newInvoice, warning };
    }

    const activeDrawerId = activeDrawer.id;
    let serverAllocatedInvoiceNumber: string | null = null;
    const writeRes = await runSupabaseWrite('حفظ فاتورة البيع', async (sb, sId, uId) => {
      // 0. فحص الأرصدة الحية في القاعدة قبل تخصيص أي رقم فاتورة حتى لا يحدث أي فراغ تسلسلي عند الفشل
      if (sortedStockDeductions.length > 0) {
        const liveRes = assertSupabaseOk(
          await sb
            .from('products')
            .select('id, name, current_stock')
            .eq('shop_id', sId)
            .is('deleted_at', null)
            .in(
              'id',
              sortedStockDeductions.map((d) => d.id)
            ),
          'فحص أرصدة الأصناف الحية'
        );
        const liveMap = new Map<string, { name: string; stock: number }>();
        (liveRes.data || []).forEach((row: any) => {
          liveMap.set(row.id, { name: row.name, stock: Number(row.current_stock || 0) });
        });
        for (const req of sortedStockDeductions) {
          const live = liveMap.get(req.id);
          if (!live) {
            throw new Error(`الصنف "${req.name}" غير موجود أو محذوف`);
          }
          if (live.stock <= 0) {
            throw new Error(`لا يمكن إتمام العملية: رصيد الصنف "${live.name}" الحالي صفر (0).`);
          }
          if (live.stock < req.quantity) {
            throw new Error(
              `لا يمكن إتمام العملية: الكمية المطلوبة (${req.quantity}) من الصنف "${live.name}" أكبر من الرصيد المتاح (${live.stock}).`
            );
          }
        }
      }

      const deductedSoFar: Array<{ id: string; quantity: number; unitCost: number }> = [];
      let invoicePersisted = false;
      try {
        // 1. خصم المخزون ذرياً وتسجيل حركة البيع قبل تخصيص رقم الفاتورة التسلسلي
        for (const ded of sortedStockDeductions) {
          const matchedLine = processedItems.find((it) => it.productId === ded.id);
          const itemCost = matchedLine ? matchedLine.unitCost : null;
          await applyStockMovementOnServer(sb, {
            productId: ded.id,
            movementType: 'sale_out',
            quantityDelta: -Number(ded.quantity.toFixed(2)),
            unitCost: itemCost,
            referenceType: 'sales_invoice',
            referenceId: invId,
            note: `فاتورة بيع - ${newInvoice.customerName}`,
            allowZeroBase: false,
            actionLabel: `خصم رصيد الصنف "${ded.name}"`,
          });
          deductedSoFar.push({ id: ded.id, quantity: ded.quantity, unitCost: itemCost ?? 0 });
        }

        // 2. توليد رقم فاتورة ذري وفريد مباشرة قبل إدراج الفاتورة لمنع التكرار وتجنب الفراغات عند الفشل
        const seqRes = assertSupabaseOk(
          await sb.rpc('next_sales_invoice_number', {
            p_shop_id: sId,
            p_year: invoiceYear,
          }),
          'توليد رقم الفاتورة التسلسلي'
        );
        if (seqRes.data && String(seqRes.data).trim()) {
          serverAllocatedInvoiceNumber = String(seqRes.data).trim();
          invoiceNumber = serverAllocatedInvoiceNumber;
          newInvoice.invoiceNumber = serverAllocatedInvoiceNumber;
        }

        // 3. إدراج رأس وبنود فاتورة البيع
        let headerInsertRes = await sb.from('sales_invoices').insert({
            id: invId,
            shop_id: sId,
            invoice_number: invoiceNumber,
            customer_id: data.customerId || null,
            customer_name: newInvoice.customerName,
            subtotal: newInvoice.subtotal,
            discount: newInvoice.discount,
            total_amount: newInvoice.totalAmount,
            total_cost: newInvoice.totalCost,
            gross_profit: newInvoice.grossProfit,
            paid_amount: newInvoice.paidAmount,
            remaining_amount: newInvoice.remainingAmount,
            payment_method: newInvoice.paymentMethod,
            wallet_id: newInvoice.walletId || null,
            status: newInvoice.status,
            drawer_session_id: activeDrawerId,
            notes: newInvoice.notes || null,
            created_by: uId,
            created_by_name: currentUserName,
          });
        if (headerInsertRes.error?.code === '42703' && !newInvoice.walletId) {
          headerInsertRes = await sb.from('sales_invoices').insert({
            id: invId,
            shop_id: sId,
            invoice_number: invoiceNumber,
            customer_id: data.customerId || null,
            customer_name: newInvoice.customerName,
            subtotal: newInvoice.subtotal,
            discount: newInvoice.discount,
            total_amount: newInvoice.totalAmount,
            total_cost: newInvoice.totalCost,
            gross_profit: newInvoice.grossProfit,
            paid_amount: newInvoice.paidAmount,
            remaining_amount: newInvoice.remainingAmount,
            payment_method: newInvoice.paymentMethod,
            status: newInvoice.status,
            drawer_session_id: activeDrawerId,
            notes: newInvoice.notes || null,
            created_by: uId,
            created_by_name: currentUserName,
          });
        }
        if (headerInsertRes.error?.code === '23514' && data.paymentMethod === 'pending') {
          throw new Error(
            'تعذر حفظ الفاتورة بحالة «معلقة» لأن تحديث قاعدة البيانات (Migration 0029: 20261229_000029_pending_payment_method.sql) لم يُطبَّق بعد. يرجى تشغيله أولاً.'
          );
        }
        assertSupabaseOk(headerInsertRes, 'حفظ رأس فاتورة البيع');
        invoicePersisted = true;

        if (processedItems.length > 0) {
          const itemRowsWithPrep = processedItems.map((it) => ({
            id: it.id,
            shop_id: sId,
            invoice_id: invId,
            product_id: it.productId,
            product_name: it.productName,
            barcode: it.barcode || null,
            preparation_id: it.preparationId ?? null,
            preparation_name: it.preparationName ?? null,
            preparation_price: Number(it.preparationPrice || 0),
            quantity: it.quantity,
            returned_quantity: 0,
            unit_cost: it.unitCost,
            unit_price: it.unitPrice,
            discount: it.discount,
            line_total: it.lineTotal,
            line_cost: it.lineCost,
            line_profit: it.lineProfit,
          }));

          const hasAnyPrep = processedItems.some((it) => Boolean(it.preparationId));
          let itemsInsertRes = await sb.from('sales_invoice_items').insert(itemRowsWithPrep);

          if (itemsInsertRes.error && itemsInsertRes.error.code === '42703') {
            if (hasAnyPrep) {
              throw new Error(
                'تعذر حفظ التجهيز على الفاتورة لأن تحديث قاعدة البيانات (Migration 0025) لم يُطبَّق بعد. يرجى تشغيله أولاً أو البيع بدون تجهيز.'
              );
            }
            const itemRowsBase = processedItems.map((it) => ({
              id: it.id,
              shop_id: sId,
              invoice_id: invId,
              product_id: it.productId,
              product_name: it.productName,
              barcode: it.barcode || null,
              quantity: it.quantity,
              returned_quantity: 0,
              unit_cost: it.unitCost,
              unit_price: it.unitPrice,
              discount: it.discount,
              line_total: it.lineTotal,
              line_cost: it.lineCost,
              line_profit: it.lineProfit,
            }));
            itemsInsertRes = await sb.from('sales_invoice_items').insert(itemRowsBase);
          }

          assertSupabaseOk(itemsInsertRes, 'حفظ بنود فاتورة البيع');
        }
      } catch (err) {
        // حذف ترويسة الفاتورة اليتيمة إن كان قد تم إدراجها ثم فشل إدراج البنود
        if (invoicePersisted) {
          try {
            const delRes = await sb
              .from('sales_invoices')
              .delete()
              .eq('id', invId)
              .eq('shop_id', sId);
            if (delRes.error) {
              console.error('Failed to delete orphan sales_invoices header:', delRes.error);
            }
          } catch (cleanupErr) {
            console.error('Exception deleting orphan sales_invoices header:', cleanupErr);
          }
        }
        // تحرير الرقم التسلسلي غير المستخدم إن فشل إدراج الفاتورة أو البنود حتى لا يُترك فراغ
        if (serverAllocatedInvoiceNumber) {
          try {
            const releaseRes = await sb.rpc('release_unused_sales_invoice_number', {
              p_shop_id: sId,
              p_invoice_number: serverAllocatedInvoiceNumber,
            });
            if (releaseRes?.error) {
              console.error('Failed to release unused sales invoice number:', releaseRes.error);
            }
          } catch (releaseErr) {
            console.error('Exception releasing unused sales invoice number:', releaseErr);
          }
        }
        // استرداد أي كميات خُصمت قبل فشل العملية عبر نفس الدالة المشتركة لمنع ضياع مخزون بدون فاتورة
        for (const comp of [...deductedSoFar].reverse()) {
          await applyStockMovementOnServer(sb, {
            productId: comp.id,
            movementType: 'return_in',
            quantityDelta: Number(comp.quantity.toFixed(2)),
            unitCost: comp.unitCost,
            referenceType: 'sales_invoice',
            referenceId: invId,
            note: `استرداد تلقائي لفشل حفظ الفاتورة`,
            allowZeroBase: true,
            actionLabel: 'استرداد رصيد المخزون',
          });
        }
        throw err;
      }

      if (data.customerId && totals.remainingDebt > 0 && data.paymentMethod !== 'pending') {
        const custLiveRes = await sb
          .from('customers')
          .select('current_balance')
          .eq('id', data.customerId)
          .eq('shop_id', sId)
          .maybeSingle();
        const liveCustBal = Number(custLiveRes.data?.current_balance ?? 0);
        const liveNextBal = Number((liveCustBal + totals.remainingDebt).toFixed(2));
        assertSupabaseOk(
          await sb
            .from('customers')
            .update({ current_balance: liveNextBal })
            .eq('id', data.customerId)
            .eq('shop_id', sId),
          'تحديث مديونية العميل'
        );
      }

      await syncDrawerSessionTotalsOnServer(sb, sId, activeDrawerId);

      await insertAuditRow(
        sb,
        sId,
        uId,
        'CREATE',
        'sales_invoices',
        `إنشاء فاتورة بيع ${invoiceNumber} بمبلغ ${totals.totalAmount} ج.م`,
        invId
      );
    });

    if (!writeRes.ok) {
      if (userId) {
        void hydrateFromSupabase(userId, userEmail, { silent: true });
      }
      return { ok: false, invoice: null, error: writeRes.error };
    }
    return { ok: true, invoice: newInvoice, warning };
  };

  // 5. مرتجع مبيعات (تحقق صارم على العميل والخادم + تحديث حالة الفاتورة والبنود والديون والمخزون)
  const createSaleReturn = async (data: {
    invoiceId: string;
    invoiceItemId: string;
    productId: string;
    quantity: number;
    refundAmount: number;
    refundMethod: 'cash' | 'wallet' | 'instapay' | 'credit';
    isSellable: boolean;
    reason: string;
  }): Promise<ActionResult> => {
    const denied = denyIfUnauthorized('sales.process_return');
    if (denied) return denied;
    if (!features.returns) {
      return { ok: false, error: 'الاسترجاع غير مفعّل لنوع نشاط هذا المحل.' };
    }
    const locked = denyIfDateLocked(getTodayDateKey(shopTimezone));
    if (locked) return locked;

    const invoice = salesInvoices.find((inv) => inv.id === data.invoiceId);
    if (!invoice) {
      return { ok: false, error: 'الفاتورة غير موجودة.' };
    }
    if (!can('sales.view_all') && invoice.createdBy && invoice.createdBy !== userId) {
      return { ok: false, error: 'غير مصرح لك بإرجاع فواتير تخص مستخدمين آخرين.' };
    }
    const lineItem = invoice.items.find((it) => it.id === data.invoiceItemId);
    if (!lineItem) {
      return { ok: false, error: 'بند الفاتورة غير موجود.' };
    }

    const validation = validateSaleReturnRequest({
      soldQuantity: lineItem.quantity,
      alreadyReturnedQuantity: lineItem.returnedQuantity || 0,
      requestedQuantity: data.quantity,
    });

    if (!validation.valid) {
      return { ok: false, error: validation.error };
    }

    if (!supabase) {
      const retId = generateUuid();
      const newReturnedQty = Number(((lineItem.returnedQuantity || 0) + data.quantity).toFixed(2));
      const updatedItems = invoice.items.map((it) =>
        it.id === lineItem.id ? { ...it, returnedQuantity: newReturnedQty } : it
      );
      const nextStatus = determineInvoiceReturnStatus(updatedItems);
      const targetCustomer = invoice.customerId
        ? customers.find((c) => c.id === invoice.customerId)
        : null;
      const finAdj = calculateReturnFinancialAdjustments({
        refundAmount: data.refundAmount,
        refundMethod: data.refundMethod,
        customerCurrentBalance: targetCustomer?.currentBalance || 0,
        invoiceRemainingAmount: invoice.remainingAmount,
      });

      setSalesInvoices((prev) =>
        prev.map((inv) =>
          inv.id === invoice.id
            ? {
              ...inv,
              items: updatedItems,
              status: nextStatus,
              remainingAmount: finAdj.newInvoiceRemaining,
            }
            : inv
        )
      );

      const newReturn: SaleReturn = {
        id: retId,
        returnNumber: `RET-${Date.now()}`,
        invoiceId: invoice.id,
        customerId: invoice.customerId || null,
        refundAmount: data.refundAmount,
        refundMethod: data.refundMethod,
        drawerSessionId: activeDrawer?.id || null,
        reason: data.reason,
        createdByName: ownerName,
        createdAt: new Date().toISOString(),
        items: [
          {
            id: generateUuid(),
            invoiceItemId: lineItem.id,
            productId: data.productId,
            productName: lineItem.productName,
            quantity: data.quantity,
            unitRefundPrice:
              data.quantity > 0 ? Number((data.refundAmount / data.quantity).toFixed(2)) : 0,
            unitCost: lineItem.unitCost,
            condition: data.isSellable ? 'sellable' : 'damaged',
          },
        ],
      };
      setSalesReturns((prev) => [newReturn, ...prev]);

      if (data.isSellable) {
        const targetProd = products.find((p) => p.id === data.productId);
        const nextStock = Number(((targetProd?.currentStock || 0) + data.quantity).toFixed(2));
        setProducts((prev) =>
          prev.map((p) => (p.id === data.productId ? { ...p, currentStock: nextStock } : p))
        );
        recordLocalStockMovements([
          {
            productId: data.productId,
            movementType: 'return_in',
            quantityDelta: data.quantity,
            unitCost: lineItem.unitCost,
            referenceType: 'sales_return',
            referenceId: retId,
            balanceAfter: nextStock,
            note: `مرتجع سليم من فاتورة #${invoice.invoiceNumber} (${data.reason})`,
          },
        ]);
      } else {
        setDamagedItems((prev) => [
          {
            id: generateUuid(),
            productId: data.productId,
            productName: lineItem.productName,
            quantity: data.quantity,
            unitCost: lineItem.unitCost,
            totalLoss: Number((data.quantity * lineItem.unitCost).toFixed(2)),
            reason: `مرتجع تالف من فاتورة #${invoice.invoiceNumber}`,
            notes: data.reason,
            date: getTodayDateKey(shopTimezone),
            createdAt: new Date().toISOString(),
          },
          ...prev,
        ]);
      }

      if (targetCustomer && finAdj.customerBalanceReduction > 0) {
        setCustomers((prev) =>
          prev.map((c) =>
            c.id === targetCustomer.id ? { ...c, currentBalance: finAdj.newCustomerBalance } : c
          )
        );
      }

      if (activeDrawer && finAdj.cashDrawerDeduction > 0) {
        setDrawerSessions((prev) =>
          prev.map((d) => {
            if (d.id === activeDrawer.id) {
              const newReturns = d.cashReturns + finAdj.cashDrawerDeduction;
              const expected = calculateDrawerExpectedCash({
                openingCash: d.openingCash,
                cashSales: d.cashSales,
                cashDebtPayments: d.cashDebtPayments,
                cashExpenses: d.cashExpenses,
                cashSupplierPayments: d.cashSupplierPayments,
                cashReturns: newReturns,
                cashWithdrawals: d.cashWithdrawals,
                cashEmployeePayments: d.cashEmployeePayments || 0,
              }).expectedCash;
              return { ...d, cashReturns: newReturns, expectedCash: expected };
            }
            return d;
          })
        );
      }
      pushLocalAudit('RETURN', 'sales_returns', `مرتجع ${lineItem.productName} كمية ${data.quantity}`);
      return { ok: true };
    }

    const activeDrawerId = activeDrawer?.id || null;
    return runSupabaseWrite('تسجيل مرتجع مبيعات', async (sb, sId) => {
      assertSupabaseOk(
        await sb.rpc('process_sale_return', {
          p_invoice_id: data.invoiceId,
          p_invoice_item_id: data.invoiceItemId,
          p_quantity: data.quantity,
          p_refund_amount: data.refundAmount,
          p_refund_method: data.refundMethod,
          p_is_sellable: data.isSellable,
          p_reason: data.reason,
          p_drawer_session_id: activeDrawerId,
        }),
        'تنفيذ المرتجع على الخادم'
      );
      if (activeDrawerId) {
        await syncDrawerSessionTotalsOnServer(sb, sId, activeDrawerId);
      }
    });
  };

  const throwIfMissingMigration0027Rpc = (
    err: { code?: string | null; message?: string | null } | null | undefined,
    fnName: 'cancel_sale_invoice' | 'edit_sale_invoice',
    actionLabel: string
  ) => {
    if (!err) return;
    const code = err.code || '';
    const rawMsg = err.message || '';
    if (
      code === 'PGRST202' ||
      code === '42883' ||
      /could not find the function/i.test(rawMsg)
    ) {
      throw new Error(
        `تعذر ${actionLabel} لأن دالة قاعدة البيانات (${fnName} — Migration 0027) غير موجودة بعد. يرجى تشغيل Migration 0027 أولاً.`
      );
    }
  };

  // 5b. إلغاء فاتورة بيع كاملة (ترفض إذا كان عليها مرتجع، وتعيد المخزون وتخفض دين العميل وتعيد حساب الدرج)
  const cancelSaleInvoice = async (invoiceId: string, reason: string): Promise<ActionResult> => {
    const denied = denyIfUnauthorized('sales.cancel');
    if (denied) return denied;

    const trimmedReason = (reason || '').trim();
    if (trimmedReason.length < 10) {
      return { ok: false, error: 'يرجى كتابة سبب واضح لإلغاء الفاتورة (10 أحرف على الأقل).' };
    }

    const invoice = salesInvoices.find((inv) => inv.id === invoiceId && !inv.deletedAt);
    if (!invoice) {
      return { ok: false, error: 'الفاتورة غير موجودة.' };
    }
    if (invoice.status === 'cancelled') {
      return { ok: false, error: 'هذه الفاتورة ملغاة بالفعل.' };
    }

    const hasReturns =
      salesReturns.some((r) => r.invoiceId === invoice.id) ||
      invoice.items.some((it) => (it.returnedQuantity || 0) > 0);
    if (hasReturns) {
      return {
        ok: false,
        error:
          'لا يمكن إلغاء فاتورة عليها مرتجع. لا توجد طريقة لعكس المرتجع في النظام، فصحّحها من سجل المرتجعات أو راجع الإدارة.',
      };
    }

    const lockedCheck = denyIfDateLocked(invoice.createdAt);
    if (lockedCheck) {
      return {
        ok: false,
        error: 'لا يمكن إلغاء فاتورة من يوم مقفول. أعد فتح اليوم أو الشهر من شاشة الإقفال أولاً.',
      };
    }

    if (!supabase) {
      const nextSalesInvoices = salesInvoices.map((inv) =>
        inv.id === invoice.id ? { ...inv, status: 'cancelled' as const } : inv
      );
      setSalesInvoices(nextSalesInvoices);

      const qtyByProduct = new Map<string, { qty: number; unitCost: number }>();
      for (const it of invoice.items) {
        if (!it.productId || !it.quantity || it.quantity <= 0) continue;
        const prev = qtyByProduct.get(it.productId);
        if (prev) {
          qtyByProduct.set(it.productId, {
            qty: Number((prev.qty + it.quantity).toFixed(2)),
            unitCost: it.unitCost,
          });
        } else {
          qtyByProduct.set(it.productId, {
            qty: Number(it.quantity.toFixed(2)),
            unitCost: it.unitCost,
          });
        }
      }

      if (qtyByProduct.size > 0) {
        const movementsToRecord: Array<{
          productId: string;
          movementType: 'return_in';
          quantityDelta: number;
          unitCost: number;
          referenceType: 'sales_invoice';
          referenceId: string;
          balanceAfter: number;
          note: string;
        }> = [];
        setProducts((prev) =>
          prev.map((p) => {
            const entry = qtyByProduct.get(p.id);
            if (!entry) return p;
            const nextStock = Number((p.currentStock + entry.qty).toFixed(2));
            movementsToRecord.push({
              productId: p.id,
              movementType: 'return_in',
              quantityDelta: entry.qty,
              unitCost: entry.unitCost,
              referenceType: 'sales_invoice',
              referenceId: invoice.id,
              balanceAfter: nextStock,
              note: `إلغاء فاتورة #${invoice.invoiceNumber}: ${trimmedReason}`,
            });
            return { ...p, currentStock: nextStock };
          })
        );
        if (movementsToRecord.length > 0) {
          recordLocalStockMovements(movementsToRecord);
        }
      }

      let customerReduction = 0;
      if (invoice.customerId && invoice.remainingAmount > 0) {
        const targetCust = customers.find((c) => c.id === invoice.customerId);
        if (targetCust) {
          customerReduction = Number(
            Math.min(Math.max(0, targetCust.currentBalance), invoice.remainingAmount).toFixed(2)
          );
          const nextBalance = Number(
            Math.max(0, targetCust.currentBalance - customerReduction).toFixed(2)
          );
          setCustomers((prev) =>
            prev.map((c) =>
              c.id === targetCust.id ? { ...c, currentBalance: nextBalance } : c
            )
          );
        }
      }

      if (invoice.drawerSessionId) {
        setDrawerSessions((prev) =>
          prev.map((d) => {
            if (d.id !== invoice.drawerSessionId) return d;
            const totals = computeDrawerSessionTotals({
              session: d,
              salesInvoices: nextSalesInvoices.filter((s) => !s.deletedAt),
              salesReturns,
              customerPayments,
              supplierPayments,
              expenses: expenses.filter((e) => !e.deletedAt),
              ownerWithdrawals: ownerWithdrawals.filter((w) => !w.deletedAt),
              employeeTransactions,
            });
            const diff =
              typeof d.actualCash === 'number'
                ? Number((d.actualCash - totals.expectedCash).toFixed(2))
                : d.difference;
            return {
              ...d,
              cashSales: totals.cashSales,
              walletTotal: totals.walletTotal,
              instapayTotal: totals.instapayTotal,
              cashReturns: totals.cashReturns,
              expectedCash: totals.expectedCash,
              difference: diff,
            };
          })
        );
      }

      pushLocalAudit(
        'CANCEL',
        'sales_invoices',
        `إلغاء فاتورة بيع #${invoice.invoiceNumber} بقيمة ${invoice.totalAmount} ج.م — خصم عميل: ${customerReduction} ج.م — السبب: ${trimmedReason}`
      );
      successToast(`تم إلغاء الفاتورة ${invoice.invoiceNumber} بنجاح`);
      return { ok: true };
    }

    return runSupabaseWrite(
      'إلغاء فاتورة البيع',
      async (sb) => {
        const rpcRes = await sb.rpc('cancel_sale_invoice', {
          p_invoice_id: invoiceId,
          p_reason: trimmedReason,
        });
        throwIfMissingMigration0027Rpc(rpcRes.error, 'cancel_sale_invoice', 'إلغاء الفاتورة');
        assertSupabaseOk(rpcRes, 'إلغاء فاتورة البيع');
      },
      `تم إلغاء الفاتورة ${invoice.invoiceNumber} بنجاح`
    );
  };

  // 5c. تعديل فاتورة بيع قائمة (ذري عبر RPC edit_sale_invoice على الخادم، مع محاكاة كاملة في الوضع المحلي)
  const editSaleInvoice = async (
    invoiceId: string,
    reason: string,
    lines: EditSaleInvoiceLineInput[]
  ): Promise<ActionResult & { overpaidAmount?: number }> => {
    const denied = denyIfUnauthorized('sales.edit');
    if (denied) return denied;

    const trimmedReason = (reason || '').trim();
    if (trimmedReason.length < 10) {
      return { ok: false, error: 'يرجى كتابة سبب واضح لتعديل الفاتورة (10 أحرف على الأقل).' };
    }

    const invoice = salesInvoices.find((inv) => inv.id === invoiceId && !inv.deletedAt);
    if (!invoice) {
      return { ok: false, error: 'الفاتورة غير موجودة.' };
    }
    if (invoice.status === 'cancelled') {
      return { ok: false, error: 'لا يمكن تعديل فاتورة ملغاة.' };
    }

    const hasReturns =
      salesReturns.some((r) => r.invoiceId === invoice.id) ||
      invoice.items.some((it) => (it.returnedQuantity || 0) > 0);
    if (hasReturns) {
      return {
        ok: false,
        error:
          'لا يمكن تعديل فاتورة عليها مرتجع. لا توجد طريقة لعكس المرتجع في النظام، فصحّحها من سجل المرتجعات أو راجع الإدارة.',
      };
    }

    const lockedCheck = denyIfDateLocked(invoice.createdAt);
    if (lockedCheck) {
      return {
        ok: false,
        error: 'لا يمكن تعديل فاتورة من يوم مقفول. أعد فتح اليوم أو الشهر من شاشة الإقفال أولاً.',
      };
    }

    if (!Array.isArray(lines) || lines.length === 0) {
      return { ok: false, error: 'يجب أن تحتوي الفاتورة على بند واحد على الأقل.' };
    }

    for (const line of lines) {
      const qty = Number(line.quantity);
      const price = Number(line.unitPrice);
      if (!Number.isFinite(qty) || qty <= 0) {
        return { ok: false, error: 'يجب أن تكون الكمية أكبر من صفر في جميع البنود.' };
      }
      if (!Number.isFinite(price) || price <= 0) {
        return { ok: false, error: 'يجب أن يكون سعر الوحدة أكبر من صفر في جميع البنود.' };
      }
    }

    if (!supabase) {
      const existingById = new Map(invoice.items.map((it) => [it.id, it]));
      const seenIds = new Set<string>();
      const stockDeltaByProd = new Map<string, number>();

      for (const line of lines) {
        if (line.id) {
          if (seenIds.has(line.id) || !existingById.has(line.id)) {
            return { ok: false, error: 'أحد البنود المطلوب تعديلها غير صالح.' };
          }
          seenIds.add(line.id);
          const ex = existingById.get(line.id)!;
          if (line.productId && line.productId !== ex.productId) {
            return {
              ok: false,
              error: 'لا يمكن تغيير الصنف في بند قائم؛ احذف البند وأضف الصنف الجديد بدلاً منه.',
            };
          }
          const deltaQty = Number((line.quantity - ex.quantity).toFixed(2));
          if (deltaQty !== 0) {
            stockDeltaByProd.set(
              ex.productId,
              Number(((stockDeltaByProd.get(ex.productId) || 0) - deltaQty).toFixed(2))
            );
          }
        } else {
          const prod = products.find((p) => p.id === line.productId && !p.deletedAt);
          if (!prod) {
            return { ok: false, error: 'الصنف الجديد غير موجود.' };
          }
          stockDeltaByProd.set(
            prod.id,
            Number(((stockDeltaByProd.get(prod.id) || 0) - line.quantity).toFixed(2))
          );
        }
      }

      for (const ex of invoice.items) {
        if (!seenIds.has(ex.id)) {
          stockDeltaByProd.set(
            ex.productId,
            Number(((stockDeltaByProd.get(ex.productId) || 0) + ex.quantity).toFixed(2))
          );
        }
      }

      for (const [prodId, delta] of Array.from(stockDeltaByProd.entries())) {
        const prod = products.find((p) => p.id === prodId);
        if (!prod) continue;
        if (prod.currentStock + delta < 0) {
          return {
            ok: false,
            error: `الرصيد المتاح (${prod.currentStock}) غير كافٍ لتعديل كمية الصنف "${prod.name}".`,
          };
        }
      }

      const nextItems: SaleInvoiceItem[] = lines.map((line) => {
        if (line.id) {
          const ex = existingById.get(line.id)!;
          const qty = Number(Number(line.quantity).toFixed(2));
          const price = Number(Number(line.unitPrice).toFixed(2));
          const calc = calculateInvoiceLine(qty, ex.unitCost, price, ex.discount || 0);
          return {
            ...ex,
            quantity: qty,
            unitPrice: price,
            lineTotal: calc.lineTotal,
            lineCost: calc.lineCost,
            lineProfit: calc.lineProfit,
          };
        }
        const prod = products.find((p) => p.id === line.productId)!;
        const unitCost = Number((prod.costPrice + (prod.extraCost || 0)).toFixed(2));
        const qty = Number(Number(line.quantity).toFixed(2));
        const price = Number(Number(line.unitPrice).toFixed(2));
        const prep = line.preparationId
          ? preparations.find((pr) => pr.id === line.preparationId && !pr.deletedAt && pr.isActive)
          : null;
        const calc = calculateInvoiceLine(qty, unitCost, price, 0);
        return {
          id: generateUuid(),
          productId: prod.id,
          productName: prod.name,
          barcode: prod.barcode,
          preparationId: prep?.id ?? null,
          preparationName: prep?.name ?? null,
          preparationPrice: prep?.priceDelta ?? 0,
          quantity: qty,
          returnedQuantity: 0,
          unitCost,
          unitPrice: price,
          discount: 0,
          lineTotal: calc.lineTotal,
          lineCost: calc.lineCost,
          lineProfit: calc.lineProfit,
        };
      });

      const nextTotals = calculateInvoiceTotals(nextItems, invoice.discount, invoice.paidAmount);
      const overpaidAmount = Number(
        Math.max(0, invoice.paidAmount - nextTotals.totalAmount).toFixed(2)
      );

      const movementsToRecord: Array<{
        productId: string;
        movementType: 'return_in' | 'sale_out';
        quantityDelta: number;
        unitCost: number;
        referenceType: 'sales_invoice';
        referenceId: string;
        balanceAfter: number;
        note: string;
      }> = [];

      setProducts((prev) =>
        prev.map((p) => {
          const delta = stockDeltaByProd.get(p.id) || 0;
          if (delta === 0) return p;
          const nextStock = Number((p.currentStock + delta).toFixed(2));
          movementsToRecord.push({
            productId: p.id,
            movementType: delta > 0 ? 'return_in' : 'sale_out',
            quantityDelta: delta,
            unitCost: Number((p.costPrice + (p.extraCost || 0)).toFixed(2)),
            referenceType: 'sales_invoice',
            referenceId: invoice.id,
            balanceAfter: nextStock,
            note: `تعديل فاتورة #${invoice.invoiceNumber}: ${trimmedReason}`,
          });
          return { ...p, currentStock: nextStock };
        })
      );
      if (movementsToRecord.length > 0) {
        recordLocalStockMovements(movementsToRecord);
      }

      const nextSalesInvoices = salesInvoices.map((inv) =>
        inv.id === invoice.id
          ? {
              ...inv,
              items: nextItems,
              subtotal: nextTotals.subtotal,
              totalAmount: nextTotals.totalAmount,
              totalCost: nextTotals.totalCost,
              grossProfit: nextTotals.grossProfit,
              remainingAmount: nextTotals.remainingDebt,
            }
          : inv
      );
      setSalesInvoices(nextSalesInvoices);

      const rawCustDelta = Number((nextTotals.remainingDebt - invoice.remainingAmount).toFixed(2));
      if (invoice.customerId && rawCustDelta !== 0) {
        setCustomers((prev) =>
          prev.map((c) => {
            if (c.id !== invoice.customerId) return c;
            const nextBal = Number(Math.max(0, c.currentBalance + rawCustDelta).toFixed(2));
            return { ...c, currentBalance: nextBal };
          })
        );
      }

      if (invoice.drawerSessionId) {
        setDrawerSessions((prev) =>
          prev.map((d) => {
            if (d.id !== invoice.drawerSessionId) return d;
            const totals = computeDrawerSessionTotals({
              session: d,
              salesInvoices: nextSalesInvoices.filter((s) => !s.deletedAt),
              salesReturns,
              customerPayments,
              supplierPayments,
              expenses: expenses.filter((e) => !e.deletedAt),
              ownerWithdrawals: ownerWithdrawals.filter((w) => !w.deletedAt),
              employeeTransactions,
            });
            const diff =
              typeof d.actualCash === 'number'
                ? Number((d.actualCash - totals.expectedCash).toFixed(2))
                : d.difference;
            return {
              ...d,
              cashSales: totals.cashSales,
              walletTotal: totals.walletTotal,
              instapayTotal: totals.instapayTotal,
              cashReturns: totals.cashReturns,
              expectedCash: totals.expectedCash,
              difference: diff,
            };
          })
        );
      }

      pushLocalAudit(
        'EDIT',
        'sales_invoices',
        `تعديل فاتورة بيع #${invoice.invoiceNumber} من ${invoice.totalAmount} ج.م إلى ${nextTotals.totalAmount} ج.م — السبب: ${trimmedReason}`
      );
      successToast(`تم تعديل الفاتورة ${invoice.invoiceNumber} بنجاح`);
      return { ok: true, overpaidAmount };
    }

    let overpaidFromServer = 0;
    const res = await runSupabaseWrite(
      'تعديل فاتورة البيع',
      async (sb) => {
        const rpcRes = await sb.rpc('edit_sale_invoice', {
          p_invoice_id: invoiceId,
          p_reason: trimmedReason,
          p_lines: lines.map((l) => ({
            id: l.id || null,
            product_id: l.productId,
            quantity: Number(Number(l.quantity).toFixed(2)),
            unit_price: Number(Number(l.unitPrice).toFixed(2)),
            preparation_id: l.preparationId || null,
          })),
        });
        throwIfMissingMigration0027Rpc(rpcRes.error, 'edit_sale_invoice', 'تعديل الفاتورة');
        const data = assertSupabaseOk(rpcRes, 'تعديل فاتورة البيع') as {
          overpaid_amount?: number;
        } | null;
        overpaidFromServer = Number(data?.overpaid_amount || 0);
      },
      `تم تعديل الفاتورة ${invoice.invoiceNumber} بنجاح`
    );
    return res.ok ? { ok: true, overpaidAmount: overpaidFromServer } : res;
  };

  // 5d. طلبات الدليفري للمطاعم وتحصيل الفواتير المعلقة
  const createDeliveryOrder = async (input: {
    invoiceId: string;
    customerId: string;
    name: string;
    phone: string;
    address: string;
    notes?: string;
    kitchenNote?: string;
    promisedTime?: string;
    paymentMode: DeliveryPaymentMode;
    driverName?: string;
  }): Promise<ActionResult & { deliveryId?: string }> => {
    if (!features.delivery) {
      return { ok: false, error: 'الدليفري غير مفعّل لنوع نشاط هذا المحل.' };
    }
    const denied = denyIfUnauthorized('pos.create');
    if (denied) return denied;

    const validated = validateDeliveryOrderInput({
      name: input.name,
      phone: input.phone,
      address: input.address,
      paymentMode: input.paymentMode,
    });
    if (!validated.ok || !validated.normalized) {
      return { ok: false, error: validated.error || 'بيانات طلب الدليفري غير صالحة.' };
    }

    const kitchen = validateKitchenNote(input.kitchenNote);
    if (!kitchen.ok) {
      return { ok: false, error: kitchen.error || 'ملاحظة المطبخ يجب ألا تتجاوز 300 حرف.' };
    }

    const promised = validateDeliveryTime(input.promisedTime);
    if (!promised.ok) {
      return { ok: false, error: promised.error || 'يرجى إدخال وقت تسليم صحيح بصيغة الساعة:الدقيقة.' };
    }

    // فحص مسبق اختياري للتكرار فقط إذا كان الطلب موجوداً في الذاكرة المحلية (لا يحجب عند غياب السجل)
    if (deliveryOrders.some((d) => d.invoiceId === input.invoiceId)) {
      return { ok: false, error: 'هذه الفاتورة لها طلب دليفري بالفعل.' };
    }

    const norm = validated.normalized;
    const notes = (input.notes || '').trim();
    const driverName = (input.driverName || '').trim();

    if (!supabase) {
      const invoice = salesInvoices.find((inv) => inv.id === input.invoiceId && !inv.deletedAt);
      if (!invoice) {
        return { ok: false, error: 'الفاتورة غير موجودة.' };
      }
      if (invoice.status === 'cancelled') {
        return { ok: false, error: 'لا يمكن إنشاء طلب دليفري لفاتورة ملغاة.' };
      }

      const deliveryId = generateUuid();
      const nowIso = new Date().toISOString();
      const newOrder: DeliveryOrder = {
        id: deliveryId,
        invoiceId: input.invoiceId,
        customerId: input.customerId,
        customerName: norm.name,
        customerPhone: norm.phone,
        customerAddress: norm.address,
        notes,
        kitchenNote: kitchen.value,
        promisedTime: promised.value,
        driverName,
        paymentMode: norm.paymentMode,
        status: 'received',
        receivedAt: nowIso,
        createdBy: userId || null,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      setDeliveryOrders((prev) => [...prev, newOrder]);
      setDeliveryOrderEvents((prev) => [
        ...prev,
        {
          id: generateUuid(),
          deliveryId,
          fromStatus: null,
          toStatus: 'received',
          note: notes || null,
          changedBy: userId || null,
          createdAt: nowIso,
        },
      ]);
      pushLocalAudit(
        'CREATE',
        'delivery_orders',
        `إنشاء طلب دليفري للفاتورة #${invoice.invoiceNumber} — العميل: ${norm.name}`
      );
      successToast('تم إنشاء طلب الدليفري بنجاح');
      return { ok: true, deliveryId };
    }

    let createdId: string | undefined;
    const res = await runSupabaseWrite(
      'إنشاء طلب دليفري',
      async (sb) => {
        const rpcRes = await sb.rpc('create_delivery_order', {
          p_invoice_id: input.invoiceId,
          p_customer_id: input.customerId,
          p_name: norm.name,
          p_phone: norm.phone,
          p_address: norm.address,
          p_notes: notes || null,
          p_payment_mode: norm.paymentMode,
          p_driver_name: driverName || null,
          p_kitchen_note: kitchen.value || null,
          p_promised_time: promised.value || null,
        });
        if (rpcRes.error) {
          const code = rpcRes.error.code || '';
          const rawMsg = rpcRes.error.message || '';
          if (
            code === 'PGRST202' ||
            code === '42883' ||
            /create_delivery_order|could not find the function/i.test(rawMsg)
          ) {
            throw new Error(
              'تعذر إنشاء طلب الدليفري لأن تحديث قاعدة البيانات (Migrations 0028/0031/0032) لم يُطبَّق بعد. يرجى تشغيله أولاً.'
            );
          }
        }
        const data = assertSupabaseOk(rpcRes, 'إنشاء طلب دليفري') as {
          delivery_id?: string;
        } | null;
        createdId = data?.delivery_id;
      },
      'تم إنشاء طلب الدليفري بنجاح'
    );
    return res.ok ? { ok: true, deliveryId: createdId } : res;
  };

  const updateDeliveryStatus = async (
    deliveryId: string,
    status: DeliveryStatus,
    note?: string
  ): Promise<ActionResult> => {
    if (!features.delivery) {
      return { ok: false, error: 'الدليفري غير مفعّل لنوع نشاط هذا المحل.' };
    }
    const denied = denyIfUnauthorized('delivery.update_status');
    if (denied) return denied;

    const trimmedNote = (note || '').trim();
    if (!supabase) {
      const target = deliveryOrders.find((d) => d.id === deliveryId);
      if (!target) {
        return { ok: false, error: 'طلب الدليفري غير موجود.' };
      }
      const check = validateDeliveryTransition(target.status, status, note);
      if (!check.ok) {
        return { ok: false, error: check.error };
      }

      const nowIso = new Date().toISOString();
      setDeliveryOrders((prev) =>
        prev.map((d) =>
          d.id === deliveryId
            ? {
                ...d,
                status,
                readyAt: status === 'ready' ? nowIso : d.readyAt,
                dispatchedAt: status === 'dispatched' ? nowIso : d.dispatchedAt,
                deliveredAt: status === 'delivered' ? nowIso : d.deliveredAt,
                cancelledAt: status === 'cancelled' ? nowIso : d.cancelledAt,
                cancelledReason: status === 'cancelled' ? trimmedNote : d.cancelledReason,
                updatedAt: nowIso,
              }
            : d
        )
      );
      setDeliveryOrderEvents((prev) => [
        ...prev,
        {
          id: generateUuid(),
          deliveryId,
          fromStatus: target.status,
          toStatus: status,
          note: trimmedNote || null,
          changedBy: userId || null,
          createdAt: nowIso,
        },
      ]);
      pushLocalAudit(
        'UPDATE_STATUS',
        'delivery_orders',
        `تحديث حالة طلب الدليفري إلى ${status}${trimmedNote ? ` (${trimmedNote})` : ''}`
      );
      successToast('تم تحديث حالة طلب الدليفري');
      return { ok: true };
    }

    return runSupabaseWrite(
      'تحديث حالة طلب الدليفري',
      async (sb) => {
        const rpcRes = await sb.rpc('update_delivery_status', {
          p_delivery_id: deliveryId,
          p_status: status,
          p_note: trimmedNote || null,
        });
        if (rpcRes.error) {
          const code = rpcRes.error.code || '';
          const rawMsg = rpcRes.error.message || '';
          if (
            code === 'PGRST202' ||
            code === '42883' ||
            /update_delivery_status|could not find the function/i.test(rawMsg)
          ) {
            throw new Error(
              'تعذر تحديث حالة طلب الدليفري لأن تحديث قاعدة البيانات (Migration 0028) لم يُطبَّق بعد. يرجى تشغيله أولاً.'
            );
          }
        }
        assertSupabaseOk(rpcRes, 'تحديث حالة طلب الدليفري');
      },
      'تم تحديث حالة طلب الدليفري بنجاح'
    );
  };

  const collectInvoicePayment = async (input: {
    invoiceId: string;
    amount: number;
    method: DeliveryCollectMethod;
    walletId?: string | null;
    notes?: string;
  }): Promise<ActionResult & { businessDate?: string; drawerSessionId?: string | null }> => {
    const denied = denyIfUnauthorized('customers.collect_payment');
    if (denied) return denied;

    const invoice = salesInvoices.find((inv) => inv.id === input.invoiceId && !inv.deletedAt);
    if (!invoice) {
      return { ok: false, error: 'الفاتورة غير موجودة.' };
    }
    if (invoice.status === 'cancelled') {
      return { ok: false, error: 'لا يمكن تسجيل تحصيل على فاتورة ملغاة.' };
    }
    if (!invoice.customerId) {
      return { ok: false, error: 'الفاتورة غير مرتبطة بعميل، فمش ممكن تسجيل تحصيل عليها.' };
    }
    const amt = Number(Number(input.amount).toFixed(2));
    if (!Number.isFinite(amt) || amt <= 0 || amt > invoice.remainingAmount) {
      return {
        ok: false,
        error: `مبلغ التحصيل يجب أن يكون أكبر من صفر وألا يتجاوز المتبقي على الفاتورة (${invoice.remainingAmount.toFixed(2)} ج.م).`,
      };
    }
    if (
      input.method !== 'cash' &&
      input.method !== 'wallet' &&
      input.method !== 'instapay' &&
      input.method !== 'card'
    ) {
      return { ok: false, error: 'طريقة الدفع غير مدعومة. المسموح: كاش، محفظة، إنستاباي، فيزا فقط.' };
    }
    const resolvedWalletId = input.method === 'wallet' ? (input.walletId || null) : null;
    if (input.method === 'wallet' && getActiveWallets(shopWallets).length > 0 && !resolvedWalletId) {
      return { ok: false, error: 'اختار المحفظة المستلمة أولاً.' };
    }

    const activeDrawerId = activeDrawer && activeDrawer.status === 'open' ? activeDrawer.id : null;
    const trimmedNotes = (input.notes || '').trim();

    if (!supabase) {
      const businessDate = getTodayDateKey(shopTimezone);
      const nextRemaining = Number(Math.max(0, invoice.remainingAmount - amt).toFixed(2));
      setSalesInvoices((prev) =>
        prev.map((inv) =>
          inv.id === invoice.id ? { ...inv, remainingAmount: nextRemaining } : inv
        )
      );
      if (invoice.paymentMethod !== 'pending') {
        setCustomers((prev) =>
          prev.map((c) =>
            c.id === invoice.customerId
              ? { ...c, currentBalance: Number(Math.max(0, c.currentBalance - amt).toFixed(2)) }
              : c
          )
        );
      }
      const newPayment: InvoicePayment = {
        id: generateUuid(),
        invoiceId: invoice.id,
        customerId: invoice.customerId,
        amount: amt,
        method: input.method,
        walletId: resolvedWalletId,
        businessDate,
        drawerSessionId: activeDrawerId,
        notes: trimmedNotes,
        createdBy: userId || null,
        createdAt: new Date().toISOString(),
      };
      setInvoicePayments((prev) => [newPayment, ...prev]);
      pushLocalAudit(
        'COLLECT',
        'sales_invoices',
        `تحصيل ${amt} ج.م (${input.method}) على فاتورة #${invoice.invoiceNumber} بتاريخ ${businessDate} — المتبقي: ${nextRemaining} ج.م`
      );
      successToast(`تم تحصيل ${amt.toFixed(2)} ج.م بنجاح`);
      return { ok: true, businessDate, drawerSessionId: activeDrawerId };
    }

    let resolvedBusinessDate: string | undefined;
    let resolvedDrawerSessionId: string | null = activeDrawerId;
    const res = await runSupabaseWrite(
      'تحصيل فاتورة دليفري',
      async (sb) => {
        let rpcRes = await sb.rpc('collect_invoice_payment', {
          p_invoice_id: input.invoiceId,
          p_amount: amt,
          p_method: input.method,
          p_notes: trimmedNotes || null,
          p_drawer_session_id: activeDrawerId,
          p_wallet_id: resolvedWalletId,
        });
        if (rpcRes.error) {
          const code = rpcRes.error.code || '';
          const rawMsg = rpcRes.error.message || '';
          if (
            code === 'PGRST202' ||
            code === '42883' ||
            /collect_invoice_payment|could not find the function/i.test(rawMsg)
          ) {
            rpcRes = await sb.rpc('collect_invoice_payment', {
              p_invoice_id: input.invoiceId,
              p_amount: amt,
              p_method: input.method,
              p_notes: trimmedNotes || null,
              p_drawer_session_id: activeDrawerId,
            });
          }
        }
        if (rpcRes.error) {
          const code = rpcRes.error.code || '';
          const rawMsg = rpcRes.error.message || '';
          if (
            code === 'PGRST202' ||
            code === '42883' ||
            /collect_invoice_payment|could not find the function/i.test(rawMsg)
          ) {
            throw new Error(
              'تعذر تسجيل التحصيل لأن تحديث قاعدة البيانات (Migration 0030) لم يُطبَّق بعد. يرجى تشغيله أولاً.'
            );
          }
        }
        assertSupabaseOk(rpcRes, 'تحصيل فاتورة دليفري');
        const payload = rpcRes.data as {
          business_date?: string;
          drawer_session_id?: string | null;
        } | null;
        if (payload?.business_date) {
          resolvedBusinessDate = String(payload.business_date).slice(0, 10);
        }
        resolvedDrawerSessionId = payload?.drawer_session_id ?? null;
      },
      `تم تحصيل ${amt.toFixed(2)} ج.م من الفاتورة ${invoice.invoiceNumber} بنجاح`
    );
    return {
      ...res,
      businessDate: resolvedBusinessDate,
      drawerSessionId: resolvedDrawerSessionId,
    };
  };

  // 6. فاتورة مشتريات وتوريد بضاعة
  const createPurchaseInvoice = async (data: {
    supplierId?: string | null;
    supplierName: string;
    items: Array<{
      productId?: string;
      productName?: string;
      isNew?: boolean;
      quantity: number;
      unitCost: number;
      salePrice?: number;
    }>;
    paymentMethod: 'cash' | 'wallet' | 'instapay' | 'credit' | 'bank';
    paidAmount: number;
    invoicePhotoUrl?: string | null;
    notes?: string;
  }): Promise<ActionResult> => {
    const denied = denyIfUnauthorized('suppliers.manage');
    if (denied) return denied;
    const locked = denyIfDateLocked(getTodayDateKey(shopTimezone));
    if (locked) return locked;
    let total = 0;
    const processedItems: PurchaseInvoiceItem[] = [];
    const newlyCreatedProducts: Product[] = [];
    const updatedExistingProductsMap: Record<string, { quantity: number; unitCost: number }> = {};

    const existingBarcodes = products.map((p) => p.barcode).filter(Boolean);

    for (const item of data.items) {
      const lineTotal = Number((item.quantity * item.unitCost).toFixed(2));
      total += lineTotal;

      const isNewItem = item.isNew || !item.productId || item.productId === '__new__';

      if (isNewItem) {
        const barcode = generateUniqueBarcode([
          ...existingBarcodes,
          ...newlyCreatedProducts.map((p) => p.barcode),
        ]);
        const newProdId = generateUuid();
        const prodName = item.productName?.trim() || 'صنف جديد';
        const chosenSalePrice =
          item.salePrice !== undefined && item.salePrice > 0
            ? Number(item.salePrice.toFixed(2))
            : Number((item.unitCost * 1.25).toFixed(2));

        const newProd: Product = {
          id: newProdId,
          name: prodName,
          barcode,
          categoryId: null,
          category: 'عام',
          preparationIds: [],
          costPrice: item.unitCost,
          extraCost: 0,
          salePrice: chosenSalePrice,
          openingStock: 0,
          currentStock: item.quantity,
          minStockAlert: 5,
          unit: 'قطعة',
          createdAt: new Date().toISOString(),
        };

        newlyCreatedProducts.push(newProd);

        processedItems.push({
          id: generateUuid(),
          productId: newProdId,
          productName: prodName,
          quantity: item.quantity,
          unitCost: item.unitCost,
          lineTotal,
        });
      } else {
        const prod = products.find((p) => p.id === item.productId);
        const prodName = prod?.name || item.productName || 'صنف';
        const prevQty = updatedExistingProductsMap[item.productId!]?.quantity || 0;
        updatedExistingProductsMap[item.productId!] = {
          quantity: Number((prevQty + item.quantity).toFixed(2)),
          unitCost: item.unitCost,
        };

        processedItems.push({
          id: generateUuid(),
          productId: item.productId!,
          productName: prodName,
          quantity: item.quantity,
          unitCost: item.unitCost,
          lineTotal,
        });
      }
    }

    total = Number(total.toFixed(2));
    const supp = data.supplierId ? suppliers.find((s) => s.id === data.supplierId) : null;
    const settlement = computePurchaseInvoiceSettlement({
      totalAmount: total,
      paymentMethod: data.paymentMethod,
      paidAmount: data.paidAmount,
      currentSupplierOwed: supp ? supp.owedBalance : 0,
      drawer: activeDrawer
        ? {
          openingCash: activeDrawer.openingCash,
          cashSales: activeDrawer.cashSales,
          cashDebtPayments: activeDrawer.cashDebtPayments,
          cashExpenses: activeDrawer.cashExpenses,
          cashSupplierPayments: activeDrawer.cashSupplierPayments,
          cashReturns: activeDrawer.cashReturns,
          cashWithdrawals: activeDrawer.cashWithdrawals,
          cashEmployeePayments: activeDrawer.cashEmployeePayments || 0,
        }
        : null,
    });
    const paid = settlement.paidAmount;
    const remaining = settlement.remainingAmount;
    const nextSupplierOwed = settlement.nextSupplierOwed;

    const invoiceNumber = `PUR-${new Date().getFullYear()}-${String(purchaseInvoices.length + 1).padStart(5, '0')}`;
    const purId = generateUuid();

    const newPurchase: PurchaseInvoice = {
      id: purId,
      invoiceNumber,
      supplierId: data.supplierId || null,
      supplierName: data.supplierName,
      items: processedItems,
      totalAmount: total,
      paidAmount: paid,
      remainingAmount: remaining,
      paymentMethod: data.paymentMethod,
      drawerSessionId: settlement.drawerCashDeduction > 0 ? activeDrawer?.id || null : null,
      notes: data.notes || '',
      invoicePhotoUrl: data.invoicePhotoUrl || null,
      createdAt: new Date().toISOString(),
    };

    const existingStockUpdates = Object.entries(updatedExistingProductsMap).map(([id, delta]) => {
      const prod = products.find((p) => p.id === id);
      return {
        id,
        quantityDelta: Number(delta.quantity.toFixed(2)),
        currentStock: Number(((prod?.currentStock || 0) + delta.quantity).toFixed(2)),
        costPrice: delta.unitCost,
      };
    });

    const immediatePayment: SupplierPayment | null =
      data.supplierId && settlement.shouldCreateSupplierPayment && settlement.supplierPaymentMethod
        ? {
          id: generateUuid(),
          supplierId: data.supplierId,
          supplierName: data.supplierName,
          amount: paid,
          paymentMethod: settlement.supplierPaymentMethod,
          paymentDate: getTodayDateKey(shopTimezone),
          notes: `سداد فوري مع فاتورة توريد رقم #${invoiceNumber}`,
          drawerSessionId: settlement.drawerCashDeduction > 0 ? activeDrawer?.id || null : null,
          createdAt: new Date().toISOString(),
        }
        : null;

    let purDrawerUpdate: {
      cash_supplier_payments: number;
      expected_cash: number;
      actual_cash: null;
      difference: null;
    } | null = null;
    if (
      activeDrawer &&
      settlement.drawerCashDeduction > 0 &&
      settlement.nextDrawerCashSupplierPayments !== null &&
      settlement.nextDrawerExpectedCash !== null
    ) {
      purDrawerUpdate = {
        cash_supplier_payments: settlement.nextDrawerCashSupplierPayments,
        expected_cash: settlement.nextDrawerExpectedCash,
        actual_cash: null,
        difference: null,
      };
    }

    if (!supabase) {
      setProducts((prev) => {
        const updated = prev.map((p) => {
          const upd = existingStockUpdates.find((u) => u.id === p.id);
          return upd ? { ...p, currentStock: upd.currentStock, costPrice: upd.costPrice } : p;
        });
        return [...newlyCreatedProducts, ...updated];
      });
      recordLocalStockMovements([
        ...newlyCreatedProducts.map((np) => ({
          productId: np.id,
          movementType: 'purchase_in' as StockMovementType,
          quantityDelta: np.currentStock,
          unitCost: np.costPrice,
          referenceType: 'purchase_invoice' as StockReferenceType,
          referenceId: purId,
          balanceAfter: np.currentStock,
          note: `فاتورة توريد #${invoiceNumber} - ${data.supplierName}`,
        })),
        ...existingStockUpdates.map((upd) => ({
          productId: upd.id,
          movementType: 'purchase_in' as StockMovementType,
          quantityDelta: upd.quantityDelta,
          unitCost: upd.costPrice,
          referenceType: 'purchase_invoice' as StockReferenceType,
          referenceId: purId,
          balanceAfter: upd.currentStock,
          note: `فاتورة توريد #${invoiceNumber} - ${data.supplierName}`,
        })),
      ]);
      if (data.supplierId) {
        setSuppliers((prev) =>
          prev.map((s) => (s.id === data.supplierId ? { ...s, owedBalance: nextSupplierOwed } : s))
        );
        if (immediatePayment) setSupplierPayments((prev) => [immediatePayment, ...prev]);
      }
      if (activeDrawer && purDrawerUpdate) {
        setDrawerSessions((prev) =>
          prev.map((d) =>
            d.id === activeDrawer.id
              ? {
                ...d,
                cashSupplierPayments: purDrawerUpdate!.cash_supplier_payments,
                expectedCash: purDrawerUpdate!.expected_cash,
              }
              : d
          )
        );
      }
      setPurchaseInvoices((prev) => [newPurchase, ...prev]);
      pushLocalAudit('CREATE', 'purchase_invoices', `فاتورة توريد ${invoiceNumber}`);
      return { ok: true };
    }

    const activeDrawerId = activeDrawer?.id || null;
    return runSupabaseWrite('حفظ فاتورة التوريد', async (sb, sId, uId) => {
      let uploadedPhotoUrl = newPurchase.invoicePhotoUrl || null;
      if (uploadedPhotoUrl && uploadedPhotoUrl.startsWith('data:')) {
        uploadedPhotoUrl = await uploadInvoicePhotoToStorage(sb, sId, purId, uploadedPhotoUrl);
      }

      if (newlyCreatedProducts.length > 0) {
        assertSupabaseOk(
          await sb.from('products').insert(
            newlyCreatedProducts.map((np) => ({
              id: np.id,
              shop_id: sId,
              name: np.name,
              barcode: np.barcode,
              category_name: np.category,
              cost_price: np.costPrice,
              extra_cost: np.extraCost,
              sale_price: np.salePrice,
              opening_stock: np.openingStock,
              current_stock: 0,
              min_stock_alert: np.minStockAlert,
              unit: np.unit,
            }))
          ),
          'إنشاء الأصناف الجديدة بالفاتورة'
        );
        for (const np of newlyCreatedProducts) {
          await applyStockMovementOnServer(sb, {
            productId: np.id,
            movementType: 'purchase_in',
            quantityDelta: np.currentStock,
            unitCost: np.costPrice,
            referenceType: 'purchase_invoice',
            referenceId: purId,
            note: `فاتورة توريد #${invoiceNumber} - ${data.supplierName}`,
            allowZeroBase: true,
            actionLabel: 'تسجيل توريد الصنف الجديد في سجل الحركات',
          });
        }
      }

      for (const upd of existingStockUpdates) {
        // زيادة المخزون ذرياً وتسجيل حركة التوريد عبر الدالة المشتركة الوحيدة
        await applyStockMovementOnServer(sb, {
          productId: upd.id,
          movementType: 'purchase_in',
          quantityDelta: upd.quantityDelta,
          unitCost: upd.costPrice,
          referenceType: 'purchase_invoice',
          referenceId: purId,
          note: `فاتورة توريد #${invoiceNumber} - ${data.supplierName}`,
          allowZeroBase: true,
          actionLabel: 'زيادة مخزون الصنف بالتوريد',
        });
        assertSupabaseOk(
          await sb
            .from('products')
            .update({ cost_price: upd.costPrice, updated_at: new Date().toISOString() })
            .eq('id', upd.id)
            .eq('shop_id', sId),
          'تحديث تكلفة الصنف'
        );
      }

      assertSupabaseOk(
        await sb.from('purchase_invoices').insert({
          id: purId,
          shop_id: sId,
          invoice_number: invoiceNumber,
          supplier_id: data.supplierId || null,
          supplier_name: data.supplierName,
          total_amount: total,
          paid_amount: paid,
          remaining_amount: Math.max(0, remaining),
          payment_method: data.paymentMethod,
          drawer_session_id: activeDrawerId,
          invoice_photo_url: uploadedPhotoUrl,
          notes: data.notes || null,
          created_by: uId,
          created_by_name: currentUserName,
        }),
        'حفظ رأس فاتورة التوريد'
      );

      if (processedItems.length > 0) {
        assertSupabaseOk(
          await sb.from('purchase_invoice_items').insert(
            processedItems.map((it) => ({
              id: it.id,
              shop_id: sId,
              purchase_id: purId,
              product_id: it.productId,
              product_name: it.productName,
              quantity: it.quantity,
              unit_cost: it.unitCost,
              line_total: it.lineTotal,
            }))
          ),
          'حفظ بنود فاتورة التوريد'
        );
      }

      if (data.supplierId) {
        assertSupabaseOk(
          await sb
            .from('suppliers')
            .update({ owed_balance: nextSupplierOwed })
            .eq('id', data.supplierId)
            .eq('shop_id', sId),
          'تحديث مديونية المورد'
        );
      }

      if (immediatePayment) {
        assertSupabaseOk(
          await sb.from('supplier_payments').insert({
            id: immediatePayment.id,
            shop_id: sId,
            supplier_id: immediatePayment.supplierId,
            amount: immediatePayment.amount,
            payment_method: immediatePayment.paymentMethod,
            payment_date: immediatePayment.paymentDate,
            notes: immediatePayment.notes || null,
            drawer_session_id: activeDrawerId,
            created_by: uId,
          }),
          'تسجيل الدفعة الفورية للمورد'
        );
      }

      if (activeDrawerId) {
        await syncDrawerSessionTotalsOnServer(sb, sId, activeDrawerId);
      }

      await insertAuditRow(
        sb,
        sId,
        uId,
        'CREATE',
        'purchase_invoices',
        `فاتورة توريد ${invoiceNumber} من ${data.supplierName} بإجمالي ${total} ج.م ومسدد منها ${paid} ج.م`,
        purId
      );
    });
  };

  // إضافة هالك وتوالف
  const addDamagedItem = async (data: {
    productId?: string | null;
    productName?: string;
    quantity: number;
    unitCost?: number;
    reason: string;
    date?: string;
    notes?: string;
  }): Promise<ActionResult> => {
    const denied = denyIfUnauthorized('inventory.manage');
    if (denied) return denied;
    const requestedDamageDate = data.date || getTodayDateKey();
    const lockedDamage = denyIfDateLocked(requestedDamageDate);
    if (lockedDamage) return lockedDamage;
    const qty = Number(data.quantity.toFixed(2));
    if (!Number.isFinite(qty) || qty <= 0) {
      return { ok: false, error: 'الكمية الهالكة يجب أن تكون أكبر من صفر.' };
    }
    let finalName = data.productName?.trim() || '';
    let finalUnitCost = data.unitCost || 0;
    let nextProductStock: number | null = null;

    if (data.productId) {
      const prod = products.find((p) => p.id === data.productId);
      if (prod) {
        finalName = prod.name;
        finalUnitCost = Number((prod.costPrice + prod.extraCost).toFixed(2));
        if (!supabase) {
          if (prod.currentStock <= 0 || prod.currentStock < qty) {
            return {
              ok: false,
              error: `لا يمكن تسجيل هالك بكمية (${qty}) لأن الرصيد المتاح من "${prod.name}" هو (${prod.currentStock}).`,
            };
          }
        }
        nextProductStock = Number(Math.max(0, prod.currentStock - qty).toFixed(2));
      }
    }

    const totalLoss = Number((qty * finalUnitCost).toFixed(2));
    const dmgId = generateUuid();
    const damageDate = data.date || getTodayDateKey(shopTimezone);
    const newDamaged: DamagedItem = {
      id: dmgId,
      productId: data.productId || null,
      productName: finalName || 'صنف هالك',
      quantity: qty,
      unitCost: finalUnitCost,
      totalLoss,
      reason: data.reason,
      notes: data.notes || '',
      date: damageDate,
      createdAt: new Date().toISOString(),
    };

    if (!supabase) {
      if (data.productId && nextProductStock !== null) {
        setProducts((prev) =>
          prev.map((p) => (p.id === data.productId ? { ...p, currentStock: nextProductStock! } : p))
        );
        recordLocalStockMovements([
          {
            productId: data.productId,
            movementType: 'damage',
            quantityDelta: -qty,
            unitCost: finalUnitCost,
            referenceType: 'damaged_item',
            referenceId: dmgId,
            balanceAfter: nextProductStock,
            note: `${data.reason}${data.notes ? ` - ${data.notes}` : ''}`,
          },
        ]);
      }
      setDamagedItems((prev) => [newDamaged, ...prev]);
      pushLocalAudit('DAMAGE', 'damaged_items', `تسجيل هالك: ${finalName}`);
      return { ok: true };
    }

    return runSupabaseWrite('تسجيل الهالك', async (sb, sId, uId) => {
      if (data.productId) {
        await applyStockMovementOnServer(sb, {
          productId: data.productId,
          movementType: 'damage',
          quantityDelta: -qty,
          unitCost: finalUnitCost,
          referenceType: 'damaged_item',
          referenceId: dmgId,
          note: `${data.reason}${data.notes ? ` - ${data.notes}` : ''}`,
          allowZeroBase: false,
          actionLabel: 'خصم كمية الهالك من المخزون ذرياً',
        });
      }
      assertSupabaseOk(
        await sb.from('damaged_items').insert({
          id: dmgId,
          shop_id: sId,
          product_id: data.productId || null,
          product_name: newDamaged.productName,
          quantity: qty,
          unit_cost: finalUnitCost,
          total_loss: totalLoss,
          reason: data.reason,
          notes: data.notes || null,
          damage_date: damageDate,
          created_by: uId,
          created_by_name: currentUserName,
        }),
        'تسجيل بند الهالك'
      );
      await insertAuditRow(
        sb,
        sId,
        uId,
        'DAMAGE',
        'damaged_items',
        `تسجيل هالك وتوالف: ${finalName} كمية ${qty} بخسارة إجمالية ${totalLoss} ج.م`,
        dmgId
      );
    });
  };

  // 7. المصروفات
  const addExpense = async (data: Omit<Expense, 'id' | 'createdAt'>): Promise<ActionResult> => {
    const denied = denyIfUnauthorized('expenses.create');
    if (denied) return denied;
    const locked = denyIfDateLocked(data.date || getTodayDateKey());
    if (locked) return locked;
    const expId = generateUuid();
    const newExpense: Expense = {
      ...data,
      id: expId,
      createdAt: new Date().toISOString(),
      drawerSessionId: activeDrawer?.id || null,
    };

    let drawerExpUpdate: { cash_expenses: number; expected_cash: number } | null = null;
    const isCashExpense =
      data.paymentMethod === 'cash' && data.isCash !== false && !data.salaryRunId;
    if (activeDrawer && isCashExpense) {
      const newExpenses = activeDrawer.cashExpenses + data.amount;
      const expected = calculateDrawerExpectedCash({
        openingCash: activeDrawer.openingCash,
        cashSales: activeDrawer.cashSales,
        cashDebtPayments: activeDrawer.cashDebtPayments,
        cashExpenses: newExpenses,
        cashSupplierPayments: activeDrawer.cashSupplierPayments,
        cashReturns: activeDrawer.cashReturns,
        cashWithdrawals: activeDrawer.cashWithdrawals,
        cashEmployeePayments: activeDrawer.cashEmployeePayments || 0,
      }).expectedCash;
      drawerExpUpdate = { cash_expenses: newExpenses, expected_cash: expected };
    }

    if (!supabase) {
      setExpenses((prev) => [newExpense, ...prev]);
      if (activeDrawer && drawerExpUpdate) {
        setDrawerSessions((prev) =>
          prev.map((d) =>
            d.id === activeDrawer.id
              ? {
                ...d,
                cashExpenses: drawerExpUpdate!.cash_expenses,
                expectedCash: drawerExpUpdate!.expected_cash,
              }
              : d
          )
        );
      }
      pushLocalAudit('CREATE', 'expenses', `صرف مصروف: ${data.category}`);
      successToast(`تم تسجيل المصروف "${data.category}"`);
      return { ok: true };
    }

    const prevExpenses = expenses;
    const prevDrawers = drawerSessions;
    setExpenses((prev) => [newExpense, ...prev]);
    if (activeDrawer && drawerExpUpdate) {
      setDrawerSessions((prev) =>
        prev.map((d) =>
          d.id === activeDrawer.id
            ? {
              ...d,
              cashExpenses: drawerExpUpdate!.cash_expenses,
              expectedCash: drawerExpUpdate!.expected_cash,
            }
            : d
        )
      );
    }

    const activeDrawerId = activeDrawer?.id || null;
    const res = await runSupabaseWrite('إضافة مصروف', async (sb, sId, uId) => {
      assertSupabaseOk(
        await sb.from('expenses').insert({
          id: expId,
          shop_id: sId,
          type: data.type,
          category: data.category,
          amount: data.amount,
          payment_method: data.paymentMethod,
          expense_date: data.date,
          drawer_session_id: activeDrawerId,
          notes: data.notes || null,
          created_by: uId,
          created_by_name: currentUserName,
        }),
        'تسجيل المصروف'
      );
      if (activeDrawerId) {
        await syncDrawerSessionTotalsOnServer(sb, sId, activeDrawerId);
      }
      await insertAuditRow(
        sb,
        sId,
        uId,
        'CREATE',
        'expenses',
        `صرف مصروف ${data.type === 'fixed' ? 'ثابت' : 'متغير'}: ${data.category} بمبلغ ${data.amount} ج.م`,
        expId
      );
    });
    if (!res.ok) {
      setExpenses(prevExpenses);
      setDrawerSessions(prevDrawers);
    }
    return res;
  };

  // 8. مسحوبات المالك (مع سقف النقدية المتاحة بالدرج + التعديل والحذف مع سجل التدقيق)
  const computeAvailableDrawerCashForDate = (targetDate: string, excludeWithdrawalId?: string): number => {
    const dayKey = toShopDateKey(targetDate, shopTimezone);
    const preview = computeDailyClosePreview({
      closeDate: dayKey,
      timeZone: shopTimezone,
      drawerSessions,
      ownerWithdrawals: ownerWithdrawals.filter(
        (w) => !w.deletedAt && (!excludeWithdrawalId || w.id !== excludeWithdrawalId)
      ),
      salesInvoices: salesInvoices.filter((s) => !s.deletedAt),
      salesReturns,
      onlineOrders,
      shippingSettlements,
      expenses: expenses.filter((e) => !e.deletedAt),
      supplierPayments,
      employeeTransactions,
      closingAdjustments,
      invoicePayments,
    });
    return round2(Math.max(0, preview.expectedCash));
  };

  const canManageOwners = () =>
    userRole === 'admin' || can('settings.manage') || can('withdrawals.create');

  const addShopOwner = async (data: {
    name: string;
  }): Promise<ActionResult & { owner?: ShopOwner }> => {
    if (!canManageOwners()) {
      const msg = 'غير مصرح لك بإدارة ملاك المحل حسب صلاحيات حسابك';
      errorToast(msg);
      return { ok: false, error: msg };
    }
    const trimmedName = (data.name || '').trim();
    if (!trimmedName) {
      return { ok: false, error: 'يرجى إدخال اسم المالك.' };
    }
    const duplicate = shopOwners.find(
      (o) => !o.deletedAt && o.name.trim().toLowerCase() === trimmedName.toLowerCase()
    );
    if (duplicate) {
      return { ok: false, error: `المالك "${trimmedName}" مسجل بالفعل.` };
    }

    const newOwner: ShopOwner = {
      id: generateUuid(),
      shopId: shopId || undefined,
      name: trimmedName,
      isActive: true,
      createdAt: new Date().toISOString(),
      deletedAt: null,
    };

    if (!supabase) {
      setShopOwners((prev) => [...prev, newOwner]);
      pushLocalAudit('INSERT', 'shop_owners', `إضافة مالك جديد: ${trimmedName}`);
      successToast(`تمت إضافة المالك "${trimmedName}" بنجاح`);
      return { ok: true, owner: newOwner };
    }

    const res = await runSupabaseWrite(
      'إضافة مالك جديد',
      async (sb, sId, uId) => {
        assertSupabaseOk(
          await sb.from('shop_owners').insert({
            id: newOwner.id,
            shop_id: sId,
            name: trimmedName,
            is_active: true,
          }),
          'إضافة مالك'
        );
        await insertAuditRow(
          sb,
          sId,
          uId,
          'INSERT',
          'shop_owners',
          `إضافة مالك جديد للمحل: ${trimmedName}`,
          newOwner.id
        );
      },
      `تمت إضافة المالك "${trimmedName}" بنجاح`
    );
    return res.ok ? { ...res, owner: newOwner } : res;
  };

  const updateShopOwner = async (
    id: string,
    updates: { name?: string; isActive?: boolean }
  ): Promise<ActionResult> => {
    if (!canManageOwners()) {
      const msg = 'غير مصرح لك بإدارة ملاك المحل حسب صلاحيات حسابك';
      errorToast(msg);
      return { ok: false, error: msg };
    }
    const existing = shopOwners.find((o) => o.id === id && !o.deletedAt);
    if (!existing) {
      return { ok: false, error: 'المالك غير موجود.' };
    }

    const nextName = updates.name !== undefined ? updates.name.trim() : existing.name;
    if (!nextName) {
      return { ok: false, error: 'يرجى إدخال اسم المالك.' };
    }
    const duplicate = shopOwners.find(
      (o) => !o.deletedAt && o.id !== id && o.name.trim().toLowerCase() === nextName.toLowerCase()
    );
    if (duplicate) {
      return { ok: false, error: `يوجد مالك آخر مسجل باسم "${nextName}".` };
    }

    const nextActive = updates.isActive !== undefined ? updates.isActive : existing.isActive;
    if (!nextActive && existing.isActive) {
      const check = canDeactivateOwner(shopOwners, id);
      if (!check.allowed) {
        return { ok: false, error: check.error };
      }
    }

    if (!supabase) {
      setShopOwners((prev) =>
        prev.map((o) => (o.id === id ? { ...o, name: nextName, isActive: nextActive } : o))
      );
      if (nextName !== existing.name) {
        setOwnerWithdrawals((prev) =>
          prev.map((w) => (w.ownerId === id ? { ...w, ownerName: nextName } : w))
        );
      }
      pushLocalAudit(
        'UPDATE',
        'shop_owners',
        `تعديل بيانات المالك (${existing.name} ← ${nextName}، الحالة: ${nextActive ? 'نشط' : 'موقوف'})`
      );
      successToast('تم تحديث بيانات المالك بنجاح');
      return { ok: true };
    }

    return runSupabaseWrite(
      'تعديل بيانات المالك',
      async (sb, sId, uId) => {
        assertSupabaseOk(
          await sb
            .from('shop_owners')
            .update({ name: nextName, is_active: nextActive })
            .eq('id', id)
            .eq('shop_id', sId),
          'تعديل بيانات المالك'
        );
        await insertAuditRow(
          sb,
          sId,
          uId,
          'UPDATE',
          'shop_owners',
          `تعديل بيانات المالك (${existing.name} ← ${nextName}، الحالة: ${nextActive ? 'نشط' : 'موقوف'})`,
          id
        );
      },
      'تم تحديث بيانات المالك بنجاح'
    );
  };

  const deleteShopOwner = async (id: string): Promise<ActionResult> => {
    if (!canManageOwners()) {
      const msg = 'غير مصرح لك بإدارة ملاك المحل حسب صلاحيات حسابك';
      errorToast(msg);
      return { ok: false, error: msg };
    }
    const existing = shopOwners.find((o) => o.id === id && !o.deletedAt);
    if (!existing) {
      return { ok: false, error: 'المالك غير موجود.' };
    }
    const check = canDeleteOwner(shopOwners, ownerWithdrawals, id);
    if (!check.allowed) {
      return { ok: false, error: check.error };
    }

    if (!supabase) {
      setShopOwners((prev) => prev.filter((o) => o.id !== id));
      pushLocalAudit('DELETE', 'shop_owners', `حذف المالك (${existing.name})`);
      successToast(`تم حذف المالك "${existing.name}" بنجاح`);
      return { ok: true };
    }

    return runSupabaseWrite(
      'حذف مالك',
      async (sb, sId, uId) => {
        const { count, error: countErr } = await sb
          .from('owner_withdrawals')
          .select('id', { count: 'exact', head: true })
          .eq('shop_id', sId)
          .eq('owner_id', id);
        if (countErr) {
          throw new Error(`تعذر التحقق من مسحوبات المالك: ${countErr.message}`);
        }
        if ((count || 0) > 0) {
          throw new Error(
            'لا يمكن حذف هذا المالك لوجود مسحوبات مسجلة باسمه. يمكنك إيقاف تفعيله بدلاً من الحذف.'
          );
        }
        assertSupabaseOk(
          await sb.from('shop_owners').delete().eq('id', id).eq('shop_id', sId),
          'حذف المالك'
        );
        await insertAuditRow(
          sb,
          sId,
          uId,
          'DELETE',
          'shop_owners',
          `حذف المالك (${existing.name}) بدون أي مسحوبات مرتبطة`,
          id
        );
      },
      `تم حذف المالك "${existing.name}" بنجاح`
    );
  };

  const canManageWallets = () => userRole === 'admin' || can('settings.manage');

  const addShopWallet = async (data: {
    name: string;
    phone?: string;
  }): Promise<ActionResult & { wallet?: ShopWallet }> => {
    if (!canManageWallets()) {
      const msg = 'غير مصرح لك بإدارة المحافظ الإلكترونية حسب صلاحيات حسابك';
      errorToast(msg);
      return { ok: false, error: msg };
    }
    const trimmedName = (data.name || '').trim();
    if (!trimmedName) {
      return { ok: false, error: 'يرجى إدخال اسم المحفظة.' };
    }
    const duplicate = shopWallets.find(
      (w) => !w.deletedAt && w.name.trim().toLowerCase() === trimmedName.toLowerCase()
    );
    if (duplicate) {
      return { ok: false, error: `المحفظة "${trimmedName}" مسجلة بالفعل.` };
    }

    const rawPhone = (data.phone || '').trim();
    let normalizedPhone: string | undefined;
    if (rawPhone) {
      const phoneCheck = validatePhone(rawPhone, { required: false, label: 'رقم المحفظة' });
      if (!phoneCheck.valid) {
        return { ok: false, error: phoneCheck.error || 'رقم المحفظة غير صحيح.' };
      }
      normalizedPhone = phoneCheck.normalized;
    }

    const newWallet: ShopWallet = {
      id: generateUuid(),
      shopId: shopId || undefined,
      name: trimmedName,
      phone: normalizedPhone,
      isActive: true,
      sortOrder: shopWallets.length,
      createdAt: new Date().toISOString(),
      deletedAt: null,
    };

    if (!supabase) {
      setShopWallets((prev) => [...prev, newWallet]);
      pushLocalAudit('INSERT', 'shop_wallets', `إضافة محفظة إلكترونية جديدة: ${trimmedName}`);
      successToast(`تمت إضافة المحفظة "${trimmedName}" بنجاح`);
      return { ok: true, wallet: newWallet };
    }

    const res = await runSupabaseWrite(
      'إضافة محفظة إلكترونية',
      async (sb, sId, uId) => {
        assertSupabaseOk(
          await sb.from('shop_wallets').insert({
            id: newWallet.id,
            shop_id: sId,
            name: trimmedName,
            phone: normalizedPhone || null,
            is_active: true,
            sort_order: newWallet.sortOrder,
          }),
          'إضافة محفظة إلكترونية'
        );
        await insertAuditRow(
          sb,
          sId,
          uId,
          'INSERT',
          'shop_wallets',
          `إضافة محفظة إلكترونية جديدة للمحل: ${trimmedName}`,
          newWallet.id
        );
      },
      `تمت إضافة المحفظة "${trimmedName}" بنجاح`
    );
    return res.ok ? { ...res, wallet: newWallet } : res;
  };

  const updateShopWallet = async (
    id: string,
    updates: { name?: string; phone?: string | null; isActive?: boolean }
  ): Promise<ActionResult> => {
    if (!canManageWallets()) {
      const msg = 'غير مصرح لك بإدارة المحافظ الإلكترونية حسب صلاحيات حسابك';
      errorToast(msg);
      return { ok: false, error: msg };
    }
    const existing = shopWallets.find((w) => w.id === id && !w.deletedAt);
    if (!existing) {
      return { ok: false, error: 'المحفظة غير موجودة.' };
    }

    const nextName = updates.name !== undefined ? updates.name.trim() : existing.name;
    if (!nextName) {
      return { ok: false, error: 'يرجى إدخال اسم المحفظة.' };
    }
    const duplicate = shopWallets.find(
      (w) => !w.deletedAt && w.id !== id && w.name.trim().toLowerCase() === nextName.toLowerCase()
    );
    if (duplicate) {
      return { ok: false, error: `توجد محفظة أخرى مسجلة باسم "${nextName}".` };
    }

    let nextPhone = existing.phone;
    if (updates.phone !== undefined) {
      const rawPhone = (updates.phone || '').trim();
      if (!rawPhone) {
        nextPhone = undefined;
      } else {
        const phoneCheck = validatePhone(rawPhone, { required: false, label: 'رقم المحفظة' });
        if (!phoneCheck.valid) {
          return { ok: false, error: phoneCheck.error || 'رقم المحفظة غير صحيح.' };
        }
        nextPhone = phoneCheck.normalized;
      }
    }

    const nextActive = updates.isActive !== undefined ? updates.isActive : existing.isActive;

    if (!supabase) {
      setShopWallets((prev) =>
        prev.map((w) =>
          w.id === id ? { ...w, name: nextName, phone: nextPhone, isActive: nextActive } : w
        )
      );
      pushLocalAudit(
        'UPDATE',
        'shop_wallets',
        `تعديل بيانات المحفظة (${existing.name} ← ${nextName}، الحالة: ${nextActive ? 'نشطة' : 'موقوفة'})`
      );
      successToast('تم تحديث بيانات المحفظة بنجاح');
      return { ok: true };
    }

    return runSupabaseWrite(
      'تعديل بيانات المحفظة',
      async (sb, sId, uId) => {
        assertSupabaseOk(
          await sb
            .from('shop_wallets')
            .update({
              name: nextName,
              phone: nextPhone || null,
              is_active: nextActive,
            })
            .eq('id', id)
            .eq('shop_id', sId),
          'تعديل بيانات المحفظة'
        );
        await insertAuditRow(
          sb,
          sId,
          uId,
          'UPDATE',
          'shop_wallets',
          `تعديل بيانات المحفظة (${existing.name} ← ${nextName}، الحالة: ${nextActive ? 'نشطة' : 'موقوفة'})`,
          id
        );
      },
      'تم تحديث بيانات المحفظة بنجاح'
    );
  };

  const deactivateShopWallet = async (id: string): Promise<ActionResult> => {
    return updateShopWallet(id, { isActive: false });
  };

  const addOwnerWithdrawal = async (
    data: Omit<OwnerWithdrawal, 'id' | 'createdAt' | 'ownerName' | 'ownerId'> & { ownerId?: string }
  ): Promise<ActionResult> => {
    const denied = denyIfUnauthorized('withdrawals.create');
    if (denied) return denied;
    const wDate = data.date || getTodayDateKey(shopTimezone);
    const locked = denyIfDateLocked(wDate);
    if (locked) return locked;

    const resolvedOwner = data.ownerId
      ? shopOwners.find((o) => o.id === data.ownerId && !o.deletedAt)
      : getDefaultActiveOwner(shopOwners);
    if (!resolvedOwner) {
      return { ok: false, error: 'يرجى اختيار مالك صالح لتسجيل المسحوبات.' };
    }
    if (data.ownerId && !resolvedOwner.isActive) {
      return { ok: false, error: `المالك "${resolvedOwner.name}" موقوف حالياً ولا يمكن تسجيل سحب جديد باسمه.` };
    }
    const selectedOwnerName = resolvedOwner.name;

    const amt = round2(Number(data.amount || 0));
    if (!Number.isFinite(amt) || amt <= 0) {
      return { ok: false, error: 'يجب إدخال مبلغ مسحوبات أكبر من صفر.' };
    }
    if (amt > 999999999.99) {
      return { ok: false, error: 'مبلغ المسحوبات يتجاوز الحد الأقصى المسموح.' };
    }

    if (data.paymentMethod === 'cash') {
      const available = computeAvailableDrawerCashForDate(wDate);
      if (amt > available + 0.009) {
        const msg = `لا يمكن سحب ${amt.toFixed(2)} ج.م نقداً لأن النقدية المتاحة بالدرج في يوم ${wDate} هي ${available.toFixed(2)} ج.م فقط.`;
        errorToast(msg);
        return { ok: false, error: msg };
      }
    }

    const wthId = generateUuid();
    const newWithdrawal: OwnerWithdrawal = {
      ...data,
      ownerId: resolvedOwner.id,
      amount: amt,
      date: wDate,
      id: wthId,
      ownerName: selectedOwnerName,
      createdAt: new Date().toISOString(),
      drawerSessionId: activeDrawer?.id || null,
    };

    let drawerWthUpdate: { cash_withdrawals: number; expected_cash: number } | null = null;
    if (activeDrawer && data.paymentMethod === 'cash' && toShopDateKey(activeDrawer.openedAt, shopTimezone) === wDate) {
      const newWithdrawals = round2(activeDrawer.cashWithdrawals + amt);
      const expected = calculateDrawerExpectedCash({
        openingCash: activeDrawer.openingCash,
        cashSales: activeDrawer.cashSales,
        cashDebtPayments: activeDrawer.cashDebtPayments,
        cashExpenses: activeDrawer.cashExpenses,
        cashSupplierPayments: activeDrawer.cashSupplierPayments,
        cashReturns: activeDrawer.cashReturns,
        cashWithdrawals: newWithdrawals,
        cashEmployeePayments: activeDrawer.cashEmployeePayments || 0,
      }).expectedCash;
      drawerWthUpdate = { cash_withdrawals: newWithdrawals, expected_cash: expected };
    }

    if (!supabase) {
      setOwnerWithdrawals((prev) => [newWithdrawal, ...prev]);
      if (activeDrawer && drawerWthUpdate) {
        setDrawerSessions((prev) =>
          prev.map((d) =>
            d.id === activeDrawer.id
              ? {
                ...d,
                cashWithdrawals: drawerWthUpdate!.cash_withdrawals,
                expectedCash: drawerWthUpdate!.expected_cash,
              }
              : d
          )
        );
      }
      pushLocalAudit(
        'WITHDRAWAL',
        'owner_withdrawals',
        `مسحوبات شخصية للمالك (${selectedOwnerName}) بمبلغ ${amt} ج.م (${data.reason})`
      );
      return { ok: true };
    }

    const activeDrawerId = activeDrawer?.id || null;
    return runSupabaseWrite('تسجيل مسحوبات المالك', async (sb, sId, uId) => {
      assertSupabaseOk(
        await sb.from('owner_withdrawals').insert({
          id: wthId,
          shop_id: sId,
          owner_id: resolvedOwner.id,
          amount: amt,
          payment_method: data.paymentMethod,
          withdrawal_date: wDate,
          drawer_session_id: activeDrawerId,
          reason: data.reason || null,
          created_by: uId,
          created_by_name: currentUserName,
        }),
        'تسجيل المسحوبات'
      );
      if (activeDrawerId) {
        await syncDrawerSessionTotalsOnServer(sb, sId, activeDrawerId);
      }
      await insertAuditRow(
        sb,
        sId,
        uId,
        'WITHDRAWAL',
        'owner_withdrawals',
        `مسحوبات شخصية للمالك (${selectedOwnerName}) بمبلغ ${amt} ج.م (${data.reason})`,
        wthId
      );
    });
  };

  const updateOwnerWithdrawal = async (
    id: string,
    updates: Partial<Pick<OwnerWithdrawal, 'ownerId' | 'amount' | 'paymentMethod' | 'date' | 'reason'>>
  ): Promise<ActionResult> => {
    const denied = denyIfUnauthorized('withdrawals.create');
    if (denied) return denied;
    const existing = ownerWithdrawals.find((w) => w.id === id);
    if (!existing) return { ok: false, error: 'قيد المسحوبات غير موجود.' };

    const lockOld = denyIfDateLocked(existing.date);
    if (lockOld) return lockOld;
    const nextDate = updates.date || existing.date;
    if (nextDate !== existing.date) {
      const lockNew = denyIfDateLocked(nextDate);
      if (lockNew) return lockNew;
    }

    const nextOwnerId = updates.ownerId || existing.ownerId;
    const resolvedOwner = shopOwners.find((o) => o.id === nextOwnerId && !o.deletedAt);
    if (!resolvedOwner) {
      return { ok: false, error: 'المالك المختار غير موجود.' };
    }
    if (updates.ownerId && updates.ownerId !== existing.ownerId && !resolvedOwner.isActive) {
      return { ok: false, error: `المالك "${resolvedOwner.name}" موقوف حالياً ولا يمكن نقل القيد إليه.` };
    }
    const prevOwnerName =
      shopOwners.find((o) => o.id === existing.ownerId)?.name || existing.ownerName;
    const nextOwnerName = resolvedOwner.name;

    const nextAmount = updates.amount !== undefined ? round2(Number(updates.amount)) : existing.amount;
    const nextMethod = updates.paymentMethod || existing.paymentMethod;
    const nextReason = (updates.reason !== undefined ? updates.reason : existing.reason).trim();

    if (!Number.isFinite(nextAmount) || nextAmount <= 0) {
      return { ok: false, error: 'يجب إدخال مبلغ مسحوبات أكبر من صفر.' };
    }
    if (nextMethod === 'cash') {
      const available = computeAvailableDrawerCashForDate(nextDate, id);
      if (nextAmount > available + 0.009) {
        const msg = `لا يمكن تعديل المسحوبات إلى ${nextAmount.toFixed(2)} ج.م لأن النقدية المتاحة بالدرج في يوم ${nextDate} هي ${available.toFixed(2)} ج.م فقط.`;
        errorToast(msg);
        return { ok: false, error: msg };
      }
    }

    const oldCash = existing.paymentMethod === 'cash' ? existing.amount : 0;
    const newCash = nextMethod === 'cash' ? nextAmount : 0;
    const cashDelta = round2(newCash - oldCash);
    const ownerChangeNote =
      nextOwnerId !== existing.ownerId ? ` — تغيير المالك من ${prevOwnerName} إلى ${nextOwnerName}` : '';

    if (!supabase) {
      setOwnerWithdrawals((prev) =>
        prev.map((w) =>
          w.id === id
            ? {
              ...w,
              ownerId: nextOwnerId,
              ownerName: nextOwnerName,
              amount: nextAmount,
              paymentMethod: nextMethod,
              date: nextDate,
              reason: nextReason,
            }
            : w
        )
      );
      if (activeDrawer && cashDelta !== 0) {
        setDrawerSessions((prev) =>
          prev.map((d) => {
            if (d.id !== activeDrawer.id) return d;
            const nw = round2(Math.max(0, d.cashWithdrawals + cashDelta));
            const exp = calculateDrawerExpectedCash({
              openingCash: d.openingCash,
              cashSales: d.cashSales,
              cashDebtPayments: d.cashDebtPayments,
              cashExpenses: d.cashExpenses,
              cashSupplierPayments: d.cashSupplierPayments,
              cashReturns: d.cashReturns,
              cashWithdrawals: nw,
              cashEmployeePayments: d.cashEmployeePayments || 0,
            }).expectedCash;
            return { ...d, cashWithdrawals: nw, expectedCash: exp };
          })
        );
      }
      pushLocalAudit(
        'UPDATE',
        'owner_withdrawals',
        `تعديل مسحوبات المالك (${nextOwnerName}) من ${existing.amount} إلى ${nextAmount} ج.م (${nextReason})${ownerChangeNote}`
      );
      successToast('تم تعديل قيد المسحوبات بنجاح');
      return { ok: true };
    }

    return runSupabaseWrite(
      'تعديل مسحوبات المالك',
      async (sb, sId, uId) => {
        assertSupabaseOk(
          await sb
            .from('owner_withdrawals')
            .update({
              owner_id: nextOwnerId,
              amount: nextAmount,
              payment_method: nextMethod,
              withdrawal_date: nextDate,
              reason: nextReason || null,
            })
            .eq('id', id)
            .eq('shop_id', sId),
          'تعديل قيد المسحوبات'
        );
        if (existing.drawerSessionId) {
          await syncDrawerSessionTotalsOnServer(sb, sId, existing.drawerSessionId);
        }
        await insertAuditRow(
          sb,
          sId,
          uId,
          'UPDATE',
          'owner_withdrawals',
          `تعديل مسحوبات المالك (${nextOwnerName}) من ${existing.amount} ج.م إلى ${nextAmount} ج.م (${nextReason})${ownerChangeNote}`,
          id
        );
      },
      'تم تعديل مسحوبات المالك وتحديث سجل التدقيق'
    );
  };

  const deleteOwnerWithdrawal = async (id: string): Promise<ActionResult> => {
    const denied = denyIfUnauthorized('withdrawals.create');
    if (denied) return denied;
    const existing = ownerWithdrawals.find((w) => w.id === id);
    if (!existing) return { ok: false, error: 'قيد المسحوبات غير موجود.' };

    const locked = denyIfDateLocked(existing.date);
    if (locked) return locked;

    const targetOwnerName =
      shopOwners.find((o) => o.id === existing.ownerId)?.name || existing.ownerName;
    const oldCash = existing.paymentMethod === 'cash' ? existing.amount : 0;

    if (!supabase) {
      setOwnerWithdrawals((prev) => prev.filter((w) => w.id !== id));
      if (activeDrawer && oldCash > 0) {
        setDrawerSessions((prev) =>
          prev.map((d) => {
            if (d.id !== activeDrawer.id) return d;
            const nw = round2(Math.max(0, d.cashWithdrawals - oldCash));
            const exp = calculateDrawerExpectedCash({
              openingCash: d.openingCash,
              cashSales: d.cashSales,
              cashDebtPayments: d.cashDebtPayments,
              cashExpenses: d.cashExpenses,
              cashSupplierPayments: d.cashSupplierPayments,
              cashReturns: d.cashReturns,
              cashWithdrawals: nw,
              cashEmployeePayments: d.cashEmployeePayments || 0,
            }).expectedCash;
            return { ...d, cashWithdrawals: nw, expectedCash: exp };
          })
        );
      }
      pushLocalAudit(
        'DELETE',
        'owner_withdrawals',
        `حذف مسحوبات المالك (${targetOwnerName}) بقيمة ${existing.amount} ج.م (${existing.reason})`
      );
      successToast('تم حذف قيد المسحوبات وإعادة المبلغ للدرج');
      return { ok: true };
    }

    return runSupabaseWrite(
      'حذف مسحوبات المالك',
      async (sb, sId, uId) => {
        assertSupabaseOk(
          await sb
            .from('owner_withdrawals')
            .update({ deleted_at: new Date().toISOString() })
            .eq('id', id)
            .eq('shop_id', sId),
          'حذف قيد المسحوبات'
        );
        if (existing.drawerSessionId) {
          await syncDrawerSessionTotalsOnServer(sb, sId, existing.drawerSessionId);
        }
        await insertAuditRow(
          sb,
          sId,
          uId,
          'DELETE',
          'owner_withdrawals',
          `حذف مسحوبات المالك (${targetOwnerName}) بقيمة ${existing.amount} ج.م (${existing.reason}) وإعادة أثرها للدرج`,
          id
        );
      },
      'تم حذف مسحوبات المالك وتوثيق ذلك بسجل التدقيق'
    );
  };

  // 9. الجرد الفعلي للمخزون
  const savePhysicalCountDraft = async (
    items: Array<{ productId: string; countedStock: number }>,
    notes?: string
  ): Promise<ActionResult & { countId?: string }> => {
    const denied = denyIfUnauthorized('inventory.manage');
    if (denied) return denied;
    const todayKey = getTodayDateKey(shopTimezone);
    const lockCheck = checkDateLockStatus(todayKey, dailyCloses, monthlyCloses, todayKey);
    if (lockCheck.locked) {
      const msg =
        lockCheck.scope === 'monthly'
          ? `لا يمكن حفظ مسودة الجرد الفعلي لأن شهر ${(lockCheck.lockedDate || todayKey).slice(0, 7)} مقفل. الجرد الفعلي يحتاج أن يكون اليوم والشهر مفتوحين — أعد فتح الشهر أولاً.`
          : `لا يمكن حفظ مسودة الجرد الفعلي لأن يوم ${lockCheck.lockedDate || todayKey} مقفل. الجرد الفعلي يحتاج أن يكون اليوم مفتوحاً — أعد فتح اليوم من شاشة الإقفال اليومي أولاً.`;
      if (lockCheck.isToday && lockCheck.scope === 'daily' && lockCheck.lockedDate) {
        setClosedTodayPrompt({ closeDate: lockCheck.lockedDate, message: msg });
      }
      errorToast(msg);
      return { ok: false, error: msg };
    }
    if (items.length === 0) {
      const msg = 'يرجى إدخال العدد الفعلي لصنف واحد على الأقل قبل حفظ مسودة الجرد.';
      errorToast(msg);
      return { ok: false, error: msg };
    }
    let totalVarCost = 0;
    const processedItems: PhysicalCountItem[] = [];

    for (const item of items) {
      const prod = products.find((p) => p.id === item.productId);
      if (!prod) continue;
      const systemStock = prod.currentStock;
      const variance = Number((item.countedStock - systemStock).toFixed(2));
      const unitCost = Number((prod.costPrice + prod.extraCost).toFixed(2));
      const varianceCost = Number((variance * unitCost).toFixed(2));
      totalVarCost += varianceCost;

      processedItems.push({
        id: generateUuid(),
        productId: prod.id,
        productName: prod.name,
        systemStock,
        countedStock: item.countedStock,
        variance,
        unitCost,
        varianceCost,
      });
    }

    const countId = generateUuid();
    const countDate = getTodayDateKey(shopTimezone);
    const newCount: PhysicalCount = {
      id: countId,
      countNumber: physicalCounts.length + 1,
      countDate,
      status: 'draft',
      items: processedItems,
      totalVarianceCost: Number(totalVarCost.toFixed(2)),
      notes: notes || '',
      createdAt: new Date().toISOString(),
    };

    if (!supabase) {
      setPhysicalCounts((prev) => [newCount, ...prev]);
      pushLocalAudit('CREATE', 'physical_counts', `مسودة جرد مخزن #${newCount.countNumber}`);
      successToast('تم حفظ مسودة الجرد الفعلي بنجاح');
      return { ok: true, countId };
    }

    const res = await runSupabaseWrite('حفظ مسودة الجرد', async (sb, sId, uId) => {
      assertSupabaseOk(
        await sb.from('physical_inventory_counts').insert({
          id: countId,
          shop_id: sId,
          count_date: countDate,
          status: 'draft',
          total_variance_cost: newCount.totalVarianceCost,
          notes: newCount.notes || null,
          created_by: uId,
        }),
        'حفظ رأس الجرد'
      );
      if (processedItems.length > 0) {
        assertSupabaseOk(
          await sb.from('physical_inventory_items').insert(
            processedItems.map((it) => ({
              id: it.id,
              shop_id: sId,
              count_id: countId,
              product_id: it.productId,
              product_name: it.productName,
              system_stock: it.systemStock,
              counted_stock: it.countedStock,
              variance: it.variance,
              unit_cost: it.unitCost,
              variance_cost: it.varianceCost,
            }))
          ),
          'حفظ بنود الجرد'
        );
      }
      await insertAuditRow(
        sb,
        sId,
        uId,
        'CREATE',
        'physical_counts',
        `مسودة جرد مخزن رقم #${newCount.countNumber}`,
        countId
      );
    });
    return { ...res, countId: res.ok ? countId : undefined };
  };

  const approvePhysicalCount = async (
    countId: string
  ): Promise<ActionResult & { driftedItems?: StocktakeDriftItem[] }> => {
    const denied = denyIfUnauthorized('inventory.manage');
    if (denied) return denied;
    const count = physicalCounts.find((c) => c.id === countId);
    if (!count) return { ok: false, error: 'الجرد غير موجود' };
    const lockedCountDate = denyIfDateLocked(count.countDate);
    if (lockedCountDate) return lockedCountDate;
    const lockedToday = denyIfDateLocked(getTodayDateKey(shopTimezone));
    if (lockedToday) return lockedToday;
    for (const cItem of count.items) {
      if (!Number.isFinite(cItem.countedStock) || cItem.countedStock < 0) {
        return {
          ok: false,
          error: `لا يمكن اعتماد رصيد سالب (${cItem.countedStock}) للصنف "${cItem.productName}".`,
        };
      }
    }
    const approvedAt = new Date().toISOString();

    const formatDriftError = (drifted: StocktakeDriftItem[]): string => {
      const details = drifted
        .slice(0, 5)
        .map(
          (d) =>
            `"${d.productName}" (عند فتح الجرد: ${d.baselineStock} ← الآن: ${d.liveStock})`
        )
        .join('، ');
      const suffix = drifted.length > 5 ? ` وغيرها (${drifted.length} أصناف)` : '';
      return `تم رفض اعتماد الجرد لأن رصيد بعض الأصناف تغيّر بعد فتح الجلسة: ${details}${suffix}. يرجى إعادة عد هذه الأصناف أو فتح جلسة جرد جديدة.`;
    };

    if (!supabase) {
      const liveMap = new Map<string, number>(
        products.map((p) => [p.id, Number(p.currentStock || 0)])
      );
      const drift = detectStocktakeBalanceDrift(count.items, liveMap);
      if (drift.hasDrift) {
        const msg = formatDriftError(drift.driftedItems);
        errorToast(msg);
        return { ok: false, error: msg, driftedItems: drift.driftedItems };
      }

      const localCountMovements: Array<{
        productId: string;
        movementType: StockMovementType;
        quantityDelta: number;
        unitCost: number;
        referenceType: StockReferenceType;
        referenceId: string;
        balanceAfter: number;
        note: string;
      }> = [];
      setProducts((prev) =>
        prev.map((p) => {
          const cItem = count.items.find((item) => item.productId === p.id);
          if (cItem) {
            const diff = Number((cItem.countedStock - p.currentStock).toFixed(2));
            if (diff !== 0) {
              localCountMovements.push({
                productId: p.id,
                movementType: 'adjustment',
                quantityDelta: diff,
                unitCost: Number((p.costPrice + p.extraCost).toFixed(2)),
                referenceType: 'physical_count',
                referenceId: countId,
                balanceAfter: cItem.countedStock,
                note: `تسوية جرد فعلي #${count.countNumber}`,
              });
            }
            return { ...p, currentStock: cItem.countedStock };
          }
          return p;
        })
      );
      if (localCountMovements.length > 0) {
        recordLocalStockMovements(localCountMovements);
      }
      setPhysicalCounts((prev) =>
        prev.map((c) =>
          c.id === countId ? { ...c, status: 'approved', approvedAt, approvedBy: ownerName } : c
        )
      );
      pushLocalAudit('APPROVE', 'physical_counts', `اعتماد الجرد #${count.countNumber}`);
      return { ok: true };
    }

    let detectedDriftedItems: StocktakeDriftItem[] = [];
    const writeRes = await runSupabaseWrite('اعتماد الجرد', async (sb, sId, uId) => {
      // جلب الأرصدة الحية من القاعدة قبل الاعتماد ومقارنتها برصيد وقت فتح الجلسة
      const liveProdRes = assertSupabaseOk(
        await sb
          .from('products')
          .select('id, current_stock, cost_price, extra_cost')
          .eq('shop_id', sId)
          .in(
            'id',
            count.items.map((it) => it.productId)
          ),
        'قراءة الأرصدة الحية قبل اعتماد الجرد'
      );
      const liveStockMap = new Map<string, { stock: number; unitCost: number }>();
      const liveStockNumbers = new Map<string, number>();
      (liveProdRes.data || []).forEach((row: any) => {
        const stockNum = Number(row.current_stock || 0);
        liveStockMap.set(row.id, {
          stock: stockNum,
          unitCost: Number((Number(row.cost_price || 0) + Number(row.extra_cost || 0)).toFixed(2)),
        });
        liveStockNumbers.set(row.id, stockNum);
      });

      const drift = detectStocktakeBalanceDrift(count.items, liveStockNumbers);
      if (drift.hasDrift) {
        detectedDriftedItems = drift.driftedItems;
        throw new Error(formatDriftError(drift.driftedItems));
      }

      let recomputedTotalVarianceCost = 0;
      for (const cItem of count.items) {
        const live = liveStockMap.get(cItem.productId);
        if (!live) {
          throw new Error(`تعذر العثور على الصنف "${cItem.productName}" في القاعدة؛ يرجى تحديث الصفحة وإعادة المحاولة.`);
        }
        const safeCounted = Number(cItem.countedStock.toFixed(2));
        const liveVariance = Number((safeCounted - live.stock).toFixed(2));
        const liveVarianceCost = Number((liveVariance * live.unitCost).toFixed(2));
        recomputedTotalVarianceCost = Number(
          (recomputedTotalVarianceCost + liveVarianceCost).toFixed(2)
        );

        assertSupabaseOk(
          await sb
            .from('physical_inventory_items')
            .update({
              system_stock: live.stock,
              counted_stock: safeCounted,
              variance: liveVariance,
              variance_cost: liveVarianceCost,
            })
            .eq('id', cItem.id)
            .eq('shop_id', sId),
          'تحديث فارق بند الجرد على الرصيد الحي'
        );

        if (liveVariance !== 0) {
          await applyStockMovementOnServer(sb, {
            productId: cItem.productId,
            movementType: 'adjustment',
            quantityDelta: liveVariance,
            unitCost: live.unitCost,
            referenceType: 'physical_count',
            referenceId: countId,
            note: `تسوية فارق جرد فعلي رقم #${count.countNumber} (النظام: ${live.stock} ← الفعلي: ${safeCounted})`,
            allowZeroBase: liveVariance > 0,
            actionLabel: 'تسوية رصيد الصنف بعد الجرد',
          });
        }
      }
      assertSupabaseOk(
        await sb
          .from('physical_inventory_counts')
          .update({
            status: 'approved',
            total_variance_cost: recomputedTotalVarianceCost,
            approved_at: approvedAt,
            approved_by: uId,
          })
          .eq('id', countId)
          .eq('shop_id', sId),
        'اعتماد جلسة الجرد'
      );
      await insertAuditRow(
        sb,
        sId,
        uId,
        'APPROVE',
        'physical_counts',
        `اعتماد نتيجة الجرد الفعلي رقم #${count.countNumber} وتحديث أرصدة المخزن رسمياً`,
        countId
      );
    });
    if (!writeRes.ok && detectedDriftedItems.length > 0) {
      return { ...writeRes, driftedItems: detectedDriftedItems };
    }
    return writeRes;
  };

  // 10. الدرج اليومي (يسمح بفتح وردية جديدة برصيد افتتاح صريح بعد إغلاق الوردية السابقة)
  const openNewDrawerSession = async (openingCash: number): Promise<ActionResult> => {
    const denied = denyIfUnauthorized('drawer.open_close');
    if (denied) return denied;
    const safeOpeningCash = Number(Number(openingCash).toFixed(2));
    if (!Number.isFinite(safeOpeningCash) || safeOpeningCash < 0) {
      const msg = 'لا يمكن فتح وردية الدرج برصيد افتتاحي سالب. أدخل 0 أو أكثر.';
      errorToast(msg);
      return { ok: false, error: msg };
    }
    const todayKey = getTodayDateKey(shopTimezone);
    const existingOpen = drawerSessions.find((s) => s.status === 'open');
    if (existingOpen) {
      const openDay = toShopDateKey(existingOpen.openedAt, shopTimezone);
      return {
        ok: false,
        error: `يوجد بالفعل وردية درج مفتوحة (جلسة #${existingOpen.sessionNumber} بتاريخ ${openDay}). أغلق الوردية المفتوحة أولاً قبل فتح وردية جديدة.`,
      };
    }
    const lockedToday = denyIfDateLocked(todayKey);
    if (lockedToday) return lockedToday;
    const drawerId = generateUuid();
    const openedAt = new Date().toISOString();
    const nextSessionNumber =
      drawerSessions.reduce((max, s) => Math.max(max, Number(s.sessionNumber || 0)), 0) + 1;
    const newSession: DrawerSession = {
      id: drawerId,
      sessionNumber: nextSessionNumber,
      openedAt,
      status: 'open',
      openingCash: safeOpeningCash,
      cashSales: 0,
      cashReturns: 0,
      cashDebtPayments: 0,
      cashSupplierPayments: 0,
      cashExpenses: 0,
      cashWithdrawals: 0,
      expectedCash: safeOpeningCash,
      actualCash: null,
      difference: null,
      walletTotal: 0,
      instapayTotal: 0,
    };

    if (!supabase) {
      setDrawerSessions((prev) => [newSession, ...prev]);
      pushLocalAudit('OPEN', 'drawer_sessions', `فتح وردية درج برصيد ${openingCash} ج.م`);
      successToast('تم فتح وردية الدرج بنجاح');
      return { ok: true };
    }

    const prevDrawers = drawerSessions;
    setDrawerSessions((prev) => [newSession, ...prev]);

    const res = await runSupabaseWrite('فتح وردية الدرج', async (sb, sId, uId) => {
      assertSupabaseOk(
        await sb.from('drawer_sessions').insert({
          id: drawerId,
          shop_id: sId,
          status: 'open',
          opened_at: openedAt,
          opening_cash: newSession.openingCash,
          expected_cash: newSession.expectedCash,
          opened_by: uId,
          opened_by_name: currentUserName,
        }),
        'فتح جلسة الدرج'
      );
      await insertAuditRow(
        sb,
        sId,
        uId,
        'OPEN',
        'drawer_sessions',
        `فتح وردية درج جديدة برصيد افتتاحي ${openingCash} ج.م`,
        drawerId
      );
    });
    if (!res.ok) setDrawerSessions(prevDrawers);
    return res;
  };

  const closeDrawerSession = async (
    actualCash: number,
    closingNotes?: string,
    opts?: { varianceConfirmed?: boolean; varianceReason?: string }
  ): Promise<ActionResult> => {
    const denied = denyIfUnauthorized('drawer.open_close');
    if (denied) return denied;
    if (!activeDrawer) return { ok: false, error: 'لا توجد وردية درج مفتوحة لإغلاقها' };

    const actual = Number(Number(actualCash).toFixed(2));
    if (!Number.isFinite(actual) || actual < 0) {
      const msg = 'لا يمكن إغلاق الدرج برصيد فعلي سالب. أدخل النقدية المعدودة (0 أو أكثر).';
      errorToast(msg);
      return { ok: false, error: msg };
    }

    const sessionTotals = computeDrawerSessionTotals({
      session: { ...activeDrawer, actualCash: actual },
      salesInvoices: salesInvoices.filter((s) => !s.deletedAt),
      salesReturns,
      customerPayments,
      supplierPayments,
      expenses: expenses.filter((e) => !e.deletedAt),
      ownerWithdrawals: ownerWithdrawals.filter((w) => !w.deletedAt),
      employeeTransactions,
    });
    const unifiedExpected = sessionTotals.expectedCash;
    const difference = Number((actual - unifiedExpected).toFixed(2));
    const varianceGate = evaluateClosingVarianceGate({
      cashDifference: difference,
      threshold: closingVarianceThreshold,
      varianceReason: opts?.varianceReason ?? closingNotes,
      varianceConfirmed: opts?.varianceConfirmed,
    });
    if (!varianceGate.allowed) {
      const msg =
        varianceGate.error || 'يجب كتابة سبب الفارق وتأكيد المراجعة قبل إغلاق الدرج.';
      errorToast(msg);
      return { ok: false, error: msg };
    }

    const closedAt = new Date().toISOString();
    const targetId = activeDrawer.id;

    if (!supabase) {
      setDrawerSessions((prev) =>
        prev.map((d) =>
          d.id === targetId
            ? {
              ...d,
              status: 'closed',
              closedAt,
              cashSales: sessionTotals.cashSales,
              walletTotal: sessionTotals.walletTotal,
              instapayTotal: sessionTotals.instapayTotal,
              cashReturns: sessionTotals.cashReturns,
              cashDebtPayments: sessionTotals.cashDebtPayments,
              cashSupplierPayments: sessionTotals.cashSupplierPayments,
              cashExpenses: sessionTotals.cashExpenses,
              cashWithdrawals: sessionTotals.cashWithdrawals,
              cashEmployeePayments: sessionTotals.cashEmployeePayments,
              expectedCash: unifiedExpected,
              actualCash: actual,
              difference,
              closingNotes: closingNotes || '',
            }
            : d
        )
      );
      pushLocalAudit('CLOSE', 'drawer_sessions', `إغلاق الدرج بفارق ${difference} ج.م`);
      successToast('تم إغلاق الدرج وحفظ اليومية');
      return { ok: true };
    }

    const prevDrawers = drawerSessions;
    setDrawerSessions((prev) =>
      prev.map((d) =>
        d.id === targetId
          ? {
            ...d,
            status: 'closed',
            closedAt,
            cashSales: sessionTotals.cashSales,
            walletTotal: sessionTotals.walletTotal,
            instapayTotal: sessionTotals.instapayTotal,
            cashReturns: sessionTotals.cashReturns,
            cashDebtPayments: sessionTotals.cashDebtPayments,
            cashSupplierPayments: sessionTotals.cashSupplierPayments,
            cashExpenses: sessionTotals.cashExpenses,
            cashWithdrawals: sessionTotals.cashWithdrawals,
            cashEmployeePayments: sessionTotals.cashEmployeePayments,
            expectedCash: unifiedExpected,
            actualCash: actual,
            difference,
            closingNotes: closingNotes || '',
          }
          : d
      )
    );

    const res = await runSupabaseWrite('إغلاق الدرج', async (sb, sId, uId) => {
      assertSupabaseOk(
        await sb
          .from('drawer_sessions')
          .update({
            status: 'closed',
            closed_at: closedAt,
            cash_sales: sessionTotals.cashSales,
            wallet_total: sessionTotals.walletTotal,
            instapay_total: sessionTotals.instapayTotal,
            cash_returns: sessionTotals.cashReturns,
            cash_customer_debt_payments: sessionTotals.cashDebtPayments,
            cash_supplier_payments: sessionTotals.cashSupplierPayments,
            cash_expenses: sessionTotals.cashExpenses,
            cash_withdrawals: sessionTotals.cashWithdrawals,
            cash_employee_payments: sessionTotals.cashEmployeePayments,
            expected_cash: unifiedExpected,
            actual_cash: actual,
            difference,
            closing_notes: closingNotes || null,
            closed_by: uId,
            closed_by_name: currentUserName,
          })
          .eq('id', targetId)
          .eq('shop_id', sId),
        'تقفيل وإغلاق الدرج'
      );
      await syncDrawerSessionTotalsOnServer(sb, sId, targetId);
      await insertAuditRow(
        sb,
        sId,
        uId,
        'CLOSE',
        'drawer_sessions',
        `إغلاق الدرج: المتوقع ${unifiedExpected} ج.م، الفعلي ${actual} ج.م (الفارق: ${difference} ج.م)${closingNotes ? ` — ${closingNotes}` : ''}`,
        targetId
      );
    });
    if (!res.ok) setDrawerSessions(prevDrawers);
    return res;
  };

  const reopenDrawerSession = async (
    sessionId?: string,
    openingCashOverride?: number
  ): Promise<ActionResult> => {
    const denied = denyIfUnauthorized('drawer.reopen');
    if (denied) return denied;
    const timestamp = new Date().toISOString();
    const formattedTime = new Date().toLocaleTimeString('ar-EG', {
      hour: '2-digit',
      minute: '2-digit',
    });
    const targetSession = sessionId
      ? drawerSessions.find((d) => d.id === sessionId)
      : drawerSessions.find((d) => d.status === 'closed');
    const targetId = targetSession?.id;
    if (!targetId || !targetSession) {
      return { ok: false, error: 'لا توجد جلسة درج مغلقة لإعادة فتحها' };
    }
    const hasOpeningOverride =
      typeof openingCashOverride === 'number' &&
      Number.isFinite(openingCashOverride) &&
      openingCashOverride >= 0;
    const nextOpeningCash = hasOpeningOverride
      ? round2(openingCashOverride)
      : targetSession.openingCash;
    const nextExpectedCash = hasOpeningOverride
      ? calculateDrawerExpectedCash({
        openingCash: nextOpeningCash,
        cashSales: targetSession.cashSales,
        cashDebtPayments: targetSession.cashDebtPayments,
        cashExpenses: targetSession.cashExpenses,
        cashSupplierPayments: targetSession.cashSupplierPayments,
        cashReturns: targetSession.cashReturns,
        cashWithdrawals: targetSession.cashWithdrawals,
        cashEmployeePayments: targetSession.cashEmployeePayments || 0,
      }).expectedCash
      : targetSession.expectedCash;

    if (!supabase) {
      setDrawerSessions((prev) =>
        prev.map((d) =>
          d.id === targetId
            ? {
              ...d,
              status: 'open',
              openingCash: nextOpeningCash,
              expectedCash: nextExpectedCash,
              reopenedAt: timestamp,
              reopenedBy: currentUserName || ownerName,
              closedAt: null,
              actualCash: null,
              difference: null,
            }
            : d
        )
      );
      pushLocalAudit(
        'REOPEN',
        'drawer_sessions',
        `إعادة فتح الدرج المغلق بواسطة ${currentUserName || ownerName}${hasOpeningOverride ? ` (رصيد افتتاح ${nextOpeningCash} ج.م)` : ''}`
      );
      successToast('تم إعادة فتح الدرج بنجاح');
      return { ok: true };
    }

    const prevDrawers = drawerSessions;
    setDrawerSessions((prev) =>
      prev.map((d) =>
        d.id === targetId
          ? {
            ...d,
            status: 'open',
            openingCash: nextOpeningCash,
            expectedCash: nextExpectedCash,
            reopenedAt: timestamp,
            reopenedBy: currentUserName || ownerName,
            closedAt: null,
            actualCash: null,
            difference: null,
          }
          : d
      )
    );

    const res = await runSupabaseWrite('إعادة فتح الدرج', async (sb, sId, uId) => {
      assertSupabaseOk(
        await sb
          .from('drawer_sessions')
          .update({
            status: 'open',
            ...(hasOpeningOverride
              ? { opening_cash: nextOpeningCash, expected_cash: nextExpectedCash }
              : {}),
            reopened_at: timestamp,
            reopened_by: uId,
            reopened_by_name: currentUserName,
            closed_at: null,
            actual_cash: null,
            difference: null,
          })
          .eq('id', targetId)
          .eq('shop_id', sId),
        'إعادة فتح الدرج'
      );
      await syncDrawerSessionTotalsOnServer(sb, sId, targetId);
      await insertAuditRow(
        sb,
        sId,
        uId,
        'REOPEN',
        'drawer_sessions',
        `إعادة فتح الدرج المغلق بواسطة ${ownerName} في ${formattedTime}${hasOpeningOverride ? ` برصيد افتتاح ${nextOpeningCash} ج.م` : ''} وتفعيل صلاحية إصدار الفواتير`,
        targetId
      );
    });
    if (!res.ok) setDrawerSessions(prevDrawers);
    return res;
  };

  // 11. استيراد الإكسيل (حفظ الصفوف الصالحة حتى عند فشل صفوف أخرى + توثيق سجل التدقيق)
  const importDataFromExcel = async (
    type: string,
    data: any[],
    meta?: {
      fileName?: string;
      sheetName?: string;
      previewSkippedCount?: number;
      previewSkippedReasons?: string[];
    }
  ): Promise<
    ActionResult & { importedCount?: number; skippedCount?: number; skippedReasons?: string[] }
  > => {
    const denied = denyIfUnauthorized('import.execute');
    if (denied) return denied;

    const fileLabel = meta?.fileName?.trim() || meta?.sheetName?.trim() || 'ملف إكسيل';
    const previewSkippedReasons = Array.isArray(meta?.previewSkippedReasons)
      ? meta!.previewSkippedReasons
      : [];
    const previewSkippedCount = Math.max(
      Number(meta?.previewSkippedCount || 0),
      previewSkippedReasons.length
    );

    const writeImportAuditRow = async (
      sb: NonNullable<typeof supabase>,
      sId: string,
      uId: string,
      tableName: string,
      importedCount: number,
      totalSkippedCount: number,
      allReasons: string[]
    ) => {
      const id = generateUuid();
      const details = `استيراد ملف "${fileLabel}" (${tableName}): تم استيراد ${importedCount} صف، وتم تخطي ${totalSkippedCount} صف`;
      assertSupabaseOk(
        await sb.from('audit_logs').insert({
          id,
          shop_id: sId,
          table_name: tableName,
          record_id: id,
          action: 'IMPORT',
          new_data: {
            details,
            file_name: fileLabel,
            sheet_name: meta?.sheetName || null,
            entity_type: type,
            imported_count: importedCount,
            skipped_count: totalSkippedCount,
            skipped_reasons: allReasons.slice(0, 50),
          },
          changed_by: uId,
          actor_name: currentUserName,
          actor_role: userRole,
        }),
        'تسجيل عملية الاستيراد في سجل التدقيق'
      );
    };

    if (type === 'products') {
      const normalized = data.map((d) => ({ ...d, id: generateUuid() }));
      const existingBarcodeSet = new Set(
        products
          .filter((p) => !p.deletedAt && p.barcode)
          .map((p) => p.barcode.trim().toLowerCase())
      );
      const validToInsert: any[] = [];
      const runtimeSkippedReasons: string[] = [];

      for (const p of normalized) {
        const cleanBc = (p.barcode || '').toString().trim().toLowerCase();
        const costVal = Number(p.costPrice);
        const saleVal = Number(p.salePrice);
        const stockVal = Number(p.currentStock ?? p.openingStock ?? 0);

        if (!p.name || !String(p.name).trim()) {
          runtimeSkippedReasons.push('صف بدون اسم صنف');
          continue;
        }
        if (!Number.isFinite(costVal) || costVal < 0 || costVal > 999999999.99) {
          runtimeSkippedReasons.push(`"${p.name}": سعر التكلفة (${p.costPrice}) غير صالح`);
          continue;
        }
        if (!Number.isFinite(saleVal) || saleVal <= 0 || saleVal > 999999999.99) {
          runtimeSkippedReasons.push(`"${p.name}": سعر البيع (${p.salePrice}) غير صالح`);
          continue;
        }
        if (!Number.isFinite(stockVal) || stockVal < 0) {
          runtimeSkippedReasons.push(`"${p.name}": رصيد أول المدة (${stockVal}) لا يمكن أن يكون سالباً`);
          continue;
        }
        if (cleanBc && existingBarcodeSet.has(cleanBc)) {
          runtimeSkippedReasons.push(`"${p.name}": الباركود (${p.barcode}) مستخدم بالفعل لصنف موجود في المتجر`);
          continue;
        }
        if (cleanBc) existingBarcodeSet.add(cleanBc);
        validToInsert.push(p);
      }

      if (!supabase) {
        if (validToInsert.length > 0) {
          setProducts((prev) => [...validToInsert, ...prev]);
          recordLocalStockMovements(
            validToInsert
              .filter((p) => Number(p.currentStock ?? p.openingStock ?? 0) > 0)
              .map((p) => {
                const qty = Number(p.currentStock ?? p.openingStock ?? 0);
                return {
                  productId: p.id,
                  movementType: 'adjustment' as StockMovementType,
                  quantityDelta: qty,
                  unitCost: Number(((p.costPrice || 0) + (p.extraCost || 0)).toFixed(2)),
                  referenceType: 'excel_import' as StockReferenceType,
                  referenceId: p.id,
                  balanceAfter: qty,
                  note: 'رصيد افتتاحي من استيراد شيت الإكسيل',
                };
              })
          );
        }
        const totalSkipped = previewSkippedCount + runtimeSkippedReasons.length;
        const allReasons = [...previewSkippedReasons, ...runtimeSkippedReasons];
        pushLocalAudit(
          'IMPORT',
          'products',
          `استيراد ملف "${fileLabel}" (products): تم استيراد ${validToInsert.length} صف، وتم تخطي ${totalSkipped} صف`
        );
        if (validToInsert.length > 0) {
          successToast(`تم استيراد ${validToInsert.length} صف، وتم تخطي ${totalSkipped} صف`);
        } else {
          errorToast(`لم يتم استيراد أي صنف (تم تخطي ${totalSkipped} صف)`);
        }
        return {
          ok: validToInsert.length > 0,
          importedCount: validToInsert.length,
          skippedCount: totalSkipped,
          skippedReasons: allReasons,
          error:
            validToInsert.length === 0
              ? `تم استيراد 0 صف، وتم تخطي ${totalSkipped} صف${allReasons.length > 0 ? `: ${allReasons.join(' | ')}` : ''}`
              : undefined,
        };
      }

      let importedCount = 0;
      const serverSkipped = [...runtimeSkippedReasons];
      const res = await runSupabaseWrite(
        'استيراد المنتجات',
        async (sb, sId, uId) => {
          for (const p of validToInsert) {
            const qty = Number(p.currentStock ?? p.openingStock ?? 0);
            const { error: rowErr } = await sb.from('products').insert({
              id: p.id,
              shop_id: sId,
              name: String(p.name).trim(),
              barcode: p.barcode ? String(p.barcode).trim() : null,
              category_name: p.category || 'عام',
              cost_price: Number(p.costPrice || 0),
              extra_cost: Number(p.extraCost || 0),
              sale_price: Number(p.salePrice || 0),
              opening_stock: Number(p.openingStock || 0),
              current_stock: 0,
              min_stock_alert: Number(p.minStockAlert ?? 5),
              unit: p.unit || 'قطعة',
            });
            if (rowErr) {
              serverSkipped.push(`"${p.name}": ${rowErr.message}`);
              continue;
            }
            if (qty > 0) {
              try {
                await applyStockMovementOnServer(sb, {
                  productId: p.id,
                  movementType: 'adjustment',
                  quantityDelta: qty,
                  unitCost: Number(((p.costPrice || 0) + (p.extraCost || 0)).toFixed(2)),
                  referenceType: 'excel_import',
                  referenceId: p.id,
                  note: 'رصيد افتتاحي من استيراد شيت الإكسيل',
                  allowZeroBase: true,
                  actionLabel: 'تسجيل رصيد الإكسيل في سجل الحركات',
                });
              } catch (mvErr: any) {
                await sb.from('products').delete().eq('id', p.id).eq('shop_id', sId);
                serverSkipped.push(`"${p.name}": ${mvErr?.message || 'تعذر تسجيل الرصيد الافتتاحي'}`);
                continue;
              }
            }
            importedCount += 1;
          }
          const totalSkipped = previewSkippedCount + serverSkipped.length;
          const allReasons = [...previewSkippedReasons, ...serverSkipped];
          await writeImportAuditRow(sb, sId, uId, 'products', importedCount, totalSkipped, allReasons);
          if (importedCount === 0) {
            throw new Error(
              `تم استيراد 0 صف، وتم تخطي ${totalSkipped} صف${allReasons.length > 0 ? `: ${allReasons.join(' | ')}` : ''}`
            );
          }
        },
        `تم استيراد البيانات من "${fileLabel}" بنجاح`
      );
      const totalSkipped = previewSkippedCount + serverSkipped.length;
      const allReasons = [...previewSkippedReasons, ...serverSkipped];
      if (!res.ok) {
        return { ...res, importedCount, skippedCount: totalSkipped, skippedReasons: allReasons };
      }
      return {
        ok: true,
        importedCount,
        skippedCount: totalSkipped,
        skippedReasons: allReasons,
      };
    } else if (type === 'customers') {
      const normalized = data.map((d) => ({ ...d, id: generateUuid() }));
      if (!supabase) {
        setCustomers((prev) => [...normalized, ...prev]);
        pushLocalAudit(
          'IMPORT',
          'customers',
          `استيراد ملف "${fileLabel}" (customers): تم استيراد ${normalized.length} صف، وتم تخطي ${previewSkippedCount} صف`
        );
        return {
          ok: normalized.length > 0,
          importedCount: normalized.length,
          skippedCount: previewSkippedCount,
          skippedReasons: previewSkippedReasons,
        };
      }
      let importedCount = 0;
      const skippedReasons: string[] = [];
      const res = await runSupabaseWrite('استيراد العملاء', async (sb, sId, uId) => {
        for (const c of normalized) {
          const { error: rowErr } = await sb.from('customers').insert({
            id: c.id,
            shop_id: sId,
            name: c.name,
            phone: c.phone || null,
            credit_limit: c.creditLimit || 0,
            current_balance: c.currentBalance || 0,
            notes: c.notes || null,
          });
          if (rowErr) {
            skippedReasons.push(`"${c.name}": ${rowErr.message}`);
            continue;
          }
          importedCount += 1;
        }
        const totalSkipped = previewSkippedCount + skippedReasons.length;
        const allReasons = [...previewSkippedReasons, ...skippedReasons];
        await writeImportAuditRow(sb, sId, uId, 'customers', importedCount, totalSkipped, allReasons);
      });
      const totalSkipped = previewSkippedCount + skippedReasons.length;
      return {
        ...res,
        ok: res.ok && importedCount > 0,
        importedCount,
        skippedCount: totalSkipped,
        skippedReasons: [...previewSkippedReasons, ...skippedReasons],
      };
    } else if (type === 'suppliers') {
      const normalized = data.map((d) => ({ ...d, id: generateUuid() }));
      if (!supabase) {
        setSuppliers((prev) => [...normalized, ...prev]);
        pushLocalAudit(
          'IMPORT',
          'suppliers',
          `استيراد ملف "${fileLabel}" (suppliers): تم استيراد ${normalized.length} صف، وتم تخطي ${previewSkippedCount} صف`
        );
        return {
          ok: normalized.length > 0,
          importedCount: normalized.length,
          skippedCount: previewSkippedCount,
          skippedReasons: previewSkippedReasons,
        };
      }
      let importedCount = 0;
      const skippedReasons: string[] = [];
      const res = await runSupabaseWrite('استيراد الموردين', async (sb, sId, uId) => {
        for (const s of normalized) {
          const { error: rowErr } = await sb.from('suppliers').insert({
            id: s.id,
            shop_id: sId,
            name: s.name,
            company: s.company || null,
            phone: s.phone || null,
            owed_balance: s.owedBalance || 0,
            notes: s.notes || null,
          });
          if (rowErr) {
            skippedReasons.push(`"${s.name}": ${rowErr.message}`);
            continue;
          }
          importedCount += 1;
        }
        const totalSkipped = previewSkippedCount + skippedReasons.length;
        const allReasons = [...previewSkippedReasons, ...skippedReasons];
        await writeImportAuditRow(sb, sId, uId, 'suppliers', importedCount, totalSkipped, allReasons);
      });
      const totalSkipped = previewSkippedCount + skippedReasons.length;
      return {
        ...res,
        ok: res.ok && importedCount > 0,
        importedCount,
        skippedCount: totalSkipped,
        skippedReasons: [...previewSkippedReasons, ...skippedReasons],
      };
    } else if (type === 'opening_stock') {
      const updatedExisting: Product[] = [];
      const insertedNew: Product[] = [];
      const working = [...products];
      for (const item of data) {
        const matchIndex = working.findIndex(
          (p) =>
            (item.barcode && p.barcode && p.barcode === item.barcode) ||
            p.name.trim().toLowerCase() === item.name.trim().toLowerCase()
        );
        if (matchIndex >= 0) {
          const nextProd = {
            ...working[matchIndex],
            openingStock: item.openingStock,
            currentStock: item.openingStock,
            costPrice: item.costPrice > 0 ? item.costPrice : working[matchIndex].costPrice,
          };
          working[matchIndex] = nextProd;
          updatedExisting.push(nextProd);
        } else {
          const newProd: Product = {
            id: generateUuid(),
            name: item.name,
            barcode: item.barcode || '',
            categoryId: null,
            category: 'عام',
            preparationIds: [],
            costPrice: item.costPrice || 0,
            extraCost: 0,
            salePrice: Number(((item.costPrice || 0) * 1.25).toFixed(2)),
            openingStock: item.openingStock,
            currentStock: item.openingStock,
            minStockAlert: 5,
            unit: 'قطعة',
            createdAt: new Date().toISOString(),
          };
          working.unshift(newProd);
          insertedNew.push(newProd);
        }
      }
      if (!supabase) {
        setProducts(working);
        pushLocalAudit(
          'IMPORT',
          'products',
          `استيراد ملف "${fileLabel}" (opening_stock): تم استيراد ${data.length} صف، وتم تخطي ${previewSkippedCount} صف`
        );
        return {
          ok: data.length > 0,
          importedCount: data.length,
          skippedCount: previewSkippedCount,
          skippedReasons: previewSkippedReasons,
        };
      }
      const res = await runSupabaseWrite('استيراد المخزون الافتتاحي', async (sb, sId, uId) => {
        for (const p of updatedExisting) {
          // للأصناف الموجودة مسبقاً يحسب الخادم الفارق الذري من opening_stock القديم بالقاعدة ويرفض الهبوط تحت الصفر
          assertSupabaseOk(
            await sb.rpc('adjust_opening_stock_delta', {
              p_product_id: p.id,
              p_new_opening_stock: p.openingStock,
              p_new_cost_price: p.costPrice > 0 ? p.costPrice : null,
            }),
            'تحديث الرصيد الافتتاحي الذري'
          );
        }
        if (insertedNew.length > 0) {
          assertSupabaseOk(
            await sb.from('products').insert(
              insertedNew.map((p) => ({
                id: p.id,
                shop_id: sId,
                name: p.name,
                barcode: p.barcode || null,
                category_name: p.category,
                cost_price: p.costPrice,
                extra_cost: p.extraCost,
                sale_price: p.salePrice,
                opening_stock: p.openingStock,
                current_stock: 0,
                min_stock_alert: p.minStockAlert,
                unit: p.unit,
              }))
            ),
            'إدراج أصناف المخزون الافتتاحي'
          );
          for (const p of insertedNew) {
            if (p.openingStock > 0) {
              await applyStockMovementOnServer(sb, {
                productId: p.id,
                movementType: 'adjustment',
                quantityDelta: p.openingStock,
                unitCost: p.costPrice,
                referenceType: 'excel_import',
                referenceId: p.id,
                note: 'رصيد افتتاحي من استيراد شيت الإكسيل',
                allowZeroBase: true,
                actionLabel: 'تسجيل رصيد الإكسيل الافتتاحي في سجل الحركات',
              });
            }
          }
        }
        await writeImportAuditRow(sb, sId, uId, 'products', data.length, previewSkippedCount, previewSkippedReasons);
      });
      return {
        ...res,
        importedCount: res.ok ? data.length : 0,
        skippedCount: previewSkippedCount,
        skippedReasons: previewSkippedReasons,
      };
    } else if (type === 'expenses') {
      const normalized = data.map((d) => ({ ...d, id: generateUuid() }));
      if (!supabase) {
        setExpenses((prev) => [...normalized, ...prev]);
        pushLocalAudit(
          'IMPORT',
          'expenses',
          `استيراد ملف "${fileLabel}" (expenses): تم استيراد ${normalized.length} صف، وتم تخطي ${previewSkippedCount} صف`
        );
        return {
          ok: normalized.length > 0,
          importedCount: normalized.length,
          skippedCount: previewSkippedCount,
          skippedReasons: previewSkippedReasons,
        };
      }
      const res = await runSupabaseWrite('استيراد المصروفات', async (sb, sId, uId) => {
        if (normalized.length > 0) {
          assertSupabaseOk(
            await sb.from('expenses').insert(
              normalized.map((e) => ({
                id: e.id,
                shop_id: sId,
                type: e.type || 'variable',
                category: e.category || 'عام',
                amount: e.amount || 0,
                payment_method: e.paymentMethod || 'cash',
                expense_date: e.date || getTodayDateKey(shopTimezone),
                notes: e.notes || null,
                created_by: uId,
              }))
            ),
            'استيراد المصروفات'
          );
        }
        await writeImportAuditRow(
          sb,
          sId,
          uId,
          'expenses',
          normalized.length,
          previewSkippedCount,
          previewSkippedReasons
        );
      });
      return {
        ...res,
        importedCount: res.ok ? normalized.length : 0,
        skippedCount: previewSkippedCount,
        skippedReasons: previewSkippedReasons,
      };
    }

    const unsupportedMsg = `تعذر الاستيراد: نوع الشيت (${type || 'غير معروف'}) غير مدعوم. اختر نوع البيانات الصحيح (منتجات / عملاء / موردين / مخزون افتتاحي).`;
    errorToast(unsupportedMsg);
    return {
      ok: false,
      importedCount: 0,
      skippedCount: data.length + previewSkippedCount,
      skippedReasons: [unsupportedMsg],
      error: unsupportedMsg,
    };
  };

  const updateOnlineOrderStatus = async (
    orderId: string,
    newStatus: Exclude<OnlineOrderStatus, 'new'>
  ): Promise<ActionResult> => {
    if (userRole !== 'admin' || !can('online_orders.manage')) {
      const msg = 'تغيير حالة الطلبات الأونلاين أو إلغاؤها متاح لمدير النظام (Admin) فقط.';
      errorToast(msg);
      return { ok: false, error: msg };
    }
    const targetOrder = onlineOrders.find((o) => o.id === orderId);
    if (targetOrder) {
      const lockCreated = denyIfDateLocked(toShopDateKey(targetOrder.createdAt, shopTimezone));
      if (lockCreated) return lockCreated;
      if (targetOrder.deliveredAt) {
        const lockDelivered = denyIfDateLocked(toShopDateKey(targetOrder.deliveredAt, shopTimezone));
        if (lockDelivered) return lockDelivered;
      }
    }
    if (!supabase) {
      return { ok: false, error: 'يتطلب إدارة الطلبات الأونلاين الاتصال بقاعدة البيانات.' };
    }
    return runSupabaseWrite(
      'تحديث حالة الطلب الأونلاين',
      async (sb) => {
        assertSupabaseOk(
          await sb.rpc('admin_update_online_order_status', {
            p_order_id: orderId,
            p_new_status: newStatus,
          }),
          'تحديث حالة الطلب الأونلاين'
        );
      },
      newStatus === 'cancelled'
        ? 'تم إلغاء الطلب الأونلاين وإعادة الكميات للمخزون بنجاح'
        : 'تم تحديث حالة الطلب الأونلاين بنجاح'
    );
  };

  // 11ب. الموظفون وحركات الرواتب
  const addEmployee = async (
    data: Omit<Employee, 'id' | 'createdAt' | 'deletedAt'>
  ): Promise<ActionResult & { employee?: Employee }> => {
    const denied = denyIfUnauthorized('employees.manage');
    if (denied) return denied;
    const trimmedName = data.name.trim();
    if (trimmedName.length < 2) {
      return { ok: false, error: 'يجب إدخال اسم الموظف (حرفان على الأقل).' };
    }
    const empId = generateUuid();
    const safePayday = Math.max(1, Math.min(31, Math.round(data.paydayDay || 1)));
    const newEmp: Employee = {
      id: empId,
      name: trimmedName,
      phone: (data.phone || '').trim(),
      role: (data.role || 'موظف').trim(),
      salary: Number(Math.max(0, data.salary || 0).toFixed(2)),
      startDate: data.startDate || getTodayDateKey(shopTimezone),
      paydayDay: safePayday,
      active: data.active !== false,
      note: (data.note || '').trim(),
      createdAt: new Date().toISOString(),
    };

    if (!supabase) {
      setEmployees((prev) => [newEmp, ...prev]);
      pushLocalAudit('CREATE', 'employees', `إضافة موظف جديد: ${newEmp.name}`);
      successToast(`تم إضافة الموظف "${newEmp.name}" بنجاح`);
      return { ok: true, employee: newEmp };
    }

    const prevEmployees = employees;
    setEmployees((prev) => [newEmp, ...prev]);

    const res = await runSupabaseWrite('إضافة موظف', async (sb, sId, uId) => {
      assertSupabaseOk(
        await sb.from('employees').insert({
          id: empId,
          shop_id: sId,
          name: newEmp.name,
          phone: newEmp.phone || null,
          role: newEmp.role,
          salary: newEmp.salary,
          start_date: newEmp.startDate,
          payday_day: newEmp.paydayDay,
          active: newEmp.active,
          note: newEmp.note || null,
          created_by: uId,
        }),
        'إضافة الموظف'
      );
      await insertAuditRow(sb, sId, uId, 'CREATE', 'employees', `إضافة موظف جديد: ${newEmp.name} براتب ${newEmp.salary} ج.م`, empId);
    });
    if (!res.ok) setEmployees(prevEmployees);
    return { ...res, employee: res.ok ? newEmp : undefined };
  };

  const updateEmployee = async (id: string, updates: Partial<Employee>): Promise<ActionResult> => {
    const denied = denyIfUnauthorized('employees.manage');
    if (denied) return denied;
    const cleanUpdates: Partial<Employee> = { ...updates };
    if (cleanUpdates.paydayDay !== undefined) {
      cleanUpdates.paydayDay = Math.max(1, Math.min(31, Math.round(cleanUpdates.paydayDay || 1)));
    }
    if (cleanUpdates.salary !== undefined) {
      cleanUpdates.salary = Number(Math.max(0, cleanUpdates.salary || 0).toFixed(2));
    }

    if (!supabase) {
      setEmployees((prev) => prev.map((e) => (e.id === id ? { ...e, ...cleanUpdates } : e)));
      pushLocalAudit('UPDATE', 'employees', `تعديل بيانات موظف معرف: ${id}`);
      successToast('تم حفظ بيانات الموظف بنجاح');
      return { ok: true };
    }

    const prevEmployees = employees;
    setEmployees((prev) => prev.map((e) => (e.id === id ? { ...e, ...cleanUpdates } : e)));

    const res = await runSupabaseWrite('تعديل بيانات الموظف', async (sb, sId, uId) => {
      const dbUpdates: Record<string, any> = { updated_at: new Date().toISOString() };
      if (cleanUpdates.name !== undefined) dbUpdates.name = cleanUpdates.name.trim();
      if (cleanUpdates.phone !== undefined) dbUpdates.phone = cleanUpdates.phone.trim() || null;
      if (cleanUpdates.role !== undefined) dbUpdates.role = cleanUpdates.role.trim() || 'موظف';
      if (cleanUpdates.salary !== undefined) dbUpdates.salary = cleanUpdates.salary;
      if (cleanUpdates.startDate !== undefined) dbUpdates.start_date = cleanUpdates.startDate;
      if (cleanUpdates.paydayDay !== undefined) dbUpdates.payday_day = cleanUpdates.paydayDay;
      if (cleanUpdates.active !== undefined) dbUpdates.active = cleanUpdates.active;
      if (cleanUpdates.note !== undefined) dbUpdates.note = cleanUpdates.note.trim() || null;

      assertSupabaseOk(
        await sb.from('employees').update(dbUpdates).eq('id', id).eq('shop_id', sId),
        'تعديل بيانات الموظف'
      );
      await insertAuditRow(sb, sId, uId, 'UPDATE', 'employees', `تعديل بيانات الموظف معرف: ${id}`, id);
    });
    if (!res.ok) setEmployees(prevEmployees);
    return res;
  };

  const deleteEmployee = async (id: string): Promise<ActionResult> => {
    const denied = denyIfUnauthorized('employees.manage');
    if (denied) return denied;
    const deletedAt = new Date().toISOString();

    if (!supabase) {
      setEmployees((prev) => prev.map((e) => (e.id === id ? { ...e, deletedAt, active: false } : e)));
      pushLocalAudit('DELETE', 'employees', `حذف موظف معرف: ${id}`);
      successToast('تم حذف الموظف بنجاح');
      return { ok: true };
    }

    const prevEmployees = employees;
    setEmployees((prev) => prev.map((e) => (e.id === id ? { ...e, deletedAt, active: false } : e)));

    const res = await runSupabaseWrite('حذف موظف', async (sb, sId, uId) => {
      assertSupabaseOk(
        await sb
          .from('employees')
          .update({ deleted_at: deletedAt, active: false, updated_at: deletedAt })
          .eq('id', id)
          .eq('shop_id', sId),
        'حذف الموظف'
      );
      await insertAuditRow(sb, sId, uId, 'DELETE', 'employees', `حذف موظف (Soft Delete) معرف: ${id}`, id);
    });
    if (!res.ok) setEmployees(prevEmployees);
    return res;
  };

  const addEmployeeTransaction = async (data: {
    employeeId: string;
    date: string;
    type: EmployeeTransactionType;
    amount: number;
    note?: string;
  }): Promise<ActionResult> => {
    const denied = denyIfUnauthorized('employees.manage');
    if (denied) return denied;
    const effectiveDate = toShopDateKey(data.date || getTodayDateKey(shopTimezone), shopTimezone);
    const txMonthKey = effectiveDate.slice(0, 7);
    if (monthlyCloses.some((m) => m.monthKey === txMonthKey && m.status === 'closed')) {
      const msg = `شهر ${txMonthKey} مقفل بالفعل؛ مسير المرتبات للقراءة فقط حتى إعادة فتح الشهر.`;
      errorToast(msg);
      return { ok: false, error: msg };
    }
    const locked = denyIfDateLocked(effectiveDate);
    if (locked) return locked;

    const amount = Number((data.amount || 0).toFixed(2));
    if (!Number.isFinite(amount) || amount <= 0) {
      return { ok: false, error: 'يجب إدخال مبلغ أكبر من صفر.' };
    }

    const emp = employees.find((e) => e.id === data.employeeId);
    const txId = generateUuid();
    const newTx: EmployeeTransaction = {
      id: txId,
      employeeId: data.employeeId,
      date: data.date || getTodayDateKey(shopTimezone),
      type: data.type,
      amount,
      note: (data.note || '').trim(),
      createdBy: userId || null,
      createdByName: currentUserName,
      createdAt: new Date().toISOString(),
    };

    const isEmpCashOut =
      newTx.type === 'advance' || newTx.type === 'expense' || newTx.type === 'salary_payment';
    const shouldAffectActiveDrawer =
      Boolean(activeDrawer) &&
      isEmpCashOut &&
      newTx.date === toShopDateKey(activeDrawer!.openedAt, shopTimezone);
    const nextEmpDrawerOut = shouldAffectActiveDrawer
      ? round2((activeDrawer!.cashEmployeePayments || 0) + amount)
      : null;
    const nextEmpDrawerExpected =
      shouldAffectActiveDrawer && nextEmpDrawerOut !== null
        ? calculateDrawerExpectedCash({
          openingCash: activeDrawer!.openingCash,
          cashSales: activeDrawer!.cashSales,
          cashDebtPayments: activeDrawer!.cashDebtPayments,
          cashExpenses: activeDrawer!.cashExpenses,
          cashSupplierPayments: activeDrawer!.cashSupplierPayments,
          cashReturns: activeDrawer!.cashReturns,
          cashWithdrawals: activeDrawer!.cashWithdrawals,
          cashEmployeePayments: nextEmpDrawerOut,
        }).expectedCash
        : null;

    if (!supabase) {
      setEmployeeTransactions((prev) => [newTx, ...prev]);
      if (shouldAffectActiveDrawer && nextEmpDrawerOut !== null && nextEmpDrawerExpected !== null) {
        setDrawerSessions((prev) =>
          prev.map((d) =>
            d.id === activeDrawer!.id
              ? {
                ...d,
                cashEmployeePayments: nextEmpDrawerOut,
                expectedCash: nextEmpDrawerExpected,
                actualCash: null,
                difference: null,
              }
              : d
          )
        );
      }
      pushLocalAudit(
        'CREATE',
        'employee_transactions',
        `حركة (${data.type}) للموظف ${emp?.name || data.employeeId} بمبلغ ${amount} ج.م`
      );
      successToast('تم تسجيل حركة الموظف بنجاح');
      return { ok: true };
    }

    const prevTx = employeeTransactions;
    setEmployeeTransactions((prev) => [newTx, ...prev]);

    const activeDrawerId = activeDrawer?.id || null;
    const res = await runSupabaseWrite('تسجيل حركة موظف', async (sb, sId, uId) => {
      assertSupabaseOk(
        await sb.from('employee_transactions').insert({
          id: txId,
          shop_id: sId,
          employee_id: newTx.employeeId,
          date: newTx.date,
          type: newTx.type,
          amount: newTx.amount,
          note: newTx.note || null,
          created_by: uId,
          created_by_name: currentUserName,
        }),
        'تسجيل حركة الموظف'
      );
      if (activeDrawerId && shouldAffectActiveDrawer) {
        await syncDrawerSessionTotalsOnServer(sb, sId, activeDrawerId);
      }
      await insertAuditRow(
        sb,
        sId,
        uId,
        'CREATE',
        'employee_transactions',
        `تسجيل حركة (${newTx.type}) للموظف ${emp?.name || newTx.employeeId} بمبلغ ${newTx.amount} ج.م (${newTx.note || 'بدون ملاحظة'})`,
        txId
      );
    });
    if (!res.ok) setEmployeeTransactions(prevTx);
    return res;
  };

  const deleteEmployeeTransaction = async (id: string): Promise<ActionResult> => {
    const denied = denyIfUnauthorized('employees.manage');
    if (denied) return denied;
    const targetTx = employeeTransactions.find((t) => t.id === id);
    if (targetTx) {
      const txDate = toShopDateKey(targetTx.date, shopTimezone);
      const txMonthKey = txDate.slice(0, 7);
      if (monthlyCloses.some((m) => m.monthKey === txMonthKey && m.status === 'closed')) {
        const msg = `شهر ${txMonthKey} مقفل بالفعل؛ مسير المرتبات للقراءة فقط حتى إعادة فتح الشهر.`;
        errorToast(msg);
        return { ok: false, error: msg };
      }
      const locked = denyIfDateLocked(txDate);
      if (locked) return locked;
    }

    if (!supabase) {
      setEmployeeTransactions((prev) => prev.filter((t) => t.id !== id));
      pushLocalAudit('DELETE', 'employee_transactions', `حذف حركة موظف معرف: ${id}`);
      successToast('تم حذف الحركة بنجاح');
      return { ok: true };
    }

    const prevTx = employeeTransactions;
    setEmployeeTransactions((prev) => prev.filter((t) => t.id !== id));

    const res = await runSupabaseWrite('حذف حركة موظف', async (sb, sId, uId) => {
      const deletedTx = employeeTransactions.find((t) => t.id === id);
      assertSupabaseOk(
        await sb.from('employee_transactions').delete().eq('id', id).eq('shop_id', sId),
        'حذف حركة الموظف'
      );
      if (deletedTx?.createdAt) {
        const txMs = new Date(deletedTx.createdAt).getTime();
        const matchingDrawer = drawerSessions.find((d) => {
          const openMs = new Date(d.openedAt).getTime();
          const closeMs = d.closedAt ? new Date(d.closedAt).getTime() : Number.POSITIVE_INFINITY;
          return txMs >= openMs && txMs < closeMs;
        });
        if (matchingDrawer) {
          await syncDrawerSessionTotalsOnServer(sb, sId, matchingDrawer.id);
        }
      }
      await insertAuditRow(sb, sId, uId, 'DELETE', 'employee_transactions', `حذف حركة موظف معرف: ${id}`, id);
    });
    if (!res.ok) setEmployeeTransactions(prevTx);
    return res;
  };

  const updateOnlineOrderShippingCompany = async (
    orderId: string,
    shippingCompany: string
  ): Promise<ActionResult> => {
    if (userRole !== 'admin' || !can('online_orders.manage')) {
      const msg = 'تعديل شركة الشحن متاح لمدير النظام (Admin) فقط.';
      errorToast(msg);
      return { ok: false, error: msg };
    }
    const targetOrder = onlineOrders.find((o) => o.id === orderId);
    if (targetOrder) {
      const lockCreated = denyIfDateLocked(toShopDateKey(targetOrder.createdAt, shopTimezone));
      if (lockCreated) return lockCreated;
      if (targetOrder.deliveredAt) {
        const lockDelivered = denyIfDateLocked(toShopDateKey(targetOrder.deliveredAt, shopTimezone));
        if (lockDelivered) return lockDelivered;
      }
    }
    const clean = shippingCompany.trim();
    if (!supabase) {
      setOnlineOrders((prev) =>
        prev.map((o) => (o.id === orderId ? { ...o, shippingCompany: clean } : o))
      );
      pushLocalAudit('UPDATE', 'online_orders', `تحديث شركة الشحن للطلب ${targetOrder?.orderNumber || orderId}: ${clean || 'بدون شركة'}`);
      successToast('تم حفظ شركة الشحن للطلب بنجاح');
      return { ok: true };
    }
    return runSupabaseWrite('تحديث شركة الشحن للطلب', async (sb) => {
      assertSupabaseOk(
        await sb.rpc('admin_set_online_order_shipping_company', {
          p_order_id: orderId,
          p_shipping_company: clean || null,
        }),
        'تحديث شركة الشحن'
      );
    });
  };

  // تعديل مصروف (مفيد لتعديل قيمة مصروف متكرر مُرحَّل مثل الكهرباء — مع فحص قفل التاريخ)
  const updateExpense = async (
    id: string,
    updates: Partial<Pick<Expense, 'type' | 'category' | 'amount' | 'paymentMethod' | 'date' | 'notes'>>
  ): Promise<ActionResult> => {
    const denied = denyIfUnauthorized('expenses.create');
    if (denied) return denied;
    const existing = expenses.find((e) => e.id === id);
    if (!existing) return { ok: false, error: 'المصروف غير موجود.' };

    const lockOld = denyIfDateLocked(existing.date);
    if (lockOld) return lockOld;
    if (updates.date && updates.date !== existing.date) {
      const lockNew = denyIfDateLocked(updates.date);
      if (lockNew) return lockNew;
    }

    if (!supabase) {
      setExpenses((prev) => prev.map((e) => (e.id === id ? { ...e, ...updates } : e)));
      pushLocalAudit('UPDATE', 'expenses', `تعديل مصروف ${existing.category} (${id})`);
      successToast('تم تعديل المصروف بنجاح');
      return { ok: true };
    }

    const prevExpenses = expenses;
    setExpenses((prev) => prev.map((e) => (e.id === id ? { ...e, ...updates } : e)));
    const res = await runSupabaseWrite('تعديل المصروف', async (sb, sId, uId) => {
      const dbUpd: Record<string, any> = {};
      if (updates.type !== undefined) dbUpd.type = updates.type;
      if (updates.category !== undefined) dbUpd.category = updates.category;
      if (updates.amount !== undefined) dbUpd.amount = round2(updates.amount);
      if (updates.paymentMethod !== undefined) dbUpd.payment_method = updates.paymentMethod;
      if (updates.date !== undefined) dbUpd.expense_date = updates.date;
      if (updates.notes !== undefined) dbUpd.notes = updates.notes || null;
      assertSupabaseOk(
        await sb.from('expenses').update(dbUpd).eq('id', id).eq('shop_id', sId),
        'تعديل المصروف'
      );
      await insertAuditRow(sb, sId, uId, 'UPDATE', 'expenses', `تعديل المصروف ${existing.category}`, id);
      if (existing.drawerSessionId) {
        await syncDrawerSessionTotalsOnServer(sb, sId, existing.drawerSessionId);
      }
    });
    if (!res.ok) setExpenses(prevExpenses);
    return res;
  };

  // تصنيفات المصروفات القابلة للتعديل
  const addExpenseCategory = async (data: {
    name: string;
    costType: ExpenseCostType;
  }): Promise<ActionResult> => {
    const denied = denyIfUnauthorized('expenses.create');
    if (denied) return denied;
    const name = data.name.trim();
    if (!name) return { ok: false, error: 'أدخل اسم التصنيف.' };
    if (expenseCategories.some((c) => c.name.trim() === name)) {
      return { ok: false, error: 'هذا التصنيف موجود بالفعل.' };
    }
    const catId = generateUuid();
    const newCat: ExpenseCategory = {
      id: catId,
      name,
      costType: data.costType,
      isActive: true,
      sortOrder: (expenseCategories.length + 1) * 10,
    };

    if (!supabase) {
      setExpenseCategories((prev) => [...prev, newCat]);
      successToast(`تمت إضافة تصنيف "${name}"`);
      return { ok: true };
    }

    const prev = expenseCategories;
    setExpenseCategories((list) => [...list, newCat]);
    const res = await runSupabaseWrite('إضافة تصنيف مصروف', async (sb, sId) => {
      assertSupabaseOk(
        await sb.from('expense_categories').insert({
          id: catId,
          shop_id: sId,
          name: newCat.name,
          cost_type: newCat.costType,
          is_active: true,
          sort_order: newCat.sortOrder,
        }),
        'إضافة تصنيف المصروف'
      );
    });
    if (!res.ok) setExpenseCategories(prev);
    return res;
  };

  const updateExpenseCategory = async (
    id: string,
    updates: Partial<Pick<ExpenseCategory, 'name' | 'costType' | 'isActive'>>
  ): Promise<ActionResult> => {
    const denied = denyIfUnauthorized('expenses.create');
    if (denied) return denied;
    if (!supabase) {
      setExpenseCategories((prev) => prev.map((c) => (c.id === id ? { ...c, ...updates } : c)));
      successToast('تم تحديث التصنيف بنجاح');
      return { ok: true };
    }
    const prev = expenseCategories;
    setExpenseCategories((list) => list.map((c) => (c.id === id ? { ...c, ...updates } : c)));
    const res = await runSupabaseWrite('تعديل تصنيف مصروف', async (sb, sId) => {
      const dbUpd: Record<string, any> = { updated_at: new Date().toISOString() };
      if (updates.name !== undefined) dbUpd.name = updates.name.trim();
      if (updates.costType !== undefined) dbUpd.cost_type = updates.costType;
      if (updates.isActive !== undefined) dbUpd.is_active = updates.isActive;
      assertSupabaseOk(
        await sb.from('expense_categories').update(dbUpd).eq('id', id).eq('shop_id', sId),
        'تعديل تصنيف المصروف'
      );
    });
    if (!res.ok) setExpenseCategories(prev);
    return res;
  };

  const deleteExpenseCategory = async (id: string): Promise<ActionResult> => {
    const denied = denyIfUnauthorized('expenses.create');
    if (denied) return denied;
    if (!supabase) {
      setExpenseCategories((prev) => prev.filter((c) => c.id !== id));
      successToast('تم حذف التصنيف');
      return { ok: true };
    }
    const prev = expenseCategories;
    setExpenseCategories((list) => list.filter((c) => c.id !== id));
    const res = await runSupabaseWrite('حذف تصنيف مصروف', async (sb, sId) => {
      assertSupabaseOk(
        await sb.from('expense_categories').delete().eq('id', id).eq('shop_id', sId),
        'حذف تصنيف المصروف'
      );
    });
    if (!res.ok) setExpenseCategories(prev);
    return res;
  };

  // قوالب المصروفات الشهرية المتكررة
  const addRecurringExpenseTemplate = async (
    data: Omit<RecurringExpenseTemplate, 'id' | 'createdAt' | 'lastPostedMonth'>
  ): Promise<ActionResult> => {
    const denied = denyIfUnauthorized('expenses.create');
    if (denied) return denied;
    const tplId = generateUuid();
    const safeDay = Math.max(1, Math.min(31, Math.round(data.dayOfMonth || 1)));
    const newTpl: RecurringExpenseTemplate = {
      ...data,
      id: tplId,
      amount: round2(data.amount),
      dayOfMonth: safeDay,
      lastPostedMonth: null,
      createdAt: new Date().toISOString(),
    };

    if (!supabase) {
      setRecurringExpenseTemplates((prev) => [newTpl, ...prev]);
      successToast(`تم حفظ قالب المصروف المتكرر "${newTpl.categoryName}"`);
      return { ok: true };
    }

    const prev = recurringExpenseTemplates;
    setRecurringExpenseTemplates((list) => [newTpl, ...list]);
    const res = await runSupabaseWrite('إضافة قالب مصروف متكرر', async (sb, sId, uId) => {
      assertSupabaseOk(
        await sb.from('recurring_expense_templates').insert({
          id: tplId,
          shop_id: sId,
          category_id: newTpl.categoryId || null,
          category_name: newTpl.categoryName,
          cost_type: newTpl.costType,
          amount: newTpl.amount,
          payment_method: newTpl.paymentMethod,
          day_of_month: newTpl.dayOfMonth,
          active: newTpl.active,
          note: newTpl.note || null,
          created_by: uId,
        }),
        'إضافة قالب المصروف المتكرر'
      );
    });
    if (!res.ok) setRecurringExpenseTemplates(prev);
    return res;
  };

  const updateRecurringExpenseTemplate = async (
    id: string,
    updates: Partial<RecurringExpenseTemplate>
  ): Promise<ActionResult> => {
    const denied = denyIfUnauthorized('expenses.create');
    if (denied) return denied;
    if (!supabase) {
      setRecurringExpenseTemplates((prev) =>
        prev.map((t) => (t.id === id ? { ...t, ...updates } : t))
      );
      successToast('تم تحديث قالب المصروف المتكرر');
      return { ok: true };
    }
    const prev = recurringExpenseTemplates;
    setRecurringExpenseTemplates((list) =>
      list.map((t) => (t.id === id ? { ...t, ...updates } : t))
    );
    const res = await runSupabaseWrite('تحديث قالب مصروف متكرر', async (sb, sId) => {
      const dbUpd: Record<string, any> = { updated_at: new Date().toISOString() };
      if (updates.categoryName !== undefined) dbUpd.category_name = updates.categoryName;
      if (updates.costType !== undefined) dbUpd.cost_type = updates.costType;
      if (updates.amount !== undefined) dbUpd.amount = round2(updates.amount);
      if (updates.paymentMethod !== undefined) dbUpd.payment_method = updates.paymentMethod;
      if (updates.dayOfMonth !== undefined) {
        dbUpd.day_of_month = Math.max(1, Math.min(31, Math.round(updates.dayOfMonth)));
      }
      if (updates.active !== undefined) dbUpd.active = updates.active;
      if (updates.note !== undefined) dbUpd.note = updates.note || null;
      assertSupabaseOk(
        await sb.from('recurring_expense_templates').update(dbUpd).eq('id', id).eq('shop_id', sId),
        'تحديث قالب المصروف المتكرر'
      );
    });
    if (!res.ok) setRecurringExpenseTemplates(prev);
    return res;
  };

  const deleteRecurringExpenseTemplate = async (id: string): Promise<ActionResult> => {
    const denied = denyIfUnauthorized('expenses.create');
    if (denied) return denied;
    if (!supabase) {
      setRecurringExpenseTemplates((prev) => prev.filter((t) => t.id !== id));
      successToast('تم حذف قالب المصروف المتكرر');
      return { ok: true };
    }
    const prev = recurringExpenseTemplates;
    setRecurringExpenseTemplates((list) => list.filter((t) => t.id !== id));
    const res = await runSupabaseWrite('حذف قالب مصروف متكرر', async (sb, sId) => {
      assertSupabaseOk(
        await sb.from('recurring_expense_templates').delete().eq('id', id).eq('shop_id', sId),
        'حذف قالب المصروف المتكرر'
      );
    });
    if (!res.ok) setRecurringExpenseTemplates(prev);
    return res;
  };

  const postDueRecurringExpenses = async (): Promise<ActionResult & { postedCount?: number }> => {
    const todayKey = getTodayDateKey();
    const curMonth = todayKey.slice(0, 7);
    const todayDay = Number(todayKey.slice(8, 10));
    const [y, m] = curMonth.split('-').map(Number);
    const maxDayInMonth = new Date(y, m, 0).getDate();

    if (!supabase) {
      let posted = 0;
      const newExpenses: Expense[] = [];
      const updatedTemplates = recurringExpenseTemplates.map((tpl) => {
        if (!tpl.active || tpl.lastPostedMonth === curMonth) return tpl;
        const dueDay = Math.min(tpl.dayOfMonth, maxDayInMonth);
        if (dueDay > todayDay) return tpl;
        let postDate = `${curMonth}-${String(dueDay).padStart(2, '0')}`;
        if (checkDateLockStatus(postDate, dailyCloses, monthlyCloses).locked) {
          if (checkDateLockStatus(todayKey, dailyCloses, monthlyCloses).locked) return tpl;
          postDate = todayKey;
        }
        newExpenses.push({
          id: generateUuid(),
          type: tpl.costType,
          category: tpl.categoryName,
          amount: tpl.amount,
          paymentMethod: tpl.paymentMethod,
          date: postDate,
          notes: tpl.note || `مصروف شهري متكرر تلقائي (${curMonth})`,
          createdByName: currentUserName,
          createdAt: new Date().toISOString(),
        });
        posted += 1;
        return { ...tpl, lastPostedMonth: curMonth };
      });
      if (posted > 0) {
        setExpenses((prev) => [...newExpenses, ...prev]);
        setRecurringExpenseTemplates(updatedTemplates);
        successToast(`تم ترحيل ${posted} مصروف شهري متكرر تلقائياً لشهر ${curMonth}`);
      }
      return { ok: true, postedCount: posted };
    }

    let postedCount = 0;
    const res = await runSupabaseWrite(
      'ترحيل المصروفات الشهرية المتكررة',
      async (sb) => {
        const rpcRes = assertSupabaseOk(
          await sb.rpc('post_due_recurring_expenses', { p_target_date: todayKey }),
          'ترحيل المصروفات المتكررة'
        );
        postedCount = Number((rpcRes.data as any)?.posted_count || 0);
      },
      'تم فحص وترحيل المصروفات الشهرية المتكررة المستحقة'
    );
    return { ...res, postedCount };
  };

  // تسويات شركات الشحن
  const addShippingSettlement = async (data: {
    settlementDate: string;
    shippingCompany: string;
    amount: number;
    paymentMethod: 'cash' | 'wallet' | 'instapay' | 'bank';
    note?: string;
  }): Promise<ActionResult> => {
    const denied = denyIfUnauthorized('closing.manage');
    if (denied) return denied;
    const locked = denyIfDateLocked(data.settlementDate || getTodayDateKey());
    if (locked) return locked;

    const company = data.shippingCompany.trim();
    const amount = round2(data.amount);
    if (!company || amount <= 0) {
      return { ok: false, error: 'أدخل اسم شركة الشحن ومبلغ التسوية بشكل صحيح.' };
    }

    const stId = generateUuid();
    const newSt: ShippingSettlement = {
      id: stId,
      settlementDate: data.settlementDate || getTodayDateKey(),
      shippingCompany: company,
      amount,
      paymentMethod: data.paymentMethod,
      note: (data.note || '').trim(),
      createdBy: userId || null,
      createdByName: currentUserName,
      createdAt: new Date().toISOString(),
    };

    if (!supabase) {
      setShippingSettlements((prev) => [newSt, ...prev]);
      pushLocalAudit('CREATE', 'shipping_settlements', `تسوية شركة الشحن ${company} بمبلغ ${amount} ج.م`);
      successToast(`تم تسجيل تسوية "${company}" بمبلغ ${amount} ج.م`);
      return { ok: true };
    }

    const prev = shippingSettlements;
    setShippingSettlements((list) => [newSt, ...list]);
    const res = await runSupabaseWrite('تسجيل تسوية شركة شحن', async (sb, sId, uId) => {
      assertSupabaseOk(
        await sb.from('shipping_settlements').insert({
          id: stId,
          shop_id: sId,
          settlement_date: newSt.settlementDate,
          shipping_company: newSt.shippingCompany,
          amount: newSt.amount,
          payment_method: newSt.paymentMethod,
          note: newSt.note || null,
          created_by: uId,
          created_by_name: currentUserName,
        }),
        'تسجيل تسوية شركة الشحن'
      );
      await insertAuditRow(
        sb,
        sId,
        uId,
        'CREATE',
        'shipping_settlements',
        `تسوية شركة الشحن ${company} بمبلغ ${amount} ج.م (${newSt.paymentMethod})`,
        stId
      );
    });
    if (!res.ok) setShippingSettlements(prev);
    return res;
  };

  // الإقفال اليومي (حفظ لقطة اليوم + قفل التعديلات على ذلك التاريخ)
  const closeDay = async (data: {
    closeDate: string;
    countedCash: number;
    note?: string;
    varianceReason?: string;
    varianceConfirmed?: boolean;
  }): Promise<ActionResult> => {
    const denied = denyIfUnauthorized('closing.manage');
    if (denied) return denied;

    const monthKey = data.closeDate.slice(0, 7);
    if (monthlyCloses.some((m) => m.monthKey === monthKey && m.status === 'closed')) {
      const msg = `شهر ${monthKey} مقفل بالفعل ضمن الإقفال الشهري ولا يمكن إعادة إقفال يوم داخله.`;
      errorToast(msg);
      return { ok: false, error: msg };
    }

    const existing = dailyCloses.find((d) => d.closeDate === data.closeDate);
    if (existing && existing.status === 'closed') {
      const msg = `يوم ${data.closeDate} مقفل بالفعل.`;
      errorToast(msg);
      return { ok: false, error: msg };
    }

    const preview = computeDailyClosePreview({
      closeDate: data.closeDate,
      timeZone: shopTimezone,
      drawerSessions,
      ownerWithdrawals: ownerWithdrawals.filter((w) => !w.deletedAt),
      salesInvoices: salesInvoices.filter((s) => !s.deletedAt),
      salesReturns,
      onlineOrders,
      shippingSettlements,
      expenses: expenses.filter((e) => !e.deletedAt),
      supplierPayments,
      employeeTransactions,
      closingAdjustments,
      invoicePayments,
    });

    const countedCash = round2(data.countedCash);
    const cashDifference = round2(countedCash - preview.expectedCash);
    const varianceGate = evaluateClosingVarianceGate({
      cashDifference,
      threshold: closingVarianceThreshold,
      varianceReason: data.varianceReason,
      varianceConfirmed: data.varianceConfirmed,
    });
    if (!varianceGate.allowed) {
      const msg = varianceGate.error || 'يجب تأكيد الفارق وكتابة السبب قبل الإقفال.';
      errorToast(msg);
      return { ok: false, error: msg };
    }

    const closedAt = new Date().toISOString();
    const recordId = existing?.id || generateUuid();
    const wasReopened = existing?.status === 'reopened';
    const trimmedNote = (data.note || '').trim();
    const trimmedVarianceReason = (data.varianceReason || '').trim() || null;
    const isVarianceConfirmed = Boolean(varianceGate.requiresConfirmation && data.varianceConfirmed);

    const record: DailyCloseRecord = {
      id: recordId,
      closeDate: data.closeDate,
      status: 'closed',
      orderCount: preview.orderCount,
      grossSales: preview.grossSales,
      returnsAndCancellations: preview.returnsAndCancellations,
      shippingCashCollected: preview.shippingCashCollected,
      shippingSettlementsReceived: preview.shippingSettlementsReceived,
      shippingSettlementsCash: preview.shippingSettlementsCash,
      directCashCollected: preview.directCashCollected,
      transfersTotal: preview.transfersTotal,
      expensesPaid: preview.expensesPaid,
      expensesPaidCash: preview.expensesPaidCash,
      supplierPayments: preview.supplierPayments,
      supplierPaymentsCash: preview.supplierPaymentsCash,
      employeeAdvances: preview.employeeAdvances,
      cashReturns: preview.cashReturns,
      expectedCash: preview.expectedCash,
      countedCash,
      cashDifference,
      pendingCollectionsCash: preview.pendingCollectionsCash,
      pendingCollectionsWallet: preview.pendingCollectionsWallet,
      pendingCollectionsInstapay: preview.pendingCollectionsInstapay,
      pendingCollectionsCard: preview.pendingCollectionsCard,
      note: trimmedNote,
      closedAt,
      closedBy: userId || null,
      closedByName: currentUserName,
      reopenedAt: existing?.reopenedAt || null,
      reopenedByName: existing?.reopenedByName || null,
      reopenReason: existing?.reopenReason || null,
      reopenHistory: existing?.reopenHistory || [],
      varianceReason: trimmedVarianceReason,
      varianceConfirmed: isVarianceConfirmed,
      varianceConfirmedBy: isVarianceConfirmed ? userId || null : null,
      varianceConfirmedAt: isVarianceConfirmed ? closedAt : null,
      snapshotJson: {
        byShippingCompany: preview.byShippingCompany,
        pendingCollectionsCash: preview.pendingCollectionsCash,
        pendingCollectionsWallet: preview.pendingCollectionsWallet,
        pendingCollectionsInstapay: preview.pendingCollectionsInstapay,
        pendingCollectionsCard: preview.pendingCollectionsCard,
        varianceReason: trimmedVarianceReason,
        varianceConfirmed: isVarianceConfirmed,
        varianceThresholdUsed: varianceGate.threshold,
      },
    };

    const auditAction = wasReopened ? 'RECLOSE_DAY' : 'CLOSE_DAY';
    const auditDetails = wasReopened
      ? `إعادة إقفال يوم ${record.closeDate} بواسطة ${currentUserName} في ${closedAt} — المعدود: ${existing?.countedCash ?? 0} ← ${record.countedCash} (الفارق: ${existing?.cashDifference ?? 0} ← ${record.cashDifference}) — الملاحظة: "${existing?.note || ''}" ← "${record.note || ''}"${trimmedVarianceReason ? ` — سبب الفارق: ${trimmedVarianceReason}` : ''}`
      : `إقفال يوم ${record.closeDate} — المبيعات ${record.grossSales}، النقدية المعدودة ${record.countedCash}، الفارق ${record.cashDifference}${trimmedVarianceReason ? ` — سبب الفارق: ${trimmedVarianceReason}` : ''}`;

    if (!supabase) {
      setDailyCloses((prev) => [
        record,
        ...prev.filter((d) => d.closeDate !== data.closeDate),
      ]);
      pushLocalAudit(auditAction, 'daily_closes', auditDetails);
      successToast(
        wasReopened
          ? `تم تعديل وإعادة إقفال يوم ${data.closeDate} وتوثيق القيم القديمة والجديدة`
          : `تم إقفال يوم ${data.closeDate} وحفظ اللقطة بنجاح`
      );
      return { ok: true };
    }

    const prevCloses = dailyCloses;
    setDailyCloses((prev) => [record, ...prev.filter((d) => d.closeDate !== data.closeDate)]);

    const res = await runSupabaseWrite(
      wasReopened ? `إعادة إقفال يوم ${data.closeDate}` : `إقفال يوم ${data.closeDate}`,
      async (sb, sId, uId) => {
        const dbPayload = {
          shop_id: sId,
          close_date: record.closeDate,
          status: 'closed',
          order_count: record.orderCount,
          gross_sales: record.grossSales,
          returns_and_cancellations: record.returnsAndCancellations,
          shipping_cash_collected: record.shippingCashCollected,
          shipping_settlements_received: record.shippingSettlementsReceived,
          shipping_settlements_cash: record.shippingSettlementsCash,
          direct_cash_collected: record.directCashCollected,
          transfers_total: record.transfersTotal,
          expenses_paid: record.expensesPaid,
          expenses_paid_cash: record.expensesPaidCash,
          supplier_payments: record.supplierPayments,
          supplier_payments_cash: record.supplierPaymentsCash,
          employee_advances: record.employeeAdvances,
          cash_returns: record.cashReturns,
          expected_cash: record.expectedCash,
          counted_cash: record.countedCash,
          cash_difference: record.cashDifference,
          pending_collections_cash: record.pendingCollectionsCash ?? 0,
          pending_collections_wallet: record.pendingCollectionsWallet ?? 0,
          pending_collections_instapay: record.pendingCollectionsInstapay ?? 0,
          pending_collections_card: record.pendingCollectionsCard ?? 0,
          note: record.note || null,
          variance_reason: record.varianceReason || null,
          variance_confirmed: Boolean(record.varianceConfirmed),
          variance_confirmed_by: isVarianceConfirmed ? uId : null,
          variance_confirmed_at: isVarianceConfirmed ? closedAt : null,
          snapshot_json: record.snapshotJson || {},
          closed_at: closedAt,
          closed_by: uId,
          closed_by_name: currentUserName,
          updated_at: closedAt,
        };
        const writeCloseRow = async (payload: Record<string, any>) =>
          existing
            ? sb.from('daily_closes').update(payload).eq('id', existing.id).eq('shop_id', sId)
            : sb.from('daily_closes').insert({ id: recordId, ...payload });
        let closeWriteRes = await writeCloseRow(dbPayload);
        if (closeWriteRes.error && closeWriteRes.error.code === '42703') {
          const {
            pending_collections_cash: _c,
            pending_collections_wallet: _w,
            pending_collections_instapay: _i,
            pending_collections_card: _card,
            ...basePayload
          } = dbPayload;
          closeWriteRes = await writeCloseRow(basePayload);
        }
        assertSupabaseOk(closeWriteRes, existing ? 'تحديث إقفال اليوم' : 'حفظ إقفال اليوم');
        assertSupabaseOk(
          await sb.from('audit_logs').insert({
            shop_id: sId,
            table_name: 'daily_closes',
            record_id: recordId,
            action: auditAction,
            old_data: existing
              ? {
                status: existing.status,
                counted_cash: existing.countedCash,
                cash_difference: existing.cashDifference,
                note: existing.note,
                variance_reason: existing.varianceReason || null,
              }
              : null,
            new_data: {
              status: 'closed',
              close_date: record.closeDate,
              counted_cash: record.countedCash,
              cash_difference: record.cashDifference,
              note: record.note,
              variance_reason: record.varianceReason || null,
              variance_confirmed: Boolean(record.varianceConfirmed),
              closed_at: closedAt,
              closed_by: uId,
              closed_by_name: currentUserName,
              details: auditDetails,
            },
            changed_by: uId,
            actor_name: currentUserName,
            actor_role: userRole,
          }),
          'توثيق سجل تدقيق الإقفال اليومي'
        );
      }
    );
    if (!res.ok) setDailyCloses(prevCloses);
    return res;
  };

  // إعادة فتح يوم مغلق (لأي مستخدم يملك صلاحية closing.manage أو Admin، بشرط أن يكون الشهر مفتوحاً)
  const reopenClosedDay = async (data: {
    closeDate: string;
    reason: string;
  }): Promise<ActionResult> => {
    const allowed = userRole === 'admin' || can('closing.manage');
    if (!allowed) {
      const msg = 'ليس لديك صلاحية إعادة فتح الإقفال اليومي (closing.manage).';
      errorToast(msg);
      return { ok: false, error: msg };
    }
    const reason = data.reason.trim();
    if (reason.length < 3) {
      return { ok: false, error: 'يجب إدخال سبب واضح لإعادة فتح اليوم (3 أحرف على الأقل).' };
    }
    const monthKey = data.closeDate.slice(0, 7);
    if (monthlyCloses.some((m) => m.monthKey === monthKey && m.status === 'closed')) {
      const msg = `لا يمكن إعادة فتح يوم ${data.closeDate} لأن شهر ${monthKey} مقفل بالكامل.`;
      errorToast(msg);
      return { ok: false, error: msg };
    }

    if (!supabase) {
      const nowIso = new Date().toISOString();
      setDailyCloses((prev) =>
        prev.map((d) =>
          d.closeDate === data.closeDate
            ? {
              ...d,
              status: 'reopened',
              reopenedAt: nowIso,
              reopenedByName: currentUserName,
              reopenReason: reason,
              reopenHistory: [
                ...(d.reopenHistory || []),
                { reopenedAt: nowIso, reopenedBy: userId, reopenedByName: currentUserName, reason },
              ],
            }
            : d
        )
      );
      setClosedTodayPrompt(null);
      pushLocalAudit('REOPEN', 'daily_closes', `إعادة فتح يوم ${data.closeDate} — السبب: ${reason}`);
      successToast(`تم إعادة فتح يوم ${data.closeDate} وتسجيل السبب في السجل`);
      return { ok: true };
    }

    const res = await runSupabaseWrite('إعادة فتح اليوم المغلق', async (sb) => {
      assertSupabaseOk(
        await sb.rpc('reopen_daily_close', {
          p_close_date: data.closeDate,
          p_reason: reason,
        }),
        'إعادة فتح اليوم المغلق'
      );
    });
    if (res.ok) setClosedTodayPrompt(null);
    return res;
  };

  // قيد تصحيح بتاريخ اليوم يشير إلى يوم أو شهر مغلق
  const addClosingAdjustment = async (data: {
    referenceCloseDate?: string | null;
    referenceMonth?: string | null;
    targetType: ClosingAdjustment['targetType'];
    amountDelta: number;
    affectsCash?: boolean;
    note: string;
  }): Promise<ActionResult> => {
    const denied = denyIfUnauthorized('closing.manage');
    if (denied) return denied;
    const todayKey = getTodayDateKey();
    const lockedToday = denyIfDateLocked(todayKey);
    if (lockedToday) return lockedToday;

    const delta = round2(data.amountDelta);
    const note = data.note.trim();
    if (delta === 0 || note.length < 3) {
      return { ok: false, error: 'أدخل قيمة تصحيح غير صفرية وملاحظة توضح السبب.' };
    }

    const adjId = generateUuid();
    const newAdj: ClosingAdjustment = {
      id: adjId,
      adjustmentDate: todayKey,
      referenceCloseDate: data.referenceCloseDate || null,
      referenceMonth: data.referenceMonth || null,
      targetType: data.targetType,
      amountDelta: delta,
      affectsCash: data.affectsCash !== false,
      note,
      createdBy: userId || null,
      createdByName: currentUserName,
      createdAt: new Date().toISOString(),
    };

    if (!supabase) {
      setClosingAdjustments((prev) => [newAdj, ...prev]);
      pushLocalAudit(
        'ADJUSTMENT',
        'closing_adjustments',
        `قيد تصحيح بتاريخ ${todayKey} إشارة إلى ${data.referenceCloseDate || data.referenceMonth || 'فترة مغلقة'}: ${delta} ج.م (${note})`
      );
      successToast('تم تسجيل قيد التصحيح بتاريخ اليوم بنجاح');
      return { ok: true };
    }

    const prev = closingAdjustments;
    setClosingAdjustments((list) => [newAdj, ...list]);
    const res = await runSupabaseWrite('تسجيل قيد تصحيح', async (sb, sId, uId) => {
      assertSupabaseOk(
        await sb.from('closing_adjustments').insert({
          id: adjId,
          shop_id: sId,
          adjustment_date: newAdj.adjustmentDate,
          reference_close_date: newAdj.referenceCloseDate,
          reference_month: newAdj.referenceMonth,
          target_type: newAdj.targetType,
          amount_delta: newAdj.amountDelta,
          affects_cash: newAdj.affectsCash,
          note: newAdj.note,
          created_by: uId,
          created_by_name: currentUserName,
        }),
        'تسجيل قيد التصحيح'
      );
      await insertAuditRow(
        sb,
        sId,
        uId,
        'ADJUSTMENT',
        'closing_adjustments',
        `قيد تصحيح بقيمة ${delta} ج.م إشارة إلى ${data.referenceCloseDate || data.referenceMonth || 'فترة مغلقة'} (${note})`,
        adjId
      );
    });
    if (!res.ok) setClosingAdjustments(prev);
    return res;
  };

  // الإقفال الشهري (يرفض الإقفال إذا كان هناك أي يوم مفتوح في الشهر)
  const closeMonth = async (data: {
    monthKey: string;
    note?: string;
  }): Promise<ActionResult> => {
    const denied = denyIfUnauthorized('closing.manage');
    if (denied) return denied;

    const existingMonthClose = monthlyCloses.find((m) => m.monthKey === data.monthKey);
    if (existingMonthClose && existingMonthClose.status === 'closed') {
      return { ok: false, error: `شهر ${data.monthKey} مقفل بالفعل.` };
    }

    const preview = computeMonthlyClosePreview({
      monthKey: data.monthKey,
      timeZone: shopTimezone,
      dailyCloses,
      products: products.filter((p) => !p.deletedAt),
      salesInvoices: salesInvoices.filter((s) => !s.deletedAt),
      salesReturns,
      onlineOrders,
      purchaseInvoices: purchaseInvoices.filter((p) => !p.deletedAt),
      stockMovements,
      expenses: expenses.filter((e) => !e.deletedAt),
      expenseCategories,
      suppliers: suppliers.filter((s) => !s.deletedAt),
      employees: employees.filter((e) => !e.deletedAt),
      employeeTransactions,
      salaryRuns: monthlySalaryRuns,
    });

    if (preview.reopenedDays.length > 0) {
      const msg = `لا يمكن إقفال شهر ${data.monthKey}: يوجد ${preview.reopenedDays.length} يوم مُعاد فتحه لم يُعد إقفاله بعد (${preview.reopenedDays.join('، ')}).`;
      errorToast(msg);
      return { ok: false, error: msg };
    }

    if (!preview.canClose || preview.openDays.length > 0) {
      const msg = `لا يمكن إقفال شهر ${data.monthKey}: يوجد ${preview.openDays.length} يوم مفتوح (${preview.openDays.slice(0, 5).join('، ')}${preview.openDays.length > 5 ? '...' : ''}).`;
      errorToast(msg);
      return { ok: false, error: msg };
    }

    const mcId = existingMonthClose?.id || generateUuid();
    const closedAt = new Date().toISOString();
    const record: MonthlyCloseRecord = {
      id: mcId,
      monthKey: data.monthKey,
      status: 'closed',
      grossSales: preview.grossSales,
      returnsAndDiscounts: preview.returnsAndDiscounts,
      netRevenue: preview.netRevenue,
      cogs: preview.cogs,
      unknownCostProductsCount: preview.unknownCostProductsCount,
      unknownCostUnitsCount: preview.unknownCostUnitsCount,
      grossProfit: preview.grossProfit,
      variableCosts: preview.variableCosts,
      damagesLossAtCost: preview.damagesLossAtCost,
      contributionMargin: preview.contributionMargin,
      fixedCosts: preview.fixedCosts,
      netProfit: preview.netProfit,
      netProfitMarginPct: preview.netProfitMarginPct,
      warnings: preview.warnings,
      carryForward: preview.carryForward,
      note: (data.note || '').trim(),
      closedAt,
      closedBy: userId || null,
      closedByName: currentUserName,
      reopenedAt: existingMonthClose?.reopenedAt || null,
      reopenedByName: existingMonthClose?.reopenedByName || null,
      reopenReason: existingMonthClose?.reopenReason || null,
      reopenHistory: existingMonthClose?.reopenHistory || [],
      snapshotJson: {
        variableBreakdown: preview.variableBreakdown,
        fixedBreakdown: preview.fixedBreakdown,
        unknownCostProductNames: preview.unknownCostProductNames,
      },
    };

    if (!supabase) {
      setMonthlyCloses((prev) => [record, ...prev.filter((m) => m.monthKey !== data.monthKey)]);
      pushLocalAudit('CLOSE_MONTH', 'monthly_closes', `إقفال شهر ${data.monthKey} — صافي الربح ${record.netProfit} ج.م`);
      successToast(`تم إقفال شهر ${data.monthKey} وحفظ التقرير الشهري بنجاح`);
      return { ok: true };
    }

    const prevMonths = monthlyCloses;
    setMonthlyCloses((prev) => [record, ...prev.filter((m) => m.monthKey !== data.monthKey)]);
    const res = await runSupabaseWrite(`إقفال شهر ${data.monthKey}`, async (sb, sId, uId) => {
      const dbPayload = {
        shop_id: sId,
        month_key: record.monthKey,
        status: 'closed',
        gross_sales: record.grossSales,
        returns_and_discounts: record.returnsAndDiscounts,
        net_revenue: record.netRevenue,
        cogs: record.cogs,
        unknown_cost_products_count: record.unknownCostProductsCount,
        unknown_cost_units_count: record.unknownCostUnitsCount,
        gross_profit: record.grossProfit,
        variable_costs: record.variableCosts,
        damages_loss_at_cost: record.damagesLossAtCost,
        contribution_margin: record.contributionMargin,
        fixed_costs: record.fixedCosts,
        net_profit: record.netProfit,
        net_profit_margin_pct: record.netProfitMarginPct,
        warnings_json: record.warnings,
        carry_forward_json: record.carryForward,
        snapshot_json: record.snapshotJson || {},
        note: record.note || null,
        closed_at: closedAt,
        closed_by: uId,
        closed_by_name: currentUserName,
        updated_at: closedAt,
      };
      if (existingMonthClose) {
        assertSupabaseOk(
          await sb
            .from('monthly_closes')
            .update(dbPayload)
            .eq('id', existingMonthClose.id)
            .eq('shop_id', sId),
          'تحديث الإقفال الشهري'
        );
      } else {
        assertSupabaseOk(
          await sb.from('monthly_closes').insert({ id: mcId, ...dbPayload }),
          'حفظ الإقفال الشهري'
        );
      }
      await insertAuditRow(
        sb,
        sId,
        uId,
        'CLOSE_MONTH',
        'monthly_closes',
        `إقفال شهر ${record.monthKey} — صافي الإيراد ${record.netRevenue}، صافي الربح ${record.netProfit} (${record.netProfitMarginPct}%)`,
        mcId
      );
    });
    if (!res.ok) setMonthlyCloses(prevMonths);
    return res;
  };

  // إعادة فتح شهر مغلق (للمالك Admin فقط — يعيد فتح مسير المرتبات للتعديل أيضاً)
  const reopenClosedMonth = async (data: {
    monthKey: string;
    reason: string;
  }): Promise<ActionResult> => {
    if (userRole !== 'admin') {
      const msg = 'إعادة فتح الشهر المغلق متاحة للمالك (Admin) فقط.';
      errorToast(msg);
      return { ok: false, error: msg };
    }
    const reason = data.reason.trim();
    if (reason.length < 3) {
      return { ok: false, error: 'يجب إدخال سبب واضح لإعادة فتح الشهر المغلق (3 أحرف على الأقل).' };
    }
    const target = monthlyCloses.find((m) => m.monthKey === data.monthKey);
    if (!target) {
      return { ok: false, error: `لا يوجد إقفال شهري مسجل لشهر ${data.monthKey}.` };
    }

    if (!supabase) {
      const nowIso = new Date().toISOString();
      setMonthlyCloses((prev) =>
        prev.map((m) =>
          m.monthKey === data.monthKey
            ? {
              ...m,
              status: 'reopened',
              reopenedAt: nowIso,
              reopenedByName: currentUserName,
              reopenReason: reason,
              reopenHistory: [
                ...(m.reopenHistory || []),
                { reopenedAt: nowIso, reopenedBy: userId, reopenedByName: currentUserName, reason },
              ],
            }
            : m
        )
      );
      pushLocalAudit('REOPEN_MONTH', 'monthly_closes', `إعادة فتح شهر ${data.monthKey} — السبب: ${reason}`);
      successToast(`تم إعادة فتح شهر ${data.monthKey}؛ يمكنك الآن تعديل مسير المرتبات والبيانات`);
      return { ok: true };
    }

    return runSupabaseWrite('إعادة فتح الشهر المغلق', async (sb) => {
      assertSupabaseOk(
        await sb.rpc('reopen_monthly_close', {
          p_month_key: data.monthKey,
          p_reason: reason,
        }),
        'إعادة فتح الشهر المغلق'
      );
    });
  };

  // اعتماد مسير مرتبات الشهر (Idempotent: يكتب/يحدّث مصروفاً واحداً فقط بتاريخ آخر يوم في الشهر)
  const approveMonthlySalaryRun = async (data: {
    monthKey: string;
    items: SalaryRunOverrideInput[];
  }): Promise<ActionResult> => {
    const denied = denyIfUnauthorized('closing.manage');
    if (denied) return denied;

    if (monthlyCloses.some((m) => m.monthKey === data.monthKey && m.status === 'closed')) {
      const msg = `شهر ${data.monthKey} مقفل بالفعل؛ مسير المرتبات للقراءة فقط حتى إعادة فتح الشهر.`;
      errorToast(msg);
      return { ok: false, error: msg };
    }

    if (!supabase) {
      const result = applySalaryRunApprovalToLocalState({
        monthKey: data.monthKey,
        employees: employees.filter((e) => !e.deletedAt),
        employeeTransactions,
        overrides: data.items,
        existingRuns: monthlySalaryRuns,
        existingExpenses: expenses.filter((e) => !e.deletedAt).map((e) => ({
          ...e,
          notes: e.notes || '',
          createdBy: e.createdByName || currentUserName,
        })),
        actorName: currentUserName,
        actorId: userId,
        newRunId: generateUuid(),
        newExpenseId: generateUuid(),
      });
      if (!result.ok) {
        errorToast(result.error);
        return { ok: false, error: result.error };
      }

      const deletedExpenses = expenses.filter((e) => Boolean(e.deletedAt));
      const nextActiveExpenses: Expense[] = result.expenses.map((e) => ({
        ...e,
        createdByName: e.createdByName || currentUserName,
        createdAt: e.createdAt || new Date().toISOString(),
      }));
      setMonthlySalaryRuns(result.runs);
      setExpenses([...nextActiveExpenses, ...deletedExpenses]);
      pushLocalAudit(
        'APPROVE_SALARY_RUN',
        'monthly_salary_runs',
        `اعتماد مسير مرتبات شهر ${data.monthKey} بإجمالي ${result.run.totalNetPayable} ج.م (${result.run.includedCount} موظف مشمول)`
      );
      successToast(
        `تم اعتماد مرتبات شهر ${data.monthKey} بإجمالي ${result.run.totalNetPayable} ج.م وترحيل قيد «مرتبات» الثابت`
      );
      return { ok: true };
    }

    return runSupabaseWrite(
      `اعتماد مرتبات شهر ${data.monthKey}`,
      async (sb) => {
        assertSupabaseOk(
          await sb.rpc('approve_monthly_salary_run', {
            p_month_key: data.monthKey,
            p_items: data.items.map((item) => ({
              employee_id: item.employeeId,
              approved_net: round2(item.approvedNet),
              note: (item.note || '').trim(),
            })),
          }),
          'اعتماد مرتبات الشهر'
        );
      },
      `تم اعتماد مرتبات شهر ${data.monthKey} وترحيل مصروف «مرتبات» الثابت بنجاح`
    );
  };

  // 12. النسخ الاحتياطي (محلي)
  const exportDatabaseJSON = () => {
    const canSeeCostProfit = can('finance.view_cost_profit');
    const data = {
      version: '2.0',
      exportDate: new Date().toISOString(),
      shopName,
      shopTimezone,
      ownerName,
      products: sanitizeExportDataByPermission(products, canSeeCostProfit),
      categories,
      preparations,
      customers,
      suppliers,
      supplierPayments,
      damagedItems: canSeeCostProfit ? damagedItems : [],
      salesInvoices: sanitizeExportDataByPermission(salesInvoices, canSeeCostProfit),
      salesReturns,
      onlineOrders,
      purchaseInvoices,
      expenses,
      expenseCategories,
      recurringExpenseTemplates,
      shopOwners,
      shopWallets,
      ownerWithdrawals,
      physicalCounts,
      drawerSessions,
      dailyCloses,
      monthlyCloses,
      monthlySalaryRuns,
      shippingSettlements,
      closingAdjustments,
      auditLogs,
      stockMovements,
      employees,
      employeeTransactions,
    };
    return JSON.stringify(data, null, 2);
  };

  const restoreDatabaseJSON = (json: string): boolean => {
    try {
      const parsed = JSON.parse(json);
      if (parsed.products) setProducts(parsed.products);
      if (parsed.categories) setCategories(parsed.categories);
      if (parsed.preparations) setPreparations(parsed.preparations);
      if (parsed.customers) setCustomers(parsed.customers);
      if (parsed.suppliers) setSuppliers(parsed.suppliers);
      if (parsed.supplierPayments) setSupplierPayments(parsed.supplierPayments);
      if (parsed.damagedItems) setDamagedItems(parsed.damagedItems);
      if (parsed.salesInvoices) setSalesInvoices(parsed.salesInvoices);
      if (parsed.salesReturns) setSalesReturns(parsed.salesReturns);
      if (parsed.purchaseInvoices) setPurchaseInvoices(parsed.purchaseInvoices);
      if (parsed.expenses) setExpenses(parsed.expenses);
      if (parsed.shopOwners) setShopOwners(parsed.shopOwners);
      if (parsed.shopWallets) setShopWallets(parsed.shopWallets);
      if (parsed.ownerWithdrawals) setOwnerWithdrawals(parsed.ownerWithdrawals);
      if (parsed.physicalCounts) setPhysicalCounts(parsed.physicalCounts);
      if (parsed.drawerSessions) setDrawerSessions(parsed.drawerSessions);
      if (parsed.auditLogs) setAuditLogs(parsed.auditLogs);
      if (parsed.stockMovements) setStockMovements(parsed.stockMovements);
      if (parsed.employees) setEmployees(parsed.employees);
      if (parsed.employeeTransactions) setEmployeeTransactions(parsed.employeeTransactions);
      pushLocalAudit('RESTORE', 'system', 'استعادة نسخة احتياطية كاملة لقاعدة البيانات');
      return true;
    } catch (e) {
      console.error('Failed to restore backup:', e);
      return false;
    }
  };

  const resetToSampleData = () => {
    if (supabase) return;
    setShopAddress('');
    setBusinessType(DEFAULT_BUSINESS_TYPE);
    setProducts(defaultProducts);
    setCategories(defaultCategories);
    setPreparations([]);
    setCustomers(defaultCustomers);
    setSuppliers(defaultSuppliers);
    setSupplierPayments(defaultSupplierPayments);
    setDamagedItems(defaultDamagedItems);
    setSalesInvoices([]);
    setSalesReturns([]);
    setPurchaseInvoices([]);
    setExpenses([]);
    setShopOwners(defaultShopOwners);
    setOwnerWithdrawals([]);
    setPhysicalCounts([]);
    setDrawerSessions([defaultDrawer]);
    setOnlineOrders([]);
    setDeliveryOrders([]);
    setDeliveryOrderEvents([]);
    setStockMovements(defaultStockMovements);
    setEmployees(defaultEmployees);
    setEmployeeTransactions(defaultEmployeeTransactions);
    pushLocalAudit('RESET', 'system', 'إعادة تعيين البيانات للوضع الافتراضي');
  };

  return (
    <ShopContext.Provider
      value={{
        shopId,
        userId,
        shopName,
        shopAddress,
        shopLogoUrl,
        businessType,
        features,
        shopTimezone,
        closingVarianceThreshold,
        updateClosingVarianceThreshold,
        ownerName,
        currentUserName,
        userEmail,
        userRole,
        isPlatformAdmin,
        permissions,
        can,
        sessionTimeoutMinutes,
        updateSessionTimeout,
        updateShopName,
        updateShopAddress,
        uploadShopLogo,
        removeShopLogo,
        updateBusinessType,
        completeFastLogin,
        isSupabaseConfigured,
        cloudStatus,
        cloudError,
        syncError,
        clearSyncError,
        closedTodayPrompt,
        dismissClosedTodayPrompt,
        isSaving,
        isInitialLoading: !isLoaded || isAuthChecking,
        isAuthChecking,
        isAuthenticated,
        refreshFromCloud,
        signOut,
        products: products.filter((p) => !p.deletedAt),
        categories,
        preparations: preparations.filter((pr) => !pr.deletedAt),
        customers: customers.filter((c) => !c.deletedAt),
        customerPayments,
        suppliers: suppliers.filter((s) => !s.deletedAt),
        supplierPayments,
        damagedItems,
        salesInvoices: salesInvoices.filter((s) => !s.deletedAt),
        salesReturns,
        purchaseInvoices: purchaseInvoices.filter((p) => !p.deletedAt),
        expenses: expenses.filter((e) => !e.deletedAt),
        shopOwners: shopOwners.filter((o) => !o.deletedAt),
        shopWallets: shopWallets.filter((w) => !w.deletedAt),
        ownerWithdrawals: ownerWithdrawals.filter((w) => !w.deletedAt),
        physicalCounts,
        drawerSessions,
        activeDrawer,
        liveExpectedCash,
        auditLogs,
        onlineOrders,
        newOnlineOrdersCount,
        deliveryOrders,
        deliveryOrderEvents,
        invoicePayments,
        stockMovements,
        employees: employees.filter((e) => !e.deletedAt),
        employeeTransactions,
        expenseCategories,
        recurringExpenseTemplates,
        shippingSettlements,
        dailyCloses,
        monthlyCloses,
        monthlySalaryRuns,
        closingAdjustments,
        updateOnlineOrderStatus,
        updateOnlineOrderShippingCompany,
        addCategory,
        updateCategory,
        deleteCategory,
        getCategoryPath,
        getCategorySubtreeIds,
        addPreparation,
        updatePreparation,
        deletePreparation,
        setProductPreparations,
        getProductPreparations,
        addProduct,
        updateProduct,
        adjustProductStock,
        deleteProduct,
        addCustomer,
        updateCustomer,
        addCustomerPayment,
        addSupplier,
        updateSupplier,
        addSupplierPayment,
        createSaleInvoice,
        createSaleReturn,
        cancelSaleInvoice,
        editSaleInvoice,
        createDeliveryOrder,
        updateDeliveryStatus,
        collectInvoicePayment,
        createPurchaseInvoice,
        addDamagedItem,
        addExpense,
        updateExpense,
        addExpenseCategory,
        updateExpenseCategory,
        deleteExpenseCategory,
        addRecurringExpenseTemplate,
        updateRecurringExpenseTemplate,
        deleteRecurringExpenseTemplate,
        postDueRecurringExpenses,
        addShippingSettlement,
        closeDay,
        reopenClosedDay,
        addClosingAdjustment,
        closeMonth,
        reopenClosedMonth,
        approveMonthlySalaryRun,
        isDateLocked,
        addShopOwner,
        updateShopOwner,
        deleteShopOwner,
        addShopWallet,
        updateShopWallet,
        deactivateShopWallet,
        addOwnerWithdrawal,
        updateOwnerWithdrawal,
        deleteOwnerWithdrawal,
        addEmployee,
        updateEmployee,
        deleteEmployee,
        addEmployeeTransaction,
        deleteEmployeeTransaction,
        savePhysicalCountDraft,
        approvePhysicalCount,
        openNewDrawerSession,
        closeDrawerSession,
        reopenDrawerSession,
        importDataFromExcel,
        exportDatabaseJSON,
        restoreDatabaseJSON,
        resetToSampleData,
      }}
    >
      {children}
    </ShopContext.Provider>
  );
}

export function useShop() {
  const context = useContext(ShopContext);
  if (!context) {
    throw new Error('useShop must be used within a ShopProvider');
  }
  return context;
}

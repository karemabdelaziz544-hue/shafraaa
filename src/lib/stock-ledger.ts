import { DEFAULT_SHOP_TIMEZONE, toShopDateKey } from './timezone';

export type StockMovementType =
  | 'purchase_in'
  | 'sale_out'
  | 'return_in'
  | 'adjustment'
  | 'damage';

export type StockReferenceType =
  | 'purchase_invoice'
  | 'sales_invoice'
  | 'online_order'
  | 'sales_return'
  | 'physical_count'
  | 'damaged_item'
  | 'manual_edit'
  | 'opening_balance'
  | 'excel_import'
  | string;

export interface StockMovement {
  id: string;
  productId: string;
  createdAt: string;
  movementType: StockMovementType;
  quantityDelta: number; // signed (+ inbound, - outbound)
  unitCost: number | null;
  referenceType: StockReferenceType | null;
  referenceId: string | null;
  balanceAfter: number;
  note: string;
  createdBy: string | null;
  createdByName?: string;
}

export interface ProductStockSummary {
  totalIn: number; // كل الحركات الداخلة (> 0)
  totalReceived: number; // الوارد من التوريد والمشتريات (purchase_in)
  totalSold: number; // إجمالي المباع (sale_out)
  totalReturned: number; // إجمالي المرتجع السليم (return_in)
  totalDamaged: number; // إجمالي الهالك (damage)
  totalAdjustedNet: number; // صافي التسويات (adjustment)
  currentStock: number;
  lastMovementAt: string | null;
  lastMovementType: StockMovementType | null;
  movementsCount: number;
}

export interface ProductSalesTimePoint {
  key: string;
  label: string;
  unitsSold: number;
  unitsIn: number;
}

export const MOVEMENT_TYPE_META: Record<
  StockMovementType,
  {
    label: string;
    shortLabel: string;
    badgeVariant: 'success' | 'info' | 'warning' | 'danger' | 'default';
  }
> = {
  purchase_in: {
    label: 'توريد / مشتريات',
    shortLabel: 'توريد',
    badgeVariant: 'success',
  },
  sale_out: {
    label: 'بيع / طلب',
    shortLabel: 'بيع',
    badgeVariant: 'info',
  },
  return_in: {
    label: 'مرتجع / إلغاء',
    shortLabel: 'مرتجع',
    badgeVariant: 'warning',
  },
  adjustment: {
    label: 'تسوية / رصيد',
    shortLabel: 'تسوية',
    badgeVariant: 'default',
  },
  damage: {
    label: 'هالك وتوالف',
    shortLabel: 'هالك',
    badgeVariant: 'danger',
  },
};

export function normalizeMovementType(raw: string | null | undefined): StockMovementType {
  if (raw === 'purchase_in') return 'purchase_in';
  if (raw === 'sale_out' || raw === 'online_order_place') return 'sale_out';
  if (raw === 'return_in' || raw === 'online_order_cancel_return') return 'return_in';
  if (raw === 'damage') return 'damage';
  return 'adjustment';
}

export interface StockReferenceResolver {
  purchaseInvoice?: (
    id: string
  ) => { invoiceNumber: string; supplierName: string; createdAt: string } | null | undefined;
}

export function getStockReferenceLink(
  referenceType: StockReferenceType | null | undefined,
  referenceId: string | null | undefined,
  resolver?: StockReferenceResolver
): { href: string | null; label: string } {
  if (!referenceType) {
    return { href: null, label: 'تعديل مباشر' };
  }
  const shortId = referenceId ? referenceId.slice(0, 8) : '';
  switch (referenceType) {
    case 'purchase_invoice': {
      const href = referenceId
        ? `/suppliers?tab=invoices&invoiceId=${encodeURIComponent(referenceId)}`
        : '/suppliers?tab=invoices';
      const resolved =
        referenceId && resolver?.purchaseInvoice ? resolver.purchaseInvoice(referenceId) : null;
      return {
        href,
        label: resolved
          ? `فاتورة توريد ${resolved.invoiceNumber} · ${resolved.supplierName}`
          : shortId
            ? `فاتورة توريد #${shortId}`
            : 'فاتورة توريد',
      };
    }
    case 'sales_invoice':
      return {
        href: referenceId ? `/sales?invoiceId=${encodeURIComponent(referenceId)}` : '/sales',
        label: shortId ? `فاتورة بيع #${shortId}` : 'فاتورة بيع',
      };
    case 'sales_return':
      return {
        href: referenceId ? `/sales?returnId=${encodeURIComponent(referenceId)}` : '/sales',
        label: shortId ? `مرتجع مبيعات #${shortId}` : 'مرتجع مبيعات',
      };
    case 'online_order':
      return {
        href: referenceId ? `/online-orders?orderId=${encodeURIComponent(referenceId)}` : '/online-orders',
        label: shortId ? `طلب أونلاين #${shortId}` : 'طلب أونلاين',
      };
    case 'physical_count':
      return {
        href: '/inventory#physical-counts',
        label: shortId ? `جلسة جرد #${shortId}` : 'جلسة جرد فعلي',
      };
    case 'damaged_item':
      return {
        href: '/inventory/damaged',
        label: shortId ? `سجل هالك #${shortId}` : 'سجل الهالك',
      };
    case 'opening_balance':
      return { href: null, label: 'رصيد أول المدة' };
    case 'excel_import':
      return { href: '/import', label: 'استيراد إكسيل' };
    case 'manual_edit':
      return { href: null, label: 'تعديل يدوي' };
    default:
      return { href: null, label: referenceType };
  }
}

export function computeProductStockSummary(
  currentStock: number,
  movements: StockMovement[]
): ProductStockSummary {
  let totalIn = 0;
  let totalReceived = 0;
  let totalSold = 0;
  let totalReturned = 0;
  let totalDamaged = 0;
  let totalAdjustedNet = 0;
  let latest: StockMovement | null = null;

  for (const m of movements) {
    const delta = Number(m.quantityDelta || 0);
    if (delta > 0) {
      totalIn += delta;
    }
    if (m.movementType === 'purchase_in' && delta > 0) {
      totalReceived += delta;
    } else if (m.movementType === 'sale_out') {
      totalSold += Math.abs(delta);
    } else if (m.movementType === 'return_in' && delta > 0) {
      totalReturned += delta;
    } else if (m.movementType === 'damage') {
      totalDamaged += Math.abs(delta);
    } else if (m.movementType === 'adjustment') {
      totalAdjustedNet += delta;
    }

    if (!latest || new Date(m.createdAt).getTime() > new Date(latest.createdAt).getTime()) {
      latest = m;
    }
  }

  return {
    totalIn: Number(totalIn.toFixed(2)),
    totalReceived: Number(totalReceived.toFixed(2)),
    totalSold: Number(totalSold.toFixed(2)),
    totalReturned: Number(totalReturned.toFixed(2)),
    totalDamaged: Number(totalDamaged.toFixed(2)),
    totalAdjustedNet: Number(totalAdjustedNet.toFixed(2)),
    currentStock: Number((currentStock || 0).toFixed(2)),
    lastMovementAt: latest ? latest.createdAt : null,
    lastMovementType: latest ? latest.movementType : null,
    movementsCount: movements.length,
  };
}

export function buildProductSalesSeries(
  movements: StockMovement[],
  granularity: 'day' | 'month',
  bucketCount = 14
): ProductSalesTimePoint[] {
  const now = new Date();
  const buckets = new Map<string, ProductSalesTimePoint>();

  if (granularity === 'day') {
    for (let i = bucketCount - 1; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 86400000);
      const key = toShopDateKey(d, DEFAULT_SHOP_TIMEZONE);
      const label = d.toLocaleDateString('ar-EG', {
        timeZone: DEFAULT_SHOP_TIMEZONE,
        day: 'numeric',
        month: 'short',
      });
      buckets.set(key, { key, label, unitsSold: 0, unitsIn: 0 });
    }
  } else {
    const months = Math.min(12, Math.max(6, bucketCount));
    const [curY, curM] = toShopDateKey(now, DEFAULT_SHOP_TIMEZONE).split('-').map(Number);
    for (let i = months - 1; i >= 0; i--) {
      const d = new Date(Date.UTC(curY, curM - 1 - i, 15));
      const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      const label = d.toLocaleDateString('ar-EG', {
        timeZone: DEFAULT_SHOP_TIMEZONE,
        month: 'short',
        year: '2-digit',
      });
      buckets.set(key, { key, label, unitsSold: 0, unitsIn: 0 });
    }
  }

  for (const m of movements) {
    const dayKey = toShopDateKey(m.createdAt, DEFAULT_SHOP_TIMEZONE);
    const key = granularity === 'day' ? dayKey : dayKey.slice(0, 7);
    const point = buckets.get(key);
    if (!point) continue;
    if (m.movementType === 'sale_out') {
      point.unitsSold = Number((point.unitsSold + Math.abs(m.quantityDelta)).toFixed(2));
    } else if (m.quantityDelta > 0) {
      point.unitsIn = Number((point.unitsIn + m.quantityDelta).toFixed(2));
    }
  }

  return Array.from(buckets.values());
}

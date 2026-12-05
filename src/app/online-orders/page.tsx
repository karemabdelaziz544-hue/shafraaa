'use client';

import React, { useMemo, useRef, useState } from 'react';
import {
  ShoppingBag,
  Search,
  RefreshCw,
  CheckCircle2,
  Truck,
  PackageCheck,
  XCircle,
  Clock,
  Phone,
  MapPin,
  ShieldAlert,
  Info,
} from 'lucide-react';
import { useShop, OnlineOrder, OnlineOrderStatus } from '@/lib/store/shop-store';
import { Button, SaveButtonState } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Dialog } from '@/components/ui/dialog';
import { TableSkeletonRows } from '@/components/ui/skeleton';
import { formatCurrency, formatArabicDateTime } from '@/lib/formatters';
import { ICON_TOKENS } from '@/lib/design-tokens';

function getOrderStatusBadge(status: OnlineOrderStatus) {
  switch (status) {
    case 'new':
      return <Badge variant="pending">جديد (بانتظار التأكيد)</Badge>;
    case 'confirmed':
      return <Badge variant="paid">مؤكد</Badge>;
    case 'shipped':
      return <Badge variant="shipped">تم الشحن</Badge>;
    case 'delivered':
      return <Badge variant="delivered">تم التوصيل</Badge>;
    case 'cancelled':
      return <Badge variant="cancelled">ملغى</Badge>;
    default:
      return <Badge variant="draft">{status}</Badge>;
  }
}

const ALLOWED_NEXT_STATUSES: Record<
  OnlineOrderStatus,
  Array<{ status: Exclude<OnlineOrderStatus, 'new'>; label: string; variant: 'primary' | 'secondary' | 'danger' }>
> = {
  new: [
    { status: 'confirmed', label: 'تأكيد الطلب (Confirmed)', variant: 'primary' },
    { status: 'cancelled', label: 'إلغاء الطلب وإرجاع المخزون', variant: 'danger' },
  ],
  confirmed: [
    { status: 'shipped', label: 'تحديد كمشحون (Shipped)', variant: 'primary' },
    { status: 'cancelled', label: 'إلغاء الطلب وإرجاع المخزون', variant: 'danger' },
  ],
  shipped: [
    { status: 'delivered', label: 'تأكيد التوصيل (Delivered)', variant: 'primary' },
    { status: 'cancelled', label: 'إلغاء الطلب وإرجاع المخزون', variant: 'danger' },
  ],
  delivered: [],
  cancelled: [],
};

export default function OnlineOrdersPage() {
  const {
    shopName,
    onlineOrders,
    userRole,
    can,
    isInitialLoading,
    refreshFromCloud,
    updateOnlineOrderStatus,
    updateOnlineOrderShippingCompany,
  } = useShop();

  const isAdmin = userRole === 'admin' && can('online_orders.manage');

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | OnlineOrderStatus>('all');
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [shippingCompanyInput, setShippingCompanyInput] = useState('');
  const [shippingSaveState, setShippingSaveState] = useState<SaveButtonState>('idle');
  const [statusSaveState, setStatusSaveState] = useState<SaveButtonState>('idle');
  const [actionError, setActionError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const actionLockRef = useRef(false);

  const knownShippingCompanies = useMemo(() => {
    const set = new Set<string>(['بوسطة', 'مايلرز', 'أرامكس']);
    onlineOrders.forEach((o) => {
      if (o.shippingCompany?.trim()) set.add(o.shippingCompany.trim());
    });
    return Array.from(set);
  }, [onlineOrders]);

  const selectedOrder: OnlineOrder | null = useMemo(
    () => (selectedOrderId ? onlineOrders.find((o) => o.id === selectedOrderId) || null : null),
    [onlineOrders, selectedOrderId]
  );

  const stats = useMemo(() => {
    let newCount = 0;
    let activeProgressCount = 0;
    let deliveredCount = 0;
    let cancelledCount = 0;
    let deliveredTotal = 0;

    for (const o of onlineOrders) {
      if (o.status === 'new') newCount += 1;
      else if (o.status === 'confirmed' || o.status === 'shipped') activeProgressCount += 1;
      else if (o.status === 'delivered') {
        deliveredCount += 1;
        deliveredTotal += o.totalAmount;
      } else if (o.status === 'cancelled') cancelledCount += 1;
    }
    return { newCount, activeProgressCount, deliveredCount, cancelledCount, deliveredTotal };
  }, [onlineOrders]);

  const filteredOrders = useMemo(() => {
    return onlineOrders.filter((o) => {
      if (statusFilter !== 'all' && o.status !== statusFilter) return false;
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase().trim();
      return (
        o.orderNumber.toLowerCase().includes(q) ||
        o.customerName.toLowerCase().includes(q) ||
        o.customerPhone.includes(q) ||
        o.governorateName.toLowerCase().includes(q)
      );
    });
  }, [onlineOrders, statusFilter, searchQuery]);

  const handleManualRefresh = async () => {
    setIsRefreshing(true);
    await refreshFromCloud();
    setIsRefreshing(false);
  };

  const handleStatusChange = async (
    order: OnlineOrder,
    nextStatus: Exclude<OnlineOrderStatus, 'new'>
  ) => {
    if (actionLockRef.current || !isAdmin) return;
    if (
      nextStatus === 'cancelled' &&
      typeof window !== 'undefined' &&
      !window.confirm(`هل أنت متأكد من إلغاء الطلب ${order.orderNumber} وإعادة كمياته إلى المخزون؟`)
    ) {
      return;
    }

    actionLockRef.current = true;
    setActionError(null);
    setStatusSaveState('saving');

    const res = await updateOnlineOrderStatus(order.id, nextStatus);
    if (!res.ok) {
      setStatusSaveState('idle');
      actionLockRef.current = false;
      setActionError(res.error || 'تعذر تحديث حالة الطلب');
      return;
    }

    setStatusSaveState('saved');
    setTimeout(() => {
      setStatusSaveState('idle');
      actionLockRef.current = false;
    }, 450);
  };

  return (
    <div className="space-y-5">
      {/* رأس الصفحة */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-line">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-ink-strong flex items-center gap-2">
            <ShoppingBag strokeWidth={ICON_TOKENS.strokeWidth} className="w-6 h-6 text-truffle dark:text-flame" />
            <span>الطلبات الأونلاين (الدفع عند الاستلام COD)</span>
          </h1>
          <p className="text-xs text-ink-muted">
            {shopName} • متاح للعرض لجميع أدوار اللوحة، وتغيير الحالة أو الإلغاء حصراً لمدير النظام (Admin)
          </p>
        </div>

        <Button
          type="button"
          variant="outline"
          size="md"
          onClick={handleManualRefresh}
          disabled={isRefreshing}
          className="gap-1.5 font-bold"
        >
          <RefreshCw
            strokeWidth={ICON_TOKENS.strokeWidth}
            className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`}
          />
          <span>تحديث الطلبات</span>
        </Button>
      </div>

      {/* تنبيه الاستقلال المحاسبي في المرحلة الأولى */}
      <div className="p-3.5 rounded-2xl bg-info-bg border border-info-border text-xs text-ink-strong flex items-start gap-2.5">
        <Info strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-info shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          <strong>ملاحظة المرحلة الأولى:</strong> خصم المخزون للطلبات الأونلاين فوري وحقيقي لحماية البضاعة، وتُعاد الكميات تلقائياً عند الإلغاء أو مرور 48 ساعة بدون تأكيد للطلبات الجديدة. لا تدخل الطلبات الأونلاين في درج الكاشير أو تقارير أرباح المحل الداخلية في المرحلة الأولى.
        </p>
      </div>

      {/* بطاقات ملخص الطلبات الأونلاين */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs text-ink-muted font-bold">
              <span>جديدة (بانتظار التأكيد)</span>
              <Clock strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-warning" />
            </div>
            <p className="text-2xl font-black text-warning mt-1">{stats.newCount}</p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs text-ink-muted font-bold">
              <span>مؤكدة / قيد الشحن</span>
              <Truck strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-info" />
            </div>
            <p className="text-2xl font-black text-ink-strong mt-1">{stats.activeProgressCount}</p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs text-ink-muted font-bold">
              <span>تم التوصيل</span>
              <PackageCheck strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-success" />
            </div>
            <p className="text-2xl font-black text-success mt-1">{stats.deliveredCount}</p>
            <p className="text-[11px] text-ink-muted mt-0.5">{formatCurrency(stats.deliveredTotal)}</p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs text-ink-muted font-bold">
              <span>ملغاة</span>
              <XCircle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-danger-text" />
            </div>
            <p className="text-2xl font-black text-danger-text mt-1">{stats.cancelledCount}</p>
          </CardContent>
        </Card>
      </div>

      {/* الفلاتر والبحث */}
      <div className="flex flex-col md:flex-row gap-3">
        <div className="relative flex-1">
          <Search strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-ink-muted absolute right-3.5 top-3" />
          <input
            type="text"
            placeholder="ابحث برقم الطلب (SHF-...) أو اسم العميل أو الهاتف أو المحافظة..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="shafra-input w-full pr-11 pl-4"
          />
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {(
            [
              { key: 'all', label: 'الكل' },
              { key: 'new', label: 'جديد' },
              { key: 'confirmed', label: 'مؤكد' },
              { key: 'shipped', label: 'مشحون' },
              { key: 'delivered', label: 'تم التوصيل' },
              { key: 'cancelled', label: 'ملغى' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setStatusFilter(tab.key)}
              className={`h-10 px-3.5 rounded-control text-label font-semibold whitespace-nowrap border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                statusFilter === tab.key
                  ? 'bg-primary text-primary-fg border-primary'
                  : 'bg-surface text-ink border-line hover:bg-surface-alt'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* جدول الطلبات */}
      <Card>
        <CardContent className="p-0">
          {isInitialLoading && onlineOrders.length === 0 ? (
            <div className="p-4">
              <TableSkeletonRows columns={7} rows={4} />
            </div>
          ) : filteredOrders.length === 0 ? (
            <div className="p-12 text-center text-ink-muted text-sm">
              لا توجد طلبات أونلاين مطابقة للبحث أو الفلتر المحدد.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs sm:text-sm">
                <thead className="bg-surface-alt text-ink font-bold border-b border-line">
                  <tr>
                    <th className="p-3 sm:p-4">رقم الطلب</th>
                    <th className="p-3 sm:p-4">العميل والهاتف</th>
                    <th className="p-3 sm:p-4">المحافظة / شركة الشحن</th>
                    <th className="p-3 sm:p-4">الأصناف / القطع</th>
                    <th className="p-3 sm:p-4">الإجمالي (شامل التوصيل)</th>
                    <th className="p-3 sm:p-4">الحالة</th>
                    <th className="p-3 sm:p-4 text-center">التفاصيل</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-divider">
                  {filteredOrders.map((ord) => (
                    <tr key={ord.id} className="hover:bg-surface-alt/60 transition-colors">
                      <td className="p-3 sm:p-4 font-mono font-black text-truffle dark:text-flame">
                        {ord.orderNumber}
                        <p className="text-[10px] text-ink-muted font-sans font-normal mt-0.5">
                          {formatArabicDateTime(ord.createdAt)}
                        </p>
                      </td>
                      <td className="p-3 sm:p-4">
                        <p className="font-bold text-ink-strong">{ord.customerName}</p>
                        <p className="text-xs font-mono text-ink-muted" dir="ltr">
                          {ord.customerPhone}
                        </p>
                      </td>
                      <td className="p-3 sm:p-4">
                        <span className="font-semibold text-ink block">{ord.governorateName}</span>
                        {ord.shippingCompany && (
                          <Badge variant="shipped" className="mt-1 text-[10px]">
                            {ord.shippingCompany}
                          </Badge>
                        )}
                      </td>
                      <td className="p-3 sm:p-4 text-xs text-ink">
                        {ord.itemsCount} أصناف ({ord.totalPieces} قطعة)
                      </td>
                      <td className="p-3 sm:p-4">
                        <span className="font-mono font-black text-ink-kpi">
                          {formatCurrency(ord.totalAmount)}
                        </span>
                        <span className="block text-[10px] text-ink-muted">
                          توصيل: {formatCurrency(ord.deliveryFee)}
                        </span>
                      </td>
                      <td className="p-3 sm:p-4">{getOrderStatusBadge(ord.status)}</td>
                      <td className="p-3 sm:p-4 text-center">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setActionError(null);
                            setShippingCompanyInput(ord.shippingCompany || '');
                            setSelectedOrderId(ord.id);
                          }}
                          className="text-xs font-bold"
                        >
                          عرض التفاصيل
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* نافذة تفاصيل الطلب الأونلاين وتغيير الحالة */}
      {selectedOrder && (
        <Dialog
          isOpen={true}
          onClose={() => setSelectedOrderId(null)}
          title={`تفاصيل الطلب الأونلاين ${selectedOrder.orderNumber}`}
          maxWidth="2xl"
        >
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-surface-alt border border-line p-3.5 rounded-xl text-xs">
              <div className="space-y-1">
                <span className="text-ink-muted block">العميل:</span>
                <p className="font-bold text-ink-strong text-sm">{selectedOrder.customerName}</p>
                <p className="font-mono text-ink flex items-center gap-1" dir="ltr">
                  <Phone strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5 text-ink-muted" />
                  <span>{selectedOrder.customerPhone}</span>
                </p>
              </div>

              <div className="space-y-1">
                <span className="text-ink-muted block">الحالة وطريقة السداد:</span>
                <div className="flex items-center gap-2 flex-wrap">
                  {getOrderStatusBadge(selectedOrder.status)}
                  <Badge variant="default">الدفع عند الاستلام (COD)</Badge>
                </div>
                <p className="text-[11px] text-ink-muted">
                  تاريخ الإنشاء: {formatArabicDateTime(selectedOrder.createdAt)}
                </p>
              </div>

              <div className="sm:col-span-2 pt-2 border-t border-divider space-y-1">
                <span className="text-ink-muted flex items-center gap-1">
                  <MapPin strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                  <span>عنوان التوصيل ({selectedOrder.governorateName}):</span>
                </span>
                <p className="font-semibold text-ink-strong">{selectedOrder.customerAddress}</p>
                {selectedOrder.notes && (
                  <p className="text-ink-muted text-[11px]">ملاحظات العميل: {selectedOrder.notes}</p>
                )}
                {selectedOrder.cancelledReason && (
                  <p className="text-danger-text font-bold text-[11px]">
                    سبب الإلغاء: {selectedOrder.cancelledReason}
                  </p>
                )}
              </div>
            </div>

            {/* الأصناف المطلوبة */}
            <div>
              <h4 className="text-xs font-bold text-ink mb-2">
                الأصناف المطلوبة ({selectedOrder.itemsCount} أصناف • {selectedOrder.totalPieces} قطعة):
              </h4>
              <div className="border border-line rounded-xl overflow-hidden divide-y divide-divider">
                {selectedOrder.items.map((it) => (
                  <div key={it.id} className="p-3 bg-surface flex items-center justify-between gap-2 text-xs">
                    <div>
                      <p className="font-bold text-ink-strong">{it.productName}</p>
                      <p className="text-ink-muted mt-0.5">
                        {it.quantity} × {formatCurrency(it.unitPrice)}
                      </p>
                    </div>
                    <span className="font-mono font-black text-ink-strong">
                      {formatCurrency(it.lineTotal)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* شركة الشحن (نص حر بدون تكامل خارجي) */}
            <div className="bg-surface-alt border border-line p-3.5 rounded-xl space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-ink flex items-center gap-1.5">
                  <Truck strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-primary" />
                  <span>شركة الشحن الموصلة للطلب (نص حر)</span>
                </span>
                {selectedOrder.shippingCompany && (
                  <Badge variant="shipped">{selectedOrder.shippingCompany}</Badge>
                )}
              </div>
              {isAdmin ? (
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    list="shafra-shipping-companies"
                    value={shippingCompanyInput}
                    onChange={(e) => setShippingCompanyInput(e.target.value)}
                    placeholder="مثال: بوسطة، مايلرز، أرامكس، أو اتركه فارغاً للتوصيل المباشر..."
                    className="flex-1 h-10 px-3 text-xs border border-line bg-surface text-ink-strong rounded-control focus:outline-none focus:border-primary"
                  />
                  <datalist id="shafra-shipping-companies">
                    {knownShippingCompanies.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    saveState={shippingSaveState}
                    onClick={async () => {
                      setShippingSaveState('saving');
                      const res = await updateOnlineOrderShippingCompany(
                        selectedOrder.id,
                        shippingCompanyInput
                      );
                      setShippingSaveState(res.ok ? 'saved' : 'idle');
                      if (res.ok) {
                        setTimeout(() => setShippingSaveState('idle'), 450);
                      }
                    }}
                  >
                    حفظ الشركة
                  </Button>
                </div>
              ) : (
                <p className="text-ink-muted">
                  {selectedOrder.shippingCompany || 'توصيل مباشر / غير محدد'}
                </p>
              )}
            </div>

            {/* ملخص الحساب */}
            <div className="bg-surface-alt border border-line p-3.5 rounded-xl space-y-1.5 text-xs">
              <div className="flex justify-between text-ink">
                <span>مجموع الأصناف:</span>
                <span className="font-mono font-bold">{formatCurrency(selectedOrder.subtotal)}</span>
              </div>
              <div className="flex justify-between text-ink">
                <span>رسوم التوصيل ({selectedOrder.governorateName}):</span>
                <span className="font-mono font-bold">{formatCurrency(selectedOrder.deliveryFee)}</span>
              </div>
              <div className="flex justify-between text-sm font-black text-ink-strong border-t border-divider pt-1.5">
                <span>الإجمالي المطلوب تحصيله عند الاستلام:</span>
                <span className="font-mono text-truffle dark:text-flame">
                  {formatCurrency(selectedOrder.totalAmount)}
                </span>
              </div>
            </div>

            {actionError && (
              <div className="p-3 rounded-xl bg-danger-bg border border-danger-border text-xs text-danger-text font-bold">
                {actionError}
              </div>
            )}

            {/* أزرار مصفوفة الحالات الصارمة (Admin فقط) */}
            <div className="pt-2 border-t border-divider">
              {!isAdmin ? (
                <div className="p-3 rounded-xl bg-surface-alt border border-line text-xs text-ink-muted flex items-center gap-2 font-bold">
                  <ShieldAlert strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-warning shrink-0" />
                  <span>وضع العرض فقط — تغيير حالة الطلبات الأونلاين أو إلغاؤها متاح لمدير النظام (Admin) فقط.</span>
                </div>
              ) : ALLOWED_NEXT_STATUSES[selectedOrder.status].length === 0 ? (
                <div className="p-3 rounded-xl bg-surface-alt border border-line text-xs text-ink-muted flex items-center gap-2 font-bold">
                  <CheckCircle2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-success shrink-0" />
                  <span>وصل هذا الطلب إلى حالة نهائية ({selectedOrder.status}) ولا يمكن تغيير حالته مرة أخرى.</span>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {ALLOWED_NEXT_STATUSES[selectedOrder.status].map((act) => (
                    <Button
                      key={act.status}
                      type="button"
                      variant={act.variant}
                      size="md"
                      saveState={statusSaveState}
                      onClick={() => void handleStatusChange(selectedOrder, act.status)}
                      className="font-bold"
                    >
                      {act.label}
                    </Button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}

'use client';

import React, { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Bike,
  Phone,
  MapPin,
  Clock,
  AlertTriangle,
  Banknote,
  CheckCircle2,
  XCircle,
  Truck,
  ChefHat,
  Lock,
} from 'lucide-react';
import { useShop } from '@/lib/store/shop-store';
import {
  DELIVERY_STATUS_ORDER,
  DELIVERY_STATUS_LABELS,
  DELIVERY_PAYMENT_METHOD_LABELS,
  getElapsedMinutes,
  formatElapsedMinutesArabic,
  formatDeliveryTime12h,
  isDeliveryOverdue,
  type DeliveryOrder,
  type DeliveryStatus,
  type DeliveryCollectMethod,
} from '@/lib/delivery';
import { Button, SaveButtonState } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Dialog } from '@/components/ui/dialog';
import { formatCurrency } from '@/lib/formatters';
import { ICON_TOKENS } from '@/lib/design-tokens';

export default function DeliveryPage() {
  const {
    deliveryOrders = [],
    salesInvoices = [],
    features = { preparations: false, returns: true, delivery: false },
    updateDeliveryStatus,
    collectInvoicePayment,
    can,
    isInitialLoading,
  } = useShop();

  const [activeTab, setActiveTab] = useState<DeliveryStatus>('received');
  const [actionMsg, setActionMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);

  // حوار إلغاء طلب الدليفري
  const [cancelOrder, setCancelOrder] = useState<DeliveryOrder | null>(null);
  const [cancelNote, setCancelNote] = useState('');
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelSaveState, setCancelSaveState] = useState<SaveButtonState>('idle');
  const cancelLockRef = useRef(false);

  // حوار تحصيل قيمة الفاتورة
  const [collectOrder, setCollectOrder] = useState<{
    delivery: DeliveryOrder;
    invoiceNumber: string;
    remainingAmount: number;
  } | null>(null);
  const [collectMethod, setCollectMethod] = useState<DeliveryCollectMethod>('cash');
  const [collectAmountInput, setCollectAmountInput] = useState('');
  const [collectNotes, setCollectNotes] = useState('');
  const [collectError, setCollectError] = useState<string | null>(null);
  const [collectSaveState, setCollectSaveState] = useState<SaveButtonState>('idle');
  const collectLockRef = useRef(false);

  const invoiceById = useMemo(() => {
    const map = new Map<string, (typeof salesInvoices)[number]>();
    for (const inv of salesInvoices) {
      map.set(inv.id, inv);
    }
    return map;
  }, [salesInvoices]);

  const countsByStatus = useMemo(() => {
    const counts: Record<DeliveryStatus, number> = {
      received: 0,
      ready: 0,
      dispatched: 0,
      delivered: 0,
      cancelled: 0,
    };
    for (const d of deliveryOrders) {
      if (d.status in counts) {
        counts[d.status] += 1;
      }
    }
    return counts;
  }, [deliveryOrders]);

  const ordersInTab = useMemo(
    () =>
      deliveryOrders
        .filter((d) => d.status === activeTab)
        .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)),
    [deliveryOrders, activeTab]
  );

  // مستخدم المطبخ (delivery.view + delivery.update_status فقط) لا يرى أي مبالغ أو أزرار تحصيل
  const canCollect = can('customers.collect_payment');
  const canUpdateStatus = can('delivery.update_status');
  const canViewMoney =
    canCollect ||
    can('sales.view') ||
    can('pos.view') ||
    can('reports.view') ||
    can('dashboard.view');

  if (!isInitialLoading && !features?.delivery) {
    return (
      <div className="max-w-xl mx-auto mt-10">
        <Card>
          <CardContent className="p-8 text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-warning-bg text-warning flex items-center justify-center mx-auto">
              <Bike strokeWidth={ICON_TOKENS.strokeWidth} className="w-6 h-6" />
            </div>
            <h1 className="text-lg font-black text-ink-strong">ميزة الدليفري غير مفعّلة</h1>
            <p className="text-xs text-ink-muted leading-relaxed">
              شاشة إدارة طلبات الدليفري متاحة فقط لأنشطة المطاعم. يمكنك تغيير نوع النشاط من إعدادات المحل.
            </p>
            <Link href="/settings">
              <Button variant="primary" size="md">
                الذهاب إلى الإعدادات
              </Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!isInitialLoading && !can('delivery.view')) {
    return (
      <div className="max-w-xl mx-auto mt-10">
        <Card>
          <CardContent className="p-8 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-danger-bg text-danger-text flex items-center justify-center mx-auto">
              <Lock strokeWidth={ICON_TOKENS.strokeWidth} className="w-6 h-6" />
            </div>
            <h1 className="text-lg font-black text-ink-strong">غير مصرح لك بعرض الدليفري</h1>
            <p className="text-xs text-ink-muted">
              تحتاج إلى صلاحية عرض طلبات الدليفري للدخول إلى هذه الشاشة.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const handleAdvanceStatus = async (order: DeliveryOrder, nextStatus: DeliveryStatus) => {
    setActionMsg(null);
    setBusyOrderId(order.id);
    const res = await updateDeliveryStatus(order.id, nextStatus);
    setBusyOrderId(null);
    setActionMsg({
      ok: res.ok,
      text: res.ok
        ? `تم نقل طلب "${order.customerName}" إلى «${DELIVERY_STATUS_LABELS[nextStatus]}».`
        : res.error || 'تعذر تحديث حالة الطلب.',
    });
  };

  const handleOpenCancel = (order: DeliveryOrder) => {
    setCancelOrder(order);
    setCancelNote('');
    setCancelError(null);
    setCancelSaveState('idle');
  };

  const handleConfirmCancel = async () => {
    if (!cancelOrder || cancelLockRef.current) return;
    const trimmed = cancelNote.trim();
    if (trimmed.length < 5) {
      setCancelError('يرجى كتابة سبب إلغاء واضح (5 أحرف على الأقل).');
      return;
    }
    cancelLockRef.current = true;
    setCancelSaveState('saving');
    setCancelError(null);
    const res = await updateDeliveryStatus(cancelOrder.id, 'cancelled', trimmed);
    if (!res.ok) {
      setCancelSaveState('idle');
      cancelLockRef.current = false;
      setCancelError(res.error || 'تعذر إلغاء طلب الدليفري.');
      return;
    }
    setCancelSaveState('saved');
    setActionMsg({ ok: true, text: `تم إلغاء طلب "${cancelOrder.customerName}".` });
    setTimeout(() => {
      setCancelSaveState('idle');
      cancelLockRef.current = false;
      setCancelOrder(null);
      setCancelNote('');
    }, 300);
  };

  const handleOpenCollect = (
    order: DeliveryOrder,
    invoiceNumber: string,
    remainingAmount: number
  ) => {
    setCollectOrder({ delivery: order, invoiceNumber, remainingAmount });
    setCollectMethod('cash');
    setCollectAmountInput(String(remainingAmount));
    setCollectNotes('');
    setCollectError(null);
    setCollectSaveState('idle');
  };

  const handleConfirmCollect = async () => {
    if (!collectOrder || collectLockRef.current) return;
    const parsed = parseFloat(collectAmountInput);
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > collectOrder.remainingAmount) {
      setCollectError(
        `أدخل مبلغاً أكبر من صفر ولا يتجاوز المتبقي (${formatCurrency(collectOrder.remainingAmount)}).`
      );
      return;
    }
    collectLockRef.current = true;
    setCollectSaveState('saving');
    setCollectError(null);
    const res = await collectInvoicePayment({
      invoiceId: collectOrder.delivery.invoiceId,
      amount: parsed,
      method: collectMethod,
      notes: collectNotes.trim() || undefined,
    });
    if (!res.ok) {
      setCollectSaveState('idle');
      collectLockRef.current = false;
      setCollectError(res.error || 'تعذر تسجيل التحصيل.');
      return;
    }
    setCollectSaveState('saved');
    setActionMsg({
      ok: true,
      text: `تم تحصيل ${formatCurrency(parsed)} من الفاتورة #${collectOrder.invoiceNumber}.`,
    });
    setTimeout(() => {
      setCollectSaveState('idle');
      collectLockRef.current = false;
      setCollectOrder(null);
    }, 300);
  };

  return (
    <div className="space-y-5">
      <div className="pb-2 border-b border-line flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-ink-strong flex items-center gap-2">
            <Bike strokeWidth={ICON_TOKENS.strokeWidth} className="w-6 h-6 text-truffle dark:text-flame" />
            <span>طلبات الدليفري</span>
          </h1>
          <p className="text-xs text-ink-muted">
            متابعة تجهيز وتوصيل طلبات الدليفري بالأقدم أولاً
          </p>
        </div>
      </div>

      {actionMsg && (
        <div
          role={actionMsg.ok ? 'status' : 'alert'}
          className={`p-3 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 ${
            actionMsg.ok
              ? 'bg-success-bg border-success-border text-success'
              : 'bg-danger-bg border-danger-border text-danger-text'
          }`}
        >
          <span>{actionMsg.text}</span>
          <button
            type="button"
            onClick={() => setActionMsg(null)}
            className="hover:underline text-[11px]"
          >
            إخفاء
          </button>
        </div>
      )}

      {/* تبويبات الحالات */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {DELIVERY_STATUS_ORDER.map((status) => {
          const active = activeTab === status;
          return (
            <button
              key={status}
              type="button"
              onClick={() => setActiveTab(status)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition-colors shrink-0 flex items-center gap-2 ${
                active
                  ? 'bg-primary border-primary text-primary-fg'
                  : 'bg-surface border-line text-ink hover:bg-surface-alt'
              }`}
            >
              <span>{DELIVERY_STATUS_LABELS[status]}</span>
              <span
                className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                  active ? 'bg-surface/20 text-primary-fg' : 'bg-surface-alt text-ink-muted'
                }`}
              >
                {countsByStatus[status]}
              </span>
            </button>
          );
        })}
      </div>

      {/* قائمة الطلبات */}
      {ordersInTab.length === 0 ? (
        <Card>
          <CardContent className="p-10 text-center text-sm text-ink-muted">
            لا توجد طلبات في حالة «{DELIVERY_STATUS_LABELS[activeTab]}» حالياً.
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {ordersInTab.map((order) => {
            const invoice = invoiceById.get(order.invoiceId);
            const elapsed = getElapsedMinutes(order.createdAt);
            const overdue = isDeliveryOverdue(order.status, order.createdAt);
            const remainingAmount = Number(invoice?.remainingAmount ?? 0);
            const isPaid = remainingAmount <= 0;

            return (
              <Card
                key={order.id}
                className={overdue ? 'border-warning-border border-2' : 'border-line'}
              >
                <CardContent className="p-4 space-y-3">
                  {/* رأس البطاقة */}
                  <div className="flex items-start justify-between gap-2 pb-2 border-b border-divider">
                    <div>
                      <p className="font-mono font-black text-sm text-ink-strong" dir="ltr">
                        #{invoice?.invoiceNumber || '—'}
                      </p>
                      <p className="text-xs font-bold text-ink mt-0.5">{order.customerName}</p>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <span className="text-[11px] font-semibold text-ink-muted flex items-center gap-1">
                        <Clock strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                        <span>{formatElapsedMinutesArabic(elapsed)}</span>
                      </span>
                      {overdue && (
                        <Badge variant="warning" className="text-[10px] gap-1">
                          <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-3 h-3" />
                          <span>متأخر</span>
                        </Badge>
                      )}
                    </div>
                  </div>

                  {/* ملاحظة للمطبخ ووقت التسليم — يظهران دائماً عند وجودهما دون شرط حالة أو صلاحية */}
                  {(order.kitchenNote || order.promisedTime) && (
                    <div
                      role="note"
                      className="bg-warning-bg border-2 border-warning-border rounded-lg p-2.5 space-y-1.5"
                    >
                      {order.kitchenNote && (
                        <>
                          <div className="flex items-center gap-1.5 text-[11px] font-black text-warning">
                            <ChefHat strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5 shrink-0" />
                            <span>ملاحظة للمطبخ</span>
                          </div>
                          <p className="text-sm font-bold text-ink-strong leading-relaxed whitespace-pre-wrap">
                            {order.kitchenNote}
                          </p>
                        </>
                      )}
                      {order.promisedTime && (
                        <div className="flex items-center gap-1.5 text-sm font-black text-ink-strong">
                          <Clock strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0 text-warning" />
                          <span>التسليم الساعة {formatDeliveryTime12h(order.promisedTime)}</span>
                        </div>
                      )}
                    </div>
                  )}

                  {/* بيانات التواصل والعنوان */}
                  <div className="space-y-1.5 text-xs">
                    <a
                      href={`tel:${order.customerPhone}`}
                      dir="ltr"
                      className="inline-flex items-center gap-1.5 font-mono font-bold text-primary hover:underline"
                    >
                      <Phone strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5 shrink-0" />
                      <span>{order.customerPhone}</span>
                    </a>
                    <p className="text-ink flex items-start gap-1.5 leading-relaxed">
                      <MapPin strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5 shrink-0 mt-0.5 text-ink-muted" />
                      <span>{order.customerAddress}</span>
                    </p>
                    {order.driverName && (
                      <p className="text-[11px] text-ink-muted">
                        المندوب: <strong className="text-ink-strong">{order.driverName}</strong>
                      </p>
                    )}
                    {order.notes && (
                      <p className="text-[11px] text-ink bg-surface-alt border border-line rounded-lg p-2">
                        {order.notes}
                      </p>
                    )}
                    {order.status === 'cancelled' && order.cancelledReason && (
                      <p className="text-[11px] text-danger-text bg-danger-bg border border-danger-border rounded-lg p-2 font-bold">
                        سبب الإلغاء: {order.cancelledReason}
                      </p>
                    )}
                  </div>

                  {/* بنود الطلب (الاسم والكمية والتجهيز بالاسم فقط) */}
                  {invoice && invoice.items && invoice.items.length > 0 && (
                    <div className="border-t border-divider pt-2 space-y-1">
                      <p className="text-[11px] font-bold text-ink-muted">الأصناف:</p>
                      <ul className="space-y-1 text-xs">
                        {invoice.items.map((item) => (
                          <li key={item.id} className="flex items-center justify-between gap-2">
                            <span className="font-bold text-ink-strong truncate">
                              {item.productName}
                              {item.preparationName ? ` (${item.preparationName})` : ''}
                            </span>
                            <span className="font-mono font-bold text-ink shrink-0">
                              × {item.quantity}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* حالة الدفع والمبالغ (تُخفى بالكامل عن مستخدم المطبخ) */}
                  {canViewMoney && invoice && (
                    <div className="pt-2 border-t border-divider flex items-center justify-between gap-2 text-xs">
                      <div>
                        <span className="text-ink-muted text-[11px] block">الإجمالي</span>
                        <span className="font-mono font-black text-ink-strong">
                          {formatCurrency(invoice.totalAmount)}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        {isPaid ? (
                          <Badge variant="success">مدفوع</Badge>
                        ) : (
                          <>
                            <Badge variant="warning">معلقة</Badge>
                            {canCollect && invoice.status !== 'cancelled' && (
                              <Button
                                type="button"
                                variant="primary"
                                size="sm"
                                onClick={() =>
                                  handleOpenCollect(order, invoice.invoiceNumber, remainingAmount)
                                }
                                className="text-xs gap-1"
                              >
                                <Banknote strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                                <span>تحصيل</span>
                              </Button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  )}

                  {/* أزرار تغيير الحالة (لمن يملك delivery.update_status) */}
                  {canUpdateStatus &&
                    (order.status === 'received' ||
                      order.status === 'ready' ||
                      order.status === 'dispatched') && (
                      <div className="pt-2 border-t border-divider flex flex-wrap items-center gap-2">
                        {order.status === 'received' && (
                          <Button
                            type="button"
                            variant="primary"
                            size="sm"
                            disabled={busyOrderId === order.id}
                            onClick={() => handleAdvanceStatus(order, 'ready')}
                            className="flex-1 text-xs font-bold gap-1"
                          >
                            <ChefHat strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                            <span>تم التجهيز</span>
                          </Button>
                        )}
                        {order.status === 'ready' && (
                          <Button
                            type="button"
                            variant="primary"
                            size="sm"
                            disabled={busyOrderId === order.id}
                            onClick={() => handleAdvanceStatus(order, 'dispatched')}
                            className="flex-1 text-xs font-bold gap-1"
                          >
                            <Truck strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                            <span>في الطريق</span>
                          </Button>
                        )}
                        {order.status === 'dispatched' && (
                          <Button
                            type="button"
                            variant="primary"
                            size="sm"
                            disabled={busyOrderId === order.id}
                            onClick={() => handleAdvanceStatus(order, 'delivered')}
                            className="flex-1 text-xs font-bold gap-1"
                          >
                            <CheckCircle2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                            <span>تم التسليم</span>
                          </Button>
                        )}
                        {(order.status === 'received' || order.status === 'ready') && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={busyOrderId === order.id}
                            onClick={() => handleOpenCancel(order)}
                            className="text-xs font-bold text-danger-text border-danger-border hover:bg-danger-bg gap-1"
                          >
                            <XCircle strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                            <span>إلغاء</span>
                          </Button>
                        )}
                      </div>
                    )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* حوار إلغاء طلب الدليفري */}
      {cancelOrder && (
        <Dialog
          isOpen={true}
          onClose={() => {
            if (cancelSaveState !== 'saving') setCancelOrder(null);
          }}
          title={`إلغاء طلب الدليفري — ${cancelOrder.customerName}`}
          maxWidth="sm"
          isDirty={false}
        >
          <div className="space-y-4">
            {cancelError && (
              <div
                role="alert"
                className="p-2.5 rounded-xl bg-danger-bg border border-danger-border text-xs text-danger-text font-bold"
              >
                {cancelError}
              </div>
            )}
            <div>
              <label htmlFor="delivery-cancel-note" className="text-xs font-bold text-ink block mb-1">
                سبب الإلغاء (5 أحرف على الأقل) <span className="text-danger-text">*</span>
              </label>
              <textarea
                id="delivery-cancel-note"
                rows={3}
                value={cancelNote}
                onChange={(e) => {
                  setCancelError(null);
                  setCancelNote(e.target.value);
                }}
                placeholder="مثال: العميل اعتذر عن الطلب قبل خروج المندوب"
                className="w-full p-3 text-xs border border-line bg-surface text-ink-strong rounded-xl focus:outline-none focus:border-flame"
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-divider">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={cancelSaveState === 'saving'}
                onClick={() => setCancelOrder(null)}
              >
                رجوع
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                saveState={cancelSaveState}
                disabled={cancelNote.trim().length < 5 || cancelSaveState === 'saving'}
                onClick={handleConfirmCancel}
              >
                تأكيد الإلغاء
              </Button>
            </div>
          </div>
        </Dialog>
      )}

      {/* حوار تحصيل قيمة الفاتورة */}
      {collectOrder && (
        <Dialog
          isOpen={true}
          onClose={() => {
            if (collectSaveState !== 'saving') setCollectOrder(null);
          }}
          title={`تحصيل الفاتورة #${collectOrder.invoiceNumber}`}
          maxWidth="sm"
          isDirty={false}
        >
          <div className="space-y-4">
            <div className="p-3 rounded-xl bg-surface-alt border border-line text-xs flex justify-between">
              <span className="text-ink-muted">المتبقي على الفاتورة:</span>
              <strong className="font-mono text-danger-text">
                {formatCurrency(collectOrder.remainingAmount)}
              </strong>
            </div>
            {collectError && (
              <div
                role="alert"
                className="p-2.5 rounded-xl bg-danger-bg border border-danger-border text-xs text-danger-text font-bold"
              >
                {collectError}
              </div>
            )}
            <div>
              <span className="text-xs font-bold text-ink block mb-1.5">طريقة التحصيل</span>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(['cash', 'wallet', 'instapay', 'card'] as DeliveryCollectMethod[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setCollectMethod(m)}
                    className={`h-9 rounded-xl text-xs font-bold border transition-colors ${
                      collectMethod === m
                        ? 'bg-primary border-primary text-primary-fg'
                        : 'bg-surface border-line text-ink hover:bg-surface-alt'
                    }`}
                  >
                    {DELIVERY_PAYMENT_METHOD_LABELS[m]}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label htmlFor="delivery-collect-amount" className="text-xs font-bold text-ink block mb-1">
                المبلغ المحصّل
              </label>
              <input
                id="delivery-collect-amount"
                type="number"
                step="0.01"
                min="0.01"
                value={collectAmountInput}
                onChange={(e) => {
                  setCollectError(null);
                  setCollectAmountInput(e.target.value);
                }}
                className="w-full h-10 px-3 text-sm font-mono font-bold border border-line bg-surface text-ink-strong rounded-xl focus:outline-none focus:border-flame"
              />
            </div>
            <div>
              <label htmlFor="delivery-collect-notes" className="text-xs font-bold text-ink block mb-1">
                ملاحظات (اختياري)
              </label>
              <input
                id="delivery-collect-notes"
                type="text"
                value={collectNotes}
                onChange={(e) => setCollectNotes(e.target.value)}
                placeholder="مثال: تم التحصيل عن طريق المندوب"
                className="w-full h-10 px-3 text-xs border border-line bg-surface text-ink-strong rounded-xl focus:outline-none focus:border-flame"
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-divider">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={collectSaveState === 'saving'}
                onClick={() => setCollectOrder(null)}
              >
                رجوع
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                saveState={collectSaveState}
                disabled={collectSaveState === 'saving'}
                onClick={handleConfirmCollect}
              >
                تأكيد التحصيل
              </Button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}

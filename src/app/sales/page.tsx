'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import {
  ScrollText,
  Plus,
  Search,
  RotateCcw,
  Printer,
  AlertCircle,
  History,
  CheckCircle2,
  XCircle,
  Edit,
  Trash2,
  Bike,
  Banknote,
  Clock,
} from 'lucide-react';
import { useShop, SaleInvoice, SaleInvoiceItem } from '@/lib/store/shop-store';
import {
  DELIVERY_PAYMENT_METHOD_LABELS,
  validateDeliveryOrderInput,
  type DeliveryCollectMethod,
  type DeliveryPaymentMode,
} from '@/lib/delivery';
import { getActiveWallets, resolveWalletName, type ShopWallet } from '@/lib/wallets';
import { findDuplicatePhone } from '@/lib/validation';
import {
  validateSaleReturnRequest,
  calculateReturnableLineState,
  checkNegativeExpectedCashImpact,
  computeNetInvoiceGrossProfit,
  calculateInvoiceTotals,
} from '@/lib/calculations';
import { Button, SaveButtonState } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Dialog } from '@/components/ui/dialog';
import { TableSkeletonRows } from '@/components/ui/skeleton';
import { formatCurrency, formatArabicDateTime } from '@/lib/formatters';
import { ICON_TOKENS } from '@/lib/design-tokens';

const InvoicePrintView = dynamic(
  () => import('@/components/invoice-print-view').then((mod) => mod.InvoicePrintView),
  { ssr: false }
);

function getInvoiceStatusBadge(status: SaleInvoice['status']) {
  if (status === 'returned_full') {
    return <Badge variant="danger">مرتجع بالكامل</Badge>;
  }
  if (status === 'returned_partial') {
    return <Badge variant="warning">مرتجع جزئي</Badge>;
  }
  if (status === 'cancelled') {
    return <Badge variant="default">ملغاة</Badge>;
  }
  return <Badge variant="success">مكتملة</Badge>;
}

function getInvoicePaidDisplayAmount(inv: SaleInvoice): number {
  if (inv.paymentMethod === 'pending') {
    return Number(Math.max(0, inv.totalAmount - inv.remainingAmount).toFixed(2));
  }
  return inv.paidAmount;
}

function getPaymentMethodBadge(inv: SaleInvoice, shopWallets: ShopWallet[] = []) {
  if (inv.paymentMethod === 'pending') {
    return inv.remainingAmount > 0 ? (
      <Badge variant="warning">معلقة</Badge>
    ) : (
      <Badge variant="success">محصّلة</Badge>
    );
  }
  const variant =
    inv.paymentMethod === 'cash'
      ? 'success'
      : inv.paymentMethod === 'wallet'
      ? 'accent'
      : inv.paymentMethod === 'instapay'
      ? 'info'
      : 'danger';
  const label =
    inv.paymentMethod === 'cash'
      ? 'كاش'
      : inv.paymentMethod === 'wallet'
      ? inv.walletId
        ? `محفظة · ${resolveWalletName(shopWallets, inv.walletId)}`
        : 'محفظة'
      : inv.paymentMethod === 'instapay'
      ? 'إنستاباي'
      : 'آجل';
  return <Badge variant={variant}>{label}</Badge>;
}

export default function SalesHistoryPage() {
  const {
    products,
    salesInvoices,
    salesReturns,
    ownerName,
    shopName,
    liveExpectedCash,
    features = { preparations: false, returns: true, delivery: false },
    getProductPreparations,
    deliveryOrders = [],
    invoicePayments = [],
    shopWallets = [],
    customers = [],
    addCustomer,
    createSaleReturn,
    cancelSaleInvoice,
    editSaleInvoice,
    createDeliveryOrder,
    collectInvoicePayment,
    can,
    isInitialLoading,
  } = useShop();

  const returnsEnabled = features?.returns !== false;

  const deliveryByInvoiceId = React.useMemo(() => {
    const map = new Map<string, (typeof deliveryOrders)[number]>();
    for (const d of deliveryOrders) {
      map.set(d.invoiceId, d);
    }
    return map;
  }, [deliveryOrders]);

  const activeWallets = React.useMemo(() => getActiveWallets(shopWallets), [shopWallets]);

  const [collectTarget, setCollectTarget] = useState<SaleInvoice | null>(null);
  const [collectMethod, setCollectMethod] = useState<DeliveryCollectMethod>('cash');
  const [collectWalletId, setCollectWalletId] = useState<string | null>(null);
  const [collectAmountInput, setCollectAmountInput] = useState('');
  const [collectNotes, setCollectNotes] = useState('');
  const [collectError, setCollectError] = useState<string | null>(null);
  const [collectSaveState, setCollectSaveState] = useState<SaveButtonState>('idle');
  const collectLockRef = useRef(false);

  const [createDeliveryInvoice, setCreateDeliveryInvoice] = useState<SaleInvoice | null>(null);
  const [delName, setDelName] = useState('');
  const [delPhone, setDelPhone] = useState('');
  const [delAddress, setDelAddress] = useState('');
  const [delNotes, setDelNotes] = useState('');
  const [delKitchenNote, setDelKitchenNote] = useState('');
  const [delPromisedTime, setDelPromisedTime] = useState('');
  const [delPaymentMode, setDelPaymentMode] = useState<DeliveryPaymentMode>('on_delivery');
  const [delDriver, setDelDriver] = useState('');
  const [delError, setDelError] = useState<string | null>(null);
  const [delSaveState, setDelSaveState] = useState<SaveButtonState>('idle');
  const delLockRef = useRef(false);

  const handleOpenCollect = (inv: SaleInvoice) => {
    setCollectTarget(inv);
    setCollectMethod('cash');
    setCollectWalletId(null);
    setCollectAmountInput(String(inv.remainingAmount));
    setCollectNotes('');
    setCollectError(null);
    setCollectSaveState('idle');
  };

  const handleConfirmCollect = async () => {
    if (!collectTarget || collectLockRef.current || typeof collectInvoicePayment !== 'function') return;
    const parsed = parseFloat(collectAmountInput);
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > collectTarget.remainingAmount) {
      setCollectError(
        `أدخل مبلغاً أكبر من صفر ولا يتجاوز المتبقي (${formatCurrency(collectTarget.remainingAmount)}).`
      );
      return;
    }
    if (collectMethod === 'wallet' && activeWallets.length > 0 && !collectWalletId) {
      setCollectError('اختار المحفظة اللي استلمت المبلغ.');
      return;
    }
    collectLockRef.current = true;
    setCollectSaveState('saving');
    setCollectError(null);
    const res = await collectInvoicePayment({
      invoiceId: collectTarget.id,
      amount: parsed,
      method: collectMethod,
      walletId: collectMethod === 'wallet' ? collectWalletId : null,
      notes: collectNotes.trim() || undefined,
    });
    if (!res.ok) {
      setCollectSaveState('idle');
      collectLockRef.current = false;
      setCollectError(res.error || 'تعذر تسجيل التحصيل.');
      return;
    }
    setCollectSaveState('saved');
    setReturnSuccess(`تم تحصيل ${formatCurrency(parsed)} من الفاتورة ${collectTarget.invoiceNumber}.`);
    setTimeout(() => {
      setCollectSaveState('idle');
      collectLockRef.current = false;
      setCollectTarget(null);
    }, 300);
  };

  const handleOpenCreateDelivery = (inv: SaleInvoice) => {
    const existingCust = inv.customerId ? customers.find((c) => c.id === inv.customerId) : null;
    setCreateDeliveryInvoice(inv);
    setDelName(existingCust?.name || (inv.customerName !== 'عميل نقدي' ? inv.customerName : ''));
    setDelPhone(existingCust?.phone || '');
    setDelAddress('');
    setDelNotes('');
    setDelKitchenNote('');
    setDelPromisedTime('');
    setDelPaymentMode(inv.remainingAmount > 0 ? 'on_delivery' : 'now');
    setDelDriver('');
    setDelError(null);
    setDelSaveState('idle');
  };

  const handleConfirmCreateDelivery = async () => {
    if (!createDeliveryInvoice || delLockRef.current || typeof createDeliveryOrder !== 'function') return;
    const check = validateDeliveryOrderInput({
      name: delName,
      phone: delPhone,
      address: delAddress,
      paymentMode: delPaymentMode,
    });
    if (!check.ok || !check.normalized) {
      setDelError(check.error || 'بيانات طلب الدليفري غير صالحة.');
      return;
    }
    delLockRef.current = true;
    setDelSaveState('saving');
    setDelError(null);

    let customerId = createDeliveryInvoice.customerId || '';
    if (!customerId) {
      const existingCust = findDuplicatePhone(check.normalized.phone, customers);
      if (existingCust) {
        customerId = existingCust.id;
      } else if (typeof addCustomer === 'function') {
        const custRes = await addCustomer({
          name: check.normalized.name,
          phone: check.normalized.phone,
          creditLimit: 0,
          notes: check.normalized.address,
        });
        if (!custRes.ok || !custRes.customer) {
          setDelSaveState('idle');
          delLockRef.current = false;
          setDelError(custRes.error || 'تعذر تسجيل عميل طلب الدليفري.');
          return;
        }
        customerId = custRes.customer.id;
      }
    }

    const res = await createDeliveryOrder({
      invoiceId: createDeliveryInvoice.id,
      customerId,
      name: check.normalized.name,
      phone: check.normalized.phone,
      address: check.normalized.address,
      notes: delNotes,
      kitchenNote: delKitchenNote,
      promisedTime: delPromisedTime,
      paymentMode: check.normalized.paymentMode,
      driverName: delDriver,
    });
    if (!res.ok) {
      setDelSaveState('idle');
      delLockRef.current = false;
      setDelError(res.error || 'تعذر إنشاء طلب الدليفري.');
      return;
    }
    setDelSaveState('saved');
    setReturnSuccess(`تم إنشاء طلب دليفري للفاتورة ${createDeliveryInvoice.invoiceNumber}.`);
    setTimeout(() => {
      setDelSaveState('idle');
      delLockRef.current = false;
      setCreateDeliveryInvoice(null);
    }, 300);
  };

  const getProductUnit = (productId: string) =>
    products.find((p) => p.id === productId)?.unit?.trim() || 'قطعة';

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null);
  const [printInvoice, setPrintInvoice] = useState<SaleInvoice | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    const invParam = sp.get('invoiceId');
    const retParam = sp.get('returnId');
    if (invParam && salesInvoices.some((inv) => inv.id === invParam)) {
      setSelectedInvoiceId(invParam);
    } else if (retParam) {
      const foundRet = salesReturns.find((r) => r.id === retParam);
      if (foundRet?.invoiceId) {
        setSelectedInvoiceId(foundRet.invoiceId);
      }
    }
  }, [salesInvoices, salesReturns]);

  const [isReturnModalOpen, setIsReturnModalOpen] = useState(false);
  const [returnSaveState, setReturnSaveState] = useState<SaveButtonState>('idle');
  const returnLockRef = useRef(false);
  const [returnError, setReturnError] = useState<string | null>(null);
  const [returnSuccess, setReturnSuccess] = useState<string | null>(null);
  const [returnItem, setReturnItem] = useState<{
    invoiceId: string;
    invoiceItemId: string;
    productId: string;
    productName: string;
    soldQty: number;
    alreadyReturnedQty: number;
    remainingQty: number;
    unitPrice: number;
    quantityInput: string;
    isSellable: boolean;
    reason: string;
    refundMethod: 'cash' | 'wallet' | 'instapay' | 'credit';
  } | null>(null);

  const [isCancelModalOpen, setIsCancelModalOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelSaveState, setCancelSaveState] = useState<SaveButtonState>('idle');
  const cancelLockRef = useRef(false);

  interface EditDraftLine {
    key: string;
    id?: string | null;
    productId: string;
    productName: string;
    preparationId?: string | null;
    preparationName?: string | null;
    unitCost: number;
    discount: number;
    quantityInput: string;
    unitPriceInput: string;
  }

  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editLines, setEditLines] = useState<EditDraftLine[]>([]);
  const [editReason, setEditReason] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [editSaveState, setEditSaveState] = useState<SaveButtonState>('idle');
  const editLockRef = useRef(false);
  const [addLineProductId, setAddLineProductId] = useState('');
  const [addLinePrepId, setAddLinePrepId] = useState('');
  const [addLineQtyInput, setAddLineQtyInput] = useState('1');
  const [addLinePriceInput, setAddLinePriceInput] = useState('');

  const selectedInvoice = selectedInvoiceId
    ? salesInvoices.find((inv) => inv.id === selectedInvoiceId) || null
    : null;

  const trimmedCancelReason = cancelReason.trim();
  const isCancelReasonValid = trimmedCancelReason.length >= 10;

  const trimmedEditReason = editReason.trim();
  const isEditReasonValid = trimmedEditReason.length >= 10;

  const selectedAddProduct = addLineProductId
    ? products.find((p) => p.id === addLineProductId) || null
    : null;
  const addProductPreps =
    selectedAddProduct && features?.preparations && typeof getProductPreparations === 'function'
      ? getProductPreparations(selectedAddProduct)
      : [];

  const handleOpenEdit = () => {
    if (!selectedInvoice) return;
    setEditLines(
      selectedInvoice.items.map((item) => ({
        key: item.id,
        id: item.id,
        productId: item.productId,
        productName: item.productName,
        preparationId: item.preparationId ?? null,
        preparationName: item.preparationName ?? null,
        unitCost: item.unitCost,
        discount: item.discount || 0,
        quantityInput: String(item.quantity),
        unitPriceInput: String(item.unitPrice),
      }))
    );
    setEditReason('');
    setEditError(null);
    setEditSaveState('idle');
    setAddLineProductId('');
    setAddLinePrepId('');
    setAddLineQtyInput('1');
    setAddLinePriceInput('');
    setIsEditModalOpen(true);
  };

  const handleSelectAddProduct = (prodId: string) => {
    setAddLineProductId(prodId);
    setAddLinePrepId('');
    const found = products.find((p) => p.id === prodId);
    setAddLinePriceInput(found ? String(found.salePrice) : '');
  };

  const handleSelectAddPrep = (prepId: string) => {
    setAddLinePrepId(prepId);
    if (!selectedAddProduct) return;
    if (!prepId) {
      setAddLinePriceInput(String(selectedAddProduct.salePrice));
      return;
    }
    const foundPrep = addProductPreps.find((pr) => pr.id === prepId);
    const nextPrice = Number(
      (selectedAddProduct.salePrice + (foundPrep?.priceDelta || 0)).toFixed(2)
    );
    setAddLinePriceInput(String(nextPrice));
  };

  const handleAddDraftLine = () => {
    if (!selectedAddProduct) return;
    const qty = parseFloat(addLineQtyInput);
    const price = parseFloat(addLinePriceInput);
    if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price <= 0) {
      setEditError('يرجى إدخال كمية وسعر وحدة أكبر من صفر لإضافة الصنف.');
      return;
    }
    const chosenPrep = addLinePrepId
      ? addProductPreps.find((pr) => pr.id === addLinePrepId) || null
      : null;
    setEditError(null);
    setEditLines((prev) => [
      ...prev,
      {
        key: `new-${Date.now()}-${prev.length}`,
        id: null,
        productId: selectedAddProduct.id,
        productName: selectedAddProduct.name,
        preparationId: chosenPrep?.id ?? null,
        preparationName: chosenPrep?.name ?? null,
        unitCost: Number((selectedAddProduct.costPrice + (selectedAddProduct.extraCost || 0)).toFixed(2)),
        discount: 0,
        quantityInput: String(qty),
        unitPriceInput: String(price),
      },
    ]);
    setAddLineProductId('');
    setAddLinePrepId('');
    setAddLineQtyInput('1');
    setAddLinePriceInput('');
  };

  const editLinesValid =
    editLines.length > 0 &&
    editLines.every((l) => {
      const q = parseFloat(l.quantityInput);
      const pr = parseFloat(l.unitPriceInput);
      return Number.isFinite(q) && q > 0 && Number.isFinite(pr) && pr > 0;
    });

  const editPreviewTotals = selectedInvoice
    ? calculateInvoiceTotals(
        editLines.map((l) => ({
          quantity: Math.max(0, parseFloat(l.quantityInput) || 0),
          unitCost: l.unitCost,
          unitPrice: Math.max(0, parseFloat(l.unitPriceInput) || 0),
          discount: l.discount,
        })),
        selectedInvoice.discount || 0,
        selectedInvoice.paidAmount || 0
      )
    : null;

  const editOverpaidAmount =
    selectedInvoice && editPreviewTotals
      ? Number(Math.max(0, selectedInvoice.paidAmount - editPreviewTotals.totalAmount).toFixed(2))
      : 0;

  const handleConfirmEdit = async () => {
    if (!selectedInvoice || editLockRef.current) return;
    if (!isEditReasonValid) {
      setEditError('يرجى كتابة سبب واضح لتعديل الفاتورة (10 أحرف على الأقل).');
      return;
    }
    if (!editLinesValid) {
      setEditError('يجب أن تحتوي الفاتورة على بند واحد على الأقل بكمية وسعر أكبر من صفر.');
      return;
    }
    editLockRef.current = true;
    setEditSaveState('saving');
    setEditError(null);
    const res = await editSaleInvoice(
      selectedInvoice.id,
      trimmedEditReason,
      editLines.map((l) => ({
        id: l.id ?? null,
        productId: l.productId,
        quantity: parseFloat(l.quantityInput),
        unitPrice: parseFloat(l.unitPriceInput),
        preparationId: l.preparationId ?? null,
      }))
    );
    if (!res.ok) {
      setEditSaveState('idle');
      editLockRef.current = false;
      setEditError(res.error || 'تعذر تعديل الفاتورة، يرجى المحاولة مرة أخرى.');
      return;
    }
    setEditSaveState('saved');
    const overpaidNote =
      res.overpaidAmount && res.overpaidAmount > 0
        ? ` (فارق مدفوع بالزيادة يُسترد للعميل: ${formatCurrency(res.overpaidAmount)})`
        : '';
    setReturnSuccess(`تم تعديل الفاتورة ${selectedInvoice.invoiceNumber} بنجاح.${overpaidNote}`);
    setTimeout(() => {
      setEditSaveState('idle');
      editLockRef.current = false;
      setIsEditModalOpen(false);
      setEditReason('');
    }, 350);
  };

  const handleOpenCancel = () => {
    setCancelReason('');
    setCancelError(null);
    setCancelSaveState('idle');
    setIsCancelModalOpen(true);
  };

  const handleConfirmCancel = async () => {
    if (!selectedInvoice || cancelLockRef.current) return;
    if (!isCancelReasonValid) {
      setCancelError('يرجى كتابة سبب واضح لإلغاء الفاتورة (10 أحرف على الأقل).');
      return;
    }
    cancelLockRef.current = true;
    setCancelSaveState('saving');
    setCancelError(null);
    const res = await cancelSaleInvoice(selectedInvoice.id, trimmedCancelReason);
    if (!res.ok) {
      setCancelSaveState('idle');
      cancelLockRef.current = false;
      setCancelError(res.error || 'تعذر إلغاء الفاتورة، يرجى المحاولة مرة أخرى.');
      return;
    }
    setCancelSaveState('saved');
    setReturnSuccess(`تم إلغاء الفاتورة ${selectedInvoice.invoiceNumber} بنجاح.`);
    setTimeout(() => {
      setCancelSaveState('idle');
      cancelLockRef.current = false;
      setIsCancelModalOpen(false);
      setCancelReason('');
    }, 350);
  };

  const filteredInvoices = salesInvoices.filter((inv) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      inv.invoiceNumber.toLowerCase().includes(q) ||
      inv.customerName.toLowerCase().includes(q) ||
      inv.paymentMethod.toLowerCase().includes(q) ||
      (inv.paymentMethod === 'pending' &&
        (inv.remainingAmount > 0
          ? 'معلقة'.includes(q)
          : 'محصّلة'.includes(q) || 'محصلة'.includes(q)))
    );
  });

  const handleOpenReturn = (inv: SaleInvoice, item: SaleInvoiceItem) => {
    if (!returnsEnabled) return;
    const lineState = calculateReturnableLineState(item.quantity, item.returnedQuantity || 0);
    setReturnError(null);
    setReturnItem({
      invoiceId: inv.id,
      invoiceItemId: item.id,
      productId: item.productId,
      productName: item.productName,
      soldQty: lineState.soldQuantity,
      alreadyReturnedQty: lineState.returnedQuantity,
      remainingQty: lineState.remainingReturnableQuantity,
      unitPrice: item.unitPrice,
      quantityInput: lineState.remainingReturnableQuantity >= 1 ? '1' : String(lineState.remainingReturnableQuantity),
      isSellable: true,
      reason: 'طلب العميل إرجاع الصنف',
      refundMethod: inv.remainingAmount > 0 && inv.customerId ? 'credit' : 'cash',
    });
    setIsReturnModalOpen(true);
  };

  const parsedReturnQty = returnItem ? parseFloat(returnItem.quantityInput) || 0 : 0;
  const projectedRefundAmount = returnItem
    ? Number((Math.max(0, parsedReturnQty) * returnItem.unitPrice).toFixed(2))
    : 0;
  const cashReturnImpact =
    returnItem && returnItem.refundMethod === 'cash'
      ? checkNegativeExpectedCashImpact({
          currentExpectedCash: liveExpectedCash,
          cashOutflow: projectedRefundAmount,
        })
      : null;
  const liveReturnValidation = returnItem
    ? validateSaleReturnRequest({
        soldQuantity: returnItem.soldQty,
        alreadyReturnedQuantity: returnItem.alreadyReturnedQty,
        requestedQuantity: parsedReturnQty,
      })
    : { valid: false, error: '' };

  const handleConfirmReturn = async () => {
    if (!returnItem || returnLockRef.current) return;
    setReturnError(null);

    const check = validateSaleReturnRequest({
      soldQuantity: returnItem.soldQty,
      alreadyReturnedQuantity: returnItem.alreadyReturnedQty,
      requestedQuantity: parsedReturnQty,
    });
    if (!check.valid) {
      setReturnError(check.error || 'الكمية غير صالحة');
      return;
    }

    const refundAmount = Number((parsedReturnQty * returnItem.unitPrice).toFixed(2));
    if (returnItem.refundMethod === 'cash') {
      const impact = checkNegativeExpectedCashImpact({
        currentExpectedCash: liveExpectedCash,
        cashOutflow: refundAmount,
      });
      if (impact.willBeNegative && impact.warningMessage) {
        const confirmed =
          typeof window === 'undefined' || window.confirm(impact.warningMessage);
        if (!confirmed) {
          return;
        }
      }
    }
    returnLockRef.current = true;
    setReturnSaveState('saving');
    const res = await createSaleReturn({
      invoiceId: returnItem.invoiceId,
      invoiceItemId: returnItem.invoiceItemId,
      productId: returnItem.productId,
      quantity: parsedReturnQty,
      refundAmount,
      refundMethod: returnItem.refundMethod,
      isSellable: returnItem.isSellable,
      reason: returnItem.reason,
    });

    if (!res.ok) {
      setReturnSaveState('idle');
      returnLockRef.current = false;
      setReturnError(res.error || 'تعذر تنفيذ المرتجع، يرجى المحاولة مرة أخرى');
      return;
    }

    setReturnSaveState('saved');
    setReturnSuccess(`تم تسجيل مرتجع ${parsedReturnQty} من "${returnItem.productName}" بقيمة ${formatCurrency(refundAmount)} بنجاح.`);
    setTimeout(() => {
      setReturnSaveState('idle');
      returnLockRef.current = false;
      setIsReturnModalOpen(false);
      setReturnItem(null);
    }, 450);
  };

  const selectedInvoiceReturns = selectedInvoice
    ? salesReturns.filter((r) => r.invoiceId === selectedInvoice.id)
    : [];

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-line">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-ink-strong flex items-center gap-2">
            <ScrollText strokeWidth={ICON_TOKENS.strokeWidth} className="w-6 h-6 text-truffle dark:text-flame" />
            <span>{returnsEnabled ? 'سجل فواتير المبيعات والمرتجع' : 'سجل فواتير المبيعات'}</span>
          </h1>
          <p className="text-xs text-ink-muted">
            {returnsEnabled
              ? `${shopName} • متابعة كاملة للفواتير، الكميات المرتجعة والمتبقية، وسجل المرتجعات`
              : `${shopName} • متابعة كاملة للفواتير وتفاصيلها`}
          </p>
        </div>

        <Link href="/sales/new">
          <Button variant="primary" size="md">
            <Plus strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
            <span>فاتورة جديدة (POS)</span>
          </Button>
        </Link>
      </div>

      {returnSuccess && (
        <div className="p-3.5 bg-success-bg border border-success-border rounded-2xl text-success text-xs font-bold flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <CheckCircle2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-success shrink-0" />
            <span>{returnSuccess}</span>
          </span>
          <button type="button" onClick={() => setReturnSuccess(null)} className="text-success hover:underline">
            إخفاء
          </button>
        </div>
      )}

      <div className="relative">
        <Search strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-ink-muted absolute right-3.5 top-3" />
        <input
          type="text"
          placeholder="ابحث برقم الفاتورة أو اسم العميل..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="w-full h-11 pr-11 pl-4 rounded-xl border border-line bg-surface text-ink-strong placeholder:text-ink-muted text-sm focus:border-flame focus:outline-none focus:ring-2 focus:ring-flame/25"
        />
      </div>

      <Card>
        <CardContent className="p-0">
          {isInitialLoading && salesInvoices.length === 0 ? (
            <div className="p-4">
              <TableSkeletonRows columns={9} rows={4} />
            </div>
          ) : filteredInvoices.length === 0 ? (
            <div className="p-12 text-center text-ink-muted text-sm">
              لا توجد فواتير مبيعات مطابقة للبحث.
            </div>
          ) : (
            <>
              {/* عرض البطاقات المتراصة للموبايل لإظهار الحالة والتفاصيل كاملة دون قص */}
              <div className="md:hidden divide-y divide-divider">
                {filteredInvoices.map((inv) => (
                  <div key={inv.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-mono font-black text-sm text-ink-strong dark:text-flame">
                          {inv.invoiceNumber}
                        </p>
                        <p className="text-xs font-bold text-ink mt-0.5 truncate">{inv.customerName}</p>
                        <p className="text-[11px] text-ink-muted mt-0.5">
                          {formatArabicDateTime(inv.createdAt)}
                          {inv.createdByName ? ` • ${inv.createdByName}` : ''}
                        </p>
                      </div>
                      <div className="flex flex-col items-end gap-1.5 shrink-0">
                        {getInvoiceStatusBadge(inv.status)}
                        {deliveryByInvoiceId.has(inv.id) && (
                          <>
                            <Badge variant="info" className="text-[10px]">دليفري</Badge>
                            {inv.paymentMethod !== 'pending' &&
                              inv.remainingAmount > 0 &&
                              inv.status !== 'cancelled' && (
                                <Badge variant="warning" className="text-[10px]">معلقة</Badge>
                              )}
                          </>
                        )}
                        {getPaymentMethodBadge(inv, shopWallets)}
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2 p-2.5 rounded-xl bg-surface-alt border border-divider text-xs">
                      <div>
                        <span className="text-ink-muted block text-[11px]">الإجمالي</span>
                        <span className="font-mono font-black text-ink-kpi">{formatCurrency(inv.totalAmount)}</span>
                      </div>
                      <div>
                        <span className="text-ink-muted block text-[11px]">المدفوع</span>
                        <span className="font-mono font-black text-success">
                          {formatCurrency(getInvoicePaidDisplayAmount(inv))}
                        </span>
                      </div>
                      <div>
                        <span className="text-ink-muted block text-[11px]">
                          {inv.paymentMethod === 'pending' ? 'المتبقي' : 'المتبقي (دين)'}
                        </span>
                        {inv.remainingAmount > 0 ? (
                          <span className="font-mono font-black text-danger-text">{formatCurrency(inv.remainingAmount)}</span>
                        ) : (
                          <span className="font-bold text-success">خالص</span>
                        )}
                      </div>
                      {can('finance.view_cost_profit') && (() => {
                        const profitInfo = computeNetInvoiceGrossProfit(inv, salesReturns);
                        return (
                          <div className="col-span-3 pt-1 border-t border-divider flex items-center justify-between gap-2">
                            <span className="text-ink-muted text-[11px]">مجمل الربح</span>
                            <div className="text-left">
                              <span
                                className={`font-mono font-black ${
                                  profitInfo.netGrossProfit < 0
                                    ? 'text-danger-text'
                                    : profitInfo.netGrossProfit === 0
                                    ? 'text-ink-muted'
                                    : 'text-success'
                                }`}
                              >
                                {formatCurrency(profitInfo.netGrossProfit)}
                              </span>
                              {profitInfo.hasReturns && (
                                <span className="block text-[10px] text-ink-muted font-mono">
                                  قبل المرتجع: {formatCurrency(profitInfo.originalGrossProfit)}
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })()}
                    </div>

                    <div className="flex items-center justify-end gap-2">
                      {(inv.paymentMethod === 'pending' || deliveryByInvoiceId.has(inv.id)) &&
                        inv.remainingAmount > 0 &&
                        inv.status !== 'cancelled' &&
                        can('customers.collect_payment') && (
                          <Button
                            variant="primary"
                            size="sm"
                            onClick={() => handleOpenCollect(inv)}
                            className="text-xs gap-1"
                          >
                            <Banknote strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                            <span>تحصيل</span>
                          </Button>
                        )}
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setPrintInvoice(inv)}
                        className="text-xs gap-1"
                      >
                        <Printer strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                        <span>طباعة</span>
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setSelectedInvoiceId(inv.id)}
                        className="text-xs font-bold"
                      >
                        {returnsEnabled ? 'التفاصيل والمرتجع' : 'التفاصيل'}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>

              {/* جدول الديسكتوب */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-right text-xs sm:text-sm">
                  <thead className="bg-surface-alt text-ink font-bold border-b border-line">
                    <tr>
                      <th className="p-3 sm:p-4">رقم الفاتورة</th>
                      <th className="p-3 sm:p-4">العميل</th>
                      <th className="p-3 sm:p-4">الحالة</th>
                      <th className="p-3 sm:p-4">طريقة الدفع</th>
                      <th className="p-3 sm:p-4">الإجمالي</th>
                      <th className="p-3 sm:p-4">المدفوع</th>
                      {can('finance.view_cost_profit') && <th className="p-3 sm:p-4">مجمل الربح</th>}
                      <th className="p-3 sm:p-4">المتبقي (دين)</th>
                      <th className="p-3 sm:p-4 text-center">إجراءات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-divider">
                    {filteredInvoices.map((inv) => (
                      <tr key={inv.id} className="hover:bg-surface-alt/60 transition-colors">
                        <td className="p-3 sm:p-4 font-mono font-bold text-danger-text dark:text-flame">
                          {inv.invoiceNumber}
                          <p className="text-[10px] text-ink-muted font-normal">
                            {formatArabicDateTime(inv.createdAt)}
                            {inv.createdByName ? ` • ${inv.createdByName}` : ''}
                          </p>
                        </td>
                        <td className="p-3 sm:p-4 font-bold text-ink-strong">{inv.customerName}</td>
                        <td className="p-3 sm:p-4">
                          <div className="flex flex-wrap items-center gap-1">
                            {getInvoiceStatusBadge(inv.status)}
                            {deliveryByInvoiceId.has(inv.id) && (
                              <>
                                <Badge variant="info" className="text-[10px]">دليفري</Badge>
                                {inv.paymentMethod !== 'pending' &&
                                  inv.remainingAmount > 0 &&
                                  inv.status !== 'cancelled' && (
                                    <Badge variant="warning" className="text-[10px]">معلقة</Badge>
                                  )}
                              </>
                            )}
                          </div>
                        </td>
                        <td className="p-3 sm:p-4">{getPaymentMethodBadge(inv, shopWallets)}</td>
                        <td className="p-3 sm:p-4 font-black text-ink-kpi">
                          {formatCurrency(inv.totalAmount)}
                        </td>
                        <td className="p-3 sm:p-4 font-mono font-bold text-success">
                          {formatCurrency(getInvoicePaidDisplayAmount(inv))}
                        </td>
                        {can('finance.view_cost_profit') && (() => {
                          const profitInfo = computeNetInvoiceGrossProfit(inv, salesReturns);
                          return (
                            <td className="p-3 sm:p-4 font-black">
                              <span
                                className={`font-mono ${
                                  profitInfo.netGrossProfit < 0
                                    ? 'text-danger-text'
                                    : profitInfo.netGrossProfit === 0
                                    ? 'text-ink-muted'
                                    : 'text-success'
                                }`}
                              >
                                {formatCurrency(profitInfo.netGrossProfit)}
                              </span>
                              {profitInfo.hasReturns && (
                                <span className="block text-[10px] font-normal text-ink-muted font-mono">
                                  قبل المرتجع: {formatCurrency(profitInfo.originalGrossProfit)}
                                </span>
                              )}
                            </td>
                          );
                        })()}
                        <td className="p-3 sm:p-4 font-bold">
                          {inv.remainingAmount > 0 ? (
                            <span className="text-danger-text">{formatCurrency(inv.remainingAmount)}</span>
                          ) : (
                            <span className="text-success">خالص</span>
                          )}
                        </td>
                        <td className="p-3 sm:p-4 text-center">
                          <div className="flex items-center justify-center gap-1.5">
                            {(inv.paymentMethod === 'pending' || deliveryByInvoiceId.has(inv.id)) &&
                              inv.remainingAmount > 0 &&
                              inv.status !== 'cancelled' &&
                              can('customers.collect_payment') && (
                                <Button
                                  variant="primary"
                                  size="sm"
                                  onClick={() => handleOpenCollect(inv)}
                                  className="text-xs gap-1"
                                >
                                  <Banknote strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                                  <span>تحصيل</span>
                                </Button>
                              )}
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => setPrintInvoice(inv)}
                              title="طباعة إيصال الفاتورة"
                            >
                              <Printer strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setSelectedInvoiceId(inv.id)}
                              className="text-xs text-danger-text dark:text-flame font-bold"
                            >
                              {returnsEnabled ? 'التفاصيل والمرتجع' : 'التفاصيل'}
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* نافذة تفاصيل الفاتورة وبنودها وسجل المرتجعات */}
      {selectedInvoice && (
        <Dialog
          isOpen={true}
          onClose={() => setSelectedInvoiceId(null)}
          title={`${shopName} - تفاصيل فاتورة بيع ${selectedInvoice.invoiceNumber}`}
          maxWidth="2xl"
        >
          <div className="space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 bg-surface-alt border border-line p-3.5 rounded-xl text-xs">
              <div>
                <span className="text-ink-muted block">الحالة:</span>
                <div className="mt-1">{getInvoiceStatusBadge(selectedInvoice.status)}</div>
              </div>
              <div>
                <span className="text-ink-muted block">العميل:</span>
                <p className="font-bold text-ink-strong mt-0.5">{selectedInvoice.customerName}</p>
              </div>
              <div>
                <span className="text-ink-muted block">الإجمالي:</span>
                <p className="font-bold text-truffle dark:text-flame mt-0.5">{formatCurrency(selectedInvoice.totalAmount)}</p>
              </div>
              <div>
                <span className="text-ink-muted block">المدفوع:</span>
                <p className="font-bold font-mono text-success mt-0.5">
                  {formatCurrency(getInvoicePaidDisplayAmount(selectedInvoice))}
                </p>
              </div>
              {can('finance.view_cost_profit') && (() => {
                const detailProfit = computeNetInvoiceGrossProfit(selectedInvoice, salesReturns);
                return (
                  <div>
                    <span className="text-ink-muted block">صافي مجمل الربح:</span>
                    <p
                      className={`font-bold font-mono mt-0.5 ${
                        detailProfit.netGrossProfit < 0
                          ? 'text-danger-text'
                          : detailProfit.netGrossProfit === 0
                          ? 'text-ink-muted'
                          : 'text-success'
                      }`}
                    >
                      {formatCurrency(detailProfit.netGrossProfit)}
                    </p>
                  </div>
                );
              })()}
              <div>
                <span className="text-ink-muted block">
                  {selectedInvoice.paymentMethod === 'pending' ? 'المتبقي (عند التسليم):' : 'المتبقي (آجل):'}
                </span>
                <p className={`font-bold mt-0.5 ${selectedInvoice.remainingAmount > 0 ? 'text-danger-text' : 'text-success'}`}>
                  {selectedInvoice.remainingAmount > 0 ? formatCurrency(selectedInvoice.remainingAmount) : 'خالص'}
                </p>
              </div>
              <div>
                <span className="text-ink-muted block">التاريخ:</span>
                <p className="font-medium text-ink mt-0.5">{formatArabicDateTime(selectedInvoice.createdAt)}</p>
              </div>
              <div>
                <span className="text-ink-muted block">طريقة الدفع:</span>
                <p className="font-bold text-ink-strong mt-0.5">
                  {selectedInvoice.paymentMethod === 'pending'
                    ? selectedInvoice.remainingAmount > 0
                      ? 'معلقة'
                      : 'محصّلة'
                    : selectedInvoice.paymentMethod === 'cash'
                    ? 'كاش'
                    : selectedInvoice.paymentMethod === 'wallet'
                    ? selectedInvoice.walletId
                      ? `محفظة · ${resolveWalletName(shopWallets, selectedInvoice.walletId)}`
                      : 'محفظة'
                    : selectedInvoice.paymentMethod === 'instapay'
                    ? 'إنستاباي'
                    : 'آجل'}
                </p>
              </div>
            </div>
            {(() => {
              const relatedCollections = invoicePayments.filter(
                (ip) => ip.invoiceId === selectedInvoice.id
              );
              if (relatedCollections.length === 0) return null;
              return (
                <div className="p-3 rounded-xl bg-surface-alt border border-line text-xs space-y-1.5">
                  <p className="font-bold text-ink-strong">تحصيلات مسجّلة على الفاتورة:</p>
                  {relatedCollections.map((ip) => (
                    <div key={ip.id} className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-ink">
                        {ip.method === 'wallet'
                          ? `محفظة · ${resolveWalletName(shopWallets, ip.walletId)}`
                          : DELIVERY_PAYMENT_METHOD_LABELS[ip.method]}
                      </span>
                      <span className="font-mono font-bold text-success">
                        {formatCurrency(ip.amount)}
                      </span>
                    </div>
                  ))}
                </div>
              );
            })()}

            <div>
              <h4 className="text-xs font-bold text-ink mb-2">
                {returnsEnabled ? 'بنود الفاتورة وحالة الإرجاع:' : 'بنود الفاتورة:'}
              </h4>
              <div className="border border-line rounded-xl overflow-hidden divide-y divide-divider">
                {selectedInvoice.items.map((item) => {
                  const lineState = calculateReturnableLineState(item.quantity, item.returnedQuantity || 0);
                  return (
                    <div key={item.id} className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-surface">
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="text-xs font-bold text-ink-strong">{item.productName}</p>
                          {item.preparationName && (
                            <Badge variant="info" className="text-[10px]">
                              {item.preparationName}
                            </Badge>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 mt-1 text-[11px]">
                          <span className="px-2 py-0.5 rounded bg-surface-alt border border-line text-ink font-bold">
                            {returnsEnabled ? `المباع: ${lineState.soldQuantity}` : `الكمية: ${lineState.soldQuantity}`}
                          </span>
                          {returnsEnabled && (
                            <>
                              <span className="px-2 py-0.5 rounded bg-warning-bg text-warning font-bold">
                                المرتجع حتى الآن: {lineState.returnedQuantity}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded font-bold ${
                                  lineState.isFullyReturned
                                    ? 'bg-danger-bg text-danger-text'
                                    : 'bg-success-bg text-success'
                                }`}
                              >
                                المتبقي للإرجاع: {lineState.remainingReturnableQuantity}
                              </span>
                            </>
                          )}
                          <span className="text-ink-muted">
                            × {formatCurrency(item.unitPrice)}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center justify-between sm:justify-end gap-2">
                        <span className="text-xs font-black text-ink-strong">{formatCurrency(item.lineTotal)}</span>
                        {returnsEnabled ? (
                          lineState.isFullyReturned ? (
                            <Badge variant="danger" className="text-[10px]">
                              تم إرجاع الكمية بالكامل
                            </Badge>
                          ) : can('sales.process_return') && selectedInvoice.status !== 'cancelled' ? (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => handleOpenReturn(selectedInvoice, item)}
                              className="text-xs text-danger-text border-danger-border hover:bg-danger-bg"
                            >
                              <RotateCcw strokeWidth={ICON_TOKENS.strokeWidth} className="w-3 h-3 ml-1" />
                              <span>إرجاع</span>
                            </Button>
                          ) : null
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {returnsEnabled && (
              <div>
                <h4 className="text-xs font-bold text-ink mb-2 flex items-center gap-1.5">
                  <History strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-danger-text" />
                  <span>سجل المرتجعات على هذه الفاتورة ({selectedInvoiceReturns.length})</span>
                </h4>
                {selectedInvoiceReturns.length === 0 ? (
                  <div className="p-4 rounded-xl bg-surface-alt border border-line text-center text-xs text-ink-muted">
                    لم تتم أي عمليات مرتجع على هذه الفاتورة حتى الآن.
                  </div>
                ) : (
                  <div className="border border-danger-border rounded-xl overflow-hidden divide-y divide-danger-border/50 bg-danger-bg/35">
                    {selectedInvoiceReturns.map((ret) => (
                      <div key={ret.id} className="p-3 text-xs space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-bold text-ink-strong">
                            {ret.items.map((ri) => {
                              const matchedLine = selectedInvoice.items.find((it) => it.id === ri.invoiceItemId);
                              const prepSuffix = matchedLine?.preparationName ? ` [${matchedLine.preparationName}]` : '';
                              return `${ri.productName}${prepSuffix} (${ri.quantity} ${getProductUnit(ri.productId)} - ${ri.condition === 'sellable' ? 'سليم' : 'تالف'})`;
                            }).join('، ')}
                          </span>
                          <span className="font-mono font-black text-danger-text">
                            استرداد: {formatCurrency(ret.refundAmount)}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-muted">
                          <span>
                            التاريخ: {formatArabicDateTime(ret.createdAt)} | بواسطة: <strong className="text-ink-strong">{ret.createdByName || ownerName}</strong>
                          </span>
                          <span>
                            الطريقة:{' '}
                            {ret.refundMethod === 'cash'
                              ? 'كاش من الدرج'
                              : ret.refundMethod === 'wallet'
                              ? 'محفظة'
                              : ret.refundMethod === 'instapay'
                              ? 'إنستاباي'
                              : 'خصم من دين العميل'}
                          </span>
                        </div>
                        {ret.reason && (
                          <p className="text-[11px] text-ink">السبب: {ret.reason}</p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {selectedInvoice.status !== 'cancelled' &&
              (can('sales.edit') ||
                can('sales.cancel') ||
                (features?.delivery && can('pos.create') && !deliveryByInvoiceId.has(selectedInvoice.id)) ||
                ((selectedInvoice.paymentMethod === 'pending' ||
                  deliveryByInvoiceId.has(selectedInvoice.id)) &&
                  selectedInvoice.remainingAmount > 0 &&
                  can('customers.collect_payment'))) && (
              <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-divider">
                {(selectedInvoice.paymentMethod === 'pending' ||
                  deliveryByInvoiceId.has(selectedInvoice.id)) &&
                  selectedInvoice.remainingAmount > 0 &&
                  can('customers.collect_payment') && (
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      onClick={() => handleOpenCollect(selectedInvoice)}
                      className="text-xs font-bold gap-1.5"
                    >
                      <Banknote strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                      <span>تحصيل</span>
                    </Button>
                  )}
                {features?.delivery &&
                  can('pos.create') &&
                  !deliveryByInvoiceId.has(selectedInvoice.id) && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => handleOpenCreateDelivery(selectedInvoice)}
                      className="text-xs font-bold gap-1.5"
                    >
                      <Bike strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                      <span>إنشاء طلب دليفري</span>
                    </Button>
                  )}
                {can('sales.edit') && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleOpenEdit}
                    className="text-xs font-bold gap-1.5"
                  >
                    <Edit strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                    <span>تعديل الفاتورة</span>
                  </Button>
                )}
                {can('sales.cancel') && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleOpenCancel}
                    className="text-xs font-bold text-danger-text border-danger-border hover:bg-danger-bg gap-1.5"
                  >
                    <XCircle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                    <span>إلغاء الفاتورة</span>
                  </Button>
                )}
              </div>
            )}
          </div>
        </Dialog>
      )}

      {/* حوار تحصيل فاتورة دليفري */}
      {collectTarget && (
        <Dialog
          isOpen={true}
          onClose={() => {
            if (collectSaveState !== 'saving') setCollectTarget(null);
          }}
          title={`تحصيل الفاتورة #${collectTarget.invoiceNumber}`}
          maxWidth="sm"
          isDirty={false}
        >
          <div className="space-y-4">
            <div className="p-3 rounded-xl bg-surface-alt border border-line text-xs flex justify-between">
              <span className="text-ink-muted">المتبقي على الفاتورة:</span>
              <strong className="font-mono text-danger-text">
                {formatCurrency(collectTarget.remainingAmount)}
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
                    onClick={() => {
                      setCollectMethod(m);
                      if (m !== 'wallet') setCollectWalletId(null);
                      setCollectError(null);
                    }}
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
              {collectMethod === 'wallet' && activeWallets.length > 0 && (
                <div className="space-y-1.5 pt-2" data-sales-collect-wallet-picker="true">
                  <span className="text-xs font-bold text-ink block">المحفظة المستلمة</span>
                  <div className="flex flex-wrap gap-1.5">
                    {activeWallets.map((w) => (
                      <button
                        key={w.id}
                        type="button"
                        aria-pressed={collectWalletId === w.id}
                        onClick={() => {
                          setCollectWalletId(w.id);
                          setCollectError(null);
                        }}
                        className={`py-2 px-3 rounded-xl font-bold border text-xs transition-colors ${
                          collectWalletId === w.id
                            ? 'bg-primary text-primary-fg border-flame'
                            : 'bg-surface-alt text-ink border-line hover:bg-oatmeal/50'
                        }`}
                      >
                        {w.name}
                      </button>
                    ))}
                  </div>
                  {!collectWalletId && (
                    <p className="text-[11px] text-danger-text font-bold">
                      اختار المحفظة اللي استلمت المبلغ.
                    </p>
                  )}
                </div>
              )}
            </div>
            <div>
              <label htmlFor="sales-collect-amount" className="text-xs font-bold text-ink block mb-1">
                المبلغ المحصّل
              </label>
              <input
                id="sales-collect-amount"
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
              <label htmlFor="sales-collect-notes" className="text-xs font-bold text-ink block mb-1">
                ملاحظات (اختياري)
              </label>
              <input
                id="sales-collect-notes"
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
                onClick={() => setCollectTarget(null)}
              >
                رجوع
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                saveState={collectSaveState}
                disabled={
                  collectSaveState === 'saving' ||
                  (collectMethod === 'wallet' && activeWallets.length > 0 && !collectWalletId)
                }
                onClick={handleConfirmCollect}
              >
                تأكيد التحصيل
              </Button>
            </div>
          </div>
        </Dialog>
      )}

      {/* حوار إنشاء طلب دليفري لفاتورة قائمة */}
      {createDeliveryInvoice && (
        <Dialog
          isOpen={true}
          onClose={() => {
            if (delSaveState !== 'saving') setCreateDeliveryInvoice(null);
          }}
          title={`إنشاء طلب دليفري — #${createDeliveryInvoice.invoiceNumber}`}
          maxWidth="md"
          isDirty={false}
        >
          <div className="space-y-3 text-xs">
            {delError && (
              <div
                role="alert"
                className="p-2.5 rounded-xl bg-danger-bg border border-danger-border text-xs text-danger-text font-bold"
              >
                {delError}
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] font-bold text-ink block mb-1">اسم العميل *</label>
                <input
                  type="text"
                  value={delName}
                  onChange={(e) => setDelName(e.target.value)}
                  className="w-full h-9 px-2.5 border border-line bg-surface text-ink-strong rounded-lg focus:outline-none focus:border-flame"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold text-ink block mb-1">رقم الهاتف *</label>
                <input
                  type="tel"
                  dir="ltr"
                  value={delPhone}
                  onChange={(e) => setDelPhone(e.target.value)}
                  placeholder="010xxxxxxxx"
                  className="w-full h-9 px-2.5 border border-line bg-surface text-ink-strong rounded-lg font-mono focus:outline-none focus:border-flame"
                />
              </div>
            </div>
            <div>
              <label className="text-[11px] font-bold text-ink block mb-1">عنوان التوصيل *</label>
              <input
                type="text"
                value={delAddress}
                onChange={(e) => setDelAddress(e.target.value)}
                className="w-full h-9 px-2.5 border border-line bg-surface text-ink-strong rounded-lg focus:outline-none focus:border-flame"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <span className="text-[11px] font-bold text-ink block mb-1">الدفع</span>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setDelPaymentMode('now')}
                    className={`h-9 rounded-lg text-[11px] font-bold border ${
                      delPaymentMode === 'now'
                        ? 'bg-primary border-primary text-primary-fg'
                        : 'bg-surface border-line text-ink'
                    }`}
                  >
                    دفع الآن
                  </button>
                  <button
                    type="button"
                    onClick={() => setDelPaymentMode('on_delivery')}
                    className={`h-9 rounded-lg text-[11px] font-bold border ${
                      delPaymentMode === 'on_delivery'
                        ? 'bg-primary border-primary text-primary-fg'
                        : 'bg-surface border-line text-ink'
                    }`}
                  >
                    عند التسليم
                  </button>
                </div>
              </div>
              <div>
                <label className="text-[11px] font-bold text-ink block mb-1">اسم المندوب (اختياري)</label>
                <input
                  type="text"
                  value={delDriver}
                  onChange={(e) => setDelDriver(e.target.value)}
                  className="w-full h-9 px-2.5 border border-line bg-surface text-ink-strong rounded-lg focus:outline-none focus:border-flame"
                />
              </div>
            </div>
            <div>
              <label className="text-[11px] font-bold text-ink block mb-1">ملاحظات (اختياري)</label>
              <input
                type="text"
                value={delNotes}
                onChange={(e) => setDelNotes(e.target.value)}
                className="w-full h-9 px-2.5 border border-line bg-surface text-ink-strong rounded-lg focus:outline-none focus:border-flame"
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="sales-delivery-kitchen-note" className="text-[11px] font-bold text-ink">
                  ملاحظة للمطبخ (اختياري)
                </label>
                <span className="text-[10px] text-ink-muted font-mono">
                  {delKitchenNote.length}/300
                </span>
              </div>
              <textarea
                id="sales-delivery-kitchen-note"
                rows={2}
                maxLength={300}
                value={delKitchenNote}
                onChange={(e) => setDelKitchenNote(e.target.value)}
                placeholder="مثال: بدون بصل، سنجاري، متقطع"
                className="w-full p-2.5 border border-line bg-surface text-ink-strong rounded-lg focus:outline-none focus:border-flame resize-none"
              />
            </div>
            <div>
              <label
                htmlFor="sales-delivery-promised-time"
                className="text-[11px] font-bold text-ink flex items-center gap-1 mb-1"
              >
                <Clock strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5 text-ink-muted" />
                <span>التسليم الساعة (اختياري)</span>
              </label>
              <input
                id="sales-delivery-promised-time"
                type="time"
                value={delPromisedTime}
                onChange={(e) => setDelPromisedTime(e.target.value)}
                className="w-full h-9 px-2.5 border border-line bg-surface text-ink-strong rounded-lg focus:outline-none focus:border-flame font-mono"
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-divider">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={delSaveState === 'saving'}
                onClick={() => setCreateDeliveryInvoice(null)}
              >
                رجوع
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                saveState={delSaveState}
                disabled={delSaveState === 'saving'}
                onClick={handleConfirmCreateDelivery}
              >
                حفظ طلب الدليفري
              </Button>
            </div>
          </div>
        </Dialog>
      )}

      {/* نافذة تعديل الفاتورة */}
      {isEditModalOpen && selectedInvoice && editPreviewTotals && (
        <Dialog
          isOpen={true}
          onClose={() => {
            if (editSaveState !== 'saving') setIsEditModalOpen(false);
          }}
          title={`تعديل الفاتورة ${selectedInvoice.invoiceNumber}`}
          maxWidth="2xl"
          isDirty={false}
        >
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2 p-3 rounded-xl bg-surface-alt border border-line text-xs">
              <div>
                <span className="text-ink-muted block text-[11px]">العميل:</span>
                <p className="font-bold text-ink-strong">{selectedInvoice.customerName}</p>
              </div>
              <div>
                <span className="text-ink-muted block text-[11px]">طريقة الدفع:</span>
                <p className="font-bold text-ink-strong">
                  {selectedInvoice.paymentMethod === 'pending'
                    ? selectedInvoice.remainingAmount > 0
                      ? 'معلقة'
                      : 'محصّلة'
                    : selectedInvoice.paymentMethod === 'cash'
                    ? 'كاش'
                    : selectedInvoice.paymentMethod === 'wallet'
                    ? selectedInvoice.walletId
                      ? `محفظة · ${resolveWalletName(shopWallets, selectedInvoice.walletId)}`
                      : 'محفظة'
                    : selectedInvoice.paymentMethod === 'instapay'
                    ? 'إنستاباي'
                    : 'آجل'}
                </p>
              </div>
              <div>
                <span className="text-ink-muted block text-[11px]">المدفوع (ثابت):</span>
                <p className="font-mono font-bold text-success">
                  {formatCurrency(getInvoicePaidDisplayAmount(selectedInvoice))}
                </p>
              </div>
            </div>

            {editError && (
              <div
                role="alert"
                className="p-3 bg-danger-bg border border-danger-border rounded-xl text-xs text-danger-text font-bold flex items-center gap-2"
              >
                <AlertCircle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-danger-text shrink-0" />
                <span>{editError}</span>
              </div>
            )}

            <div className="space-y-2">
              <h4 className="text-xs font-bold text-ink">بنود الفاتورة ({editLines.length}):</h4>
              {editLines.length === 0 ? (
                <div className="p-4 rounded-xl bg-danger-bg border border-danger-border text-xs text-danger-text font-bold text-center">
                  لا يمكن حفظ فاتورة بدون بنود. أضف صنفاً واحداً على الأقل.
                </div>
              ) : (
                <div className="border border-line rounded-xl divide-y divide-divider overflow-hidden">
                  {editLines.map((line) => {
                    const qVal = parseFloat(line.quantityInput) || 0;
                    const pVal = parseFloat(line.unitPriceInput) || 0;
                    const previewLineTotal = Math.max(0, Number((qVal * pVal - line.discount).toFixed(2)));
                    return (
                      <div key={line.key} className="p-3 bg-surface flex flex-col sm:flex-row sm:items-center gap-2">
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="text-xs font-bold text-ink-strong truncate">{line.productName}</p>
                            {line.preparationName && (
                              <Badge variant="info" className="text-[10px]">
                                {line.preparationName}
                              </Badge>
                            )}
                          </div>
                          {line.discount > 0 && (
                            <p className="text-[10px] text-ink-muted">خصم البند الثابت: {formatCurrency(line.discount)}</p>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="text-[11px] text-ink-muted flex items-center gap-1">
                            <span>كمية</span>
                            <input
                              type="number"
                              step="0.01"
                              min="0.01"
                              aria-label={`كمية ${line.productName}`}
                              value={line.quantityInput}
                              onChange={(e) => {
                                setEditError(null);
                                const val = e.target.value;
                                setEditLines((prev) =>
                                  prev.map((it) => (it.key === line.key ? { ...it, quantityInput: val } : it))
                                );
                              }}
                              className="w-20 h-8 px-2 text-xs font-mono font-bold text-center border border-line bg-surface text-ink-strong rounded-lg focus:outline-none focus:border-flame"
                            />
                          </label>
                          <label className="text-[11px] text-ink-muted flex items-center gap-1">
                            <span>سعر</span>
                            <input
                              type="number"
                              step="0.01"
                              min="0.01"
                              aria-label={`سعر ${line.productName}`}
                              value={line.unitPriceInput}
                              onChange={(e) => {
                                setEditError(null);
                                const val = e.target.value;
                                setEditLines((prev) =>
                                  prev.map((it) => (it.key === line.key ? { ...it, unitPriceInput: val } : it))
                                );
                              }}
                              className="w-20 h-8 px-2 text-xs font-mono font-bold text-center border border-line bg-surface text-ink-strong rounded-lg focus:outline-none focus:border-flame"
                            />
                          </label>
                          <span className="text-xs font-mono font-black text-ink-strong min-w-[72px] text-left">
                            {formatCurrency(previewLineTotal)}
                          </span>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-label={`حذف ${line.productName}`}
                            onClick={() =>
                              setEditLines((prev) => prev.filter((it) => it.key !== line.key))
                            }
                            className="text-danger-text hover:bg-danger-bg px-2"
                          >
                            <Trash2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* صف إضافة صنف */}
            <div className="p-3 rounded-xl bg-surface-alt border border-line space-y-2">
              <h4 className="text-xs font-bold text-ink">إضافة صنف:</h4>
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                <div className="sm:col-span-4">
                  <label className="text-[11px] text-ink-muted block mb-1">الصنف</label>
                  <select
                    aria-label="اختيار صنف للإضافة"
                    value={addLineProductId}
                    onChange={(e) => handleSelectAddProduct(e.target.value)}
                    className="w-full h-9 px-2 text-xs border border-line bg-surface text-ink-strong rounded-lg focus:outline-none focus:border-flame"
                  >
                    <option value="">اختر صنفاً...</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                {addProductPreps.length > 0 && (
                  <div className="sm:col-span-3">
                    <label className="text-[11px] text-ink-muted block mb-1">التجهيز (اختياري)</label>
                    <select
                      aria-label="اختيار التجهيز"
                      value={addLinePrepId}
                      onChange={(e) => handleSelectAddPrep(e.target.value)}
                      className="w-full h-9 px-2 text-xs border border-line bg-surface text-ink-strong rounded-lg focus:outline-none focus:border-flame"
                    >
                      <option value="">بدون تجهيز</option>
                      {addProductPreps.map((pr) => (
                        <option key={pr.id} value={pr.id}>
                          {pr.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className={addProductPreps.length > 0 ? 'sm:col-span-1' : 'sm:col-span-2'}>
                  <label className="text-[11px] text-ink-muted block mb-1">كمية</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    aria-label="كمية الصنف الجديد"
                    value={addLineQtyInput}
                    onChange={(e) => setAddLineQtyInput(e.target.value)}
                    className="w-full h-9 px-2 text-xs font-mono border border-line bg-surface text-ink-strong rounded-lg focus:outline-none focus:border-flame"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="text-[11px] text-ink-muted block mb-1">سعر الوحدة</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    aria-label="سعر الصنف الجديد"
                    value={addLinePriceInput}
                    onChange={(e) => setAddLinePriceInput(e.target.value)}
                    className="w-full h-9 px-2 text-xs font-mono border border-line bg-surface text-ink-strong rounded-lg focus:outline-none focus:border-flame"
                  />
                </div>

                <div className="sm:col-span-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={!selectedAddProduct}
                    onClick={handleAddDraftLine}
                    className="w-full h-9 text-xs font-bold"
                  >
                    <Plus strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5 ml-1" />
                    <span>إضافة صنف</span>
                  </Button>
                </div>
              </div>
            </div>

            {/* معاينة الإجماليات الحية باستخدام calculateInvoiceTotals */}
            <div className="p-3 rounded-xl bg-surface-alt border border-line space-y-1.5 text-xs">
              <div className="flex justify-between text-ink-muted">
                <span>المجموع الفرعي:</span>
                <span className="font-mono font-bold">{formatCurrency(editPreviewTotals.subtotal)}</span>
              </div>
              {editPreviewTotals.discount > 0 && (
                <div className="flex justify-between text-danger-text font-bold">
                  <span>الخصم (ثابت):</span>
                  <span className="font-mono">-{formatCurrency(editPreviewTotals.discount)}</span>
                </div>
              )}
              <div className="flex justify-between text-sm font-black text-ink-strong border-t border-divider pt-1">
                <span>الإجمالي الجديد (السابق: {formatCurrency(selectedInvoice.totalAmount)}):</span>
                <span className="font-mono text-truffle dark:text-flame">
                  {formatCurrency(editPreviewTotals.totalAmount)}
                </span>
              </div>
              <div className="flex justify-between text-ink-muted">
                <span>المتبقي الجديد (آجل):</span>
                <span className="font-mono font-bold">{formatCurrency(editPreviewTotals.remainingDebt)}</span>
              </div>
            </div>

            {editOverpaidAmount > 0 && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-warning-bg border border-warning-border text-warning text-xs font-bold flex items-start gap-2"
              >
                <AlertCircle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  تنبيه: المبلغ المدفوع ({formatCurrency(selectedInvoice.paidAmount)}) أكبر من الإجمالي الجديد (
                  {formatCurrency(editPreviewTotals.totalAmount)}) بفارق {formatCurrency(editOverpaidAmount)} مستحق رده للعميل. لن يتم تغيير المبلغ المدفوع تلقائياً.
                </span>
              </div>
            )}

            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="edit-invoice-reason" className="text-xs font-bold text-ink">
                  سبب التعديل <span className="text-danger-text">*</span>
                </label>
                <span
                  className={`text-[11px] font-mono font-bold ${
                    isEditReasonValid ? 'text-success' : 'text-ink-muted'
                  }`}
                >
                  {trimmedEditReason.length} / 10 أحرف على الأقل
                </span>
              </div>
              <textarea
                id="edit-invoice-reason"
                rows={3}
                value={editReason}
                onChange={(e) => {
                  setEditError(null);
                  setEditReason(e.target.value);
                }}
                placeholder="اكتب سبب تعديل الفاتورة بوضوح (مثال: تعديل الكمية الفعلية بعد الوزن)..."
                className="w-full p-3 text-xs border border-line bg-surface text-ink-strong rounded-xl focus:outline-none focus:border-flame focus:ring-2 focus:ring-flame/25"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-divider">
              <Button
                type="button"
                variant="outline"
                size="md"
                disabled={editSaveState === 'saving'}
                onClick={() => setIsEditModalOpen(false)}
              >
                رجوع
              </Button>
              <Button
                type="button"
                variant="primary"
                size="md"
                saveState={editSaveState}
                savedText="تم تعديل الفاتورة"
                disabled={!editLinesValid || !isEditReasonValid || editSaveState === 'saving'}
                onClick={handleConfirmEdit}
              >
                تأكيد تعديل الفاتورة
              </Button>
            </div>
          </div>
        </Dialog>
      )}

      {/* نافذة تأكيد إلغاء الفاتورة */}
      {isCancelModalOpen && selectedInvoice && (
        <Dialog
          isOpen={true}
          onClose={() => {
            if (cancelSaveState !== 'saving') setIsCancelModalOpen(false);
          }}
          title={`إلغاء الفاتورة ${selectedInvoice.invoiceNumber}`}
          maxWidth="md"
          isDirty={false}
        >
          <div className="space-y-4">
            <div className="p-3 rounded-xl bg-danger-bg border border-danger-border text-xs text-danger-text space-y-1">
              <p className="font-bold">
                سيتم إلغاء الفاتورة رقم{' '}
                <span className="font-mono" dir="ltr">
                  {selectedInvoice.invoiceNumber}
                </span>{' '}
                بإجمالي <span className="font-mono">{formatCurrency(selectedInvoice.totalAmount)}</span>.
              </p>
              <p className="text-[11px]">
                ستعود الأصناف إلى المخزون ويُعكس أثر الفاتورة على دين العميل وإجمالي الدرج مع الاحتفاظ برقم الفاتورة.
              </p>
            </div>

            {cancelError && (
              <div
                role="alert"
                className="p-3 bg-danger-bg border border-danger-border rounded-xl text-xs text-danger-text font-bold flex items-center gap-2"
              >
                <AlertCircle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-danger-text shrink-0" />
                <span>{cancelError}</span>
              </div>
            )}

            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="cancel-invoice-reason" className="text-xs font-bold text-ink">
                  سبب الإلغاء <span className="text-danger-text">*</span>
                </label>
                <span
                  className={`text-[11px] font-mono font-bold ${
                    isCancelReasonValid ? 'text-success' : 'text-ink-muted'
                  }`}
                >
                  {trimmedCancelReason.length} / 10 أحرف على الأقل
                </span>
              </div>
              <textarea
                id="cancel-invoice-reason"
                rows={3}
                value={cancelReason}
                onChange={(e) => {
                  setCancelError(null);
                  setCancelReason(e.target.value);
                }}
                placeholder="اكتب سبب إلغاء الفاتورة بوضوح (مثال: طلب خاطئ من العميل قبل التحضير)..."
                className="w-full p-3 text-xs border border-line bg-surface text-ink-strong rounded-xl focus:outline-none focus:border-flame focus:ring-2 focus:ring-flame/25"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-divider">
              <Button
                type="button"
                variant="outline"
                size="md"
                disabled={cancelSaveState === 'saving'}
                onClick={() => setIsCancelModalOpen(false)}
              >
                رجوع
              </Button>
              <Button
                type="button"
                variant="danger"
                size="md"
                saveState={cancelSaveState}
                savedText="تم إلغاء الفاتورة"
                disabled={!isCancelReasonValid || cancelSaveState === 'saving'}
                onClick={handleConfirmCancel}
              >
                تأكيد إلغاء الفاتورة
              </Button>
            </div>
          </div>
        </Dialog>
      )}

      {/* نافذة تسجيل المرتجع */}
      {returnsEnabled && isReturnModalOpen && returnItem && (
        <Dialog
          isOpen={true}
          onClose={() => setIsReturnModalOpen(false)}
          isDirty={true}
          confirmDiscardMessage="لديك نموذج مرتجع مفتوح لم يُحفظ بعد. هل تريد إلغاء المرتجع وتجاهل البيانات؟"
          title={`تسجيل مرتجع للصنف: ${returnItem.productName}`}
          maxWidth="md"
        >
          <div className="space-y-4">
            <div className="p-3 bg-info-bg border border-info-border rounded-xl text-xs text-ink-strong space-y-1">
              <p>المباع بالفاتورة: <strong>{returnItem.soldQty}</strong> | المرتجع سابقاً: <strong>{returnItem.alreadyReturnedQty}</strong> | المتبقي للإرجاع: <strong className="text-success">{returnItem.remainingQty}</strong></p>
              <p className="text-[11px] text-ink-muted">المرتجع السليم يعود للمخزون فوراً، والتالف يسجل كخسارة ولا يرفع المخزون المتاح للبيع.</p>
            </div>

            {returnError && (
              <div className="p-3 bg-danger-bg border border-danger-border rounded-xl text-xs text-danger-text font-bold flex items-center gap-2">
                <AlertCircle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-danger-text shrink-0" />
                <span>{returnError}</span>
              </div>
            )}

            <div>
              <label className="text-xs font-bold text-ink block mb-1">الكمية المرتجعة</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                value={returnItem.quantityInput}
                onChange={(e) => {
                  setReturnError(null);
                  setReturnItem({ ...returnItem, quantityInput: e.target.value });
                }}
                className="w-full h-10 px-3 text-sm border border-line bg-surface text-ink-strong rounded-xl font-bold focus:outline-none focus:border-flame"
              />
              {!liveReturnValidation.valid && returnItem.quantityInput !== '' && (
                <p className="text-[11px] text-danger-text font-bold mt-1">
                  {liveReturnValidation.error}
                </p>
              )}
              <p className="text-[11px] text-ink-muted mt-1">
                الحد الأقصى المتاح للإرجاع الآن: {returnItem.remainingQty} {getProductUnit(returnItem.productId)}
              </p>
            </div>

            <div>
              <label className="text-xs font-bold text-ink block mb-1">حالة البضاعة المرتجعة</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setReturnItem({ ...returnItem, isSellable: true })}
                  className={`p-3 rounded-xl border text-xs font-bold transition-colors ${
                    returnItem.isSellable
                      ? 'bg-success text-success-ink border-success'
                      : 'bg-surface-alt text-ink border-line hover:bg-oatmeal/50'
                  }`}
                >
                  بضاعة سليمة (تعود للمخزون)
                </button>
                <button
                  type="button"
                  onClick={() => setReturnItem({ ...returnItem, isSellable: false })}
                  className={`p-3 rounded-xl border text-xs font-bold transition-colors ${
                    !returnItem.isSellable
                      ? 'bg-truffle text-truffle-ink border-truffle'
                      : 'bg-surface-alt text-ink border-line hover:bg-oatmeal/50'
                  }`}
                >
                  تالف / هالك (خسارة مخزنية)
                </button>
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-ink block mb-1">طريقة رد المبلغ</label>
              <select
                value={returnItem.refundMethod}
                onChange={(e: any) => setReturnItem({ ...returnItem, refundMethod: e.target.value })}
                className="w-full h-10 px-3 text-xs border border-line bg-surface text-ink-strong rounded-xl focus:outline-none focus:border-flame"
              >
                <option value="cash">نقدًا من الدرج (كاش)</option>
                <option value="wallet">محفظة إلكترونية</option>
                <option value="instapay">إنستاباي</option>
                <option value="credit">خصم من رصيد دين العميل</option>
              </select>
            </div>

            <div>
              <label className="text-xs font-bold text-ink block mb-1">سبب الإرجاع</label>
              <input
                type="text"
                value={returnItem.reason}
                onChange={(e) => setReturnItem({ ...returnItem, reason: e.target.value })}
                className="w-full h-10 px-3 text-xs border border-line bg-surface text-ink-strong rounded-xl focus:outline-none focus:border-flame"
              />
            </div>

            <div className="bg-surface-alt border border-line p-3 rounded-xl flex justify-between text-xs font-bold text-ink-strong">
              <span>إجمالي المبلغ المسترد:</span>
              <span className="text-danger-text">
                {formatCurrency(Math.max(0, parsedReturnQty * returnItem.unitPrice))}
              </span>
            </div>

            {cashReturnImpact?.willBeNegative && cashReturnImpact.warningMessage && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-warning-bg border border-warning-border text-warning text-xs font-bold flex items-start gap-2"
              >
                <AlertCircle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{cashReturnImpact.warningMessage}</span>
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-2">
              <Button
                size="lg"
                variant="danger"
                saveState={returnSaveState}
                savedText="تم تسجيل المرتجع"
                disabled={!liveReturnValidation.valid}
                onClick={handleConfirmReturn}
                className="flex-1 font-bold"
              >
                تأكيد وحفظ المرتجع
              </Button>
              <Button
                type="button"
                size="lg"
                variant="outline"
                onClick={() => {
                  const ok = window.confirm(
                    'هل تريد إلغاء نموذج المرتجع وتجاهل البيانات المدخلة؟'
                  );
                  if (ok) setIsReturnModalOpen(false);
                }}
                className="sm:w-40 font-bold"
              >
                إلغاء وتجاهل
              </Button>
            </div>
          </div>
        </Dialog>
      )}

      {printInvoice && (
        <InvoicePrintView
          invoice={printInvoice}
          onClose={() => setPrintInvoice(null)}
        />
      )}
    </div>
  );
}

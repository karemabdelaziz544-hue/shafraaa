'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { AnimatePresence, m } from 'framer-motion';
import {
  ShoppingCart,
  Camera,
  CheckCircle2,
  AlertTriangle,
  User,
  UserPlus,
  Lock,
  RotateCcw,
  Info,
  Clock,
} from 'lucide-react';
import { useShop, Product, type Preparation } from '@/lib/store/shop-store';
import {
  PosCategoryBrowser,
  POS_ALL_PRODUCTS_ID,
  POS_UNCATEGORIZED_ID,
} from '@/components/pos/pos-category-browser';
import { Button, SaveButtonState } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Dialog } from '@/components/ui/dialog';
import { PosSkeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/motion/toast-provider';
import { LIST_ITEM_TRANSITION } from '@/lib/motion';
import { formatCurrency, formatArabicDateTime } from '@/lib/formatters';
import { getShopTodayDateKey } from '@/lib/timezone';
import { findDuplicatePhone, validatePhone } from '@/lib/validation';
import { validateDeliveryOrderInput, type DeliveryPaymentMode } from '@/lib/delivery';
import { getActiveWallets } from '@/lib/wallets';
import { ICON_TOKENS } from '@/lib/design-tokens';

const BarcodeScannerModal = dynamic(
  () => import('@/components/barcode-scanner-modal').then((mod) => mod.BarcodeScannerModal),
  { ssr: false }
);

const InvoicePrintView = dynamic(
  () => import('@/components/invoice-print-view').then((mod) => mod.InvoicePrintView),
  { ssr: false }
);

function getCartLineKey(productId: string, preparationId?: string | null): string {
  return `${productId}:${preparationId || 'none'}`;
}

interface CartItem {
  lineKey: string;
  product: Product;
  preparation: Preparation | null;
  quantity: number;
  unitPrice: number;
  discount: number;
}

export default function NewSalePage() {
  const {
    products,
    categories = [],
    getCategoryPath,
    features,
    getProductPreparations,
    customers,
    shopWallets = [],
    shopName,
    shopTimezone,
    isDateLocked,
    createSaleInvoice,
    createDeliveryOrder,
    activeDrawer,
    drawerSessions,
    reopenDrawerSession,
    addCustomer,
    can,
    isInitialLoading,
  } = useShop();
  const { successToast, errorToast } = useToast();

  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategoryId, setActiveCategoryId] = useState<string | null>(null);
  const [scannedHint, setScannedHint] = useState<string | null>(null);
  const [pendingPrepProduct, setPendingPrepProduct] = useState<Product | null>(null);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [quantityDrafts, setQuantityDrafts] = useState<Record<string, string>>({});
  const [overallDiscount, setOverallDiscount] = useState<number>(0);
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'wallet' | 'instapay' | 'credit'>('cash');
  const [walletId, setWalletId] = useState<string | null>(null);
  const [paidAmountInput, setPaidAmountInput] = useState<string>('');
  const [isPaidAmountManual, setIsPaidAmountManual] = useState(false);
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [invoiceWarning, setInvoiceWarning] = useState<string | null>(null);
  const [completedInvoice, setCompletedInvoice] = useState<any | null>(null);

  const [isAddCustomerOpen, setIsAddCustomerOpen] = useState(false);
  const [newCustName, setNewCustName] = useState('');
  const [newCustPhone, setNewCustPhone] = useState('');
  const [addCustError, setAddCustError] = useState('');
  const [saleSaveState, setSaleSaveState] = useState<SaveButtonState>('idle');
  const [isConfirmSaleOpen, setIsConfirmSaleOpen] = useState(false);
  const [orderMode, setOrderMode] = useState<'pickup' | 'delivery'>('pickup');
  const [deliveryName, setDeliveryName] = useState('');
  const [deliveryPhone, setDeliveryPhone] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [deliveryNotes, setDeliveryNotes] = useState('');
  const [deliveryKitchenNote, setDeliveryKitchenNote] = useState('');
  const [deliveryPromisedTime, setDeliveryPromisedTime] = useState('');
  const [deliveryPaymentMode, setDeliveryPaymentMode] = useState<DeliveryPaymentMode>('on_delivery');
  const [deliveryDriverName, setDeliveryDriverName] = useState('');
  const [custSaveState, setCustSaveState] = useState<SaveButtonState>('idle');
  const saleLockRef = useRef(false);
  const custLockRef = useRef(false);

  const activeWallets = useMemo(() => getActiveWallets(shopWallets), [shopWallets]);

  if (isInitialLoading) {
    return <PosSkeleton />;
  }

  const todayLock = isDateLocked(getShopTodayDateKey(shopTimezone));
  const isPeriodLocked = Boolean(todayLock.locked);
  const isDrawerClosed = !activeDrawer || activeDrawer.status !== 'open';
  const lastClosedSession = drawerSessions.find((s) => s.status === 'closed') || drawerSessions[0];

  const handleQuickAddCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (custLockRef.current) return;
    if (!newCustName.trim()) {
      setAddCustError('يرجى إدخال اسم العميل');
      return;
    }
    const phoneCheck = validatePhone(newCustPhone, { required: false, label: 'رقم الهاتف' });
    if (!phoneCheck.valid) {
      setAddCustError(phoneCheck.error || 'رقم الهاتف غير صحيح');
      return;
    }
    const dupCust = findDuplicatePhone(phoneCheck.normalized, customers);
    if (dupCust) {
      const proceed = window.confirm(
        `تنبيه: رقم الهاتف (${phoneCheck.normalized}) مسجل بالفعل للعميل "${dupCust.name}". هل تريد المتابعة وإضافة عميل جديد بنفس الرقم؟`
      );
      if (!proceed) return;
    }
    custLockRef.current = true;
    setCustSaveState('saving');
    const res = await addCustomer({
      name: newCustName.trim(),
      phone: phoneCheck.normalized,
      creditLimit: 0,
      initialBalance: 0,
      notes: 'تمت الإضافة سريعاً من شاشة نقطة البيع',
    });
    if (!res.ok || !res.customer) {
      setCustSaveState('idle');
      custLockRef.current = false;
      setAddCustError(res.error || 'تعذر حفظ العميل في قاعدة البيانات');
      return;
    }
    setCustSaveState('saved');
    setSelectedCustomerId(res.customer.id);
    setTimeout(() => {
      setCustSaveState('idle');
      custLockRef.current = false;
      setIsAddCustomerOpen(false);
      setNewCustName('');
      setNewCustPhone('');
      setAddCustError('');
    }, 450);
  };

  const clearQuantityDraft = (lineKey: string) => {
    setQuantityDrafts((prev) => {
      if (!(lineKey in prev)) return prev;
      const next = { ...prev };
      delete next[lineKey];
      return next;
    });
  };

  const getProductCartQuantity = (items: CartItem[], productId: string, excludeLineKey?: string) =>
    items
      .filter((it) => it.product.id === productId && it.lineKey !== excludeLineKey)
      .reduce((sum, it) => Number((sum + it.quantity).toFixed(3)), 0);

  const addToCart = (product: Product, preparation?: Preparation | null): boolean => {
    if (product.currentStock <= 0) {
      const msg = `لا يمكن إضافة "${product.name}" للسلة لأن رصيده الحالي صفر.`;
      setInvoiceWarning(msg);
      errorToast(msg);
      return false;
    }

    if (preparation === undefined) {
      const linkedPreps =
        features?.preparations && typeof getProductPreparations === 'function'
          ? getProductPreparations(product)
          : [];
      if (linkedPreps.length > 0) {
        setPendingPrepProduct(product);
        return false;
      }
    }

    const chosenPrep = preparation ?? null;
    const lineKey = getCartLineKey(product.id, chosenPrep?.id ?? null);
    const existing = cart.find((item) => item.lineKey === lineKey);
    const otherLinesQty = getProductCartQuantity(cart, product.id, lineKey);
    const availableForLine = Number(Math.max(0, product.currentStock - otherLinesQty).toFixed(3));
    const defaultAddQty = existing ? 1 : Math.min(1, availableForLine);
    const nextQty = Number(((existing?.quantity || 0) + defaultAddQty).toFixed(3));
    const nextTotalForProduct = Number((otherLinesQty + nextQty).toFixed(3));

    if (defaultAddQty <= 0 || nextTotalForProduct > product.currentStock) {
      const msg = `لا يمكن تجاوز الرصيد المتاح (${product.currentStock}) للصنف "${product.name}".`;
      setInvoiceWarning(msg);
      errorToast(msg);
      return false;
    }

    const lineUnitPrice = Number((product.salePrice + (chosenPrep?.priceDelta || 0)).toFixed(2));

    setInvoiceWarning(null);
    clearQuantityDraft(lineKey);
    setPendingPrepProduct(null);
    setCart((prev) => {
      const curr = prev.find((item) => item.lineKey === lineKey);
      if (curr) {
        return prev.map((item) =>
          item.lineKey === lineKey
            ? { ...item, product, quantity: Number((item.quantity + 1).toFixed(3)) }
            : item
        );
      }
      return [
        ...prev,
        {
          lineKey,
          product,
          preparation: chosenPrep,
          quantity: defaultAddQty,
          unitPrice: lineUnitPrice,
          discount: 0,
        },
      ];
    });
    const prepSuffix = chosenPrep ? ` (${chosenPrep.name})` : '';
    successToast(`أضيف "${product.name}"${prepSuffix} إلى السلة`);
    return true;
  };

  const updateQuantity = (lineKey: string, delta: number): boolean => {
    const cartItem = cart.find((c) => c.lineKey === lineKey);
    if (!cartItem) return false;

    if (delta > 0) {
      const liveProd = products.find((p) => p.id === cartItem.product.id);
      const maxStock = liveProd ? liveProd.currentStock : cartItem.product.currentStock || 0;
      const otherLinesQty = getProductCartQuantity(cart, cartItem.product.id, lineKey);
      const nextLineQty = Number((cartItem.quantity + delta).toFixed(3));
      const nextTotalQty = Number((otherLinesQty + nextLineQty).toFixed(3));
      if (maxStock <= 0 || nextTotalQty > maxStock) {
        const name = liveProd?.name || cartItem.product.name || 'الصنف';
        const msg = `لا يمكن تجاوز الرصيد المتاح (${maxStock}) للصنف "${name}".`;
        setInvoiceWarning(msg);
        errorToast(msg);
        return false;
      }
    }
    setInvoiceWarning(null);
    setCart((prev) =>
      prev
        .map((item) => {
          if (item.lineKey === lineKey) {
            const newQty = Number((item.quantity + delta).toFixed(3));
            return newQty > 0 ? { ...item, quantity: newQty } : null;
          }
          return item;
        })
        .filter(Boolean) as CartItem[]
    );
    return true;
  };

  const handleQuantityInputChange = (lineKey: string, rawValue: string) => {
    const cartItem = cart.find((c) => c.lineKey === lineKey);
    if (!cartItem) return;

    if (rawValue.trim() === '') {
      const liveProd = products.find((p) => p.id === cartItem.product.id);
      const maxStock = liveProd ? liveProd.currentStock : cartItem.product.currentStock || 0;
      const otherLinesQty = getProductCartQuantity(cart, cartItem.product.id, lineKey);
      const available = Number(Math.max(0, maxStock - otherLinesQty).toFixed(3));
      const resetQty = available > 0 && available < 1 ? available : 1;
      setQuantityDrafts((prev) => ({ ...prev, [lineKey]: '' }));
      updateQuantity(lineKey, resetQty - cartItem.quantity);
      return;
    }

    const parsed = parseFloat(rawValue);
    if (!Number.isFinite(parsed) || parsed < 0.001) {
      setQuantityDrafts((prev) => ({ ...prev, [lineKey]: rawValue }));
      return;
    }

    const applied = updateQuantity(lineKey, parsed - cartItem.quantity);
    if (applied) {
      setQuantityDrafts((prev) => ({ ...prev, [lineKey]: rawValue }));
    } else {
      clearQuantityDraft(lineKey);
    }
  };

  const canEditPriceOrDiscount = can('pos.apply_discount');

  useEffect(() => {
    if (!canEditPriceOrDiscount && overallDiscount !== 0) {
      setOverallDiscount(0);
    }
  }, [canEditPriceOrDiscount, overallDiscount]);

  const updateUnitPrice = (lineKey: string, newPrice: number) => {
    if (!canEditPriceOrDiscount) {
      const msg = 'ليس لديك صلاحية تعديل سعر الوحدة في نقطة البيع.';
      setInvoiceWarning(msg);
      errorToast(msg);
      return;
    }
    if (!Number.isFinite(newPrice) || newPrice <= 0) {
      setInvoiceWarning('سعر البيع يجب أن يكون أكبر من صفر ولا يمكن بيع بند بسعر 0.00 ج.م.');
      return;
    }
    setInvoiceWarning(null);
    setCart((prev) =>
      prev.map((item) =>
        item.lineKey === lineKey ? { ...item, unitPrice: Number(newPrice.toFixed(2)) } : item
      )
    );
  };

  const removeFromCart = (lineKey: string) => {
    clearQuantityDraft(lineKey);
    setCart((prev) => prev.filter((item) => item.lineKey !== lineKey));
  };

  const handleBarcodeScan = (barcode: string) => {
    const found = products.find((p) => p.barcode === barcode);
    if (found) {
      const added = addToCart(found);
      if (!added) {
        setScannedHint(null);
        return;
      }
      if (
        categories.length > 0 &&
        activeCategoryId !== null &&
        activeCategoryId !== POS_ALL_PRODUCTS_ID
      ) {
        const knownIds = new Set(categories.map((c) => c.id));
        const foundEffectiveCategoryId =
          found.categoryId && knownIds.has(found.categoryId)
            ? found.categoryId
            : POS_UNCATEGORIZED_ID;
        if (foundEffectiveCategoryId !== activeCategoryId) {
          const pathLabel =
            (found.categoryId && knownIds.has(found.categoryId) && getCategoryPath
              ? getCategoryPath(found.categoryId)
              : '') || 'بدون قسم';
          setScannedHint(`تمت إضافة "${found.name}" من قسم: ${pathLabel}`);
        } else {
          setScannedHint(null);
        }
      } else {
        setScannedHint(null);
      }
    } else {
      setInvoiceWarning(`لم يتم العثور على منتج بالباركود: ${barcode}`);
    }
  };

  const effectiveOverallDiscount = canEditPriceOrDiscount
    ? Math.max(0, Number(overallDiscount) || 0)
    : 0;
  const subtotal = cart.reduce(
    (sum, item) =>
      sum + (item.quantity * item.unitPrice - (canEditPriceOrDiscount ? item.discount : 0)),
    0
  );
  const totalAmount = Math.max(0, subtotal - effectiveOverallDiscount);
  const actualPaidAmount = isPaidAmountManual
    ? parseFloat(paidAmountInput) || 0
    : paymentMethod === 'credit'
      ? 0
      : totalAmount;
  const remainingDebt = Math.max(0, totalAmount - actualPaidAmount);

  const isDeliveryMode = Boolean(features?.delivery && orderMode === 'delivery');
  const isDeliveryOnDelivery = isDeliveryMode && deliveryPaymentMode === 'on_delivery';
  const isDeliveryPayNow = isDeliveryMode && deliveryPaymentMode === 'now';
  const requiresWalletChoice =
    !isDeliveryOnDelivery && paymentMethod === 'wallet' && activeWallets.length > 0;
  const isWalletMissing = requiresWalletChoice && !walletId;

  const handleCompleteSale = () => {
    if (saleLockRef.current) return;
    if (todayLock.locked) {
      const msg =
        todayLock.reason ||
        'الفترة الحالية مقفلة ضمن الإقفال اليومي أو الشهري ولا يمكن تسجيل فاتورة بيع.';
      setInvoiceWarning(msg);
      errorToast(msg);
      return;
    }
    if (isDrawerClosed) {
      const msg = 'الدرج مقفل حالياً! لا يمكن إصدار فاتورة بيع جديدة قبل إعادة فتح الدرج بواسطة المالك.';
      setInvoiceWarning(msg);
      errorToast(msg);
      return;
    }

    if (cart.length === 0) return;

    const zeroPriceItem = cart.find((item) => !Number.isFinite(item.unitPrice) || item.unitPrice <= 0);
    if (zeroPriceItem) {
      const msg = `لا يمكن إتمام الفاتورة لأن سعر الصنف "${zeroPriceItem.product.name}" يساوي صفراً أو غير صالح.`;
      setInvoiceWarning(msg);
      errorToast(msg);
      return;
    }

    if (features?.delivery && orderMode === 'delivery') {
      const check = validateDeliveryOrderInput({
        name: deliveryName,
        phone: deliveryPhone,
        address: deliveryAddress,
        paymentMode: deliveryPaymentMode,
      });
      if (!check.ok) {
        const msg = check.error || 'يرجى استكمال بيانات طلب الدليفري بشكل صحيح.';
        setInvoiceWarning(msg);
        errorToast(msg);
        return;
      }
      if (deliveryPaymentMode === 'now' && isWalletMissing) {
        const msg = 'اختار المحفظة اللي استلمت المبلغ.';
        setInvoiceWarning(msg);
        errorToast(msg);
        return;
      }
      setInvoiceWarning(null);
      setIsConfirmSaleOpen(true);
      return;
    }

    if (isWalletMissing) {
      const msg = 'اختار المحفظة اللي استلمت المبلغ.';
      setInvoiceWarning(msg);
      errorToast(msg);
      return;
    }

    if ((paymentMethod === 'credit' || remainingDebt > 0) && !selectedCustomerId) {
      const msg =
        'يجب اختيار عميل مسجل لإتمام البيع الآجل أو السداد الجزئي الذي يترك متبقي دين (لا يمكن تسجيل دين على «عميل نقدي»).';
      setInvoiceWarning(msg);
      errorToast(msg);
      return;
    }

    setIsConfirmSaleOpen(true);
  };

  const handleConfirmCompleteSale = async () => {
    if (saleLockRef.current || cart.length === 0) return;

    saleLockRef.current = true;
    setSaleSaveState('saving');

    try {
      const isDeliveryOrder = Boolean(features?.delivery && orderMode === 'delivery');
      let invoiceCustomerId: string | null = selectedCustomerId || null;
      let invoiceCustomerName: string | undefined = selectedCustomerId
        ? customers.find((c) => c.id === selectedCustomerId)?.name
        : undefined;
      let invoicePaymentMethod: 'cash' | 'wallet' | 'instapay' | 'credit' | 'pending' = paymentMethod;
      let invoicePaidAmount = actualPaidAmount;
      let normalizedDelivery: {
        name: string;
        phone: string;
        address: string;
        paymentMode: DeliveryPaymentMode;
      } | null = null;

      if (isDeliveryOrder) {
        const check = validateDeliveryOrderInput({
          name: deliveryName,
          phone: deliveryPhone,
          address: deliveryAddress,
          paymentMode: deliveryPaymentMode,
        });
        if (!check.ok || !check.normalized) {
          const errMsg = check.error || 'بيانات طلب الدليفري غير صالحة.';
          setIsConfirmSaleOpen(false);
          setInvoiceWarning(errMsg);
          errorToast(errMsg);
          setSaleSaveState('idle');
          saleLockRef.current = false;
          return;
        }
        normalizedDelivery = check.normalized;

        const existingCust = findDuplicatePhone(normalizedDelivery.phone, customers);
        if (existingCust) {
          invoiceCustomerId = existingCust.id;
          invoiceCustomerName = normalizedDelivery.name || existingCust.name;
        } else {
          const createdCust = await addCustomer({
            name: normalizedDelivery.name,
            phone: normalizedDelivery.phone,
            creditLimit: 0,
            notes: normalizedDelivery.address,
          });
          if (!createdCust.ok || !createdCust.customer) {
            const errMsg = createdCust.error || 'تعذر تسجيل عميل طلب الدليفري.';
            setIsConfirmSaleOpen(false);
            setInvoiceWarning(errMsg);
            errorToast(errMsg);
            setSaleSaveState('idle');
            saleLockRef.current = false;
            return;
          }
          invoiceCustomerId = createdCust.customer.id;
          invoiceCustomerName = normalizedDelivery.name || createdCust.customer.name;
        }

        const chosenNowMethod: 'cash' | 'wallet' | 'instapay' =
          paymentMethod === 'wallet' || paymentMethod === 'instapay' ? paymentMethod : 'cash';
        invoicePaymentMethod = normalizedDelivery.paymentMode === 'now' ? chosenNowMethod : 'pending';
        invoicePaidAmount = normalizedDelivery.paymentMode === 'now' ? totalAmount : 0;
      }

      const { ok, invoice, warning, error } = await createSaleInvoice({
        customerId: invoiceCustomerId,
        customerName: invoiceCustomerName,
        items: cart.map((item) => ({
          productId: item.product.id,
          preparationId: item.preparation?.id ?? null,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          discount: canEditPriceOrDiscount ? item.discount : 0,
        })),
        overallDiscount: effectiveOverallDiscount,
        paymentMethod: invoicePaymentMethod,
        walletId: invoicePaymentMethod === 'wallet' ? walletId : null,
        paidAmount: invoicePaidAmount,
      });

      if (!ok || !invoice) {
        const errMsg = error || warning || 'تعذر حفظ الفاتورة في قاعدة البيانات.';
        setIsConfirmSaleOpen(false);
        setInvoiceWarning(errMsg);
        errorToast(errMsg);
        setSaleSaveState('idle');
        saleLockRef.current = false;
        return;
      }

      let deliveryFailureMsg: string | null = null;
      if (isDeliveryOrder && normalizedDelivery && invoiceCustomerId && typeof createDeliveryOrder === 'function') {
        const deliveryRes = await createDeliveryOrder({
          invoiceId: invoice.id,
          customerId: invoiceCustomerId,
          name: normalizedDelivery.name,
          phone: normalizedDelivery.phone,
          address: normalizedDelivery.address,
          notes: deliveryNotes,
          kitchenNote: deliveryKitchenNote,
          promisedTime: deliveryPromisedTime,
          paymentMode: normalizedDelivery.paymentMode,
          driverName: deliveryDriverName,
        });
        if (!deliveryRes.ok) {
          deliveryFailureMsg = `تم حفظ الفاتورة #${invoice.invoiceNumber} ولكن تعذر إنشاء طلب الدليفري: ${
            deliveryRes.error || 'خطأ غير معروف'
          }. يمكنك إعادة المحاولة من صفحة سجل الفواتير.`;
          errorToast(deliveryFailureMsg);
        }
      }

      setIsConfirmSaleOpen(false);
      if (deliveryFailureMsg) {
        setInvoiceWarning(deliveryFailureMsg);
      } else if (warning) {
        setInvoiceWarning(warning);
      } else {
        setInvoiceWarning(null);
      }

      setCompletedInvoice(invoice);
      setCart([]);
      setQuantityDrafts({});
      setOverallDiscount(0);
      setWalletId(null);
      setIsPaidAmountManual(false);
      setPaidAmountInput('');
      setSelectedCustomerId('');
      setActiveCategoryId(null);
      setScannedHint(null);
      setPendingPrepProduct(null);
      if (isDeliveryOrder && !deliveryFailureMsg) {
        setOrderMode('pickup');
        setDeliveryName('');
        setDeliveryPhone('');
        setDeliveryAddress('');
        setDeliveryNotes('');
        setDeliveryKitchenNote('');
        setDeliveryPromisedTime('');
        setDeliveryPaymentMode('on_delivery');
        setDeliveryDriverName('');
      }
      if (!deliveryFailureMsg) {
        successToast(`تم حفظ الفاتورة #${invoice.invoiceNumber} بنجاح`);
      }
      setSaleSaveState('idle');
      saleLockRef.current = false;
    } catch (err: any) {
      const errMsg = err?.message || 'حدث خطأ غير متوقع أثناء حفظ الفاتورة.';
      setIsConfirmSaleOpen(false);
      setInvoiceWarning(errMsg);
      errorToast(errMsg);
      setSaleSaveState('idle');
      saleLockRef.current = false;
    }
  };

  return (
    <div className="space-y-4">
      {/* رأس الشاشة */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-line">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-ink-strong flex items-center gap-2">
            <ShoppingCart strokeWidth={ICON_TOKENS.strokeWidth} className="w-6 h-6 text-truffle dark:text-flame" />
            <span>نقطة البيع - فاتورة جديدة (POS)</span>
          </h1>
          <p className="text-xs text-ink-muted">
            {shopName} • اختر الصنف أو امسح الباركود بالكاميرا مباشرة
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="md"
            onClick={() => setIsScannerOpen(true)}
            className="border-flame bg-flame/15 text-ink-strong hover:bg-flame/30 font-bold"
          >
            <Camera strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
            <span>مسح الباركود بالكاميرا</span>
          </Button>
        </div>
      </div>

      {/* تنبيه إقفال الفترة (إقفال شهري أو يومي) */}
      {isPeriodLocked && (
        <div
          role="alert"
          className="p-4 sm:p-5 bg-danger-bg border-2 border-danger-border rounded-2xl text-danger-text flex items-start gap-3 shadow-card"
        >
          <Lock strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <h3 className="text-sm sm:text-base font-black">
              الفترة الحالية مقفلة — لا يمكن إصدار فواتير بيع جديدة
            </h3>
            <p className="text-xs leading-relaxed">
              {todayLock.reason || 'هذا التاريخ مقفل ضمن الإقفال اليومي أو الشهري.'}
            </p>
          </div>
        </div>
      )}

      {/* تنبيه غلق الدرج وحظر البيع */}
      {isDrawerClosed && (
        <div className="p-4 sm:p-5 bg-danger-bg border-2 border-danger-border rounded-2xl text-ink-strong flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-card">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-truffle text-truffle-ink flex items-center justify-center shrink-0">
              <Lock strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-black text-danger-text">
                الدرج مقفل حالياً - تم إيقاف إنشاء فواتير البيع
              </h3>
              <p className="text-xs text-ink mt-0.5 leading-relaxed">
                لا يمكن إنشاء أي فواتير جديدة أثناء إغلاق الدرج لمنع تسجيل حركات مالية بدون وردية نشطة.
                {lastClosedSession?.closedAt && (
                  <span className="block font-semibold mt-0.5 text-danger-text">
                    وقت إغلاق الدرج: {formatArabicDateTime(lastClosedSession.closedAt)}
                  </span>
                )}
              </p>
            </div>
          </div>

          {can('drawer.reopen') ? (
            <Button
              type="button"
              variant="danger"
              size="md"
              onClick={() => reopenDrawerSession(lastClosedSession?.id)}
              className="gap-2 shrink-0 font-bold w-full sm:w-auto"
            >
              <RotateCcw strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
              <span>إعادة فتح الدرج</span>
            </Button>
          ) : (
            <Badge variant="danger" className="shrink-0">
              صلاحية إعادة فتح الدرج للمدير فقط
            </Badge>
          )}
        </div>
      )}

      {invoiceWarning && (
        <div
          role="alert"
          className="p-3 bg-warning-bg border border-warning-border rounded-xl text-xs text-warning font-bold flex items-center gap-2"
        >
          <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0 text-warning" />
          <span>{invoiceWarning}</span>
        </div>
      )}

      {/* تخطيط الشاشة */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* عمود الكتالوج والأصناف */}
        <div className="lg:col-span-7 space-y-4">
          {scannedHint && (
            <div
              role="status"
              className="p-2.5 rounded-xl bg-info-bg border border-info-border text-xs text-ink font-semibold flex items-center justify-between gap-2"
            >
              <span className="flex items-center gap-1.5 min-w-0">
                <Info strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-info shrink-0" />
                <span className="truncate">{scannedHint}</span>
              </span>
              <button
                type="button"
                onClick={() => setScannedHint(null)}
                className="text-[11px] font-bold text-primary hover:underline shrink-0"
              >
                إخفاء
              </button>
            </div>
          )}

          <PosCategoryBrowser
            products={products}
            categories={categories}
            onAddProduct={addToCart}
            activeCategoryId={activeCategoryId}
            onActiveCategoryChange={setActiveCategoryId}
            searchQuery={searchQuery}
            onSearchQueryChange={setSearchQuery}
            canViewCategories={can('categories.view')}
          />
        </div>

        {/* عمود سلة الفاتورة والدفع */}
        <div className="lg:col-span-5 space-y-4">
          <Card className="border-line shadow-elevated">
            <CardHeader className="bg-surface-alt py-3">
              <CardTitle className="text-sm font-bold flex items-center justify-between w-full">
                <span>سلة الفاتورة ({cart.length} أصناف)</span>
                {cart.length > 0 && (
                  <button
                    onClick={() => {
                      setCart([]);
                      setQuantityDrafts({});
                    }}
                    className="text-xs text-danger-text hover:underline font-bold"
                  >
                    تفريغ السلة
                  </button>
                )}
              </CardTitle>
            </CardHeader>

            <CardContent className="p-4 space-y-4">
              {/* نوع الطلب للمطاعم: استلام من الفرع / دليفري */}
              {features?.delivery && (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-surface-alt border border-line">
                    <button
                      type="button"
                      onClick={() => setOrderMode('pickup')}
                      className={`h-9 rounded-lg text-xs font-bold transition-colors ${
                        orderMode === 'pickup'
                          ? 'bg-primary text-primary-fg'
                          : 'text-ink hover:bg-surface'
                      }`}
                    >
                      استلام من الفرع
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setOrderMode('delivery');
                        setIsAddCustomerOpen(false);
                      }}
                      className={`h-9 rounded-lg text-xs font-bold transition-colors ${
                        orderMode === 'delivery'
                          ? 'bg-primary text-primary-fg'
                          : 'text-ink hover:bg-surface'
                      }`}
                    >
                      دليفري
                    </button>
                  </div>

                  {orderMode === 'delivery' && (
                    <div className="p-3 rounded-xl bg-surface-alt border border-line space-y-2.5 text-xs">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <label htmlFor="pos-delivery-name" className="text-[11px] font-bold text-ink block mb-1">
                            اسم العميل <span className="text-danger-text">*</span>
                          </label>
                          <input
                            id="pos-delivery-name"
                            type="text"
                            value={deliveryName}
                            onChange={(e) => setDeliveryName(e.target.value)}
                            placeholder="اسم العميل"
                            className="w-full h-9 px-2.5 border border-line bg-surface text-ink-strong rounded-lg focus:outline-none focus:border-flame"
                          />
                        </div>
                        <div>
                          <label htmlFor="pos-delivery-phone" className="text-[11px] font-bold text-ink block mb-1">
                            رقم الهاتف <span className="text-danger-text">*</span>
                          </label>
                          <input
                            id="pos-delivery-phone"
                            type="tel"
                            dir="ltr"
                            value={deliveryPhone}
                            onChange={(e) => setDeliveryPhone(e.target.value)}
                            placeholder="010xxxxxxxx"
                            className="w-full h-9 px-2.5 border border-line bg-surface text-ink-strong rounded-lg font-mono focus:outline-none focus:border-flame"
                          />
                        </div>
                      </div>
                      <div>
                        <label htmlFor="pos-delivery-address" className="text-[11px] font-bold text-ink block mb-1">
                          عنوان التوصيل <span className="text-danger-text">*</span>
                        </label>
                        <input
                          id="pos-delivery-address"
                          type="text"
                          value={deliveryAddress}
                          onChange={(e) => setDeliveryAddress(e.target.value)}
                          placeholder="المنطقة، الشارع، رقم العمارة والشقة"
                          className="w-full h-9 px-2.5 border border-line bg-surface text-ink-strong rounded-lg focus:outline-none focus:border-flame"
                        />
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <span className="text-[11px] font-bold text-ink block mb-1">الدفع</span>
                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setDeliveryPaymentMode('now');
                                if (paymentMethod === 'credit') {
                                  setPaymentMethod('cash');
                                  setIsPaidAmountManual(false);
                                }
                              }}
                              className={`h-9 rounded-lg text-[11px] font-bold border transition-colors ${
                                deliveryPaymentMode === 'now'
                                  ? 'bg-primary border-primary text-primary-fg'
                                  : 'bg-surface border-line text-ink hover:bg-surface-alt'
                              }`}
                            >
                              دفع الآن
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDeliveryPaymentMode('on_delivery');
                                setWalletId(null);
                              }}
                              className={`h-9 rounded-lg text-[11px] font-bold border transition-colors ${
                                deliveryPaymentMode === 'on_delivery'
                                  ? 'bg-primary border-primary text-primary-fg'
                                  : 'bg-surface border-line text-ink hover:bg-surface-alt'
                              }`}
                            >
                              عند التسليم
                            </button>
                          </div>
                        </div>
                        <div>
                          <label htmlFor="pos-delivery-driver" className="text-[11px] font-bold text-ink block mb-1">
                            اسم المندوب (اختياري)
                          </label>
                          <input
                            id="pos-delivery-driver"
                            type="text"
                            value={deliveryDriverName}
                            onChange={(e) => setDeliveryDriverName(e.target.value)}
                            placeholder="مثال: محمد"
                            className="w-full h-9 px-2.5 border border-line bg-surface text-ink-strong rounded-lg focus:outline-none focus:border-flame"
                          />
                        </div>
                      </div>
                      <div>
                        <label htmlFor="pos-delivery-notes" className="text-[11px] font-bold text-ink block mb-1">
                          ملاحظات التوصيل (اختياري)
                        </label>
                        <input
                          id="pos-delivery-notes"
                          type="text"
                          value={deliveryNotes}
                          onChange={(e) => setDeliveryNotes(e.target.value)}
                          placeholder="مثال: رن الجرس مرتين"
                          className="w-full h-9 px-2.5 border border-line bg-surface text-ink-strong rounded-lg focus:outline-none focus:border-flame"
                        />
                      </div>
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label htmlFor="pos-delivery-kitchen-note" className="text-[11px] font-bold text-ink">
                            ملاحظة للمطبخ (اختياري)
                          </label>
                          <span className="text-[10px] text-ink-muted font-mono">
                            {deliveryKitchenNote.length}/300
                          </span>
                        </div>
                        <textarea
                          id="pos-delivery-kitchen-note"
                          rows={2}
                          maxLength={300}
                          value={deliveryKitchenNote}
                          onChange={(e) => setDeliveryKitchenNote(e.target.value)}
                          placeholder="مثال: بدون بصل، سنجاري، متقطع"
                          className="w-full p-2.5 border border-line bg-surface text-ink-strong rounded-lg focus:outline-none focus:border-flame resize-none"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="pos-delivery-promised-time"
                          className="text-[11px] font-bold text-ink flex items-center gap-1 mb-1"
                        >
                          <Clock strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5 text-ink-muted" />
                          <span>التسليم الساعة (اختياري)</span>
                        </label>
                        <input
                          id="pos-delivery-promised-time"
                          type="time"
                          value={deliveryPromisedTime}
                          onChange={(e) => setDeliveryPromisedTime(e.target.value)}
                          className="w-full h-9 px-2.5 border border-line bg-surface text-ink-strong rounded-lg focus:outline-none focus:border-flame font-mono"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* اختيار العميل مع زر إضافة عميل سريعاً (يُخفى بالكامل في وضع الدليفري) */}
              {!isDeliveryMode && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-ink flex items-center gap-1.5">
                      <User strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5 text-ink-muted" />
                      <span>العميل</span>
                    </label>
                    {can('customers.create') && (
                      <button
                        type="button"
                        onClick={() => {
                          setAddCustError('');
                          setIsAddCustomerOpen(true);
                        }}
                        className="text-xs font-bold text-danger-text dark:text-flame flex items-center gap-1 py-0.5 px-2 rounded-lg hover:bg-flame/20 transition-colors"
                      >
                        <UserPlus strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                        <span>+ إضافة عميل سريعاً</span>
                      </button>
                    )}
                  </div>
                  <select
                    value={selectedCustomerId}
                    onChange={(e) => setSelectedCustomerId(e.target.value)}
                    className="w-full h-10 px-3 text-xs sm:text-sm border border-line rounded-xl bg-surface text-ink-strong focus:outline-none focus:border-flame"
                  >
                    <option value="">عميل نقدي (بدون تسجيل حساب)</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} {c.phone ? `(${c.phone})` : ''} {c.currentBalance > 0 ? `- عليه دين: ${c.currentBalance} ج.م` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* بنود الفاتورة */}
              <div className="space-y-2 max-h-56 overflow-y-auto divide-y divide-divider">
                {cart.length === 0 ? (
                  <div className="text-center py-8 text-ink-muted text-xs">
                    السلة فارغة. اضغط على أي صنف من القائمة لإضافته.
                  </div>
                ) : (
                  <AnimatePresence initial={false}>
                    {cart.map((item) => (
                      <m.div
                        key={item.lineKey}
                        initial={LIST_ITEM_TRANSITION.initial}
                        animate={LIST_ITEM_TRANSITION.animate}
                        exit={LIST_ITEM_TRANSITION.exit}
                        transition={LIST_ITEM_TRANSITION.transition}
                        className="pt-2 flex items-center justify-between gap-2"
                      >
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <p className="text-xs font-bold text-ink-strong truncate">
                              {item.product.name}
                            </p>
                            {item.preparation && (
                              <Badge variant="info" className="text-[10px]">
                                {item.preparation.name}
                                {item.preparation.priceDelta > 0
                                  ? ` (+${item.preparation.priceDelta} ج.م)`
                                  : ''}
                              </Badge>
                            )}
                          </div>
                          <div className="flex items-center gap-2 mt-1">
                            {canEditPriceOrDiscount ? (
                              <input
                                type="number"
                                min="0.01"
                                step="0.01"
                                value={item.unitPrice}
                                onChange={(e) => {
                                  const parsed = parseFloat(e.target.value);
                                  if (!Number.isFinite(parsed) || parsed <= 0) {
                                    setInvoiceWarning(
                                      `سعر الصنف "${item.product.name}" يجب أن يكون أكبر من صفر.`
                                    );
                                    return;
                                  }
                                  updateUnitPrice(item.lineKey, parsed);
                                }}
                                className="w-20 h-7 text-xs px-1.5 border border-line bg-surface text-ink-strong rounded text-center font-bold focus:outline-none focus:border-flame"
                                title="تعديل سعر البيع لهذا البند"
                              />
                            ) : (
                              <span
                                className="inline-flex items-center gap-1 h-7 px-2 rounded border border-line bg-surface-alt text-xs font-bold font-mono text-ink-strong"
                                title="تعديل السعر يتطلب صلاحية الخصم/تعديل السعر"
                              >
                                <Lock strokeWidth={ICON_TOKENS.strokeWidth} className="w-3 h-3 text-ink-muted" />
                                <span>{item.unitPrice.toFixed(2)}</span>
                              </span>
                            )}
                            <span className="text-[11px] text-ink-muted">
                              ج.م/{item.product.unit?.trim() || 'قطعة'}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 bg-surface-alt border border-line p-1 rounded-xl">
                          <button
                            type="button"
                            onClick={() => {
                              clearQuantityDraft(item.lineKey);
                              updateQuantity(item.lineKey, -1);
                            }}
                            className="w-6 h-6 rounded-lg bg-surface flex items-center justify-center text-ink-strong hover:bg-oatmeal/60 font-bold active:scale-95 transition-transform"
                          >
                            -
                          </button>
                          <input
                            type="number"
                            inputMode="decimal"
                            step="0.001"
                            min="0.001"
                            aria-label={`كمية ${item.product.name}`}
                            value={quantityDrafts[item.lineKey] ?? item.quantity}
                            onChange={(e) => handleQuantityInputChange(item.lineKey, e.target.value)}
                            onBlur={() => clearQuantityDraft(item.lineKey)}
                            className="w-16 h-6 text-center font-bold text-xs text-ink-strong bg-surface border border-line rounded-lg px-1 focus:outline-none focus:border-flame"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              clearQuantityDraft(item.lineKey);
                              updateQuantity(item.lineKey, 1);
                            }}
                            className="w-6 h-6 rounded-lg bg-surface flex items-center justify-center text-ink-strong hover:bg-oatmeal/60 font-bold active:scale-95 transition-transform"
                          >
                            +
                          </button>
                        </div>

                        <div className="text-left min-w-[70px]">
                          <p className="text-xs font-black text-ink-strong">
                            {formatCurrency(item.quantity * item.unitPrice)}
                          </p>
                          <button
                            type="button"
                            onClick={() => removeFromCart(item.lineKey)}
                            className="text-danger-text hover:underline text-[10px] mt-0.5 font-semibold"
                          >
                            حذف
                          </button>
                        </div>
                      </m.div>
                    ))}
                  </AnimatePresence>
                )}
              </div>

              {/* طرق الدفع المصرية (تُخفى عند الدفع عند التسليم، وتعرض 3 طرق فقط عند دفع الآن في الدليفري) */}
              {!isDeliveryOnDelivery && (
                <div className="space-y-2 pt-2 border-t border-divider">
                  <label className="text-xs font-bold text-ink">طريقة السداد</label>
                  <div className={`grid ${isDeliveryPayNow ? 'grid-cols-3' : 'grid-cols-4'} gap-1.5 text-center text-xs`}>
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentMethod('cash');
                        setWalletId(null);
                        setIsPaidAmountManual(false);
                      }}
                      className={`py-2 rounded-xl font-bold border transition-colors ${paymentMethod === 'cash'
                        ? 'bg-success text-success-ink border-success'
                        : 'bg-surface-alt text-ink border-line hover:bg-oatmeal/50'
                        }`}
                    >
                      كاش
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentMethod('wallet');
                        setIsPaidAmountManual(false);
                      }}
                      className={`py-2 rounded-xl font-bold border transition-colors ${paymentMethod === 'wallet'
                        ? 'bg-primary text-primary-fg border-flame'
                        : 'bg-surface-alt text-ink border-line hover:bg-oatmeal/50'
                        }`}
                    >
                      محفظة
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentMethod('instapay');
                        setWalletId(null);
                        setIsPaidAmountManual(false);
                      }}
                      className={`py-2 rounded-xl font-bold border transition-colors ${paymentMethod === 'instapay'
                        ? 'bg-fantastic text-palladian border-fantastic'
                        : 'bg-surface-alt text-ink border-line hover:bg-oatmeal/50'
                        }`}
                    >
                      إنستاباي
                    </button>
                    {!isDeliveryPayNow && (
                      <button
                        type="button"
                        onClick={() => {
                          setPaymentMethod('credit');
                          setWalletId(null);
                          setIsPaidAmountManual(true);
                          setPaidAmountInput('0');
                        }}
                        className={`py-2 rounded-xl font-bold border transition-colors ${paymentMethod === 'credit'
                          ? 'bg-truffle text-truffle-ink border-truffle'
                          : 'bg-surface-alt text-ink border-line hover:bg-oatmeal/50'
                          }`}
                      >
                        آجل
                      </button>
                    )}
                  </div>
                  {requiresWalletChoice && (
                    <div className="space-y-1.5 pt-1" data-pos-wallet-picker="true">
                      <span className="text-xs font-bold text-ink block">المحفظة المستلمة</span>
                      <div className="flex flex-wrap gap-1.5">
                        {activeWallets.map((w) => (
                          <button
                            key={w.id}
                            type="button"
                            aria-pressed={walletId === w.id}
                            onClick={() => {
                              setWalletId(w.id);
                              setInvoiceWarning(null);
                            }}
                            className={`py-2 px-3 rounded-xl font-bold border text-xs transition-colors ${
                              walletId === w.id
                                ? 'bg-primary text-primary-fg border-flame'
                                : 'bg-surface-alt text-ink border-line hover:bg-oatmeal/50'
                            }`}
                          >
                            {w.name}
                          </button>
                        ))}
                      </div>
                      {!walletId && (
                        <p className="text-[11px] text-danger-text font-bold">
                          اختار المحفظة اللي استلمت المبلغ.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* الخصم والمبلغ المدفوع (يُخفى المبلغ المدفوع عند الدفع عند التسليم) */}
              <div className={`grid ${isDeliveryOnDelivery ? 'grid-cols-1' : 'grid-cols-2'} gap-2 pt-2 border-t border-divider`}>
                <div>
                  <label htmlFor="pos-overall-discount" className="text-[11px] font-bold text-ink">
                    خصم إضافي (ج.م)
                  </label>
                  <input
                    id="pos-overall-discount"
                    name="overallDiscount"
                    type="number"
                    min="0"
                    step="0.01"
                    disabled={!canEditPriceOrDiscount}
                    readOnly={!canEditPriceOrDiscount}
                    aria-label="خصم إضافي (ج.م)"
                    aria-describedby={!canEditPriceOrDiscount ? 'pos-discount-denied-msg' : undefined}
                    value={canEditPriceOrDiscount ? (overallDiscount || '') : '0'}
                    placeholder="0"
                    onChange={(e) => {
                      if (!canEditPriceOrDiscount) return;
                      setOverallDiscount(Math.max(0, parseFloat(e.target.value) || 0));
                    }}
                    className={`w-full h-9 px-2 text-xs border border-line rounded-lg focus:outline-none ${canEditPriceOrDiscount
                      ? 'bg-surface text-ink-strong focus:border-flame'
                      : 'bg-surface-alt text-ink-muted cursor-not-allowed opacity-70'
                      }`}
                  />
                  {!canEditPriceOrDiscount && (
                    <p
                      id="pos-discount-denied-msg"
                      className="mt-1 text-[11px] font-semibold text-ink-muted"
                    >
                      الخصم غير مصرح به لحسابك
                    </p>
                  )}
                </div>
                {!isDeliveryOnDelivery && (
                  <div>
                    <label htmlFor="pos-paid-amount" className="text-[11px] font-bold text-ink">
                      المبلغ المدفوع (ج.م)
                    </label>
                    <input
                      id="pos-paid-amount"
                      name="paidAmount"
                      type="number"
                      aria-label="المبلغ المدفوع (ج.م)"
                      value={isPaidAmountManual ? paidAmountInput : actualPaidAmount}
                      onChange={(e) => {
                        setIsPaidAmountManual(true);
                        setPaidAmountInput(e.target.value);
                      }}
                      className="w-full h-9 px-2 text-xs border border-line bg-surface rounded-lg font-bold text-success focus:outline-none focus:border-flame"
                    />
                  </div>
                )}
              </div>

              {/* ملخص المبالغ والزر الكبير */}
              <div className="bg-surface-alt border border-line p-3 rounded-xl space-y-1.5 text-xs">
                <div className="flex justify-between text-ink-muted">
                  <span>المجموع:</span>
                  <span>{formatCurrency(subtotal)}</span>
                </div>
                {effectiveOverallDiscount > 0 && (
                  <div className="flex justify-between text-danger-text font-bold">
                    <span>الخصم:</span>
                    <span>-{formatCurrency(effectiveOverallDiscount)}</span>
                  </div>
                )}
                <div className="flex justify-between text-sm font-black text-ink-strong border-t border-divider pt-1">
                  <span>الإجمالي المطلوب:</span>
                  <span className="text-truffle dark:text-flame">{formatCurrency(totalAmount)}</span>
                </div>
                {remainingDebt > 0 && (
                  <div className="flex justify-between text-danger-text font-bold border-t border-divider pt-1">
                    <span>دين يسجل على العميل:</span>
                    <span>{formatCurrency(remainingDebt)}</span>
                  </div>
                )}
              </div>

              {invoiceWarning && (
                <div
                  role="alert"
                  className="p-2.5 bg-danger-bg border border-danger-border rounded-xl text-xs text-danger-text font-bold flex items-start gap-2"
                >
                  <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{invoiceWarning}</span>
                </div>
              )}

              <Button
                size="xl"
                variant={isDrawerClosed || isPeriodLocked ? 'outline' : 'primary'}
                disabled={cart.length === 0 || isDrawerClosed || isWalletMissing}
                saveState={saleSaveState}
                savedText="تم حفظ الفاتورة"
                onClick={handleCompleteSale}
                className={`w-full h-14 text-base font-bold transition-all ${isDrawerClosed || isPeriodLocked
                  ? 'border-danger-border bg-danger-bg text-danger-text cursor-not-allowed shadow-none'
                  : 'shadow-accent'
                  }`}
              >
                {isDrawerClosed ? (
                  <>
                    <Lock strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 ml-2 text-danger-text" />
                    <span>الدرج مقفل - يرجى إعادة فتح الوردية للبيع</span>
                  </>
                ) : isPeriodLocked ? (
                  <>
                    <Lock strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 ml-2 text-danger-text" />
                    <span>الفترة مقفلة - اضغط لعرض سبب الإقفال</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 ml-2" />
                    <span>إتمام وحفظ الفاتورة ({formatCurrency(totalAmount)})</span>
                  </>
                )}
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* نافذة إضافة عميل سريعاً */}
      <Dialog
        isOpen={isAddCustomerOpen && !isDeliveryMode}
        onClose={() => setIsAddCustomerOpen(false)}
        title="إضافة عميل جديد سريعاً"
        description="سجل اسم وهاتف العميل ليتم اختياره فوراً في هذه الفاتورة"
        maxWidth="sm"
      >
        <form onSubmit={handleQuickAddCustomer} className="p-4 sm:p-5 space-y-4">
          {addCustError && (
            <div className="p-2.5 bg-danger-bg border border-danger-border rounded-xl text-xs text-danger-text font-bold">
              {addCustError}
            </div>
          )}
          <div>
            <label className="text-xs font-bold text-ink block mb-1">
              اسم العميل <span className="text-danger-text">*</span>
            </label>
            <Input
              type="text"
              placeholder="مثال: أحمد محمود"
              value={newCustName}
              onChange={(e) => setNewCustName(e.target.value)}
              required
              autoFocus
            />
          </div>

          <div>
            <label className="text-xs font-bold text-ink block mb-1">
              رقم الهاتف
            </label>
            <Input
              type="tel"
              dir="ltr"
              placeholder="010xxxxxxxx"
              value={newCustPhone}
              onChange={(e) => setNewCustPhone(e.target.value)}
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-divider">
            <Button
              type="button"
              variant="ghost"
              size="md"
              onClick={() => setIsAddCustomerOpen(false)}
            >
              إلغاء
            </Button>
            <Button type="submit" variant="primary" size="md" saveState={custSaveState}>
              حفظ واختيار العميل
            </Button>
          </div>
        </form>
      </Dialog>

      <Dialog
        isOpen={Boolean(pendingPrepProduct)}
        onClose={() => setPendingPrepProduct(null)}
        title={`اختر التجهيز: ${pendingPrepProduct?.name || ''}`}
        description={
          pendingPrepProduct
            ? `السعر الأساسي: ${formatCurrency(pendingPrepProduct.salePrice)}`
            : undefined
        }
        maxWidth="sm"
        isDirty={false}
      >
        {pendingPrepProduct && (
          <div className="space-y-2.5">
            {(features?.preparations && typeof getProductPreparations === 'function'
              ? getProductPreparations(pendingPrepProduct)
              : []
            ).map((prep) => {
              const finalPrice = Number(
                (pendingPrepProduct.salePrice + (prep.priceDelta || 0)).toFixed(2)
              );
              const deltaLabel =
                prep.priceDelta > 0
                  ? `+${Number.isInteger(prep.priceDelta) ? prep.priceDelta : prep.priceDelta.toFixed(2)} ج.م`
                  : 'بدون زيادة';
              return (
                <button
                  key={prep.id}
                  type="button"
                  onClick={() => addToCart(pendingPrepProduct, prep)}
                  className="w-full p-3 rounded-xl border border-line bg-surface hover:border-primary hover:bg-primary-tint/50 transition-colors flex items-center justify-between gap-2 text-right"
                >
                  <div className="min-w-0">
                    <span className="block text-sm font-bold text-ink-strong truncate">
                      {prep.name}
                    </span>
                    <span className="block text-[11px] text-ink-muted">{deltaLabel}</span>
                  </div>
                  <Badge variant="info" className="font-mono text-xs shrink-0">
                    {formatCurrency(finalPrice)}
                  </Badge>
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => addToCart(pendingPrepProduct, null)}
              className="w-full p-3 rounded-xl border border-dashed border-line bg-surface-alt/50 hover:bg-surface-alt transition-colors flex items-center justify-between gap-2 text-right"
            >
              <span className="text-sm font-bold text-ink">بدون تجهيز</span>
              <span className="font-mono text-xs font-bold text-ink-muted">
                {formatCurrency(pendingPrepProduct.salePrice)}
              </span>
            </button>

            <div className="flex justify-end pt-2 border-t border-divider">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setPendingPrepProduct(null)}
              >
                إلغاء
              </Button>
            </div>
          </div>
        )}
      </Dialog>

      <Dialog
        isOpen={isConfirmSaleOpen}
        onClose={() => {
          if (saleSaveState !== 'saving') setIsConfirmSaleOpen(false);
        }}
        title="تأكيد إتمام الفاتورة"
        maxWidth="sm"
        isDirty={false}
      >
        <div className="space-y-4">
          <p className="text-sm font-bold text-ink-strong leading-relaxed">
            {features?.delivery
              ? `هتفوّت فاتورة (${orderMode === 'delivery' ? 'دليفري' : 'استلام من الفرع'}) بـ ${formatCurrency(totalAmount)} فيها ${cart.length} صنف. متأكد؟`
              : `هتفوّت فاتورة بـ ${formatCurrency(totalAmount)} فيها ${cart.length} صنف. متأكد؟`}
          </p>
          <div className="flex items-center justify-end gap-2 pt-2 border-t border-divider">
            <Button
              type="button"
              variant="outline"
              size="md"
              disabled={saleSaveState === 'saving' || isWalletMissing}
              onClick={() => setIsConfirmSaleOpen(false)}
            >
              رجوع
            </Button>
            <Button
              type="button"
              variant="primary"
              size="md"
              saveState={saleSaveState}
              savedText="تم حفظ الفاتورة"
              disabled={saleSaveState === 'saving' || isWalletMissing}
              onClick={handleConfirmCompleteSale}
            >
              تأكيد وإتمام البيع
            </Button>
          </div>
        </div>
      </Dialog>

      <BarcodeScannerModal
        isOpen={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        onScan={handleBarcodeScan}
      />

      {completedInvoice && (
        <InvoicePrintView
          invoice={completedInvoice}
          showSuccessBanner={true}
          onClose={() => setCompletedInvoice(null)}
        />
      )}
    </div>
  );
}

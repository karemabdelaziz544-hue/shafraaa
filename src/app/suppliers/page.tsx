'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, m } from 'framer-motion';
import {
  Truck,
  Plus,
  Search,
  Phone,
  DollarSign,
  PackagePlus,
  Receipt,
  Camera,
  Image as ImageIcon,
  Eye,
  CheckCircle2,
  Trash2,
  BookOpen,
  Sparkles,
} from 'lucide-react';
import { useShop, Supplier, PurchaseInvoice } from '@/lib/store/shop-store';
import { Button, SaveButtonState } from '@/components/ui/button';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { TableSkeletonRows } from '@/components/ui/skeleton';
import { LIST_ITEM_TRANSITION } from '@/lib/motion';
import {
  formatCurrency,
  formatArabicDateParts,
  formatNumber,
  formatUserGreeting,
} from '@/lib/formatters';
import { buildSupplierStatement, checkNegativeExpectedCashImpact } from '@/lib/calculations';
import { findDuplicatePhone, validatePhone } from '@/lib/validation';
import { ICON_TOKENS } from '@/lib/design-tokens';
import { getShopTodayDateKey, shiftShopDateKey, toShopDateKey } from '@/lib/timezone';
import { getActiveWallets, resolveWalletName } from '@/lib/wallets';
import { useToast } from '@/components/motion/toast-provider';

interface PurchaseLineFormItem {
  isNew: boolean;
  productId: string;
  productName: string;
  quantity: number;
  quantityInput?: string;
  unitCost: number;
  salePrice: number;
}

export default function SuppliersPage() {
  const {
    shopTimezone,
    suppliers,
    products,
    purchaseInvoices,
    supplierPayments,
    shopWallets = [],
    liveExpectedCash,
    currentUserName,
    addSupplier,
    addSupplierPayment,
    createPurchaseInvoice,
    can,
    isInitialLoading,
  } = useShop();

  const { successToast } = useToast();
  const [purchaseSaveState, setPurchaseSaveState] = useState<SaveButtonState>('idle');
  const purchaseLockRef = useRef(false);

  const [activeTab, setActiveTab] = useState<'suppliers' | 'invoices'>('suppliers');
  const [searchQuery, setSearchQuery] = useState('');
  const [invoiceDayFilter, setInvoiceDayFilter] = useState<{ from: string; to: string } | null>(null);
  const [isAddSupplierOpen, setIsAddSupplierOpen] = useState(false);
  const [isPurchaseModalOpen, setIsPurchaseModalOpen] = useState(false);
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [viewingInvoice, setViewingInvoice] = useState<PurchaseInvoice | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    if (sp.get('tab') === 'invoices') {
      setActiveTab('invoices');
    }
    const invParam = sp.get('invoiceId');
    if (invParam) {
      const found = purchaseInvoices.find((inv) => inv.id === invParam);
      if (found) {
        setActiveTab('invoices');
        setViewingInvoice(found);
      }
    }
  }, [purchaseInvoices]);
  const [enlargedPhoto, setEnlargedPhoto] = useState<string | null>(null);

  const [ledgerSupplier, setLedgerSupplier] = useState<Supplier | null>(null);
  const [selectedSupplier, setSelectedSupplier] = useState<Supplier | null>(null);

  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'wallet' | 'instapay' | 'bank'>('cash');
  const [paymentWalletId, setPaymentWalletId] = useState<string | null>(null);
  const [paymentDate, setPaymentDate] = useState(() => getShopTodayDateKey());
  const activeWallets = useMemo(() => getActiveWallets(shopWallets), [shopWallets]);
  const [paymentNotes, setPaymentNotes] = useState('');
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [purchaseError, setPurchaseError] = useState<string | null>(null);

  const [newSupplierData, setNewSupplierData] = useState({
    name: '',
    phone: '',
    initialBalance: 0,
  });

  const [purchaseData, setPurchaseData] = useState<{
    items: PurchaseLineFormItem[];
    paymentMethod: 'cash' | 'wallet' | 'instapay' | 'credit' | 'bank';
    paidAmountInput: string;
    notes: string;
    invoicePhotoUrl: string | null;
  }>({
    items: [{ isNew: false, productId: '', productName: '', quantity: 1, unitCost: 0, salePrice: 0 }],
    paymentMethod: 'cash',
    paidAmountInput: '',
    notes: '',
    invoicePhotoUrl: null,
  });

  const calculatedSubtotal = Number(
    purchaseData.items
      .reduce((sum, item) => sum + item.quantity * (item.unitCost || 0), 0)
      .toFixed(2)
  );

  const effectivePaidAmount =
    purchaseData.paymentMethod === 'credit'
      ? 0
      : purchaseData.paidAmountInput.trim() === ''
        ? 0
        : Number(
          Math.min(
            calculatedSubtotal,
            Math.max(0, parseFloat(purchaseData.paidAmountInput) || 0)
          ).toFixed(2)
        );

  const updatePurchaseItem = (idx: number, updates: Partial<PurchaseLineFormItem>) => {
    const newItems = [...purchaseData.items];
    newItems[idx] = { ...newItems[idx], ...updates };
    // لا نُغيّر المبلغ المسدد تلقائياً أبداً حتى لا نُبدّل اختيار المستخدم (مثل 0 أو آجل)
    setPurchaseData((prev) => ({
      ...prev,
      items: newItems,
    }));
  };

  const addPurchaseLine = () => {
    setPurchaseData((prev) => ({
      ...prev,
      items: [
        ...prev.items,
        { isNew: false, productId: '', productName: '', quantity: 1, unitCost: 0, salePrice: 0 },
      ],
    }));
  };

  const removePurchaseLine = (idx: number) => {
    const newItems = purchaseData.items.filter((_, i) => i !== idx);
    setPurchaseData((prev) => ({
      ...prev,
      items: newItems,
    }));
  };

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => {
        setPurchaseData((prev) => ({
          ...prev,
          invoicePhotoUrl: reader.result as string,
        }));
      };
      reader.readAsDataURL(file);
    }
  };

  const filteredSuppliers = suppliers.filter((s) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return s.name.toLowerCase().includes(q) || (s.phone && s.phone.includes(q));
  });

  const todayDateKey = getShopTodayDateKey(shopTimezone);
  const yesterdayDateKey = shiftShopDateKey(todayDateKey, -1);
  const last7FromDateKey = shiftShopDateKey(todayDateKey, -6);
  const monthStartDateKey = `${todayDateKey.slice(0, 7)}-01`;
  const invoiceQuickFilters: Array<{
    key: string;
    label: string;
    range: { from: string; to: string } | null;
  }> = [
    { key: 'today', label: 'اليوم', range: { from: todayDateKey, to: todayDateKey } },
    { key: 'yesterday', label: 'أمس', range: { from: yesterdayDateKey, to: yesterdayDateKey } },
    { key: 'last7', label: 'آخر ٧ أيام', range: { from: last7FromDateKey, to: todayDateKey } },
    { key: 'thisMonth', label: 'هذا الشهر', range: { from: monthStartDateKey, to: todayDateKey } },
    { key: 'all', label: 'الكل', range: null },
  ];

  const isQuickFilterActive = (range: { from: string; to: string } | null) => {
    if (range === null) return invoiceDayFilter === null;
    return (
      invoiceDayFilter !== null &&
      invoiceDayFilter.from === range.from &&
      invoiceDayFilter.to === range.to
    );
  };

  const filteredInvoices = purchaseInvoices.filter((inv) => {
    if (invoiceDayFilter) {
      const invDay = toShopDateKey(inv.createdAt, shopTimezone);
      if (invoiceDayFilter.from && invDay < invoiceDayFilter.from) return false;
      if (invoiceDayFilter.to && invDay > invoiceDayFilter.to) return false;
    }
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      inv.invoiceNumber.toLowerCase().includes(q) ||
      inv.supplierName.toLowerCase().includes(q)
    );
  });

  const handleSaveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSupplierData.name.trim()) {
      alert('يرجى إدخال اسم المورد');
      return;
    }
    const phoneCheck = validatePhone(newSupplierData.phone, { required: false, label: 'رقم هاتف المورد' });
    if (!phoneCheck.valid) {
      alert(phoneCheck.error || 'رقم الهاتف غير صالح');
      return;
    }
    const dupSup = findDuplicatePhone(phoneCheck.normalized, suppliers);
    if (dupSup) {
      const proceed = window.confirm(
        `تنبيه: رقم الهاتف (${phoneCheck.normalized}) مسجل بالفعل للمورد "${dupSup.name}". هل تريد المتابعة وحفظ مورد جديد بنفس الرقم؟`
      );
      if (!proceed) return;
    }

    const res = await addSupplier({
      name: newSupplierData.name.trim(),
      phone: phoneCheck.normalized,
      initialBalance: newSupplierData.initialBalance,
      notes: '',
    });

    if (!res.ok) {
      alert(res.error || 'تعذر حفظ المورد في قاعدة البيانات');
      return;
    }

    setIsAddSupplierOpen(false);
    setNewSupplierData({ name: '', phone: '', initialBalance: 0 });
  };

  const handleConfirmSupplierPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSupplier) return;
    setPaymentError(null);
    const amt = parseFloat(paymentAmount);
    if (!amt || amt <= 0) return;

    if (paymentMethod === 'cash') {
      const impact = checkNegativeExpectedCashImpact({
        currentExpectedCash: liveExpectedCash,
        cashOutflow: amt,
      });
      if (impact.willBeNegative && impact.warningMessage) {
        const confirmed =
          typeof window === 'undefined' || window.confirm(impact.warningMessage);
        if (!confirmed) return;
      }
    }

    if (paymentMethod === 'wallet' && activeWallets.length > 0 && !paymentWalletId) {
      setPaymentError('اختار المحفظة اللي استلمت المبلغ.');
      return;
    }

    const res = await addSupplierPayment({
      supplierId: selectedSupplier.id,
      amount: amt,
      method: paymentMethod,
      walletId: paymentMethod === 'wallet' ? paymentWalletId : null,
      date: paymentDate,
      notes: paymentNotes,
    });

    if (!res.ok) {
      setPaymentError(res.error || 'تعذر تسجيل الدفعة للمورد في قاعدة البيانات');
      return;
    }

    setIsPaymentModalOpen(false);
    setPaymentAmount('');
    setPaymentWalletId(null);
    setPaymentNotes('');
    setPaymentError(null);
    setPaymentDate(getShopTodayDateKey());
  };

  const handleCreatePurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSupplier || purchaseLockRef.current) return;
    setPurchaseError(null);

    const validItems = purchaseData.items.filter(
      (i) => (i.productId || i.productName.trim()) && i.quantity > 0
    );
    if (validItems.length === 0) {
      setPurchaseError('يرجى إضافة صنف واحد على الأقل بالفاتورة مع تحديد الكمية والتكلفة.');
      return;
    }

    if (purchaseData.paymentMethod !== 'credit' && purchaseData.paidAmountInput.trim() === '') {
      setPurchaseError('يرجى إدخال المبلغ المسدد فعلياً (أو اضغط «سداد كامل» / «آجل (0)»).');
      return;
    }

    const parsedPaid =
      purchaseData.paymentMethod === 'credit'
        ? 0
        : parseFloat(purchaseData.paidAmountInput);
    if (!Number.isFinite(parsedPaid) || parsedPaid < 0) {
      setPurchaseError('أدخل مبلغاً مسدداً صحيحاً (0 أو أكثر).');
      return;
    }

    if (purchaseData.paymentMethod === 'cash' && parsedPaid > 0) {
      const impact = checkNegativeExpectedCashImpact({
        currentExpectedCash: liveExpectedCash,
        cashOutflow: parsedPaid,
      });
      if (impact.willBeNegative && impact.warningMessage) {
        const confirmed =
          typeof window === 'undefined' || window.confirm(impact.warningMessage);
        if (!confirmed) return;
      }
    }

    purchaseLockRef.current = true;
    setPurchaseSaveState('saving');
    try {
      const res = await createPurchaseInvoice({
        supplierId: selectedSupplier.id,
        supplierName: selectedSupplier.name,
        items: validItems.map((item) => ({
          isNew: item.isNew,
          productId: item.isNew ? undefined : item.productId,
          productName: item.isNew ? item.productName : undefined,
          quantity: item.quantity,
          unitCost: item.unitCost,
          salePrice: item.isNew ? item.salePrice : undefined,
        })),
        paymentMethod: purchaseData.paymentMethod,
        paidAmount: parsedPaid,
        invoicePhotoUrl: purchaseData.invoicePhotoUrl,
        notes: purchaseData.notes,
      });

      if (!res.ok) {
        setPurchaseError(res.error || 'تعذر حفظ فاتورة الشراء في قاعدة البيانات.');
        return;
      }

      setIsPurchaseModalOpen(false);
      setPurchaseError(null);
      setPurchaseData({
        items: [{ isNew: false, productId: '', productName: '', quantity: 1, unitCost: 0, salePrice: 0 }],
        paymentMethod: 'cash',
        paidAmountInput: '',
        notes: '',
        invoicePhotoUrl: null,
      });
      successToast('تم حفظ فاتورة الشراء وتحديث المخزون بنجاح');
    } finally {
      setPurchaseSaveState('idle');
      purchaseLockRef.current = false;
    }
  };

  const openPurchaseModal = (s: Supplier) => {
    setSelectedSupplier(s);
    setPurchaseError(null);
    setPurchaseData({
      items: [{ isNew: false, productId: '', productName: '', quantity: 1, unitCost: 0, salePrice: 0 }],
      paymentMethod: 'cash',
      paidAmountInput: '',
      notes: '',
      invoicePhotoUrl: null,
    });
    setIsPurchaseModalOpen(true);
  };

  const openPaymentModal = (s: Supplier) => {
    setSelectedSupplier(s);
    setPaymentError(null);
    setPaymentAmount(s.owedBalance > 0 ? String(s.owedBalance) : '');
    setPaymentWalletId(null);
    setPaymentDate(getShopTodayDateKey());
    setPaymentNotes('');
    setIsPaymentModalOpen(true);
  };

  const getSupplierLedger = (supplierId: string) => {
    const sup = suppliers.find((s) => s.id === supplierId);
    const statement = buildSupplierStatement({
      supplierId,
      currentOwedBalance: sup ? sup.owedBalance : 0,
      purchaseInvoices,
      supplierPayments,
      toDateKey: (raw) => toShopDateKey(raw, shopTimezone),
    });
    return statement.entries;
  };

  return (
    <div className="space-y-5">
      {/* رأس الصفحة */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-line">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-ink-strong flex items-center gap-2">
            <Truck strokeWidth={ICON_TOKENS.strokeWidth} className="w-6 h-6 text-truffle dark:text-flame" />
            <span>الموردين وفواتير الشراء وكشف الحساب</span>
          </h1>
          <p className="text-xs text-ink-muted">
            {formatUserGreeting(currentUserName)} - تسجيل فواتير التوريد (أصناف قديمة أو جديدة) وكشف حساب تفصيلي لكل مورد وسداد الدفعات
          </p>
        </div>

        <div className="flex items-center gap-2">
          {can('suppliers.manage') && (
            <Button variant="primary" size="md" onClick={() => setIsAddSupplierOpen(true)}>
              <Plus strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
              <span>إضافة مورد جديد</span>
            </Button>
          )}
        </div>
      </div>

      {/* التبديل بين التبويبات */}
      <div className="flex items-center gap-2 border-b border-line pb-2">
        <button
          onClick={() => setActiveTab('suppliers')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-colors ${activeTab === 'suppliers'
            ? 'bg-primary text-primary-fg shadow-sm'
            : 'bg-surface text-ink hover:bg-surface-alt border border-line'
            }`}
        >
          <Truck strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
          <span>الموردين وكشوف الحساب ({suppliers.length})</span>
        </button>

        <button
          onClick={() => setActiveTab('invoices')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-colors ${activeTab === 'invoices'
            ? 'bg-primary text-primary-fg shadow-sm'
            : 'bg-surface text-ink hover:bg-surface-alt border border-line'
            }`}
        >
          <Receipt strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
          <span>سجل فواتير الشراء والتوريد ({purchaseInvoices.length})</span>
        </button>
      </div>

      {/* شريط البحث */}
      <div className="relative">
        <Search strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-ink-muted absolute right-3.5 top-3" />
        <input
          type="text"
          placeholder={
            activeTab === 'suppliers'
              ? 'ابحث باسم المورد أو رقم الهاتف...'
              : 'ابحث برقم الفاتورة أو اسم المورد...'
          }
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="w-full h-11 pr-11 pl-4 rounded-xl border border-line bg-surface text-ink-strong placeholder:text-ink-muted text-sm focus:border-flame focus:outline-none focus:ring-2 focus:ring-flame/25"
        />
      </div>

      {/* التبويب 1: الموردين وكشوف الحساب */}
      {activeTab === 'suppliers' && (
        <Card>
          <CardContent className="p-0">
            {isInitialLoading && suppliers.length === 0 ? (
              <div className="p-4">
                <TableSkeletonRows columns={4} rows={3} />
              </div>
            ) : filteredSuppliers.length === 0 ? (
              <div className="p-12 text-center text-ink-muted text-sm">
                لا يوجد موردين مطابقين للبحث.
              </div>
            ) : (
              <>
                <div className="md:hidden divide-y divide-divider">
                  {filteredSuppliers.map((s) => (
                    <div key={s.id} className="p-4 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-bold text-ink-strong text-sm">{s.name}</p>
                          <p className="text-xs font-mono text-ink-muted mt-0.5">
                            {s.phone || 'غير مسجل'}
                          </p>
                        </div>
                        {s.owedBalance > 0 ? (
                          <Badge variant="danger" className="font-mono">
                            {formatCurrency(s.owedBalance)}
                          </Badge>
                        ) : (
                          <Badge variant="success">خالص</Badge>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setLedgerSupplier(s)}
                          className="text-xs gap-1 font-bold"
                        >
                          <BookOpen strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                          <span>كشف الحساب</span>
                        </Button>
                        {can('suppliers.manage') && (
                          <>
                            <Button
                              variant="primary"
                              size="sm"
                              onClick={() => openPurchaseModal(s)}
                              className="text-xs gap-1"
                            >
                              <PackagePlus strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                              <span>فاتورة توريد</span>
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => openPaymentModal(s)}
                              className="text-danger-text border-danger-border hover:bg-danger-bg text-xs font-bold gap-1"
                            >
                              <DollarSign strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                              <span>سداد دفعة</span>
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-right text-xs sm:text-sm">
                    <thead className="bg-surface-alt text-ink font-bold border-b border-line">
                      <tr>
                        <th className="p-3 sm:p-4">اسم المورد</th>
                        <th className="p-3 sm:p-4">رقم الهاتف</th>
                        <th className="p-3 sm:p-4">المستحق للمورد (دين علينا)</th>
                        <th className="p-3 sm:p-4 text-center">إجراءات المورد</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-divider">
                      {filteredSuppliers.map((s) => (
                        <tr key={s.id} className="hover:bg-surface-alt/60 transition-colors">
                          <td className="p-3 sm:p-4">
                            <p className="font-bold text-ink-strong text-sm">{s.name}</p>
                          </td>
                          <td className="p-3 sm:p-4 font-mono text-ink-muted">
                            {s.phone ? (
                              <span className="flex items-center gap-1.5">
                                <Phone strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5 text-ink-muted" />
                                <span>{s.phone}</span>
                              </span>
                            ) : (
                              <span className="text-ink-muted">غير مسجل</span>
                            )}
                          </td>
                          <td className="p-3 sm:p-4 font-mono font-black">
                            {s.owedBalance > 0 ? (
                              <span className="text-danger-text font-bold text-sm">
                                {formatCurrency(s.owedBalance)}
                              </span>
                            ) : (
                              <span className="text-success font-bold">خالص (0.00 ج.م)</span>
                            )}
                          </td>
                          <td className="p-3 sm:p-4 text-center">
                            <div className="flex items-center justify-center gap-1.5">
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => setLedgerSupplier(s)}
                                className="text-xs gap-1 font-bold"
                              >
                                <BookOpen strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                                <span>كشف الحساب</span>
                              </Button>

                              {can('suppliers.manage') && (
                                <>
                                  <Button
                                    variant="primary"
                                    size="sm"
                                    onClick={() => openPurchaseModal(s)}
                                    className="text-xs gap-1"
                                  >
                                    <PackagePlus strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                                    <span>فاتورة توريد</span>
                                  </Button>

                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => openPaymentModal(s)}
                                    className="text-danger-text border-danger-border hover:bg-danger-bg text-xs font-bold gap-1"
                                  >
                                    <DollarSign strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                                    <span>سداد دفعة</span>
                                  </Button>
                                </>
                              )}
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
      )}

      {/* التبويب 2 */}
      {activeTab === 'invoices' && (
        <div className="space-y-3">
          {/* شريط فلتر التاريخ لفواتير الموردين */}
          <div className="flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {invoiceQuickFilters.map((preset) => {
                  const active = isQuickFilterActive(preset.range);
                  return (
                    <button
                      key={preset.key}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setInvoiceDayFilter(preset.range)}
                      className={`px-3 py-1.5 rounded-pill text-xs font-bold border transition-colors ${
                        active
                          ? 'bg-primary-tint border-primary text-primary'
                          : 'bg-surface border-line text-ink-muted hover:bg-surface-alt'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <label className="inline-flex items-center gap-1.5 font-bold text-ink-muted">
                  <span>من</span>
                  <input
                    type="date"
                    aria-label="من تاريخ"
                    value={invoiceDayFilter?.from || ''}
                    onChange={(e) => {
                      const nextFrom = e.target.value;
                      const currentTo = invoiceDayFilter?.to || '';
                      setInvoiceDayFilter(
                        nextFrom || currentTo ? { from: nextFrom, to: currentTo } : null
                      );
                    }}
                    className="h-9 rounded-xl border border-line bg-surface text-ink-strong text-xs px-2"
                  />
                </label>
                <label className="inline-flex items-center gap-1.5 font-bold text-ink-muted">
                  <span>إلى</span>
                  <input
                    type="date"
                    aria-label="إلى تاريخ"
                    value={invoiceDayFilter?.to || ''}
                    onChange={(e) => {
                      const currentFrom = invoiceDayFilter?.from || '';
                      const nextTo = e.target.value;
                      setInvoiceDayFilter(
                        currentFrom || nextTo ? { from: currentFrom, to: nextTo } : null
                      );
                    }}
                    className="h-9 rounded-xl border border-line bg-surface text-ink-strong text-xs px-2"
                  />
                </label>
              </div>
            </div>

            {invoiceDayFilter !== null && (
              <div className="flex items-center gap-3 text-xs">
                <span className="font-bold text-ink-strong">
                  {filteredInvoices.length} فاتورة في الفترة المحددة
                </span>
                <button
                  type="button"
                  onClick={() => setInvoiceDayFilter(null)}
                  className="font-bold text-primary hover:underline"
                >
                  مسح الفلتر
                </button>
              </div>
            )}
          </div>

          <Card>
            <CardHeader className="py-3 bg-surface-alt border-b border-line">
              <CardTitle className="text-sm font-bold flex items-center justify-between">
                <span>جميع فواتير الشراء والتوريد المسجلة ({filteredInvoices.length})</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {isInitialLoading && purchaseInvoices.length === 0 ? (
                <div className="p-4">
                  <TableSkeletonRows columns={7} rows={3} />
                </div>
              ) : filteredInvoices.length === 0 ? (
                <div className="p-12 text-center text-ink-muted text-sm">
                  {invoiceDayFilter !== null
                    ? 'لا توجد فواتير في هذه الفترة'
                    : 'لا توجد فواتير شراء وتوريد مسجلة حتى الآن.'}
                </div>
              ) : (
                <>
                  {/* بطاقات الموبايل */}
                  <div
                    className="md:hidden divide-y divide-divider"
                    data-invoices-mobile-list="true"
                  >
                    {filteredInvoices.map((inv) => {
                      const { date, time } = formatArabicDateParts(inv.createdAt, shopTimezone);
                      return (
                        <div key={inv.id} className="p-4 space-y-3">
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-sm font-black text-ink-strong truncate">
                              {inv.supplierName}
                            </p>
                            {inv.remainingAmount > 0 ? (
                              <Badge variant="danger" className="font-mono shrink-0">
                                {formatCurrency(inv.remainingAmount)}
                              </Badge>
                            ) : (
                              <Badge variant="success" className="shrink-0">
                                مسدد بالكامل
                              </Badge>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[11px] font-mono font-bold text-ink-muted">
                              {inv.invoiceNumber}
                            </span>
                            <span className="inline-flex items-center gap-1.5">
                              <span className="text-xs font-bold text-ink-strong">{date}</span>
                              {time && (
                                <span className="text-[10px] text-ink-muted font-mono">{time}</span>
                              )}
                            </span>
                          </div>

                          <div className="grid grid-cols-3 gap-2 rounded-xl bg-surface-alt border border-line p-2.5 text-center">
                            <div>
                              <span className="block text-[10px] text-ink-muted">الإجمالي</span>
                              <span className="font-mono font-bold text-xs text-ink-strong">
                                {formatCurrency(inv.totalAmount)}
                              </span>
                            </div>
                            <div>
                              <span className="block text-[10px] text-ink-muted">المدفوع</span>
                              <span className="font-mono font-bold text-xs text-success">
                                {formatCurrency(inv.paidAmount)}
                              </span>
                            </div>
                            <div>
                              <span className="block text-[10px] text-ink-muted">المتبقي</span>
                              <span
                                className={`font-mono font-bold text-xs ${
                                  inv.remainingAmount > 0 ? 'text-danger-text' : 'text-success'
                                }`}
                              >
                                {formatCurrency(inv.remainingAmount)}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => setViewingInvoice(inv)}
                              className="flex-1 text-xs gap-1 font-bold"
                            >
                              <Eye strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                              <span>عرض الفاتورة</span>
                            </Button>
                            {inv.invoicePhotoUrl && (
                              <button
                                type="button"
                                onClick={() => setEnlargedPhoto(inv.invoicePhotoUrl || null)}
                                className="inline-flex items-center gap-1 px-2.5 h-9 rounded-control bg-info-bg border border-info-border text-ink-strong hover:border-flame text-xs font-bold transition-colors shrink-0"
                              >
                                <ImageIcon
                                  strokeWidth={ICON_TOKENS.strokeWidth}
                                  className="w-3.5 h-3.5"
                                />
                                <span>مرفقة</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* جدول سطح المكتب */}
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-right text-xs sm:text-sm">
                      <thead className="bg-surface-alt text-ink font-bold border-b border-line">
                        <tr>
                          <th className="p-3 sm:p-4">رقم الفاتورة</th>
                          <th className="p-3 sm:p-4">المورد</th>
                          <th className="p-3 sm:p-4">التاريخ</th>
                          <th className="p-3 sm:p-4">إجمالي الفاتورة</th>
                          <th className="p-3 sm:p-4">المدفوع</th>
                          <th className="p-3 sm:p-4">المتبقي دين</th>
                          <th className="p-3 sm:p-4 text-center">صورة الفاتورة</th>
                          <th className="p-3 sm:p-4 text-center">التفاصيل</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-divider">
                        {filteredInvoices.map((inv) => {
                          const { date, time } = formatArabicDateParts(inv.createdAt, shopTimezone);
                          return (
                            <tr key={inv.id} className="hover:bg-surface-alt/60 transition-colors">
                              <td className="p-3 sm:p-4 font-mono font-bold text-ink-strong">
                                {inv.invoiceNumber}
                              </td>
                              <td className="p-3 sm:p-4 font-bold text-ink">
                                {inv.supplierName}
                              </td>
                              <td className="p-3 sm:p-4 whitespace-nowrap text-right">
                                <span className="block text-xs font-bold text-ink-strong">
                                  {date}
                                </span>
                                {time && (
                                  <span className="block text-[10px] text-ink-muted font-mono">
                                    {time}
                                  </span>
                                )}
                              </td>
                              <td className="p-3 sm:p-4 font-mono font-black text-ink-strong">
                                {formatCurrency(inv.totalAmount)}
                              </td>
                              <td className="p-3 sm:p-4 font-mono text-success font-bold">
                                {formatCurrency(inv.paidAmount)}
                              </td>
                              <td className="p-3 sm:p-4 font-mono font-bold">
                                {inv.remainingAmount > 0 ? (
                                  <span className="text-danger-text font-bold">
                                    {formatCurrency(inv.remainingAmount)}
                                  </span>
                                ) : (
                                  <span className="text-success">مسدد بالكامل</span>
                                )}
                              </td>
                              <td className="p-3 sm:p-4 text-center">
                                {inv.invoicePhotoUrl ? (
                                  <button
                                    type="button"
                                    onClick={() => setEnlargedPhoto(inv.invoicePhotoUrl || null)}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-info-bg border border-info-border text-ink-strong hover:border-flame text-xs font-bold transition-colors"
                                  >
                                    <ImageIcon
                                      strokeWidth={ICON_TOKENS.strokeWidth}
                                      className="w-3.5 h-3.5"
                                    />
                                    <span>مرفقة</span>
                                  </button>
                                ) : (
                                  <span className="text-[11px] text-ink-muted">بدون صورة</span>
                                )}
                              </td>
                              <td className="p-3 sm:p-4 text-center">
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => setViewingInvoice(inv)}
                                  className="text-xs gap-1"
                                >
                                  <Eye
                                    strokeWidth={ICON_TOKENS.strokeWidth}
                                    className="w-3.5 h-3.5"
                                  />
                                  <span>عرض الفاتورة</span>
                                </Button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* نافذة كشف حساب المورد التفصيلي */}
      {ledgerSupplier && (
        <Dialog
          isOpen={true}
          onClose={() => setLedgerSupplier(null)}
          title={`كشف حساب الأستاذ العام للمورد: ${ledgerSupplier.name}`}
          maxWidth="2xl"
        >
          <div className="p-4 sm:p-6 space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="bg-surface-alt p-3.5 rounded-2xl border border-line">
                <span className="text-xs text-ink-muted block mb-0.5">رقم الهاتف:</span>
                <span className="font-mono font-bold text-ink-strong text-sm">
                  {ledgerSupplier.phone || 'غير مسجل'}
                </span>
              </div>

              <div className="bg-danger-bg p-3.5 rounded-2xl border border-danger-border">
                <span className="text-xs text-danger-text block mb-0.5">الرصيد المتبقي مستحق للمورد (دين):</span>
                <span className="font-mono font-black text-danger-text text-lg">
                  {formatCurrency(ledgerSupplier.owedBalance)}
                </span>
              </div>

              <div className="flex items-center justify-end">
                <Button
                  variant="primary"
                  size="md"
                  onClick={() => openPaymentModal(ledgerSupplier)}
                  className="w-full gap-1.5 font-bold"
                >
                  <DollarSign strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                  <span>تسجيل سداد دفعة للمورد</span>
                </Button>
              </div>
            </div>

            <div>
              <h4 className="text-xs font-bold text-ink mb-2">
                سجل الحركات المالية المتبادلة (فواتير التوريد وسدادات الدفعات):
              </h4>
              <div className="border border-line rounded-2xl overflow-hidden max-h-96 overflow-y-auto">
                <table className="w-full text-right text-xs">
                  <thead className="bg-surface-alt text-ink font-bold border-b border-line sticky top-0">
                    <tr>
                      <th className="p-2.5">التاريخ</th>
                      <th className="p-2.5">نوع الحركة</th>
                      <th className="p-2.5">البيان / طريقة السداد</th>
                      <th className="p-2.5 text-center text-danger-text">مستحق للمورد (+)</th>
                      <th className="p-2.5 text-center text-success">مسدد للمورد (-)</th>
                      <th className="p-2.5 text-left font-black text-ink-strong">الرصيد التراكمي</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-divider bg-surface">
                    {getSupplierLedger(ledgerSupplier.id).length === 0 ? (
                      <tr>
                        <td colSpan={6} className="p-8 text-center text-ink-muted">
                          لا توجد حركات مسجلة لهذا المورد حتى الآن.
                        </td>
                      </tr>
                    ) : (
                      getSupplierLedger(ledgerSupplier.id).map((row) => (
                        <tr
                          key={row.id}
                          className={
                            row.type === 'PAYMENT'
                              ? 'bg-success-bg/35 hover:bg-success-bg/60'
                              : 'hover:bg-surface-alt/60'
                          }
                        >
                          <td className="p-2.5 whitespace-nowrap text-xs font-bold text-ink-strong">
                            {formatArabicDateParts(row.dayKey || row.date, shopTimezone).date}
                          </td>
                          <td className="p-2.5 font-bold">
                            {row.type === 'OPENING' ? (
                              <Badge variant="default" className="text-[10px]">
                                رصيد افتتاحي
                              </Badge>
                            ) : row.type === 'INVOICE' ? (
                              <Badge variant="info" className="text-[10px]">
                                توريد بضاعة
                              </Badge>
                            ) : (
                              <Badge variant="success" className="text-[10px]">
                                سداد دفعة
                              </Badge>
                            )}
                          </td>
                          <td className="p-2.5 text-ink-strong">
                            <span className="font-semibold block">{row.title}</span>
                            {row.method && (
                              <span className="text-[10px] text-ink-muted">
                                طريقة:{' '}
                                {row.method === 'cash'
                                  ? 'كاش'
                                  : row.method === 'wallet'
                                  ? row.walletId
                                    ? `محفظة · ${resolveWalletName(shopWallets, row.walletId)}`
                                    : 'محفظة'
                                  : row.method === 'instapay'
                                  ? 'إنستاباي'
                                  : 'آجل/تحويل'}
                              </span>
                            )}
                          </td>
                          <td className="p-2.5 text-center font-mono font-bold text-danger-text" dir="ltr">
                            {row.debitOwed > 0 ? `+${formatCurrency(row.debitOwed)}` : '-'}
                          </td>
                          <td className="p-2.5 text-center font-mono font-bold text-success" dir="ltr">
                            {row.creditPaid > 0 ? `-${formatCurrency(row.creditPaid)}` : '-'}
                          </td>
                          <td className="p-2.5 text-left font-mono font-black text-ink-strong" dir="ltr">
                            {formatCurrency(row.runningBalance)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="flex justify-end pt-2 border-t border-divider">
              <Button variant="outline" size="md" onClick={() => setLedgerSupplier(null)}>
                إغلاق كشف الحساب
              </Button>
            </div>
          </div>
        </Dialog>
      )}

      {/* نافذة تسجيل فاتورة شراء وتوريد بضاعة */}
      {isPurchaseModalOpen && selectedSupplier && (
        <Dialog
          isOpen={true}
          onClose={() => setIsPurchaseModalOpen(false)}
          title={`تسجيل فاتورة توريد من: ${selectedSupplier.name}`}
          maxWidth="xl"
        >
          <form onSubmit={handleCreatePurchase} noValidate className="p-4 sm:p-6 space-y-5">
            <div className="p-3 bg-info-bg border border-info-border rounded-xl text-xs text-ink-strong leading-relaxed flex items-center gap-2">
              <Sparkles strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-truffle dark:text-flame shrink-0" />
              <span>
                {formatUserGreeting(currentUserName)}: يمكنك اختيار صنف موجود من الكتالوج أو كتابة اسم صنف جديد باليد وسيتم إنشاؤه في النظام تلقائياً وتوليد باركوده فوراً!
              </span>
            </div>

            <div className="space-y-3">
              <label className="text-xs font-bold text-ink-strong block">بنود الفاتورة الموردة:</label>

              <AnimatePresence initial={false}>
                {purchaseData.items.map((item, idx) => (
                  <m.div
                    key={idx}
                    initial={LIST_ITEM_TRANSITION.initial}
                    animate={LIST_ITEM_TRANSITION.animate}
                    exit={LIST_ITEM_TRANSITION.exit}
                    transition={LIST_ITEM_TRANSITION.transition}
                    className="bg-surface-alt p-3.5 rounded-2xl border border-line space-y-2.5"
                  >
                    <div className="flex items-center justify-between pb-1 border-b border-divider">
                      <span className="text-xs font-bold text-ink">بند #{idx + 1}</span>

                      <div className="inline-flex items-center gap-1 bg-surface p-1 rounded-xl border border-line text-xs">
                        <button
                          type="button"
                          onClick={() => updatePurchaseItem(idx, { isNew: false, productName: '' })}
                          className={`px-2.5 py-1 rounded-lg font-bold transition-colors ${!item.isNew
                            ? 'bg-primary text-primary-fg'
                            : 'text-ink hover:bg-surface-alt'
                            }`}
                        >
                          صنف من الكتالوج
                        </button>
                        <button
                          type="button"
                          onClick={() => updatePurchaseItem(idx, { isNew: true, productId: '' })}
                          className={`px-2.5 py-1 rounded-lg font-bold transition-colors inline-flex items-center gap-1 ${item.isNew
                            ? 'bg-fantastic text-palladian'
                            : 'text-ink hover:bg-surface-alt'
                            }`}
                        >
                          <Sparkles strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                          <span>صنف جديد (كتابة يدوية)</span>
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-12 gap-2.5 items-end">
                      <div className={item.isNew ? 'col-span-12 sm:col-span-5' : 'col-span-12 sm:col-span-6'}>
                        <label className="text-[11px] font-bold text-ink block mb-1">
                          {item.isNew ? 'اسم الصنف الجديد *' : 'اختر الصنف من الكتالوج *'}
                        </label>
                        {item.isNew ? (
                          <input
                            type="text"
                            required
                            placeholder="اكتب اسم الصنف الجديد هنا (مثال: ريموت سيارة كيا كود 4)..."
                            value={item.productName}
                            onChange={(e) => updatePurchaseItem(idx, { productName: e.target.value })}
                            className="w-full h-10 px-3 text-xs border border-flame rounded-xl bg-surface text-ink-strong placeholder:text-ink-muted font-bold focus:outline-none focus:ring-2 focus:ring-flame/25"
                          />
                        ) : (
                          <select
                            value={item.productId}
                            onChange={(e) => {
                              const pid = e.target.value;
                              const prod = products.find((p) => p.id === pid);
                              updatePurchaseItem(idx, {
                                productId: pid,
                                productName: prod ? prod.name : '',
                                unitCost: prod ? prod.costPrice : 0,
                              });
                            }}
                            className="w-full h-10 px-3 text-xs border border-line rounded-xl bg-surface text-ink-strong font-bold focus:outline-none focus:border-flame"
                            required
                          >
                            <option value="">اختر الصنف...</option>
                            {products.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name} {p.barcode ? `(${p.barcode})` : ''}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>

                      <div className="col-span-4 sm:col-span-2">
                        <label className="text-[11px] font-bold text-ink block mb-1">الكمية</label>
                        <input
                          type="number"
                          inputMode="decimal"
                          step="0.001"
                          min="0.001"
                          required
                          value={item.quantityInput ?? item.quantity}
                          onChange={(e) => {
                            const raw = e.target.value;
                            const parsed = parseFloat(raw);
                            updatePurchaseItem(idx, {
                              quantityInput: raw,
                              quantity: Number.isFinite(parsed) && parsed > 0 ? parsed : 0,
                            });
                          }}
                          onBlur={() => {
                            if (!Number.isFinite(item.quantity) || item.quantity <= 0) {
                              updatePurchaseItem(idx, { quantity: 1, quantityInput: '1' });
                            } else {
                              updatePurchaseItem(idx, { quantityInput: String(item.quantity) });
                            }
                          }}
                          className="w-full h-10 px-2 text-xs border border-line bg-surface text-ink-strong rounded-xl text-center font-bold focus:outline-none focus:border-flame"
                        />
                      </div>

                      <div className={item.isNew ? 'col-span-4 sm:col-span-2' : 'col-span-5 sm:col-span-3'}>
                        <label className="text-[11px] font-bold text-ink block mb-1">
                          سعر التكلفة (ج.م)
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          required
                          placeholder="0.00"
                          value={item.unitCost || ''}
                          onChange={(e) => {
                            const nextCost = parseFloat(e.target.value) || 0;
                            updatePurchaseItem(idx, {
                              unitCost: nextCost,
                              ...(item.isNew && (!item.salePrice || item.salePrice === Number((item.unitCost * 1.25).toFixed(2)))
                                ? { salePrice: Number((nextCost * 1.25).toFixed(2)) }
                                : {}),
                            });
                          }}
                          className="w-full h-10 px-2 text-xs border border-line bg-surface rounded-xl text-center font-black text-truffle dark:text-flame focus:outline-none focus:border-flame"
                        />
                      </div>

                      {item.isNew && (
                        <div className="col-span-4 sm:col-span-2">
                          <label className="text-[11px] font-bold text-success block mb-1">
                            سعر البيع (ج.م)
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            required
                            placeholder="0.00"
                            value={item.salePrice || ''}
                            onChange={(e) =>
                              updatePurchaseItem(idx, { salePrice: parseFloat(e.target.value) || 0 })
                            }
                            className="w-full h-10 px-2 text-xs border border-success-border bg-success-bg/40 rounded-xl text-center font-black text-success focus:outline-none focus:border-flame"
                          />
                        </div>
                      )}

                      <div className={item.isNew ? 'col-span-12 sm:col-span-1 text-center' : 'col-span-3 sm:col-span-1 text-center'}>
                        {purchaseData.items.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removePurchaseLine(idx)}
                            className="w-10 h-10 rounded-xl bg-danger-bg text-danger-text hover:bg-truffle hover:text-truffle-ink flex items-center justify-center font-bold transition-colors"
                            title="حذف هذا البند"
                          >
                            <Trash2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="text-left text-[11px] text-ink-muted font-bold pt-1 border-t border-divider">
                      إجمالي البند: {formatCurrency(item.quantity * (item.unitCost || 0))}
                    </div>
                  </m.div>
                ))}
              </AnimatePresence>

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={addPurchaseLine}
                className="text-xs gap-1.5"
              >
                <Plus strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                <span>+ إضافة صنف آخر بالفاتورة</span>
              </Button>
            </div>

            {/* إرفاق صورة فاتورة المورد */}
            <div className="p-3.5 bg-surface-alt rounded-2xl border border-line space-y-2">
              <label className="text-xs font-bold text-ink flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                  <Camera strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-truffle dark:text-flame" />
                  <span>إرفاق صورة فاتورة المورد (كاميرا أو معرض):</span>
                </span>
                {purchaseData.invoicePhotoUrl && (
                  <button
                    type="button"
                    onClick={() => setPurchaseData({ ...purchaseData, invoicePhotoUrl: null })}
                    className="text-xs text-danger-text hover:underline font-bold"
                  >
                    حذف الصورة
                  </button>
                )}
              </label>

              {purchaseData.invoicePhotoUrl ? (
                <div className="flex items-center gap-3">
                  <img
                    src={purchaseData.invoicePhotoUrl}
                    alt="معاينة الصورة"
                    className="w-20 h-20 object-cover rounded-xl border border-line"
                  />
                  <div className="text-xs text-success font-bold flex items-center gap-1">
                    <CheckCircle2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-success" />
                    <span>تم إرفاق صورة الفاتورة بنجاح</span>
                  </div>
                </div>
              ) : (
                <div className="relative border-2 border-dashed border-line hover:border-flame rounded-xl p-4 text-center cursor-pointer transition-colors bg-surface">
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={handlePhotoUpload}
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                  />
                  <div className="flex flex-col items-center justify-center gap-1">
                    <Camera strokeWidth={ICON_TOKENS.strokeWidth} className="w-6 h-6 text-ink-muted" />
                    <p className="text-xs font-bold text-ink-strong">
                      اضغط لالتقاط صورة الفاتورة بالكاميرا أو اختيارها من المعرض
                    </p>
                    <p className="text-[10px] text-ink-muted">
                      تحفظ مع الفاتورة للرجوع إليها في أي وقت
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* الحسابات وطريقة السداد */}
            <div className="bg-surface-alt border border-line p-4 rounded-2xl space-y-3">
              <div className="flex justify-between items-center text-sm font-bold text-ink-strong">
                <span>إجمالي الفاتورة المحسوب:</span>
                <span className="font-mono font-black text-base text-truffle dark:text-flame">
                  {formatCurrency(calculatedSubtotal)}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-divider">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-bold text-ink">
                      المبلغ المسدد للمورد (ج.م) *
                    </label>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={purchaseData.paymentMethod === 'credit'}
                        onClick={() =>
                          setPurchaseData({
                            ...purchaseData,
                            paidAmountInput: String(calculatedSubtotal),
                          })
                        }
                        className="text-[10px] text-truffle dark:text-flame hover:underline font-bold disabled:opacity-40"
                      >
                        سداد كامل
                      </button>
                      <span className="text-ink-muted">|</span>
                      <button
                        type="button"
                        onClick={() =>
                          setPurchaseData({
                            ...purchaseData,
                            paidAmountInput: '0',
                          })
                        }
                        className="text-[10px] text-ink-muted hover:underline"
                      >
                        آجل (0)
                      </button>
                    </div>
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    max={calculatedSubtotal > 0 ? calculatedSubtotal : undefined}
                    required={purchaseData.paymentMethod !== 'credit'}
                    disabled={purchaseData.paymentMethod === 'credit'}
                    value={purchaseData.paymentMethod === 'credit' ? '0' : purchaseData.paidAmountInput}
                    placeholder="اكتب المبلغ المسدد فعلياً (مثال: 0)"
                    onChange={(e) =>
                      setPurchaseData({
                        ...purchaseData,
                        paidAmountInput: e.target.value,
                      })
                    }
                    className="w-full h-11 px-3 text-sm border border-line rounded-xl font-black text-success bg-surface focus:outline-none focus:border-flame disabled:opacity-60 disabled:bg-surface-alt"
                  />
                  <p className="text-[10px] text-ink-muted mt-0.5">
                    {purchaseData.paymentMethod === 'credit'
                      ? 'آجل بالكامل: المسدد 0 ج.م وكامل الفاتورة يُسجَّل ديناً على حساب المورد بدون تحريك الدرج.'
                      : 'اكتب المبلغ المسدد فعلياً فقط (0 للآجل، أو جزئي، أو اضغط سداد كامل).'}
                  </p>
                </div>

                <div>
                  <label className="text-xs font-bold text-ink block mb-1">طريقة السداد</label>
                  <select
                    value={purchaseData.paymentMethod}
                    onChange={(e: any) => {
                      const nextMethod = e.target.value as
                        | 'cash'
                        | 'wallet'
                        | 'instapay'
                        | 'credit'
                        | 'bank';
                      setPurchaseData((prev) => ({
                        ...prev,
                        paymentMethod: nextMethod,
                        paidAmountInput: nextMethod === 'credit' ? '0' : prev.paidAmountInput,
                      }));
                    }}
                    className="w-full h-11 px-3 text-xs border border-line rounded-xl bg-surface text-ink-strong font-bold focus:outline-none focus:border-flame"
                  >
                    <option value="cash">نقدًا من الدرج (كاش يخصم من الوردية)</option>
                    <option value="wallet">محفظة إلكترونية</option>
                    <option value="instapay">إنستاباي</option>
                    <option value="credit">آجل بالكامل (على حساب المورد)</option>
                    <option value="bank">تحويل بنكي</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-between items-center text-xs font-black pt-2 border-t border-divider text-ink-strong">
                <span>المتبقي دين يسجل على حساب المورد:</span>
                <span className="font-mono text-sm text-danger-text">
                  {formatCurrency(Math.max(0, calculatedSubtotal - effectivePaidAmount))}
                </span>
              </div>
            </div>

            {purchaseData.paymentMethod === 'cash' && effectivePaidAmount > 0 && (() => {
              const purCashImpact = checkNegativeExpectedCashImpact({
                currentExpectedCash: liveExpectedCash,
                cashOutflow: effectivePaidAmount,
              });
              if (!purCashImpact.willBeNegative || !purCashImpact.warningMessage) return null;
              return (
                <div role="alert" className="p-3 rounded-xl bg-warning-bg border border-warning-border text-warning text-xs font-bold">
                  {purCashImpact.warningMessage}
                </div>
              );
            })()}

            {purchaseError && (
              <div role="alert" className="p-3 rounded-xl bg-danger-bg border border-danger-border text-danger-text text-xs font-bold">
                {purchaseError}
              </div>
            )}

            <Button type="submit" size="xl" variant="primary" saveState={purchaseSaveState} savedText="تم التوريد والحفظ" className="w-full font-bold shadow-accent">
              تأكيد وتوريد البضاعة للمخزن وحفظ الفاتورة
            </Button>
          </form>
        </Dialog>
      )}

      {/* نافذة سداد دفعة للمورد */}
      {isPaymentModalOpen && selectedSupplier && (
        <Dialog
          isOpen={true}
          onClose={() => setIsPaymentModalOpen(false)}
          title={`تسجيل سداد دفعة للمورد: ${selectedSupplier.name}`}
          maxWidth="md"
        >
          <form onSubmit={handleConfirmSupplierPayment} className="p-4 sm:p-5 space-y-4">
            <div className="bg-info-bg p-3 rounded-xl border border-info-border text-xs flex justify-between text-ink-strong">
              <span>إجمالي الرصيد المستحق للمورد حاليًا:</span>
              <span className="font-black text-truffle dark:text-flame text-sm">
                {formatCurrency(selectedSupplier.owedBalance)}
              </span>
            </div>

            <div>
              <label className="text-xs font-bold text-ink block mb-1">
                تاريخ السداد <span className="text-danger-text">*</span>
              </label>
              <input
                type="date"
                required
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
                className="w-full h-11 px-3 text-sm border border-line rounded-xl font-bold bg-surface text-ink-strong focus:outline-none focus:border-flame"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-ink block mb-1">
                المبلغ المسدد (ج.م) <span className="text-danger-text">*</span>
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={paymentAmount}
                onChange={(e) => setPaymentAmount(e.target.value)}
                placeholder="0.00"
                className="w-full h-11 px-3 text-sm border border-line bg-surface rounded-xl font-black text-danger-text focus:outline-none focus:border-flame"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-ink block mb-1">طريقة الصرف والسداد</label>
              <select
                value={paymentMethod}
                onChange={(e: any) => {
                  const next = e.target.value;
                  setPaymentMethod(next);
                  if (next !== 'wallet') setPaymentWalletId(null);
                  setPaymentError(null);
                }}
                className="w-full h-10 px-3 text-xs border border-line rounded-xl bg-surface text-ink-strong font-bold focus:outline-none focus:border-flame"
              >
                <option value="cash">نقدًا من الدرج (يخصم من كاش الوردية الحالية)</option>
                <option value="wallet">محفظة إلكترونية</option>
                <option value="instapay">إنستاباي</option>
                <option value="bank">تحويل بنكي</option>
              </select>
            </div>

            {paymentMethod === 'wallet' && activeWallets.length > 0 && (
              <div className="space-y-1.5" data-supplier-wallet-picker="true">
                <span className="text-xs font-bold text-ink block">المحفظة</span>
                <div className="flex flex-wrap gap-1.5">
                  {activeWallets.map((w) => (
                    <button
                      key={w.id}
                      type="button"
                      aria-pressed={paymentWalletId === w.id}
                      onClick={() => {
                        setPaymentWalletId(w.id);
                        setPaymentError(null);
                      }}
                      className={`py-2 px-3 rounded-xl font-bold border text-xs transition-colors ${
                        paymentWalletId === w.id
                          ? 'bg-primary text-primary-fg border-flame'
                          : 'bg-surface-alt text-ink border-line hover:bg-oatmeal/50'
                      }`}
                    >
                      {w.name}
                    </button>
                  ))}
                </div>
                {!paymentWalletId && (
                  <p className="text-[11px] text-danger-text font-bold">
                    اختار المحفظة اللي استلمت المبلغ.
                  </p>
                )}
              </div>
            )}

            <div>
              <label className="text-xs font-bold text-ink block mb-1">ملاحظات / رقم الإيصال</label>
              <input
                type="text"
                value={paymentNotes}
                onChange={(e) => setPaymentNotes(e.target.value)}
                placeholder="مثال: دفعة سداد تحت حساب توريد شواحن"
                className="w-full h-10 px-3 text-xs border border-line bg-surface text-ink-strong placeholder:text-ink-muted rounded-xl focus:outline-none focus:border-flame"
              />
            </div>

            {paymentMethod === 'cash' && (parseFloat(paymentAmount) || 0) > 0 && (() => {
              const payCashImpact = checkNegativeExpectedCashImpact({
                currentExpectedCash: liveExpectedCash,
                cashOutflow: parseFloat(paymentAmount) || 0,
              });
              if (!payCashImpact.willBeNegative || !payCashImpact.warningMessage) return null;
              return (
                <div role="alert" className="p-3 rounded-xl bg-warning-bg border border-warning-border text-warning text-xs font-bold">
                  {payCashImpact.warningMessage}
                </div>
              );
            })()}

            {paymentError && (
              <div role="alert" className="p-3 rounded-xl bg-danger-bg border border-danger-border text-danger-text text-xs font-bold">
                {paymentError}
              </div>
            )}

            <Button
              type="submit"
              size="lg"
              variant="danger"
              disabled={
                paymentMethod === 'wallet' && activeWallets.length > 0 && !paymentWalletId
              }
              className="w-full font-bold"
            >
              تأكيد صرف وحفظ السداد في كشف الحساب
            </Button>
          </form>
        </Dialog>
      )}

      {/* نافذة تفاصيل فاتورة الشراء */}
      {viewingInvoice && (() => {
        const viewingDateParts = formatArabicDateParts(viewingInvoice.createdAt, shopTimezone);
        const viewingTotalQty = Number(
          viewingInvoice.items
            .reduce((sum, item) => sum + Number(item.quantity || 0), 0)
            .toFixed(3)
        );
        const viewingSupplier = viewingInvoice.supplierId
          ? suppliers.find((s) => s.id === viewingInvoice.supplierId) || null
          : null;
        return (
        <Dialog
          isOpen={true}
          onClose={() => setViewingInvoice(null)}
          title={`تفاصيل فاتورة الشراء (${viewingInvoice.invoiceNumber})`}
          maxWidth="lg"
        >
          <div className="p-4 sm:p-6 space-y-5">
            <div className="bg-surface-alt p-4 rounded-2xl border border-line grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <span className="text-ink-muted block mb-0.5">رقم الفاتورة:</span>
                <span className="font-mono font-black text-ink-strong text-sm">
                  {viewingInvoice.invoiceNumber}
                </span>
              </div>
              <div>
                <span className="text-ink-muted block mb-0.5">المورد:</span>
                <span className="font-bold text-ink-strong text-sm">
                  {viewingInvoice.supplierName}
                </span>
              </div>
              <div>
                <span className="text-ink-muted block mb-0.5">تاريخ التوريد:</span>
                <span className="block text-xs font-bold text-ink-strong">
                  {viewingDateParts.date}
                </span>
                {viewingDateParts.time && (
                  <span className="block text-[10px] text-ink-muted font-mono">
                    {viewingDateParts.time}
                  </span>
                )}
              </div>
              <div>
                <span className="text-ink-muted block mb-0.5">طريقة السداد:</span>
                <Badge variant="default" className="text-xs">
                  {viewingInvoice.paymentMethod === 'cash'
                    ? 'كاش (من الدرج)'
                    : viewingInvoice.paymentMethod === 'wallet'
                      ? 'محفظة إلكترونية'
                      : viewingInvoice.paymentMethod === 'instapay'
                        ? 'إنستاباي'
                        : viewingInvoice.paymentMethod === 'credit'
                          ? 'آجل بالكامل'
                          : 'تحويل بنكي'}
                </Badge>
              </div>
              <div>
                <span className="text-ink-muted block mb-0.5">سجّلها:</span>
                <span className="font-bold text-ink-strong">
                  {viewingInvoice.createdByName || 'غير مسجل'}
                </span>
              </div>
              <div>
                <span className="text-ink-muted block mb-0.5">عدد الأصناف:</span>
                <span className="font-mono font-bold text-ink-strong">
                  {formatNumber(viewingInvoice.items.length)}
                </span>
              </div>
              <div>
                <span className="text-ink-muted block mb-0.5">إجمالي الكمية:</span>
                <span className="font-mono font-bold text-ink-strong">
                  {formatNumber(viewingTotalQty)}
                </span>
              </div>
            </div>

            <div>
              <h4 className="text-xs font-bold text-ink mb-2">الأصناف الموردة بالفاتورة:</h4>
              <div className="border border-line rounded-xl overflow-hidden">
                <table className="w-full text-right text-xs">
                  <thead className="bg-surface-alt text-ink font-bold border-b border-line">
                    <tr>
                      <th className="p-2.5">#</th>
                      <th className="p-2.5">اسم الصنف</th>
                      <th className="p-2.5 text-center">الكمية الموردة</th>
                      <th className="p-2.5 text-center">تكلفة الوحدة</th>
                      <th className="p-2.5 text-left">إجمالي البند</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-divider bg-surface">
                    {viewingInvoice.items.map((item, idx) => (
                      <tr key={idx} className="hover:bg-surface-alt/50">
                        <td className="p-2.5 text-ink-muted font-mono">{idx + 1}</td>
                        <td className="p-2.5 font-bold text-ink-strong">{item.productName}</td>
                        <td className="p-2.5 text-center font-bold text-ink font-mono">
                          {item.quantity}
                        </td>
                        <td className="p-2.5 text-center font-mono text-ink font-bold">
                          {formatCurrency(item.unitCost)}
                        </td>
                        <td className="p-2.5 text-left font-mono font-black text-truffle dark:text-flame">
                          {formatCurrency(item.lineTotal)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="bg-surface-alt p-4 rounded-2xl border border-line space-y-2 text-xs">
              <div className="flex justify-between items-center text-ink">
                <span className="font-bold">إجمالي الفاتورة:</span>
                <span className="font-mono font-black text-base text-ink-strong">
                  {formatCurrency(viewingInvoice.totalAmount)}
                </span>
              </div>
              <div className="flex justify-between items-center text-success border-t border-divider pt-1.5">
                <span className="font-bold">المبلغ المسدد:</span>
                <span className="font-mono font-bold text-sm">
                  {formatCurrency(viewingInvoice.paidAmount)}
                </span>
              </div>
              <div className="flex justify-between items-center text-danger-text border-t border-divider pt-1.5 font-bold">
                <span>المتبقي دين على المحل للمورد:</span>
                <span className="font-mono font-black text-sm">
                  {formatCurrency(viewingInvoice.remainingAmount)}
                </span>
              </div>
            </div>

            <div>
              <h4 className="text-xs font-bold text-ink mb-2 flex items-center gap-1.5">
                <Camera strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-truffle dark:text-flame" />
                <span>صورة الفاتورة المرفقة:</span>
              </h4>
              {viewingInvoice.invoicePhotoUrl ? (
                <div className="border border-line rounded-2xl p-2 bg-surface-alt flex flex-col items-center">
                  <div
                    onClick={() => setEnlargedPhoto(viewingInvoice.invoicePhotoUrl || null)}
                    className="cursor-pointer group relative overflow-hidden rounded-xl border border-line max-h-64"
                  >
                    <img
                      src={viewingInvoice.invoicePhotoUrl}
                      alt="صورة فاتورة المورد"
                      className="w-full object-contain max-h-64 rounded-xl group-hover:scale-105 transition-transform"
                    />
                    <div className="absolute inset-0 bg-abyssal/50 opacity-0 group-hover:opacity-100 flex items-center justify-center text-palladian text-xs font-bold transition-opacity">
                      انقر لتكبير الصورة
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-4 border border-dashed border-line rounded-xl text-center text-ink-muted text-xs">
                  لا توجد صورة مرفقة مع هذه الفاتورة.
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-divider">
              {viewingSupplier && (
                <Button
                  variant="outline"
                  size="md"
                  onClick={() => {
                    setViewingInvoice(null);
                    setLedgerSupplier(viewingSupplier);
                  }}
                  className="gap-1.5 font-bold"
                >
                  <BookOpen strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                  <span>كشف حساب المورد</span>
                </Button>
              )}
              <Button variant="outline" size="md" onClick={() => setViewingInvoice(null)}>
                إغلاق النافذة
              </Button>
            </div>
          </div>
        </Dialog>
        );
      })()}

      {/* نافذة تكبير الصورة */}
      {enlargedPhoto && (
        <Dialog
          isOpen={true}
          onClose={() => setEnlargedPhoto(null)}
          title="معاينة صورة فاتورة المورد"
          maxWidth="xl"
        >
          <div className="p-4 text-center">
            <img
              src={enlargedPhoto}
              alt="صورة الفاتورة بالحجم الكامل"
              className="max-h-[75vh] w-auto mx-auto rounded-xl border border-line shadow-card object-contain"
            />
            <div className="mt-3 flex justify-end">
              <Button variant="outline" size="sm" onClick={() => setEnlargedPhoto(null)}>
                إغلاق المعاينة
              </Button>
            </div>
          </div>
        </Dialog>
      )}

      {/* نافذة إضافة مورد جديد */}
      <Dialog
        isOpen={isAddSupplierOpen}
        onClose={() => setIsAddSupplierOpen(false)}
        title="إضافة مورد جديد"
        maxWidth="sm"
      >
        <form onSubmit={handleSaveSupplier} className="p-4 sm:p-5 space-y-4">
          <div>
            <label className="text-xs font-bold text-ink block mb-1">
              اسم المورد <span className="text-danger-text">*</span>
            </label>
            <Input
              type="text"
              required
              value={newSupplierData.name}
              onChange={(e) => setNewSupplierData({ ...newSupplierData, name: e.target.value })}
              placeholder="مثال: م. حسام التوريدات"
              autoFocus
            />
          </div>

          <div>
            <label className="text-xs font-bold text-ink block mb-1">رقم الهاتف</label>
            <Input
              type="tel"
              dir="ltr"
              value={newSupplierData.phone}
              onChange={(e) => setNewSupplierData({ ...newSupplierData, phone: e.target.value })}
              placeholder="01xxxxxxxxx"
            />
          </div>

          <div>
            <label className="text-xs font-bold text-ink block mb-1">
              رصيد افتتاحي مستحق للمورد (إن وجد دين سابق)
            </label>
            <Input
              type="number"
              min="0"
              step="0.01"
              value={newSupplierData.initialBalance || ''}
              onChange={(e) =>
                setNewSupplierData({
                  ...newSupplierData,
                  initialBalance: parseFloat(e.target.value) || 0,
                })
              }
              placeholder="0.00"
            />
          </div>

          <div className="pt-2 border-t border-divider flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="md"
              onClick={() => setIsAddSupplierOpen(false)}
            >
              إلغاء
            </Button>
            <Button type="submit" variant="primary" size="md">
              حفظ المورد
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}

'use client';

import React, { useMemo, useRef, useState } from 'react';
import { WalletCards, Plus, User, Edit, Trash2, AlertTriangle, Lock } from 'lucide-react';
import { useShop, OwnerWithdrawal } from '@/lib/store/shop-store';
import {
  getActiveOwners,
  getDefaultActiveOwner,
  summarizeWithdrawalsByOwner,
} from '@/lib/owners';
import { computeDailyClosePreview } from '@/lib/closing';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { TableSkeletonRows } from '@/components/ui/skeleton';
import { formatCurrency, formatArabicDate } from '@/lib/formatters';
import { ICON_TOKENS } from '@/lib/design-tokens';
import { getShopTodayDateKey } from '@/lib/timezone';
import { validateNumberField } from '@/lib/validation';
import { useToast } from '@/components/motion/toast-provider';

export default function WithdrawalsPage() {
  const {
    shopTimezone,
    shopOwners,
    ownerWithdrawals,
    drawerSessions,
    salesInvoices,
    salesReturns,
    onlineOrders,
    shippingSettlements,
    expenses,
    supplierPayments,
    employeeTransactions,
    closingAdjustments,
    invoicePayments = [],
    addOwnerWithdrawal,
    updateOwnerWithdrawal,
    deleteOwnerWithdrawal,
    isDateLocked,
    can,
    isInitialLoading,
  } = useShop();

  const { successToast } = useToast();
  const saveLockRef = useRef(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingWithdrawal, setEditingWithdrawal] = useState<OwnerWithdrawal | null>(null);
  const [selectedOwnerFilter, setSelectedOwnerFilter] = useState<string>('all');
  const [formError, setFormError] = useState<string | null>(null);
  const [formData, setFormData] = useState<{
    ownerId: string;
    amountInput: string;
    paymentMethod: 'cash' | 'wallet' | 'instapay';
    date: string;
    reason: string;
  }>({
    ownerId: '',
    amountInput: '',
    paymentMethod: 'cash',
    date: getShopTodayDateKey(shopTimezone),
    reason: 'مصاريف شخصية',
  });

  const activeOwners = useMemo(() => getActiveOwners(shopOwners), [shopOwners]);
  const defaultActiveOwner = useMemo(() => getDefaultActiveOwner(shopOwners), [shopOwners]);
  const ownerNameById = useMemo(
    () => new Map(shopOwners.map((o) => [o.id, o.name])),
    [shopOwners]
  );

  const withdrawalsSummary = useMemo(
    () => summarizeWithdrawalsByOwner(shopOwners, ownerWithdrawals, { includeZero: true }),
    [shopOwners, ownerWithdrawals]
  );

  const filteredWithdrawals = useMemo(() => {
    if (selectedOwnerFilter === 'all') return ownerWithdrawals;
    return ownerWithdrawals.filter((w) => w.ownerId === selectedOwnerFilter);
  }, [ownerWithdrawals, selectedOwnerFilter]);

  const modalOwnerOptions = useMemo(() => {
    if (!editingWithdrawal) return activeOwners;
    const hasCurrent = activeOwners.some((o) => o.id === editingWithdrawal.ownerId);
    if (hasCurrent) return activeOwners;
    const currentOwner = shopOwners.find((o) => o.id === editingWithdrawal.ownerId);
    return currentOwner ? [currentOwner, ...activeOwners] : activeOwners;
  }, [activeOwners, editingWithdrawal, shopOwners]);

  // النقدية المتاحة فعلياً بالدرج في التاريخ المختار (مع استبعاد القيد الجاري تعديله)
  const availableDrawerCash = useMemo(() => {
    const preview = computeDailyClosePreview({
      closeDate: formData.date || getShopTodayDateKey(shopTimezone),
      timeZone: shopTimezone,
      drawerSessions,
      ownerWithdrawals: ownerWithdrawals.filter(
        (w) => !editingWithdrawal || w.id !== editingWithdrawal.id
      ),
      salesInvoices,
      salesReturns,
      onlineOrders,
      shippingSettlements,
      expenses,
      supplierPayments,
      employeeTransactions,
      closingAdjustments,
      invoicePayments,
    });
    return Math.max(0, preview.expectedCash);
  }, [
    formData.date,
    shopTimezone,
    drawerSessions,
    ownerWithdrawals,
    editingWithdrawal,
    salesInvoices,
    salesReturns,
    onlineOrders,
    shippingSettlements,
    expenses,
    supplierPayments,
    employeeTransactions,
    closingAdjustments,
    invoicePayments,
  ]);

  const openAddModal = () => {
    setEditingWithdrawal(null);
    setFormError(null);
    setFormData({
      ownerId: defaultActiveOwner?.id || '',
      amountInput: '',
      paymentMethod: 'cash',
      date: getShopTodayDateKey(shopTimezone),
      reason: 'مصاريف شخصية',
    });
    setIsModalOpen(true);
  };

  const openEditModal = (w: OwnerWithdrawal) => {
    setEditingWithdrawal(w);
    setFormError(null);
    setFormData({
      ownerId: w.ownerId || defaultActiveOwner?.id || '',
      amountInput: String(w.amount),
      paymentMethod: w.paymentMethod,
      date: w.date,
      reason: w.reason,
    });
    setIsModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saveLockRef.current) return;
    setFormError(null);

    if (!formData.ownerId) {
      setFormError('يرجى اختيار المالك');
      return;
    }

    const amtCheck = validateNumberField(formData.amountInput, 'المبلغ المطلوب سحبه', {
      required: true,
      strictlyPositive: true,
    });
    if (!amtCheck.valid) {
      setFormError(amtCheck.error || 'يرجى إدخال مبلغ صحيح أكبر من صفر');
      return;
    }

    if (!formData.reason.trim()) {
      setFormError('يرجى إدخال سبب / غرض السحب');
      return;
    }

    if (formData.paymentMethod === 'cash' && amtCheck.value > availableDrawerCash + 0.009) {
      setFormError(
        `لا يمكن سحب ${formatCurrency(amtCheck.value)} نقداً لأن النقدية المتاحة بالدرج في يوم ${formData.date} هي ${formatCurrency(availableDrawerCash)} فقط.`
      );
      return;
    }

    saveLockRef.current = true;
    setIsSaving(true);
    try {
      const wasEditing = Boolean(editingWithdrawal);
      const res = editingWithdrawal
        ? await updateOwnerWithdrawal(editingWithdrawal.id, {
            ownerId: formData.ownerId,
            amount: amtCheck.value,
            paymentMethod: formData.paymentMethod,
            date: formData.date,
            reason: formData.reason.trim(),
          })
        : await addOwnerWithdrawal({
            ownerId: formData.ownerId,
            amount: amtCheck.value,
            paymentMethod: formData.paymentMethod,
            date: formData.date,
            reason: formData.reason.trim(),
          });

      if (!res.ok) {
        setFormError(res.error || 'تعذر حفظ مسحوبات المالك في قاعدة البيانات');
        return;
      }
      setIsModalOpen(false);
      setEditingWithdrawal(null);
      setFormError(null);
      setFormData({
        ownerId: defaultActiveOwner?.id || '',
        amountInput: '',
        paymentMethod: 'cash',
        date: getShopTodayDateKey(shopTimezone),
        reason: 'مصاريف شخصية',
      });
      successToast(
        wasEditing ? 'تم تحديث قيد المسحوبات بنجاح' : 'تم تسجيل مسحوبات المالك بنجاح'
      );
    } finally {
      setIsSaving(false);
      saveLockRef.current = false;
    }
  };

  const handleDelete = async (w: OwnerWithdrawal) => {
    const ok = window.confirm(
      `هل أنت متأكد من حذف قيد المسحوبات بقيمة ${formatCurrency(w.amount)} (${w.reason})؟ سيتم عكس أثره على الدرج وتوثيق الحذف في سجل التدقيق.`
    );
    if (!ok) return;
    const res = await deleteOwnerWithdrawal(w.id);
    if (!res.ok) {
      setFormError(res.error || 'تعذر حذف قيد المسحوبات');
    }
  };

  const paymentMethodLabel = (m: OwnerWithdrawal['paymentMethod']) =>
    m === 'cash' ? 'نقدًا من الدرج' : m === 'wallet' ? 'محفظة إلكترونية' : 'إنستاباي';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-line">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-ink-strong flex items-center gap-2">
            <WalletCards strokeWidth={ICON_TOKENS.strokeWidth} className="w-6 h-6 text-truffle dark:text-flame" />
            <span>مسحوبات الملاك الشخصية</span>
          </h1>
          <p className="text-xs text-ink-muted">
            قاعدة محاسبية صارمة: مسحوبات المالك تُخصم من النقدية بحد أقصى الرصيد المتاح بالدرج، ولا تُعتبر مصروفاً في قائمة الدخل.
          </p>
        </div>

        {can('withdrawals.create') && (
          <Button variant="primary" size="md" onClick={openAddModal}>
            <Plus strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
            <span>تسجيل سحب شخصي</span>
          </Button>
        )}
      </div>

      {/* إجمالي المسحوبات العام وتفصيل كل مالك */}
      <div className="space-y-3">
        <div className="bg-warning-bg border border-warning-border p-4 rounded-2xl flex items-center justify-between">
          <div>
            <span className="text-xs font-bold text-warning">إجمالي مسحوبات الملاك المسجلة</span>
            <p className="text-xl font-black text-ink-strong">
              {formatCurrency(withdrawalsSummary.overallTotal)}
            </p>
          </div>
          <User strokeWidth={ICON_TOKENS.strokeWidth} className="w-8 h-8 text-warning" />
        </div>

        {withdrawalsSummary.byOwner.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {withdrawalsSummary.byOwner.map((row) => (
              <div
                key={row.ownerId}
                className="p-3.5 rounded-xl bg-surface border border-line flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <p className="text-xs font-bold text-ink-strong truncate">{row.ownerName}</p>
                  <p className="text-[11px] text-ink-muted">{row.count} سحب</p>
                </div>
                <span className="font-mono font-black text-sm text-danger-text shrink-0">
                  {formatCurrency(row.total)}
                </span>
              </div>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 bg-surface p-3 rounded-xl border border-line">
          <label htmlFor="owner-filter" className="text-xs font-bold text-ink">
            تصفية حسب المالك:
          </label>
          <select
            id="owner-filter"
            aria-label="تصفية حسب المالك"
            value={selectedOwnerFilter}
            onChange={(e) => setSelectedOwnerFilter(e.target.value)}
            className="h-9 px-3 text-xs border border-line bg-surface-alt text-ink-strong rounded-lg font-bold focus:outline-none focus:border-flame"
          >
            <option value="all">جميع الملاك</option>
            {shopOwners.map((owner) => (
              <option key={owner.id} value={owner.id}>
                {owner.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          {isInitialLoading ? (
            <TableSkeletonRows columns={6} rows={4} />
          ) : filteredWithdrawals.length === 0 ? (
            <div className="p-10 text-center text-ink-muted text-xs">
              {ownerWithdrawals.length === 0
                ? 'لا توجد مسحوبات شخصية مسجلة.'
                : 'لا توجد مسحوبات مسجلة لهذا المالك.'}
            </div>
          ) : (
            <table className="w-full text-right text-xs sm:text-sm">
              <thead className="bg-surface-alt text-ink font-bold border-b border-line">
                <tr>
                  <th className="p-3 sm:p-4">التاريخ</th>
                  <th className="p-3 sm:p-4">المالك</th>
                  <th className="p-3 sm:p-4">المبلغ المسحوب</th>
                  <th className="p-3 sm:p-4">طريقة السحب</th>
                  <th className="p-3 sm:p-4">السبب / الغرض</th>
                  {can('withdrawals.create') && <th className="p-3 sm:p-4 text-center">إجراءات</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-divider">
                {filteredWithdrawals.map((w) => {
                  const lockInfo = isDateLocked(w.date);
                  const displayOwnerName = ownerNameById.get(w.ownerId) || w.ownerName;
                  return (
                    <tr key={w.id} className="hover:bg-surface-alt/60 transition-colors">
                      <td className="p-3 sm:p-4 font-mono text-ink-muted">{formatArabicDate(w.date)}</td>
                      <td className="p-3 sm:p-4 font-bold text-ink-strong">{displayOwnerName}</td>
                      <td className="p-3 sm:p-4 font-mono font-black text-danger-text">
                        {formatCurrency(w.amount)}
                      </td>
                      <td className="p-3 sm:p-4 text-ink-muted">{paymentMethodLabel(w.paymentMethod)}</td>
                      <td className="p-3 sm:p-4 text-ink">{w.reason}</td>
                      {can('withdrawals.create') && (
                        <td className="p-3 sm:p-4 text-center">
                          {lockInfo.locked ? (
                            <span
                              className="inline-flex items-center gap-1 text-[11px] text-ink-muted font-semibold"
                              title={lockInfo.reason}
                            >
                              <Lock strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                              <span>مقفل</span>
                            </span>
                          ) : (
                            <div className="inline-flex items-center gap-1">
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => openEditModal(w)}
                                title="تعديل قيد المسحوبات"
                              >
                                <Edit strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-ink" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => void handleDelete(w)}
                                title="حذف قيد المسحوبات"
                              >
                                <Trash2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-danger-text" />
                              </Button>
                            </div>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      {/* نافذة تسجيل / تعديل سحب شخصي */}
      {isModalOpen && (
        <Dialog
          isOpen={true}
          onClose={() => setIsModalOpen(false)}
          title={
            editingWithdrawal
              ? 'تعديل مسحوبات المالك'
              : 'تسجيل مسحوبات شخصية للمالك'
          }
          maxWidth="md"
        >
          <form onSubmit={handleSave} noValidate className="space-y-4">
            <div>
              <label htmlFor="withdrawal-owner-select" className="text-xs font-bold text-ink block mb-1">
                المالك *
              </label>
              <select
                id="withdrawal-owner-select"
                aria-label="المالك"
                required
                value={formData.ownerId}
                onChange={(e) => {
                  setFormError(null);
                  setFormData({ ...formData, ownerId: e.target.value });
                }}
                className="w-full h-11 px-3 text-sm border border-line bg-surface text-ink-strong rounded-xl font-bold focus:outline-none focus:border-flame"
              >
                <option value="">اختر المالك...</option>
                {modalOwnerOptions.map((owner) => (
                  <option key={owner.id} value={owner.id}>
                    {owner.name}
                    {!owner.isActive ? ' (موقوف)' : ''}
                  </option>
                ))}
              </select>
            </div>
            <div className="p-3 bg-info-bg border border-info-border rounded-xl text-xs text-ink-strong space-y-1">
              <p>
                تذكير: هذا المبلغ يُخصم من نقدية الدرج أو المحفظة لكنه محفوظ بشكل مستقل ولا يقلل من صافي أرباح مبيعاتك.
              </p>
              {formData.paymentMethod === 'cash' && (
                <p className="font-bold text-primary">
                  النقدية المتاحة فعلياً بالدرج ليوم {formData.date}: {formatCurrency(availableDrawerCash)}
                </p>
              )}
            </div>

            {formError && (
              <div
                role="alert"
                className="p-3 bg-danger-bg border border-danger-border rounded-xl text-xs text-danger-text font-bold flex items-start gap-2"
              >
                <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{formError}</span>
              </div>
            )}

            <div>
              <label className="text-xs font-bold text-ink block mb-1">المبلغ المطلوب سحبه (ج.م) *</label>
              <input
                type="number"
                step="0.01"
                value={formData.amountInput}
                onChange={(e) => {
                  setFormError(null);
                  setFormData({ ...formData, amountInput: e.target.value });
                }}
                placeholder="0.00"
                className="w-full h-11 px-3 text-sm border border-line bg-surface rounded-xl font-black text-danger-text focus:outline-none focus:border-flame"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-bold text-ink block mb-1">جهة السحب</label>
                <select
                  value={formData.paymentMethod}
                  onChange={(e) => {
                    setFormError(null);
                    setFormData({
                      ...formData,
                      paymentMethod: e.target.value as 'cash' | 'wallet' | 'instapay',
                    });
                  }}
                  className="w-full h-10 px-3 text-xs border border-line bg-surface text-ink-strong rounded-xl focus:outline-none focus:border-flame"
                >
                  <option value="cash">نقدًا من الدرج (يخصم من كاش اليومية)</option>
                  <option value="wallet">محفظة إلكترونية</option>
                  <option value="instapay">إنستاباي</option>
                </select>
              </div>

              <div>
                <label className="text-xs font-bold text-ink block mb-1">التاريخ</label>
                <input
                  type="date"
                  value={formData.date}
                  onChange={(e) => {
                    setFormError(null);
                    setFormData({ ...formData, date: e.target.value });
                  }}
                  className="w-full h-10 px-3 text-xs border border-line bg-surface text-ink-strong rounded-xl focus:outline-none focus:border-flame"
                />
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-ink block mb-1">سبب / غرض السحب *</label>
              <input
                type="text"
                value={formData.reason}
                onChange={(e) => {
                  setFormError(null);
                  setFormData({ ...formData, reason: e.target.value });
                }}
                placeholder="مثال: مصاريف بيت شخصية"
                className="w-full h-10 px-3 text-xs border border-line bg-surface text-ink-strong placeholder:text-ink-muted rounded-xl focus:outline-none focus:border-flame"
              />
            </div>

            <Button type="submit" size="lg" variant="danger" isLoading={isSaving} disabled={isSaving} className="w-full font-bold">
              {editingWithdrawal ? 'حفظ تعديل السحب' : 'تأكيد سحب المبلغ'}
            </Button>
          </form>
        </Dialog>
      )}
    </div>
  );
}

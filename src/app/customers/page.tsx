'use client';

import React, { useState } from 'react';
import {
  Users,
  Plus,
  Search,
  DollarSign,
  AlertTriangle,
} from 'lucide-react';
import { useShop, Customer } from '@/lib/store/shop-store';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Dialog } from '@/components/ui/dialog';
import { TableSkeletonRows } from '@/components/ui/skeleton';
import { formatCurrency, formatArabicDateTime, formatUserGreeting } from '@/lib/formatters';
import { ICON_TOKENS } from '@/lib/design-tokens';
import {
  validatePhone,
  findDuplicatePhone,
  validateNumberField,
  MAX_SAFE_MONEY,
} from '@/lib/validation';

export default function CustomersPage() {
  const { customers, salesInvoices, addCustomer, addCustomerPayment, currentUserName, can, isInitialLoading } = useShop();

  const [searchQuery, setSearchQuery] = useState('');
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'wallet' | 'instapay'>('cash');
  const [paymentNotes, setPaymentNotes] = useState('');

  const [customerFormError, setCustomerFormError] = useState<string | null>(null);
  const [paymentFormError, setPaymentFormError] = useState<string | null>(null);

  const [newCustomerData, setNewCustomerData] = useState({
    name: '',
    phone: '',
    creditLimit: '',
    initialBalance: '',
    notes: '',
  });

  const duplicateCustomerByPhone = findDuplicatePhone(newCustomerData.phone, customers);

  const filteredCustomers = customers.filter((c) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return c.name.toLowerCase().includes(q) || (c.phone && c.phone.includes(q));
  });

  const handleSaveCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    setCustomerFormError(null);

    if (!newCustomerData.name.trim()) {
      setCustomerFormError('اسم العميل مطلوب.');
      return;
    }

    const phoneCheck = validatePhone(newCustomerData.phone, { required: false });
    if (!phoneCheck.valid) {
      setCustomerFormError(phoneCheck.error || 'رقم الهاتف غير صالح.');
      return;
    }

    const creditLimitCheck = validateNumberField(newCustomerData.creditLimit, 'سقف الائتمان', {
      required: false,
      min: 0,
      max: MAX_SAFE_MONEY,
    });
    if (!creditLimitCheck.valid) {
      setCustomerFormError(creditLimitCheck.error || 'قيمة سقف الائتمان غير صالحة.');
      return;
    }

    const initialBalanceCheck = validateNumberField(
      newCustomerData.initialBalance,
      'الرصيد الافتتاحي',
      {
        required: false,
        min: 0,
        max: MAX_SAFE_MONEY,
      }
    );
    if (!initialBalanceCheck.valid) {
      setCustomerFormError(initialBalanceCheck.error || 'قيمة الرصيد الافتتاحي غير صالحة.');
      return;
    }

    if (duplicateCustomerByPhone) {
      const proceed = window.confirm(
        `رقم الهاتف "${phoneCheck.normalized}" مسجل بالفعل للعميل "${duplicateCustomerByPhone.name}". هل تريد حفظ عميل جديد بنفس الرقم؟`
      );
      if (!proceed) return;
    }

    const res = await addCustomer({
      name: newCustomerData.name.trim(),
      phone: phoneCheck.normalized,
      creditLimit: creditLimitCheck.value,
      initialBalance: initialBalanceCheck.value,
      notes: newCustomerData.notes,
    });

    if (!res.ok) {
      setCustomerFormError(res.error || 'تعذر حفظ العميل في قاعدة البيانات. راجع القيم المدخلة.');
      return;
    }

    setIsAddModalOpen(false);
    setCustomerFormError(null);
    setNewCustomerData({ name: '', phone: '', creditLimit: '', initialBalance: '', notes: '' });
  };

  const handleConfirmPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCustomer) return;
    setPaymentFormError(null);

    const amtCheck = validateNumberField(paymentAmount, 'المبلغ المحصل', {
      required: true,
      min: 0.01,
      max: selectedCustomer.currentBalance,
      strictlyPositive: true,
    });
    if (!amtCheck.valid) {
      setPaymentFormError(amtCheck.error || 'يرجى إدخال مبلغ تحصيل صحيح.');
      return;
    }

    const res = await addCustomerPayment(selectedCustomer.id, amtCheck.value, paymentMethod, paymentNotes);
    if (!res.ok) {
      setPaymentFormError(res.error || 'تعذر تسجيل الدفعة في قاعدة البيانات.');
      return;
    }
    setIsPaymentModalOpen(false);
    setPaymentFormError(null);
    setPaymentAmount('');
    setPaymentNotes('');
  };

  const customerInvoices = selectedCustomer
    ? salesInvoices.filter(
        (inv) => inv.customerId === selectedCustomer.id && inv.paymentMethod !== 'pending'
      )
    : [];

  return (
    <div className="space-y-5">
      {/* رأس الصفحة */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-line">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-ink-strong flex items-center gap-2">
            <Users strokeWidth={ICON_TOKENS.strokeWidth} className="w-6 h-6 text-truffle dark:text-flame" />
            <span>العملاء وحسابات الديون والائتمان</span>
          </h1>
          <p className="text-xs text-ink-muted">
            {formatUserGreeting(currentUserName)} - متابعة دقيقة لسقف ائتمان كل عميل ومديونياته وتحصيل الدفعات
          </p>
        </div>

        {can('customers.create') && (
          <Button variant="primary" size="md" onClick={() => setIsAddModalOpen(true)}>
            <Plus strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
            <span>إضافة عميل جديد</span>
          </Button>
        )}
      </div>

      {/* البحث */}
      <div className="relative">
        <Search strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-ink-muted absolute right-3.5 top-3" />
        <input
          type="text"
          placeholder="ابحث باسم العميل أو رقم هاتفه..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="w-full h-11 pr-11 pl-4 rounded-xl border border-line bg-surface text-ink-strong placeholder:text-ink-muted text-sm focus:border-flame focus:outline-none focus:ring-2 focus:ring-flame/25"
        />
      </div>

      {/* جدول العملاء وبطاقات الموبايل */}
      <Card>
        <CardContent className="p-0">
          {isInitialLoading && customers.length === 0 ? (
            <div className="p-4">
              <TableSkeletonRows columns={5} rows={3} />
            </div>
          ) : filteredCustomers.length === 0 ? (
            <div className="p-12 text-center text-ink-muted text-sm">
              لا يوجد عملاء مسجلين حالياً.
            </div>
          ) : (
            <>
              {/* عرض البطاقات المتراصة على الموبايل بحيث يظهر عمود "حالة الحساب" كاملاً دون قص */}
              <div className="md:hidden divide-y divide-divider">
                {filteredCustomers.map((c) => {
                  const isOverLimit = c.creditLimit > 0 && c.currentBalance > c.creditLimit;
                  return (
                    <div key={c.id} className="p-4 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-bold text-ink-strong text-sm truncate">{c.name}</p>
                          <p className="text-xs font-mono text-ink-muted mt-0.5">
                            {c.phone || 'بدون هاتف'}
                          </p>
                          {c.notes && <p className="text-[11px] text-ink-muted mt-0.5">{c.notes}</p>}
                        </div>
                        <div className="shrink-0">
                          {isOverLimit ? (
                            <Badge variant="danger" className="gap-1">
                              <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                              <span>تجاوز الحد بمبلغ {formatCurrency(c.currentBalance - c.creditLimit)}</span>
                            </Badge>
                          ) : c.currentBalance > 0 ? (
                            <Badge variant="warning">عليه مديونية</Badge>
                          ) : (
                            <Badge variant="success">خالص</Badge>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2 p-2.5 rounded-xl bg-surface-alt border border-divider text-xs">
                        <div>
                          <span className="text-ink-muted block text-[11px]">المديونية الحالية</span>
                          <span className="font-mono font-black text-danger-text">
                            {formatCurrency(c.currentBalance)}
                          </span>
                        </div>
                        <div>
                          <span className="text-ink-muted block text-[11px]">حد الائتمان</span>
                          <span className="font-mono font-bold text-ink-strong">
                            {c.creditLimit > 0 ? formatCurrency(c.creditLimit) : 'غير محدد'}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center justify-end gap-2">
                        {c.currentBalance > 0 && can('customers.collect_payment') && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setSelectedCustomer(c);
                              setIsPaymentModalOpen(true);
                            }}
                            className="text-success border-success-border hover:bg-success-bg"
                          >
                            <DollarSign strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5 ml-1" />
                            <span>تحصيل دفعة</span>
                          </Button>
                        )}
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => setSelectedCustomer(c)}
                          className="text-xs font-bold"
                        >
                          كشف الحساب
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* جدول الشاشات المتوسطة والكبيرة */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-right text-xs sm:text-sm">
                  <thead className="bg-surface-alt text-ink font-bold border-b border-line">
                    <tr>
                      <th className="p-3 sm:p-4">اسم العميل</th>
                      <th className="p-3 sm:p-4">الهاتف</th>
                      <th className="p-3 sm:p-4">حد الائتمان</th>
                      <th className="p-3 sm:p-4">المديونية الحالية</th>
                      <th className="p-3 sm:p-4">حالة الحساب</th>
                      <th className="p-3 sm:p-4 text-center">إجراءات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-divider">
                    {filteredCustomers.map((c) => {
                      const isOverLimit = c.creditLimit > 0 && c.currentBalance > c.creditLimit;
                      return (
                        <tr key={c.id} className="hover:bg-surface-alt/60 transition-colors">
                          <td className="p-3 sm:p-4">
                            <p className="font-bold text-ink-strong">{c.name}</p>
                            {c.notes && <p className="text-[11px] text-ink-muted">{c.notes}</p>}
                          </td>
                          <td className="p-3 sm:p-4 font-mono text-ink-muted">
                            {c.phone || 'غير مسجل'}
                          </td>
                          <td className="p-3 sm:p-4 font-mono text-ink-muted">
                            {c.creditLimit > 0 ? formatCurrency(c.creditLimit) : 'غير محدد'}
                          </td>
                          <td className="p-3 sm:p-4 font-mono font-black text-danger-text">
                            {formatCurrency(c.currentBalance)}
                          </td>
                          <td className="p-3 sm:p-4">
                            {isOverLimit ? (
                              <Badge variant="danger" className="gap-1">
                                <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                                <span>تجاوز الحد بمبلغ {formatCurrency(c.currentBalance - c.creditLimit)}</span>
                              </Badge>
                            ) : c.currentBalance > 0 ? (
                              <Badge variant="warning">عليه مديونية</Badge>
                            ) : (
                              <Badge variant="success">خالص</Badge>
                            )}
                          </td>
                          <td className="p-3 sm:p-4 text-center">
                            <div className="flex items-center justify-center gap-1.5">
                              {c.currentBalance > 0 && can('customers.collect_payment') && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => {
                                    setSelectedCustomer(c);
                                    setIsPaymentModalOpen(true);
                                  }}
                                  className="text-success border-success-border hover:bg-success-bg"
                                >
                                  <DollarSign strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5 ml-1" />
                                  <span>تحصيل دفعة</span>
                                </Button>
                              )}
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => setSelectedCustomer(c)}
                                className="text-danger-text dark:text-flame text-xs font-bold"
                              >
                                كشف الحساب
                              </Button>
                            </div>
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

      {/* نافذة كشف الحساب */}
      {selectedCustomer && !isPaymentModalOpen && (
        <Dialog
          isOpen={true}
          onClose={() => setSelectedCustomer(null)}
          title={`كشف حساب العميل: ${selectedCustomer.name}`}
          maxWidth="lg"
        >
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2 bg-surface-alt border border-line p-3 rounded-xl text-xs">
              <div>
                <span className="text-ink-muted">الهاتف:</span>
                <p className="font-bold text-ink-strong">{selectedCustomer.phone || '-'}</p>
              </div>
              <div>
                <span className="text-ink-muted">حد الائتمان:</span>
                <p className="font-bold text-ink-strong">{formatCurrency(selectedCustomer.creditLimit)}</p>
              </div>
              <div>
                <span className="text-ink-muted">الرصيد المستحق الحالي:</span>
                <p className="font-black text-danger-text">{formatCurrency(selectedCustomer.currentBalance)}</p>
              </div>
            </div>

            <div>
              <h4 className="text-xs font-bold text-ink-strong mb-2">فواتير ومشتريات العميل:</h4>
              {customerInvoices.length === 0 ? (
                <div className="p-6 text-center text-ink-muted text-xs bg-surface-alt border border-line rounded-xl">
                  لا توجد فواتير سابقة مسجلة باسم هذا العميل.
                </div>
              ) : (
                <div className="space-y-2 max-h-60 overflow-y-auto divide-y divide-divider">
                  {customerInvoices.map((inv) => (
                    <div key={inv.id} className="pt-2 flex justify-between items-center text-xs">
                      <div>
                        <p className="font-bold text-ink-strong">{inv.invoiceNumber}</p>
                        <p className="text-[10px] text-ink-muted">{formatArabicDateTime(inv.createdAt)}</p>
                      </div>
                      <div className="text-left">
                        <p className="font-black text-ink-strong">{formatCurrency(inv.totalAmount)}</p>
                        {inv.remainingAmount > 0 ? (
                          <p className="text-[10px] text-danger-text font-bold">متبقي: {formatCurrency(inv.remainingAmount)}</p>
                        ) : (
                          <p className="text-[10px] text-success font-bold">مسدد بالكامل</p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </Dialog>
      )}

      {/* نافذة تحصيل دفعة من العميل */}
      {isPaymentModalOpen && selectedCustomer && (
        <Dialog
          isOpen={true}
          onClose={() => setIsPaymentModalOpen(false)}
          title={`تحصيل سداد دين: ${selectedCustomer.name}`}
          maxWidth="md"
        >
          <form onSubmit={handleConfirmPayment} noValidate className="space-y-4">
            {paymentFormError && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-danger-bg border border-danger-border text-danger-text text-xs font-bold flex items-start gap-2"
              >
                <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{paymentFormError}</span>
              </div>
            )}
            <div className="bg-danger-bg p-3 rounded-xl border border-danger-border text-xs flex justify-between text-ink-strong">
              <span>إجمالي الدين الحالي على العميل:</span>
              <span className="font-black text-danger-text">{formatCurrency(selectedCustomer.currentBalance)}</span>
            </div>

            <div>
              <label className="text-xs font-bold text-ink block mb-1">المبلغ المحصل (ج.م) *</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                max={selectedCustomer.currentBalance}
                required
                value={paymentAmount}
                onChange={(e) => setPaymentAmount(e.target.value)}
                placeholder="0.00"
                className="w-full h-11 px-3 text-sm border border-line bg-surface rounded-xl font-black text-success focus:outline-none focus:border-flame"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-ink block mb-1">طريقة استلام المبلغ</label>
              <select
                value={paymentMethod}
                onChange={(e: any) => setPaymentMethod(e.target.value)}
                className="w-full h-10 px-3 text-xs border border-line bg-surface text-ink-strong rounded-xl focus:outline-none focus:border-flame"
              >
                <option value="cash">نقدًا (يدخل في درج اليومية كاش)</option>
                <option value="wallet">محفظة إلكترونية (فودافون كاش / أورنج)</option>
                <option value="instapay">تحويل إنستاباي</option>
              </select>
            </div>

            <div>
              <label className="text-xs font-bold text-ink block mb-1">ملاحظات التحصيل</label>
              <input
                type="text"
                value={paymentNotes}
                onChange={(e) => setPaymentNotes(e.target.value)}
                placeholder="مثال: دفعة من حساب الفاتورة السابقة"
                className="w-full h-10 px-3 text-xs border border-line bg-surface text-ink-strong placeholder:text-ink-muted rounded-xl focus:outline-none focus:border-flame"
              />
            </div>

            <Button type="submit" size="lg" variant="success" className="w-full font-bold">
              تأكيد تحصيل المبلغ
            </Button>
          </form>
        </Dialog>
      )}

      {/* نافذة إضافة عميل جديد */}
      <Dialog
        isOpen={isAddModalOpen}
        onClose={() => {
          setIsAddModalOpen(false);
          setCustomerFormError(null);
        }}
        title="إضافة عميل جديد"
        maxWidth="md"
      >
        <form onSubmit={handleSaveCustomer} noValidate className="space-y-4">
          {customerFormError && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-danger-bg border border-danger-border text-danger-text text-xs font-bold flex items-start gap-2"
            >
              <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{customerFormError}</span>
            </div>
          )}

          <div>
            <label className="text-xs font-bold text-ink block mb-1">اسم العميل *</label>
            <input
              type="text"
              value={newCustomerData.name}
              onChange={(e) => setNewCustomerData({ ...newCustomerData, name: e.target.value })}
              placeholder="مثال: م. أحمد عبد العزيز"
              className="w-full h-11 px-3 text-sm border border-line bg-surface text-ink-strong placeholder:text-ink-muted rounded-xl focus:outline-none focus:border-flame"
            />
          </div>

          <div>
            <label className="text-xs font-bold text-ink block mb-1">رقم الهاتف / الموبايل</label>
            <input
              type="text"
              value={newCustomerData.phone}
              onChange={(e) => setNewCustomerData({ ...newCustomerData, phone: e.target.value })}
              placeholder="01xxxxxxxxx"
              className="w-full h-11 px-3 text-sm font-mono border border-line bg-surface text-ink-strong placeholder:text-ink-muted rounded-xl focus:outline-none focus:border-flame"
            />
            {duplicateCustomerByPhone && (
              <p className="text-[11px] text-warning font-bold mt-1">
                تنبيه: هذا الرقم مسجل بالفعل للعميل &quot;{duplicateCustomerByPhone.name}&quot;.
              </p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold text-ink block mb-1">سقف الائتمان (أقصى دين مسموح)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                max={MAX_SAFE_MONEY}
                value={newCustomerData.creditLimit}
                onChange={(e) => setNewCustomerData({ ...newCustomerData, creditLimit: e.target.value })}
                placeholder="مثال: 1000"
                className="w-full h-10 px-3 text-xs border border-line bg-surface text-ink-strong rounded-xl focus:outline-none focus:border-flame"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-ink block mb-1">الرصيد الافتتاحي (دين قديم إن وجد)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                max={MAX_SAFE_MONEY}
                value={newCustomerData.initialBalance}
                onChange={(e) => setNewCustomerData({ ...newCustomerData, initialBalance: e.target.value })}
                placeholder="0.00"
                className="w-full h-10 px-3 text-xs border border-line bg-surface text-ink-strong rounded-xl focus:outline-none focus:border-flame"
              />
            </div>
          </div>

          <div>
            <label className="text-xs font-bold text-ink block mb-1">ملاحظات</label>
            <input
              type="text"
              value={newCustomerData.notes}
              onChange={(e) => setNewCustomerData({ ...newCustomerData, notes: e.target.value })}
              placeholder="ملاحظات حول عنوان العميل أو أوقات السداد"
              className="w-full h-10 px-3 text-xs border border-line bg-surface text-ink-strong placeholder:text-ink-muted rounded-xl focus:outline-none focus:border-flame"
            />
          </div>

          <div className="pt-2 border-t border-divider flex justify-end gap-2">
            <Button type="button" variant="outline" size="md" onClick={() => setIsAddModalOpen(false)}>
              إلغاء
            </Button>
            <Button type="submit" variant="primary" size="md">
              حفظ العميل
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}

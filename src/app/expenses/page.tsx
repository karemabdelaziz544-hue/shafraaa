'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Receipt,
  Plus,
  Calendar,
  TrendingDown,
  Tag,
  Repeat,
  Edit,
  Trash2,
  Play,
  Lock,
} from 'lucide-react';
import { useShop, type Expense, type ExpenseCategory, type RecurringExpenseTemplate } from '@/lib/store/shop-store';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Dialog } from '@/components/ui/dialog';
import { TableSkeletonRows } from '@/components/ui/skeleton';
import { formatCurrency, formatArabicDate } from '@/lib/formatters';
import { checkNegativeExpectedCashImpact } from '@/lib/calculations';
import { ICON_TOKENS } from '@/lib/design-tokens';
import { getShopCurrentMonthKey, getShopTodayDateKey } from '@/lib/timezone';

export default function ExpensesPage() {
  const {
    expenses,
    expenseCategories,
    recurringExpenseTemplates,
    addExpense,
    updateExpense,
    addExpenseCategory,
    updateExpenseCategory,
    deleteExpenseCategory,
    addRecurringExpenseTemplate,
    updateRecurringExpenseTemplate,
    deleteRecurringExpenseTemplate,
    postDueRecurringExpenses,
    isDateLocked,
    liveExpectedCash,
    can,
    isInitialLoading,
    shopTimezone,
  } = useShop();

  const canManage = can('expenses.create');
  const autoPostedRef = useRef(false);

  const [activeTab, setActiveTab] = useState<'expenses' | 'categories' | 'recurring'>('expenses');
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const [expenseFormError, setExpenseFormError] = useState<string | null>(null);
  const [filterType, setFilterType] = useState<'all' | 'fixed' | 'variable'>('all');
  const [selectedMonth, setSelectedMonth] = useState(() => getShopCurrentMonthKey(shopTimezone));

  // نموذج إضافة / تعديل مصروف
  const [formData, setFormData] = useState<{
    type: 'fixed' | 'variable';
    category: string;
    amount: number;
    paymentMethod: 'cash' | 'wallet' | 'instapay' | 'bank' | 'non_cash';
    date: string;
    notes: string;
  }>({
    type: 'variable',
    category: 'تغليف',
    amount: 0,
    paymentMethod: 'cash',
    date: getShopTodayDateKey(shopTimezone),
    notes: '',
  });

  // نموذج تصنيف مصروف
  const [isCatModalOpen, setIsCatModalOpen] = useState(false);
  const [editingCat, setEditingCat] = useState<ExpenseCategory | null>(null);
  const [catForm, setCatForm] = useState<{ name: string; costType: 'fixed' | 'variable' }>({
    name: '',
    costType: 'variable',
  });

  // نموذج مصروف شهري متكرر
  const [isRecModalOpen, setIsRecModalOpen] = useState(false);
  const [editingRec, setEditingRec] = useState<RecurringExpenseTemplate | null>(null);
  const [recForm, setRecForm] = useState<{
    categoryName: string;
    costType: 'fixed' | 'variable';
    amount: number;
    paymentMethod: 'cash' | 'wallet' | 'instapay' | 'bank';
    dayOfMonth: number;
    active: boolean;
    note: string;
  }>({
    categoryName: 'إيجار',
    costType: 'fixed',
    amount: 0,
    paymentMethod: 'cash',
    dayOfMonth: 1,
    active: true,
    note: '',
  });

  // ترحيل المصروفات الشهرية المتكررة المستحقة تلقائياً عند فتح الشاشة لأول مرة
  useEffect(() => {
    if (isInitialLoading || autoPostedRef.current || !canManage) return;
    if (recurringExpenseTemplates.length === 0) return;
    autoPostedRef.current = true;
    const todayKey = getShopTodayDateKey(shopTimezone);
    const curMonth = todayKey.slice(0, 7);
    const todayDay = Number(todayKey.slice(8, 10));
    const hasDue = recurringExpenseTemplates.some(
      (t) => t.active && t.lastPostedMonth !== curMonth && t.dayOfMonth <= todayDay
    );
    if (hasDue) {
      void postDueRecurringExpenses();
    }
  }, [isInitialLoading, canManage, recurringExpenseTemplates, postDueRecurringExpenses, shopTimezone]);

  const activeCategories = useMemo(
    () => expenseCategories.filter((c) => c.isActive),
    [expenseCategories]
  );

  const monthlyExpenses = expenses.filter((e) => e.date.startsWith(selectedMonth));
  const filteredExpenses = monthlyExpenses.filter((e) => {
    if (filterType === 'all') return true;
    return e.type === filterType;
  });

  const totalFixed = monthlyExpenses
    .filter((e) => e.type === 'fixed')
    .reduce((sum, e) => sum + e.amount, 0);

  const totalVariable = monthlyExpenses
    .filter((e) => e.type === 'variable')
    .reduce((sum, e) => sum + e.amount, 0);

  const totalAll = totalFixed + totalVariable;

  const openAddExpense = () => {
    setEditingExpense(null);
    setExpenseFormError(null);
    const firstVar = activeCategories.find((c) => c.costType === 'variable') || activeCategories[0];
    setFormData({
      type: firstVar?.costType || 'variable',
      category: firstVar?.name || 'أخرى',
      amount: 0,
      paymentMethod: 'cash',
      date: getShopTodayDateKey(shopTimezone),
      notes: '',
    });
    setIsAddModalOpen(true);
  };

  const openEditExpense = (exp: Expense) => {
    setEditingExpense(exp);
    setExpenseFormError(null);
    setFormData({
      type: exp.type,
      category: exp.category,
      amount: exp.amount,
      paymentMethod: exp.paymentMethod,
      date: exp.date,
      notes: exp.notes || '',
    });
    setIsAddModalOpen(true);
  };

  const handleCategoryChangeInExpenseForm = (catName: string) => {
    const matched = expenseCategories.find((c) => c.name === catName);
    setFormData((prev) => ({
      ...prev,
      category: catName,
      type: matched ? matched.costType : prev.type,
    }));
  };

  const handleSaveExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    setExpenseFormError(null);
    if (!formData.category.trim() || formData.amount <= 0) return;

    const incrementalCashOutflow =
      formData.paymentMethod === 'cash'
        ? editingExpense && editingExpense.paymentMethod === 'cash'
          ? Math.max(0, Number((formData.amount - editingExpense.amount).toFixed(2)))
          : formData.amount
        : 0;
    if (incrementalCashOutflow > 0) {
      const impact = checkNegativeExpectedCashImpact({
        currentExpectedCash: liveExpectedCash,
        cashOutflow: incrementalCashOutflow,
      });
      if (impact.willBeNegative && impact.warningMessage) {
        const confirmed =
          typeof window === 'undefined' || window.confirm(impact.warningMessage);
        if (!confirmed) return;
      }
    }

    const res = editingExpense
      ? await updateExpense(editingExpense.id, {
          type: formData.type,
          category: formData.category.trim(),
          amount: formData.amount,
          paymentMethod: formData.paymentMethod,
          date: formData.date,
          notes: formData.notes,
        })
      : await addExpense({
          type: formData.type,
          category: formData.category.trim(),
          amount: formData.amount,
          paymentMethod: formData.paymentMethod,
          date: formData.date,
          notes: formData.notes,
        });

    if (!res.ok) {
      setExpenseFormError(res.error || 'تعذر حفظ المصروف في قاعدة البيانات.');
      return;
    }
    setIsAddModalOpen(false);
    setEditingExpense(null);
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!catForm.name.trim()) return;
    const res = editingCat
      ? await updateExpenseCategory(editingCat.id, {
          name: catForm.name.trim(),
          costType: catForm.costType,
        })
      : await addExpenseCategory({ name: catForm.name.trim(), costType: catForm.costType });
    if (!res.ok) return;
    setIsCatModalOpen(false);
    setEditingCat(null);
  };

  const handleSaveRecurring = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recForm.categoryName.trim() || recForm.amount <= 0) return;
    const matchedCat = expenseCategories.find((c) => c.name === recForm.categoryName);
    const res = editingRec
      ? await updateRecurringExpenseTemplate(editingRec.id, {
          categoryId: matchedCat?.id || null,
          categoryName: recForm.categoryName.trim(),
          costType: matchedCat?.costType || recForm.costType,
          amount: recForm.amount,
          paymentMethod: recForm.paymentMethod,
          dayOfMonth: recForm.dayOfMonth,
          active: recForm.active,
          note: recForm.note,
        })
      : await addRecurringExpenseTemplate({
          categoryId: matchedCat?.id || null,
          categoryName: recForm.categoryName.trim(),
          costType: matchedCat?.costType || recForm.costType,
          amount: recForm.amount,
          paymentMethod: recForm.paymentMethod,
          dayOfMonth: recForm.dayOfMonth,
          active: recForm.active,
          note: recForm.note,
        });
    if (!res.ok) return;
    setIsRecModalOpen(false);
    setEditingRec(null);
  };

  return (
    <div className="space-y-6">
      {/* رأس الصفحة */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-line">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-ink-strong flex items-center gap-2">
            <Receipt strokeWidth={ICON_TOKENS.strokeWidth} className="w-6 h-6 text-primary" />
            <span>المصروفات والتصنيفات والمصروفات المتكررة</span>
          </h1>
          <p className="text-xs text-ink-muted">
            تصنيفات ثابتة ومتغيرة قابلة للتعديل + ترحيل تلقائي للمصروفات الشهرية (إيجار، إنترنت، كهرباء تقديرية) مع إمكانية تعديل المبلغ لاحقاً
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {canManage && activeTab === 'recurring' && (
            <Button
              variant="outline"
              size="md"
              onClick={() => void postDueRecurringExpenses()}
            >
              <Play strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1 text-primary" />
              <span>ترحيل المستحق الآن</span>
            </Button>
          )}
          {canManage && (
            <Button variant="primary" size="md" onClick={openAddExpense}>
              <Plus strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
              <span>تسجيل مصروف جديد</span>
            </Button>
          )}
        </div>
      </div>

      {/* التبويبات */}
      <div className="flex items-center gap-2 border-b border-line pb-2 flex-wrap">
        <button
          type="button"
          onClick={() => setActiveTab('expenses')}
          className={`flex items-center gap-2 px-4 py-2 rounded-control text-xs sm:text-sm font-bold transition-colors ${
            activeTab === 'expenses'
              ? 'bg-primary text-primary-fg shadow-sm'
              : 'bg-surface text-ink hover:bg-surface-alt border border-line'
          }`}
        >
          <Receipt strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
          <span>سجل المصروفات ({monthlyExpenses.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('categories')}
          className={`flex items-center gap-2 px-4 py-2 rounded-control text-xs sm:text-sm font-bold transition-colors ${
            activeTab === 'categories'
              ? 'bg-primary text-primary-fg shadow-sm'
              : 'bg-surface text-ink hover:bg-surface-alt border border-line'
          }`}
        >
          <Tag strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
          <span>تصنيفات المصروفات ({expenseCategories.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('recurring')}
          className={`flex items-center gap-2 px-4 py-2 rounded-control text-xs sm:text-sm font-bold transition-colors ${
            activeTab === 'recurring'
              ? 'bg-primary text-primary-fg shadow-sm'
              : 'bg-surface text-ink hover:bg-surface-alt border border-line'
          }`}
        >
          <Repeat strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
          <span>المصروفات الشهرية المتكررة ({recurringExpenseTemplates.length})</span>
        </button>
      </div>

      {/* تبويب 1: سجل المصروفات */}
      {activeTab === 'expenses' && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Card className="border-danger-border">
              <CardContent className="p-5">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold text-ink-muted">إجمالي مصروفات الشهر</span>
                  <TrendingDown strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-danger-text" />
                </div>
                <div className="text-2xl sm:text-3xl font-black text-danger-text">
                  {formatCurrency(totalAll)}
                </div>
                <p className="text-xs text-ink-muted mt-1">
                  عن شهر: <span className="font-bold text-ink-strong">{selectedMonth}</span>
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-5">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold text-ink-muted">التكاليف الثابتة</span>
                  <Badge variant="info">إيجار، كهرباء، إنترنت، مرتبات</Badge>
                </div>
                <div className="text-2xl sm:text-3xl font-black text-ink-strong">
                  {formatCurrency(totalFixed)}
                </div>
                <p className="text-xs text-ink-muted mt-1">تُخصم بعد هامش المساهمة في الإقفال الشهري</p>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-5">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold text-ink-muted">التكاليف المتغيرة</span>
                  <Badge variant="warning">توصيل، تغليف، تسويق، صيانة</Badge>
                </div>
                <div className="text-2xl sm:text-3xl font-black text-warning">
                  {formatCurrency(totalVariable)}
                </div>
                <p className="text-xs text-ink-muted mt-1">تُخصم قبل هامش المساهمة في الإقفال الشهري</p>
              </CardContent>
            </Card>
          </div>

          <div className="flex flex-col sm:flex-row gap-3 items-center justify-between bg-surface p-3 rounded-2xl border border-line">
            <div className="flex items-center gap-2 w-full sm:w-auto">
              <Calendar strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-ink-muted" />
              <span className="text-xs font-bold text-ink">الشهر:</span>
              <input
                type="month"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="h-9 px-3 text-xs border border-line rounded-lg bg-surface-alt text-ink-strong font-bold focus:outline-none focus:border-primary"
              />
            </div>

            <div className="flex items-center gap-1.5 w-full sm:w-auto justify-end">
              {(['all', 'fixed', 'variable'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setFilterType(t)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors ${
                    filterType === t
                      ? 'bg-primary text-primary-fg border-primary'
                      : 'bg-surface-alt text-ink border-line hover:bg-surface'
                  }`}
                >
                  {t === 'all' ? `الكل (${monthlyExpenses.length})` : t === 'fixed' ? 'الثابتة' : 'المتغيرة'}
                </button>
              ))}
            </div>
          </div>

          <Card>
            <CardContent className="p-0 overflow-x-auto">
              {isInitialLoading ? (
                <TableSkeletonRows columns={6} rows={5} />
              ) : filteredExpenses.length === 0 ? (
                <div className="p-12 text-center text-ink-muted text-sm">
                  لا توجد مصروفات مسجلة في هذا الشهر.
                </div>
              ) : (
                <table className="w-full text-right text-xs sm:text-sm">
                  <thead className="bg-surface-alt text-ink font-bold border-b border-line">
                    <tr>
                      <th className="p-3 sm:p-4">التاريخ</th>
                      <th className="p-3 sm:p-4">التصنيف / البند</th>
                      <th className="p-3 sm:p-4">النوع</th>
                      <th className="p-3 sm:p-4">طريقة الدفع</th>
                      <th className="p-3 sm:p-4">المبلغ</th>
                      <th className="p-3 sm:p-4">ملاحظات</th>
                      {canManage && <th className="p-3 sm:p-4 text-center">تعديل</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-divider">
                    {filteredExpenses.map((exp) => {
                      const lockInfo = isDateLocked(exp.date);
                      return (
                        <tr key={exp.id} className="hover:bg-surface-alt/60 transition-colors">
                          <td className="p-3 sm:p-4 font-mono font-medium text-ink-muted whitespace-nowrap">
                            {formatArabicDate(exp.date)}
                          </td>
                          <td className="p-3 sm:p-4 font-bold text-ink-strong">{exp.category}</td>
                          <td className="p-3 sm:p-4">
                            <Badge variant={exp.type === 'fixed' ? 'info' : 'warning'}>
                              {exp.type === 'fixed' ? 'ثابت' : 'متغير'}
                            </Badge>
                          </td>
                          <td className="p-3 sm:p-4 font-medium text-ink-muted">
                            {exp.isCash === false ||
                            exp.paymentMethod === 'non_cash' ||
                            Boolean(exp.salaryRunId) ? (
                              <Badge variant="default">غير نقدي (استحقاق)</Badge>
                            ) : exp.paymentMethod === 'cash' ? (
                              'نقدًا من الصندوق'
                            ) : exp.paymentMethod === 'instapay' ? (
                              'إنستاباي'
                            ) : exp.paymentMethod === 'wallet' ? (
                              'محفظة'
                            ) : (
                              'حساب بنكي'
                            )}
                          </td>
                          <td className="p-3 sm:p-4 font-mono font-black text-danger-text whitespace-nowrap">
                            {formatCurrency(exp.amount)}
                          </td>
                          <td className="p-3 sm:p-4 text-ink-muted text-xs">{exp.notes || '—'}</td>
                          {canManage && (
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
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => openEditExpense(exp)}
                                  title="تعديل المصروف أو المبلغ"
                                >
                                  <Edit strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-ink" />
                                </Button>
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
        </>
      )}

      {/* تبويب 2: تصنيفات المصروفات القابلة للتعديل */}
      {activeTab === 'categories' && (
        <Card>
          <CardHeader>
            <div>
              <CardTitle>تصنيفات المصروفات (ثابتة ومتغيرة)</CardTitle>
              <p className="text-xs text-ink-muted mt-0.5">
                التصنيفات الأساسية مزروعة تلقائياً ويمكنك إضافة أو تعديل أي تصنيف وتحديد نوعه
              </p>
            </div>
            {canManage && (
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  setEditingCat(null);
                  setCatForm({ name: '', costType: 'variable' });
                  setIsCatModalOpen(true);
                }}
              >
                <Plus strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
                <span>إضافة تصنيف</span>
              </Button>
            )}
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            <table className="w-full text-right text-xs sm:text-sm">
              <thead className="bg-surface-alt text-ink font-bold border-b border-line">
                <tr>
                  <th className="p-3 sm:p-4">اسم التصنيف</th>
                  <th className="p-3 sm:p-4">نوع التكلفة</th>
                  <th className="p-3 sm:p-4">الحالة</th>
                  {canManage && <th className="p-3 sm:p-4 text-center">إجراءات</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-divider">
                {expenseCategories.map((cat) => (
                  <tr key={cat.id} className="hover:bg-surface-alt/60">
                    <td className="p-3 sm:p-4 font-bold text-ink-strong">{cat.name}</td>
                    <td className="p-3 sm:p-4">
                      <Badge variant={cat.costType === 'fixed' ? 'info' : 'warning'}>
                        {cat.costType === 'fixed' ? 'تكلفة ثابتة' : 'تكلفة متغيرة'}
                      </Badge>
                    </td>
                    <td className="p-3 sm:p-4">
                      <Badge variant={cat.isActive ? 'success' : 'draft'}>
                        {cat.isActive ? 'مفعّل' : 'موقوف'}
                      </Badge>
                    </td>
                    {canManage && (
                      <td className="p-3 sm:p-4 text-center">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setEditingCat(cat);
                              setCatForm({ name: cat.name, costType: cat.costType });
                              setIsCatModalOpen(true);
                            }}
                          >
                            <Edit strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-ink" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              if (confirm(`حذف التصنيف "${cat.name}"؟`)) {
                                void deleteExpenseCategory(cat.id);
                              }
                            }}
                          >
                            <Trash2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-danger-text" />
                          </Button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {/* تبويب 3: قوالب المصروفات الشهرية المتكررة */}
      {activeTab === 'recurring' && (
        <Card>
          <CardHeader>
            <div>
              <CardTitle>المصروفات الشهرية المتكررة تلقائياً</CardTitle>
              <p className="text-xs text-ink-muted mt-0.5">
                في يوم الاستحقاق من كل شهر يُرحَّل المصروف تلقائياً لسجل المصروفات ويمكنك تعديل مبلغه لاحقاً (مثل فاتورة الكهرباء)
              </p>
            </div>
            {canManage && (
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  setEditingRec(null);
                  setRecForm({
                    categoryName: 'إيجار',
                    costType: 'fixed',
                    amount: 0,
                    paymentMethod: 'cash',
                    dayOfMonth: 1,
                    active: true,
                    note: '',
                  });
                  setIsRecModalOpen(true);
                }}
              >
                <Plus strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
                <span>إضافة مصروف متكرر</span>
              </Button>
            )}
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            {recurringExpenseTemplates.length === 0 ? (
              <div className="p-10 text-center text-sm text-ink-muted">
                لا توجد قوالب مصروفات شهرية متكررة بعد.
              </div>
            ) : (
              <table className="w-full text-right text-xs sm:text-sm">
                <thead className="bg-surface-alt text-ink font-bold border-b border-line">
                  <tr>
                    <th className="p-3 sm:p-4">التصنيف</th>
                    <th className="p-3 sm:p-4">النوع</th>
                    <th className="p-3 sm:p-4 text-center">المبلغ التقديري / الثابت</th>
                    <th className="p-3 sm:p-4 text-center">يوم الترحيل</th>
                    <th className="p-3 sm:p-4 text-center">آخر شهر تم ترحيله</th>
                    <th className="p-3 sm:p-4 text-center">الحالة</th>
                    {canManage && <th className="p-3 sm:p-4 text-center">إجراءات</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-divider">
                  {recurringExpenseTemplates.map((tpl) => (
                    <tr key={tpl.id} className="hover:bg-surface-alt/60">
                      <td className="p-3 sm:p-4">
                        <p className="font-bold text-ink-strong">{tpl.categoryName}</p>
                        {tpl.note && <p className="text-[11px] text-ink-muted">{tpl.note}</p>}
                      </td>
                      <td className="p-3 sm:p-4">
                        <Badge variant={tpl.costType === 'fixed' ? 'info' : 'warning'}>
                          {tpl.costType === 'fixed' ? 'ثابت' : 'متغير'}
                        </Badge>
                      </td>
                      <td className="p-3 sm:p-4 text-center font-mono font-black text-ink-strong">
                        {formatCurrency(tpl.amount)}
                      </td>
                      <td className="p-3 sm:p-4 text-center font-mono font-bold text-ink">
                        يوم {tpl.dayOfMonth}
                      </td>
                      <td className="p-3 sm:p-4 text-center font-mono text-xs text-ink-muted">
                        {tpl.lastPostedMonth || 'لم يُرحَّل بعد'}
                      </td>
                      <td className="p-3 sm:p-4 text-center">
                        <Badge variant={tpl.active ? 'success' : 'draft'}>
                          {tpl.active ? 'نشط' : 'موقوف'}
                        </Badge>
                      </td>
                      {canManage && (
                        <td className="p-3 sm:p-4 text-center">
                          <div className="inline-flex items-center gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                setEditingRec(tpl);
                                setRecForm({
                                  categoryName: tpl.categoryName,
                                  costType: tpl.costType,
                                  amount: tpl.amount,
                                  paymentMethod: tpl.paymentMethod,
                                  dayOfMonth: tpl.dayOfMonth,
                                  active: tpl.active,
                                  note: tpl.note,
                                });
                                setIsRecModalOpen(true);
                              }}
                            >
                              <Edit strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-ink" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                if (confirm(`حذف القالب المتكرر "${tpl.categoryName}"؟`)) {
                                  void deleteRecurringExpenseTemplate(tpl.id);
                                }
                              }}
                            >
                              <Trash2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-danger-text" />
                            </Button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>
      )}

      {/* نافذة إضافة / تعديل مصروف */}
      <Dialog
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        title={editingExpense ? 'تعديل مصروف مسجل' : 'تسجيل مصروف جديد'}
        maxWidth="md"
      >
        <form onSubmit={handleSaveExpense} className="space-y-4">
          {expenseFormError && (
            <div role="alert" className="p-3 rounded-control bg-danger-bg border border-danger-border text-danger-text text-xs font-bold">
              {expenseFormError}
            </div>
          )}
          {formData.paymentMethod === 'cash' && formData.amount > 0 && (() => {
            const expOutflow =
              editingExpense && editingExpense.paymentMethod === 'cash'
                ? Math.max(0, Number((formData.amount - editingExpense.amount).toFixed(2)))
                : formData.amount;
            if (expOutflow <= 0) return null;
            const expImpact = checkNegativeExpectedCashImpact({
              currentExpectedCash: liveExpectedCash,
              cashOutflow: expOutflow,
            });
            if (!expImpact.willBeNegative || !expImpact.warningMessage) return null;
            return (
              <div role="alert" className="p-3 rounded-control bg-warning-bg border border-warning-border text-warning text-xs font-bold">
                {expImpact.warningMessage}
              </div>
            );
          })()}
          <div>
            <label className="text-xs font-bold text-ink block mb-1">تصنيف المصروف *</label>
            <select
              value={formData.category}
              onChange={(e) => handleCategoryChangeInExpenseForm(e.target.value)}
              className="w-full h-11 px-3 text-sm font-bold border border-line bg-surface text-ink-strong rounded-control focus:outline-none focus:border-primary"
            >
              <optgroup label="مصروفات ثابتة">
                {activeCategories
                  .filter((c) => c.costType === 'fixed')
                  .map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name} (ثابت)
                    </option>
                  ))}
              </optgroup>
              <optgroup label="مصروفات متغيرة">
                {activeCategories
                  .filter((c) => c.costType === 'variable')
                  .map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name} (متغير)
                    </option>
                  ))}
              </optgroup>
            </select>
          </div>

          <div className="flex items-center justify-between p-2.5 rounded-control bg-surface-alt border border-line text-xs">
            <span className="text-ink-muted font-bold">تصنيف التكلفة في قائمة الدخل:</span>
            <Badge variant={formData.type === 'fixed' ? 'info' : 'warning'}>
              {formData.type === 'fixed' ? 'تكلفة ثابتة' : 'تكلفة متغيرة'}
            </Badge>
          </div>

          <div>
            <label className="text-xs font-bold text-ink block mb-1">المبلغ (ج.م) *</label>
            <input
              type="number"
              step="0.01"
              min="0.01"
              required
              value={formData.amount || ''}
              onChange={(e) => setFormData({ ...formData, amount: parseFloat(e.target.value) || 0 })}
              placeholder="0.00"
              className="w-full h-11 px-3 text-sm border border-line bg-surface rounded-control font-black text-danger-text focus:outline-none focus:border-primary"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold text-ink block mb-1">طريقة الصرف</label>
              <select
                value={formData.paymentMethod}
                onChange={(e: any) => setFormData({ ...formData, paymentMethod: e.target.value })}
                className="w-full h-10 px-3 text-xs border border-line bg-surface text-ink-strong rounded-control focus:outline-none focus:border-primary"
              >
                <option value="cash">نقدًا من الصندوق</option>
                <option value="wallet">محفظة إلكترونية</option>
                <option value="instapay">إنستاباي</option>
                <option value="bank">حساب بنكي</option>
              </select>
            </div>

            <div>
              <label className="text-xs font-bold text-ink block mb-1">التاريخ</label>
              <input
                type="date"
                required
                value={formData.date}
                onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                className="w-full h-10 px-3 text-xs border border-line bg-surface text-ink-strong rounded-control focus:outline-none focus:border-primary"
              />
            </div>
          </div>

          <div>
            <label className="text-xs font-bold text-ink block mb-1">ملاحظات إضافية</label>
            <input
              type="text"
              value={formData.notes}
              onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
              placeholder="رقم الفاتورة أو البيان التفصيلي"
              className="w-full h-10 px-3 text-xs border border-line bg-surface text-ink-strong placeholder:text-ink-muted rounded-control focus:outline-none focus:border-primary"
            />
          </div>

          <div className="pt-2 border-t border-divider flex justify-end gap-2">
            <Button type="button" variant="outline" size="md" onClick={() => setIsAddModalOpen(false)}>
              إلغاء
            </Button>
            <Button type="submit" variant="primary" size="md">
              {editingExpense ? 'حفظ التعديل' : 'حفظ وصرف المصروف'}
            </Button>
          </div>
        </form>
      </Dialog>

      {/* نافذة تصنيف مصروف */}
      <Dialog
        isOpen={isCatModalOpen}
        onClose={() => setIsCatModalOpen(false)}
        title={editingCat ? 'تعديل تصنيف مصروف' : 'إضافة تصنيف مصروف جديد'}
        maxWidth="sm"
      >
        <form onSubmit={handleSaveCategory} className="space-y-4">
          <div>
            <label className="text-xs font-bold text-ink block mb-1">اسم التصنيف *</label>
            <input
              type="text"
              required
              value={catForm.name}
              onChange={(e) => setCatForm({ ...catForm, name: e.target.value })}
              placeholder="مثال: إيجار، تغليف، إعلانات..."
              className="w-full h-11 px-3 text-sm border border-line bg-surface text-ink-strong rounded-control focus:outline-none focus:border-primary"
            />
          </div>
          <div>
            <label className="text-xs font-bold text-ink block mb-1">النوع</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setCatForm({ ...catForm, costType: 'fixed' })}
                className={`h-10 rounded-control border text-xs font-bold ${
                  catForm.costType === 'fixed'
                    ? 'bg-primary text-primary-fg border-primary'
                    : 'bg-surface border-line text-ink'
                }`}
              >
                ثابت (Fixed)
              </button>
              <button
                type="button"
                onClick={() => setCatForm({ ...catForm, costType: 'variable' })}
                className={`h-10 rounded-control border text-xs font-bold ${
                  catForm.costType === 'variable'
                    ? 'bg-primary text-primary-fg border-primary'
                    : 'bg-surface border-line text-ink'
                }`}
              >
                متغير (Variable)
              </button>
            </div>
          </div>
          <div className="pt-2 border-t border-divider flex justify-end gap-2">
            <Button type="button" variant="outline" size="md" onClick={() => setIsCatModalOpen(false)}>
              إلغاء
            </Button>
            <Button type="submit" variant="primary" size="md">
              حفظ التصنيف
            </Button>
          </div>
        </form>
      </Dialog>

      {/* نافذة قالب المصروف المتكرر */}
      <Dialog
        isOpen={isRecModalOpen}
        onClose={() => setIsRecModalOpen(false)}
        title={editingRec ? 'تعديل مصروف شهري متكرر' : 'إضافة مصروف شهري متكرر'}
        maxWidth="md"
      >
        <form onSubmit={handleSaveRecurring} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold text-ink block mb-1">التصنيف *</label>
              <select
                value={recForm.categoryName}
                onChange={(e) => {
                  const matched = expenseCategories.find((c) => c.name === e.target.value);
                  setRecForm({
                    ...recForm,
                    categoryName: e.target.value,
                    costType: matched ? matched.costType : recForm.costType,
                  });
                }}
                className="w-full h-11 px-3 text-sm font-bold border border-line bg-surface text-ink-strong rounded-control"
              >
                {activeCategories.map((c) => (
                  <option key={c.id} value={c.name}>
                    {c.name} ({c.costType === 'fixed' ? 'ثابت' : 'متغير'})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-xs font-bold text-ink block mb-1">المبلغ (ج.م) *</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={recForm.amount || ''}
                onChange={(e) => setRecForm({ ...recForm, amount: parseFloat(e.target.value) || 0 })}
                className="w-full h-11 px-3 text-sm font-mono font-bold border border-line bg-surface text-ink-strong rounded-control"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-ink block mb-1">يوم الشهر (1 - 31) *</label>
              <input
                type="number"
                min="1"
                max="31"
                required
                value={recForm.dayOfMonth}
                onChange={(e) =>
                  setRecForm({
                    ...recForm,
                    dayOfMonth: Math.max(1, Math.min(31, parseInt(e.target.value) || 1)),
                  })
                }
                className="w-full h-11 px-3 text-sm font-mono font-bold border border-line bg-surface text-ink-strong rounded-control"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-ink block mb-1">طريقة الدفع</label>
              <select
                value={recForm.paymentMethod}
                onChange={(e: any) => setRecForm({ ...recForm, paymentMethod: e.target.value })}
                className="w-full h-11 px-3 text-xs border border-line bg-surface text-ink-strong rounded-control"
              >
                <option value="cash">نقدًا</option>
                <option value="wallet">محفظة</option>
                <option value="instapay">إنستاباي</option>
                <option value="bank">بنك</option>
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="text-xs font-bold text-ink block mb-1">ملاحظة</label>
              <input
                type="text"
                value={recForm.note}
                onChange={(e) => setRecForm({ ...recForm, note: e.target.value })}
                placeholder="مثال: فاتورة كهرباء تقديرية قابلة للتعديل بعد صدور الفاتورة"
                className="w-full h-11 px-3 text-sm border border-line bg-surface text-ink-strong rounded-control"
              />
            </div>

            <div className="sm:col-span-2 flex items-center gap-2">
              <input
                id="rec-active-toggle"
                type="checkbox"
                checked={recForm.active}
                onChange={(e) => setRecForm({ ...recForm, active: e.target.checked })}
                className="w-4 h-4 accent-primary cursor-pointer"
              />
              <label htmlFor="rec-active-toggle" className="text-xs font-bold text-ink cursor-pointer">
                مفعّل (يُرحَّل تلقائياً في اليوم المحدد كل شهر)
              </label>
            </div>
          </div>

          <div className="pt-2 border-t border-divider flex justify-end gap-2">
            <Button type="button" variant="outline" size="md" onClick={() => setIsRecModalOpen(false)}>
              إلغاء
            </Button>
            <Button type="submit" variant="primary" size="md">
              حفظ القالب المتكرر
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}

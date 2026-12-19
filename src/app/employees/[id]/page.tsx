'use client';

import React, { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  ArrowRight,
  UserCheck,
  Plus,
  Phone,
  Calendar,
  Banknote,
  Wallet,
  AlertTriangle,
  Trash2,
  Edit,
  Gift,
  MinusCircle,
} from 'lucide-react';
import { useShop } from '@/lib/store/shop-store';
import {
  EMPLOYEE_TX_TYPE_META,
  computeEmployeeMonthlyPayroll,
  formatMonthArabic,
  getCurrentMonthKey,
  projectRemainingDueAfterTransaction,
  type EmployeeTransactionType,
} from '@/lib/payroll';
import { formatArabicDate, formatCurrency } from '@/lib/formatters';
import { checkNegativeExpectedCashImpact } from '@/lib/calculations';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button, type SaveButtonState } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { TablePageSkeleton } from '@/components/ui/skeleton';
import { ICON_TOKENS } from '@/lib/design-tokens';
import { getShopTodayDateKey } from '@/lib/timezone';

const TX_TYPES: EmployeeTransactionType[] = [
  'advance',
  'expense',
  'bonus',
  'deduction',
  'salary_payment',
];

export default function EmployeeDetailPage() {
  const params = useParams<{ id: string }>();
  const {
    employees,
    employeeTransactions,
    updateEmployee,
    addEmployeeTransaction,
    deleteEmployeeTransaction,
    liveExpectedCash,
    can,
    isInitialLoading,
    shopTimezone,
  } = useShop();

  const canManage = can('employees.manage');
  const currentMonth = useMemo(() => getCurrentMonthKey(shopTimezone), [shopTimezone]);
  const currentMonthLabel = useMemo(() => formatMonthArabic(currentMonth), [currentMonth]);

  const [monthFilter, setMonthFilter] = useState<string>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | EmployeeTransactionType>('all');

  // نافذة إضافة حركة
  const [isTxModalOpen, setIsTxModalOpen] = useState(false);
  const [txType, setTxType] = useState<EmployeeTransactionType>('advance');
  const [txDate, setTxDate] = useState(() => getShopTodayDateKey(shopTimezone));
  const [txAmount, setTxAmount] = useState('');
  const [txNote, setTxNote] = useState('');
  const [confirmNegative, setConfirmNegative] = useState(false);
  const [txError, setTxError] = useState<string | null>(null);
  const [txSaveState, setTxSaveState] = useState<SaveButtonState>('idle');
  const txLockRef = useRef(false);

  // نافذة تعديل بيانات الموظف
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [editSaveState, setEditSaveState] = useState<SaveButtonState>('idle');
  const editLockRef = useRef(false);
  const [editForm, setEditForm] = useState({
    name: '',
    phone: '',
    role: '',
    salary: 0,
    startDate: '',
    paydayDay: 1,
    active: true,
    note: '',
  });

  const employee = useMemo(
    () => employees.find((e) => e.id === params.id) || null,
    [employees, params.id]
  );

  const allEmployeeTxs = useMemo(
    () =>
      employeeTransactions
        .filter((t) => t.employeeId === params.id)
        .sort((a, b) => {
          const d = b.date.localeCompare(a.date);
          return d !== 0 ? d : new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        }),
    [employeeTransactions, params.id]
  );

  const availableMonths = useMemo(() => {
    const set = new Set<string>([currentMonth]);
    allEmployeeTxs.forEach((t) => set.add(t.date.slice(0, 7)));
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [allEmployeeTxs, currentMonth]);

  const filteredTxs = useMemo(() => {
    return allEmployeeTxs.filter((t) => {
      if (monthFilter !== 'all' && !t.date.startsWith(monthFilter)) return false;
      if (typeFilter !== 'all' && t.type !== typeFilter) return false;
      return true;
    });
  }, [allEmployeeTxs, monthFilter, typeFilter]);

  const thisMonthSummary = useMemo(() => {
    if (!employee) return null;
    return computeEmployeeMonthlyPayroll(employee, allEmployeeTxs, currentMonth);
  }, [employee, allEmployeeTxs, currentMonth]);

  // حساب الأثر المتوقع للحركة الجديدة على الشهر المختار للتاريخ (لتحذير الرصيد السالب قبل التسجيل)
  const txTargetMonth = txDate ? txDate.slice(0, 7) : currentMonth;
  const targetMonthSummary = useMemo(() => {
    if (!employee) return null;
    return computeEmployeeMonthlyPayroll(employee, allEmployeeTxs, txTargetMonth);
  }, [employee, allEmployeeTxs, txTargetMonth]);

  const parsedTxAmount = parseFloat(txAmount) || 0;
  const projection = useMemo(() => {
    if (!targetMonthSummary) return { nextRemainingDue: 0, willBeNegative: false, deficitAmount: 0 };
    return projectRemainingDueAfterTransaction(targetMonthSummary.remainingDue, txType, parsedTxAmount);
  }, [targetMonthSummary, txType, parsedTxAmount]);

  const isCashPayoutTx = txType === 'advance' || txType === 'expense' || txType === 'salary_payment';
  const drawerCashImpact =
    isCashPayoutTx && parsedTxAmount > 0
      ? checkNegativeExpectedCashImpact({
          currentExpectedCash: liveExpectedCash,
          cashOutflow: parsedTxAmount,
        })
      : null;

  if (isInitialLoading) {
    return <TablePageSkeleton columns={5} rows={5} />;
  }

  if (!employee || !thisMonthSummary) {
    return (
      <Card>
        <CardContent className="p-10 text-center space-y-4">
          <UserCheck strokeWidth={ICON_TOKENS.strokeWidth} className="w-10 h-10 text-ink-muted mx-auto" />
          <h2 className="text-lg font-bold text-ink-strong">الموظف غير موجود</h2>
          <Link href="/employees">
            <Button variant="primary" size="md">
              العودة لقائمة الموظفين
            </Button>
          </Link>
        </CardContent>
      </Card>
    );
  }

  const openTxModal = () => {
    setTxType('advance');
    setTxDate(getShopTodayDateKey(shopTimezone));
    setTxAmount('');
    setTxNote('');
    setConfirmNegative(false);
    setTxError(null);
    setIsTxModalOpen(true);
  };

  const openEditModal = () => {
    setEditForm({
      name: employee.name,
      phone: employee.phone,
      role: employee.role,
      salary: employee.salary,
      startDate: employee.startDate,
      paydayDay: employee.paydayDay,
      active: employee.active,
      note: employee.note,
    });
    setIsEditOpen(true);
  };

  const handleSaveTx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (txLockRef.current) return;
    setTxError(null);

    if (!Number.isFinite(parsedTxAmount) || parsedTxAmount <= 0) {
      setTxError('يجب إدخال مبلغ صحيح أكبر من صفر.');
      return;
    }

    if (projection.willBeNegative && !confirmNegative) {
      setTxError('يرجى تأكيد الموافقة على التحذير قبل تسجيل حركة تجعل المتبقي المستحق سالباً.');
      return;
    }

    if (drawerCashImpact?.willBeNegative && drawerCashImpact.warningMessage) {
      const confirmed =
        typeof window === 'undefined' || window.confirm(drawerCashImpact.warningMessage);
      if (!confirmed) return;
    }

    txLockRef.current = true;
    setTxSaveState('saving');
    const res = await addEmployeeTransaction({
      employeeId: employee.id,
      date: txDate,
      type: txType,
      amount: parsedTxAmount,
      note: txNote.trim(),
    });

    if (!res.ok) {
      setTxError(res.error || 'تعذر تسجيل الحركة');
      setTxSaveState('idle');
      txLockRef.current = false;
      return;
    }

    setTxSaveState('saved');
    setTimeout(() => {
      setTxSaveState('idle');
      txLockRef.current = false;
      setIsTxModalOpen(false);
    }, 450);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editForm.name.trim() || editLockRef.current) return;
    editLockRef.current = true;
    setEditSaveState('saving');
    const res = await updateEmployee(employee.id, editForm);
    if (!res.ok) {
      setEditSaveState('idle');
      editLockRef.current = false;
      return;
    }
    setEditSaveState('saved');
    setTimeout(() => {
      setEditSaveState('idle');
      editLockRef.current = false;
      setIsEditOpen(false);
    }, 450);
  };

  return (
    <div className="space-y-6">
      {/* رأس الصفحة */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-line">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs text-ink-muted">
            <Link href="/employees" className="hover:text-primary font-semibold inline-flex items-center gap-1">
              <ArrowRight strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
              <span>الموظفون</span>
            </Link>
            <span>/</span>
            <span className="text-ink-strong font-semibold">{employee.name}</span>
          </div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-xl sm:text-2xl font-black text-ink-strong">{employee.name}</h1>
            <Badge variant="default">{employee.role}</Badge>
            <Badge variant={employee.active ? 'success' : 'draft'}>
              {employee.active ? 'نشط' : 'غير نشط'}
            </Badge>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Link href="/employees/payroll">
            <Button variant="outline" size="md">
              <Banknote strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
              <span>كشف الرواتب الشهري</span>
            </Button>
          </Link>
          {canManage && (
            <>
              <Button variant="outline" size="md" onClick={openEditModal}>
                <Edit strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
                <span>تعديل البيانات</span>
              </Button>
              <Button variant="primary" size="md" onClick={openTxModal}>
                <Plus strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
                <span>إضافة حركة مالية</span>
              </Button>
            </>
          )}
        </div>
      </div>

      {/* الملف الشخصي + ملخص هذا الشهر */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* بطاقة ملف الموظف */}
        <Card>
          <CardHeader>
            <CardTitle>ملف الموظف</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-xs sm:text-sm">
            <div className="flex justify-between py-1.5 border-b border-divider">
              <span className="text-ink-muted inline-flex items-center gap-1.5">
                <Phone strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                الهاتف
              </span>
              <span className="font-mono font-bold text-ink-strong">{employee.phone || '—'}</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-divider">
              <span className="text-ink-muted inline-flex items-center gap-1.5">
                <Banknote strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                الراتب الأساسي
              </span>
              <span className="font-mono font-black text-ink-strong">
                {formatCurrency(employee.salary)}
              </span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-divider">
              <span className="text-ink-muted inline-flex items-center gap-1.5">
                <Calendar strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                تاريخ البدء
              </span>
              <span className="font-mono text-ink-strong">{formatArabicDate(employee.startDate)}</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-divider">
              <span className="text-ink-muted">يوم صرف الراتب</span>
              <span className="font-bold text-ink-strong">يوم {employee.paydayDay} من كل شهر</span>
            </div>
            <div className="pt-1">
              <span className="text-ink-muted block mb-1">ملاحظات:</span>
              <p className="text-xs text-ink bg-surface-alt p-2.5 rounded-control border border-line">
                {employee.note || 'لا توجد ملاحظات مسجلة.'}
              </p>
            </div>
          </CardContent>
        </Card>

        {/* ملخص هذا الشهر */}
        <Card className="lg:col-span-2">
          <CardHeader>
            <div>
              <CardTitle>ملخص شهر {currentMonthLabel}</CardTitle>
              <p className="text-xs text-ink-muted mt-0.5">
                الراتب + المكافآت - الخصومات - السلف - المصروفات - دفعات الراتب = المتبقي المستحق
              </p>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div className="p-3 rounded-control bg-surface-alt border border-line">
                <span className="text-[11px] font-bold text-ink-muted block">الراتب الأساسي</span>
                <span className="text-lg font-black font-mono text-ink-strong mt-1 block">
                  {formatCurrency(thisMonthSummary.salary)}
                </span>
              </div>

              <div className="p-3 rounded-control bg-success-bg border border-success-border">
                <span className="text-[11px] font-bold text-success flex items-center gap-1">
                  <Gift strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                  المكافآت (+)
                </span>
                <span className="text-lg font-black font-mono text-success mt-1 block">
                  +{formatCurrency(thisMonthSummary.bonuses)}
                </span>
              </div>

              <div className="p-3 rounded-control bg-danger-bg border border-danger-border">
                <span className="text-[11px] font-bold text-danger-text flex items-center gap-1">
                  <MinusCircle strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                  الخصومات (-)
                </span>
                <span className="text-lg font-black font-mono text-danger-text mt-1 block">
                  -{formatCurrency(thisMonthSummary.deductions)}
                </span>
              </div>

              <div className="p-3 rounded-control bg-warning-bg border border-warning-border">
                <span className="text-[11px] font-bold text-warning block">السلف والمصروفات</span>
                <span className="text-lg font-black font-mono text-warning mt-1 block">
                  {formatCurrency(thisMonthSummary.advances + thisMonthSummary.expenses)}
                </span>
                <span className="text-[10px] text-ink-muted">
                  سلف: {formatCurrency(thisMonthSummary.advances)} • مصروفات: {formatCurrency(thisMonthSummary.expenses)}
                </span>
              </div>

              <div className="p-3 rounded-control bg-surface-alt border border-line">
                <span className="text-[11px] font-bold text-ink-muted flex items-center gap-1">
                  <Wallet strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                  إجمالي المنصرف
                </span>
                <span className="text-lg font-black font-mono text-ink-strong mt-1 block">
                  {formatCurrency(thisMonthSummary.totalPaidOut)}
                </span>
                <span className="text-[10px] text-ink-muted">
                  دفعات راتب: {formatCurrency(thisMonthSummary.salaryPayments)}
                </span>
              </div>

              <div
                className={`p-3 rounded-control border ${
                  thisMonthSummary.remainingDue < 0
                    ? 'bg-danger-bg border-danger-border'
                    : thisMonthSummary.remainingDue === 0
                    ? 'bg-success-bg border-success-border'
                    : 'bg-primary-tint border-primary/30'
                }`}
              >
                <span
                  className={`text-[11px] font-bold block ${
                    thisMonthSummary.remainingDue < 0
                      ? 'text-danger-text'
                      : thisMonthSummary.remainingDue === 0
                      ? 'text-success'
                      : 'text-primary'
                  }`}
                >
                  المتبقي المستحق الآن
                </span>
                <span
                  className={`text-lg font-black font-mono mt-1 block ${
                    thisMonthSummary.remainingDue < 0
                      ? 'text-danger-text'
                      : thisMonthSummary.remainingDue === 0
                      ? 'text-success'
                      : 'text-primary'
                  }`}
                >
                  {formatCurrency(thisMonthSummary.remainingDue)}
                </span>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* جدول جميع حركات الموظف */}
      <Card>
        <CardHeader className="flex-col sm:flex-row sm:items-center gap-3">
          <div>
            <CardTitle>سجل جميع الحركات ({filteredTxs.length})</CardTitle>
            <p className="text-xs text-ink-muted mt-0.5">
              كل السلف والمصروفات والمكافآت والخصومات ودفعات الراتب المسجلة للموظف
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <select
              aria-label="تصفية حسب الشهر"
              value={monthFilter}
              onChange={(e) => setMonthFilter(e.target.value)}
              className="h-9 px-3 text-xs font-bold border border-line rounded-control bg-surface text-ink-strong"
            >
              <option value="all">جميع الأشهر</option>
              {availableMonths.map((m) => (
                <option key={m} value={m}>
                  {formatMonthArabic(m)} ({m})
                </option>
              ))}
            </select>

            <select
              aria-label="تصفية حسب النوع"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as 'all' | EmployeeTransactionType)}
              className="h-9 px-3 text-xs font-bold border border-line rounded-control bg-surface text-ink-strong"
            >
              <option value="all">كل الأنواع</option>
              {TX_TYPES.map((t) => (
                <option key={t} value={t}>
                  {EMPLOYEE_TX_TYPE_META[t].label}
                </option>
              ))}
            </select>
          </div>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          {filteredTxs.length === 0 ? (
            <div className="p-10 text-center text-sm text-ink-muted">
              لا توجد حركات مسجلة لهذا الموظف ضمن الفلتر المختار.
            </div>
          ) : (
            <table className="w-full text-right text-xs sm:text-sm">
              <thead className="bg-surface-alt text-ink font-bold border-b border-line">
                <tr>
                  <th className="p-3 sm:p-4">التاريخ</th>
                  <th className="p-3 sm:p-4">نوع الحركة</th>
                  <th className="p-3 sm:p-4 text-center">المبلغ</th>
                  <th className="p-3 sm:p-4">الأثر على المستحق</th>
                  <th className="p-3 sm:p-4">ملاحظات</th>
                  <th className="p-3 sm:p-4">المسجِّل</th>
                  {canManage && <th className="p-3 sm:p-4 text-center">حذف</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-divider">
                {filteredTxs.map((tx) => {
                  const meta = EMPLOYEE_TX_TYPE_META[tx.type];
                  return (
                    <tr key={tx.id} className="hover:bg-surface-alt/60 transition-colors">
                      <td className="p-3 sm:p-4 font-mono text-xs text-ink-muted whitespace-nowrap">
                        {formatArabicDate(tx.date)}
                      </td>
                      <td className="p-3 sm:p-4 whitespace-nowrap">
                        <Badge variant={meta.badgeVariant}>{meta.label}</Badge>
                      </td>
                      <td className="p-3 sm:p-4 text-center font-mono font-black text-ink-strong whitespace-nowrap">
                        {formatCurrency(tx.amount)}
                      </td>
                      <td className="p-3 sm:p-4 whitespace-nowrap font-mono font-bold text-xs">
                        {meta.effect === 'add' ? (
                          <span className="text-success">+{formatCurrency(tx.amount)} (إضافة)</span>
                        ) : (
                          <span className="text-danger-text">-{formatCurrency(tx.amount)} (خصم/صرف)</span>
                        )}
                      </td>
                      <td className="p-3 sm:p-4 text-xs text-ink-muted">{tx.note || '—'}</td>
                      <td className="p-3 sm:p-4 text-xs text-ink-muted whitespace-nowrap">
                        {tx.createdByName || 'الإدارة'}
                      </td>
                      {canManage && (
                        <td className="p-3 sm:p-4 text-center">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              if (confirm('هل تريد حذف هذه الحركة المالية نهائياً؟')) {
                                void deleteEmployeeTransaction(tx.id);
                              }
                            }}
                            title="حذف الحركة"
                          >
                            <Trash2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-danger-text" />
                          </Button>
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

      {/* نافذة إضافة حركة مالية مع تحذير المتبقي السالب */}
      <Dialog
        isOpen={isTxModalOpen}
        onClose={() => setIsTxModalOpen(false)}
        title={`تسجيل حركة مالية: ${employee.name}`}
        description={`المتبقي المستحق لشهر ${formatMonthArabic(txTargetMonth)}: ${formatCurrency(targetMonthSummary?.remainingDue ?? 0)}`}
        maxWidth="md"
      >
        <form onSubmit={handleSaveTx} className="space-y-4">
          <div>
            <label className="text-xs font-bold text-ink block mb-1.5">نوع الحركة</label>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {TX_TYPES.map((t) => {
                const meta = EMPLOYEE_TX_TYPE_META[t];
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => {
                      setTxType(t);
                      setConfirmNegative(false);
                    }}
                    className={`p-2.5 rounded-control border text-xs font-bold transition-colors text-center ${
                      txType === t
                        ? 'bg-primary-tint border-primary text-primary'
                        : 'bg-surface border-line text-ink-muted hover:bg-surface-alt'
                    }`}
                  >
                    {meta.label}
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-ink-muted mt-1">{EMPLOYEE_TX_TYPE_META[txType].description}</p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold text-ink block mb-1">التاريخ</label>
              <input
                type="date"
                required
                value={txDate}
                onChange={(e) => {
                  setTxDate(e.target.value);
                  setConfirmNegative(false);
                }}
                className="w-full h-11 px-3 text-sm font-mono border border-line bg-surface text-ink-strong rounded-control focus:outline-none focus:border-primary"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-ink block mb-1">المبلغ (ج.م)</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={txAmount}
                onChange={(e) => {
                  setTxAmount(e.target.value);
                  setConfirmNegative(false);
                }}
                placeholder="0.00"
                className="w-full h-11 px-3 text-sm font-mono font-bold border border-line bg-surface text-ink-strong rounded-control focus:outline-none focus:border-primary"
              />
            </div>
          </div>

          <div>
            <label className="text-xs font-bold text-ink block mb-1">ملاحظة / البيان</label>
            <input
              type="text"
              value={txNote}
              onChange={(e) => setTxNote(e.target.value)}
              placeholder="مثال: سلفة منتصف الشهر أو مكافأة مبيعات"
              className="w-full h-11 px-3 text-sm border border-line bg-surface text-ink-strong placeholder:text-ink-muted rounded-control focus:outline-none focus:border-primary"
            />
          </div>

          {/* معاينة المتبقي بعد الحركة + تحذير الرصيد السالب */}
          {parsedTxAmount > 0 && targetMonthSummary && (
            <div
              className={`p-3 rounded-control border text-xs space-y-2 ${
                projection.willBeNegative
                  ? 'bg-danger-bg border-danger-border text-danger-text'
                  : 'bg-surface-alt border-line text-ink'
              }`}
            >
              <div className="flex items-center justify-between font-bold">
                <span>المتبقي المستحق بعد هذه الحركة:</span>
                <span className="font-mono text-sm">{formatCurrency(projection.nextRemainingDue)}</span>
              </div>

              {projection.willBeNegative && (
                <div className="space-y-2 pt-1 border-t border-danger-border">
                  <div className="flex items-start gap-2 font-semibold">
                    <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>
                      تحذير: هذه العملية ستجعل المتبقي المستحق للموظف سالباً بمقدار{' '}
                      {formatCurrency(projection.deficitAmount)} لشهر {formatMonthArabic(txTargetMonth)}!
                    </span>
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer font-bold">
                    <input
                      type="checkbox"
                      checked={confirmNegative}
                      onChange={(e) => setConfirmNegative(e.target.checked)}
                      className="w-4 h-4 accent-truffle cursor-pointer"
                    />
                    <span>أفهم التحذير وأوافق على المتابعة رغم تحول المتبقي للسالب</span>
                  </label>
                </div>
              )}
            </div>
          )}

          {drawerCashImpact?.willBeNegative && drawerCashImpact.warningMessage && (
            <div role="alert" className="p-3 rounded-control bg-warning-bg border border-warning-border text-warning text-xs font-bold flex items-start gap-2">
              <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{drawerCashImpact.warningMessage}</span>
            </div>
          )}

          {txError && (
            <div className="p-3 rounded-control bg-danger-bg border border-danger-border text-danger-text text-xs font-semibold">
              {txError}
            </div>
          )}

          <div className="pt-2 border-t border-divider flex justify-end gap-2">
            <Button type="button" variant="outline" size="md" onClick={() => setIsTxModalOpen(false)}>
              إلغاء
            </Button>
            <Button
              type="submit"
              variant={projection.willBeNegative ? 'danger' : 'primary'}
              size="md"
              saveState={txSaveState}
            >
              {projection.willBeNegative ? 'تأكيد التسجيل رغم التجاوز' : 'حفظ الحركة'}
            </Button>
          </div>
        </form>
      </Dialog>

      {/* نافذة تعديل بيانات الموظف */}
      <Dialog
        isOpen={isEditOpen}
        onClose={() => setIsEditOpen(false)}
        title={`تعديل بيانات: ${employee.name}`}
        maxWidth="lg"
      >
        <form onSubmit={handleSaveEdit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="text-xs font-bold text-ink block mb-1">اسم الموظف</label>
              <input
                type="text"
                required
                value={editForm.name}
                onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                className="w-full h-11 px-3 text-sm border border-line bg-surface text-ink-strong rounded-control focus:outline-none focus:border-primary"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-ink block mb-1">الهاتف</label>
              <input
                type="text"
                value={editForm.phone}
                onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
                className="w-full h-11 px-3 text-sm font-mono border border-line bg-surface text-ink-strong rounded-control focus:outline-none focus:border-primary"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-ink block mb-1">الوظيفة</label>
              <input
                type="text"
                required
                value={editForm.role}
                onChange={(e) => setEditForm({ ...editForm, role: e.target.value })}
                className="w-full h-11 px-3 text-sm border border-line bg-surface text-ink-strong rounded-control focus:outline-none focus:border-primary"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-ink block mb-1">الراتب الشهري (ج.م)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={editForm.salary}
                onChange={(e) => setEditForm({ ...editForm, salary: parseFloat(e.target.value) || 0 })}
                className="w-full h-11 px-3 text-sm font-mono font-bold border border-line bg-surface text-ink-strong rounded-control focus:outline-none focus:border-primary"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-ink block mb-1">يوم الصرف (1-31)</label>
              <input
                type="number"
                min="1"
                max="31"
                required
                value={editForm.paydayDay}
                onChange={(e) =>
                  setEditForm({ ...editForm, paydayDay: Math.max(1, Math.min(31, parseInt(e.target.value) || 1)) })
                }
                className="w-full h-11 px-3 text-sm font-mono font-bold border border-line bg-surface text-ink-strong rounded-control focus:outline-none focus:border-primary"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-ink block mb-1">تاريخ البدء</label>
              <input
                type="date"
                required
                value={editForm.startDate}
                onChange={(e) => setEditForm({ ...editForm, startDate: e.target.value })}
                className="w-full h-11 px-3 text-sm font-mono border border-line bg-surface text-ink-strong rounded-control focus:outline-none focus:border-primary"
              />
            </div>
            <div className="flex items-center gap-2 pt-5">
              <input
                id="edit-emp-active"
                type="checkbox"
                checked={editForm.active}
                onChange={(e) => setEditForm({ ...editForm, active: e.target.checked })}
                className="w-4 h-4 accent-primary cursor-pointer"
              />
              <label htmlFor="edit-emp-active" className="text-xs font-bold text-ink cursor-pointer">
                موظف نشط
              </label>
            </div>
            <div className="sm:col-span-2">
              <label className="text-xs font-bold text-ink block mb-1">ملاحظات</label>
              <input
                type="text"
                value={editForm.note}
                onChange={(e) => setEditForm({ ...editForm, note: e.target.value })}
                className="w-full h-11 px-3 text-sm border border-line bg-surface text-ink-strong rounded-control focus:outline-none focus:border-primary"
              />
            </div>
          </div>
          <div className="pt-2 border-t border-divider flex justify-end gap-2">
            <Button type="button" variant="outline" size="md" onClick={() => setIsEditOpen(false)}>
              إلغاء
            </Button>
            <Button type="submit" variant="primary" size="md" saveState={editSaveState}>
              حفظ التعديلات
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}

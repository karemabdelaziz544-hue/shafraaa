'use client';

import React, { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  UserCheck,
  Plus,
  Search,
  Banknote,
  Phone,
  Calendar,
  Wallet,
  Edit,
  ArrowLeft,
  Users,
  AlertTriangle,
} from 'lucide-react';
import { useShop } from '@/lib/store/shop-store';
import {
  computeEmployeeMonthlyPayroll,
  formatMonthArabic,
  getCurrentMonthKey,
  type Employee,
} from '@/lib/payroll';
import { formatCurrency } from '@/lib/formatters';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button, type SaveButtonState } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { TablePageSkeleton } from '@/components/ui/skeleton';
import { ICON_TOKENS } from '@/lib/design-tokens';
import { getShopTodayDateKey } from '@/lib/timezone';
import {
  validatePhone,
  findDuplicatePhone,
  validateNumberField,
  MAX_SAFE_MONEY,
} from '@/lib/validation';

export default function EmployeesListPage() {
  const {
    employees,
    employeeTransactions,
    addEmployee,
    updateEmployee,
    can,
    isInitialLoading,
    shopTimezone,
  } = useShop();

  const canManage = can('employees.manage');
  const currentMonth = useMemo(() => getCurrentMonthKey(shopTimezone), [shopTimezone]);
  const currentMonthLabel = useMemo(() => formatMonthArabic(currentMonth), [currentMonth]);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('active');

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState<Employee | null>(null);
  const [saveState, setSaveState] = useState<SaveButtonState>('idle');
  const saveLockRef = useRef(false);

  const [formError, setFormError] = useState<string | null>(null);
  const [formData, setFormData] = useState({
    name: '',
    phone: '',
    role: 'موظف مبيعات',
    salary: '',
    startDate: getShopTodayDateKey(shopTimezone),
    paydayDay: '1',
    active: true,
    note: '',
  });

  const duplicateEmployeeByPhone = findDuplicatePhone(
    formData.phone,
    employees,
    editingEmployee?.id
  );

  const payrollByEmployee = useMemo(() => {
    const map = new Map<string, ReturnType<typeof computeEmployeeMonthlyPayroll>>();
    for (const emp of employees) {
      map.set(emp.id, computeEmployeeMonthlyPayroll(emp, employeeTransactions, currentMonth));
    }
    return map;
  }, [employees, employeeTransactions, currentMonth]);

  const filteredEmployees = useMemo(() => {
    return employees.filter((e) => {
      if (statusFilter === 'active' && !e.active) return false;
      if (statusFilter === 'inactive' && e.active) return false;
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      return (
        e.name.toLowerCase().includes(q) ||
        e.role.toLowerCase().includes(q) ||
        e.phone.includes(q)
      );
    });
  }, [employees, statusFilter, searchQuery]);

  const activeEmployees = useMemo(() => employees.filter((e) => e.active), [employees]);

  const totals = useMemo(() => {
    let totalSalaries = 0;
    let totalPaidOut = 0;
    let totalRemaining = 0;
    for (const emp of activeEmployees) {
      const p = payrollByEmployee.get(emp.id);
      if (!p) continue;
      totalSalaries += p.salary;
      totalPaidOut += p.totalPaidOut;
      totalRemaining += p.remainingDue;
    }
    return {
      totalSalaries: Number(totalSalaries.toFixed(2)),
      totalPaidOut: Number(totalPaidOut.toFixed(2)),
      totalRemaining: Number(totalRemaining.toFixed(2)),
    };
  }, [activeEmployees, payrollByEmployee]);

  if (isInitialLoading) {
    return <TablePageSkeleton columns={4} rows={4} />;
  }

  const handleOpenAdd = () => {
    setEditingEmployee(null);
    setFormError(null);
    setFormData({
      name: '',
      phone: '',
      role: 'موظف مبيعات',
      salary: '',
      startDate: getShopTodayDateKey(shopTimezone),
      paydayDay: '1',
      active: true,
      note: '',
    });
    setIsModalOpen(true);
  };

  const handleOpenEdit = (emp: Employee) => {
    setEditingEmployee(emp);
    setFormError(null);
    setFormData({
      name: emp.name,
      phone: emp.phone,
      role: emp.role,
      salary: String(emp.salary),
      startDate: emp.startDate,
      paydayDay: String(emp.paydayDay),
      active: emp.active,
      note: emp.note,
    });
    setIsModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saveLockRef.current) return;
    setFormError(null);

    if (!formData.name.trim()) {
      setFormError('اسم الموظف مطلوب.');
      return;
    }

    if (!formData.role.trim()) {
      setFormError('الوظيفة / الدور مطلوب.');
      return;
    }

    const phoneCheck = validatePhone(formData.phone, { required: false });
    if (!phoneCheck.valid) {
      setFormError(phoneCheck.error || 'رقم الهاتف غير صالح.');
      return;
    }

    const salaryCheck = validateNumberField(formData.salary, 'الراتب الشهري الأساسي', {
      required: true,
      min: 0,
      max: MAX_SAFE_MONEY,
    });
    if (!salaryCheck.valid) {
      setFormError(salaryCheck.error || 'قيمة الراتب غير صالحة.');
      return;
    }

    const paydayCheck = validateNumberField(formData.paydayDay, 'يوم صرف الراتب', {
      required: true,
      min: 1,
      max: 31,
    });
    if (!paydayCheck.valid || !Number.isInteger(paydayCheck.value)) {
      setFormError(paydayCheck.error || 'يوم صرف الراتب يجب أن يكون رقماً صحيحاً بين 1 و 31.');
      return;
    }

    if (duplicateEmployeeByPhone) {
      const proceed = window.confirm(
        `رقم الهاتف "${phoneCheck.normalized}" مسجل بالفعل للموظف "${duplicateEmployeeByPhone.name}". هل تريد المتابعة بنفس الرقم؟`
      );
      if (!proceed) return;
    }

    saveLockRef.current = true;
    setSaveState('saving');

    const payload = {
      name: formData.name.trim(),
      phone: phoneCheck.normalized,
      role: formData.role.trim(),
      salary: salaryCheck.value,
      startDate: formData.startDate,
      paydayDay: paydayCheck.value,
      active: formData.active,
      note: formData.note,
    };

    const res = editingEmployee
      ? await updateEmployee(editingEmployee.id, payload)
      : await addEmployee(payload);

    if (!res.ok) {
      setFormError(res.error || 'تعذر حفظ بيانات الموظف.');
      setSaveState('idle');
      saveLockRef.current = false;
      return;
    }

    setSaveState('saved');
    setTimeout(() => {
      setSaveState('idle');
      saveLockRef.current = false;
      setIsModalOpen(false);
    }, 450);
  };

  return (
    <div className="space-y-6">
      {/* رأس الصفحة */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-line">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-ink-strong flex items-center gap-2">
            <UserCheck strokeWidth={ICON_TOKENS.strokeWidth} className="w-6 h-6 text-primary" />
            <span>الموظفون والرواتب والسلف</span>
          </h1>
          <p className="text-xs text-ink-muted mt-0.5">
            متابعة رواتب الفريق والسلف والمكافآت والمنصرف خلال شهر {currentMonthLabel}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Link href="/employees/payroll">
            <Button variant="outline" size="md">
              <Banknote strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1 text-primary" />
              <span>كشف الرواتب الشهري</span>
            </Button>
          </Link>
          {canManage && (
            <Button variant="primary" size="md" onClick={handleOpenAdd}>
              <Plus strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
              <span>إضافة موظف جديد</span>
            </Button>
          )}
        </div>
      </div>

      {/* مؤشرات الشهر الحالي */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-4 sm:p-5">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-ink-muted">الموظفون النشطون</span>
              <Users strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-primary" />
            </div>
            <div className="text-2xl font-black font-mono text-ink-strong">
              {activeEmployees.length} <span className="text-xs font-sans text-ink-muted">من {employees.length}</span>
            </div>
            <p className="text-[11px] text-ink-muted mt-1">شهر {currentMonthLabel}</p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 sm:p-5">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-ink-muted">إجمالي الرواتب الأساسية</span>
              <Banknote strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-ink-muted" />
            </div>
            <div className="text-2xl font-black font-mono text-ink-strong">
              {formatCurrency(totals.totalSalaries)}
            </div>
            <p className="text-[11px] text-ink-muted mt-1">رواتب الموظفين النشطين شهرياً</p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 sm:p-5">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-ink-muted">إجمالي المنصرف هذا الشهر</span>
              <Wallet strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-warning" />
            </div>
            <div className="text-2xl font-black font-mono text-warning">
              {formatCurrency(totals.totalPaidOut)}
            </div>
            <p className="text-[11px] text-ink-muted mt-1">سلف + مصروفات + دفعات راتب</p>
          </CardContent>
        </Card>

        <Card className="bg-gradient-to-br from-abyssal to-fantastic text-palladian border-abyssal">
          <CardContent className="p-4 sm:p-5">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-oatmeal">إجمالي المتبقي المستحق</span>
              <Banknote strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-flame" />
            </div>
            <div className="text-2xl font-black font-mono text-flame">
              {formatCurrency(totals.totalRemaining)}
            </div>
            <p className="text-[11px] text-oatmeal mt-1">صافي المستحق للصرف لشهر {currentMonthLabel}</p>
          </CardContent>
        </Card>
      </div>

      {/* شريط البحث والفلترة */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-ink-muted absolute right-3.5 top-3" />
          <input
            type="text"
            placeholder="ابحث باسم الموظف أو الوظيفة أو رقم الهاتف..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full h-11 pr-11 pl-4 rounded-control border border-line bg-surface text-ink-strong placeholder:text-ink-muted text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/25"
          />
        </div>

        <div className="inline-flex rounded-control border border-line bg-surface p-1 gap-1 self-start">
          {(
            [
              { key: 'active', label: 'النشطون' },
              { key: 'all', label: 'الكل' },
              { key: 'inactive', label: 'غير النشطين' },
            ] as const
          ).map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setStatusFilter(f.key)}
              className={`px-3 py-1.5 rounded-control text-xs font-bold transition-colors ${
                statusFilter === f.key
                  ? 'bg-primary text-primary-fg'
                  : 'text-ink-muted hover:text-ink-strong hover:bg-surface-alt'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* بطاقات الموظفين — بطاقة لكل موظف */}
      {filteredEmployees.length === 0 ? (
        <Card>
          <CardContent className="p-12 text-center space-y-3">
            <UserCheck strokeWidth={ICON_TOKENS.strokeWidth} className="w-10 h-10 text-ink-muted mx-auto" />
            <p className="text-sm font-bold text-ink-strong">لا يوجد موظفون مطابقون للبحث</p>
            <p className="text-xs text-ink-muted">
              أضف موظفاً جديداً لبدء تسجيل الرواتب والسلف والمكافآت والخصومات.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredEmployees.map((emp) => {
            const payroll = payrollByEmployee.get(emp.id)!;
            const isOverpaid = payroll.remainingDue < 0;
            const isSettled = payroll.remainingDue === 0;

            return (
              <Card key={emp.id} className="flex flex-col justify-between hover:border-primary/40">
                <CardContent className="p-5 space-y-4">
                  {/* رأس البطاقة */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-11 h-11 rounded-pill bg-primary-tint text-primary font-black text-base flex items-center justify-center shrink-0">
                        {emp.name.slice(0, 1)}
                      </div>
                      <div className="min-w-0">
                        <Link
                          href={`/employees/${emp.id}`}
                          className="font-bold text-base text-ink-strong hover:text-primary transition-colors block truncate"
                        >
                          {emp.name}
                        </Link>
                        <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                          <Badge variant="default" className="text-[10px]">
                            {emp.role}
                          </Badge>
                          <Badge variant={emp.active ? 'success' : 'draft'} className="text-[10px]">
                            {emp.active ? 'نشط' : 'موقوف'}
                          </Badge>
                        </div>
                      </div>
                    </div>

                    {canManage && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleOpenEdit(emp)}
                        title="تعديل بيانات الموظف"
                      >
                        <Edit strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-ink-muted" />
                      </Button>
                    )}
                  </div>

                  {/* معلومات التواصل ويوم الصرف */}
                  <div className="flex items-center justify-between text-xs text-ink-muted pt-1 border-t border-divider">
                    <span className="inline-flex items-center gap-1 font-mono">
                      <Phone strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                      {emp.phone || 'بدون هاتف'}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Calendar strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                      يوم الصرف: {emp.paydayDay}
                    </span>
                  </div>

                  {/* أرقام الشهر الحالي: الراتب، المنصرف هذا الشهر، المتبقي المستحق */}
                  <div className="grid grid-cols-3 gap-2 pt-1">
                    <div className="p-2.5 rounded-control bg-surface-alt border border-line">
                      <span className="text-[10px] font-bold text-ink-muted block">الراتب</span>
                      <span className="text-xs sm:text-sm font-black font-mono text-ink-strong mt-0.5 block">
                        {formatCurrency(payroll.salary)}
                      </span>
                    </div>

                    <div className="p-2.5 rounded-control bg-warning-bg border border-warning-border">
                      <span className="text-[10px] font-bold text-warning block">المنصرف هذا الشهر</span>
                      <span className="text-xs sm:text-sm font-black font-mono text-warning mt-0.5 block">
                        {formatCurrency(payroll.totalPaidOut)}
                      </span>
                    </div>

                    <div
                      className={`p-2.5 rounded-control border ${
                        isOverpaid
                          ? 'bg-danger-bg border-danger-border'
                          : isSettled
                          ? 'bg-success-bg border-success-border'
                          : 'bg-primary-tint border-primary/30'
                      }`}
                    >
                      <span
                        className={`text-[10px] font-bold block ${
                          isOverpaid
                            ? 'text-danger-text'
                            : isSettled
                            ? 'text-success'
                            : 'text-primary'
                        }`}
                      >
                        المتبقي المستحق
                      </span>
                      <span
                        className={`text-xs sm:text-sm font-black font-mono mt-0.5 block ${
                          isOverpaid
                            ? 'text-danger-text'
                            : isSettled
                            ? 'text-success'
                            : 'text-primary'
                        }`}
                      >
                        {formatCurrency(payroll.remainingDue)}
                      </span>
                    </div>
                  </div>

                  {isOverpaid && (
                    <div className="p-2 rounded-control bg-danger-bg border border-danger-border text-danger-text text-[11px] font-semibold flex items-center gap-1.5">
                      <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5 shrink-0" />
                      <span>تنبيه: المنصرف تجاوز المستحق بمقدار {formatCurrency(Math.abs(payroll.remainingDue))}</span>
                    </div>
                  )}

                  {/* أزرار الانتقال */}
                  <div className="pt-2 border-t border-divider flex items-center justify-between gap-2">
                    <span className="text-[11px] text-ink-muted">
                      حركات الشهر: <strong className="text-ink-strong">{payroll.transactionsCount}</strong>
                    </span>
                    <Link href={`/employees/${emp.id}`}>
                      <Button variant="outline" size="sm" className="text-xs gap-1">
                        <span>الملف والحركات</span>
                        <ArrowLeft strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                      </Button>
                    </Link>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* نافذة إضافة / تعديل موظف */}
      <Dialog
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={editingEmployee ? `تعديل بيانات الموظف: ${editingEmployee.name}` : 'إضافة موظف جديد'}
        maxWidth="lg"
      >
        <form onSubmit={handleSave} noValidate className="space-y-4">
          {formError && (
            <div
              role="alert"
              className="p-3 rounded-control bg-danger-bg border border-danger-border text-danger-text text-xs font-bold flex items-start gap-2"
            >
              <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="text-xs font-bold text-ink block mb-1">
                اسم الموظف <span className="text-danger-text">*</span>
              </label>
              <input
                type="text"
                required
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                placeholder="مثال: محمود سعيد عبد الرحمن"
                className="w-full h-11 px-3 text-sm border border-line bg-surface text-ink-strong placeholder:text-ink-muted rounded-control focus:outline-none focus:border-primary"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-ink block mb-1">رقم الهاتف</label>
              <input
                type="text"
                value={formData.phone}
                onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                placeholder="010xxxxxxxx"
                className="w-full h-11 px-3 text-sm font-mono border border-line bg-surface text-ink-strong placeholder:text-ink-muted rounded-control focus:outline-none focus:border-primary"
              />
              {duplicateEmployeeByPhone && (
                <p className="text-[11px] text-warning font-bold mt-1">
                  تنبيه: هذا الرقم مسجل بالفعل للموظف &quot;{duplicateEmployeeByPhone.name}&quot;.
                </p>
              )}
            </div>

            <div>
              <label className="text-xs font-bold text-ink block mb-1">الوظيفة / الدور</label>
              <input
                type="text"
                required
                value={formData.role}
                onChange={(e) => setFormData({ ...formData, role: e.target.value })}
                placeholder="فني مفاتيح، كاشير، مسؤول مخزن..."
                className="w-full h-11 px-3 text-sm border border-line bg-surface text-ink-strong placeholder:text-ink-muted rounded-control focus:outline-none focus:border-primary"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-ink block mb-1">
                الراتب الشهري الأساسي (ج.م) <span className="text-danger-text">*</span>
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                max={MAX_SAFE_MONEY}
                value={formData.salary}
                onChange={(e) => setFormData({ ...formData, salary: e.target.value })}
                placeholder="0.00"
                className="w-full h-11 px-3 text-sm font-mono font-bold border border-line bg-surface text-ink-strong rounded-control focus:outline-none focus:border-primary"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-ink block mb-1">يوم صرف الراتب (1 - 31)</label>
              <input
                type="number"
                min="1"
                max="31"
                value={formData.paydayDay}
                onChange={(e) => setFormData({ ...formData, paydayDay: e.target.value })}
                className="w-full h-11 px-3 text-sm font-mono font-bold border border-line bg-surface text-ink-strong rounded-control focus:outline-none focus:border-primary"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-ink block mb-1">تاريخ بداية العمل</label>
              <input
                type="date"
                required
                value={formData.startDate}
                onChange={(e) => setFormData({ ...formData, startDate: e.target.value })}
                className="w-full h-11 px-3 text-sm font-mono border border-line bg-surface text-ink-strong rounded-control focus:outline-none focus:border-primary"
              />
            </div>

            <div className="flex items-center gap-2 pt-5">
              <input
                id="emp-active-toggle"
                type="checkbox"
                checked={formData.active}
                onChange={(e) => setFormData({ ...formData, active: e.target.checked })}
                className="w-4 h-4 accent-primary cursor-pointer"
              />
              <label htmlFor="emp-active-toggle" className="text-xs font-bold text-ink cursor-pointer">
                موظف نشط حالياً (يظهر في كشف الرواتب الشهري)
              </label>
            </div>

            <div className="sm:col-span-2">
              <label className="text-xs font-bold text-ink block mb-1">ملاحظات</label>
              <input
                type="text"
                value={formData.note}
                onChange={(e) => setFormData({ ...formData, note: e.target.value })}
                placeholder="ملاحظات إضافية عن الموظف أو مواعيد الوردية..."
                className="w-full h-11 px-3 text-sm border border-line bg-surface text-ink-strong placeholder:text-ink-muted rounded-control focus:outline-none focus:border-primary"
              />
            </div>
          </div>

          <div className="pt-3 border-t border-divider flex justify-end gap-2">
            <Button type="button" variant="outline" size="md" onClick={() => setIsModalOpen(false)}>
              إلغاء
            </Button>
            <Button type="submit" variant="primary" size="md" saveState={saveState}>
              {editingEmployee ? 'حفظ التعديلات' : 'إضافة الموظف'}
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}

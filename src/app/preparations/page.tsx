'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  UtensilsCrossed,
  Plus,
  Edit3,
  Trash2,
  ArrowUp,
  ArrowDown,
  AlertTriangle,
  Check,
  X,
  ShieldAlert,
  Settings,
} from 'lucide-react';
import { useShop, type Preparation } from '@/lib/store/shop-store';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { ICON_TOKENS } from '@/lib/design-tokens';

function formatPriceDelta(priceDelta: number): string {
  if (!Number.isFinite(priceDelta) || priceDelta <= 0) {
    return 'بدون زيادة';
  }
  const formatted = Number.isInteger(priceDelta)
    ? String(priceDelta)
    : priceDelta.toFixed(2);
  return `+${formatted} ج.م`;
}

export default function PreparationsPage() {
  const {
    features,
    preparations,
    addPreparation,
    updatePreparation,
    deletePreparation,
    can,
  } = useShop();

  const canManage = can('preparations.manage');

  const [newName, setNewName] = useState('');
  const [newPriceDelta, setNewPriceDelta] = useState('0');
  const [addError, setAddError] = useState<string | null>(null);
  const [isAdding, setIsAdding] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editPriceDelta, setEditPriceDelta] = useState('0');
  const [editError, setEditError] = useState<string | null>(null);
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  const [deletingPrep, setDeletingPrep] = useState<Preparation | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const sortedPreparations = useMemo(
    () =>
      [...preparations]
        .filter((p) => !p.deletedAt)
        .sort((a, b) => {
          const orderDiff = (a.sortOrder ?? 100) - (b.sortOrder ?? 100);
          if (orderDiff !== 0) return orderDiff;
          return (a.name || '').localeCompare(b.name || '', 'ar');
        }),
    [preparations]
  );

  if (!features?.preparations) {
    return (
      <div className="space-y-5">
        <div className="pb-2 border-b border-line">
          <h1 className="text-xl sm:text-2xl font-black text-ink-strong flex items-center gap-2">
            <UtensilsCrossed strokeWidth={ICON_TOKENS.strokeWidth} className="w-6 h-6 text-primary" />
            <span>التجهيزات</span>
          </h1>
        </div>
        <Card>
          <CardContent className="p-10 text-center space-y-3">
            <div className="w-12 h-12 rounded-control bg-warning-bg text-warning border border-warning-border flex items-center justify-center mx-auto">
              <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-6 h-6" />
            </div>
            <p className="text-base font-bold text-ink-strong">
              ميزة التجهيزات غير مفعّلة لنوع نشاط هذا المحل
            </p>
            <p className="text-xs text-ink-muted max-w-md mx-auto">
              التجهيزات متاحة لأنشطة «مطعم» (مطاعم وأسماك وجزارة). يمكنك تعديل نوع النشاط من إعدادات المحل.
            </p>
            <div className="pt-2">
              <Link
                href="/settings"
                className="inline-flex items-center gap-2 h-10 px-4 rounded-control bg-primary text-primary-fg text-sm font-bold hover:opacity-95 transition-opacity"
              >
                <Settings strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                <span>الذهاب إلى الإعدادات</span>
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!canManage) {
    return (
      <div className="space-y-5">
        <Card>
          <CardContent className="p-10 text-center space-y-3">
            <div className="w-12 h-12 rounded-control bg-danger-bg text-danger-text border border-danger-border flex items-center justify-center mx-auto">
              <ShieldAlert strokeWidth={ICON_TOKENS.strokeWidth} className="w-6 h-6" />
            </div>
            <p className="text-base font-bold text-ink-strong">غير مصرح لك بالوصول إلى إدارة التجهيزات</p>
            <p className="text-xs text-ink-muted">
              تحتاج إلى صلاحية «إدارة التجهيزات» لتعديل قائمة التجهيزات وربطها بالأصناف.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isAdding) return;
    setAddError(null);

    const trimmed = newName.trim();
    if (!trimmed) {
      setAddError('يرجى إدخال اسم التجهيز.');
      return;
    }

    const parsedDelta = parseFloat(newPriceDelta || '0');
    if (!Number.isFinite(parsedDelta) || parsedDelta < 0) {
      setAddError('قيمة الزيادة يجب أن تكون رقماً صفراً أو أكبر.');
      return;
    }

    setIsAdding(true);
    try {
      const res = await addPreparation({ name: trimmed, priceDelta: parsedDelta });
      if (!res.ok) {
        setAddError(res.error || 'تعذر إضافة التجهيز.');
        return;
      }
      setNewName('');
      setNewPriceDelta('0');
    } finally {
      setIsAdding(false);
    }
  };

  const startEdit = (prep: Preparation) => {
    setEditingId(prep.id);
    setEditName(prep.name);
    setEditPriceDelta(String(prep.priceDelta ?? 0));
    setEditError(null);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingId || isSavingEdit) return;
    setEditError(null);

    const trimmed = editName.trim();
    if (!trimmed) {
      setEditError('يرجى إدخال اسم التجهيز.');
      return;
    }

    const parsedDelta = parseFloat(editPriceDelta || '0');
    if (!Number.isFinite(parsedDelta) || parsedDelta < 0) {
      setEditError('قيمة الزيادة يجب أن تكون رقماً صفراً أو أكبر.');
      return;
    }

    setIsSavingEdit(true);
    try {
      const res = await updatePreparation(editingId, {
        name: trimmed,
        priceDelta: parsedDelta,
      });
      if (!res.ok) {
        setEditError(res.error || 'تعذر حفظ التعديل.');
        return;
      }
      setEditingId(null);
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleToggleActive = async (prep: Preparation) => {
    await updatePreparation(prep.id, { isActive: !prep.isActive });
  };

  const handleReorder = async (prep: Preparation, direction: 'up' | 'down') => {
    const idx = sortedPreparations.findIndex((p) => p.id === prep.id);
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (idx < 0 || swapIdx < 0 || swapIdx >= sortedPreparations.length) return;

    const neighbor = sortedPreparations[swapIdx];
    const currentOrder = (idx + 1) * 10;
    const neighborOrder = (swapIdx + 1) * 10;

    await updatePreparation(prep.id, { sortOrder: neighborOrder });
    await updatePreparation(neighbor.id, { sortOrder: currentOrder });
  };

  const handleConfirmDelete = async () => {
    if (!deletingPrep || isDeleting) return;
    setIsDeleting(true);
    try {
      const res = await deletePreparation(deletingPrep.id);
      if (res.ok) {
        setDeletingPrep(null);
      }
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="pb-2 border-b border-line">
        <h1 className="text-xl sm:text-2xl font-black text-ink-strong flex items-center gap-2">
          <UtensilsCrossed strokeWidth={ICON_TOKENS.strokeWidth} className="w-6 h-6 text-primary" />
          <span>التجهيزات</span>
        </h1>
        <p className="text-xs text-ink-muted">
          إدارة قائمة التجهيزات (طريقة خروج الصنف للعميل مثل: مشوي، سنجاري، زيت وليمون) وربطها بالأصناف من شاشة المنتجات.
        </p>
      </div>

      {/* نموذج إضافة تجهيز جديد */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base font-bold">إضافة تجهيز جديد</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleAdd} noValidate className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-6">
                <Input
                  label="اسم التجهيز *"
                  placeholder="مثال: مشوي، سنجاري، زيت وليمون..."
                  value={newName}
                  disabled={isAdding}
                  onChange={(e) => {
                    setNewName(e.target.value);
                    if (addError) setAddError(null);
                  }}
                />
              </div>
              <div className="sm:col-span-3">
                <Input
                  label="زيادة السعر (ج.م)"
                  type="number"
                  min="0"
                  step="0.01"
                  value={newPriceDelta}
                  disabled={isAdding}
                  onChange={(e) => {
                    setNewPriceDelta(e.target.value);
                    if (addError) setAddError(null);
                  }}
                />
              </div>
              <div className="sm:col-span-3">
                <Button type="submit" variant="primary" size="md" isLoading={isAdding} className="w-full">
                  <Plus strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                  <span>إضافة تجهيز</span>
                </Button>
              </div>
            </div>

            {addError && (
              <div
                role="alert"
                className="p-2.5 rounded-xl bg-danger-bg border border-danger-border text-danger-text text-xs font-bold flex items-center gap-2"
              >
                <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0" />
                <span>{addError}</span>
              </div>
            )}
          </form>
        </CardContent>
      </Card>

      {/* قائمة التجهيزات */}
      {sortedPreparations.length === 0 ? (
        <Card>
          <CardContent className="p-12 text-center space-y-2">
            <div className="w-12 h-12 rounded-control bg-primary-tint text-primary flex items-center justify-center mx-auto">
              <UtensilsCrossed strokeWidth={ICON_TOKENS.strokeWidth} className="w-6 h-6" />
            </div>
            <p className="text-base font-bold text-ink-strong">لا توجد تجهيزات مسجلة بعد</p>
            <p className="text-xs text-ink-muted max-w-md mx-auto">
              التجهيز هو الطريقة التي يخرج بها الصنف للعميل، مثل: مشوي، سنجاري، زيت وليمون. أضف أول تجهيز بالأعلى لتتمكن من ربطه بالأصناف.
            </p>
          </CardContent>
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <CardHeader className="pb-3 border-b border-divider">
            <CardTitle className="text-base font-bold">
              قائمة التجهيزات ({sortedPreparations.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0 divide-y divide-divider">
            {sortedPreparations.map((prep, idx) => {
              const isEditing = editingId === prep.id;
              return (
                <div
                  key={prep.id}
                  className="p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-surface-alt/40 transition-colors"
                >
                  {isEditing ? (
                    <form
                      onSubmit={handleSaveEdit}
                      noValidate
                      className="flex-1 flex flex-col sm:flex-row sm:items-center gap-2"
                    >
                      <input
                        type="text"
                        value={editName}
                        disabled={isSavingEdit}
                        autoFocus
                        onChange={(e) => setEditName(e.target.value)}
                        className="flex-1 h-9 px-3 text-sm border border-line bg-surface text-ink-strong rounded-lg focus:outline-none focus:border-flame"
                      />
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={editPriceDelta}
                        disabled={isSavingEdit}
                        onChange={(e) => setEditPriceDelta(e.target.value)}
                        className="w-28 h-9 px-3 text-sm border border-line bg-surface text-ink-strong rounded-lg font-mono focus:outline-none focus:border-flame"
                      />
                      <div className="flex items-center gap-1.5">
                        <Button type="submit" variant="primary" size="sm" isLoading={isSavingEdit}>
                          <Check strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                          <span>حفظ</span>
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isSavingEdit}
                          onClick={() => setEditingId(null)}
                        >
                          <X strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                      {editError && (
                        <span role="alert" className="text-xs text-danger-text font-bold">
                          {editError}
                        </span>
                      )}
                    </form>
                  ) : (
                    <>
                      <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
                        <span className="text-sm font-bold text-ink-strong truncate">
                          {prep.name}
                        </span>
                        <Badge
                          variant={prep.priceDelta > 0 ? 'info' : 'default'}
                          className="text-[11px] font-mono"
                        >
                          {formatPriceDelta(prep.priceDelta)}
                        </Badge>
                        {!prep.isActive && (
                          <Badge variant="draft" className="text-[10px]">
                            موقوف
                          </Badge>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                        <Button
                          type="button"
                          variant={prep.isActive ? 'outline' : 'success'}
                          size="sm"
                          onClick={() => void handleToggleActive(prep)}
                        >
                          {prep.isActive ? 'إيقاف' : 'تفعيل'}
                        </Button>
                        <button
                          type="button"
                          title="تحريك للأعلى"
                          aria-label="تحريك للأعلى"
                          disabled={idx <= 0}
                          onClick={() => void handleReorder(prep, 'up')}
                          className="w-8 h-8 rounded-lg border border-line bg-surface hover:bg-surface-alt text-ink-muted hover:text-ink-strong disabled:opacity-30 flex items-center justify-center"
                        >
                          <ArrowUp strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          title="تحريك للأسفل"
                          aria-label="تحريك للأسفل"
                          disabled={idx >= sortedPreparations.length - 1}
                          onClick={() => void handleReorder(prep, 'down')}
                          className="w-8 h-8 rounded-lg border border-line bg-surface hover:bg-surface-alt text-ink-muted hover:text-ink-strong disabled:opacity-30 flex items-center justify-center"
                        >
                          <ArrowDown strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          title="تعديل"
                          aria-label="تعديل"
                          onClick={() => startEdit(prep)}
                          className="w-8 h-8 rounded-lg border border-line bg-surface hover:bg-surface-alt text-ink-muted hover:text-ink-strong flex items-center justify-center"
                        >
                          <Edit3 strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          title="حذف"
                          aria-label="حذف"
                          onClick={() => setDeletingPrep(prep)}
                          className="w-8 h-8 rounded-lg border border-line bg-surface hover:bg-danger-bg text-ink-muted hover:text-danger-text flex items-center justify-center"
                        >
                          <Trash2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      {/* نافذة تأكيد الحذف */}
      <Dialog
        isOpen={Boolean(deletingPrep)}
        onClose={() => {
          if (!isDeleting) setDeletingPrep(null);
        }}
        title={`حذف التجهيز: ${deletingPrep?.name || ''}`}
        maxWidth="sm"
      >
        <div className="space-y-4">
          <p className="text-sm text-ink">
            هل أنت متأكد من حذف التجهيز «{deletingPrep?.name}»؟ سيختفي من خيارات الأصناف ولن يؤثر على الفواتير السابقة.
          </p>
          <div className="flex justify-end gap-2 pt-2 border-t border-divider">
            <Button
              type="button"
              variant="outline"
              disabled={isDeleting}
              onClick={() => setDeletingPrep(null)}
            >
              إلغاء
            </Button>
            <Button
              type="button"
              variant="danger"
              isLoading={isDeleting}
              onClick={() => void handleConfirmDelete()}
            >
              تأكيد الحذف
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}

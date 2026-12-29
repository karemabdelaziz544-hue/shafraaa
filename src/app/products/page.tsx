'use client';

import React, { useEffect, useMemo, useRef, useState, Suspense } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import {
  Package,
  Plus,
  Search,
  Camera,
  Edit,
  Trash2,
  AlertTriangle,
  Printer,
  Sparkles,
  History,
  BarChart3,
} from 'lucide-react';
import { useShop, Product } from '@/lib/store/shop-store';
import { Button, SaveButtonState } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Dialog } from '@/components/ui/dialog';
import { TablePageSkeleton, TableSkeletonRows } from '@/components/ui/skeleton';
import { calculateProfitMargin } from '@/lib/calculations';
import { formatCurrency, formatPercent, formatUserGreeting } from '@/lib/formatters';
import { generateUniqueBarcode } from '@/lib/barcode-generator';
import { ICON_TOKENS } from '@/lib/design-tokens';
import { validateNumberField, MAX_SAFE_MONEY } from '@/lib/validation';
import { buildCategoryTree, flattenCategoryTree } from '@/lib/categories-tree';
import { CategoryPicker } from '@/components/products/category-picker';

const BarcodeScannerModal = dynamic(
  () => import('@/components/barcode-scanner-modal').then((mod) => mod.BarcodeScannerModal),
  { ssr: false }
);

const BarcodeLabelPrinterModal = dynamic(
  () => import('@/components/barcode-label-printer-modal').then((mod) => mod.BarcodeLabelPrinterModal),
  { ssr: false }
);

function ProductsContent() {
  const searchParams = useSearchParams();
  const filterParam = searchParams.get('filter');
  const categoryIdParam = searchParams.get('categoryId');

  const {
    products,
    categories,
    features,
    preparations = [],
    addCategory,
    getCategoryPath,
    getCategorySubtreeIds,
    addProduct,
    updateProduct,
    deleteProduct,
    currentUserName,
    can,
    isInitialLoading,
  } = useShop();
  const canViewCost = can('finance.view_cost_profit');
  const canManageCategories = can('categories.manage');
  const canManagePreparations = can('preparations.manage');
  const activePreparations = useMemo(
    () =>
      [...preparations]
        .filter((pr) => !pr.deletedAt && pr.isActive)
        .sort((a, b) => (a.sortOrder ?? 100) - (b.sortOrder ?? 100)),
    [preparations]
  );
  const [productSaveState, setProductSaveState] = useState<SaveButtonState>('idle');
  const saveLockRef = useRef(false);
  const handledCategoryParamRef = useRef<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [isLowStockFilter, setIsLowStockFilter] = useState(filterParam === 'low-stock');

  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([]);
  const [isLabelPrinterOpen, setIsLabelPrinterOpen] = useState(false);
  const [productsToPrint, setProductsToPrint] = useState<Product[]>([]);

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [scannerTarget, setScannerTarget] = useState<'form' | 'search'>('form');

  const [formError, setFormError] = useState<string | null>(null);
  const [selectedPreparationIds, setSelectedPreparationIds] = useState<string[]>([]);
  const [productActionMsg, setProductActionMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [formData, setFormData] = useState({
    name: '',
    barcode: '',
    categoryId: '',
    costPrice: '',
    extraCost: '0',
    salePrice: '',
    openingStock: '0',
    minStockAlert: '5',
    unit: 'قطعة',
  });

  const parsedCostPrice = Number(formData.costPrice) || 0;
  const parsedExtraCost = Number(formData.extraCost) || 0;
  const parsedSalePrice = Number(formData.salePrice) || 0;

  const categoryFilterOptions = useMemo(
    () => flattenCategoryTree(buildCategoryTree(categories, products)),
    [categories, products]
  );

  const selectedSubtreeSet = useMemo(() => {
    if (selectedCategory === 'all') return null;
    const ids = getCategorySubtreeIds(selectedCategory);
    return ids.length > 0 ? new Set(ids) : new Set([selectedCategory]);
  }, [selectedCategory, getCategorySubtreeIds]);

  const filteredProducts = products.filter((p) => {
    if (isLowStockFilter && p.currentStock > p.minStockAlert) return false;
    if (selectedSubtreeSet) {
      if (!p.categoryId || !selectedSubtreeSet.has(p.categoryId)) return false;
    }
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    const catPath = getCategoryPath(p.categoryId) || p.category || '';
    return (
      p.name.toLowerCase().includes(q) ||
      (p.barcode && p.barcode.includes(q)) ||
      catPath.toLowerCase().includes(q)
    );
  });

  useEffect(() => {
    if (!categoryIdParam || handledCategoryParamRef.current === categoryIdParam) return;
    handledCategoryParamRef.current = categoryIdParam;
    setSelectedCategory(categoryIdParam);
    if (can('products.create')) {
      const existingCodes = products.map((p) => p.barcode).filter(Boolean);
      const autoCode = generateUniqueBarcode(existingCodes);
      setEditingProduct(null);
      setFormError(null);
      setSelectedPreparationIds([]);
      setFormData({
        name: '',
        barcode: autoCode,
        categoryId: categoryIdParam,
        costPrice: '',
        extraCost: '0',
        salePrice: '',
        openingStock: '0',
        minStockAlert: '5',
        unit: 'قطعة',
      });
      setIsAddModalOpen(true);
    }
  }, [categoryIdParam, can, products]);

  const liveMargin = calculateProfitMargin(
    parsedCostPrice,
    parsedExtraCost,
    parsedSalePrice
  );

  const handleGenerateNewBarcode = () => {
    const existingCodes = products.map((p) => p.barcode).filter(Boolean);
    const newCode = generateUniqueBarcode(existingCodes);
    setFormData((prev) => ({ ...prev, barcode: newCode }));
  };

  const handleOpenAdd = () => {
    setEditingProduct(null);
    setFormError(null);
    setSelectedPreparationIds([]);
    const existingCodes = products.map((p) => p.barcode).filter(Boolean);
    const autoCode = generateUniqueBarcode(existingCodes);

    setFormData({
      name: '',
      barcode: autoCode,
      categoryId: selectedCategory !== 'all' ? selectedCategory : '',
      costPrice: '',
      extraCost: '0',
      salePrice: '',
      openingStock: '0',
      minStockAlert: '5',
      unit: 'قطعة',
    });
    setIsAddModalOpen(true);
  };

  const handleOpenEdit = (p: Product) => {
    setEditingProduct(p);
    setFormError(null);
    setSelectedPreparationIds(Array.isArray(p.preparationIds) ? p.preparationIds : []);
    setFormData({
      name: p.name,
      barcode: p.barcode,
      categoryId: p.categoryId || '',
      costPrice: String(p.costPrice),
      extraCost: String(p.extraCost),
      salePrice: String(p.salePrice),
      openingStock: String(p.openingStock),
      minStockAlert: String(p.minStockAlert),
      unit: p.unit,
    });
    setIsAddModalOpen(true);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saveLockRef.current) return;
    setFormError(null);

    if (!formData.name.trim()) {
      setFormError('اسم المنتج / الصنف مطلوب.');
      return;
    }

    if (!formData.categoryId.trim()) {
      setFormError('يجب اختيار قسم للصنف');
      return;
    }

    const trimmedBarcode = formData.barcode.trim();
    if (trimmedBarcode) {
      const dup = products.find(
        (p) =>
          p.id !== editingProduct?.id &&
          (p.barcode || '').trim().toLowerCase() === trimmedBarcode.toLowerCase()
      );
      if (dup) {
        setFormError(`الباركود "${trimmedBarcode}" مستخدم بالفعل في الصنف "${dup.name}".`);
        return;
      }
    }

    const costCheck = canViewCost
      ? validateNumberField(formData.costPrice, 'سعر الشراء / التكلفة', {
        required: true,
        min: 0,
        max: MAX_SAFE_MONEY,
      })
      : { valid: true, value: editingProduct?.costPrice ?? 0, error: undefined };
    if (!costCheck.valid) {
      setFormError(costCheck.error || 'سعر الشراء غير صالح.');
      return;
    }

    const extraCheck = canViewCost
      ? validateNumberField(formData.extraCost, 'المصاريف الإضافية / الشحن', {
        required: false,
        min: 0,
        max: MAX_SAFE_MONEY,
      })
      : { valid: true, value: editingProduct?.extraCost ?? 0, error: undefined };
    if (!extraCheck.valid) {
      setFormError(extraCheck.error || 'المصاريف الإضافية غير صالحة.');
      return;
    }

    const saleCheck = validateNumberField(formData.salePrice, 'سعر البيع للجمهور', {
      required: true,
      min: 0.01,
      max: MAX_SAFE_MONEY,
      strictlyPositive: true,
    });
    if (!saleCheck.valid) {
      setFormError(saleCheck.error || 'سعر البيع يجب أن يكون أكبر من صفر.');
      return;
    }

    const stockCheck = !editingProduct
      ? validateNumberField(formData.openingStock, 'رصيد أول المدة', {
        required: false,
        min: 0,
        max: 1_000_000,
      })
      : { valid: true, value: editingProduct.openingStock, error: undefined };
    if (!stockCheck.valid || !Number.isInteger(stockCheck.value)) {
      setFormError(stockCheck.error || 'رصيد أول المدة يجب أن يكون رقماً صحيحاً غير سالب.');
      return;
    }

    const alertCheck = validateNumberField(formData.minStockAlert, 'حد تنبيه النواقص', {
      required: false,
      min: 0,
      max: 1_000_000,
    });
    if (!alertCheck.valid || !Number.isInteger(alertCheck.value)) {
      setFormError(alertCheck.error || 'حد تنبيه النواقص يجب أن يكون رقماً صحيحاً غير سالب.');
      return;
    }

    saveLockRef.current = true;
    setProductSaveState('saving');
    setProductActionMsg(null);

    try {
      const selectedCatName =
        categories.find((c) => c.id === formData.categoryId)?.name || 'عام';
      const res = editingProduct
        ? await updateProduct(editingProduct.id, {
            name: formData.name.trim(),
            barcode: trimmedBarcode,
            categoryId: formData.categoryId,
            category: selectedCatName,
            costPrice: costCheck.value,
            extraCost: extraCheck.value,
            salePrice: saleCheck.value,
            minStockAlert: alertCheck.value,
            unit: formData.unit.trim() || 'قطعة',
            ...(features?.preparations && canManagePreparations
              ? { preparationIds: selectedPreparationIds }
              : {}),
          })
        : await addProduct({
            name: formData.name.trim(),
            barcode: trimmedBarcode,
            categoryId: formData.categoryId,
            category: selectedCatName,
            costPrice: costCheck.value,
            extraCost: extraCheck.value,
            salePrice: saleCheck.value,
            openingStock: stockCheck.value,
            minStockAlert: alertCheck.value,
            unit: formData.unit.trim() || 'قطعة',
            ...(features?.preparations && canManagePreparations
              ? { preparationIds: selectedPreparationIds }
              : {}),
          });

      if (!res.ok) {
        setFormError(res.error || 'تعذر حفظ المنتج في قاعدة البيانات. راجع القيم المدخلة.');
        setProductSaveState('idle');
        saveLockRef.current = false;
        return;
      }

      setProductSaveState('saved');
      setProductActionMsg({
        ok: true,
        text: editingProduct
          ? `تم تحديث الصنف "${formData.name.trim()}" بنجاح.`
          : `تمت إضافة الصنف "${formData.name.trim()}" وحفظه بنجاح.`,
      });
      setTimeout(() => {
        setProductSaveState('idle');
        saveLockRef.current = false;
        setIsAddModalOpen(false);
      }, 550);
    } catch (err: any) {
      setFormError(err?.message || 'حدث خطأ غير متوقع أثناء حفظ المنتج. يرجى المحاولة مرة أخرى.');
      setProductSaveState('idle');
      saveLockRef.current = false;
    }
  };

  const handleBarcodeScanned = (barcode: string) => {
    if (scannerTarget === 'form') {
      setFormData((prev) => ({ ...prev, barcode }));
    } else {
      setSearchQuery(barcode);
    }
  };

  const toggleSelectProduct = (id: string) => {
    setSelectedProductIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleSelectAll = () => {
    if (selectedProductIds.length === filteredProducts.length) {
      setSelectedProductIds([]);
    } else {
      setSelectedProductIds(filteredProducts.map((p) => p.id));
    }
  };

  const handlePrintSingleProduct = (product: Product) => {
    setProductsToPrint([product]);
    setIsLabelPrinterOpen(true);
  };

  const handlePrintBatch = () => {
    const selected = products.filter((p) => selectedProductIds.includes(p.id));
    if (selected.length === 0) return;
    setProductsToPrint(selected);
    setIsLabelPrinterOpen(true);
  };

  return (
    <div className="space-y-5">
      {/* رأس الصفحة */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-line">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-ink-strong flex items-center gap-2">
            <Package strokeWidth={ICON_TOKENS.strokeWidth} className="w-6 h-6 text-truffle dark:text-flame" />
            <span>المنتجات والتسعير وهامش الربح والباركود</span>
          </h1>
          <p className="text-xs text-ink-muted">
            {formatUserGreeting(currentUserName)} - إدارة دقيقة للأصناف وتوليد الباركود تلقائيًا وطباعة استيكرات الأسعار
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {selectedProductIds.length > 0 && (
            <Button
              variant="secondary"
              size="md"
              onClick={handlePrintBatch}
              className="gap-1.5 font-bold border border-flame/60 bg-flame/20 text-ink-strong hover:bg-flame/35"
            >
              <Printer strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
              <span>طباعة ملصقات ({selectedProductIds.length})</span>
            </Button>
          )}

          <Button
            variant="outline"
            size="md"
            onClick={() => {
              setScannerTarget('search');
              setIsScannerOpen(true);
            }}
          >
            <Camera strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
            <span>بحث بالكاميرا</span>
          </Button>

          {can('products.create') && (
            <Button variant="primary" size="md" onClick={handleOpenAdd}>
              <Plus strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
              <span>إضافة صنف جديد</span>
            </Button>
          )}
        </div>
      </div>

      {/* شريط الفلاتر والبحث */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-ink-muted absolute right-3.5 top-3" />
          <input
            type="text"
            placeholder="ابحث باسم الصنف أو الباركود..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full h-11 pr-11 pl-4 rounded-xl border border-line bg-surface text-ink-strong placeholder:text-ink-muted text-sm focus:border-flame focus:outline-none focus:ring-2 focus:ring-flame/25"
          />
        </div>

        <select
          value={selectedCategory}
          onChange={(e) => setSelectedCategory(e.target.value)}
          aria-label="تصفية حسب القسم"
          className="h-11 px-3 text-xs sm:text-sm border border-line rounded-xl bg-surface text-ink-strong focus:outline-none focus:border-flame max-w-xs"
        >
          <option value="all">جميع الأقسام</option>
          {categoryFilterOptions.map((opt) => (
            <option key={opt.id} value={opt.id} title={opt.path}>
              {opt.depth > 0 ? `${opt.indentedLabel} (${opt.path})` : opt.name}
            </option>
          ))}
        </select>

        <button
          onClick={() => setIsLowStockFilter(!isLowStockFilter)}
          className={`h-11 px-4 rounded-xl border text-xs sm:text-sm font-bold transition-colors flex items-center gap-1.5 ${isLowStockFilter
            ? 'bg-truffle text-truffle-ink border-truffle shadow-sm'
            : 'bg-surface text-ink border-line hover:bg-surface-alt'
            }`}
        >
          <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
          <span>النواقص فقط</span>
        </button>
      </div>

      {/* جدول المنتجات */}
      <Card>
        <CardContent className="p-0 overflow-x-auto">
          {isInitialLoading ? (
            <TableSkeletonRows columns={7} rows={6} />
          ) : filteredProducts.length === 0 ? (
            <div className="p-12 text-center text-ink-muted text-sm">
              لا توجد منتجات مطابقة لخيارات البحث.
            </div>
          ) : (
            <table className="w-full text-right text-xs sm:text-sm">
              <thead className="bg-surface-alt text-ink font-bold border-b border-line">
                <tr>
                  <th className="p-3 sm:p-4 w-10 text-center">
                    <input
                      type="checkbox"
                      checked={
                        filteredProducts.length > 0 &&
                        selectedProductIds.length === filteredProducts.length
                      }
                      onChange={toggleSelectAll}
                      className="rounded accent-truffle focus:ring-flame cursor-pointer"
                      title="تحديد الكل"
                    />
                  </th>
                  <th className="p-3 sm:p-4">الصنف والباركود</th>
                  <th className="p-3 sm:p-4">القسم</th>
                  {canViewCost && <th className="p-3 sm:p-4">التكلفة الإجمالية</th>}
                  <th className="p-3 sm:p-4">سعر البيع</th>
                  {canViewCost && <th className="p-3 sm:p-4">هامش الربح</th>}
                  <th className="p-3 sm:p-4">المخزون الحالي</th>
                  <th className="p-3 sm:p-4 text-center">إجراءات وطباعة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-divider">
                {filteredProducts.map((p) => {
                  const isLow = p.currentStock <= p.minStockAlert;
                  const totalCost = p.costPrice + p.extraCost;
                  const margin = calculateProfitMargin(p.costPrice, p.extraCost, p.salePrice);
                  const isSelected = selectedProductIds.includes(p.id);

                  return (
                    <tr
                      key={p.id}
                      className={`transition-colors ${isSelected ? 'bg-flame/15' : 'hover:bg-surface-alt/60'
                        }`}
                    >
                      <td className="p-3 sm:p-4 text-center">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelectProduct(p.id)}
                          className="rounded accent-truffle focus:ring-flame cursor-pointer"
                        />
                      </td>
                      <td className="p-3 sm:p-4">
                        <Link
                          href={`/products/${p.id}`}
                          className="font-bold text-ink-strong hover:text-primary transition-colors block"
                        >
                          {p.name}
                        </Link>
                        <p className="text-[11px] font-mono text-ink-muted mt-0.5">
                          {p.barcode || 'بدون باركود'}
                        </p>
                      </td>
                      <td className="p-3 sm:p-4">
                        <Badge variant="default" className="text-[11px]">
                          {getCategoryPath(p.categoryId) || p.category || 'عام'}
                        </Badge>
                      </td>
                      {canViewCost && (
                        <td className="p-3 sm:p-4 font-mono font-medium text-ink">
                          {formatCurrency(totalCost)}
                        </td>
                      )}
                      <td className="p-3 sm:p-4 font-mono font-bold text-danger-text dark:text-flame">
                        {formatCurrency(p.salePrice)}
                      </td>
                      {canViewCost && (
                        <td className="p-3 sm:p-4">
                          <span
                            className={`font-bold font-mono ${margin >= 20
                              ? 'text-success'
                              : margin > 0
                                ? 'text-warning'
                                : 'text-danger-text'
                              }`}
                          >
                            {formatPercent(margin)}
                          </span>
                        </td>
                      )}
                      <td className="p-3 sm:p-4">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-ink-strong">
                            {p.currentStock} {p.unit}
                          </span>
                          {isLow && (
                            <Badge variant="danger" className="text-[10px]">
                              نواقص
                            </Badge>
                          )}
                        </div>
                      </td>
                      <td className="p-3 sm:p-4 text-center">
                        <div className="flex items-center justify-center gap-1.5">
                          <Link href={`/products/${p.id}`} title="تفاصيل وحركات الصنف">
                            <Button
                              variant="outline"
                              size="sm"
                              className="text-xs gap-1"
                            >
                              <History strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5 text-primary" />
                              <span>الحركات</span>
                            </Button>
                          </Link>

                          {can('reports.view') && (
                            <Link href={`/reports/products/${p.id}`} title="تقرير الصنف الكامل">
                              <Button variant="ghost" size="sm">
                                <BarChart3 strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-ink" />
                              </Button>
                            </Link>
                          )}

                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => handlePrintSingleProduct(p)}
                            className="text-xs gap-1"
                            title="طباعة ملصق باركود لهذا الصنف"
                          >
                            <Printer strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                            <span>استيكر</span>
                          </Button>

                          {can('products.edit') && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => handleOpenEdit(p)}
                              title="تعديل"
                            >
                              <Edit strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-ink" />
                            </Button>
                          )}
                          {can('products.delete') && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                if (confirm(`هل أنت متأكد من حذف المنتج: ${p.name}؟`)) {
                                  deleteProduct(p.id);
                                }
                              }}
                              title="حذف"
                            >
                              <Trash2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-danger-text" />
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      {productActionMsg && (
        <div
          role={productActionMsg.ok ? 'status' : 'alert'}
          className={`p-3 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 ${productActionMsg.ok
            ? 'bg-success-bg border-success-border text-success'
            : 'bg-danger-bg border-danger-border text-danger-text'
            }`}
        >
          <span>{productActionMsg.text}</span>
          <button
            type="button"
            onClick={() => setProductActionMsg(null)}
            className="underline underline-offset-2 shrink-0"
          >
            إخفاء
          </button>
        </div>
      )}

      {/* نافذة إضافة / تعديل منتج */}
      <Dialog
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        title={editingProduct ? 'تعديل بيانات المنتج' : 'إضافة منتج جديد'}
        maxWidth="lg"
      >
        <form onSubmit={handleSaveProduct} noValidate className="p-4 sm:p-6 space-y-4">
          {formError && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-danger-bg border border-danger-border text-danger-text text-xs font-bold flex items-start gap-2"
            >
              <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="text-xs font-bold text-ink block mb-1">
                اسم المنتج / الصنف <span className="text-danger-text">*</span>
              </label>
              <input
                type="text"
                required
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                placeholder="مثال: شاحن سامسونج أصلي 25W"
                className="w-full h-11 px-3 text-sm border border-line bg-surface text-ink-strong placeholder:text-ink-muted rounded-xl focus:outline-none focus:border-flame"
                autoFocus
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-bold text-ink">الباركود / الكود</label>
                <button
                  type="button"
                  onClick={handleGenerateNewBarcode}
                  className="text-[11px] font-bold text-danger-text dark:text-flame hover:underline flex items-center gap-1"
                >
                  <Sparkles strokeWidth={ICON_TOKENS.strokeWidth} className="w-3 h-3" />
                  <span>توليد كود تلقائي</span>
                </button>
              </div>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={formData.barcode}
                  onChange={(e) => setFormData({ ...formData, barcode: e.target.value })}
                  placeholder="تم توليده تلقائياً أو اكتبه/امسحه"
                  className="flex-1 h-11 px-3 text-sm border border-line bg-surface text-ink-strong rounded-xl font-mono font-bold focus:outline-none focus:border-flame"
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setScannerTarget('form');
                    setIsScannerOpen(true);
                  }}
                  className="px-3"
                  title="مسح بالكاميرا"
                >
                  <Camera strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                </Button>
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-ink block mb-1">
                القسم / التصنيف <span className="text-danger-text">*</span>
              </label>
              <CategoryPicker
                categories={categories}
                value={formData.categoryId}
                onChange={(categoryId) => {
                  setFormData((prev) => ({ ...prev, categoryId }));
                  if (formError === 'يجب اختيار قسم للصنف') setFormError(null);
                }}
                onCreateCategory={canManageCategories ? addCategory : undefined}
                canCreate={canManageCategories}
                placeholder="اختر القسم..."
              />
            </div>

            {canViewCost && (
              <>
                <div>
                  <label className="text-xs font-bold text-ink block mb-1">
                    سعر الشراء / التكلفة (ج.م) <span className="text-danger-text">*</span>
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    max={MAX_SAFE_MONEY}
                    value={formData.costPrice}
                    onChange={(e) => setFormData({ ...formData, costPrice: e.target.value })}
                    placeholder="0.00"
                    className="w-full h-11 px-3 text-sm border border-line bg-surface text-ink-strong rounded-xl font-bold focus:outline-none focus:border-flame"
                  />
                </div>

                <div>
                  <label className="text-xs font-bold text-ink block mb-1">
                    مصاريف إضافية / شحن (ج.م)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    max={MAX_SAFE_MONEY}
                    value={formData.extraCost}
                    onChange={(e) => setFormData({ ...formData, extraCost: e.target.value })}
                    placeholder="0"
                    className="w-full h-11 px-3 text-sm border border-line bg-surface text-ink-strong rounded-xl focus:outline-none focus:border-flame"
                  />
                </div>
              </>
            )}

            <div>
              <label className="text-xs font-bold text-ink block mb-1">
                سعر البيع للجمهور (ج.م) <span className="text-danger-text">*</span>
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                max={MAX_SAFE_MONEY}
                value={formData.salePrice}
                onChange={(e) => setFormData({ ...formData, salePrice: e.target.value })}
                placeholder="0.00"
                className="w-full h-11 px-3 text-sm border border-line bg-surface rounded-xl font-black text-danger-text dark:text-flame focus:outline-none focus:border-flame"
              />
            </div>

            {canViewCost && (
              <div>
                <label className="text-xs font-bold text-ink block mb-1">هامش الربح المحسوب</label>
                <div className="h-11 px-3 rounded-xl bg-surface-alt border border-line flex items-center justify-between font-mono font-bold text-sm text-ink-strong">
                  <span>{formatPercent(liveMargin)}</span>
                  <span className="text-xs text-ink-muted font-sans">
                    ربح: {formatCurrency(Math.max(0, parsedSalePrice - (parsedCostPrice + parsedExtraCost)))}
                  </span>
                </div>
              </div>
            )}

            {!editingProduct && (
              <div>
                <label className="text-xs font-bold text-ink block mb-1">رصيد أول المدة</label>
                <input
                  type="number"
                  min="0"
                  max={1000000}
                  value={formData.openingStock}
                  onChange={(e) => setFormData({ ...formData, openingStock: e.target.value })}
                  className="w-full h-11 px-3 text-sm border border-line bg-surface text-ink-strong rounded-xl focus:outline-none focus:border-flame"
                />
              </div>
            )}

            <div>
              <label className="text-xs font-bold text-ink block mb-1">حد تنبيه النواقص</label>
              <input
                type="number"
                min="0"
                max={1000000}
                value={formData.minStockAlert}
                onChange={(e) => setFormData({ ...formData, minStockAlert: e.target.value })}
                className="w-full h-11 px-3 text-sm border border-line bg-surface text-ink-strong rounded-xl focus:outline-none focus:border-flame"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-ink block mb-1">وحدة القياس</label>
              <input
                type="text"
                value={formData.unit}
                onChange={(e) => setFormData({ ...formData, unit: e.target.value })}
                placeholder="قطعة، طقم، متر..."
                className="w-full h-11 px-3 text-sm border border-line bg-surface text-ink-strong placeholder:text-ink-muted rounded-xl focus:outline-none focus:border-flame"
              />
            </div>

            {features?.preparations && canManagePreparations && activePreparations.length > 0 && (
              <div className="sm:col-span-2 p-3 rounded-xl border border-line bg-surface-alt/40 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="text-xs font-bold text-ink-strong">
                    التجهيزات المتاحة لهذا الصنف
                  </label>
                  <div className="flex items-center gap-2 text-[11px] font-bold">
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedPreparationIds(activePreparations.map((pr) => pr.id))
                      }
                      className="text-primary hover:underline"
                    >
                      تحديد الكل
                    </button>
                    <span className="text-ink-muted">•</span>
                    <button
                      type="button"
                      onClick={() => setSelectedPreparationIds([])}
                      className="text-ink-muted hover:text-ink-strong hover:underline"
                    >
                      إلغاء الكل
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {activePreparations.map((prep) => {
                    const checked = selectedPreparationIds.includes(prep.id);
                    const deltaLabel =
                      prep.priceDelta > 0
                        ? `+${Number.isInteger(prep.priceDelta) ? prep.priceDelta : prep.priceDelta.toFixed(2)} ج.م`
                        : 'بدون زيادة';
                    return (
                      <label
                        key={prep.id}
                        className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs cursor-pointer transition-colors ${checked
                          ? 'bg-primary-tint border-primary/40 text-primary font-bold'
                          : 'bg-surface border-line text-ink hover:bg-surface-alt'
                          }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSelectedPreparationIds((prev) =>
                                prev.includes(prep.id)
                                  ? prev.filter((id) => id !== prep.id)
                                  : [...prev, prep.id]
                              )
                            }
                            className="rounded accent-primary"
                          />
                          <span className="truncate">{prep.name}</span>
                        </span>
                        <span className="font-mono text-[11px] shrink-0">{deltaLabel}</span>
                      </label>
                    );
                  })}
                </div>
                <p className="text-[11px] text-ink-muted">
                  يختار الكاشير أحد هذه التجهيزات عند البيع.
                </p>
              </div>
            )}

            {features?.preparations &&
              !canManagePreparations &&
              editingProduct &&
              Array.isArray(editingProduct.preparationIds) &&
              editingProduct.preparationIds.length > 0 && (() => {
                const linked = preparations.filter(
                  (pr) => !pr.deletedAt && editingProduct.preparationIds.includes(pr.id)
                );
                if (linked.length === 0) return null;
                return (
                  <div className="sm:col-span-2 p-3 rounded-xl border border-line bg-surface-alt/40 space-y-2">
                    <p className="text-xs font-bold text-ink-strong">التجهيزات المرتبطة بهذا الصنف</p>
                    <div className="flex flex-wrap gap-1.5">
                      {linked.map((prep) => (
                        <Badge key={prep.id} variant="default" className="text-[11px]">
                          {prep.name}
                          {prep.priceDelta > 0 ? ` (+${prep.priceDelta} ج.م)` : ''}
                        </Badge>
                      ))}
                    </div>
                  </div>
                );
              })()}
          </div>

          <div className="pt-3 border-t border-divider flex justify-end gap-2">
            <Button type="button" variant="outline" size="md" onClick={() => setIsAddModalOpen(false)}>
              إلغاء
            </Button>
            <Button type="submit" variant="primary" size="md" saveState={productSaveState}>
              {editingProduct ? 'حفظ التعديلات' : 'إضافة المنتج'}
            </Button>
          </div>
        </form>
      </Dialog>

      <BarcodeScannerModal
        isOpen={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        onScan={handleBarcodeScanned}
      />

      <BarcodeLabelPrinterModal
        isOpen={isLabelPrinterOpen}
        onClose={() => setIsLabelPrinterOpen(false)}
        products={productsToPrint}
      />
    </div>
  );
}

export default function ProductsPage() {
  return (
    <Suspense fallback={<TablePageSkeleton columns={7} rows={6} />}>
      <ProductsContent />
    </Suspense>
  );
}

'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  FolderTree,
  FolderPlus,
  Plus,
  Search,
  ChevronLeft,
  ChevronDown,
  Edit3,
  Trash2,
  ArrowUp,
  ArrowDown,
  FolderInput,
  Package,
  AlertTriangle,
  Check,
  X,
  ChevronsDownUp,
  ChevronsUpDown,
} from 'lucide-react';
import { useShop } from '@/lib/store/shop-store';
import {
  buildCategoryTree,
  filterCategoryTree,
  getCategoryDeleteBlockReason,
  getValidParentOptions,
  sortCategories,
  type Category,
  type CategoryTreeNode,
} from '@/lib/categories-tree';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { formatCurrency } from '@/lib/formatters';
import { ICON_TOKENS } from '@/lib/design-tokens';

export default function CategoriesPage() {
  const {
    categories,
    products,
    addCategory,
    updateCategory,
    deleteCategory,
    updateProduct,
    getCategoryPath,
    getCategorySubtreeIds,
    can,
    isInitialLoading,
  } = useShop();

  const canManage = can('categories.manage');
  const canCreateProduct = can('products.create');

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [includeSubcategories, setIncludeSubcategories] = useState(true);

  // Add category dialog (root or sub-category)
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [addParentId, setAddParentId] = useState<string | null>(null);
  const [addName, setAddName] = useState('');
  const [addError, setAddError] = useState<string | null>(null);
  const [isSubmittingAdd, setIsSubmittingAdd] = useState(false);

  // Inline rename
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renameBusy, setRenameBusy] = useState(false);

  // Move dialog
  const [movingCategory, setMovingCategory] = useState<Category | null>(null);
  const [moveSearch, setMoveSearch] = useState('');
  const [moveTargetId, setMoveTargetId] = useState<string>('');
  const [moveError, setMoveError] = useState<string | null>(null);
  const [isMoving, setIsMoving] = useState(false);

  // Delete dialog (when blocked or confirming)
  const [deleteDialogCat, setDeleteDialogCat] = useState<Category | null>(null);
  const [deleteGuardInfo, setDeleteGuardInfo] = useState<{
    canDelete: boolean;
    childCount: number;
    productCount: number;
    message?: string;
  } | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isPromotingProducts, setIsPromotingProducts] = useState(false);

  const tree = useMemo(
    () => buildCategoryTree(categories, products),
    [categories, products]
  );

  const filteredTree = useMemo(
    () => filterCategoryTree(tree, searchQuery),
    [tree, searchQuery]
  );

  const selectedCategory = useMemo(
    () => categories.find((c) => c.id === selectedId) || null,
    [categories, selectedId]
  );

  const selectedPath = useMemo(
    () => (selectedCategory ? getCategoryPath(selectedCategory.id) : ''),
    [selectedCategory, getCategoryPath]
  );

  const displayedProducts = useMemo(() => {
    if (!selectedCategory) return [];
    const allowedIds = new Set(
      includeSubcategories
        ? getCategorySubtreeIds(selectedCategory.id)
        : [selectedCategory.id]
    );
    return products.filter(
      (p) => !p.deletedAt && p.categoryId && allowedIds.has(p.categoryId)
    );
  }, [selectedCategory, includeSubcategories, products, getCategorySubtreeIds]);

  const validMoveParents = useMemo(() => {
    if (!movingCategory) return [];
    const opts = getValidParentOptions(categories, movingCategory.id);
    const q = moveSearch.trim().toLowerCase();
    if (!q) return opts;
    return opts.filter(
      (o) =>
        o.name.toLowerCase().includes(q) || o.path.toLowerCase().includes(q)
    );
  }, [movingCategory, categories, moveSearch]);

  const siblingsMap = useMemo(() => {
    const map = new Map<string, Category[]>();
    for (const c of sortCategories(categories)) {
      const key = c.parentId || '__root__';
      const list = map.get(key) || [];
      list.push(c);
      map.set(key, list);
    }
    return map;
  }, [categories]);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleExpandAll = () => {
    setExpandedIds(new Set(categories.map((c) => c.id)));
  };

  const handleCollapseAll = () => {
    setExpandedIds(new Set());
  };

  const openAddDialog = (parentId: string | null) => {
    setAddParentId(parentId);
    setAddName('');
    setAddError(null);
    setIsAddOpen(true);
  };

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingAdd) return;
    if (!addName.trim()) {
      setAddError('يرجى إدخال اسم القسم.');
      return;
    }
    setAddError(null);
    setIsSubmittingAdd(true);
    try {
      const res = await addCategory({
        name: addName.trim(),
        parentId: addParentId,
      });
      if (!res.ok) {
        setAddError(res.error || 'تعذر إضافة القسم.');
        return;
      }
      if (addParentId) {
        setExpandedIds((prev) => {
          const next = new Set(prev);
          next.add(addParentId);
          return next;
        });
      }
      if (res.category?.id) {
        setSelectedId(res.category.id);
      }
      setIsAddOpen(false);
    } finally {
      setIsSubmittingAdd(false);
    }
  };

  const startRename = (cat: Category) => {
    setRenamingId(cat.id);
    setRenameValue(cat.name);
  };

  const commitRename = async () => {
    if (!renamingId || renameBusy) return;
    const trimmed = renameValue.trim();
    if (!trimmed) return;
    setRenameBusy(true);
    try {
      const res = await updateCategory(renamingId, { name: trimmed });
      if (res.ok) {
        setRenamingId(null);
        setRenameValue('');
      }
    } finally {
      setRenameBusy(false);
    }
  };

  const openMoveDialog = (cat: Category) => {
    setMovingCategory(cat);
    setMoveSearch('');
    setMoveTargetId(cat.parentId || '');
    setMoveError(null);
  };

  const handleMoveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!movingCategory || isMoving) return;
    setMoveError(null);
    setIsMoving(true);
    try {
      const res = await updateCategory(movingCategory.id, {
        parentId: moveTargetId || null,
      });
      if (!res.ok) {
        setMoveError(res.error || 'تعذر نقل القسم.');
        return;
      }
      if (moveTargetId) {
        setExpandedIds((prev) => {
          const next = new Set(prev);
          next.add(moveTargetId);
          return next;
        });
      }
      setMovingCategory(null);
    } finally {
      setIsMoving(false);
    }
  };

  const handleReorder = async (cat: Category, direction: 'up' | 'down') => {
    const key = cat.parentId || '__root__';
    const siblings = siblingsMap.get(key) || [];
    const idx = siblings.findIndex((s) => s.id === cat.id);
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (idx < 0 || swapIdx < 0 || swapIdx >= siblings.length) return;

    const neighbor = siblings[swapIdx];
    const currentOrder = (idx + 1) * 10;
    const neighborOrder = (swapIdx + 1) * 10;

    await updateCategory(cat.id, { sortOrder: neighborOrder });
    await updateCategory(neighbor.id, { sortOrder: currentOrder });
  };

  const openDeleteDialog = (cat: Category) => {
    const info = getCategoryDeleteBlockReason(categories, products, cat.id);
    setDeleteDialogCat(cat);
    setDeleteGuardInfo(info);
  };

  const handleConfirmDelete = async () => {
    if (!deleteDialogCat || isDeleting) return;
    setIsDeleting(true);
    try {
      const res = await deleteCategory(deleteDialogCat.id);
      if (res.ok) {
        if (selectedId === deleteDialogCat.id) {
          setSelectedId(deleteDialogCat.parentId || null);
        }
        setDeleteDialogCat(null);
        setDeleteGuardInfo(null);
      } else {
        setDeleteGuardInfo(
          getCategoryDeleteBlockReason(categories, products, deleteDialogCat.id)
        );
      }
    } finally {
      setIsDeleting(false);
    }
  };

  const handlePromoteProductsToParent = async () => {
    if (!deleteDialogCat || !deleteDialogCat.parentId || isPromotingProducts) return;
    const ownProducts = products.filter(
      (p) => !p.deletedAt && p.categoryId === deleteDialogCat.id
    );
    if (ownProducts.length === 0) return;

    setIsPromotingProducts(true);
    try {
      let moved = 0;
      for (const prod of ownProducts) {
        const res = await updateProduct(prod.id, {
          categoryId: deleteDialogCat.parentId,
        });
        if (res.ok) moved += 1;
      }
      const nextProducts = products.map((p) =>
        p.categoryId === deleteDialogCat.id
          ? { ...p, categoryId: deleteDialogCat.parentId }
          : p
      );
      if (moved === ownProducts.length) {
        setDeleteGuardInfo(
          getCategoryDeleteBlockReason(categories, nextProducts, deleteDialogCat.id)
        );
      } else {
        setDeleteGuardInfo(
          getCategoryDeleteBlockReason(categories, products, deleteDialogCat.id)
        );
      }
    } finally {
      setIsPromotingProducts(false);
    }
  };

  const renderNode = (node: CategoryTreeNode): React.ReactNode => {
    const hasKids = node.children.length > 0;
    const isExpanded = searchQuery.trim().length > 0 || expandedIds.has(node.id);
    const isSelected = selectedId === node.id;
    const isRenaming = renamingId === node.id;
    const siblings = siblingsMap.get(node.parentId || '__root__') || [];
    const siblingIdx = siblings.findIndex((s) => s.id === node.id);

    return (
      <div key={node.id} className="select-none">
        <div
          title={node.path}
          className={`group flex items-center gap-1.5 rounded-lg px-2 py-2 border transition-colors ${
            isSelected
              ? 'bg-primary-tint border-primary/30 text-primary'
              : 'border-transparent hover:bg-surface-alt text-ink'
          }`}
          style={{ paddingRight: `${0.5 + node.depth * 1.15}rem` }}
        >
          <button
            type="button"
            onClick={() => toggleExpand(node.id)}
            disabled={!hasKids}
            aria-label={isExpanded ? 'طي القسم' : 'توسيع القسم'}
            className={`w-6 h-6 rounded flex items-center justify-center shrink-0 ${
              hasKids
                ? 'hover:bg-surface text-ink-muted cursor-pointer'
                : 'opacity-25 cursor-default'
            }`}
          >
            {isExpanded ? (
              <ChevronDown strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
            ) : (
              <ChevronLeft strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
            )}
          </button>

          {isRenaming ? (
            <div className="flex items-center gap-1 flex-1 min-w-0">
              <input
                type="text"
                value={renameValue}
                disabled={renameBusy}
                autoFocus
                onChange={(e) => setRenameValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void commitRename();
                  } else if (e.key === 'Escape') {
                    setRenamingId(null);
                  }
                }}
                className="flex-1 h-8 px-2 text-xs border border-line bg-surface text-ink-strong rounded-lg focus:outline-none focus:border-flame"
              />
              <button
                type="button"
                disabled={renameBusy}
                onClick={() => void commitRename()}
                aria-label="حفظ الاسم"
                className="w-7 h-7 rounded-lg bg-primary text-primary-fg flex items-center justify-center shrink-0"
              >
                <Check strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={renameBusy}
                onClick={() => setRenamingId(null)}
                aria-label="إلغاء"
                className="w-7 h-7 rounded-lg border border-line bg-surface text-ink-muted flex items-center justify-center shrink-0"
              >
                <X strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setSelectedId(node.id)}
              className="flex-1 min-w-0 text-right flex items-center gap-2"
            >
              <span className="text-sm font-bold truncate">{node.name}</span>
              <span className="inline-flex items-center gap-1 shrink-0">
                <Badge variant={isSelected ? 'info' : 'default'} className="text-[10px] font-mono">
                  {node.ownProductCount}
                </Badge>
                {node.descendantProductCount > 0 && (
                  <span
                    className="text-[10px] font-mono text-ink-muted"
                    title="أصناف داخل الأقسام الفرعية"
                  >
                    +{node.descendantProductCount}
                  </span>
                )}
              </span>
            </button>
          )}

          {canManage && !isRenaming && (
            <div className="flex items-center gap-0.5 shrink-0 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
              <button
                type="button"
                title="إضافة قسم فرعي"
                aria-label="إضافة قسم فرعي"
                onClick={() => openAddDialog(node.id)}
                className="w-7 h-7 rounded-md hover:bg-surface text-ink-muted hover:text-primary flex items-center justify-center"
              >
                <Plus strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                title="إعادة تسمية"
                aria-label="إعادة تسمية"
                onClick={() => startRename(node)}
                className="w-7 h-7 rounded-md hover:bg-surface text-ink-muted hover:text-ink-strong flex items-center justify-center"
              >
                <Edit3 strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                title="نقل إلى قسم آخر"
                aria-label="نقل القسم"
                onClick={() => openMoveDialog(node)}
                className="w-7 h-7 rounded-md hover:bg-surface text-ink-muted hover:text-info flex items-center justify-center"
              >
                <FolderInput strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                title="تحريك للأعلى"
                aria-label="تحريك للأعلى"
                disabled={siblingIdx <= 0}
                onClick={() => void handleReorder(node, 'up')}
                className="w-7 h-7 rounded-md hover:bg-surface text-ink-muted hover:text-ink-strong disabled:opacity-30 flex items-center justify-center"
              >
                <ArrowUp strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                title="تحريك للأسفل"
                aria-label="تحريك للأسفل"
                disabled={siblingIdx < 0 || siblingIdx >= siblings.length - 1}
                onClick={() => void handleReorder(node, 'down')}
                className="w-7 h-7 rounded-md hover:bg-surface text-ink-muted hover:text-ink-strong disabled:opacity-30 flex items-center justify-center"
              >
                <ArrowDown strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                title="حذف القسم"
                aria-label="حذف القسم"
                onClick={() => openDeleteDialog(node)}
                className="w-7 h-7 rounded-md hover:bg-danger-bg text-ink-muted hover:text-danger-text flex items-center justify-center"
              >
                <Trash2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {hasKids && isExpanded && (
          <div className="space-y-0.5 mt-0.5">
            {node.children.map((child) => renderNode(child))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-line">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-ink-strong flex items-center gap-2">
            <FolderTree strokeWidth={ICON_TOKENS.strokeWidth} className="w-6 h-6 text-primary" />
            <span>الأقسام والأصناف</span>
          </h1>
          <p className="text-xs text-ink-muted">
            تنظيم شجرة أقسام المنتجات متعددة المستويات واستعراض الأصناف التابعة لكل قسم.
          </p>
        </div>

        {canManage && (
          <Button variant="primary" size="md" onClick={() => openAddDialog(null)}>
            <FolderPlus strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
            <span>قسم رئيسي جديد</span>
          </Button>
        )}
      </div>

      {!isInitialLoading && categories.length === 0 ? (
        <Card>
          <CardContent className="p-12 text-center space-y-3">
            <div className="w-12 h-12 rounded-control bg-primary-tint text-primary flex items-center justify-center mx-auto">
              <FolderTree strokeWidth={ICON_TOKENS.strokeWidth} className="w-6 h-6" />
            </div>
            <p className="text-base font-bold text-ink-strong">ابدأ بإضافة قسم رئيسي</p>
            <p className="text-xs text-ink-muted max-w-md mx-auto">
              أنشئ أقسامك الرئيسية والفرعية لربط كل صنف بقسم واضح يسهّل البحث والجرد والتنظيم.
            </p>
            {canManage && (
              <div className="pt-2">
                <Button variant="primary" onClick={() => openAddDialog(null)}>
                  <Plus strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                  <span>إضافة قسم رئيسي</span>
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* العمود الأيمن: شجرة الأقسام */}
          <Card className="lg:col-span-5">
            <CardHeader className="pb-3 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="text-base font-bold">
                  شجرة الأقسام ({categories.length})
                </CardTitle>
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleExpandAll}
                    title="توسيع الكل"
                  >
                    <ChevronsUpDown strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                    <span>توسيع</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleCollapseAll}
                    title="طي الكل"
                  >
                    <ChevronsDownUp strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                    <span>طي</span>
                  </Button>
                </div>
              </div>

              <div className="relative">
                <Search
                  strokeWidth={ICON_TOKENS.strokeWidth}
                  className="w-4 h-4 text-ink-muted absolute right-3 top-3 pointer-events-none"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="ابحث داخل شجرة الأقسام..."
                  aria-label="بحث في شجرة الأقسام"
                  className="w-full h-10 pr-9 pl-3 text-xs border border-line rounded-xl bg-surface text-ink-strong placeholder:text-ink-muted focus:outline-none focus:border-flame"
                />
              </div>
            </CardHeader>

            <CardContent className="p-2 max-h-[68vh] overflow-y-auto space-y-0.5">
              {filteredTree.length === 0 ? (
                <div className="p-6 text-center text-xs text-ink-muted">
                  لا توجد أقسام مطابقة لعبارة البحث.
                </div>
              ) : (
                filteredTree.map((node) => renderNode(node))
              )}
            </CardContent>
          </Card>

          {/* العمود الأيسر: أصناف القسم المحدد */}
          <Card className="lg:col-span-7">
            <CardHeader className="pb-3 border-b border-divider">
              {selectedCategory ? (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0">
                    <CardTitle className="text-base font-bold truncate">
                      {selectedCategory.name}
                    </CardTitle>
                    <p className="text-xs text-ink-muted mt-0.5 truncate" title={selectedPath}>
                      {selectedPath}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    <label className="inline-flex items-center gap-2 text-xs font-semibold text-ink cursor-pointer select-none px-2.5 h-9 rounded-lg border border-line bg-surface-alt/50">
                      <input
                        type="checkbox"
                        checked={includeSubcategories}
                        onChange={(e) => setIncludeSubcategories(e.target.checked)}
                        className="rounded accent-primary"
                      />
                      <span>شامل الأقسام الفرعية</span>
                    </label>

                    {canCreateProduct && (
                      <Link
                        href={`/products?categoryId=${encodeURIComponent(selectedCategory.id)}`}
                        className="inline-flex items-center gap-1.5 h-9 px-3 rounded-control bg-primary text-primary-fg text-xs font-bold hover:opacity-95 transition-opacity"
                      >
                        <Plus strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                        <span>إضافة صنف هنا</span>
                      </Link>
                    )}
                  </div>
                </div>
              ) : (
                <CardTitle className="text-base font-bold text-ink-muted">
                  اختر قسماً من الشجرة لاستعراض أصنافه
                </CardTitle>
              )}
            </CardHeader>

            <CardContent className="p-0 overflow-x-auto">
              {!selectedCategory ? (
                <div className="p-12 text-center text-xs text-ink-muted space-y-2">
                  <Package strokeWidth={ICON_TOKENS.strokeWidth} className="w-8 h-8 mx-auto opacity-40" />
                  <p>اضغط على أي قسم من القائمة لعرض الأصناف المرتبطة به.</p>
                </div>
              ) : displayedProducts.length === 0 ? (
                <div className="p-12 text-center text-xs text-ink-muted space-y-2">
                  <Package strokeWidth={ICON_TOKENS.strokeWidth} className="w-8 h-8 mx-auto opacity-40" />
                  <p>لا توجد أصناف مسجلة في هذا القسم حالياً.</p>
                </div>
              ) : (
                <table className="w-full text-right text-xs sm:text-sm">
                  <thead className="bg-surface-alt text-ink font-bold border-b border-line">
                    <tr>
                      <th className="p-3">الصنف والباركود</th>
                      <th className="p-3">المسار</th>
                      <th className="p-3 text-center">سعر البيع</th>
                      <th className="p-3 text-center">الرصيد</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-divider">
                    {displayedProducts.map((p) => (
                      <tr key={p.id} className="hover:bg-surface-alt/40 transition-colors">
                        <td className="p-3">
                          <Link
                            href={`/products/${p.id}`}
                            className="font-bold text-ink-strong hover:text-primary transition-colors block"
                          >
                            {p.name}
                          </Link>
                          <p className="text-[11px] font-mono text-ink-muted">
                            {p.barcode || 'بدون باركود'}
                          </p>
                        </td>
                        <td className="p-3">
                          <Badge variant="default" className="text-[11px]">
                            {getCategoryPath(p.categoryId) || p.category || 'عام'}
                          </Badge>
                        </td>
                        <td className="p-3 text-center font-mono font-bold text-primary">
                          {formatCurrency(p.salePrice)}
                        </td>
                        <td className="p-3 text-center font-mono font-bold text-ink-strong">
                          {p.currentStock} {p.unit}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* نافذة إضافة قسم رئيسي أو فرعي */}
      <Dialog
        isOpen={isAddOpen}
        onClose={() => {
          if (!isSubmittingAdd) setIsAddOpen(false);
        }}
        title={addParentId ? 'إضافة قسم فرعي جديد' : 'إضافة قسم رئيسي جديد'}
        description={
          addParentId
            ? `سيتم إنشاء القسم داخل: ${getCategoryPath(addParentId)}`
            : 'سيتم إنشاء قسم رئيسي في المستوى الأول من الشجرة.'
        }
        maxWidth="sm"
      >
        <form onSubmit={handleAddSubmit} className="space-y-4">
          {addError && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-danger-bg border border-danger-border text-danger-text text-xs font-bold flex items-start gap-2"
            >
              <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{addError}</span>
            </div>
          )}

          <Input
            label="اسم القسم *"
            placeholder="مثال: مفاتيح، كوالين، عادي..."
            value={addName}
            disabled={isSubmittingAdd}
            onChange={(e) => setAddName(e.target.value)}
            autoFocus
            required
          />

          <div className="flex justify-end gap-2 pt-2 border-t border-divider">
            <Button
              type="button"
              variant="outline"
              disabled={isSubmittingAdd}
              onClick={() => setIsAddOpen(false)}
            >
              إلغاء
            </Button>
            <Button type="submit" variant="primary" isLoading={isSubmittingAdd}>
              حفظ القسم
            </Button>
          </div>
        </form>
      </Dialog>

      {/* نافذة نقل القسم */}
      <Dialog
        isOpen={Boolean(movingCategory)}
        onClose={() => {
          if (!isMoving) setMovingCategory(null);
        }}
        title={`نقل القسم: ${movingCategory?.name || ''}`}
        description="اختر القسم الأب الجديد. لا تظهر الأقسام التي تؤدي إلى دورة مغلقة أو تتجاوز الحد الأقصى للعمق."
        maxWidth="md"
      >
        <form onSubmit={handleMoveSubmit} className="space-y-4">
          {moveError && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-danger-bg border border-danger-border text-danger-text text-xs font-bold flex items-start gap-2"
            >
              <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{moveError}</span>
            </div>
          )}

          <div className="relative">
            <Search
              strokeWidth={ICON_TOKENS.strokeWidth}
              className="w-4 h-4 text-ink-muted absolute right-3 top-3 pointer-events-none"
            />
            <input
              type="text"
              value={moveSearch}
              onChange={(e) => setMoveSearch(e.target.value)}
              placeholder="ابحث عن القسم الأب الجديد..."
              className="w-full h-10 pr-9 pl-3 text-xs border border-line rounded-xl bg-surface text-ink-strong placeholder:text-ink-muted focus:outline-none focus:border-flame"
            />
          </div>

          <div className="max-h-60 overflow-y-auto border border-line rounded-xl p-1.5 space-y-0.5 bg-surface-alt/30">
            <button
              type="button"
              onClick={() => setMoveTargetId('')}
              className={`w-full text-right px-3 py-2 rounded-lg text-xs font-bold flex items-center justify-between transition-colors ${
                moveTargetId === ''
                  ? 'bg-primary-tint text-primary'
                  : 'text-ink hover:bg-surface'
              }`}
            >
              <span>قسم رئيسي (بدون أب)</span>
              {moveTargetId === '' && (
                <Check strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
              )}
            </button>

            {validMoveParents.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMoveTargetId(opt.id)}
                className={`w-full text-right px-3 py-2 rounded-lg text-xs flex items-center justify-between gap-2 transition-colors ${
                  moveTargetId === opt.id
                    ? 'bg-primary-tint text-primary font-bold'
                    : 'text-ink hover:bg-surface'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <span className="block truncate">{opt.indentedLabel}</span>
                  {opt.depth > 0 && (
                    <span className="block text-[10px] text-ink-muted truncate font-normal">
                      {opt.path}
                    </span>
                  )}
                </div>
                {moveTargetId === opt.id && (
                  <Check strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5 shrink-0" />
                )}
              </button>
            ))}
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-divider">
            <Button
              type="button"
              variant="outline"
              disabled={isMoving}
              onClick={() => setMovingCategory(null)}
            >
              إلغاء
            </Button>
            <Button type="submit" variant="primary" isLoading={isMoving}>
              تأكيد النقل
            </Button>
          </div>
        </form>
      </Dialog>

      {/* نافذة الحذف وحراس منع الحذف */}
      <Dialog
        isOpen={Boolean(deleteDialogCat)}
        onClose={() => {
          if (!isDeleting && !isPromotingProducts) setDeleteDialogCat(null);
        }}
        title={`حذف القسم: ${deleteDialogCat?.name || ''}`}
        maxWidth="sm"
      >
        <div className="space-y-4">
          {deleteGuardInfo && !deleteGuardInfo.canDelete ? (
            <>
              <div
                role="alert"
                className="p-3 rounded-xl bg-danger-bg border border-danger-border text-danger-text text-xs font-bold flex items-start gap-2"
              >
                <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p>{deleteGuardInfo.message}</p>
                  <p className="text-[11px] font-medium">
                    الأقسام الفرعية: {deleteGuardInfo.childCount} • الأصناف المباشرة: {deleteGuardInfo.productCount}
                  </p>
                </div>
              </div>

              {deleteGuardInfo.productCount > 0 && deleteDialogCat?.parentId && (
                <div className="p-3 rounded-xl bg-surface-alt border border-line space-y-2">
                  <p className="text-xs text-ink font-semibold">
                    يمكنك نقل الأصناف المباشرة ({deleteGuardInfo.productCount}) إلى القسم الأب: {getCategoryPath(deleteDialogCat.parentId)}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    isLoading={isPromotingProducts}
                    onClick={() => void handlePromoteProductsToParent()}
                  >
                    <FolderInput strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                    <span>انقل الأصناف لقسم أعلى</span>
                  </Button>
                </div>
              )}

              <div className="flex justify-end pt-2 border-t border-divider">
                <Button
                  type="button"
                  variant="outline"
                  disabled={isPromotingProducts}
                  onClick={() => setDeleteDialogCat(null)}
                >
                  إغلاق
                </Button>
              </div>
            </>
          ) : (
            <>
              <p className="text-sm text-ink">
                هل أنت متأكد من حذف القسم «{deleteDialogCat?.name}»؟ هذا القسم فارغ ولا يرتبط به أي أقسام فرعية أو أصناف.
              </p>
              <div className="flex justify-end gap-2 pt-2 border-t border-divider">
                <Button
                  type="button"
                  variant="outline"
                  disabled={isDeleting}
                  onClick={() => setDeleteDialogCat(null)}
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
            </>
          )}
        </div>
      </Dialog>
    </div>
  );
}

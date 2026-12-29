'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, FolderTree, Plus, Search, Check, X } from 'lucide-react';
import {
  buildCategoryTree,
  filterCategoryTree,
  flattenCategoryTree,
  getCategoryPath,
  type Category,
} from '@/lib/categories-tree';
import { Button } from '@/components/ui/button';
import { ICON_TOKENS } from '@/lib/design-tokens';

export interface CategoryPickerProps {
  categories: Category[];
  value: string;
  onChange: (categoryId: string) => void;
  onCreateCategory?: (input: {
    name: string;
    parentId?: string | null;
  }) => Promise<{ ok: boolean; error?: string; category?: Category }>;
  canCreate?: boolean;
  placeholder?: string;
  error?: string | null;
  disabled?: boolean;
}

export function CategoryPicker({
  categories,
  value,
  onChange,
  onCreateCategory,
  canCreate = false,
  placeholder = 'اختر القسم...',
  error,
  disabled = false,
}: CategoryPickerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [isAddingInline, setIsAddingInline] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  const selectedPath = useMemo(
    () => (value ? getCategoryPath(categories, value) : ''),
    [categories, value]
  );

  const options = useMemo(() => {
    const tree = buildCategoryTree(categories);
    const filtered = filterCategoryTree(tree, searchQuery);
    return flattenCategoryTree(filtered);
  }, [categories, searchQuery]);

  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
        setIsAddingInline(false);
        setInlineError(null);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
        setIsAddingInline(false);
        setInlineError(null);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isOpen]);

  const handleSelect = (categoryId: string) => {
    onChange(categoryId);
    setIsOpen(false);
    setSearchQuery('');
    setIsAddingInline(false);
    setInlineError(null);
  };

  const handleCreateInline = async () => {
    if (!onCreateCategory || isCreating) return;
    const trimmed = newCategoryName.trim();
    if (!trimmed) {
      setInlineError('يرجى إدخال اسم القسم الجديد.');
      return;
    }

    setInlineError(null);
    setIsCreating(true);
    try {
      const res = await onCreateCategory({
        name: trimmed,
        parentId: value || null,
      });
      if (!res.ok) {
        setInlineError(res.error || 'تعذر إنشاء القسم.');
        return;
      }
      if (res.category?.id) {
        onChange(res.category.id);
      }
      setNewCategoryName('');
      setIsAddingInline(false);
      setIsOpen(false);
      setSearchQuery('');
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setIsOpen((prev) => !prev)}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        className={`w-full h-11 px-3 text-sm border rounded-xl bg-surface text-right flex items-center justify-between gap-2 focus:outline-none focus:ring-2 focus:ring-flame/25 transition-colors disabled:opacity-60 ${
          error
            ? 'border-danger-border focus:border-danger'
            : 'border-line focus:border-flame'
        }`}
      >
        <span className="flex items-center gap-2 min-w-0 flex-1">
          <FolderTree
            strokeWidth={ICON_TOKENS.strokeWidth}
            className="w-4 h-4 text-ink-muted shrink-0"
          />
          <span
            className={`truncate ${
              selectedPath ? 'text-ink-strong font-semibold' : 'text-ink-muted'
            }`}
            title={selectedPath || undefined}
          >
            {selectedPath || placeholder}
          </span>
        </span>
        <ChevronDown
          strokeWidth={ICON_TOKENS.strokeWidth}
          className={`w-4 h-4 text-ink-muted shrink-0 transition-transform ${
            isOpen ? 'rotate-180' : ''
          }`}
        />
      </button>

      {error && (
        <p className="text-[11px] font-semibold text-danger-text mt-1" role="alert">
          {error}
        </p>
      )}

      {isOpen && (
        <div className="absolute z-40 mt-1.5 w-full rounded-xl border border-line bg-surface shadow-elevated overflow-hidden">
          <div className="p-2 border-b border-divider">
            <div className="relative">
              <Search
                strokeWidth={ICON_TOKENS.strokeWidth}
                className="w-4 h-4 text-ink-muted absolute right-2.5 top-2.5 pointer-events-none"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ابحث عن قسم..."
                aria-label="بحث في الأقسام"
                autoFocus
                className="w-full h-9 pr-8 pl-3 text-xs border border-line bg-surface-alt text-ink-strong placeholder:text-ink-muted rounded-lg focus:outline-none focus:border-flame"
              />
            </div>
          </div>

          <div role="listbox" className="max-h-56 overflow-y-auto p-1.5 space-y-0.5">
            {options.length === 0 ? (
              <div className="py-5 px-3 text-center text-xs text-ink-muted">
                {categories.length === 0
                  ? 'لا توجد أقسام بعد.'
                  : 'لا توجد أقسام مطابقة للبحث.'}
              </div>
            ) : (
              options.map((opt) => {
                const isSelected = opt.id === value;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    title={opt.path}
                    onClick={() => handleSelect(opt.id)}
                    className={`w-full text-right px-2.5 py-2 rounded-lg text-xs flex items-center justify-between gap-2 transition-colors ${
                      isSelected
                        ? 'bg-primary-tint text-primary font-bold'
                        : 'text-ink hover:bg-surface-alt'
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
                    {isSelected && (
                      <Check
                        strokeWidth={ICON_TOKENS.strokeWidth}
                        className="w-3.5 h-3.5 text-primary shrink-0"
                      />
                    )}
                  </button>
                );
              })
            )}
          </div>

          {canCreate && onCreateCategory && (
            <div className="border-t border-divider p-2 bg-surface-alt/40">
              {isAddingInline ? (
                <div className="space-y-2">
                  <p className="text-[11px] text-ink-muted font-semibold truncate">
                    {selectedPath
                      ? `قسم جديد تحت: ${selectedPath}`
                      : 'قسم رئيسي جديد'}
                  </p>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={newCategoryName}
                      disabled={isCreating}
                      onChange={(e) => {
                        setNewCategoryName(e.target.value);
                        if (inlineError) setInlineError(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleCreateInline();
                        }
                      }}
                      placeholder="اسم القسم الجديد..."
                      className="flex-1 h-9 px-2.5 text-xs border border-line bg-surface text-ink-strong rounded-lg focus:outline-none focus:border-flame"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="primary"
                      isLoading={isCreating}
                      onClick={() => void handleCreateInline()}
                    >
                      حفظ
                    </Button>
                    <button
                      type="button"
                      disabled={isCreating}
                      onClick={() => {
                        setIsAddingInline(false);
                        setNewCategoryName('');
                        setInlineError(null);
                      }}
                      aria-label="إلغاء"
                      className="h-9 w-9 rounded-lg border border-line bg-surface hover:bg-surface-alt flex items-center justify-center text-ink-muted shrink-0"
                    >
                      <X strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {inlineError && (
                    <p className="text-[11px] font-semibold text-danger-text" role="alert">
                      {inlineError}
                    </p>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setIsAddingInline(true);
                    setInlineError(null);
                  }}
                  className="w-full h-9 px-2.5 rounded-lg text-xs font-bold text-primary hover:bg-primary-tint flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Plus strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                  <span>قسم جديد</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

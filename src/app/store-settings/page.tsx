'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Store,
  Lock,
  Globe,
  Layers,
  Package,
  Truck,
  CheckCircle2,
  AlertTriangle,
  Upload,
  Trash2,
  Plus,
  Sparkles,
} from 'lucide-react';
import { useShop } from '@/lib/store/shop-store';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/motion/toast-provider';
import { formatCurrency } from '@/lib/formatters';
import { localizeAuthAndValidationError } from '@/lib/error-messages';
import { ICON_TOKENS } from '@/lib/design-tokens';

interface StoreCategoryRow {
  id: string;
  name: string;
  is_store_locked: boolean;
  is_store_visible: boolean;
  store_sort_order: number;
}

interface StoreProductSettingRow {
  product_id: string;
  is_visible: boolean;
  is_featured: boolean;
  is_best_seller: boolean;
  store_description: string;
  image_urls: string[];
  sort_order: number;
}

interface GovernorateRow {
  id: string;
  code: string;
  name_ar: string;
  delivery_fee: number;
  is_active: boolean;
  is_fee_configured: boolean;
  sort_order: number;
}

const STORAGE_PUBLIC_PREFIX = '/storage/v1/object/public/store-product-images/';

// أسعار مبدئية تقديرية لشركة بوسطة (شاملة 14% ضريبة ق.م ومقربة لأعلى) — يجب تأكيدها من تعريفة حساب بوسطة قبل فتح المتجر
const PROVISIONAL_BOSTA_FEES: Record<string, number> = {
  CAI: 111, GIZ: 111,
  ALX: 117, BHR: 117,
  QLY: 126, SHR: 126, DKH: 126, DMT: 126, GHR: 126, KFS: 126, MNF: 126, PTS: 126, ISM: 126, SUZ: 126,
  BNS: 142, FYM: 142, MNY: 142, AST: 142, SHG: 142,
  QNA: 160, LXR: 160, ASW: 160, RDS: 160, MTR: 160,
  NSI: 183, SSI: 183, WAD: 183,
};

const REMOTE_COVERAGE_FLAGS: Record<string, string> = {
  RDS: 'منطقة نائية: تغطية بوسطة غير مؤكدة لبعض المناطق',
  NSI: 'منطقة نائية: تغطية بوسطة غير مؤكدة • سعر مبدئي غير مؤكد (183 أو 165 الساحل الشمالي)',
  SSI: 'منطقة نائية: تغطية بوسطة غير مؤكدة لبعض المناطق',
  WAD: 'منطقة نائية: تغطية بوسطة غير مؤكدة لبعض المناطق',
};

export default function StoreSettingsPage() {
  const { shopId, shopName, userId, userRole, currentUserName, can, products } = useShop();
  const { successToast, errorToast } = useToast();
  const supabase = useMemo(() => createClient(), []);

  const logStoreAudit = useCallback(
    async (
      action: string,
      tableName: string,
      recordId: string,
      details: string,
      newData: Record<string, any> = {}
    ) => {
      if (!supabase || !shopId) return;
      try {
        await supabase.from('audit_logs').insert({
          shop_id: shopId,
          table_name: tableName,
          record_id: recordId,
          action,
          changed_by: userId || null,
          actor_name: currentUserName || 'المدير',
          actor_role: userRole || 'admin',
          new_data: { ...newData, details },
        });
      } catch (e) {
        console.warn('Store audit insert failed:', e);
      }
    },
    [supabase, shopId, userId, currentUserName, userRole]
  );

  const isAdmin = userRole === 'admin' && can('store_settings.manage');

  const [activeTab, setActiveTab] = useState<'status' | 'categories' | 'products' | 'governorates'>('status');
  const [isLoading, setIsLoading] = useState(true);
  const [isBusy, setIsBusy] = useState(false);
  const [savingProductIds, setSavingProductIds] = useState<Record<string, boolean>>({});
  const [savingCategoryIds, setSavingCategoryIds] = useState<Record<string, boolean>>({});

  const [isOpen, setIsOpen] = useState(false);
  const [closedMessage, setClosedMessage] = useState('المتجر مغلق حالياً، نعود قريباً إن شاء الله.');
  const [categories, setCategories] = useState<StoreCategoryRow[]>([]);
  const [productSettingsMap, setProductSettingsMap] = useState<Record<string, StoreProductSettingRow>>({});
  const [governorates, setGovernorates] = useState<GovernorateRow[]>([]);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [productSearch, setProductSearch] = useState('');
  const [storeFeedback, setStoreFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const reportFeedback = useCallback(
    (ok: boolean, rawText: string) => {
      const text = ok ? rawText : localizeAuthAndValidationError(rawText, 'تعذر حفظ التغيير.');
      setStoreFeedback({ ok, text });
      if (ok) successToast(text);
      else errorToast(text);
    },
    [successToast, errorToast]
  );

  const loadStoreConfigData = useCallback(async () => {
    if (!supabase || !shopId || !isAdmin) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    try {
      const [settingsRes, catsRes, prodSetRes, govsRes] = await Promise.all([
        supabase.from('store_settings').select('*').eq('shop_id', shopId).maybeSingle(),
        supabase
          .from('categories')
          .select('id, name, is_store_locked, is_store_visible, store_sort_order')
          .eq('shop_id', shopId)
          .is('deleted_at', null)
          .order('store_sort_order', { ascending: true })
          .order('name', { ascending: true }),
        supabase.from('store_product_settings').select('*').eq('shop_id', shopId),
        supabase
          .from('delivery_governorates')
          .select('*')
          .eq('shop_id', shopId)
          .order('sort_order', { ascending: true }),
      ]);

      if (settingsRes.data) {
        setIsOpen(Boolean(settingsRes.data.is_open));
        setClosedMessage(settingsRes.data.closed_message || '');
      }
      setCategories((catsRes.data || []) as StoreCategoryRow[]);

      const map: Record<string, StoreProductSettingRow> = {};
      (prodSetRes.data || []).forEach((r: any) => {
        map[r.product_id] = {
          product_id: r.product_id,
          is_visible: Boolean(r.is_visible),
          is_featured: Boolean(r.is_featured),
          is_best_seller: Boolean(r.is_best_seller),
          store_description: r.store_description || '',
          image_urls: Array.isArray(r.image_urls) ? r.image_urls : [],
          sort_order: Number(r.sort_order ?? 100),
        };
      });
      setProductSettingsMap(map);

      setGovernorates(
        (govsRes.data || []).map((g: any) => ({
          id: g.id,
          code: g.code,
          name_ar: g.name_ar,
          delivery_fee: Number(g.delivery_fee || 0),
          is_active: Boolean(g.is_active),
          is_fee_configured: Boolean(g.is_fee_configured),
          sort_order: Number(g.sort_order || 100),
        }))
      );
    } catch (err: any) {
      errorToast(err?.message || 'تعذر تحميل إعدادات المتجر');
    } finally {
      setIsLoading(false);
    }
  }, [supabase, shopId, isAdmin, errorToast]);

  useEffect(() => {
    void loadStoreConfigData();
  }, [loadStoreConfigData]);

  const unconfiguredActiveGovs = useMemo(
    () => governorates.filter((g) => g.is_active && !g.is_fee_configured).length,
    [governorates]
  );

  const activeGovsCount = useMemo(
    () => governorates.filter((g) => g.is_active).length,
    [governorates]
  );

  const lockedCategoryNames = useMemo(
    () => new Set(categories.filter((c) => c.is_store_locked).map((c) => c.name.trim().toLowerCase())),
    [categories]
  );

  if (!isAdmin) {
    return (
      <div className="p-8 rounded-2xl bg-danger-bg border border-danger-border text-danger-text text-sm font-bold flex items-center gap-2">
        <Lock strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 shrink-0" />
        <span>إدارة إعدادات المتجر الإلكتروني متاحة حصراً لمدير النظام (Admin).</span>
      </div>
    );
  }

  const handleSaveStoreStatus = async (nextOpen: boolean) => {
    if (!supabase || !shopId) {
      reportFeedback(false, 'تعذر الاتصال بقاعدة البيانات حالياً.');
      return;
    }
    if (nextOpen && (activeGovsCount === 0 || unconfiguredActiveGovs > 0)) {
      reportFeedback(
        false,
        `يجب أولاً إدخال وتأكيد أسعار التوصيل لجميع المحافظات النشطة (${unconfiguredActiveGovs} غير مسعرة) قبل فتح المتجر.`
      );
      return;
    }
    setIsBusy(true);
    try {
      const { error } = await supabase
        .from('store_settings')
        .upsert(
          {
            shop_id: shopId,
            is_open: nextOpen,
            closed_message: closedMessage.trim() || 'المتجر مغلق حالياً، نعود قريباً.',
            updated_by: userId,
          },
          { onConflict: 'shop_id' }
        );
      if (error) {
        reportFeedback(false, error.message);
        return;
      }
      setIsOpen(nextOpen);
      void logStoreAudit(
        'STORE_STATUS_UPDATE',
        'store_settings',
        shopId,
        nextOpen ? 'فتح المتجر الإلكتروني للجمهور' : 'إغلاق المتجر الإلكتروني مؤقتاً',
        { is_open: nextOpen, closed_message: closedMessage.trim() }
      );
      reportFeedback(
        true,
        nextOpen
          ? 'تم فتح المتجر الإلكتروني للجمهور بنجاح.'
          : isOpen === nextOpen
          ? 'تم حفظ رسالة الإغلاق بنجاح.'
          : 'تم إغلاق المتجر الإلكتروني مؤقتاً.'
      );
    } catch (err: any) {
      reportFeedback(false, err?.message || 'حدث خطأ أثناء حفظ حالة المتجر.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCategoryName.trim()) {
      reportFeedback(false, 'يرجى إدخال اسم القسم الجديد أولاً.');
      return;
    }
    if (!supabase || !shopId) {
      reportFeedback(false, 'تعذر الاتصال بقاعدة البيانات حالياً.');
      return;
    }
    setIsBusy(true);
    try {
      const addedName = newCategoryName.trim();
      const { error } = await supabase.from('categories').insert({
        shop_id: shopId,
        name: addedName,
        is_store_visible: false,
        store_sort_order: 100,
      });
      if (error) {
        reportFeedback(false, error.message);
        return;
      }
      setNewCategoryName('');
      void logStoreAudit('STORE_CATEGORY_CREATE', 'categories', shopId, `إضافة قسم جديد بالمتجر: ${addedName}`, {
        name: addedName,
      });
      reportFeedback(true, `تمت إضافة القسم "${addedName}" بنجاح.`);
      await loadStoreConfigData();
    } catch (err: any) {
      reportFeedback(false, err?.message || 'تعذر إضافة القسم الجديد.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleUpdateCategory = async (cat: StoreCategoryRow, patch: Partial<StoreCategoryRow>) => {
    if (!supabase || !shopId || cat.is_store_locked || savingCategoryIds[cat.id]) return;
    const previous = cat;
    const optimistic: StoreCategoryRow = { ...cat, ...patch };
    setSavingCategoryIds((prev) => ({ ...prev, [cat.id]: true }));
    setCategories((prev) => prev.map((c) => (c.id === cat.id ? optimistic : c)));
    try {
      const { data, error } = await supabase
        .from('categories')
        .update(patch)
        .eq('id', cat.id)
        .eq('shop_id', shopId)
        .select('id, name, is_store_locked, is_store_visible, store_sort_order')
        .single();
      if (error) {
        setCategories((prev) => prev.map((c) => (c.id === cat.id ? previous : c)));
        reportFeedback(false, error.message);
        return;
      }
      if (data) {
        setCategories((prev) =>
          prev.map((c) => (c.id === cat.id ? (data as StoreCategoryRow) : c))
        );
      }
      void logStoreAudit(
        'STORE_CATEGORY_UPDATE',
        'categories',
        cat.id,
        `تحديث إعداد قسم "${cat.name}" بالمتجر`,
        patch as Record<string, any>
      );
      reportFeedback(true, `تم تحديث القسم "${cat.name}" بنجاح.`);
    } catch (err: any) {
      setCategories((prev) => prev.map((c) => (c.id === cat.id ? previous : c)));
      reportFeedback(false, err?.message || 'تعذر تحديث القسم.');
    } finally {
      setSavingCategoryIds((prev) => {
        const next = { ...prev };
        delete next[cat.id];
        return next;
      });
    }
  };

  const handleBulkShowCategoryProducts = async (cat: StoreCategoryRow) => {
    if (!supabase || !shopId || cat.is_store_locked) return;
    const matchingProducts = products.filter(
      (p) => p.category.trim().toLowerCase() === cat.name.trim().toLowerCase()
    );
    if (matchingProducts.length === 0) {
      reportFeedback(false, `لا توجد منتجات مسجلة حالياً تحت قسم "${cat.name}".`);
      return;
    }
    setIsBusy(true);
    try {
      const { error: catErr } = await supabase
        .from('categories')
        .update({ is_store_visible: true })
        .eq('id', cat.id)
        .eq('shop_id', shopId);
      if (catErr) {
        reportFeedback(false, catErr.message);
        return;
      }

      const rows = matchingProducts.map((p) => {
        const existing = productSettingsMap[p.id];
        return {
          product_id: p.id,
          shop_id: shopId,
          is_visible: true,
          is_featured: existing?.is_featured ?? false,
          is_best_seller: existing?.is_best_seller ?? false,
          store_description: existing?.store_description ?? '',
          image_urls: existing?.image_urls ?? [],
          sort_order: existing?.sort_order ?? 100,
          updated_by: userId,
        };
      });

      const { error: prodErr } = await supabase
        .from('store_product_settings')
        .upsert(rows, { onConflict: 'product_id' });
      if (prodErr) {
        reportFeedback(false, prodErr.message);
        return;
      }
      void logStoreAudit(
        'STORE_BULK_SHOW_CATEGORY',
        'store_product_settings',
        cat.id,
        `إظهار جميع منتجات قسم "${cat.name}" (${rows.length} صنف) بالمتجر`,
        { category_id: cat.id, count: rows.length }
      );
      reportFeedback(true, `تم إظهار جميع منتجات قسم "${cat.name}" (${rows.length} صنف) بالمتجر.`);
      await loadStoreConfigData();
    } catch (err: any) {
      reportFeedback(false, err?.message || 'تعذر تحديث منتجات القسم.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleSaveProductSetting = async (productId: string, next: StoreProductSettingRow) => {
    if (!supabase || !shopId || savingProductIds[productId]) return;
    if (/[<>]/.test(next.store_description)) {
      errorToast('وصف المنتج يجب أن يكون نصاً عادياً بدون وسوم HTML (< أو >).');
      return;
    }
    const previous = productSettingsMap[productId];
    setSavingProductIds((prev) => ({ ...prev, [productId]: true }));
    setProductSettingsMap((prev) => ({ ...prev, [productId]: next }));
    try {
      const { data, error } = await supabase
        .from('store_product_settings')
        .upsert(
          {
            product_id: productId,
            shop_id: shopId,
            is_visible: next.is_visible,
            is_featured: next.is_featured,
            is_best_seller: next.is_best_seller,
            store_description: next.store_description,
            image_urls: next.image_urls,
            sort_order: next.sort_order,
            updated_by: userId,
          },
          { onConflict: 'product_id' }
        )
        .select('product_id, is_visible, is_featured, is_best_seller, store_description, image_urls, sort_order')
        .single();

      if (error) {
        setProductSettingsMap((prev) => {
          const copy = { ...prev };
          if (previous) copy[productId] = previous;
          else delete copy[productId];
          return copy;
        });
        reportFeedback(false, error.message);
        return;
      }

      if (data) {
        setProductSettingsMap((prev) => ({
          ...prev,
          [productId]: {
            product_id: data.product_id,
            is_visible: Boolean(data.is_visible),
            is_featured: Boolean(data.is_featured),
            is_best_seller: Boolean(data.is_best_seller),
            store_description: data.store_description || '',
            image_urls: Array.isArray(data.image_urls) ? data.image_urls : [],
            sort_order: Number(data.sort_order ?? 100),
          },
        }));
      }
      void logStoreAudit(
        'STORE_PRODUCT_UPDATE',
        'store_product_settings',
        productId,
        `تحديث إعداد عرض المنتج بالمتجر (ظاهر: ${next.is_visible ? 'نعم' : 'لا'}، مميز: ${next.is_featured ? 'نعم' : 'لا'}، الأكثر مبيعاً: ${next.is_best_seller ? 'نعم' : 'لا'})`,
        {
          product_id: productId,
          is_visible: next.is_visible,
          is_featured: next.is_featured,
          is_best_seller: next.is_best_seller,
          images_count: next.image_urls.length,
        }
      );
      reportFeedback(true, 'تم حفظ إعداد عرض المنتج بالمتجر بنجاح.');
    } catch (err: any) {
      setProductSettingsMap((prev) => {
        const copy = { ...prev };
        if (previous) copy[productId] = previous;
        else delete copy[productId];
        return copy;
      });
      reportFeedback(false, err?.message || 'تعذر حفظ إعداد عرض المنتج.');
    } finally {
      setSavingProductIds((prev) => {
        const copy = { ...prev };
        delete copy[productId];
        return copy;
      });
    }
  };

  const handleUploadProductImage = async (productId: string, file: File) => {
    if (!supabase || !shopId) return;
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    if (!['jpg', 'jpeg', 'png', 'webp'].includes(ext)) {
      errorToast('يُسمح فقط بصور JPG أو PNG أو WEBP');
      return;
    }
    const existing = productSettingsMap[productId] || {
      product_id: productId,
      is_visible: false,
      is_featured: false,
      is_best_seller: false,
      store_description: '',
      image_urls: [],
      sort_order: 100,
    };
    if (existing.image_urls.length >= 6) {
      errorToast('الحد الأقصى لصور المنتج الواحد هو 6 صور');
      return;
    }

    const cleanShopId = shopId.replace(/[^a-zA-Z0-9_-]/g, '');
    const cleanProdId = productId.replace(/[^a-zA-Z0-9_-]/g, '');
    const objectPath = `${cleanShopId}/${cleanProdId}/img_${Date.now()}.${ext}`;

    setIsBusy(true);
    try {
      const { error: upErr } = await supabase.storage
        .from('store-product-images')
        .upload(objectPath, file, { upsert: false, contentType: file.type });
      if (upErr) {
        reportFeedback(false, `فشل رفع الصورة: ${upErr.message}`);
        return;
      }
      const relativePublicUrl = `${STORAGE_PUBLIC_PREFIX}${objectPath}`;
      await handleSaveProductSetting(productId, {
        ...existing,
        image_urls: [...existing.image_urls, relativePublicUrl],
      });
    } catch (err: any) {
      reportFeedback(false, err?.message || 'حدث خطأ أثناء رفع الصورة.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleSaveAllGovernorates = async () => {
    if (!supabase || !shopId) {
      reportFeedback(false, 'تعذر الاتصال بقاعدة البيانات حالياً.');
      return;
    }
    setIsBusy(true);
    try {
      for (const g of governorates) {
        if (g.delivery_fee < 0) {
          reportFeedback(false, `سعر التوصيل للمحافظة ${g.name_ar} لا يمكن أن يكون سالباً.`);
          return;
        }
        const { error } = await supabase
          .from('delivery_governorates')
          .update({
            delivery_fee: Number(g.delivery_fee.toFixed(2)),
            is_active: g.is_active,
            is_fee_configured: true,
            updated_at: new Date().toISOString(),
          })
          .eq('id', g.id)
          .eq('shop_id', shopId);
        if (error) {
          reportFeedback(false, error.message);
          return;
        }
      }
      void logStoreAudit(
        'STORE_GOVERNORATES_UPDATE',
        'delivery_governorates',
        shopId,
        `تحديث وتأكيد أسعار التوصيل لعدد ${governorates.length} محافظة بالمتجر`,
        { governorates_count: governorates.length }
      );
      reportFeedback(true, 'تم حفظ وتأكيد أسعار التوصيل لجميع المحافظات بنجاح.');
      await loadStoreConfigData();
    } catch (err: any) {
      reportFeedback(false, err?.message || 'تعذر حفظ أسعار التوصيل.');
    } finally {
      setIsBusy(false);
    }
  };

  const supabaseOrigin = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-line">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-ink-strong flex items-center gap-2">
            <Store strokeWidth={ICON_TOKENS.strokeWidth} className="w-6 h-6 text-truffle dark:text-flame" />
            <span>إعدادات المتجر الإلكتروني المنفصل ({shopName})</span>
          </h1>
          <p className="text-xs text-ink-muted">
            تحكم كامل للمدير في فتح/غلق المتجر، الأقسام المسموحة، صور ووصف المنتجات، وأسعار بوسطة للـ 27 محافظة
          </p>
        </div>
        <Badge variant={isOpen ? 'success' : 'warning'} className="self-start sm:self-auto text-xs px-3 py-1">
          {isOpen ? 'المتجر مفتوح للجمهور' : 'المتجر مغلق حالياً'}
        </Badge>
      </div>

      {/* تبويبات الإعدادات */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 border-b border-line">
        {[
          { id: 'status', label: '1. حالة المتجر والجاهزية', icon: Globe },
          { id: 'governorates', label: `2. أسعار التوصيل (${governorates.length})`, icon: Truck },
          { id: 'categories', label: `3. الأقسام (${categories.length})`, icon: Layers },
          { id: 'products', label: '4. المنتجات والصور والوصف', icon: Package },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id as any)}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold whitespace-nowrap transition-colors ${
                activeTab === t.id
                  ? 'bg-primary text-primary-fg shadow-sm'
                  : 'bg-surface text-ink border border-line hover:bg-surface-alt'
              }`}
            >
              <Icon strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {storeFeedback && (
        <div
          role={storeFeedback.ok ? 'status' : 'alert'}
          className={`p-3 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 ${
            storeFeedback.ok
              ? 'bg-success-bg border-success-border text-success'
              : 'bg-danger-bg border-danger-border text-danger-text'
          }`}
        >
          <span className="flex items-center gap-2">
            {storeFeedback.ok ? (
              <CheckCircle2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0" />
            )}
            <span>{storeFeedback.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setStoreFeedback(null)}
            className="underline underline-offset-2 shrink-0"
          >
            إخفاء
          </button>
        </div>
      )}

      {isLoading ? (
        <div className="p-8 text-center text-sm text-ink-muted">جاري تحميل إعدادات المتجر...</div>
      ) : activeTab === 'status' ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base font-bold">التحكم في فتح وإغلاق المتجر</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {unconfiguredActiveGovs > 0 && (
              <div className="p-3.5 rounded-xl bg-warning-bg border border-warning-border text-xs text-warning font-bold flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span className="flex items-center gap-2">
                  <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0" />
                  <span>
                    يوجد {unconfiguredActiveGovs} محافظة نشطة لم يتم تأكيد سعر توصيلها بعد. يجب حفظ وتأكيد أسعار التوصيل أولاً قبل فتح المتجر.
                  </span>
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setActiveTab('governorates')}
                  className="shrink-0"
                >
                  الانتقال إلى أسعار التوصيل
                </Button>
              </div>
            )}

            <div>
              <label className="text-xs font-bold text-ink block mb-1.5">
                رسالة الإغلاق التي تظهر للزوار عند إغلاق المتجر
              </label>
              <Input
                type="text"
                value={closedMessage}
                onChange={(e) => setClosedMessage(e.target.value)}
                placeholder="المتجر مغلق حالياً، نعود قريباً..."
              />
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <Button
                type="button"
                variant={isOpen ? 'danger' : 'primary'}
                size="lg"
                disabled={isBusy}
                onClick={() => void handleSaveStoreStatus(!isOpen)}
                className="font-bold"
              >
                {isOpen ? 'إغلاق المتجر الآن' : 'فتح المتجر واستقبال الطلبات'}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="md"
                disabled={isBusy}
                onClick={() => void handleSaveStoreStatus(isOpen)}
              >
                حفظ رسالة الإغلاق فقط
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : activeTab === 'governorates' ? (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-base font-bold">
              أسعار التوصيل اليدوية للمحافظات الـ 27 (الدفع عند الاستلام فقط)
            </CardTitle>
            <Button
              type="button"
              variant="primary"
              size="md"
              disabled={isBusy}
              onClick={() => void handleSaveAllGovernorates()}
              className="font-bold"
            >
              <CheckCircle2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
              <span>حفظ وتأكيد جميع المحافظات</span>
            </Button>
          </CardHeader>
          <CardContent className="p-0">
            <div className="p-4 border-b border-line bg-warning-bg/35 text-xs text-ink-strong space-y-1">
              <div className="flex items-center gap-2 font-bold">
                <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-flame shrink-0" />
                <span>تنبيه: الأسعار المُدخلة حالياً مبدئية (شاملة 14% ضريبة ق.م ومقربة لأعلى) — يجب مطابقتها مع تعريفة حساب بوسطة (Bosta) قبل فتح المتجر.</span>
              </div>
              <p className="text-ink-muted pr-6">
                ملاحظة التغطية: قد لا تغطي شركة بوسطة بعض المناطق النائية في البحر الأحمر وشمال وجنوب سيناء والوادي الجديد (تظهر بوسم تنبيهي أدناه، وسعر شمال سيناء قد يكون 165 ج.م ضمن نطاق الساحل الشمالي بدلاً من 183 ج.م).
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs sm:text-sm">
                <thead className="bg-surface-alt border-b border-line font-bold">
                  <tr>
                    <th className="p-3">المحافظة</th>
                    <th className="p-3">نشطة للتوصيل</th>
                    <th className="p-3">رسوم التوصيل (ج.م)</th>
                    <th className="p-3">حالة التسعير والملاحظات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-divider">
                  {governorates.map((g, idx) => {
                    const isProvisionalFee =
                      g.is_fee_configured && PROVISIONAL_BOSTA_FEES[g.code] === Number(g.delivery_fee);
                    const remoteFlag = REMOTE_COVERAGE_FLAGS[g.code];
                    return (
                      <tr key={g.id} className={remoteFlag ? 'bg-warning-bg/15' : undefined}>
                        <td className="p-3 font-bold text-ink-strong">
                          <div>{g.name_ar}</div>
                          {remoteFlag && (
                            <p className="text-[11px] font-medium text-warning-text mt-0.5 flex items-center gap-1">
                              <AlertTriangle className="w-3 h-3 shrink-0" />
                              <span>{remoteFlag}</span>
                            </p>
                          )}
                        </td>
                        <td className="p-3">
                          <input
                            type="checkbox"
                            checked={g.is_active}
                            onChange={(e) => {
                              const next = [...governorates];
                              next[idx] = { ...g, is_active: e.target.checked };
                              setGovernorates(next);
                            }}
                            className="w-4 h-4 accent-flame"
                          />
                        </td>
                        <td className="p-3">
                          <input
                            type="number"
                            min="0"
                            step="0.5"
                            value={g.delivery_fee}
                            onChange={(e) => {
                              const next = [...governorates];
                              next[idx] = {
                                ...g,
                                delivery_fee: Math.max(0, parseFloat(e.target.value) || 0),
                              };
                              setGovernorates(next);
                            }}
                            className="w-28 h-9 px-2.5 rounded-lg border border-line bg-surface font-mono font-bold text-ink-strong"
                          />
                        </td>
                        <td className="p-3">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {g.is_fee_configured ? (
                              isProvisionalFee ? (
                                <Badge variant="warning">مبدئي — بانتظار تأكيد بوسطة</Badge>
                              ) : (
                                <Badge variant="success">تم التأكيد</Badge>
                              )
                            ) : (
                              <Badge variant="warning">غير مسعرة بعد</Badge>
                            )}
                            {remoteFlag && <Badge variant="danger">تغطية نائية غير مؤكدة</Badge>}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      ) : activeTab === 'categories' ? (
        <div className="space-y-4">
          <form onSubmit={handleAddCategory} noValidate className="flex gap-2">
            <Input
              type="text"
              placeholder="اسم قسم جديد (أقسام المفاتيح تُقفل وتُخفى تلقائياً)..."
              value={newCategoryName}
              onChange={(e) => setNewCategoryName(e.target.value)}
            />
            <Button type="submit" variant="primary" size="md" disabled={isBusy} className="shrink-0 font-bold">
              <Plus strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
              <span>إضافة قسم</span>
            </Button>
          </form>

          <Card>
            <CardContent className="p-0 divide-y divide-divider">
              {categories.map((cat) => (
                <div
                  key={cat.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <span className="font-bold text-sm text-ink-strong">{cat.name}</span>
                    {cat.is_store_locked ? (
                      <Badge variant="danger">محظور دائماً بالمتجر (قسم مفاتيح)</Badge>
                    ) : cat.is_store_visible ? (
                      <Badge variant="success">ظاهر بالمتجر</Badge>
                    ) : (
                      <Badge variant="default">مخفي</Badge>
                    )}
                  </div>

                  {cat.is_store_locked ? (
                    <span className="text-xs font-semibold text-ink-muted">
                      محظور من الظهور بالمتجر تلقائياً
                    </span>
                  ) : (
                    <div className="flex items-center gap-2 flex-wrap">
                      <label className="text-xs text-ink-muted flex items-center gap-1">
                        <span>الترتيب:</span>
                        <input
                          type="number"
                          defaultValue={cat.store_sort_order}
                          onBlur={(e) => {
                            const v = parseInt(e.target.value, 10) || 100;
                            if (v !== cat.store_sort_order) {
                              void handleUpdateCategory(cat, { store_sort_order: v });
                            }
                          }}
                          className="w-16 h-8 px-2 rounded-lg border border-line bg-surface text-xs font-mono"
                        />
                      </label>

                      <Button
                        type="button"
                        variant={cat.is_store_visible ? 'outline' : 'secondary'}
                        size="sm"
                        disabled={isBusy || Boolean(savingCategoryIds[cat.id])}
                        onClick={() =>
                          void handleUpdateCategory(cat, { is_store_visible: !cat.is_store_visible })
                        }
                      >
                        {cat.is_store_visible ? 'إخفاء القسم' : 'إظهار القسم'}
                      </Button>

                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        disabled={isBusy}
                        onClick={() => void handleBulkShowCategoryProducts(cat)}
                        className="text-xs font-bold"
                      >
                        <Sparkles strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5 ml-1" />
                        <span>إظهار كل منتجات القسم &laquo;{cat.name}&raquo; بالمتجر</span>
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      ) : (
        <div className="space-y-4">
          <Input
            type="text"
            placeholder="ابحث في منتجات المحل لتخصيص ظهورها وصورها ووصفها بالمتجر..."
            value={productSearch}
            onChange={(e) => setProductSearch(e.target.value)}
          />

          <div className="space-y-3">
            {products
              .filter((p) => {
                if (!productSearch.trim()) return true;
                const q = productSearch.toLowerCase();
                return p.name.toLowerCase().includes(q) || p.category.toLowerCase().includes(q);
              })
              .map((prod) => {
                const isLockedKeys = lockedCategoryNames.has(prod.category.trim().toLowerCase());
                const st: StoreProductSettingRow = productSettingsMap[prod.id] || {
                  product_id: prod.id,
                  is_visible: false,
                  is_featured: false,
                  is_best_seller: false,
                  store_description: '',
                  image_urls: [],
                  sort_order: 100,
                };

                return (
                  <Card key={prod.id} className={isLockedKeys ? 'opacity-65' : ''}>
                    <CardContent className="p-4 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <p className="font-bold text-sm text-ink-strong">{prod.name}</p>
                          <p className="text-xs text-ink-muted">
                            القسم: {prod.category} • السعر: {formatCurrency(prod.salePrice)} • الرصيد الحالي:{' '}
                            {prod.currentStock}
                          </p>
                        </div>

                        {isLockedKeys ? (
                          <Badge variant="danger">مقفول (ينتمي لقسم مفاتيح محظور)</Badge>
                        ) : (
                          <div className="flex items-center gap-3 flex-wrap text-xs font-bold">
                            <label className="flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={st.is_visible}
                                disabled={Boolean(savingProductIds[prod.id])}
                                onChange={(e) =>
                                  void handleSaveProductSetting(prod.id, {
                                    ...st,
                                    is_visible: e.target.checked,
                                  })
                                }
                                className="w-4 h-4 accent-flame"
                              />
                              <span>ظاهر بالمتجر</span>
                            </label>

                            <label className="flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={st.is_featured}
                                disabled={Boolean(savingProductIds[prod.id])}
                                onChange={(e) =>
                                  void handleSaveProductSetting(prod.id, {
                                    ...st,
                                    is_featured: e.target.checked,
                                  })
                                }
                                className="w-4 h-4 accent-flame"
                              />
                              <span>مميز</span>
                            </label>

                            <label className="flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={st.is_best_seller}
                                disabled={Boolean(savingProductIds[prod.id])}
                                onChange={(e) =>
                                  void handleSaveProductSetting(prod.id, {
                                    ...st,
                                    is_best_seller: e.target.checked,
                                  })
                                }
                                className="w-4 h-4 accent-flame"
                              />
                              <span>الأكثر مبيعاً</span>
                            </label>
                          </div>
                        )}
                      </div>

                      {!isLockedKeys && (
                        <>
                          <div className="flex flex-col sm:flex-row gap-2">
                            <input
                              type="text"
                              defaultValue={st.store_description}
                              placeholder="وصف نصي عادي للمنتج في المتجر (بدون وسوم HTML)..."
                              onBlur={(e) => {
                                if (e.target.value !== st.store_description) {
                                  void handleSaveProductSetting(prod.id, {
                                    ...st,
                                    store_description: e.target.value,
                                  });
                                }
                              }}
                              className="flex-1 h-9 px-3 rounded-xl border border-line bg-surface text-xs text-ink-strong"
                            />
                            <label className="inline-flex items-center justify-center gap-1.5 px-3 h-9 rounded-xl border border-line bg-surface-alt hover:bg-oatmeal/40 text-xs font-bold cursor-pointer shrink-0">
                              <Upload strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                              <span>رفع صورة</span>
                              <input
                                type="file"
                                accept="image/jpeg,image/png,image/webp"
                                className="hidden"
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  if (f) void handleUploadProductImage(prod.id, f);
                                  e.target.value = '';
                                }}
                              />
                            </label>
                          </div>

                          {st.image_urls.length > 0 && (
                            <div className="flex items-center gap-2 flex-wrap pt-1">
                              {st.image_urls.map((relUrl, idx) => (
                                <div
                                  key={relUrl}
                                  className="relative group w-16 h-16 rounded-xl overflow-hidden border border-line bg-surface-alt"
                                >
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img
                                    src={`${supabaseOrigin}${relUrl}`}
                                    alt={prod.name}
                                    className="w-full h-full object-cover"
                                  />
                                  <button
                                    type="button"
                                    title="إزالة الصورة"
                                    onClick={() => {
                                      const nextUrls = st.image_urls.filter((_, i) => i !== idx);
                                      void handleSaveProductSetting(prod.id, {
                                        ...st,
                                        image_urls: nextUrls,
                                      });
                                    }}
                                    className="absolute top-1 left-1 p-1 rounded-md bg-abyssal/80 text-palladian hover:text-danger-text"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </>
                      )}
                    </CardContent>
                  </Card>
                );
              })}
          </div>
        </div>
      )}
    </div>
  );
}

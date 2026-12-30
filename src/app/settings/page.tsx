'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Settings,
  Database,
  Download,
  Upload,
  RotateCcw,
  CheckCircle2,
  Key,
  AlertTriangle,
  RefreshCw,
  Sun,
  Moon,
  Clock,
  Users,
  Wallet,
  Plus,
  Edit,
  Trash2,
} from 'lucide-react';
import { useShop } from '@/lib/store/shop-store';
import {
  BUSINESS_TYPES,
  DEFAULT_BUSINESS_TYPE,
  getBusinessTypeLabel,
  type BusinessType,
} from '@/lib/business-types';
import { canDeactivateOwner, canDeleteOwner } from '@/lib/owners';
import { useTheme } from '@/components/layout/theme-provider';
import { Button } from '@/components/ui/button';
import { ShopLogo } from '@/components/ui/shop-logo';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { ICON_TOKENS } from '@/lib/design-tokens';
import { formatUserGreeting } from '@/lib/formatters';
import { triggerBlobDownload } from '@/lib/export-feedback';
import { getShopTodayDateKey } from '@/lib/timezone';
import { validateShopLogoFile } from '@/lib/shop-logo';

export default function SettingsPage() {
  const {
    shopId,
    shopName,
    shopAddress = '',
    shopLogoUrl = null,
    businessType = DEFAULT_BUSINESS_TYPE,
    updateBusinessType,
    shopTimezone,
    currentUserName,
    userEmail,
    userRole,
    isSupabaseConfigured,
    cloudStatus,
    cloudError,
    refreshFromCloud,
    exportDatabaseJSON,
    restoreDatabaseJSON,
    resetToSampleData,
    can,
    sessionTimeoutMinutes,
    updateSessionTimeout,
    closingVarianceThreshold,
    updateClosingVarianceThreshold,
    updateShopName,
    updateShopAddress,
    uploadShopLogo,
    removeShopLogo,
    shopOwners,
    ownerWithdrawals,
    addShopOwner,
    updateShopOwner,
    deleteShopOwner,
    shopWallets = [],
    addShopWallet,
    updateShopWallet,
    deactivateShopWallet,
  } = useShop();
  const { theme, setTheme } = useTheme();

  const [restoreStatus, setRestoreStatus] = useState<string | null>(null);
  const [isCheckingCloud, setIsCheckingCloud] = useState(false);
  const [cloudCheckResult, setCloudCheckResult] = useState<{
    ok: boolean;
    text: string;
    checkedAt: string;
  } | null>(null);
  const [shopNameInput, setShopNameInput] = useState(shopName);
  const [isSavingShopName, setIsSavingShopName] = useState(false);
  const [shopNameMsg, setShopNameMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [shopAddressInput, setShopAddressInput] = useState(shopAddress);
  const [isSavingShopAddress, setIsSavingShopAddress] = useState(false);
  const [shopAddressMsg, setShopAddressMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const [isUploadingLogo, setIsUploadingLogo] = useState(false);
  const [isRemovingLogo, setIsRemovingLogo] = useState(false);
  const [logoMsg, setLogoMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [businessTypeInput, setBusinessTypeInput] = useState<BusinessType>(businessType);
  const [isSavingBusinessType, setIsSavingBusinessType] = useState(false);
  const [businessTypeMsg, setBusinessTypeMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [timeoutInput, setTimeoutInput] = useState<number>(sessionTimeoutMinutes || 60);
  const [isSavingTimeout, setIsSavingTimeout] = useState(false);
  const [timeoutMsg, setTimeoutMsg] = useState<string | null>(null);
  const [varianceThresholdInput, setVarianceThresholdInput] = useState<string>(
    String(closingVarianceThreshold ?? 100)
  );
  const [isSavingThreshold, setIsSavingThreshold] = useState(false);
  const [thresholdMsg, setThresholdMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const canManageClosingThreshold =
    userRole === 'admin' || can('settings.manage') || can('closing.manage');

  useEffect(() => {
    setVarianceThresholdInput(String(closingVarianceThreshold ?? 100));
  }, [closingVarianceThreshold]);

  const handleSaveClosingThreshold = async () => {
    const parsed = parseFloat(varianceThresholdInput);
    if (!Number.isFinite(parsed) || parsed < 0) {
      setThresholdMsg({ ok: false, text: 'أدخل رقماً صحيحاً (0 أو أكثر) لحد الفارق.' });
      return;
    }
    setIsSavingThreshold(true);
    setThresholdMsg(null);
    const res = await updateClosingVarianceThreshold(parsed);
    setThresholdMsg({
      ok: res.ok,
      text: res.ok
        ? `تم حفظ حد فارق الإقفال اليومي (${parsed.toFixed(2)} ج.م) بنجاح.`
        : res.error || 'تعذر حفظ حد الفارق',
    });
    setIsSavingThreshold(false);
  };

  const [newOwnerNameInput, setNewOwnerNameInput] = useState('');
  const [isSavingOwner, setIsSavingOwner] = useState(false);
  const [editingOwnerId, setEditingOwnerId] = useState<string | null>(null);
  const [editingOwnerNameInput, setEditingOwnerNameInput] = useState('');
  const [ownerFeedback, setOwnerFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const canManageOwners =
    userRole === 'admin' || can('settings.manage') || can('withdrawals.create');

  const canManageWallets = can('settings.manage');
  const [newWalletNameInput, setNewWalletNameInput] = useState('');
  const [newWalletPhoneInput, setNewWalletPhoneInput] = useState('');
  const [isSavingWallet, setIsSavingWallet] = useState(false);
  const [editingWalletId, setEditingWalletId] = useState<string | null>(null);
  const [editingWalletNameInput, setEditingWalletNameInput] = useState('');
  const [walletFeedback, setWalletFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const walletNameInputRef = useRef<HTMLInputElement>(null);

  const handleAddWallet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWalletNameInput.trim()) {
      setWalletFeedback({ ok: false, text: 'يرجى إدخال اسم المحفظة.' });
      return;
    }
    setIsSavingWallet(true);
    setWalletFeedback(null);
    const res = await addShopWallet({
      name: newWalletNameInput,
      phone: newWalletPhoneInput || undefined,
    });
    setWalletFeedback({
      ok: res.ok,
      text: res.ok
        ? `تمت إضافة المحفظة "${newWalletNameInput.trim()}" بنجاح.`
        : res.error || 'تعذر إضافة المحفظة',
    });
    if (res.ok) {
      setNewWalletNameInput('');
      setNewWalletPhoneInput('');
    }
    setIsSavingWallet(false);
  };

  const handleSaveWalletEdit = async (walletId: string) => {
    if (!editingWalletNameInput.trim()) {
      setWalletFeedback({ ok: false, text: 'يرجى إدخال اسم المحفظة.' });
      return;
    }
    setIsSavingWallet(true);
    setWalletFeedback(null);
    const res = await updateShopWallet(walletId, { name: editingWalletNameInput });
    setWalletFeedback({
      ok: res.ok,
      text: res.ok ? 'تم تحديث اسم المحفظة بنجاح.' : res.error || 'تعذر تحديث بيانات المحفظة',
    });
    if (res.ok) {
      setEditingWalletId(null);
      setEditingWalletNameInput('');
    }
    setIsSavingWallet(false);
  };

  const handleToggleWalletActive = async (walletId: string, currentActive: boolean) => {
    setWalletFeedback(null);
    const res = currentActive
      ? await deactivateShopWallet(walletId)
      : await updateShopWallet(walletId, { isActive: true });
    setWalletFeedback({
      ok: res.ok,
      text: res.ok
        ? !currentActive
          ? 'تم تفعيل المحفظة بنجاح.'
          : 'تم إيقاف المحفظة بنجاح.'
        : res.error || 'تعذر تغيير حالة المحفظة',
    });
  };

  useEffect(() => {
    setShopNameInput(shopName);
  }, [shopName]);

  useEffect(() => {
    setShopAddressInput(shopAddress);
  }, [shopAddress]);

  const handleLogoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const validation = validateShopLogoFile(file);
    if (!validation.ok) {
      setLogoMsg({ ok: false, text: validation.error });
      return;
    }

    setIsUploadingLogo(true);
    setLogoMsg(null);
    const res = await uploadShopLogo(file);
    setLogoMsg({
      ok: res.ok,
      text: res.ok
        ? 'تم رفع لوجو المحل وتحديثه في جميع الشاشات والإيصالات بنجاح!'
        : res.error || 'تعذر رفع لوجو المحل.',
    });
    setIsUploadingLogo(false);
  };

  const handleRemoveLogo = async () => {
    setIsRemovingLogo(true);
    setLogoMsg(null);
    const res = await removeShopLogo();
    setLogoMsg({
      ok: res.ok,
      text: res.ok ? 'تمت إزالة لوجو المحل بنجاح.' : res.error || 'تعذر إزالة لوجو المحل.',
    });
    setIsRemovingLogo(false);
  };

  const handleSaveShopAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = shopAddressInput.trim();
    if (trimmed.length > 200) {
      setShopAddressMsg({
        ok: false,
        text: 'يجب ألا يتجاوز عنوان المحل 200 حرف.',
      });
      return;
    }
    if (trimmed === shopAddress.trim()) {
      setShopAddressMsg({
        ok: true,
        text: 'عنوان المحل مطابق للعنوان الحالي ولم يتغير.',
      });
      return;
    }
    setIsSavingShopAddress(true);
    setShopAddressMsg(null);
    const res = await updateShopAddress(trimmed);
    setShopAddressMsg({
      ok: res.ok,
      text: res.ok
        ? trimmed
          ? 'تم تحديث عنوان المحل بنجاح وسيظهر في الإيصالات!'
          : 'تم مسح عنوان المحل بنجاح ولن يظهر سطر فارغ في الإيصال.'
        : res.error || 'تعذر حفظ عنوان المحل',
    });
    setIsSavingShopAddress(false);
  };

  useEffect(() => {
    setBusinessTypeInput(businessType);
  }, [businessType]);

  const handleSaveBusinessType = async (e: React.FormEvent) => {
    e.preventDefault();
    if (businessTypeInput === businessType) {
      setBusinessTypeMsg({
        ok: true,
        text: `نوع النشاط مطابق للنوع الحالي (${getBusinessTypeLabel(businessType)}). اختر نوعاً مختلفاً لتعديله.`,
      });
      return;
    }
    setIsSavingBusinessType(true);
    setBusinessTypeMsg(null);
    const res = await updateBusinessType(businessTypeInput);
    setBusinessTypeMsg({
      ok: res.ok,
      text: res.ok
        ? `تم تحديث نوع النشاط إلى «${getBusinessTypeLabel(businessTypeInput)}» بنجاح!`
        : res.error || 'تعذر حفظ نوع النشاط',
    });
    setIsSavingBusinessType(false);
  };

  const handleSaveShopName = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = shopNameInput.trim();
    if (trimmed.length < 2 || trimmed.length > 80) {
      setShopNameMsg({
        ok: false,
        text: 'يجب أن يكون اسم المحل بين حرفين و 80 حرفاً.',
      });
      return;
    }
    if (trimmed === shopName.trim()) {
      setShopNameMsg({
        ok: true,
        text: 'اسم المحل مطابق للاسم الحالي ولم يتغير. أدخل اسماً مختلفاً لتعديله.',
      });
      return;
    }
    setIsSavingShopName(true);
    setShopNameMsg(null);
    const res = await updateShopName(trimmed);
    setShopNameMsg({
      ok: res.ok,
      text: res.ok ? 'تم تحديث اسم المحل بنجاح في جميع الشاشات والفواتير!' : res.error || 'تعذر حفظ اسم المحل',
    });
    setIsSavingShopName(false);
  };

  const handleSaveTimeout = async () => {
    setIsSavingTimeout(true);
    setTimeoutMsg(null);
    const res = await updateSessionTimeout(timeoutInput);
    setTimeoutMsg(res.ok ? 'تم تحديث مهلة إغلاق الجلسة بنجاح!' : res.error || 'تعذر تحديث المهلة');
    setIsSavingTimeout(false);
  };

  const handleAddOwner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newOwnerNameInput.trim()) {
      setOwnerFeedback({ ok: false, text: 'يرجى إدخال اسم المالك الجديد.' });
      return;
    }
    setIsSavingOwner(true);
    setOwnerFeedback(null);
    const res = await addShopOwner({ name: newOwnerNameInput });
    setOwnerFeedback({
      ok: res.ok,
      text: res.ok ? `تمت إضافة المالك "${newOwnerNameInput.trim()}" بنجاح.` : res.error || 'تعذر إضافة المالك',
    });
    if (res.ok) setNewOwnerNameInput('');
    setIsSavingOwner(false);
  };

  const handleSaveOwnerEdit = async (ownerId: string) => {
    if (!editingOwnerNameInput.trim()) {
      setOwnerFeedback({ ok: false, text: 'يرجى إدخال اسم المالك.' });
      return;
    }
    setIsSavingOwner(true);
    setOwnerFeedback(null);
    const res = await updateShopOwner(ownerId, { name: editingOwnerNameInput });
    setOwnerFeedback({
      ok: res.ok,
      text: res.ok ? 'تم تحديث اسم المالك بنجاح.' : res.error || 'تعذر تحديث بيانات المالك',
    });
    if (res.ok) {
      setEditingOwnerId(null);
      setEditingOwnerNameInput('');
    }
    setIsSavingOwner(false);
  };

  const handleToggleOwnerActive = async (ownerId: string, currentActive: boolean) => {
    setOwnerFeedback(null);
    const res = await updateShopOwner(ownerId, { isActive: !currentActive });
    setOwnerFeedback({
      ok: res.ok,
      text: res.ok
        ? !currentActive
          ? 'تم تفعيل المالك بنجاح.'
          : 'تم إيقاف تفعيل المالك بنجاح.'
        : res.error || 'تعذر تغيير حالة المالك',
    });
  };

  const handleDeleteOwner = async (ownerId: string, name: string) => {
    const confirmed =
      typeof window === 'undefined' ||
      window.confirm(`هل أنت متأكد من حذف المالك "${name}"؟`);
    if (!confirmed) return;
    setOwnerFeedback(null);
    const res = await deleteShopOwner(ownerId);
    setOwnerFeedback({
      ok: res.ok,
      text: res.ok ? `تم حذف المالك "${name}" بنجاح.` : res.error || 'تعذر حذف المالك',
    });
  };

  const [isDownloadingBackup, setIsDownloadingBackup] = useState(false);

  const handleDownloadBackup = async () => {
    setIsDownloadingBackup(true);
    try {
      let jsonStr: string;
      if (isSupabaseConfigured) {
        const res = await fetch('/api/settings/backup', { method: 'GET' });
        if (!res.ok) {
          const errJson = await res.json().catch(() => ({}));
          setRestoreStatus(errJson.error || 'تعذر تنزيل النسخة الاحتياطية الكاملة من الخادم.');
          return;
        }
        const fullPayload = await res.json();
        jsonStr = JSON.stringify(fullPayload, null, 2);
      } else {
        jsonStr = exportDatabaseJSON();
      }
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const filename = `نسخة_احتياطية_كاملة_${shopName.replace(/\s+/g, '_')}_${getShopTodayDateKey()}.json`;
      const dlRes = triggerBlobDownload(blob, filename, 'النسخة الاحتياطية');
      setRestoreStatus(dlRes.message);
    } finally {
      setIsDownloadingBackup(false);
    }
  };

  const handleRestoreBackup = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const content = event.target?.result as string;
      const success = restoreDatabaseJSON(content);
      if (success) {
        setRestoreStatus('تمت استعادة النسخة الاحتياطية وتحديث بيانات المحل بنجاح!');
      } else {
        setRestoreStatus('فشل في قراءة ملف النسخة الاحتياطية. يرجى التأكد من صحة الملف.');
      }
    };
    reader.readAsText(file);
  };

  const formatCheckTime = () => {
    try {
      return new Intl.DateTimeFormat('ar-EG', {
        timeZone: shopTimezone || 'Africa/Cairo',
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }).format(new Date());
    } catch {
      return new Date().toLocaleString('ar-EG');
    }
  };

  const handleCheckConnection = async () => {
    setIsCheckingCloud(true);
    setCloudCheckResult(null);
    try {
      const ok = await refreshFromCloud();
      const checkedAt = formatCheckTime();
      setCloudCheckResult(
        ok
          ? {
            ok: true,
            checkedAt,
            text: `تم فحص الاتصال بقاعدة البيانات بنجاح — الاتصال نشط (${shopName}).`,
          }
          : {
            ok: false,
            checkedAt,
            text:
              cloudError ||
              'تعذر التحقق من الاتصال بقاعدة البيانات السحابية. يرجى المحاولة مرة أخرى.',
          }
      );
    } catch (err: any) {
      const checkedAt = formatCheckTime();
      setCloudCheckResult({
        ok: false,
        checkedAt,
        text: err?.message || 'حدث خطأ أثناء فحص الاتصال بقاعدة البيانات.',
      });
    } finally {
      setIsCheckingCloud(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="pb-2 border-b border-line">
        <h1 className="text-xl sm:text-2xl font-black text-ink-strong flex items-center gap-2">
          <Settings strokeWidth={ICON_TOKENS.strokeWidth} className="w-6 h-6 text-truffle dark:text-flame" />
          <span>إعدادات المحل والنسخ الاحتياطي</span>
        </h1>
        <p className="text-xs text-ink-muted">
          {formatUserGreeting(currentUserName)} - إدارة بيانات المنشأة، مظهر النظام، حفظ نسخ الأمان الاحتياطية، وحالة الاتصال الفعلية
        </p>
      </div>

      {restoreStatus && (
        <div className="p-4 bg-success-bg border border-success-border rounded-2xl text-success text-sm font-bold flex items-center gap-2">
          <CheckCircle2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-success" />
          <span>{restoreStatus}</span>
        </div>
      )}

      {/* بيانات المحل والمالك */}
      <Card>
        <CardHeader>
          <CardTitle>بيانات المحل وهوية المالك</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="pb-4 border-b border-divider space-y-2.5">
            <div className="flex flex-wrap items-center gap-4">
              <ShopLogo logoUrl={shopLogoUrl} shopName={shopName} size={64} />
              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-3">
                  {can('settings.manage') && (
                    <>
                      <input
                        ref={logoInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={handleLogoFileChange}
                        aria-label="اختيار صورة لوجو المحل"
                        className="hidden"
                      />
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        isLoading={isUploadingLogo}
                        disabled={isUploadingLogo || isRemovingLogo}
                        onClick={() => logoInputRef.current?.click()}
                      >
                        {isUploadingLogo ? 'جاري الرفع...' : 'ارفع لوجو المحل'}
                      </Button>
                      {shopLogoUrl && (
                        <button
                          type="button"
                          disabled={isUploadingLogo || isRemovingLogo}
                          onClick={handleRemoveLogo}
                          className="text-xs font-bold text-danger-text hover:underline disabled:opacity-50"
                        >
                          {isRemovingLogo ? 'جاري الإزالة...' : 'شيل اللوجو'}
                        </button>
                      )}
                    </>
                  )}
                </div>
                <p className="text-[11px] text-ink-muted">صورة مربعة أفضل، وأقل من ٢ ميجا.</p>
              </div>
            </div>
            {logoMsg && (
              <div
                role={logoMsg.ok ? 'status' : 'alert'}
                className={`p-2.5 rounded-xl text-xs font-bold border flex items-center gap-2 ${
                  logoMsg.ok
                    ? 'bg-success-bg border-success-border text-success'
                    : 'bg-danger-bg border-danger-border text-danger-text'
                }`}
              >
                {logoMsg.ok ? (
                  <CheckCircle2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0" />
                )}
                <span>{logoMsg.text}</span>
              </div>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div className="sm:col-span-2">
              <span className="text-ink-muted block mb-1.5">اسم المحل:</span>
              {userRole === 'admin' ? (
                <form onSubmit={handleSaveShopName} noValidate className="space-y-2">
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={80}
                      value={shopNameInput}
                      onChange={(e) => setShopNameInput(e.target.value)}
                      placeholder="اسم المحل الرسمي"
                      className="flex-1 h-10 px-3.5 rounded-xl border border-line bg-surface text-ink-strong text-sm font-bold focus:outline-none focus:border-flame focus:ring-2 focus:ring-flame/25"
                    />
                    <Button type="submit" variant="primary" size="md" isLoading={isSavingShopName}>
                      حفظ اسم المحل
                    </Button>
                  </div>
                  {shopNameMsg && (
                    <div
                      role={shopNameMsg.ok ? 'status' : 'alert'}
                      className={`p-2.5 rounded-xl text-xs font-bold border flex items-center gap-2 ${shopNameMsg.ok
                        ? 'bg-success-bg border-success-border text-success'
                        : 'bg-danger-bg border-danger-border text-danger-text'
                        }`}
                    >
                      {shopNameMsg.ok ? (
                        <CheckCircle2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0" />
                      ) : (
                        <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0" />
                      )}
                      <span>{shopNameMsg.text}</span>
                    </div>
                  )}
                </form>
              ) : (
                <p className="font-bold text-base text-ink-strong">{shopName}</p>
              )}
            </div>
            <div className="sm:col-span-2">
              <span className="text-ink-muted block mb-1.5">عنوان المحل:</span>
              {userRole === 'admin' ? (
                <form onSubmit={handleSaveShopAddress} noValidate className="space-y-2">
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      maxLength={200}
                      value={shopAddressInput}
                      onChange={(e) => setShopAddressInput(e.target.value)}
                      placeholder="عنوان المحل (اختياري، يظهر أسفل اسم المحل في الإيصال)"
                      aria-label="عنوان المحل"
                      className="flex-1 h-10 px-3.5 rounded-xl border border-line bg-surface text-ink-strong text-sm font-bold focus:outline-none focus:border-flame focus:ring-2 focus:ring-flame/25"
                    />
                    <Button type="submit" variant="primary" size="md" isLoading={isSavingShopAddress}>
                      حفظ عنوان المحل
                    </Button>
                  </div>
                  {shopAddressMsg && (
                    <div
                      role={shopAddressMsg.ok ? 'status' : 'alert'}
                      className={`p-2.5 rounded-xl text-xs font-bold border flex items-center gap-2 ${shopAddressMsg.ok
                        ? 'bg-success-bg border-success-border text-success'
                        : 'bg-danger-bg border-danger-border text-danger-text'
                        }`}
                    >
                      {shopAddressMsg.ok ? (
                        <CheckCircle2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0" />
                      ) : (
                        <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0" />
                      )}
                      <span>{shopAddressMsg.text}</span>
                    </div>
                  )}
                </form>
              ) : (
                <p className="font-bold text-base text-ink-strong">{shopAddress || '—'}</p>
              )}
            </div>
            <div className="sm:col-span-2">
              <span className="text-ink-muted block mb-1.5">نوع النشاط:</span>
              {userRole === 'admin' ? (
                <form onSubmit={handleSaveBusinessType} noValidate className="space-y-2">
                  <div className="flex flex-col sm:flex-row gap-2">
                    <select
                      value={businessTypeInput}
                      onChange={(e) => setBusinessTypeInput(e.target.value as BusinessType)}
                      aria-label="نوع النشاط"
                      className="flex-1 h-10 px-3.5 rounded-xl border border-line bg-surface text-ink-strong text-sm font-bold focus:outline-none focus:border-flame focus:ring-2 focus:ring-flame/25"
                    >
                      {BUSINESS_TYPES.map((t) => (
                        <option key={t.key} value={t.key}>
                          {t.label} — {t.description}
                        </option>
                      ))}
                    </select>
                    <Button type="submit" variant="primary" size="md" isLoading={isSavingBusinessType}>
                      حفظ نوع النشاط
                    </Button>
                  </div>
                  <p className="text-[11px] text-ink-muted">
                    نوع النشاط بيحدد الميزات اللي بتظهر في الداشبورد. التجهيزات للمطاعم.
                  </p>
                  {businessTypeMsg && (
                    <div
                      role={businessTypeMsg.ok ? 'status' : 'alert'}
                      className={`p-2.5 rounded-xl text-xs font-bold border flex items-center gap-2 ${businessTypeMsg.ok
                        ? 'bg-success-bg border-success-border text-success'
                        : 'bg-danger-bg border-danger-border text-danger-text'
                        }`}
                    >
                      {businessTypeMsg.ok ? (
                        <CheckCircle2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0" />
                      ) : (
                        <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0" />
                      )}
                      <span>{businessTypeMsg.text}</span>
                    </div>
                  )}
                </form>
              ) : (
                <p className="font-bold text-base text-ink-strong">{getBusinessTypeLabel(businessType)}</p>
              )}
            </div>
            <div>
              <span className="text-ink-muted block mb-1">المستخدم الحالي:</span>
              <p className="font-bold text-base text-ink-strong">
                {(currentUserName || '').trim() || 'المستخدم'} {userEmail ? `(${userEmail})` : ''}
              </p>
            </div>
            <div>
              <span className="text-ink-muted block mb-1">العملة الأساسية:</span>
              <p className="font-bold text-base text-ink-strong">الجنيه المصري (EGP / ج.م)</p>
            </div>
            <div>
              <span className="text-ink-muted block mb-1">معرف المتجر (Shop ID):</span>
              <p className="font-mono text-xs text-ink" dir="ltr">
                {shopId || 'وضع محلي (بدون معرف سحابي)'}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* إدارة ملاك المحل */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Users strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-truffle dark:text-flame" />
            <span>الملاك</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-xs text-ink-muted leading-relaxed">
            أضف وأدر ملاك المحل لتسجيل مسحوبات كل مالك بشكل مستقل مع الإبقاء دائماً على مالك نشط واحد على الأقل.
          </p>

          {ownerFeedback && (
            <div
              role={ownerFeedback.ok ? 'status' : 'alert'}
              className={`p-3 rounded-xl text-xs font-bold border flex items-center gap-2 ${ownerFeedback.ok
                ? 'bg-success-bg border-success-border text-success'
                : 'bg-danger-bg border-danger-border text-danger-text'
                }`}
            >
              {ownerFeedback.ok ? (
                <CheckCircle2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0" />
              ) : (
                <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0" />
              )}
              <span>{ownerFeedback.text}</span>
            </div>
          )}

          {canManageOwners && (
            <form onSubmit={handleAddOwner} noValidate className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={newOwnerNameInput}
                onChange={(e) => setNewOwnerNameInput(e.target.value)}
                placeholder="اسم المالك الجديد..."
                aria-label="اسم المالك الجديد"
                className="flex-1 h-10 px-3.5 rounded-xl border border-line bg-surface text-ink-strong placeholder:text-ink-muted text-xs sm:text-sm font-bold focus:outline-none focus:border-flame"
              />
              <Button type="submit" variant="primary" size="md" isLoading={isSavingOwner} className="gap-1.5">
                <Plus strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                <span>إضافة مالك</span>
              </Button>
            </form>
          )}

          <div className="divide-y divide-divider border border-line rounded-xl overflow-hidden">
            {shopOwners.length === 0 ? (
              <div className="p-6 text-center text-xs text-ink-muted">لا يوجد ملاك مسجلون حالياً.</div>
            ) : (
              shopOwners.map((owner) => {
                const withdrawalCount = ownerWithdrawals.filter(
                  (w) => !w.deletedAt && w.ownerId === owner.id
                ).length;
                const deactivateCheck = canDeactivateOwner(shopOwners, owner.id);
                const deleteCheck = canDeleteOwner(shopOwners, ownerWithdrawals, owner.id);
                const isEditing = editingOwnerId === owner.id;

                return (
                  <div
                    key={owner.id}
                    className="p-3 sm:p-3.5 bg-surface flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-2.5 flex-1 min-w-0">
                      {isEditing ? (
                        <div className="flex items-center gap-2 flex-1">
                          <input
                            type="text"
                            value={editingOwnerNameInput}
                            onChange={(e) => setEditingOwnerNameInput(e.target.value)}
                            aria-label={`تعديل اسم ${owner.name}`}
                            className="flex-1 h-9 px-3 rounded-lg border border-flame bg-surface text-ink-strong text-xs font-bold focus:outline-none"
                          />
                          <Button
                            type="button"
                            variant="primary"
                            size="sm"
                            isLoading={isSavingOwner}
                            onClick={() => void handleSaveOwnerEdit(owner.id)}
                          >
                            حفظ
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setEditingOwnerId(null);
                              setEditingOwnerNameInput('');
                            }}
                          >
                            إلغاء
                          </Button>
                        </div>
                      ) : (
                        <>
                          <span className="font-bold text-sm text-ink-strong truncate">{owner.name}</span>
                          <Badge variant={owner.isActive ? 'success' : 'default'}>
                            {owner.isActive ? 'نشط' : 'موقوف'}
                          </Badge>
                          <span className="text-[11px] text-ink-muted font-mono">
                            ({withdrawalCount} سحب)
                          </span>
                        </>
                      )}
                    </div>

                    {canManageOwners && !isEditing && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setEditingOwnerId(owner.id);
                            setEditingOwnerNameInput(owner.name);
                            setOwnerFeedback(null);
                          }}
                          className="text-xs gap-1"
                        >
                          <Edit strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                          <span>تعديل</span>
                        </Button>

                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={owner.isActive && !deactivateCheck.allowed}
                          title={
                            owner.isActive && !deactivateCheck.allowed
                              ? deactivateCheck.error
                              : owner.isActive
                                ? 'إيقاف تفعيل المالك'
                                : 'تفعيل المالك'
                          }
                          onClick={() => void handleToggleOwnerActive(owner.id, owner.isActive)}
                          className="text-xs"
                        >
                          {owner.isActive ? 'إيقاف' : 'تفعيل'}
                        </Button>

                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={!deleteCheck.allowed}
                          title={!deleteCheck.allowed ? deleteCheck.error : 'حذف المالك'}
                          onClick={() => void handleDeleteOwner(owner.id, owner.name)}
                          className="text-xs text-danger-text disabled:opacity-40"
                        >
                          <Trash2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                          <span>حذف</span>
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </CardContent>
      </Card>

      {/* إدارة المحافظ الإلكترونية للمحل */}
      {canManageWallets && (
        <Card data-wallets-card="true">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Wallet strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-truffle dark:text-flame" />
              <span>المحافظ الإلكترونية</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-xs text-ink-muted leading-relaxed">
              أضف محافظ المحل (فودافون كاش، اتصالات كاش، أورنج كاش…) واختار المحفظة اللي استلمت المبلغ وقت البيع أو التحصيل.
            </p>

            {walletFeedback && (
              <div
                role={walletFeedback.ok ? 'status' : 'alert'}
                className={`p-3 rounded-xl text-xs font-bold border flex items-center gap-2 ${
                  walletFeedback.ok
                    ? 'bg-success-bg border-success-border text-success'
                    : 'bg-danger-bg border-danger-border text-danger-text'
                }`}
              >
                {walletFeedback.ok ? (
                  <CheckCircle2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0" />
                )}
                <span>{walletFeedback.text}</span>
              </div>
            )}

            <form onSubmit={handleAddWallet} noValidate className="space-y-2.5">
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  ref={walletNameInputRef}
                  type="text"
                  value={newWalletNameInput}
                  onChange={(e) => setNewWalletNameInput(e.target.value)}
                  placeholder="اسم المحفظة (مثال: فودافون كاش)..."
                  aria-label="اسم المحفظة الجديدة"
                  className="flex-1 h-10 px-3.5 rounded-xl border border-line bg-surface text-ink-strong placeholder:text-ink-muted text-xs sm:text-sm font-bold focus:outline-none focus:border-flame"
                />
                <input
                  type="tel"
                  dir="ltr"
                  value={newWalletPhoneInput}
                  onChange={(e) => setNewWalletPhoneInput(e.target.value)}
                  placeholder="رقم المحفظة (اختياري)"
                  aria-label="رقم المحفظة (اختياري)"
                  className="sm:w-48 h-10 px-3.5 rounded-xl border border-line bg-surface text-ink-strong placeholder:text-ink-muted text-xs font-mono focus:outline-none focus:border-flame"
                />
                <Button type="submit" variant="primary" size="md" isLoading={isSavingWallet} className="gap-1.5 shrink-0">
                  <Plus strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                  <span>إضافة محفظة</span>
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {['فودافون كاش', 'اتصالات كاش', 'أورنج كاش'].map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => {
                      setNewWalletNameInput(suggestion);
                      walletNameInputRef.current?.focus();
                    }}
                    className="px-3 py-1 rounded-pill text-xs font-bold border border-line bg-surface-alt text-ink hover:border-flame hover:text-ink-strong transition-colors"
                  >
                    {suggestion}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    setNewWalletNameInput('');
                    walletNameInputRef.current?.focus();
                  }}
                  className="px-3 py-1 rounded-pill text-xs font-bold border border-dashed border-line bg-surface text-ink-muted hover:border-flame hover:text-ink-strong transition-colors"
                >
                  + محفظة تانية
                </button>
              </div>
            </form>

            <div className="divide-y divide-divider border border-line rounded-xl overflow-hidden">
              {shopWallets.length === 0 ? (
                <div className="p-6 text-center text-xs text-ink-muted">
                  لا توجد محافظ إلكترونية مسجلة حالياً.
                </div>
              ) : (
                shopWallets.map((wallet) => {
                  const isEditing = editingWalletId === wallet.id;
                  return (
                    <div
                      key={wallet.id}
                      className="p-3 sm:p-3.5 bg-surface flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-2.5 flex-1 min-w-0">
                        {isEditing ? (
                          <div className="flex items-center gap-2 flex-1">
                            <input
                              type="text"
                              value={editingWalletNameInput}
                              onChange={(e) => setEditingWalletNameInput(e.target.value)}
                              aria-label={`تعديل اسم ${wallet.name}`}
                              className="flex-1 h-9 px-3 rounded-lg border border-flame bg-surface text-ink-strong text-xs font-bold focus:outline-none"
                            />
                            <Button
                              type="button"
                              variant="primary"
                              size="sm"
                              isLoading={isSavingWallet}
                              onClick={() => void handleSaveWalletEdit(wallet.id)}
                            >
                              حفظ
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setEditingWalletId(null);
                                setEditingWalletNameInput('');
                              }}
                            >
                              إلغاء
                            </Button>
                          </div>
                        ) : (
                          <>
                            <span className="font-bold text-sm text-ink-strong truncate">
                              {wallet.name}
                            </span>
                            {wallet.phone && (
                              <span className="font-mono text-xs text-ink-muted" dir="ltr">
                                {wallet.phone}
                              </span>
                            )}
                            {!wallet.isActive && <Badge variant="default">موقوفة</Badge>}
                          </>
                        )}
                      </div>

                      {!isEditing && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setEditingWalletId(wallet.id);
                              setEditingWalletNameInput(wallet.name);
                              setWalletFeedback(null);
                            }}
                            className="text-xs gap-1"
                          >
                            <Edit strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                            <span>تعديل الاسم</span>
                          </Button>

                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => void handleToggleWalletActive(wallet.id, wallet.isActive)}
                            className="text-xs"
                          >
                            {wallet.isActive ? 'إيقاف' : 'تفعيل'}
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* مظهر الواجهة (الوضع الفاتح / الوضع الداكن) */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            {theme === 'dark' ? (
              <Moon strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-flame" />
            ) : (
              <Sun strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-truffle" />
            )}
            <span>مظهر النظام وألوان العرض</span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setTheme('light')}
              className={`p-4 rounded-2xl border text-right transition-colors flex items-center justify-between ${theme === 'light'
                ? 'bg-flame/20 border-flame text-ink-strong font-bold'
                : 'bg-surface-alt border-line text-ink hover:bg-oatmeal/50'
                }`}
            >
              <div className="flex items-center gap-3">
                <Sun strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-truffle dark:text-flame" />
                <div>
                  <p className="text-sm font-bold text-ink-strong">الوضع الفاتح (Palladian)</p>
                  <p className="text-xs text-ink-muted">خلفية دافئة مريحة للعين للاستخدام النهاري</p>
                </div>
              </div>
              {theme === 'light' && <Badge variant="accent">مفعل</Badge>}
            </button>

            <button
              type="button"
              onClick={() => setTheme('dark')}
              className={`p-4 rounded-2xl border text-right transition-colors flex items-center justify-between ${theme === 'dark'
                ? 'bg-flame/20 border-flame text-ink-strong font-bold'
                : 'bg-surface-alt border-line text-ink hover:bg-oatmeal/50'
                }`}
            >
              <div className="flex items-center gap-3">
                <Moon strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-fantastic dark:text-flame" />
                <div>
                  <p className="text-sm font-bold text-ink-strong">الوضع الداكن (Abyssal Blue)</p>
                  <p className="text-xs text-ink-muted">تباين عالٍ مريح للإضاءة الخافتة والمساء</p>
                </div>
              </div>
              {theme === 'dark' && <Badge variant="accent">مفعل</Badge>}
            </button>
          </div>
        </CardContent>
      </Card>

      {/* حالة الاتصال الفعلية بقاعدة بيانات Supabase */}
      <Card className={cloudStatus === 'error' ? 'border-danger-border' : ''}>
        <CardHeader>
          <CardTitle className="flex items-center justify-between w-full">
            <span className="flex items-center gap-2">
              <Key
                strokeWidth={ICON_TOKENS.strokeWidth}
                className={`w-5 h-5 ${cloudStatus === 'connected'
                  ? 'text-success'
                  : cloudStatus === 'error'
                    ? 'text-danger-text'
                    : 'text-ink-muted'
                  }`}
              />
              <span>حالة تكامل Supabase السحابي</span>
            </span>
            {isSupabaseConfigured && (
              <Button
                variant="outline"
                size="sm"
                onClick={handleCheckConnection}
                isLoading={isCheckingCloud}
                className="gap-1.5 text-xs"
              >
                <RefreshCw strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                <span>فحص الاتصال الآن</span>
              </Button>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div
            className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl border ${cloudStatus === 'connected'
              ? 'bg-success-bg border-success-border'
              : cloudStatus === 'error'
                ? 'bg-danger-bg border-danger-border'
                : 'bg-surface-alt border-line'
              }`}
          >
            <div>
              <p className="text-xs font-bold text-ink-strong">حالة الاتصال الفعلية بقاعدة البيانات:</p>
              <p
                className={`text-[11px] mt-0.5 ${cloudStatus === 'error' ? 'text-danger-text font-semibold' : 'text-ink-muted'
                  }`}
              >
                {cloudStatus === 'connected'
                  ? `متصل سحابيًا بنجاح وتم التحقق من قراءة جداول المتجر (${shopName})`
                  : cloudStatus === 'error'
                    ? cloudError || 'فشلت القراءة من قاعدة البيانات (تأكد من صلاحيات GRANT و RLS وربط الحساب بمتجر)'
                    : 'يعمل التطبيق حاليًا في وضع التخزين المحلي (لم يتم إعداد مفاتيح Supabase)'}
              </p>
            </div>
            <Badge
              variant={
                cloudStatus === 'connected'
                  ? 'success'
                  : cloudStatus === 'error'
                    ? 'danger'
                    : 'default'
              }
              className="shrink-0"
            >
              {cloudStatus === 'connected'
                ? 'متصل ومفعل'
                : cloudStatus === 'error'
                  ? 'فشل الاتصال بالبيانات'
                  : 'تخزين محلي نشط'}
            </Badge>
          </div>

          {cloudCheckResult && (
            <div
              role={cloudCheckResult.ok ? 'status' : 'alert'}
              className={`p-3 rounded-xl border text-xs font-bold flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${cloudCheckResult.ok
                ? 'bg-success-bg border-success-border text-success'
                : 'bg-danger-bg border-danger-border text-danger-text'
                }`}
            >
              <span className="flex items-center gap-2">
                {cloudCheckResult.ok ? (
                  <CheckCircle2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0" />
                )}
                <span>{cloudCheckResult.text}</span>
              </span>
              <span className="text-[11px] font-mono opacity-90 shrink-0">
                آخر فحص: {cloudCheckResult.checkedAt}
              </span>
            </div>
          )}

          {cloudStatus === 'error' && (
            <div className="p-3 bg-warning-bg border border-warning-border rounded-xl text-xs text-warning flex items-start gap-2">
              <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-warning shrink-0 mt-0.5" />
              <span>
                يرجى تشغيل ملف الميجريشن <code className="font-mono font-bold">20261125_000005_fix_grants_rls_and_returns.sql</code> في Supabase SQL Editor لمنح صلاحيات الجداول لدور <code className="font-mono">authenticated</code> وتصحيح سياسات RLS.
              </span>
            </div>
          )}

          <p className="text-[11px] text-ink-muted">
            ملفات التهجرة SQL موجودة في مجلد <code className="font-mono bg-surface-alt border border-line px-1 py-0.5 rounded">supabase/migrations</code> لتشغيلها مباشرة في لوحة Supabase الخاصة بك.
          </p>
        </CardContent>
      </Card>

      {/* أمان الجلسة ومهلة عدم النشاط */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-warning" />
            <span>إعدادات الإقفال اليومي وحد الفارق</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-ink-muted leading-relaxed">
            عند تجاوز الفارق بين النقدية المعدودة والمتوقعة (سواء كان عجزاً أو زيادة) هذا الحد، يفرض النظام تأكيداً صريحاً وكتابة سبب الفارق قبل اعتماد الإقفال اليومي.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <label className="text-xs font-bold text-ink">
                حد الفارق الإلزامي للتأكيد والسبب (ج.م):
              </label>
              <input
                type="number"
                min="0"
                step="1"
                disabled={!canManageClosingThreshold}
                value={varianceThresholdInput}
                onChange={(e) => setVarianceThresholdInput(e.target.value)}
                className="w-32 h-10 px-3 text-sm font-mono font-bold border border-line rounded-xl bg-surface text-ink-strong focus:outline-none focus:border-flame disabled:opacity-60"
              />
            </div>
            {canManageClosingThreshold && (
              <Button
                type="button"
                variant="primary"
                size="md"
                isLoading={isSavingThreshold}
                onClick={handleSaveClosingThreshold}
              >
                حفظ حد الفارق
              </Button>
            )}
          </div>
          {thresholdMsg && (
            <p className={`text-xs font-bold ${thresholdMsg.ok ? 'text-success' : 'text-danger-text'}`}>
              {thresholdMsg.text}
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Clock strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-truffle dark:text-flame" />
            <span>أمان الجلسة والتسجيل التلقائي (Session Timeout)</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-ink-muted leading-relaxed">
            يتم تسجيل خروج المستخدم تلقائياً عند ترك النظام دون حركة أو نشاط لمدة تتجاوز المهلة المحددة لحماية بيانات المحل.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={timeoutInput}
              disabled={!can('settings.manage')}
              onChange={(e) => setTimeoutInput(parseInt(e.target.value, 10) || 60)}
              className="h-10 px-3 text-sm border border-line rounded-xl bg-surface text-ink-strong font-bold focus:outline-none focus:border-flame disabled:opacity-60"
            >
              <option value={15}>15 دقيقة</option>
              <option value={30}>30 دقيقة</option>
              <option value={60}>ساعة واحدة (60 دقيقة)</option>
              <option value={120}>ساعتان (120 دقيقة)</option>
              <option value={240}>4 ساعات</option>
              <option value={480}>8 ساعات (وردية كاملة)</option>
            </select>
            {can('settings.manage') && (
              <Button
                variant="primary"
                size="md"
                isLoading={isSavingTimeout}
                onClick={() => void handleSaveTimeout()}
              >
                حفظ مهلة الجلسة
              </Button>
            )}
          </div>
          {timeoutMsg && (
            <p className="text-xs font-bold text-success">{timeoutMsg}</p>
          )}
        </CardContent>
      </Card>

      {/* إدارة النسخ الاحتياطي الكامل وقواعد البيانات */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Database strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-truffle dark:text-flame" />
            <span>النسخ الاحتياطي الكامل لقاعدة البيانات</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-xs text-ink-muted leading-relaxed">
            يمكنك تنزيل نسخة احتياطية بجميع الأصناف، الفواتير، ديون العملاء، الموردين، وجلسات الدرج في أي وقت، واستعادتها لحماية تجارتك.
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            {can('export.data') && (
              <Button
                variant="primary"
                size="lg"
                onClick={handleDownloadBackup}
                isLoading={isDownloadingBackup}
                className="gap-2"
              >
                <Download strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                <span>تنزيل نسخة احتياطية كاملة (JSON)</span>
              </Button>
            )}

            {!isSupabaseConfigured && can('settings.manage') && (
              <>
                <input
                  type="file"
                  id="restore-file"
                  accept=".json"
                  onChange={handleRestoreBackup}
                  className="hidden"
                />
                <label htmlFor="restore-file">
                  <span className="inline-flex items-center justify-center h-12 px-6 rounded-xl border border-line bg-surface hover:bg-surface-alt text-ink font-semibold text-sm cursor-pointer transition-colors gap-2">
                    <Upload strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                    <span>استعادة من ملف نسخة احتياطية</span>
                  </span>
                </label>

                <Button
                  variant="outline"
                  size="lg"
                  onClick={() => {
                    if (confirm('هل أنت متأكد من إعادة تعيين البيانات للوضع النموذجي الافتراضي؟')) {
                      resetToSampleData();
                    }
                  }}
                  className="text-danger-text border-danger-border hover:bg-danger-bg mr-auto"
                >
                  <RotateCcw strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
                  <span>إعادة ضبط البيانات النموذجية</span>
                </Button>
              </>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

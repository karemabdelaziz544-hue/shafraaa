'use client';

import React, { useState } from 'react';
import { Printer, X, CheckCircle2 } from 'lucide-react';
import { SaleInvoice, useShop } from '@/lib/store/shop-store';
import { formatCurrency, formatArabicDateTime } from '@/lib/formatters';
import { Button } from '@/components/ui/button';
import { ICON_TOKENS, PALETTE } from '@/lib/design-tokens';

interface InvoicePrintViewProps {
  invoice: SaleInvoice;
  onClose: () => void;
  showSuccessBanner?: boolean;
}

export function InvoicePrintView({ invoice, onClose, showSuccessBanner = false }: InvoicePrintViewProps) {
  const {
    shopName,
    shopAddress = '',
    shopLogoUrl = null,
    customerPayments = [],
    invoicePayments = [],
    deliveryOrders = [],
  } = useShop();
  const [logoFailedUrl, setLogoFailedUrl] = useState<string | null>(null);
  const trimmedLogoUrl = (shopLogoUrl || '').trim();
  const showLogo = Boolean(trimmedLogoUrl && logoFailedUrl !== trimmedLogoUrl);
  const deliveryOrder = deliveryOrders.find((d) => d.invoiceId === invoice.id);
  const trimmedAddress = shopAddress.trim();
  const isPending = invoice.paymentMethod === 'pending';
  const displayPaidAmount = isPending
    ? Number(Math.max(0, invoice.totalAmount - invoice.remainingAmount).toFixed(2))
    : invoice.paidAmount;
  const collectedInvoicePayment =
    isPending && invoice.remainingAmount <= 0
      ? invoicePayments.find((ip) => ip.invoiceId === invoice.id)
      : undefined;
  const collectedPayment =
    isPending && invoice.remainingAmount <= 0 && !collectedInvoicePayment
      ? customerPayments.find((cp) => cp.referenceId === invoice.id)
      : undefined;
  const resolvedCollectMethod =
    collectedInvoicePayment?.method ?? collectedPayment?.paymentMethod;
  const collectedMethodLabel =
    resolvedCollectMethod === 'cash'
      ? 'كاش'
      : resolvedCollectMethod === 'wallet'
      ? 'محفظة'
      : resolvedCollectMethod === 'instapay'
      ? 'إنستاباي'
      : resolvedCollectMethod === 'card'
      ? 'فيزا'
      : 'محصّلة';
  const paymentLabel = isPending
    ? invoice.remainingAmount > 0
      ? 'طريقة السداد: معلقة (دفع عند التسليم)'
      : `طريقة السداد: ${collectedMethodLabel}`
    : `الدفع: ${
        invoice.paymentMethod === 'cash'
          ? 'كاش'
          : invoice.paymentMethod === 'wallet'
          ? 'محفظة'
          : invoice.paymentMethod === 'instapay'
          ? 'إنستاباي'
          : 'آجل'
      }`;

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-abyssal/65 backdrop-blur-sm">
      <div className="bg-surface text-ink rounded-2xl border border-line shadow-elevated max-w-md w-full p-5 space-y-3 max-h-[92vh] overflow-y-auto">
        {showSuccessBanner && (
          <div className="p-2.5 rounded-xl bg-success-bg border border-success-border text-success text-xs font-bold flex items-center gap-2 no-print">
            <CheckCircle2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-success shrink-0" />
            <span>تم حفظ الفاتورة وتحديث المخزون والدرج بنجاح!</span>
          </div>
        )}

        {/* أزرار التحكم العلوية (لا تظهر عند الطباعة) */}
        <div className="flex items-center justify-between no-print border-b border-divider pb-3">
          <Button type="button" variant="primary" size="md" onClick={handlePrint} className="gap-2">
            <Printer strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
            <span>طباعة إيصال العميل</span>
          </Button>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق الإيصال"
            className="p-2 text-ink-muted hover:text-ink-strong rounded-full hover:bg-oatmeal/45 transition-colors"
          >
            <X strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5" />
          </button>
        </div>

        {/* تصميم الإيصال الحراري 80mm المعزول للطباعة */}
        <div
          id="printable-receipt"
          className="font-mono text-ink-strong text-sm space-y-2.5 p-4 border border-dashed border-line rounded-xl bg-palladian/55 dark:bg-surface-alt"
        >
          <div className="text-center space-y-1 border-b border-dashed border-line pb-2">
            {showLogo && (
              <div className="flex justify-center pb-1">
                <img
                  src={trimmedLogoUrl}
                  alt={`لوجو ${shopName}`}
                  onError={() => setLogoFailedUrl(trimmedLogoUrl)}
                  className="w-10 h-10 rounded-lg object-contain"
                />
              </div>
            )}
            <h2 className="text-lg font-black text-ink-strong">{shopName}</h2>
            {trimmedAddress ? (
              <p className="text-xs text-ink">{trimmedAddress}</p>
            ) : null}
            <p className="text-[11px] text-ink-muted">{formatArabicDateTime(invoice.createdAt)}</p>
            <p className="text-sm font-black text-ink-strong" dir="ltr">
              #{invoice.invoiceNumber}
            </p>
          </div>

          {deliveryOrder && (
            <div className="border-t border-b border-dashed border-line py-2 space-y-1 text-xs">
              <p className="font-black text-ink-strong">بيانات التوصيل</p>
              <p className="font-bold text-ink-strong">{deliveryOrder.customerName}</p>
              <p className="font-mono font-bold text-ink-strong" dir="ltr">
                {deliveryOrder.customerPhone}
              </p>
              <p className="text-ink break-words">{deliveryOrder.customerAddress}</p>
              {deliveryOrder.notes && (
                <p className="text-ink break-words">
                  ملاحظات التوصيل: {deliveryOrder.notes}
                </p>
              )}
            </div>
          )}

          <div className="flex justify-between text-xs font-semibold border-b border-dashed border-line pb-1">
            <span>العميل: {invoice.customerName}</span>
            <span>{paymentLabel}</span>
          </div>

          {/* جدول البنود */}
          <table className="w-full text-right text-xs">
            <thead>
              <tr className="border-b border-dashed border-line text-ink-muted">
                <th className="py-1">الصنف</th>
                <th className="text-center py-1">الكمية</th>
                <th className="text-center py-1">السعر</th>
                <th className="text-left py-1">الإجمالي</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-dashed divide-line/60">
              {invoice.items.map((item, idx) => (
                <tr key={idx} className="py-1">
                  <td className="py-1 break-words">
                    <span className="block break-words">{item.productName}</span>
                    {item.preparationName && (
                      <span className="block text-[10px] text-ink-muted break-words">
                        التجهيز: {item.preparationName}
                      </span>
                    )}
                  </td>
                  <td className="text-center py-1">{item.quantity}</td>
                  <td className="text-center py-1">{item.unitPrice}</td>
                  <td className="text-left py-1 font-bold">{formatCurrency(item.lineTotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {/* الحسابات الإجمالية */}
          <div className="border-t border-dashed border-line pt-2 space-y-1 text-xs">
            <div className="flex justify-between">
              <span>المجموع الفرعي:</span>
              <span>{formatCurrency(invoice.subtotal)}</span>
            </div>
            {invoice.discount > 0 && (
              <div className="flex justify-between text-danger-text font-bold">
                <span>الخصم:</span>
                <span>-{formatCurrency(invoice.discount)}</span>
              </div>
            )}
            <div className="flex justify-between text-base font-black border-t border-b border-ink-strong py-1">
              <span>الإجمالي المطلوب:</span>
              <span>{formatCurrency(invoice.totalAmount)}</span>
            </div>
            <div className="flex justify-between text-[13px] font-black text-success">
              <span>المدفوع:</span>
              <span>{formatCurrency(displayPaidAmount)}</span>
            </div>
            {invoice.remainingAmount > 0 && (
              <div className="flex justify-between text-[13px] font-black text-danger-text">
                <span>{isPending ? 'المتبقي (عند التسليم):' : 'المتبقي (آجل على العميل):'}</span>
                <span>{formatCurrency(invoice.remainingAmount)}</span>
              </div>
            )}
          </div>

          <div className="text-center text-[11px] text-ink-muted pt-2 border-t border-dashed border-line">
            <p>شكرًا لتعاملكم مع {shopName}!</p>
          </div>
        </div>
      </div>

      <style jsx global>{`
        @media print {
          body * {
            visibility: hidden !important;
          }
          #printable-receipt,
          #printable-receipt * {
            visibility: visible !important;
          }
          #printable-receipt {
            position: fixed !important;
            top: 0 !important;
            left: 0 !important;
            right: 0 !important;
            width: 80mm !important;
            margin: 0 auto !important;
            padding: 4mm !important;
            border: none !important;
            background: var(--bg-card) !important;
            color: ${PALETTE.abyssal} !important;
            box-shadow: none !important;
            font-size: 11pt !important;
            line-height: 1.5 !important;
            page-break-inside: avoid !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          #printable-receipt .text-\\[10px\\] {
            font-size: 9.5pt !important;
          }
          #printable-receipt .text-\\[11px\\] {
            font-size: 10pt !important;
          }
          #printable-receipt .text-xs {
            font-size: 11pt !important;
          }
          #printable-receipt .text-sm {
            font-size: 12pt !important;
          }
          #printable-receipt .text-base {
            font-size: 13.5pt !important;
          }
          #printable-receipt .text-lg {
            font-size: 15pt !important;
          }
        }
      `}</style>
    </div>
  );
}

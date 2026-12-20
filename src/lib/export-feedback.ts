/**
 * أدوات موحدة لتأكيد تنزيل الملفات وتصدير الإكسيل وفتح نافذة الطباعة مع رسائل واضحة للمستخدم.
 */

export interface ExportFeedbackResult {
  ok: boolean;
  message: string;
  filename?: string;
}

const XLSX_MIME =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export function triggerBlobDownload(
  blob: Blob,
  filename: string,
  label?: string
): ExportFeedbackResult {
  try {
    if (!blob || blob.size <= 0) {
      return {
        ok: false,
        message: label
          ? `تعذر تحميل ${label}: الملف فارغ.`
          : `تعذر تحميل الملف "${filename}": الملف فارغ.`,
      };
    }

    if (
      typeof document === 'undefined' ||
      typeof URL === 'undefined' ||
      typeof URL.createObjectURL !== 'function'
    ) {
      return {
        ok: false,
        message: 'متصفحك لا يدعم تنزيل الملفات مباشرة.',
      };
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    if (a.style) {
      a.style.display = 'none';
    }
    if (document.body && typeof document.body.appendChild === 'function') {
      document.body.appendChild(a);
    }
    a.click();
    if (document.body && typeof document.body.removeChild === 'function' && a.parentNode === document.body) {
      document.body.removeChild(a);
    }
    if (typeof setTimeout === 'function' && typeof URL.revokeObjectURL === 'function') {
      setTimeout(() => {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // ignore
        }
      }, 1000);
    }

    return {
      ok: true,
      filename,
      message: `تم تحميل الملف "${filename}" بنجاح.`,
    };
  } catch {
    return {
      ok: false,
      message: label
        ? `تعذر تحميل ${label}. يرجى المحاولة مرة أخرى.`
        : `تعذر تحميل الملف "${filename}". يرجى المحاولة مرة أخرى.`,
    };
  }
}

export function triggerWorkbookDownload(
  xlsxLib: {
    write?: (wb: any, opts: any) => any;
    writeFile?: (wb: any, filename: string) => any;
  },
  wb: any,
  filename: string
): ExportFeedbackResult {
  try {
    if (
      xlsxLib &&
      typeof xlsxLib.write === 'function' &&
      typeof document !== 'undefined' &&
      typeof Blob !== 'undefined' &&
      typeof URL !== 'undefined' &&
      typeof URL.createObjectURL === 'function'
    ) {
      const arrayBuf = xlsxLib.write(wb, { bookType: 'xlsx', type: 'array' });
      const blob = new Blob([arrayBuf], { type: XLSX_MIME });
      return triggerBlobDownload(blob, filename);
    }

    if (xlsxLib && typeof xlsxLib.writeFile === 'function') {
      xlsxLib.writeFile(wb, filename);
      return {
        ok: true,
        filename,
        message: `تم تحميل ملف الإكسيل "${filename}" بنجاح.`,
      };
    }

    return {
      ok: false,
      message: 'تعذر تصدير ملف الإكسيل: مكتبة التصدير غير متاحة.',
    };
  } catch {
    return {
      ok: false,
      message: 'تعذر تصدير ملف الإكسيل. يرجى المحاولة مرة أخرى.',
    };
  }
}

export function triggerPrintDialog(
  documentLabel: string = 'المستند'
): ExportFeedbackResult {
  try {
    if (typeof window === 'undefined' || typeof window.print !== 'function') {
      return {
        ok: false,
        message: 'تعذر فتح نافذة الطباعة في المتصفح.',
      };
    }
    window.print();
    return {
      ok: true,
      message: `تم فتح نافذة الطباعة / حفظ PDF لـ ${documentLabel}.`,
    };
  } catch {
    return {
      ok: false,
      message: 'تعذر فتح نافذة الطباعة في المتصفح.',
    };
  }
}

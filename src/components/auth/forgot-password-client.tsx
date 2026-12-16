'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Mail, KeyRound, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { createClient } from '@/lib/supabase/client';
import { ICON_TOKENS } from '@/lib/design-tokens';

function mapResetEmailError(rawMessage: string | undefined): string {
  const msg = rawMessage || '';
  if (/rate|too many|429|seconds/i.test(msg)) {
    return 'تم إرسال عدة طلبات مؤخراً، يرجى الانتظار بضع دقائق ثم المحاولة مرة أخرى.';
  }
  if (/mail|smtp|refus|bounce|authoriz|sender|sending|invalid|recipient|deliver/i.test(msg)) {
    return 'تعذر إرسال رسالة الاستعادة إلى هذا البريد الإلكتروني (رفض خادم البريد الإرسال أو البريد غير مسموح به). يرجى مراجعة البريد أو التواصل مع مدير النظام.';
  }
  return msg
    ? `تعذر إرسال رابط الاستعادة: ${msg}`
    : 'تعذر إرسال رابط استعادة كلمة المرور حالياً. يرجى المحاولة مرة أخرى.';
}

export function ForgotPasswordClient({ initialShopName }: { initialShopName: string }) {
  const [email, setEmail] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;
    setMessage(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setMessage({ type: 'error', text: 'يرجى إدخال البريد الإلكتروني.' });
      return;
    }

    const supabase = createClient();
    if (!supabase) {
      setMessage({ type: 'error', text: 'إعدادات Supabase غير متوفرة حالياً.' });
      return;
    }

    setIsLoading(true);
    try {
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const redirectTo = `${origin}/auth/callback?next=/reset-password`;
      const { error } = await supabase.auth.resetPasswordForEmail(trimmedEmail, {
        redirectTo,
      });

      if (error) {
        setMessage({ type: 'error', text: mapResetEmailError(error.message) });
        return;
      }

      setMessage({
        type: 'success',
        text: 'تم إرسال رابط تعيين كلمة المرور الجديدة إلى بريدك الإلكتروني. يرجى فحص صندوق الوارد أو الرسائل غير المرغوب فيها.',
      });
    } catch (err: any) {
      setMessage({
        type: 'error',
        text: mapResetEmailError(err?.message),
      });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-[80vh] flex items-center justify-center p-4 w-full">
      <Card className="max-w-md w-full">
        <CardHeader className="text-center pb-4 flex-col items-center bg-surface border-b border-divider">
          <div className="w-12 h-12 rounded-control bg-primary text-primary-fg flex items-center justify-center mx-auto mb-3">
            <KeyRound strokeWidth={ICON_TOKENS.strokeWidth} className="w-6 h-6" />
          </div>
          <CardTitle className="text-page-title font-bold text-ink-strong">
            استعادة كلمة المرور
          </CardTitle>
          <p className="text-label text-ink-muted mt-1">
            {initialShopName} • لوحة إدارة المحل للتجزئة - مصر (EGP)
          </p>
        </CardHeader>

        <CardContent className="p-5 sm:p-6">
          <form onSubmit={handleSubmit} className="space-y-4">
            {message && (
              <div
                className={`p-3 rounded-xl text-xs font-semibold border flex items-start gap-2 ${
                  message.type === 'error'
                    ? 'bg-danger-bg border-danger-border text-danger-text'
                    : 'bg-success-bg border-success-border text-success'
                }`}
              >
                {message.type === 'error' ? (
                  <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <CheckCircle2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <span>{message.text}</span>
              </div>
            )}

            <div>
              <label className="text-xs font-bold text-ink block mb-1">البريد الإلكتروني</label>
              <div className="relative">
                <Mail strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-ink-muted absolute right-3.5 top-3.5" />
                <input
                  type="email"
                  required
                  disabled={isLoading}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  autoComplete="email"
                  className="w-full h-11 pr-10 pl-3 text-sm border border-line bg-surface text-ink-strong placeholder:text-ink-muted rounded-xl text-left focus:outline-none focus:border-flame focus:ring-2 focus:ring-flame/25 disabled:opacity-60"
                  dir="ltr"
                />
              </div>
            </div>

            <Button
              type="submit"
              size="xl"
              variant="primary"
              isLoading={isLoading}
              className="w-full font-bold shadow-accent"
            >
              <span>{isLoading ? 'جاري الإرسال...' : 'إرسال رابط تعيين كلمة المرور'}</span>
            </Button>

            <div className="text-center pt-1">
              <Link
                href="/login"
                className="text-xs text-danger-text dark:text-flame hover:underline font-bold"
              >
                العودة إلى تسجيل الدخول
              </Link>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

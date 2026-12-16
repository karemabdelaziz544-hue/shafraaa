'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Lock, KeyRound, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { createClient } from '@/lib/supabase/client';
import { ICON_TOKENS } from '@/lib/design-tokens';

function mapUpdatePasswordError(rawMessage: string | undefined): string {
  const msg = rawMessage || '';
  if (/session|auth/i.test(msg)) {
    return 'انتهت جلسة الاستعادة أو الرابط غير صالح. يرجى طلب رابط جديد.';
  }
  if (/same|different/i.test(msg)) {
    return 'كلمة المرور الجديدة يجب أن تختلف عن كلمة المرور السابقة.';
  }
  return msg || 'تعذر تعيين كلمة المرور الجديدة. يرجى المحاولة مرة أخرى.';
}

export function ResetPasswordClient({ initialShopName }: { initialShopName: string }) {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isDone, setIsDone] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;
    setMessage(null);

    if (password.length < 6) {
      setMessage({ type: 'error', text: 'كلمة المرور يجب أن تكون 6 أحرف على الأقل.' });
      return;
    }

    if (password !== confirmPassword) {
      setMessage({ type: 'error', text: 'كلمتا المرور غير متطابقتين.' });
      return;
    }

    const supabase = createClient();
    if (!supabase) {
      setMessage({ type: 'error', text: 'إعدادات Supabase غير متوفرة حالياً.' });
      return;
    }

    setIsLoading(true);
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) {
        setMessage({ type: 'error', text: mapUpdatePasswordError(error.message) });
        return;
      }

      setIsDone(true);
      setMessage({
        type: 'success',
        text: 'تم تعيين كلمة المرور الجديدة بنجاح! يمكنك الآن الدخول إلى لوحة التحكم.',
      });
    } catch (err: any) {
      setMessage({
        type: 'error',
        text: mapUpdatePasswordError(err?.message),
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
            تعيين كلمة المرور الجديدة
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

            {isDone ? (
              <div className="space-y-2 pt-1">
                <Link
                  href="/"
                  className="w-full h-11 rounded-control bg-primary text-primary-fg font-bold text-sm flex items-center justify-center shadow-accent hover:opacity-95 transition-opacity"
                >
                  الانتقال إلى لوحة التحكم
                </Link>
                <div className="text-center pt-1">
                  <Link
                    href="/login"
                    className="text-xs text-danger-text dark:text-flame hover:underline font-bold"
                  >
                    العودة إلى تسجيل الدخول
                  </Link>
                </div>
              </div>
            ) : (
              <>
                <div>
                  <label className="text-xs font-bold text-ink block mb-1">
                    كلمة المرور الجديدة
                  </label>
                  <div className="relative">
                    <Lock strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-ink-muted absolute right-3.5 top-3.5" />
                    <input
                      type="password"
                      required
                      minLength={6}
                      disabled={isLoading}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      autoComplete="new-password"
                      className="w-full h-11 pr-10 pl-3 text-sm border border-line bg-surface text-ink-strong placeholder:text-ink-muted rounded-xl text-left focus:outline-none focus:border-flame focus:ring-2 focus:ring-flame/25 disabled:opacity-60"
                      dir="ltr"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-xs font-bold text-ink block mb-1">
                    تأكيد كلمة المرور الجديدة
                  </label>
                  <div className="relative">
                    <Lock strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-ink-muted absolute right-3.5 top-3.5" />
                    <input
                      type="password"
                      required
                      minLength={6}
                      disabled={isLoading}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="••••••••"
                      autoComplete="new-password"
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
                  <span>{isLoading ? 'جاري حفظ كلمة المرور...' : 'حفظ كلمة المرور الجديدة'}</span>
                </Button>

                <div className="text-center pt-1">
                  <Link
                    href="/login"
                    className="text-xs text-danger-text dark:text-flame hover:underline font-bold"
                  >
                    العودة إلى تسجيل الدخول
                  </Link>
                </div>
              </>
            )}
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

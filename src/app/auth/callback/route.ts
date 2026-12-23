import { NextResponse } from 'next/server';
import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { cookies } from 'next/headers';

const RECOVERY_EXPIRED_MESSAGE = 'رابط التأكيد منتهي الصلاحية، يرجى طلب رابط جديد.';
const RECOVERY_INVALID_MESSAGE = 'رابط التأكيد غير صالح أو تم استخدامه مسبقًا.';

function buildLoginErrorRedirect(origin: string, message: string) {
  const loginUrl = new URL('/login', origin);
  loginUrl.searchParams.set('error_message', message);
  return NextResponse.redirect(loginUrl);
}

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get('code');
  const tokenHash = searchParams.get('token_hash');
  const type = searchParams.get('type');
  const next = searchParams.get('next') ?? '/';

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';

  const createCallbackClient = () => {
    const cookieStore = cookies();
    const pendingCookies: { name: string; value: string; options: CookieOptions }[] = [];

    const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet: { name: string; value: string; options: CookieOptions }[]) {
          pendingCookies.push(...cookiesToSet);
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // Ignored when called from a Server Component
          }
        },
      },
    });

    const redirectWithCookies = (url: string | URL) => {
      const response = NextResponse.redirect(url);
      pendingCookies.forEach(({ name, value, options }) => {
        response.cookies.set(name, value, options);
      });
      return response;
    };

    return { supabase, redirectWithCookies };
  };

  if (code) {
    if (supabaseUrl && supabaseAnonKey) {
      const { supabase, redirectWithCookies } = createCallbackClient();

      const { data, error } = await supabase.auth.exchangeCodeForSession(code);
      if (!error && data?.user) {
        // التأكد من وجود ملف مرتبط بمتجر وأن الحساب نشط (منع أي تسجيل غير مصرح به)
        const { data: profile } = await supabase
          .from('profiles')
          .select('id, is_active')
          .eq('id', data.user.id)
          .maybeSingle();

        if (!profile || !profile.is_active) {
          await supabase.auth.signOut();
          return redirectWithCookies(`${origin}/login?error=signup_disabled`);
        }

        const safeNext = next.startsWith('/') ? next : '/';
        return redirectWithCookies(`${origin}${safeNext}`);
      }
    }
  }

  if ((type === 'recovery' || type === 'invite') && tokenHash) {
    if (supabaseUrl && supabaseAnonKey) {
      const { supabase, redirectWithCookies } = createCallbackClient();
      const { error } = await supabase.auth.verifyOtp({
        type: type === 'invite' ? 'invite' : 'recovery',
        token_hash: tokenHash,
      });

      if (!error) {
        return redirectWithCookies(`${origin}/reset-password`);
      }

      const errorMessage = /expir/i.test(error.message || '')
        ? RECOVERY_EXPIRED_MESSAGE
        : RECOVERY_INVALID_MESSAGE;
      return buildLoginErrorRedirect(origin, errorMessage);
    }
  }

  return NextResponse.redirect(`${origin}/login?error=auth_callback_failed`);
}

import { redirect } from 'next/navigation';

const STOREFRONT_TRACK_BASE =
  (process.env.NEXT_PUBLIC_STOREFRONT_URL || 'https://shafra-store.vercel.app').replace(/\/$/, '') +
  '/track';

export default function TrackRedirectPage({
  searchParams,
}: {
  searchParams?: Record<string, string | string[] | undefined>;
}) {
  const params = new URLSearchParams();
  if (searchParams) {
    for (const [key, value] of Object.entries(searchParams)) {
      if (Array.isArray(value)) {
        value.forEach((v) => {
          if (typeof v === 'string') params.append(key, v);
        });
      } else if (typeof value === 'string') {
        params.set(key, value);
      }
    }
  }
  const qs = params.toString();
  redirect(qs ? `${STOREFRONT_TRACK_BASE}?${qs}` : STOREFRONT_TRACK_BASE);
}

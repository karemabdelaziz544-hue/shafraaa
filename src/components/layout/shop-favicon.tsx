'use client';

import { useEffect, useRef } from 'react';
import { useShop } from '@/lib/store/shop-store';

interface SavedIconAttributes {
  href: string | null;
  type: string | null;
}

export function inferFaviconMimeType(url: string): string | null {
  const cleanUrl = (url || '').split(/[?#]/)[0].toLowerCase();
  if (cleanUrl.endsWith('.png')) return 'image/png';
  if (cleanUrl.endsWith('.webp')) return 'image/webp';
  if (cleanUrl.endsWith('.jpg') || cleanUrl.endsWith('.jpeg')) return 'image/jpeg';
  if (cleanUrl.endsWith('.svg')) return 'image/svg+xml';
  return null;
}

export function ShopFavicon() {
  const { shopLogoUrl = null } = useShop();
  const trimmedLogoUrl = (shopLogoUrl || '').trim();
  const originalsRef = useRef<Map<HTMLLinkElement, SavedIconAttributes>>(new Map());
  const createdLinkRef = useRef<HTMLLinkElement | null>(null);

  const restoreFavicons = () => {
    originalsRef.current.forEach((orig, link) => {
      if (orig.href !== null) {
        link.setAttribute('href', orig.href);
      } else {
        link.removeAttribute('href');
      }
      if (orig.type !== null) {
        link.setAttribute('type', orig.type);
      } else {
        link.removeAttribute('type');
      }
    });
    originalsRef.current.clear();

    if (createdLinkRef.current) {
      if (typeof createdLinkRef.current.remove === 'function') {
        createdLinkRef.current.remove();
      } else if (createdLinkRef.current.parentNode) {
        createdLinkRef.current.parentNode.removeChild(createdLinkRef.current);
      }
      createdLinkRef.current = null;
    }
  };

  const applyFavicon = (url: string) => {
    if (typeof document === 'undefined' || !document.head) return;

    const mimeType = inferFaviconMimeType(url);
    const existingLinks = Array.from(
      document.head.querySelectorAll<HTMLLinkElement>(
        'link[rel~="icon"], link[rel="apple-touch-icon"]'
      )
    ).filter((el) => el !== createdLinkRef.current);

    if (existingLinks.length > 0) {
      if (createdLinkRef.current) {
        if (typeof createdLinkRef.current.remove === 'function') {
          createdLinkRef.current.remove();
        } else if (createdLinkRef.current.parentNode) {
          createdLinkRef.current.parentNode.removeChild(createdLinkRef.current);
        }
        createdLinkRef.current = null;
      }

      for (const link of existingLinks) {
        if (!originalsRef.current.has(link)) {
          originalsRef.current.set(link, {
            href: link.getAttribute('href'),
            type: link.getAttribute('type'),
          });
        }
        link.setAttribute('href', url);
        if (mimeType) {
          link.setAttribute('type', mimeType);
        } else {
          link.removeAttribute('type');
        }
      }
      return;
    }

    let created = createdLinkRef.current;
    if (!created) {
      created = document.createElement('link');
      created.setAttribute('rel', 'icon');
      document.head.appendChild(created);
      createdLinkRef.current = created;
    }
    created.setAttribute('href', url);
    if (mimeType) {
      created.setAttribute('type', mimeType);
    } else {
      created.removeAttribute('type');
    }
  };

  useEffect(() => {
    if (typeof document === 'undefined' || !document.head) return;

    if (!trimmedLogoUrl) {
      restoreFavicons();
      return;
    }

    if (typeof Image === 'function') {
      const probe = new Image();
      let cancelled = false;

      probe.onload = () => {
        if (!cancelled) {
          applyFavicon(trimmedLogoUrl);
        }
      };
      probe.onerror = () => {
        if (!cancelled) {
          restoreFavicons();
        }
      };

      probe.src = trimmedLogoUrl;
      if (probe.complete && probe.naturalWidth > 0) {
        applyFavicon(trimmedLogoUrl);
      }

      return () => {
        cancelled = true;
        probe.onload = null;
        probe.onerror = null;
      };
    }

    applyFavicon(trimmedLogoUrl);
  }, [trimmedLogoUrl]);

  useEffect(() => {
    return () => {
      restoreFavicons();
    };
  }, []);

  return null;
}

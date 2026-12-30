'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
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
  const pathname = usePathname();
  const { shopLogoUrl = null } = useShop();
  const trimmedLogoUrl = (shopLogoUrl || '').trim();
  const originalsRef = useRef<Map<HTMLLinkElement, SavedIconAttributes>>(new Map());
  const createdLinkRef = useRef<HTMLLinkElement | null>(null);
  const verifiedUrlRef = useRef<string | null>(null);
  const appliedUrlRef = useRef<string | null>(null);
  const observerRef = useRef<MutationObserver | null>(null);

  const disconnectObserver = () => {
    if (observerRef.current) {
      observerRef.current.disconnect();
      observerRef.current = null;
    }
  };

  const restoreFavicons = () => {
    disconnectObserver();
    appliedUrlRef.current = null;

    originalsRef.current.forEach((orig, link) => {
      if ('isConnected' in link && link.isConnected === false) return;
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

  const reconcileIconLinks = (url: string) => {
    if (typeof document === 'undefined' || !document.head) return;

    const mimeType = inferFaviconMimeType(url);
    originalsRef.current.forEach((_orig, link) => {
      if ('isConnected' in link && link.isConnected === false) {
        originalsRef.current.delete(link);
      }
    });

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
        if (link.getAttribute('href') !== url) {
          link.setAttribute('href', url);
        }
        if (mimeType) {
          if (link.getAttribute('type') !== mimeType) {
            link.setAttribute('type', mimeType);
          }
        } else if (link.getAttribute('type') !== null) {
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
    if (created.getAttribute('href') !== url) {
      created.setAttribute('href', url);
    }
    if (mimeType) {
      if (created.getAttribute('type') !== mimeType) {
        created.setAttribute('type', mimeType);
      }
    } else if (created.getAttribute('type') !== null) {
      created.removeAttribute('type');
    }
  };

  const applyFavicon = (url: string) => {
    if (typeof document === 'undefined' || !document.head) return;

    disconnectObserver();
    appliedUrlRef.current = url;
    reconcileIconLinks(url);

    if (typeof MutationObserver === 'function' && document.head) {
      const observer = new MutationObserver(() => {
        const activeUrl = appliedUrlRef.current;
        if (!activeUrl) return;
        observer.disconnect();
        reconcileIconLinks(activeUrl);
        if (document.head) {
          observer.observe(document.head, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['href', 'rel', 'type'],
          });
        }
      });
      observer.observe(document.head, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['href', 'rel', 'type'],
      });
      observerRef.current = observer;
    }
  };

  useEffect(() => {
    if (typeof document === 'undefined' || !document.head) return;

    if (!trimmedLogoUrl) {
      verifiedUrlRef.current = null;
      restoreFavicons();
      return;
    }

    if (verifiedUrlRef.current === trimmedLogoUrl) {
      applyFavicon(trimmedLogoUrl);
      return;
    }

    if (typeof Image === 'function') {
      const probe = new Image();
      let cancelled = false;

      probe.onload = () => {
        if (!cancelled) {
          verifiedUrlRef.current = trimmedLogoUrl;
          applyFavicon(trimmedLogoUrl);
        }
      };
      probe.onerror = () => {
        if (!cancelled) {
          verifiedUrlRef.current = null;
          restoreFavicons();
        }
      };

      probe.src = trimmedLogoUrl;
      if (probe.complete && probe.naturalWidth > 0) {
        verifiedUrlRef.current = trimmedLogoUrl;
        applyFavicon(trimmedLogoUrl);
      }

      return () => {
        cancelled = true;
        probe.onload = null;
        probe.onerror = null;
      };
    }

    verifiedUrlRef.current = trimmedLogoUrl;
    applyFavicon(trimmedLogoUrl);
  }, [trimmedLogoUrl, pathname]);

  useEffect(() => {
    return () => {
      restoreFavicons();
    };
  }, []);

  return null;
}

'use client';

import React, { useState } from 'react';
import { getShopInitial } from '@/lib/shop-logo';

export type ShopLogoSize = 28 | 36 | 40 | 64;

interface ShopLogoProps {
  logoUrl?: string | null;
  shopName: string;
  size?: ShopLogoSize;
  className?: string;
}

const SIZE_CLASSES: Record<ShopLogoSize, string> = {
  28: 'w-7 h-7 rounded-lg text-xs',
  36: 'w-9 h-9 rounded-control text-base',
  40: 'w-10 h-10 rounded-lg text-base',
  64: 'w-16 h-16 rounded-2xl text-2xl',
};

export function ShopLogo({ logoUrl, shopName, size = 36, className = '' }: ShopLogoProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const trimmedUrl = (logoUrl || '').trim();
  const showImage = Boolean(trimmedUrl && failedUrl !== trimmedUrl);
  const sizeClass = SIZE_CLASSES[size];

  if (showImage) {
    return (
      <div
        className={`${sizeClass} bg-surface border border-line/60 flex items-center justify-center shrink-0 overflow-hidden ${className}`.trim()}
      >
        <img
          src={trimmedUrl}
          alt={`لوجو ${shopName}`}
          onError={() => setFailedUrl(trimmedUrl)}
          className="w-full h-full object-cover"
        />
      </div>
    );
  }

  return (
    <div
      data-shop-logo-fallback="true"
      className={`${sizeClass} bg-primary-tint text-primary border border-line/60 flex items-center justify-center font-bold shrink-0 overflow-hidden ${className}`.trim()}
    >
      <span aria-hidden="true">{getShopInitial(shopName)}</span>
    </div>
  );
}

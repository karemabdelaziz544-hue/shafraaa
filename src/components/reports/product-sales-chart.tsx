'use client';

import React from 'react';
import { m } from 'framer-motion';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { formatNumber } from '@/lib/formatters';
import { MOTION_DURATIONS, MOTION_EASINGS } from '@/lib/motion';
import type { ProductSalesTimePoint } from '@/lib/stock-ledger';

export function ProductSalesChart({
  points,
  unit,
  granularity,
  onGranularityChange,
}: {
  points: ProductSalesTimePoint[];
  unit: string;
  granularity: 'day' | 'month';
  onGranularityChange: (g: 'day' | 'month') => void;
}) {
  const maxUnits = Math.max(...points.map((p) => p.unitsSold), 1);
  const totalInRange = points.reduce((sum, p) => sum + p.unitsSold, 0);

  return (
    <Card>
      <CardHeader className="flex-col sm:flex-row sm:items-center gap-3">
        <div>
          <p className="shafra-label">اتجاه المبيعات الزمني للصنف</p>
          <CardTitle className="mt-1">
            الوحدات المباعة بمرور الوقت ({formatNumber(totalInRange)} {unit})
          </CardTitle>
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-control border border-line bg-surface-alt p-0.5">
            <button
              type="button"
              onClick={() => onGranularityChange('day')}
              className={`px-3 py-1 rounded-control text-xs font-bold transition-colors ${
                granularity === 'day'
                  ? 'bg-primary text-primary-fg'
                  : 'text-ink-muted hover:text-ink-strong'
              }`}
            >
              يومي (14 يوم)
            </button>
            <button
              type="button"
              onClick={() => onGranularityChange('month')}
              className={`px-3 py-1 rounded-control text-xs font-bold transition-colors ${
                granularity === 'month'
                  ? 'bg-primary text-primary-fg'
                  : 'text-ink-muted hover:text-ink-strong'
              }`}
            >
              شهري (6 أشهر)
            </button>
          </div>
          <Badge variant="info">مبيعات</Badge>
        </div>
      </CardHeader>
      <CardContent>
        <div className="relative h-56 pt-6 pb-2">
          <div className="pointer-events-none absolute inset-x-0 top-6 bottom-8 flex flex-col justify-between">
            <div className="border-t border-divider" />
            <div className="border-t border-divider" />
            <div className="border-t border-divider" />
            <div className="border-t border-divider" />
          </div>

          <div className="relative z-10 h-full flex items-end justify-between gap-1.5 sm:gap-3">
            {points.map((pt, idx) => {
              const scaleY = pt.unitsSold > 0 ? Math.max(0.1, Math.min(1, pt.unitsSold / maxUnits)) : 0.04;
              const isPeak = pt.unitsSold === maxUnits && pt.unitsSold > 0;
              return (
                <div key={pt.key} className="flex-1 flex flex-col items-center gap-2 group h-full justify-end min-w-0">
                  <span
                    className={`text-[11px] font-mono font-bold whitespace-nowrap transition-opacity ${
                      pt.unitsSold > 0
                        ? 'text-ink-strong opacity-100'
                        : 'text-ink-muted opacity-0 group-hover:opacity-100'
                    }`}
                  >
                    {formatNumber(pt.unitsSold)}
                  </span>
                  <div className="w-full max-w-[38px] h-36 flex items-end justify-center">
                    <m.div
                      initial={{ scaleY: 0, opacity: 0.4 }}
                      animate={{ scaleY, opacity: 1 }}
                      transition={{
                        duration: MOTION_DURATIONS.normal,
                        delay: Math.min(0.1, idx * 0.015),
                        ease: MOTION_EASINGS.standard,
                      }}
                      style={{ transformOrigin: 'bottom center' }}
                      title={`${pt.label}: ${formatNumber(pt.unitsSold)} ${unit} مباعة`}
                      className={
                        isPeak
                          ? 'w-full h-full bg-primary rounded-t-[8px] transition-colors'
                          : pt.unitsSold > 0
                          ? 'w-full h-full bg-primary/70 hover:bg-primary rounded-t-[8px] transition-colors'
                          : 'w-full h-full bg-chart-bar/60 rounded-t-[6px]'
                      }
                    />
                  </div>
                  <span className="text-[10px] sm:text-[11px] font-medium text-ink-muted truncate max-w-full">
                    {pt.label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

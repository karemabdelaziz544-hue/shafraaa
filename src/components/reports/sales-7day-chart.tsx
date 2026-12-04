'use client';

import React from 'react';
import { m } from 'framer-motion';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { formatCurrency } from '@/lib/formatters';
import { MOTION_DURATIONS, MOTION_EASINGS } from '@/lib/motion';

interface DayPoint {
  date: string;
  label: string;
  total: number;
}

export function Sales7DayChart({
  days,
  maxDailySales,
}: {
  days: DayPoint[];
  maxDailySales: number;
}) {
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between w-full gap-3">
          <div>
            <p className="shafra-label">حركة المبيعات اليومية</p>
            <CardTitle className="mt-1">مبيعات آخر ٧ أيام</CardTitle>
          </div>
          <Badge variant="pending">مباشر</Badge>
        </div>
      </CardHeader>
      <CardContent>
        <div className="relative h-52 pt-6 pb-2">
          {/* Faint horizontal gridlines only (no vertical gridlines) */}
          <div className="pointer-events-none absolute inset-x-0 top-6 bottom-8 flex flex-col justify-between">
            <div className="border-t border-divider" />
            <div className="border-t border-divider" />
            <div className="border-t border-divider" />
            <div className="border-t border-divider" />
          </div>

          <div className="relative z-10 h-full flex items-end justify-between gap-2 sm:gap-5">
            {days.map((day, idx) => {
              const scaleY = Math.max(0.08, Math.min(1, day.total / maxDailySales));
              const isToday = idx === days.length - 1;
              return (
                <div key={day.date} className="flex-1 flex flex-col items-center gap-2 group h-full justify-end">
                  <span className="text-[11px] font-semibold text-ink-strong opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap">
                    {formatCurrency(day.total)}
                  </span>
                  <div className="w-full max-w-[44px] h-36 flex items-end justify-center">
                    <m.div
                      initial={{ scaleY: 0, opacity: 0.4 }}
                      animate={{ scaleY, opacity: 1 }}
                      transition={{
                        duration: MOTION_DURATIONS.normal,
                        delay: Math.min(0.08, idx * 0.015),
                        ease: MOTION_EASINGS.standard,
                      }}
                      style={{ transformOrigin: 'bottom center' }}
                      className={
                        isToday
                          ? 'w-full h-full bg-primary rounded-t-[10px] transition-colors'
                          : 'w-full h-full bg-chart-bar hover:bg-primary/70 rounded-t-[10px] transition-colors'
                      }
                    />
                  </div>
                  <span
                    className={
                      isToday
                        ? 'text-label font-bold text-primary'
                        : 'text-label font-medium text-ink-muted'
                    }
                  >
                    {day.label}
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

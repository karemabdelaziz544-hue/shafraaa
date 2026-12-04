import React from 'react';
import { cn } from './button';

interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?:
    | 'default'
    | 'success'
    | 'danger'
    | 'warning'
    | 'purple'
    | 'info'
    | 'accent'
    | 'pending'
    | 'paid'
    | 'shipped'
    | 'delivered'
    | 'cancelled'
    | 'draft';
}

export function Badge({ className, variant = 'default', children, ...props }: BadgeProps) {
  const variants = {
    default: 'status-delivered',
    success: 'status-paid',
    danger: 'status-cancelled',
    warning: 'status-pending',
    purple: 'status-cancelled',
    accent: 'status-pending',
    info: 'status-shipped',
    pending: 'status-pending',
    paid: 'status-paid',
    shipped: 'status-shipped',
    delivered: 'status-delivered',
    cancelled: 'status-cancelled',
    draft: 'status-draft',
  };

  return (
    <span
      className={cn('shafra-pill', variants[variant], className)}
      {...props}
    >
      {children}
    </span>
  );
}

import React from 'react';
import { Check } from 'lucide-react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { ICON_TOKENS } from '@/lib/design-tokens';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export type SaveButtonState = 'idle' | 'saving' | 'saved';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'outline' | 'danger' | 'ghost' | 'success';
  size?: 'sm' | 'md' | 'lg' | 'xl';
  isLoading?: boolean;
  saveState?: SaveButtonState;
  savedText?: string;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant = 'primary',
      size = 'md',
      isLoading,
      saveState = 'idle',
      savedText = 'تم الحفظ',
      disabled,
      children,
      ...props
    },
    ref
  ) => {
    const isBusy = Boolean(isLoading || saveState === 'saving');
    const isSaved = saveState === 'saved' && !isBusy;

    const baseStyles =
      'inline-flex items-center justify-center font-semibold rounded-control transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 select-none active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100 disabled:opacity-50 disabled:pointer-events-none disabled:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40';

    const variants = {
      primary:
        'bg-primary hover:bg-primary-hover text-primary-fg shadow-none',
      secondary:
        'bg-transparent border border-line hover:bg-surface-alt text-ink-strong',
      outline:
        'bg-transparent border border-line hover:bg-surface-alt text-ink-strong',
      danger:
        'bg-danger hover:bg-danger/90 text-danger-ink',
      ghost:
        'bg-transparent hover:bg-surface-alt text-ink',
      success:
        'bg-success hover:bg-success/90 text-success-ink',
    };

    const sizes = {
      sm: 'h-10 px-3 text-label gap-1.5',
      md: 'h-10 px-4 text-sm gap-2',
      lg: 'h-10 px-5 text-sm gap-2 font-bold',
      xl: 'h-10 px-6 text-sm gap-2 font-bold',
    };

    const effectiveVariant = isSaved ? 'success' : variant;

    return (
      <button
        ref={ref}
        disabled={disabled || isBusy || isSaved}
        aria-busy={isBusy}
        className={cn(baseStyles, variants[effectiveVariant], sizes[size], className)}
        {...props}
      >
        {isBusy ? (
          <span
            aria-hidden="true"
            className="inline-block w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin motion-reduce:animate-none ml-1.5"
          />
        ) : isSaved ? (
          <Check strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1.5 shrink-0" />
        ) : null}
        {isSaved ? <span>{savedText}</span> : children}
      </button>
    );
  }
);
Button.displayName = 'Button';

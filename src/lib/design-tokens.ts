/**
 * Unified Design System Tokens — references CSS custom properties defined in
 * src/styles/shafra-theme.css (single source of truth shared across shafraaa & shafra-store).
 */

export const PALETTE = {
  primary: 'var(--primary)',
  primaryHover: 'var(--primary-hover)',
  primaryTint: 'var(--primary-tint)',
  primaryForeground: 'var(--primary-foreground)',
  page: 'var(--bg-page)',
  card: 'var(--bg-card)',
  raised: 'var(--bg-raised)',
  input: 'var(--bg-input)',
  border: 'var(--border)',
  divider: 'var(--divider)',
  text: 'var(--text)',
  textMuted: 'var(--text-muted)',
  abyssal: 'var(--text)',
  oatmeal: 'var(--border)',
} as const;

export const RADII = {
  control: 'var(--radius-control)',
  card: 'var(--radius-card)',
  pill: 'var(--radius-pill)',
} as const;

export const SPACING = {
  s1: 'var(--space-1)',
  s2: 'var(--space-2)',
  s3: 'var(--space-3)',
  s4: 'var(--space-4)',
  s6: 'var(--space-6)',
  s8: 'var(--space-8)',
} as const;

export const SHADOWS = {
  card: 'var(--shadow-card)',
  elevated: 'var(--shadow-elevated)',
  accentGlow: 'var(--shadow-accent)',
  focusRing: 'var(--ring-focus)',
} as const;

export const CHART_TOKENS = {
  primarySeries: 'var(--chart-primary)',
  secondarySeries: 'var(--chart-secondary)',
  gridLine: 'var(--chart-grid)',
} as const;

export const ICON_TOKENS = {
  set: 'lucide-outline',
  strokeWidth: 1.75,
  sizes: {
    xs: 'w-3.5 h-3.5',
    sm: 'w-4 h-4',
    md: 'w-5 h-5',
    lg: 'w-6 h-6',
    xl: 'w-8 h-8',
  },
} as const;

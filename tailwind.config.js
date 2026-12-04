/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        primary: {
          DEFAULT: 'rgb(var(--color-primary) / <alpha-value>)',
          hover: 'rgb(var(--color-primary-hover) / <alpha-value>)',
          tint: 'rgb(var(--color-primary-tint) / <alpha-value>)',
          fg: 'rgb(var(--color-primary-fg) / <alpha-value>)',
        },
        palladian: 'rgb(var(--color-palladian) / <alpha-value>)',
        oatmeal: 'rgb(var(--color-oatmeal) / <alpha-value>)',
        fantastic: 'rgb(var(--color-fantastic) / <alpha-value>)',
        abyssal: 'rgb(var(--color-abyssal) / <alpha-value>)',
        flame: {
          DEFAULT: 'rgb(var(--color-flame) / <alpha-value>)',
          hover: 'rgb(var(--color-flame-hover) / <alpha-value>)',
          ink: 'rgb(var(--color-accent-ink) / <alpha-value>)',
        },
        truffle: {
          DEFAULT: 'rgb(var(--color-truffle) / <alpha-value>)',
          ink: 'rgb(var(--color-secondary-ink) / <alpha-value>)',
        },
        canvas: 'rgb(var(--color-canvas) / <alpha-value>)',
        surface: {
          DEFAULT: 'rgb(var(--color-surface) / <alpha-value>)',
          alt: 'rgb(var(--color-surface-alt) / <alpha-value>)',
        },
        input: 'rgb(var(--color-input) / <alpha-value>)',
        line: 'rgb(var(--color-border) / <alpha-value>)',
        divider: 'rgb(var(--color-divider) / <alpha-value>)',
        'badge-neutral': 'rgb(var(--color-badge-neutral) / <alpha-value>)',
        'chart-primary': 'rgb(var(--color-chart-primary) / <alpha-value>)',
        'chart-bar': 'rgb(var(--color-chart-bar) / <alpha-value>)',
        ink: {
          DEFAULT: 'rgb(var(--color-ink) / <alpha-value>)',
          strong: 'rgb(var(--color-ink-strong) / <alpha-value>)',
          kpi: 'rgb(var(--color-kpi) / <alpha-value>)',
          muted: 'rgb(var(--color-ink-muted) / <alpha-value>)',
        },
        success: {
          DEFAULT: 'rgb(var(--color-success) / <alpha-value>)',
          bg: 'rgb(var(--color-success-bg) / <alpha-value>)',
          border: 'rgb(var(--color-success-border) / <alpha-value>)',
          ink: 'rgb(var(--color-success-ink) / <alpha-value>)',
        },
        warning: {
          DEFAULT: 'rgb(var(--color-warning) / <alpha-value>)',
          bg: 'rgb(var(--color-warning-bg) / <alpha-value>)',
          border: 'rgb(var(--color-warning-border) / <alpha-value>)',
        },
        danger: {
          DEFAULT: 'rgb(var(--color-danger) / <alpha-value>)',
          text: 'rgb(var(--color-danger-text) / <alpha-value>)',
          bg: 'rgb(var(--color-danger-bg) / <alpha-value>)',
          border: 'rgb(var(--color-danger-border) / <alpha-value>)',
          ink: 'rgb(var(--color-danger-ink) / <alpha-value>)',
        },
        info: {
          DEFAULT: 'rgb(var(--color-info) / <alpha-value>)',
          bg: 'rgb(var(--color-info-bg) / <alpha-value>)',
          border: 'rgb(var(--color-info-border) / <alpha-value>)',
        },
      },
      borderRadius: {
        card: 'var(--radius-card)',
        control: 'var(--radius-control)',
        pill: 'var(--radius-pill)',
      },
      fontSize: {
        'page-title': ['var(--text-page-title)', { lineHeight: '1.3' }],
        body: ['var(--text-body)', { lineHeight: '1.6' }],
        label: ['var(--text-label)', { lineHeight: '1.4' }],
      },
      letterSpacing: {
        label: 'var(--tracking-label)',
      },
      ringColor: {
        DEFAULT: 'rgb(var(--color-primary) / 0.40)',
      },
      fontFamily: {
        cairo: ['Cairo', 'Tajawal', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'sans-serif'],
      },
      boxShadow: {
        card: 'var(--shadow-card)',
        elevated: 'var(--shadow-elevated)',
        accent: 'var(--shadow-accent)',
        focus: 'var(--ring-focus)',
      },
    },
  },
  plugins: [],
};

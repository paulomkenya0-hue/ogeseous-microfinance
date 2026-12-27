/**
 * Design tokens for OGESEOUS MICROFINANCE CO. LTD.
 *
 * The palette is deliberately narrow — navy for authority, one blue for actions that advance a
 * file, one green for money that has actually moved — because a lending interface earns trust by
 * being consistent, not by being colourful. Everything a page reaches for is named here so a
 * colour is never invented inline: `text-navy` in ten files is one decision made once, while
 * `text-[#0b2a5b]` in ten files is ten decisions that will drift apart.
 *
 * `navy`, `brand` and `accent` keep a DEFAULT so the existing `bg-navy`, `text-brand` and
 * `bg-accent` utilities all keep working; the numbered shades are for hover and emphasis.
 */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        navy: {
          DEFAULT: '#0b2a5b',
          900: '#061735',
          800: '#0b2a5b',
          700: '#123a7a',
          600: '#1a4c9c',
        },
        brand: {
          DEFAULT: '#1d4ed8',
          700: '#1d4ed8',
          600: '#2563eb',
          500: '#3b82f6',
          50: '#eff6ff',
        },
        accent: {
          DEFAULT: '#16a34a',
          700: '#15803d',
          600: '#16a34a',
          500: '#22c55e',
          50: '#f0fdf4',
        },
        // The page behind the cards. One step off white so a white card reads as an object
        // rather than as a hole in the page, without the grey-on-grey of a darker canvas.
        surface: '#f6f8fb',
        line: '#e2e8f0',
      },
      fontFamily: {
        sans: [
          'Inter',
          'ui-sans-serif',
          'system-ui',
          '-apple-system',
          'Segoe UI',
          'Roboto',
          'Helvetica Neue',
          'Arial',
          'sans-serif',
        ],
        mono: [
          'IBM Plex Mono',
          'ui-monospace',
          'SFMono-Regular',
          'Menlo',
          'Consolas',
          'Liberation Mono',
          'monospace',
        ],
      },
      boxShadow: {
        card: '0 1px 2px rgba(15, 23, 42, 0.04), 0 12px 28px -22px rgba(15, 23, 42, 0.45)',
        lift: '0 2px 4px rgba(15, 23, 42, 0.06), 0 18px 40px -24px rgba(15, 23, 42, 0.55)',
        'inner-top': 'inset 0 1px 0 rgba(255, 255, 255, 0.06)',
      },
      borderRadius: {
        card: '1rem',
      },
      keyframes: {
        'fade-up': {
          from: { opacity: '0', transform: 'translateY(6px)' },
          to: { opacity: '1', transform: 'none' },
        },
        shimmer: {
          '100%': { transform: 'translateX(100%)' },
        },
      },
      animation: {
        'fade-up': 'fade-up 0.28s ease-out both',
      },
    },
  },
  plugins: [],
}

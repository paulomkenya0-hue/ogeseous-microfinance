/**
 * Design tokens for OGESEOUS MICROFINANCE CO. LTD — civic-fintech edition.
 *
 * The palette is deliberately narrow and every value is contrast-checked against WCAG 2.1 AA
 * (4.5:1 body text, 3:1 large text and UI boundaries) before it is written here:
 *
 *   royal civic blue #0072BB — actions that advance a file, links, active navigation.
 *                               white on it = 5.10:1, it on white = 5.10:1.
 *   champagne gold   #C6A15B — luxury hierarchy only: rules, eyebrows, timeline numerals.
 *                               #8A6A1F is the text-safe shade (5.04:1 on white); the light
 *                               shades are for dark or decorative surfaces, never for copy.
 *   dark slate       #0E2438 — headings and body authority (15.8:1 on white).
 *   money green      #15803D — reserved for money that has actually moved (5.01:1 with white).
 *
 * `navy`, `brand` and `accent` keep a DEFAULT so the existing `bg-navy`, `text-brand` and
 * `bg-accent` utilities all keep working; the numbered shades are for hover and emphasis.
 * Renaming a token here renames it in a hundred places, so the palette is retuned, not replaced.
 */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Dark slate, not navy: the authoritative typography colour of the whole system.
        navy: {
          DEFAULT: '#0e2438',
          900: '#08192b',
          800: '#0e2438',
          700: '#17324a',
          600: '#1f4a6b',
        },
        // Royal civic blue. The single "this advances your application" colour.
        brand: {
          DEFAULT: '#0072bb',
          700: '#005b95',
          600: '#0072bb',
          500: '#1e8ad6',
          50: '#eaf4fb',
        },
        // Money green. Deliberately NOT a button colour any more: green means a figure moved.
        accent: {
          DEFAULT: '#15803d',
          700: '#11662f',
          600: '#15803d',
          500: '#16a34a',
          50: '#f0fdf4',
        },
        // Champagne gold. Hierarchy and craft; never body text in its light shades.
        gold: {
          DEFAULT: '#c6a15b',
          700: '#8a6a1f',
          600: '#b8912f',
          500: '#c6a15b',
          300: '#e8d5a3',
          100: '#f7efe0',
        },
        // The page behind the cards. Crisp off-white so a white card reads as an object
        // rather than as a hole in the page, without the grey-on-grey of a darker canvas.
        surface: '#f7f9fc',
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
        // The hero's portal preview. A single deep shadow plus a hairline inner highlight reads
        // as frosted glass sitting on the banner without the multi-layer blur stacks that cost
        // paint time on low-RAM Android devices.
        glass: '0 24px 60px -30px rgba(8, 25, 43, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.7)',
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

# Ogeseous Microfinance Co. Ltd — Homepage & UI System Redesign

Civic-fintech edition: crisp off-white surfaces, royal civic blue `#0072bb`, champagne gold
hierarchy, accessible dark slate typography.

| File | Deliverable |
|------|-------------|
| `audit-and-risk.md` | **(a)** Weakness & risk table, UX/workflow audit (onboarding, verification, tracking), contrast-risk table, government-portal resemblance, prioritised backlog |
| `design-tokens.css` | **(b)** Design tokens as CSS custom properties + component recipes, with every contrast pair measured |
| `home-bootstrap5.html` | **(c)** Responsive Bootstrap 5 reference: Navbar, Hero, Trust Strip, Why Choose Us, 01–04 Timeline, Footer |
| `README.md` | **(d)** This file — implementation notes, mapping to source, mobile/RAM guidance |

Open `home-bootstrap5.html` directly in a browser — no build step. It links `design-tokens.css`
and Bootstrap 5.3 from a CDN.

---

## Where each section lives in the real application

The production site is **React 18 + Tailwind 3 + Vite**; Bootstrap is a handoff reference only
and is **not** a dependency of the app.

| Section | Source | Notes |
|---------|--------|-------|
| Sticky navbar (8 items, one line) | `src/components/Layout.tsx` | `whitespace-nowrap`, collapses at `lg` (1024px), skip link, `aria-current` |
| Wordmark | `src/components/Layout.tsx` → `Logo` | Split from `site.proseName` so the lockup and prose can never disagree; mark = `/favicon.svg` |
| Hero + glass portal preview | `src/pages/Public.tsx` → `Home` | Civic gradient, gold eyebrow, gold CTA, one-line trust pills, `.card-glass` |
| Why Choose Us | `src/pages/Public.tsx` | 4 cards, blue→gold top rule |
| Trust strip (RUCU / MKWAWA / IU) | `src/pages/Public.tsx` | Monochrome chips, eligibility disclaimer beside the names |
| 01–04 timeline | `src/pages/Public.tsx` (`STEPS`, `Home`) + `HowItWorks` | Connector rule at `lg` and up; gold halo on dark numerals |
| Footer | `src/components/Layout.tsx` | Structured contact rows, Track & verify column, "not a government portal" line |
| Tokens | `tailwind.config.js` + `src/index.css` (`:root`) | Same values in both; `design-tokens.css` mirrors them for non-Tailwind consumers |
| Section headings & gold rule | `src/pages/Public.tsx` → `Sec` | Shared by About, Contact, Legal, How It Works |

---

## Mobile & RAM-friendly implementation notes

**Nothing new was added to the dependency tree.** The redesign is markup and CSS; the app still
runs on `react`, `react-dom`, `react-router-dom`, `@supabase/supabase-js` plus lazily-loaded
`jspdf`/`papaparse`/`qrcode`. There is no animation library, no icon font, no carousel, no
Bootstrap runtime.

### 1. Bytes removed from the first paint
- **`logo.jpg` (428 KB) is no longer fetched on the homepage.** It was `loading="eager"` in the
  hero. Decoding a 1536×1536 JPEG allocates roughly **9.4 MB** of RGBA texture
  (`1536 × 1536 × 4`) before a single pixel is drawn — the exact class of allocation that gets a
  low-RAM Android tab killed. The hero is now HTML: **0 bytes, 0 decode**.
- The navbar mark is `/favicon.svg` — **234 bytes**, vector, scales to 36px without a decode.
- No web font is requested. `tailwind.config.js` lists `Inter` first, but no `@font-face` and no
  stylesheet link exist, so the browser renders in the system stack. Do **not** add a Google Fonts
  request for this design: a 200–400 KB font download is the largest single regression available
  to a page like this.

### 2. Paint cost discipline
- **One `backdrop-filter` layer**, on `.card-glass` only. Blur is the most expensive paint op a
  phone performs; nested/stacked blurs are what turn a hero into a dropped frame. The decorative
  `blur-2xl`/`blur-3xl` circles in the hero are `hidden md:block` — a 400px Gaussian on a 360px
  screen costs frames and adds nothing.
- The glass card is `rgba(255,255,255,.9)` rather than a translucent gradient: contrast never
  depends on what is behind it (≈14:1 for slate text), so a future banner change cannot silently
  break accessibility.
- Animations are `transform`/`opacity` only (`hover:-translate-y-0.5`), and
  `prefers-reduced-motion: reduce` already zeroes all durations in `src/index.css`.

### 3. Layout stability
- Explicit sizes on every fixed box (`h-9 w-9` mark, `h-9` timeline numerals, `h-1.5` progress
  bar) → no cumulative layout shift as fonts and content settle.
- `scroll-margin-top: 5rem` on `section[id]`/`div[id]` so the sticky header never covers an
  anchor target (`#why`, `#how`).
- Trust pills use `overflow-x-auto` instead of wrapping: one line at every width, no reflow.

### 4. Navigation budget
- Eight items need ~900 px; the desktop nav therefore starts at **`lg` (1024px)** and the drawer
  covers everything below. Two breakpoints (drawer ≤ 1023, single line ≥ 1024), not three —
  fewer states to test and no intermediate width where labels wrap.
- The drawer is plain state (`useState`), no focus-trap library; the toggle carries
  `aria-expanded`/`aria-controls`.

### 5. Runtime & data
- Public settings (`phone`, `email`, `address`, `hours`) are read through five tiny RPC calls,
  cached for 60 s, with a per-field fallback — one failed read degrades one row, not the block.
- Route-level code splitting is already in place (`App.tsx`); the landing page pulls the main
  chunk (~44 KB JS, ~40 KB CSS) and nothing else.
- No third-party scripts, no tag managers, no chat widget. If analytics are ever added, load it
  after `load` and keep it off the homepage hero path.

### 6. Guarding all of this
- `npm run verify` → typecheck + **169 tests** + production build. Run it before deploying.
- Recommended (backlog B8): add an axe/contrast check to CI so the three contrast regressions
  catalogued in `audit-and-risk.md` §C (green CTA, `slate-400` body text, 40% focus ring)
  cannot return.
- Rebuild before deploying: `dist/` is git-ignored and produced by `npm run build`, so whatever
  is on the server is only as current as the last build you ran.

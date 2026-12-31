# Homepage & UI System Audit — Ogeseous Microfinance Co. Ltd

**Audited:** the repository at `D:\Mkenya-Projects\ogeseous-microfinance` and the live deployment
at `https://ogeseousmicrofinance.store/` (deployed bundle `/assets/index-DlVt4D-R.js`,
stylesheet `/assets/index-BRaEB6R6.css` — byte-identical to this repo's build, so the repo *is*
production).

**Method:** source and bundle text search for the reported defects; WCAG 2.1 relative-luminance
calculation for every foreground/background pair the UI actually uses; migration and RPC source
read for every claim the copy makes about onboarding, verification and public tracking.

**Reported defects that were checked and are NOT present** (recorded so they are not
re-investigated): `Applicztion`, `Uhiversity`, `Guarentor`, `Accomodation` — **0 occurrences** in
source, in the deployed bundle, and in `dist/`. They exist only in older screenshots or printed
copies. The brand-name defect, however, is real and widespread: see **W1**.

---

## A. Weakness & risk table

| ID | Area | Weakness (evidence) | Risk if unaddressed | Sev | Status |
|----|------|--------------------|--------------------|-----|--------|
| **W1** | Brand name | `"Ogeeseous"` (extra `e`) in `<title>`, `meta description`, `og:title`, and **64 strings across 16 files**; 24 occurrences in the deployed JS. Domain, `404.html` and the DB constants all spell it **Ogeseous**. | Legal name, domain and page title disagree — the single most visible trust defect on a lending site; also splits SEO signals. | High | ✅ Fixed — global replace, 64 edits, verified 0 remaining |
| **W2** | Hero asset | `public/logo.jpg` is an AI poster: crown, globe, gold arrow, plus six service icons for **agro-finance, trucking, mobile money, savings** — services this student-loan product does not offer. Eager-loaded at 1536² on every homepage visit, and used as a 36px navbar mark (illegible). | Advertises lending the licence and product do not cover; slow first paint on low-end Android; looks like a clip-art brochure, not a lender. | High | ✅ Fixed — hero now a CSS/HTML glass portal preview (0 image bytes); navbar & footer use `favicon.svg`. `logo.jpg` retained only as the slot for a real wordmark |
| **W3** | CTA contrast | `.btn-primary` was `white` on `#16a34a` = **3.30:1** (AA needs 4.5:1). It carried "Apply for a Loan", "Check status" and every admin primary action. | The main action on the site fails accessibility on every screen it appears on. | High | ✅ Fixed — civic blue `#0072bb`, **5.10:1** |
| **W4** | Secondary text | `text-slate-400` `#94a3b8` on white = **2.57:1**, used **23×** for real information: "Not given", "Not in the register", "Read only", "no phone", table captions, "optional". | Systematic AA failure; the most common de-emphasis colour was the least readable. | High | ✅ Fixed — light surfaces → `slate-500` (4.76:1). Deliberately **kept** on the dark footer and admin sidebar, where `#94a3b8` on `#0e2438` = **6.20:1** ✓ |
| **W5** | Focus ring | `:focus-visible` used `ring-brand/40` → `#99c6e4` on white = **1.81:1**. SC 1.4.11 requires 3:1 for a focus indicator. | Keyboard users cannot see which control is focused — on a form-heavy loan application. | Med | ✅ Fixed — solid `ring-brand` (**5.10:1**) |
| **W6** | Navbar | Desktop nav appeared at `md` (768px): 6 links + 2 buttons + a 250px logo ≈ 900px of content in 736px, with **no `nowrap`** — "Track Application" and "How It Works" wrapped to two lines, jumping the header height and the links under the cursor. | Unstable layout on the most-used control; "Track Application" (the returning-student route) was the label that broke. | Med | ✅ Fixed — nav switches at `lg`, `whitespace-nowrap`, `gap-0.5`, `px-2.5`, two-line wordmark |
| **W7** | Hero trust pills | `sm:grid-cols-3` → three stacked rows below 640px, ragged baseline, competing with the headline. | The three trust signals read as body text, not as a credential line. | Low | ✅ Fixed — one line, `overflow-x-auto`, gold ticks |
| **W8** | Trust strip | `monogram()` takes the first letter of each token: **RUCU → "R", MKWAWA → "M", IU → "I"**. Three anonymous letters in tinted circles, with the real names below in 12px grey. | The institutions that give the product credibility were the least legible thing on the section. | Med | ✅ Fixed — full codes (`RUCU` `MKWAWA` `IU`) + name, monochrome slate chips, disclaimer beside them |
| **W9** | Footer contact | One dead sentence: **"Contact details are being updated."** — no number, no address, no hours, no route. Confirmed live in the deployed bundle. | A lender that cannot be contacted reads as either fake or abandoned; also the exact string you asked to remove. | High | ✅ Fixed — structured `Phone / Email / Office / Working hours` rows (label survives an empty value), "Write to us", and a Track & verify channel column |
| **W10** | Copy accuracy | Homepage step 01 said registration asks for *"name, **email address**, phone number and a password"*. It actually asks for **name, phone number, 4-digit PIN** (`Auth.tsx` Register). Privacy page claimed *"Your **email address** and password hash"* — students get a synthetic `@ogeseous.local` address nobody can read. | The privacy statement does not describe the system — the one page that must be exact. | High | ✅ Fixed — both rewritten to what the code does |
| **W11** | Terminology drift | Register: "4-Digit PIN" / "Confirm PIN" / "PINs do not match". Login: label **"Password"**, button **"Forgot password"**, errors **"That phone number and password…"**. One form serves students (PIN) and staff (password). | A student who has a PIN is told to enter a password; the "forgot" path is email-only and cannot reset a PIN at all. | Med | ✅ Fixed (copy) — label "Password or 4-digit PIN", phone-branch errors say PIN, sign-in help names both. Structural fix in backlog (B2) |
| **W12** | Colour semantics | The same green was both **primary CTA** and **"money that moved"** (outstanding balance, paid-off loan). | "Pay now" and "you are behind" share a colour; neither reads as money-verified. | Med | ✅ Fixed — blue = actions, green = money only |
| **W13** | Tracking copy vs. reality | `track_application()` counts **all** callers: `>= 120 lookups/min` **globally**, then raises *"Too many lookups from this network…"* (`014` §17). There is no per-network counter. | The message promises a protection that does not exist, and one busy minute blocks **every** student with no per-caller recovery path. | Med | ✅ Page copy fixed · ⏳ server fix in backlog (B3) |
| **W14** | Gold-on-tint | `#8a6a1f` on `#f7efe0` = **4.41:1** — a pair this redesign would naturally have created for the note callouts. | A new AA failure introduced by the new palette. | Low | ✅ Caught during design — navy ink on gold tint (13.7:1) |
| **W15** | Portal resemblance | Civic blue + institutional cards + "Application Verification" / "Track Application" language sits close to an e-RITA-style government service. | Reads as a state portal → students expect official/authorised status the institution does not have; also weakens commercial brand recall. | Med | ✅ Mitigated — see §D |
| **W16** | Dead-end contact | With no published email, the contact form validates, opens nothing, and reports *"No message was delivered."* Honest, but the visitor has nowhere to go. | Abandoned enquiries at exactly the moment a student is willing to talk. | Med | ⏳ Partially mitigated (footer route + "Write to us"); ticket endpoint in backlog (B1) |

---

## B. UX & workflow review (onboarding, verification, tracking)

### B1. Onboarding — "no email confirmation step"

**What the system actually does** (migration `014`, `Auth.tsx`): students register with **phone +
4-digit PIN**; no email address is collected, no confirmation mail or SMS is sent, and the
dashboard is reachable immediately. Identity is confirmed later against the **RUCU register**
inside step 1 of the application. Staff accounts use a real email + password and *are* subject to
Supabase's email confirmation (the code names the exact setting to turn off if a session does not
come back).

**Why this is defensible:** a confirmed inbox proves nothing the register has not already proved,
and an SMS code in front of every applicant contradicts the "finished signup lands on the
dashboard" requirement.

**Why it is still a UX risk:** a student who has just created an account, and who has used every
other service that says "check your messages", will wait for a message that is never coming.

**Recommended copy/fallbacks (applied where the copy lives):**
- Homepage step 01 now states it plainly: *"no email address to give and no confirmation email or
  SMS to wait for — sign in straight away"*.
- On the Register screen, add one line under the button (backlog): **"You will not receive a
  confirmation message. Your account is active as soon as you sign in."**
- **Receipt fallback:** send the application number by SMS at submission. The SMS infrastructure
  already exists (`039`, `send-sms-reminders`), and today the number appears only after signing
  back in — a student who closes the tab has nothing to quote to the office.

### B2. Read-only verified fields — no visible route to a fix

**What the system does:** RUCU matches are copied from the register and frozen on the application;
students cannot edit them (`guard_protected_columns()`), which is correct — the file must not be
able to contradict the register. Non-RUCU students self-declare and staff confirm later.

**The weakness:** "cannot be edited" is presented as a property, not as a process. There is no
"this is wrong" control anywhere on the read-only block, so a student whose register row is wrong
has only the phone number of an office that has not published one (W9).

**Recommended support-ticket / correction-request flow:**

| Field | Notes |
|-------|-------|
| `ticket_type` | `CORRECTION`, `DOCUMENT`, `PAYMENT`, `ACCOUNT`, `OTHER` |
| `application_id` | defaulted from the signed-in student's current application |
| `field` + `current_value` + `requested_value` | for `CORRECTION`, prefilled from the read-only block |
| `status` | `OPEN → WITH_STAFF → WAITING_STUDENT → RESOLVED / REJECTED` |
| `audit` | every transition written to the existing `audit_logs` table with the acting staff member |

- Staff queue: a **Support** section in the admin console for `MANAGER`/`SUPER_ADMIN` (mirrors the
  existing `ADMIN_SECTIONS` pattern and RLS style).
- Student-facing copy on the read-only block (recommended wording):
  > **These details come from the RUCU register and cannot be edited here.** If one is wrong,
  > raise a correction request from your dashboard — a member of staff checks it against the
  > register and updates it. Nothing about your application changes until they do.
- SLA line: *"We answer correction requests within 2 working days."* — only publish a number the
  office will actually keep.

### B3. Six-step application

**Already correct and worth keeping:** every step saves itself, a draft is invisible to staff
until the final submit, and the wizard says so. **Recommended additions:**
1. A persistent step indicator (`1 Student · 2 Contact · 3 Loan · 4 Guarantor · 5 Documents ·
   6 Review`) with the current step marked `aria-current="step"` — the wizard has six screens and
   no map.
2. "Saved at 14:32" confirmation text rather than a toast that disappears before it is read.
3. Keep the **draft ≠ submitted** language verbatim; it is the single most load-bearing sentence
   on the form.

### B4. Public tracking (`/track`) — privacy & rate limiting

**What is already right (verified in `014` §17 and `TrackPublic.tsx`):**
- Two factors are required: application number **and** the phone number on the account. A
  forwarded screenshot carries neither pair.
- The payload is thin by construction — status, two dates, masked name, documents outstanding.
  Amount, full name, registration number, purpose, guarantor and document paths are **not
  returned by the SQL**, so no future render can leak them.
- Zero rows is returned for a wrong number *or* a wrong phone, so the page is not an oracle for
  guessing valid application numbers.
- A global rate limit exists (120/min) and every call writes an audit row.

**What to fix:**
1. **W13 wording** — until the server counts per caller, say what is true:
   *"Repeated lookups are limited to protect every student's file"* (applied), rather than
   "from this network".
2. **Per-caller limiting** — move the counter to a per-IP or per-token bucket (edge function or
   `request.jwt.claims`-based key), so one blocked visitor cannot block all visitors.
3. **Lockout UX** — the SQL raises an exception; the page should render a calm state with a
   countdown, a "still stuck → raise a request" link, and no retry button that is guaranteed to
   fail.
4. **Never add fields.** The temptation at every status review is "just show the amount". The
   answer is the sign-in path, which already exists.

### B5. Contact placeholders

Structured rows replace the single dead sentence (W9). Each row keeps its label when empty
(`Not published yet`), so the block reads as a directory with two gaps. The values come from
`app_settings` via `public_setting()` and can be filled at **/admin/settings** with no redeploy —
**this must happen before the service is advertised** (see backlog B0).

---

## C. Contrast risks in light & glassmorphism cards — exact tokens

| Pair | Value | Ratio | Verdict | Token to use instead |
|------|-------|-------|---------|----------------------|
| White text on primary button | `#16a34a` *(was)* | 3.30:1 | ✗ AA | `--civic-blue: #0072bb` → 5.10:1 |
| Secondary text on white | `#94a3b8` *(was, 23×)* | 2.57:1 | ✗ AA | `--slate-500: #64748b` → 4.76:1 |
| Focus ring on white | `brand/40` *(was)* | 1.81:1 | ✗ 1.4.11 | solid `#0072bb` → 5.10:1 |
| Gold text on gold tint | `#8a6a1f` on `#f7efe0` | 4.41:1 | ✗ AA | `--slate-900` on gold tint → 13.7:1 |
| Light gold on light end of banner | `#e8d5a3` on `#0072bb` | 3.31:1 | ✗ AA | gold only on `#003a5f` end → 7.71:1 |
| Body on off-white canvas | `#334155` on `#f7f9fc` | 9.8:1 | ✓ AAA | — |
| Headings on white | `#0e2438` on `#ffffff` | 15.8:1 | ✓ AAA | — |
| Banner sub-copy | `#eaf4fb` on `#0072bb` | 4.57:1 | ✓ AA | never use `white/90` (4.40:1) |
| Footer secondary | `#94a3b8` on `#0e2438` | 6.20:1 | ✓ AA | — |

**Rules for glass cards (`.og-card-glass` / `.card-glass`):**
1. **Minimum 90% white** behind text. At `bg-white/80` over `#0072bb` the effective background is
   `#3399d1`, which drops slate-900 text to ~5.9:1 — survivable for headings, but the card also
   inherits a blue cast that makes status chips look wrong. 90% keeps the background ≥ `#e9f1f8`
   (≈14:1).
2. **One blur layer.** `backdrop-filter` is the most expensive paint operation available to a
   low-RAM phone; stacked blurs on nested elements are what turn a hero into a dropped frame.
3. **No text sits directly on the gradient.** Everything readable is inside the card or on the
   dark end of the banner.
4. **Reduced transparency:** add `@media (prefers-reduced-transparency: reduce) { .og-card-glass {
   backdrop-filter: none; background: #ffffff; } }` when the target browsers are confirmed.
5. **Never place gold on the light end of the banner** (3.31:1) — gold ticks and rules live on
   `--banner-dark` or inside white surfaces where `--gold-700` (5.04:1) applies.

---

## D. Government-portal resemblance — keep it a commercial microfinance

**The risk:** royal civic blue + institutional cards + "Application Verification", "Track
Application" and university codes is the exact visual grammar of an e-RITA-style government
service. Two concrete harms: (1) a student may read the site as *officially authorised* status it
does not hold, and (2) the commercial brand becomes invisible, so the institution competes on
trust it cannot claim rather than on the product it actually has.

**Mitigations applied in this redesign:**
| Signal | Government look | Applied here |
|--------|-----------------|--------------|
| Emblem/seal | Coat of arms, crest, flag | None. Single-letter mark on a civic-blue tile; **no state symbols anywhere** |
| Colour | Flat institutional blue, no second hue | Champagne gold rules, eyebrows and timeline halos — unmistakably commercial |
| Typography | Uniform, bureaucratic | Gold eyebrow rule, wordmark lockup (`Ogeseous` / `MICROFINANCE CO. LTD`), marketing tagline retained |
| Voice | "Submit your request to the Authority" | "Apply for a Loan", "Student Loans for a Brighter Future", "A private microfinance institution — not a government portal" (footer, added) |
| Institution logos | Official crests | **Monochrome text codes** — also avoids using RUCU/MKWAWA/IU marks without permission |
| Legal posture | Implied official status | "Applying is not approval — a member of staff reviews every application" on the hero, trust strip and footer |

**Do not add, in future iterations:** national flags or emblems, "Government of Tanzania" /
"Ministry" / "Authority" wording, official-seal frames, `.gov`-style breadcrumb bars, or
university crests without a written licence.

---

## E. Prioritised backlog

| # | Item | Pri | Note |
|---|------|-----|------|
| B0 | Publish phone, email, office and hours in **/admin/settings** (or `site.contact`) | **P0** | Every fix above still renders `Not published yet` until this happens |
| B1 | Support-ticket / correction-request table + student button on read-only fields + admin queue | **P0** | §B2 — closes the only dead end left in the journey |
| B2 | One credential name across Register/Login ("4-digit PIN" for students, "password" for staff), and a PIN-specific recovery path | P1 | §B1/W11 |
| B3 | Per-caller rate limit for `track_application()` + calm lockout state with countdown | P1 | §B4/W13 |
| B4 | SMS receipt of the application number at submission | P1 | Existing SMS infra (`039`) |
| B5 | Commission a real wordmark; retire `logo.jpg` | P1 | W2 |
| B6 | Official privacy & terms review (page already flags itself as a draft) | P1 | Legal exposure |
| B7 | Open Graph image 1200×630 with the wordmark | P2 | Social cards currently render no image |
| B8 | Contrast lint in CI (`eslint-plugin-contrast` / axe) so W3–W5 cannot return | P2 | |

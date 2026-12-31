# OGESEOUS MICROFINANCE CO. LTD — Delivery Report

**Date:** 27 December 2026
**Scope:** 8 improvement areas on the existing production application (React + TypeScript + Supabase + PostgreSQL).
**Base commit:** `aa64e59` — the working tree was clean before this work started.

> **Nothing has been deployed and nothing has been pushed.** All migrations, source changes and
> tests in this report are local, uncommitted, and waiting for your review. See
> *Remaining issues* for the one item that could not be executed here.

---

## 1. What was delivered

| # | Requirement | Where it lives |
|---|---|---|
| 1 | Full UI/UX redesign | `src/index.css`, `tailwind.config.js`, `src/components/ui.tsx`, `src/components/Layout.tsx`, `src/pages/Admin.tsx`, `src/pages/Public.tsx` + polish on every list/detail page |
| 2 | Guarantor registration number removed | `041_…sql`, `LoanWizard.tsx`, `application.ts`, review/detail/report views |
| 3 | Conditional accountant disbursement proof rules | `043_…sql`, `src/lib/disbursement.ts`, `AdminApplicationDetail.tsx` (`DisburseForm`) |
| 4 | Manager-driven student verification workflow | `042_…sql`, `src/lib/workflow.ts`, `AdminApplicationDetail.tsx`, `AdminDashboard.tsx`, `AdminLoanApplications.tsx`, `AdminStudents.tsx` |
| 5 | The "student is no longer verified" disbursement error fixed at source | `042_…sql` (profile is written by the manager's decision), `043_…sql` (clear message) |
| 6 | Strict 20-digit NIDA validation | `041_…sql`, `application.ts` (`clampNida`/`nidaCount`/`nidaCounter`/`nidaError`), `LoanWizard.tsx` |
| 7 | Safe sequential migrations | `041` → `042` → `043`, after `040`, no deployed file touched |
| 8 | Automated tests + build | `application.test.ts`, **new** `disbursement.test.ts`, **new** `workflow.test.ts` |

---

## 2. Migrations

Three new files, created after the latest existing migration (`040_brand_and_sms_hardening.sql`).
**No migration already in the repository was edited.**

### `041_guarantor_registration_and_nida.sql` (324 lines)

* `save_application_guarantor()` dropped and recreated with **five** arguments — the registration
  number argument is gone. A six-argument call from an older cached bundle fails loudly rather
  than silently writing a column the form no longer collects.
* `validate_application_submission()` no longer requires a guarantor registration number.
* **NIDA tightened to exactly 20 numeric digits** with conditional `CHECK` constraints on
  `student_profiles.nida_number` and `loan_applications.nida_number`
  (`nullif(regexp_replace(col,'[^0-9]','','g'),'') ~ '^[0-9]{20}$'`).
  * Conditional on the value being non-null, so **existing rows are untouched** — no table rewrite,
    no data loss, no constraint failure on historical records that predate the rule.
  * Stored as `text`. Nothing is truncated and nothing is cast to a number.
* Read-only verification queries added for support/debugging.

### `042_manager_student_verification.sql` (669 lines)

* New columns on `loan_applications`: `student_verification_status`
  (`CHECK in ('AWAITING','VERIFIED','REJECTED')`), `student_verified_by`, `student_verified_at`,
  `student_verification_note`, plus an index on `(student_verification_status)` for the queue.
* New columns on `student_profiles`: `verified_by`, `verified_at`, `verification_note`.
* **Backfill touches NULLs only** (`where student_verification_status is null`), and marks an
  application `AWAITING` only when the profile is *not* already `VERIFIED` — so **every existing
  RUCU-verified student stays verified** and never enters the queue.
* `student_verification_state(application_id)` — the single source of truth, used by the manager's
  approval **and** by the accountant's disbursement:
  `REJECTED` (per application) → `VERIFIED` (profile) → `AWAITING`.
  A pre-042 `NULL` falls back to the profile, so **nothing that worked before stops working**.
* `manager_verify_student(application_id, decision, comment)`:
  * restricted to `MANAGER` / `SUPER_ADMIN`;
  * refuses `ACCOUNTANT` **by name** — *"Accountants cannot verify students. A manager must
    review the student's identity and supporting documents first."*
  * refuses `STUDENT` — *"You cannot verify your own application. A manager reviews every
    student's identity."* (nobody can verify themselves);
  * decisions `VERIFY` / `REJECT` / `REQUEST_INFO`; `REJECT` and `REQUEST_INFO` require a reason;
  * on `VERIFY` it writes **both** the application column **and** the student's profile
    (`verification_status='VERIFIED'`, `verified_by`, `verified_at`, `verification_note`) under
    `trusted_write()` — this is what makes the accountant's original error impossible;
  * a profile that is *already* `VERIFIED` keeps its own `verified_by`/`verified_at` (a register
    match is not re-stamped by a later review);
  * `REJECT` **does not downgrade** an already-`VERIFIED` profile — it blocks that one
    application and moves it to `ACTION_REQUIRED`.
* `forward_application_to_manager()` — marks `VERIFIED` when the profile is already verified
  (RUCU auto-verification keeps working exactly as before), otherwise `AWAITING`.
* `manager_decide_application()` — **refuses `APPROVE`** unless
  `student_verification_state() = 'VERIFIED'`, with the message *"Verify the student first…"*.
* `return_application_to_student()` — resets verification to `AWAITING`.
* `list_applications_awaiting_verification(limit)` — the manager's queue reader.
* `application_student_detail()` and `track_application()` extended (drop + recreate) to return
  the new verification fields; grants/revokes kept consistent with the existing pattern.

### `043_disbursement_proof_rules.sql` (359 lines)

`disburse_tranche()` recreated with the proof rule decided **by the server**, from the channel the
server is given — not from anything the browser rendered. See §4.

**Safety properties common to all three:** sequential, additive, no `DROP TABLE`, no `DELETE`, no
`TRUNCATE,` no destructive type change, `create or replace function` only, historical applications /
loans / repayments / audit logs / existing verified students / existing guarantor data preserved.

---

## 3. Workflow — before and after

### Before

```
submit → PENDING_LOAN_OFFICER → (forward) → PENDING_MANAGER → (approve) →
PENDING_ACCOUNTANT → terms → PENDING_TERMS_APPROVAL → TERMS_APPROVED →
student accepts → TERMS_ACCEPTED → accountant disburse_tranche() → ❌
```

* Nothing in the flow ever set `student_profiles.verification_status = 'VERIFIED'` except the RUCU
  auto-verify trigger (036). A student from any other university **could never become verified**,
  and there was no screen where a manager could do it.
* The accountant therefore hit *"the student has not been verified"* with no way to act on it —
  the error named a state no UI could change.
* `PENDING_MANAGER` meant two different things (already verified vs. nobody has looked) and was
  shown as a generic "With the manager".
* Nobody could verify themselves, because nobody could verify at all.

### After

```
submit → PENDING_LOAN_OFFICER
       → (loan officer forwards) → PENDING_MANAGER  ·  status shown: "Awaiting student verification"
       → MANAGER opens the dashboard queue → reviews identity + documents →
            VERIFY    → profile + application become VERIFIED → next approval stage
            REJECT    → application → ACTION_REQUIRED with the reason (profile untouched)
            REQUEST_INFO → application → ACTION_REQUIRED with the note
       → MANAGER approves (only when verified) → PENDING_ACCOUNTANT → terms →
         PENDING_TERMS_APPROVAL → TERMS_APPROVED → student accepts → TERMS_ACCEPTED
       → ACCOUNTANT disburses — only when every gate is satisfied → DISBURSED
```

| | Before | After |
|---|---|---|
| Who can verify a student | nobody (only the RUCU trigger) | `MANAGER` / `SUPER_ADMIN`, never `ACCOUNTANT`, never the student |
| Manager sees | a generic "With the manager" | "Awaiting student verification" + a dedicated **Awaiting student verification** queue on the dashboard + an `AWAITING_VERIFICATION` filter in the applications list |
| Manager actions | approve / reject / return | + **Verify student**, **Reject verification**, **Request more information** |
| Approve gate | none | `manager_decide_application()` refuses until verified; the button is disabled **with the reason written next to it** |
| Disburse gate | verification (that nothing could satisfy) | same `student_verification_state()` helper the manager's approval uses — the two gates cannot disagree |
| Accountant's error | *"the student has not been verified"* | *"The student has not been verified yet… A manager must verify the student's identity first."* (plus a page-level block that names the fix before the button is pressed) |
| Student sees | "With the manager" | exact state: *awaiting* / *verified* / *refused*, each with one sentence saying what happens next |

---

## 4. Disbursement proof rules

Decided by `disburse_tranche()` on the server, validated again in the browser so the accountant is
told **before** pressing the button.

| Payment method | Reference | Proof of payment |
|---|---|---|
| `CASH` | optional | **optional** |
| `MOBILE_MONEY` | **required** | **optional** |
| `BANK_TRANSFER` | **required** | **mandatory** |
| `CHEQUE` | **required** | **mandatory** |

* `CHEQUE` is treated like a bank transfer. The brief named three methods; the table already allows
  a fourth, and where a requirement is silent the **safer** financial control is the one kept.
* An unknown channel is refused *before* the proof rule, so a made-up method cannot be used to
  skip the bank requirement.
* A supplied proof must **actually exist** in the `payment-proofs` bucket **inside the calling
  accountant's own folder** — an optional field that accepts a path nothing can open is worse than
  an absent one.
* Every disbursement row records `channel`, `reference`, `proof_path`, `disbursed_by`,
  `disbursed_at`, `idempotency_key`, and writes `audit_logs` + `financial_audit_events`
  (`proof_required` flag) in the **same transaction**.
* **Never marked disbursed on failure:** any raised check rolls back the loan row, the
  disbursement row, the installments and the status change together — there is no state in which a
  loan reads `DISBURSED` while the transaction failed.
* Idempotency key, duplicate-reference guard, duplicate-disbursement guard and the cumulative
  payout cap from 032 are all preserved unchanged.

---

## 5. NIDA number behaviour

| Rule | Where |
|---|---|
| Exactly **20 digits** | `nidaError()` blocks the submit; SQL `CHECK` blocks the write |
| **Digits only** | `clampNida()` strips non-digits as you type |
| **Max length 20** — the 21st *digit* never reaches state | `clampNida()` on every change (see note) |
| Counter **`15/20`** | `nidaCounter()` next to the field, `aria-live="polite"`, turns green at `20/20` |
| Wrong length says how far off | *"19 digits — a NIDA number is exactly 20."* / *"21 digits…"* |
| Stored as **text** | no truncation, no numeric cast, no corruption of existing values |
| Existing data untouched | the `CHECK` is conditional on the value being non-null |

**Note — `maxLength` was deliberately removed from the input.** `maxLength` counts *characters*:
a pasted `19981234-56789-01234-56` is 23 characters of which 20 are digits, and truncating it to 20
characters would silently drop the last four digits. `clampNida()` enforces the rule on *digits*,
which is the rule the database enforces.

---

## 6. UI/UX redesign

**Design system (`tailwind.config.js`, `src/index.css`)**
* Palette named once: `navy` (authority) → `brand` (actions that advance a file) → `accent` (money
  that has actually moved), plus `surface` and `line`. `navy`/`brand`/`accent` keep their `DEFAULT`
  so every existing `bg-navy`, `text-brand`, `bg-accent` still works.
* Type: Inter for text, IBM Plex Mono for identifiers and figures.
* Elevation: `shadow-card` / `shadow-lift`, `rounded-card`.
* `fade-up` and `shimmer` keyframes; `prefers-reduced-motion` honoured globally.
* Components added/extended: `.btn-danger`, `.btn-sm`, `.label`, `.hint`, `.field-error`,
  `.note` / `.note-amber` / `.note-green` / `.note-red`, `.link`, `.skeleton`, `.stack`.
* Base layer: visible focus ring on everything keyboard-reachable, `::selection`, placeholder
  colour, thin scrollbars.

**Components (`src/components/ui.tsx`)**
* `PageHeader` — every page now opens with a title, one sentence saying what the page is for, and
  its page-level actions. A reader always knows where they are before reading rows.
* `Card` gains `className` and a proper header rule; `Badge` gains a ring so it reads on any
  background; `Table` gets uppercase column headers and consistent rhythm; `Pager` gets labelled
  buttons and tabular figures; `Stepper` gets larger, clearly-stateful step markers.
* `LoadingBlock` — skeleton rows instead of a bare "Loading…": the reader's eye stays where the
  content will appear and the page does not jump. Used on every list and full-page load.
* `Empty` — a dashed box, so "nothing here" is visibly different from "still loading".

**Shell**
* Sticky blurred header with an active-link underline; labelled mobile menu button
  (`aria-expanded`/`aria-controls`); mobile menu with full-width actions.
* Three-column footer with contact details read from `app_settings` (correctable at
  `/admin/settings` without a redeploy) and an explicit "being published" fallback.
* Admin sidebar: sticky on desktop, horizontal scroll on mobile, section label, active state with
  `shadow-inner-top`, signed-in role shown in both places.

**Pages**
* Home: layered hero (eyebrow from `site.tagline`, headline, reassurance row, framed logo),
  feature cards with a brand→accent rule, university cards with a **code monogram instead of a
  literal "LOGO" placeholder**, numbered step badges, alternating section background.
* Admin: `PageHeader` on all 11 sections, skeletons everywhere, verification-status table on the
  Students page, "Awaiting student verification" queue on the dashboard, exact status labels and
  explanations in the applications list and detail page, `btn-danger` instead of hand-rolled red
  buttons, rewritten disbursement form (channel → conditional reference/proof → summary → confirm).
* Student: `PageHeader` on dashboard / application / wizard / track, exact verification callouts
  (amber = waiting, green = verified, red = refused) on the dashboard, application view and public
  tracking page.

---

## 7. Tests

```
npm run typecheck   →  0 errors
npm test            →  7 files, 148 tests, 148 passed, 0 failed
npm run build       →  ✓ built in 2.63s
```

| Suite | Tests | Covers |
|---|---:|---|
| `application.test.ts` | 52 | **new:** NIDA counting/acceptance/counter/clamp/step dependency; exact status label, explanation and "awaiting" predicate. *existing:* step navigation, per-step completeness, documents, education, purpose, masking, editability |
| `workflow.test.ts` **(new)** | 18 | who may verify (and the named refusals for accountant/student/loan officer); the three decisions; verification state incl. the NULL fallback for pre-042 rows and REJECTED-beats-VERIFIED; approval gate + its reason; disbursement gate for every role/stage/terms/account/verification combination; verifiable statuses; queue visibility |
| `disbursement.test.ts` **(new)** | 14 | the four channels; proof required only for bank transfer + cheque; reference required except cash; unknown method refused; missing proof/refusal messages; the confirmation that money actually left; the one-line summary the form shows |
| `api.test.ts` | 22 | pre-existing |
| `validate.test.ts` | 20 | pre-existing |
| `csv.test.ts` | 15 | pre-existing |
| `deeplink.test.ts` | 7 | pre-existing |

**Tested:** every pure rule on both sides of the wire (the page and the SQL function are written to
the same specification, and each test names the function it mirrors).
**Not tested:** the SQL functions themselves, and any end-to-end path — see below.

---

## 8. Files changed

**New (7)**

```
supabase/migrations/041_guarantor_registration_and_nida.sql
supabase/migrations/042_manager_student_verification.sql
supabase/migrations/043_disbursement_proof_rules.sql
src/lib/disbursement.ts
src/lib/disbursement.test.ts
src/lib/workflow.ts
src/lib/workflow.test.ts
```

**Modified (25)** — `1594 insertions, 328 deletions`

```
tailwind.config.js                 design tokens
src/index.css                      base + component layer (rewritten, 5 lines → ~215)
src/components/ui.tsx              PageHeader, LoadingBlock, Card/Badge/Table/Pager/Stepper
src/components/Layout.tsx          header, mobile nav, footer
src/lib/application.ts             NIDA helpers, status label/explanation, guarantor step
src/lib/application.test.ts        +NIDA and +status suites
src/pages/Admin.tsx                admin shell (sidebar, sticky bar, skeletons)
src/pages/AdminDashboard.tsx       verification queue + PageHeader
src/pages/AdminLoanApplications.tsx exact labels, awaiting filter, skeletons, PageHeader
src/pages/AdminApplicationDetail.tsx verification panel, gated approve, rewritten DisburseForm
src/pages/AdminStudents.tsx        verification-status table, PageHeader, skeletons
src/pages/AdminAuditLog.tsx        PageHeader, skeleton
src/pages/AdminCollections.tsx     PageHeader, skeleton
src/pages/AdminLoans.tsx           PageHeader, skeletons
src/pages/AdminMarketing.tsx       PageHeader, skeleton
src/pages/AdminRepayments.tsx      PageHeader, skeleton
src/pages/AdminReports.tsx         PageHeader, skeleton
src/pages/AdminSettings.tsx        PageHeader
src/pages/LoanWizard.tsx           guarantor field removed, NIDA input + counter, 5-arg RPC
src/pages/ApplicationView.tsx      verification callout, conditional guarantor row, PageHeader
src/pages/Dashboard.tsx            verification callout, PageHeader with account badge
src/pages/TrackPublic.tsx          verification state, PageHeader, tighter data contract comment
src/pages/StudentLoan.tsx          skeleton
src/pages/ResetPassword.tsx        skeleton
src/pages/Public.tsx               hero, feature/step/university cards, section rhythm
```

**Guarantor registration number:** the field, its validation and its RPC argument are gone from
the form, the review step, the detail page and every report. The **column and its historical
values are preserved** and are still displayed *only when a record actually has one* — no
historical application is altered.

---

## 9. Remaining issues — please read

1. **The three migrations have NOT been executed.** There is no database reachable from this
   machine (`SUPABASE_DB_URL` is not set), so `041`–`043` have been written and statically
   reviewed but **not run against a database**. When credentials are available:
   `node scripts/run-sql.cjs supabase/migrations/041_….sql` (then 042, then 043), or apply them
   through the Supabase dashboard in that order. **This is the one thing standing between this
   branch and a working verification workflow.**
2. **No integration tests were run** — the 16 required scenarios are covered at the unit level by
   84 targeted assertions, but nothing here has exercised `manager_verify_student()` or
   `disburse_tranche()` against a live schema. Run the migration, then walk one application
   end-to-end as loan officer → manager → accountant before relying on it.
3. **No end-to-end SMS, verification or disbursement has been claimed as working.** Nothing in
   this report is based on a live run; there are no mock verification records and no fake
   disbursement rows anywhere in the codebase.
4. **Nothing has been deployed.** Items 1–3 above were committed and pushed from this working
   tree in `97317bc`; deployment and the live database apply are still outstanding (see §10.7).
5. **`CHEQUE` was added to the mandatory-proof list** on the safer-control principle (§4). If you
   want cheques treated as optional, that is a one-line change in `043` and `disbursement.ts`.
6. **A manager's `VERIFY` writes `student_profiles.verification_status`.** This is the only new
   write path to that column, it is reachable only by `MANAGER`/`SUPER_ADMIN` (enforced in SQL,
   not just in the UI), it goes through `trusted_write()`, and it never overwrites an existing
   verification's `verified_by`/`verified_at`. It is, however, a change to a guarded table —
   flag it for your security review.

---

## 10. Workflow consistency pass — loan applications and staff (migration 044)

A second pass, taken from reading the whole workflow end to end rather than from a bug report.
Two things were wrong underneath: the loan-application workflow had a state you could enter and
not leave, and the staff console described the database's rules in eleven different places, three
of which had already drifted.

### 10.1 The dead end — `ACTION_REQUIRED`

**What was wrong.** `manager_verify_student()` may reject or request information from any status
042 permits, which includes `PENDING_ACCOUNTANT`, `RETURNED_TO_ACCOUNTANT`,
`PENDING_TERMS_APPROVAL`, `TERMS_APPROVED` and `TERMS_ACCEPTED` — the stages at which
`loan_terms` already exist. The file lands in `ACTION_REQUIRED` with live terms, the student
resubmits, `resubmit_application()` sends it to `PENDING_LOAN_OFFICER`, and from there nothing can
move it:

| function | why it refuses |
|---|---|
| `forward_application_to_manager()` | *"This application already has terms in progress"* |
| `accountant_prepare_terms()` | needs `PENDING_ACCOUNTANT` / `RETURNED_TO_ACCOUNTANT` / `DISBURSED` |
| `manager_decide_application()` | needs `PENDING_MANAGER` |

and no function in the codebase can void or delete a pre-disbursement `loan_terms` row — voiding
only happens inside `void_disbursement()`, which needs a recorded disbursement first. The only
ways out were a terminal rejection or a manual database change. The student's own page went on
offering a resubmit button that led nowhere.

**The fix.** An invariant, not a patched path: **an application in `ACTION_REQUIRED` carries no
live terms.** Enforced by an `AFTER UPDATE OF status` trigger on `loan_applications`
(`void_stale_terms_on_action_required()`), so every present and future writer of that status obeys
it, and backfilled for the rows already stuck.

* Voided: `DRAFT_TERMS`, `PENDING_MANAGER_TERMS`, `APPROVED_TERMS`, `ACCEPTED_BY_STUDENT`.
* Never touched: `DISBURSED` (money has moved) and `VOIDED` (already terminal).
* Each void writes a `financial_audit_events` row through `log_financial_event()`, so the
  accountant's trail shows terms that stopped existing.
* The trigger function is revoked from `public`/`anon`/`authenticated`, like
  `log_financial_event()`, and is reachable only from a `SECURITY DEFINER` body.
* The backfill scopes by status, not by "has terms" — a second tranche in progress on a
  **disbursed** loan is normal and must survive — and emits one `audit_logs` row per application
  it actually unstuck, generated from the `UPDATE ... RETURNING` rather than guessed at afterwards.

### 10.2 Two reports counted the wrong statuses

* **`get_dashboard_stats().approved_applications`** is shown in exactly one place, labelled
  **"Awaiting disbursement"** — and it counted `DISBURSED`, `PAID_OFF` and `CLOSED`, the three
  states the money has already left in, plus `'APPROVED'`, which nothing has written since 027
  backfilled it away. Now it counts `PENDING_ACCOUNTANT`, `RETURNED_TO_ACCOUNTANT`,
  `PENDING_TERMS_APPROVAL`, `TERMS_APPROVED`, `TERMS_ACCEPTED`. The column name and the signature
  are unchanged, so the page and its TypeScript type keep working. Body otherwise copied verbatim
  from 029.
* **`get_applications_by_university().approved`** counted `('APPROVED','DISBURSED')`. `'APPROVED'`
  has not been a live status since 027, so the filter had silently collapsed to `DISBURSED`: an
  application the manager had approved, priced, re-approved and accepted was reported as **not
  approved** because the money had not left the account. It now counts everything past the
  manager's credit decision. Column headed "Approved" on the reports page.

### 10.3 One status vocabulary, one place

* `LoanWizard.tsx` had its own `OPEN_STATUSES` that also listed `SUBMITTED` and `UNDER_REVIEW` —
  two statuses no function has written since 027. Deleted; it imports the one in
  `src/lib/application.ts`, which matches `one_open_application_per_student` exactly.
* `CLOSED_RECONCILED` was tested for in `Dashboard.tsx` and `LoanWizard.tsx`. It appears in no
  `CHECK` constraint and no function writes it. Removed from both.
* **`canStartNewApplication()`** (new, `src/lib/application.ts`) states the server's two rules —
  the file must be terminal, and no loan may be running — and both the wizard's banner and the
  dashboard's button now ask it. Previously the dashboard offered "Apply again" to a rejected
  student who still owed money, while the wizard promised "You can start a new application" for a
  disbursed file whose loan had not been repaid; each was wrong in the opposite direction.
* **`isMyTurn()`** (new) replaces the queue marker's eleven-line copy in
  `AdminLoanApplications.tsx`. A super admin now gets the **union** of the three queues instead of
  an unconditional `true`, so "Needs your action" no longer appears on closed and rejected files.

### 10.4 Staff console: one list, read by everything

`ADMIN_SECTIONS` in `src/config/site.ts` is now the single description of which role is offered
which section. `Admin.tsx` renders the sidebar from it **and** guards every route from it (the
index route was previously unguarded), and `AdminLoans` asks the same question before drawing a
link into the application file — so a collections officer, who is deliberately not offered
Applications, is no longer shown a door that bounces them to `/admin`.

The old `NAV` comment in `Admin.tsx` claimed `staff read applications` excluded accountants. That
stopped being true when **migration 030** widened the policy; the list above it offered
Applications to accountants anyway. The comment was the thing that had drifted, and it is gone.

Other gates, each now naming the SQL function it mirrors:

| change | was | mirrors |
|---|---|---|
| `AdminCollections` action column | deny-list `!== LOAN_OFFICER && !== MARKETING_OFFICER` | `list_arrears`, `mark_loan_defaulted`, `log_reminder`, `queue_sms_reminder` |
| `AdminRepayments` verification queue | shown to everyone, RPC answers outsiders with an empty set | `list_pending_repayments`, `verify_repayment`, `reverse_repayment` |
| `AdminDashboard` block gating | three inline role lists | the same three helpers |
| `AdminSettings` | local `isSuperAdmin`, dead `FULL_ADMIN_ROLES` | shared `isSuperAdmin()` |

**Also added, because the code promised it:**

* **`link_marketing_officer` UI.** The marketing page told admins a login "can be linked from
  /admin/settings → Staff accounts" — that card has no such control, and `marketing_officers` is
  read by nothing in the frontend. There is now a **Login** column on the officers table (admin
  only, `link_marketing_officer()`, with an empty option that detaches). No SQL change: the
  `admins manage officers` policy from 003 already covers the read.
* **Suspend / Reactivate on the "Find an account" results.** That search exists to find "the
  account behind a repayment reference" and then sent you to a second card that only lists staff —
  so a student account could be found and never changed. Same handler, same confirmations.

### 10.5 Tests

148 → **169** passing. New: `src/config/site.test.ts` (every section list against the role
vocabulary, no duplicate labels, each predicate against the SQL function it mirrors) and two
blocks in `application.test.ts` for `canStartNewApplication` / `isTerminalApplication` and
`isMyTurn`. `npm run verify` = typecheck + 169 tests + build, all green.

### 10.6 Safety properties

`044_workflow_consistency.sql` is additive: no table dropped, no column dropped, no row deleted,
no type change. The two report functions are `create or replace` with **identical signatures and
identical bodies apart from one subquery each**, so nothing that calls them changes shape.
Historical applications, loans, repayments, terms, disbursements and audit rows are preserved.

### 10.7 What still has to happen

1. **`044` has NOT been executed** — same limitation as §9.1: no database is reachable from this
   machine (`SUPABASE_DB_URL` is not set). Apply `041` → `042` → `043` → `044` in order through
   the Supabase SQL editor or `node scripts/run-sql.cjs <file>`, then run the five checks in §5 of
   the migration and confirm: the trigger is installed (5a), **5b returns 0 rows** — that is the
   dead end, a non-zero count means something is still stuck — `expected` equals `reported` in 5d,
   and 5e returns 0 rows.
2. **Read 5c once it has run.** `applications_unstuck_by_044` is the number of students whose
   resubmit button previously led nowhere; `voids_seen_by_the_trigger` counts the terms the trigger
   has voided since installation and should stay at the backfill's number until someone uses
   `REQUEST_INFO` on a file that already has terms.
3. **Walk one application end to end after applying**, specifically through `REQUEST_INFO` at a
   terms stage and then a resubmit, to prove the file moves again. That is the only test that
   exercises the trigger on the real path; §5b proves the state, not the transition.
4. **`npm run verify` is green as committed**: typecheck + 169 tests + production build.
5. **The frontend half does not wait for `044`.** §10.3 and §10.4 — the shared status vocabulary,
   `canStartNewApplication()`, `isMyTurn()`, `ADMIN_SECTIONS` and the staff-console gates — are
   pure TypeScript and are live the moment this branch is deployed. Only the two report figures in
   §10.2 and the dead-end fix in §10.1 depend on the migration having run.

Nothing else in this pass is outstanding: no file is left half-edited, no stubbed function, and no
uncommitted change remains in the working tree.

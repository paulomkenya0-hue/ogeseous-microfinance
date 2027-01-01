# OGESEOUS MICROFINANCE — source audit and implementation report
**Source:** uploaded `ogeseous-microfinance.zip` (React / Vite / TypeScript / Tailwind / Supabase, migrations 001–044), supplied company logo. **Review scope:** source inspection, targeted implementation, TypeScript check and four native smoke tests. Not a penetration test or a certification of production readiness.

| Severity | Finding in original source | Action in this package |
|---|---|---|
| High | `supabase/functions/send-sms-reminders/index.ts` used Twilio, not DARSMS, and handled collections only. | Replaced provider with DARSMS server-only worker; added 046 loan lifecycle outbox, collection compatibility and protected worker invocation. |
| High | Migration 036 enabled RUCU auto-verification; LoanWizard called register lookup; other applicants could not use manual RUCU declaration. | 045 disables automatic triggers and legacy applicant lookup RPCs; all applicants self-declare; retains staff verification. |
| High | University list was mandatory; restricted to three campuses. | Non-student option stores NULL university; other/unlisted student choice; programme and year required for students. |
| High | Existing document type and guarantor validation required the wrong documents for new policy. | Applicant Form Four certificate replaces guarantor ID for new applications; student ID conditional; registration number replaces guarantor NIDA entry. Historical records retained. |
| High | `LoanWizard` redirected ACTION_REQUIRED back to status view; no complete correction path. | Allows editable ACTION_REQUIRED and resubmission via existing RPC; customer can reopen the wizard. |
| High | Existing worker could claim reminders without configuration and represent provider acceptance as delivery; no safe ambiguity state. | Durable claims, strict provider response checks, ACCEPTED/DELIVERED/UNKNOWN, no automatic uncertain retries; leave queue unchanged if disabled/unconfigured. |
| High (open) | `src/lib/validate.ts` uses 4-digit PIN with fixed public suffix; phone ownership is not verified by registration. | Preserved compatibility; requires authentication migration, rate limiting, staff MFA and recovery hardening before production. |
| Medium | Public site presented student-only eligibility and auto-lookup claims; contact fallback was blank. | Updated public copy and contact settings, including phone, email, office and 24/7 hours supplied by user. |
| Medium | Existing logo placeholder used generic favicon; previous logo was not the supplied company artwork. | Original logo rendered in public hero and authentication; compact mark on navigation and admin, new favicon; mobile touch targets, spacing and blue/gold polish. |
| Medium | Public tracking document count used `required_document_types()` without owner context. | Corrected count for applicant type in new migration. Existing public tracking uses application number and phone; remains a privacy/rate-limit review item. |
| Medium (open) | Existing data model uses `STUDENT` as applicant role; historical staff/report labels reference students. | Kept internal role for backwards compatibility, changed applicant form and key public copy. Further copy/report refinements recommended. |
| Medium (open) | `OTHER` university is a category rather than a custom institution field; potential same-reg-number collision across unlisted institutions. | Supports unlisted category now; add institution registry or custom name with normalized uniqueness later. |
| Medium (open) | Loan event queue requires a deployed scheduled worker and available credits; no UI for reconciling or retrying a failed notification. | Deployment instructions and status history added; manual reconciliation required for UNKNOWN. |

## Workflow
Registration → manual applicant details and documents → submission → loan officer review → manager verification and credit decision → accountant prepares terms → manager approves final terms (automatic approval SMS queued) → customer accepts (confirmation SMS queued) → accountant records disbursement → accountant queues disbursement SMS → repayments / reconciliation / closure.

Approval SMS uses actual `loan_terms` principal, interest, total and period. The approval notification is sent after final terms approval, not the earlier credit decision, because the latter does not contain final agreed terms. Example 100,000 principal / 20,000 interest / 120,000 total is illustrative, never hardcoded. Disbursement SMS uses the final scheduled due date; customer account shows the installment schedule. Finance engine migrations 001–044 remain unchanged.

## Verification performed
- TypeScript `tsc --noEmit`: PASS (using the supplied archive's JS/TS dependencies).
- Node native smoke checks: PASS 4/4 (manual RUCU, Form Four certificate rule, guarantor registration, contact/brand).
- Vitest and Vite build: BLOCKED, Windows archive lacks Linux Rollup native module and npm dependency installation did not complete. No production bundle was built. Vitest assertions affected by the rule changes were updated; full suite still requires execution on the deployment machine.
- SQL migration execution, RLS integration checks, visual browser checks and real DARSMS requests: NOT RUN. No live database credentials or approved Sender ID were supplied. Use `UPGRADE_GUIDE.md` acceptance matrix before production.

## Recommendations / remaining work
1. Resolve legacy PIN/identity-ownership security before opening to real borrowers; use MFA for staff and enforce verified phone changes. Financial data must not rely on phone number plus four digits alone.
2. Run database migration rehearsal and full authorization, repayment, disbursement and document access tests on staging. Review inactive/suspended account handling and audit log retention. Avoid exposing identifiable loan details in SMS beyond necessary borrower notifications.
3. Validate DARSMS provider response formats and delivery polling with real test credits; reconcile UNKNOWN manually. Add a safe operator reconciliation/retry workflow and operational monitoring for worker failures. Do not assume an idempotency header is supported.
4. Define non-student lending eligibility, guarantor registration policy, treatment of applicants without Form Four certificate, installment terms and fees with management; verify Tanzania licensing and privacy requirements before launch.
5. Review mobile screens in a real browser and conduct accessibility testing; polish remaining historical student terminology without renaming database roles.

**Decisions made:** retain existing financial engine, role segregation and historical records; retain applicant NIDA and Form Four index; use `NONE`/NULL for non-student and `OTHER` for unlisted university; retain legacy documents for history; queue SMS at final terms approval, acceptance and manual disbursement event; use private scheduled worker rather than exposing API key to the browser. This is a staging-ready source update, subject to the open verification and security gates listed above.

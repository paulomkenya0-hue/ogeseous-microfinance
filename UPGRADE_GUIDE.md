# OGESEOUS MICROFINANCE CO. LTD — upgrade guide

This is an edited source package based on the uploaded archive, not a deployed release. Apply to a staging Supabase project first. Existing migrations 001–044 are retained; the new migrations are 045 and 046. Never reset or recreate a production database to install this update.

## 1. Frontend setup

Use Node.js 22 or later. In the extracted project directory:

```powershell
npm ci
Copy-Item .env.example .env
```

Set the two values in `.env` to the project's Supabase URL and public anon/publishable key. Never place a service-role key or DARSMS API key in a `VITE_` variable.

```powershell
npm run typecheck
npm run test:smoke
npm test
npm run build
npm run dev
```

If installation fails because of platform-specific optional packages, install from a clean dependency tree on the deployment machine and verify the build. Do not reuse the original archive's Windows `node_modules` on Linux. The deliverable intentionally omits node_modules, .git, .env, and linked-project CLI metadata.

## 2. Database

1. Take a database backup, including Storage objects, and restore it to staging. Confirm migrations 001–044 are already applied.
2. Review and apply `supabase/migrations/045_manual_applicants.sql`, then `046_darsms_outbox.sql` on staging. If deploying with Supabase CLI, link the intended project explicitly and inspect `supabase migration list` before applying `supabase db push`. Do not push historical migrations to a live project that already ran them manually unless its migration history has been reconciled.
3. New applications use `SELF_DECLARED`, including RUCU. Staff verification remains mandatory. Existing verified/financial records are not bulk-deleted. Old editable register-based drafts must be manually redeclared; review in-flight historical applications individually.
4. New required documents are applicant NIDA and Form Four certificate; student ID is additionally required only for students. Legacy guarantor ID uploads remain stored for historical records. Applicant NIDA and Form Four index are intentionally retained. Guarantor registration number is required only when a guarantor is required by company policy.
5. Test the full matrix below before promoting to production. The SQL was inspected but not executed against a PostgreSQL/Supabase instance in this environment.

## 3. DARSMS deployment

Use a dedicated API key and the exact approved Sender ID from your DARSMS account. Do not commit keys. The existing `send-sms-reminders` Edge Function now uses DARSMS rather than Twilio. Keep SMS disabled until the test matrix passes. Disable any old Twilio scheduler before deploying.

```powershell
npx supabase link --project-ref YOUR_PROJECT_REF
npx supabase secrets set DARSMS_API_KEY=YOUR_DARSMS_API_KEY DARSMS_SENDER_ID=YOUR_APPROVED_SENDER_ID SMS_WORKER_SECRET=YOUR_LONG_RANDOM_SECRET
npx supabase functions deploy send-sms-reminders --no-verify-jwt
```

The endpoint rejects requests unless the private `x-worker-secret` header matches `SMS_WORKER_SECRET`. `--no-verify-jwt` is required for this server-only custom-secret authentication. Never expose the worker secret in JavaScript or browser headers. Use a cryptographically generated long random value; store it in Supabase Vault as well if scheduling with pg_net. Configure a single scheduler to POST every minute, with no user data or recipient supplied by the caller.

Example using Supabase Cron and Vault (enable pg_cron and pg_net through Dashboard first; create the two named Vault secrets in Dashboard before running this SQL). `og_sms_worker_url` is the full URL `https://YOUR_PROJECT_REF.supabase.co/functions/v1/send-sms-reminders`; `og_sms_worker_secret` is the same random value configured in Edge Function secrets. Do not store secrets directly in the cron command.

```sql
select cron.schedule('og-darsms-worker', '* * * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name='og_sms_worker_url'),
    headers := jsonb_build_object('Content-Type','application/json','x-worker-secret',
      (select decrypted_secret from vault.decrypted_secrets where name='og_sms_worker_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
$$);
```

Create only one such job. Turn `sms_enabled` to `true` through Admin Settings only after verifying credits, sender approval, and test messages. Approval and acceptance events are persisted automatically; the accountant presses **Queue disbursement SMS** after recording a payment. Messages go out on the worker run, not immediately on button click. Delivery statuses are polled. Accepted is not Delivered. If the API returns an ambiguous result or the worker is interrupted, status becomes UNKNOWN; do not resend without reconciling the provider dashboard. Repeated approval/acceptance event keys and disbursement button clicks are deduplicated. No automatic retries of uncertain sends. A controlled failed-message retry UI is not included; reconcile and decide manually. Old collection reminders share the worker and are not automatically replayed if already attempted.

DARSMS API reference: https://www.darsms.co.tz/documentation and https://www.darsms.co.tz/blog/sms-api-integration-guide-tanzania

## 4. Acceptance tests before launch (not executed against live services here)

- Create a fresh RUCU student account, manually enter identity, programme and year. Submit with NIDA, student ID, Form Four certificate; no register lookup.
- Create non-student applicant; university, programme, year and student ID must not be necessary. Applicant NIDA and Form Four certificate still required.
- Confirm no guarantor ID upload or guarantor NIDA entry is required; guarantor registration number is required if policy requires guarantor.
- Staff returns application for correction; applicant edits and resubmits without losing application number.
- Officer forwards; manager verifies identity and approves credit; accountant prepares actual terms; manager approves final terms. Ensure exactly one APPROVED SMS row per approval event.
- Applicant accepts; ensure exactly one ACCEPTED event. Accountant cannot record disbursement before acceptance.
- Accountant records real payment, verifies schedule, presses SMS button twice; ensure exactly one DISBURSED event with principal, total and final due date. The schedule may include intermediate installments.
- With SMS disabled or missing credentials, no provider request. Test accepted, delivered, rejected, timeout and invalid phone in staging; timeout must not cause automatic replay.
- Confirm only authorized roles can read the SMS queue or record disbursement. Test anonymous and other-user requests, suspended staff, document permissions, direct RPC attempts and duplicate clicks.
- Review installment calculations, repayment reconciliation, voiding and repeat loans; compare with existing financial records.
- Check mobile 360px, tablet and desktop navigation, screen-reader labels, keyboard focus, upload failures and loading states.
- Run build/test on the deployment OS. Review DARSMS balance and actual SMS segments. Test production with consenting staff numbers before customer traffic.

## 5. Required production decisions

The underlying project uses a four-digit PIN with a fixed public suffix and phone-based synthetic email identity, without OTP ownership verification. Do not treat that as adequate protection for a financial account. Plan a migration to strong passwords/passkeys or verified phone authentication, rate limiting, staff MFA, and an identity-verified account recovery process. Existing PIN login behavior is intentionally preserved to avoid locking out current customers. Confirm loan policy, consent to transactional SMS, sensitive-document retention and access, licensing, privacy and required borrower disclosures with qualified Tanzanian legal/compliance staff. No real credentials, live database changes, or real SMS were used during this upgrade.

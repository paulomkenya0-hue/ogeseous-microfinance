-- OGESEOUS MICROFINANCE CO. LTD — Migration 037: application identity, a mandatory emergency
-- contact, the guarantor registration number, and the retirement of the Financial wizard step.
-- Run after 036_rucu_auto_verification.sql. Copyright © Paulo Mkenya
--
-- WHAT THIS CHANGES
-- =================
--   1. Two identity fields the wizard now asks for on step 1: education_level and nida_number.
--      They are written only through save_application_identity(); see section 4 for why they are
--      added to guard_protected_columns() rather than left student-writable.
--   2. guarantor_registration_number on the application, required whenever the guarantor block
--      itself is required.
--   3. The emergency contact stops being optional. It was collected and never demanded; it is now
--      demanded at save time AND at submit time, so a rule only a form can break is not a rule.
--   4. validate_application_submission() no longer demands monthly_income/monthly_expenses.
--      The Financial step is gone from the wizard. The columns stay exactly as they are, every
--      historical value stays readable by staff, and nothing is dropped or backfilled.
--
-- WHAT THIS DELIBERATELY DOES NOT DO
-- ==================================
--   * It does not touch save_application_financial(). The function still exists and still works,
--     so a browser tab that was open before the upgrade can finish what it was doing. Nothing
--     calls it from the new wizard.
--   * It does not drop or null any financial column, and it does not re-check an application that
--     has already been submitted. Every rule below runs against a DRAFT at submit time.
--   * It does not change any document type. required_document_types() and the loan_documents CHECK
--     still hold STUDENT_ID, NATIONAL_ID, GUARANTOR_ID, OTHER.
--
-- EVERY STATEMENT HERE IS RE-RUNNABLE, like 014: each one either has an IF NOT EXISTS / IF EXISTS
-- guard or drops what it is about to recreate, so a partial run can be re-run to completion.


-- ---------------------------------------------------------------------------------------
-- 1. The columns.
--
-- student_profiles carries the identity (it is the account's own record); loan_applications
-- carries a mirror so a reviewer reading one application row sees the whole picture without a
-- second join, which is the same reason programme and year_of_study are mirrored in 014.
--
-- Nothing is NOT NULL. Every existing row is NULL for a brand new column, and making it NOT NULL
-- would fail outright on a table that already has data — a migration that cannot run is worth
-- nothing. The requirement is enforced by validate_application_submission() at submit instead.
-- ---------------------------------------------------------------------------------------
alter table public.student_profiles
  add column if not exists education_level text,
  add column if not exists nida_number text;

alter table public.loan_applications
  add column if not exists education_level text,
  add column if not exists nida_number text,
  add column if not exists guarantor_registration_number text;


-- The education list. This CHECK is the authority; src/lib/application.ts mirrors it for the
-- dropdown, exactly as PURPOSES mirrors the purpose CHECK. If the two ever disagree the database
-- wins and the form shows the error the database gave.
alter table public.student_profiles drop constraint if exists student_profiles_education_level_check;
alter table public.student_profiles
  add constraint student_profiles_education_level_check
  check (education_level is null
         or education_level in ('FORM_SIX','CERTIFICATE','DIPLOMA','BACHELOR','MASTERS','DOCTORATE','OTHER'));

alter table public.loan_applications drop constraint if exists loan_applications_education_level_check;
alter table public.loan_applications
  add constraint loan_applications_education_level_check
  check (education_level is null
         or education_level in ('FORM_SIX','CERTIFICATE','DIPLOMA','BACHELOR','MASTERS','DOCTORATE','OTHER'));

-- Tanzania's NIDA National Identification Number is 20 decimal digits; the printed form groups
-- them 8-5-5-2 with hyphens. The stored value is always the compact 20 digits — the constraint
-- normalises before comparing so "19981234-56789-01234-56" is accepted and "12345" is not.
-- NULL is accepted: an existing profile that has never been asked must not break the migration,
-- and the submit-time check in section 7 is what actually demands the number.
alter table public.student_profiles drop constraint if exists student_profiles_nida_number_check;
alter table public.student_profiles
  add constraint student_profiles_nida_number_check
  check (nida_number is null
         or regexp_replace(nida_number, '[-[:space:]]', '', 'g') ~ '^[0-9]{20}$');

alter table public.loan_applications drop constraint if exists loan_applications_nida_number_check;
alter table public.loan_applications
  add constraint loan_applications_nida_number_check
  check (nida_number is null
         or regexp_replace(nida_number, '[-[:space:]]', '', 'g') ~ '^[0-9]{20}$');


-- ---------------------------------------------------------------------------------------
-- 2. Close the direct-write hole on the new columns — and on programme/year_of_study.
--
-- student_profiles has an "own profile update" RLS policy from 001, which means a student can
-- PATCH their own row straight from the browser. guard_protected_columns() is what stops that
-- becoming an identity forgery, and 014's comment is explicit that the new wizard columns were
-- "deliberately NOT added" to it because phone and address must stay editable.
--
-- education_level and nida_number are not phone and address. They are claims about who the
-- applicant is, and 017 exists precisely because a claim a student can type for themselves is
-- not a claim. So they join full_name/university/registration_number/form_four_index_number in
-- the protected list and are written only by a SECURITY DEFINER function that calls
-- trusted_write() first.
--
-- programme and year_of_study were missed when 014 added them: they are copied from the register
-- and are supposed to be read-only, but nothing stopped a student overwriting them with a direct
-- PATCH. Every writer of those two columns already calls perform public.trusted_write() before
-- the UPDATE (014 §8, 015, 028, 031), so protecting them breaks no legitimate path.
--
-- phone, address and the three emergency-contact columns stay writable: a student must be able to
-- correct a phone number or a next-of-kin without asking an administrator.
-- ---------------------------------------------------------------------------------------
create or replace function public.guard_protected_columns() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.is_admin() or public.in_trusted_write() then
    return new;
  end if;

  if tg_table_name = 'users' then
    if new.role <> old.role or new.status <> old.status then
      raise exception 'Not allowed to change role or status';
    end if;
    if new.id <> old.id or new.email <> old.email or new.created_at <> old.created_at then
      raise exception 'Not allowed to change id, email or created_at';
    end if;
  end if;

  if tg_table_name = 'student_profiles' then
    if new.verification_status <> old.verification_status then
      raise exception 'Not allowed to change verification status';
    end if;
    -- Verified identity. These are written only by the register lookup and the wizard's own
    -- SECURITY DEFINER functions, and are never editable afterwards.
    if new.full_name is distinct from old.full_name
       or new.university is distinct from old.university
       or new.registration_number is distinct from old.registration_number
       or new.form_four_index_number is distinct from old.form_four_index_number
       or new.programme is distinct from old.programme
       or new.year_of_study is distinct from old.year_of_study
       or new.education_level is distinct from old.education_level
       or new.nida_number is distinct from old.nida_number then
      raise exception 'Not allowed to change verified identity details. Contact the OGESEOUS MICROFINANCE CO. LTD office to correct them.';
    end if;
    if new.id is distinct from old.id or new.user_id is distinct from old.user_id
       or new.created_at is distinct from old.created_at then
      raise exception 'Not allowed to change id, user_id or created_at';
    end if;
  end if;

  return new;
end $$;

revoke all on function public.guard_protected_columns() from public, anon, authenticated;


-- ---------------------------------------------------------------------------------------
-- 3. One setting this upgrade needs: how long an idle session survives.
--
-- It is a setting rather than a constant because it is policy. The frontend reads it and signs
-- the user out; the database cannot observe an idle browser, so this value is a client-side
-- deadline and nothing more. 15 minutes is the default the requirements set.
-- ---------------------------------------------------------------------------------------
insert into public.app_settings (key, value) values
  ('session_timeout_minutes', '15')
on conflict (key) do nothing;


-- ---------------------------------------------------------------------------------------
-- 4. Step 1 — education level and NIDA number.
--
-- A separate function rather than extra arguments on verify_student_from_register() or
-- declare_application_student(). Those two answer "is this student who they say they are", one
-- against the register and one by declaration; this one answers "what have they told us about
-- their schooling and their national ID", which is asked on every path including a re-check of an
-- already-confirmed record. Bolting it onto either would mean re-creating both for a field they
-- do not validate, and re-creating a function is where migrations go wrong.
--
-- It writes the profile through trusted_write() (section 2 made these columns protected) and
-- mirrors onto the application. The mirror is skipped rather than raised when the application is
-- no longer editable — an identity correction must not fail because the application moved on.
-- ---------------------------------------------------------------------------------------
create or replace function public.save_application_identity(
  p_education_level text, p_nida_number text
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_level text;
  v_nida text;
begin
  if not exists (select 1 from public.users
                  where id = auth.uid() and role = 'STUDENT' and status = 'ACTIVE') then
    raise exception 'Only active student accounts can apply';
  end if;

  v_level := upper(trim(coalesce(p_education_level, '')));
  if v_level not in ('FORM_SIX','CERTIFICATE','DIPLOMA','BACHELOR','MASTERS','DOCTORATE','OTHER') then
    raise exception 'Choose your highest level of education';
  end if;

  -- Digits only, and exactly twenty. Stripping rather than rejecting means a student pasting
  -- the hyphenated form off the card still passes; the stored value is the compact form the
  -- CHECK constraint in section 1 expects.
  v_nida := regexp_replace(coalesce(p_nida_number, ''), '[^0-9]', '', 'g');
  if length(v_nida) <> 20 then
    raise exception 'Enter your 20-digit National Identification Number (NIDA)';
  end if;

  -- Only an application the student can still edit. Same status set as the other save_* functions
  -- in 028, so this cannot become a back door for editing an application staff already own.
  select id into v_id from public.loan_applications
   where user_id = auth.uid()
     and status in ('DRAFT','ACTION_REQUIRED')
   limit 1;
  if v_id is null then
    raise exception 'Start your application first — confirm your student details before entering your identity details';
  end if;

  perform public.trusted_write();
  update public.student_profiles
     set education_level = v_level,
         nida_number     = v_nida
   where user_id = auth.uid();

  update public.loan_applications
     set education_level = v_level,
         nida_number     = v_nida
   where id = v_id and status in ('DRAFT','ACTION_REQUIRED');

  insert into public.audit_logs (actor_id, action, entity, entity_id, metadata)
    values (auth.uid(), 'STUDENT_IDENTITY_SAVED', 'loan_applications', v_id::text,
            jsonb_build_object('education_level', v_level));

  return v_id;
end $$;
revoke all on function public.save_application_identity(text,text) from public;
grant execute on function public.save_application_identity(text,text) to authenticated;


-- ---------------------------------------------------------------------------------------
-- 5. The emergency contact becomes mandatory.
--
-- Same signature as 014's version, so CREATE OR REPLACE is enough and no caller changes.
--
-- What was there before collected the three fields and refused only a half-filled set: all three
-- blank passed. What is here requires all three, always. It is enforced here and again in
-- validate_application_submission(), because "the form asks for it" is not an enforcement —
-- an RPC called from the browser console is the real test.
--
-- A submitted application is never re-checked: validate_application_submission() only runs from
-- submit_loan_application() and resubmit_application(), and both refuse anything that is not a
-- DRAFT or an ACTION_REQUIRED file. save_application_contact() itself has no status guard on
-- purpose — a borrower must be able to correct a phone number or a next-of-kin after submission —
-- so it validates what it is given rather than what an application once held.
-- ---------------------------------------------------------------------------------------
create or replace function public.save_application_contact(
  p_phone text, p_address text,
  p_emergency_name text, p_emergency_relationship text, p_emergency_phone text
) returns void language plpgsql security definer set search_path = public as $$
declare v_digits text;
begin
  if not exists (select 1 from public.users where id = auth.uid() and role = 'STUDENT' and status = 'ACTIVE') then
    raise exception 'Only active student accounts can apply';
  end if;

  v_digits := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
  if length(v_digits) < 9 then raise exception 'Enter a phone number we can reach you on'; end if;
  if length(trim(coalesce(p_address, ''))) < 3 then raise exception 'Enter your current address'; end if;

  -- Required, not merely collected. Phone and address were already required because public
  -- tracking proves identity with the phone number on the account; the emergency contact is
  -- required because a repayment that goes wrong and a borrower nobody can reach is the exact
  -- situation it exists for.
  if length(trim(coalesce(p_emergency_name, ''))) < 3 then
    raise exception 'Enter your emergency contact''s full name';
  end if;
  if length(trim(coalesce(p_emergency_relationship, ''))) < 2 then
    raise exception 'State your relationship to your emergency contact';
  end if;
  if length(regexp_replace(coalesce(p_emergency_phone, ''), '[^0-9]', '', 'g')) < 9 then
    raise exception 'Enter your emergency contact''s phone number';
  end if;

  update public.student_profiles
     set phone                         = trim(p_phone),
         address                       = nullif(trim(p_address), ''),
         emergency_contact_name        = trim(p_emergency_name),
         emergency_contact_relationship = trim(p_emergency_relationship),
         emergency_contact_phone       = regexp_replace(trim(p_emergency_phone), '[^0-9+]', '', 'g')
   where user_id = auth.uid();
end $$;
revoke all on function public.save_application_contact(text,text,text,text,text) from public;
grant execute on function public.save_application_contact(text,text,text,text,text) to authenticated;


-- ---------------------------------------------------------------------------------------
-- 6. The guarantor gains a registration number.
--
-- The 5-argument version is DROPPED rather than left in place. CREATE OR REPLACE cannot change a
-- function's argument list — it would silently create a second overload, and the old one would
-- keep accepting calls that never store the new field. Dropping first means there is exactly one
-- save_application_guarantor and the frontend and the database cannot disagree about it.
--
-- Deploy this migration and the frontend build together: until the frontend is replaced, a
-- browser running the old bundle calls the 5-argument form and gets "function does not exist".
-- That is a visible, recoverable error on one button press, which is better than a half-saved
-- guarantor, and it is why the drop is explicit rather than accidental.
-- ---------------------------------------------------------------------------------------
drop function if exists public.save_application_guarantor(text,text,text,text,text);

create or replace function public.save_application_guarantor(
  p_full_name text, p_relationship text, p_phone text, p_national_id text, p_address text,
  p_registration_number text
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not exists (select 1 from public.users where id = auth.uid() and role = 'STUDENT' and status = 'ACTIVE') then
    raise exception 'Only active student accounts can apply';
  end if;

  select id into v_id from public.loan_applications
   where user_id = auth.uid() and status in ('DRAFT','SUBMITTED','UNDER_REVIEW','ACTION_REQUIRED') limit 1;
  if v_id is null then raise exception 'Start your application first'; end if;

  if public.guarantor_is_required() then
    if length(trim(coalesce(p_full_name, ''))) < 3 then raise exception 'Enter your guarantor''s full name'; end if;
    if length(trim(coalesce(p_relationship, ''))) < 2 then raise exception 'State your relationship to the guarantor'; end if;
    if length(regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g')) < 9 then
      raise exception 'Enter a phone number we can reach the guarantor on';
    end if;
    if length(trim(coalesce(p_national_id, ''))) < 5 then raise exception 'Enter the guarantor''s National ID number'; end if;
    if length(trim(coalesce(p_address, ''))) < 5 then raise exception 'Enter the guarantor''s address'; end if;
    if length(trim(coalesce(p_registration_number, ''))) < 3 then
      raise exception 'Enter your guarantor''s registration number';
    end if;
  else
    -- Not required: record whatever was entered, validate nothing beyond a length cap.
    p_full_name := left(trim(coalesce(p_full_name, '')), 200);
    p_relationship := left(trim(coalesce(p_relationship, '')), 80);
    p_national_id := left(trim(coalesce(p_national_id, '')), 80);
    p_address := left(trim(coalesce(p_address, '')), 400);
    p_registration_number := left(trim(coalesce(p_registration_number, '')), 80);
  end if;

  update public.loan_applications
     set guarantor_full_name            = nullif(trim(coalesce(p_full_name, '')), ''),
         guarantor_relationship         = nullif(trim(coalesce(p_relationship, '')), ''),
         guarantor_phone                = nullif(trim(coalesce(p_phone, '')), ''),
         guarantor_national_id          = nullif(trim(coalesce(p_national_id, '')), ''),
         guarantor_address              = nullif(trim(coalesce(p_address, '')), ''),
         guarantor_registration_number  = nullif(trim(coalesce(p_registration_number, '')), '')
   where id = v_id and status in ('DRAFT','ACTION_REQUIRED');
  if not found then
    raise exception 'This application has already been submitted and can no longer be edited here';
  end if;

  return v_id;
end $$;
revoke all on function public.save_application_guarantor(text,text,text,text,text,text) from public;
grant execute on function public.save_application_guarantor(text,text,text,text,text,text) to authenticated;


-- ---------------------------------------------------------------------------------------
-- 7. Submission: the financial check goes, the identity checks arrive.
--
-- This is 028 §3 with three edits. 028 is the last migration to define this function, and both
-- submission paths reach it: submit_loan_application() — re-created by 035, which is the version
-- live today — calls it on line 25, and resubmit_application() calls it before putting an
-- ACTION_REQUIRED file back in the queue. Re-creating one function therefore fixes the first
-- submission, a resubmit after ACTION_REQUIRED, and nothing else.
--
--   REMOVED  monthly_income / monthly_expenses being non-null. The wizard no longer collects
--            them, so keeping the check would make every new application unsubmittable while
--            leaving every old one fine — the worst possible split.
--   ADDED    education_level, nida_number, the emergency contact, and the guarantor's
--            registration number, each checked against the database rather than against what the
--            form happened to render.
--
-- Nothing here re-opens a submitted application: submit reaches it from a DRAFT and resubmit
-- from an ACTION_REQUIRED file, and both of those are states the student still owns.
-- ---------------------------------------------------------------------------------------
create or replace function public.validate_application_submission(p_id uuid)
returns void
language plpgsql stable security definer set search_path = public as $$
declare
  v_row public.loan_applications%rowtype;
  v_missing text[];
  v_required text[];
  v_months integer[];
  v_level text;
  v_nida text;
begin
  select * into v_row from public.loan_applications where id = p_id;
  if v_row.id is null then raise exception 'Application not found'; end if;
  if v_row.student_confirmed_at is null then
    raise exception 'Confirm your student details before submitting';
  end if;
  if v_row.amount is null or v_row.amount <= 0 then
    raise exception 'Your loan details are incomplete';
  end if;
  if v_row.purpose is null or v_row.repayment_period_months is null then
    raise exception 'Your loan details are incomplete';
  end if;
  v_months := public.allowed_repayment_months();
  if not (v_row.repayment_period_months = any (v_months)) then
    raise exception 'Choose one of the permitted repayment periods: %', array_to_string(v_months, ', ');
  end if;

  -- Identity, read from the profile — the account's own record — with the mirror on the
  -- application as a fallback. Scalar subqueries rather than a %rowtype variable on purpose: if
  -- the profile were ever missing, `select into` leaves an unassigned record and the first field
  -- access raises "record is not assigned yet", which is a confusing way to say "no profile".
  -- coalesce() over the two sources means a student whose mirror is stale still submits on the
  -- value the authoritative row holds.
  v_level := coalesce(
    (select sp.education_level from public.student_profiles sp where sp.user_id = v_row.user_id),
    v_row.education_level);
  if coalesce(v_level, '') = '' then
    raise exception 'Add your education level before submitting';
  end if;

  v_nida := regexp_replace(coalesce(
    (select sp.nida_number from public.student_profiles sp where sp.user_id = v_row.user_id),
    v_row.nida_number, ''), '[^0-9]', '', 'g');
  if v_nida = '' then
    raise exception 'Add your National Identification Number (NIDA) before submitting';
  end if;
  if length(v_nida) <> 20 then
    raise exception 'Your National Identification Number must be 20 digits';
  end if;

  if length(regexp_replace(coalesce((select sp.phone from public.student_profiles sp
                                     where sp.user_id = v_row.user_id), ''),
                           '[^0-9]', '', 'g')) < 9 then
    raise exception 'Add a phone number on your account before submitting — it is how you track this application';
  end if;
  if length(trim(coalesce((select sp.address from public.student_profiles sp
                           where sp.user_id = v_row.user_id), ''))) < 3 then
    raise exception 'Add your current address before submitting';
  end if;

  -- The emergency contact, checked here as well as in save_application_contact(). A student who
  -- never opened the contact step — a draft restored from before this migration — still cannot
  -- submit without one, which is the point of having the rule in two places.
  if length(trim(coalesce((select sp.emergency_contact_name from public.student_profiles sp
                           where sp.user_id = v_row.user_id), ''))) < 3 then
    raise exception 'Add an emergency contact before submitting';
  end if;
  if length(trim(coalesce((select sp.emergency_contact_relationship from public.student_profiles sp
                           where sp.user_id = v_row.user_id), ''))) < 2 then
    raise exception 'State your relationship to your emergency contact';
  end if;
  if length(regexp_replace(coalesce((select sp.emergency_contact_phone from public.student_profiles sp
                                     where sp.user_id = v_row.user_id), ''),
                           '[^0-9]', '', 'g')) < 9 then
    raise exception 'Add your emergency contact''s phone number before submitting';
  end if;

  if public.guarantor_is_required() then
    if coalesce(trim(v_row.guarantor_full_name), '') = '' then
      raise exception 'Your guarantor''s details are required';
    end if;
    if coalesce(trim(v_row.guarantor_registration_number), '') = '' then
      raise exception 'Your guarantor''s registration number is required';
    end if;
  end if;

  v_required := public.required_document_types();
  select coalesce(array_agg(t order by t), '{}'::text[]) into v_missing
    from unnest(v_required) t
   where not exists (select 1 from public.loan_documents d
                      where d.application_id = p_id and d.doc_type = t);
  if array_length(v_missing, 1) > 0 then
    raise exception 'Please upload: %', array_to_string(v_missing, ', ');
  end if;
end $$;
revoke all on function public.validate_application_submission(uuid) from public, anon, authenticated;


-- ---------------------------------------------------------------------------------------
-- 8. One door through app_settings for everyone who is not a manager.
--
-- app_settings carries an RLS policy of is_admin() only (011), so a student, an accountant or an
-- anonymous visitor cannot SELECT it — correct, because the table also holds interest rates and
-- loan caps. But two things this upgrade needs are ordinary display configuration: how long an
-- idle session survives (Module 7), and the institution's contact details, which the public
-- About/Contact pages must show to people who have never signed in (Module 5).
--
-- So this is SECURITY DEFINER with an explicit allowlist of keys. The rule is stated by NAME and
-- enforced here, not by hiding the function: anything not on the list returns the caller's own
-- default and reveals nothing, whether the caller is a student, a marketing officer or a script
-- hitting the endpoint with no session at all. A future setting is added to this list on purpose,
-- never to a "return any key" variant.
--
-- The allowlist contains no money and no rule. Financial policy already reaches the form through
-- loan_policy(), which is itself a deliberate, reviewed disclosure.
-- ---------------------------------------------------------------------------------------
create or replace function public.public_setting(p_key text, p_default text)
returns text language plpgsql stable security definer set search_path = public as $$
declare
  v_key text := trim(coalesce(p_key, ''));
  v_value text;
begin
  if v_key not in (
    'session_timeout_minutes',
    'institution_name',
    'institution_email',
    'institution_phone',
    'institution_address'
  ) then
    return p_default;
  end if;

  select s.value into v_value from public.app_settings s where s.key = v_key;
  return coalesce(nullif(trim(v_value), ''), p_default);
end $$;
revoke all on function public.public_setting(text,text) from public, anon, authenticated;
grant execute on function public.public_setting(text,text) to authenticated, anon;

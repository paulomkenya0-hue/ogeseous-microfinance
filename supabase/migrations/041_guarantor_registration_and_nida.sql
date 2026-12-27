-- OGESEOUS MICROFINANCE CO. LTD — Migration 041: the guarantor is no longer a student, and the
-- NIDA number is exactly twenty digits.
-- Run after 040_brand_and_sms_hardening.sql. Copyright © Paulo Mkenya
--
-- WHAT THIS CHANGES
-- =================
--   1. save_application_guarantor() goes back to five arguments. The registration number is no
--      longer collected, no longer validated and no longer written.
--   2. validate_application_submission() stops demanding guarantor_registration_number. Every
--      other rule it checks — identity, contact, emergency contact, amount, purpose, period,
--      documents — is untouched.
--   3. The NIDA CHECK constraints are tightened from "twenty digits once hyphens and spaces are
--      removed" to "exactly twenty digits", but ONLY when every stored value already satisfies
--      the stricter form. A legacy value that does not is left visible and untouched rather than
--      silently rewritten or dropped.
--
-- WHAT THIS DELIBERATELY DOES NOT DO
-- ==================================
--   * It does not drop, null or rewrite guarantor_registration_number. The column stays, every
--     historical value stays readable on the application and in exports, and no row is updated.
--     A guarantor who was a student in 2025 keeps the number that was recorded about them.
--   * It does not touch the borrower's own registration_number. That is a different field on a
--     different table and it is still the identity the RUCU register is matched against.
--   * It does not change nida_number's type. It stays text: a 20-digit number that may begin with
--     zero is not a number, and a numeric column would lose the leading zero.
--
-- RE-RUNNABLE: the function bodies are CREATE OR REPLACE, the column is guarded with IF NOT
-- EXISTS, and both constraint rewrites are conditional. Running this twice is a no-op.


-- ---------------------------------------------------------------------------------------
-- 1. save_application_guarantor(): five arguments again.
--
--    CREATE OR REPLACE cannot change an argument list — leaving the six-argument form in place
--    would create a second overload and the old body would keep demanding a registration number
--    that no form sends any more. The six-argument form is dropped explicitly, then exactly one
--    five-argument function is created, so the frontend and the database cannot disagree about
--    which one exists.
--
--    Deploy this migration and the frontend build together. Until the frontend is replaced a
--    browser running the old bundle calls the six-argument form and gets "function does not
--    exist" on one button press — a visible, recoverable error, which is better than a guarantor
--    block that half-saves.
--
--    guarantor_registration_number is NOT in the UPDATE. An existing value survives every later
--    save of the same guarantor block, which is what "preserve existing guarantor data" means.
-- ---------------------------------------------------------------------------------------
drop function if exists public.save_application_guarantor(text,text,text,text,text,text);

create or replace function public.save_application_guarantor(
  p_full_name text,
  p_relationship text,
  p_phone text,
  p_national_id text,
  p_address text
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_name text := btrim(coalesce(p_full_name, ''));
  v_relationship text := btrim(coalesce(p_relationship, ''));
  v_phone text := btrim(coalesce(p_phone, ''));
  v_national text := btrim(coalesce(p_national_id, ''));
  v_address text := btrim(coalesce(p_address, ''));
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if not exists (select 1 from public.users where id = auth.uid()
                  and role = 'STUDENT' and status = 'ACTIVE') then
    raise exception 'Only active student accounts can save a guarantor';
  end if;

  -- Same status set as the other save_* functions in 028, so this cannot become a back door for
  -- editing an application staff already own.
  if not exists (select 1 from public.loan_applications
                  where user_id = auth.uid()
                    and status in ('DRAFT','ACTION_REQUIRED')) then
    raise exception 'Start your application first';
  end if;

  if public.guarantor_is_required() then
    if v_name = '' or v_relationship = '' or v_phone = '' or v_national = '' or v_address = '' then
      raise exception 'Guarantor full name, relationship, phone, National ID and address are required';
    end if;
    if length(v_name) < 3 then raise exception 'Enter your guarantor''s full name'; end if;
    if length(v_relationship) < 2 then raise exception 'State your relationship to the guarantor'; end if;
    if length(regexp_replace(v_phone, '[^0-9]', '', 'g')) < 9 then
      raise exception 'Enter a phone number we can reach the guarantor on';
    end if;
    if length(v_national) < 5 then raise exception 'Enter the guarantor''s National ID number'; end if;
    if length(v_address) < 5 then raise exception 'Enter the guarantor''s address'; end if;
  else
    -- Not required: record whatever was entered, validate nothing beyond a length cap.
    v_name := left(v_name, 200);
    v_relationship := left(v_relationship, 80);
    v_national := left(v_national, 80);
    v_address := left(v_address, 400);
  end if;

  update public.loan_applications
     set guarantor_full_name    = nullif(v_name, ''),
         guarantor_relationship = nullif(v_relationship, ''),
         guarantor_phone        = nullif(v_phone, ''),
         guarantor_national_id  = nullif(v_national, ''),
         guarantor_address      = nullif(v_address, '')
   where user_id = auth.uid()
     and status in ('DRAFT','ACTION_REQUIRED')
   returning id into v_id;

  if v_id is null then
    raise exception 'This application has already been submitted and can no longer be edited here';
  end if;

  insert into public.audit_logs(actor_id, action, entity, entity_id)
    values(auth.uid(), 'APPLICATION_GUARANTOR_SAVED', 'loan_applications', v_id::text);
  return v_id;
end $$;
revoke all on function public.save_application_guarantor(text,text,text,text,text) from public;
grant execute on function public.save_application_guarantor(text,text,text,text,text) to authenticated;


-- ---------------------------------------------------------------------------------------
-- 2. Submission: the guarantor registration number check is removed.
--
--    This is 037 §7 with exactly one block deleted. Everything else it checks is the same
--    code, re-created so there is one live body rather than an edit that only half applies.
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
  -- application as a fallback.
  v_level := coalesce(
    (select sp.education_level from public.student_profiles sp where sp.user_id = v_row.user_id),
    v_row.education_level);
  if coalesce(v_level, '') = '' then
    raise exception 'Add your education level before submitting';
  end if;

  -- Exactly twenty digits, counted after every non-digit is removed. "Too short" and "too long"
  -- are both refused here, in addition to the CHECK constraint, because the message a student
  -- reads should say what to fix rather than name a constraint.
  v_nida := regexp_replace(coalesce(
    (select sp.nida_number from public.student_profiles sp where sp.user_id = v_row.user_id),
    v_row.nida_number, ''), '[^0-9]', '', 'g');
  if v_nida = '' then
    raise exception 'Add your National Identification Number (NIDA) before submitting';
  end if;
  if length(v_nida) < 20 then
    raise exception 'Your National Identification Number must be 20 digits — you have entered %', length(v_nida);
  end if;
  if length(v_nida) > 20 then
    raise exception 'Your National Identification Number must be 20 digits — you have entered %', length(v_nida);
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

  -- The emergency contact, checked here as well as in save_application_contact().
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

  -- Guarantor: name and relationship are what the block is judged on. There is no registration
  -- number any more, because a guarantor is not necessarily a student and cannot be assumed to
  -- have one.
  if public.guarantor_is_required() then
    if coalesce(trim(v_row.guarantor_full_name), '') = '' then
      raise exception 'Your guarantor''s details are required';
    end if;
    if coalesce(trim(v_row.guarantor_relationship), '') = '' then
      raise exception 'State your relationship to the guarantor';
    end if;
    if length(regexp_replace(coalesce(v_row.guarantor_phone, ''), '[^0-9]', '', 'g')) < 9 then
      raise exception 'Enter a phone number we can reach your guarantor on';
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
-- 3. NIDA: exactly twenty digits, stored as text.
--
--    037 already enforced twenty digits, but only after stripping hyphens and spaces — so a
--    stored value could legitimately be "19981234-56789-01234-56" rather than the compact form
--    the rest of the system renders. The requirement is now the compact form, but the rewrite is
--    conditional: if even one existing row would fail the stricter rule, the tolerant rule stays
--    in place and nothing is touched. A migration that rewrites identity numbers to satisfy a
--    style rule is a migration that corrupts data.
--
--    NULL is still accepted, because a profile that has never been asked is not an error and the
--    submit-time check above is what actually demands the number.
-- ---------------------------------------------------------------------------------------
do $$
declare
  v_profile_can boolean;
  v_app_can boolean;
begin
  select not exists (
    select 1 from public.student_profiles
     where nida_number is not null
       and regexp_replace(nida_number, '[^0-9]', '', 'g') <> nida_number
  ) into v_profile_can;

  select not exists (
    select 1 from public.loan_applications
     where nida_number is not null
       and regexp_replace(nida_number, '[^0-9]', '', 'g') <> nida_number
  ) into v_app_can;

  if v_profile_can then
    alter table public.student_profiles drop constraint if exists student_profiles_nida_number_check;
    alter table public.student_profiles
      add constraint student_profiles_nida_number_check
      check (nida_number is null or nida_number ~ '^[0-9]{20}$');
  end if;

  if v_app_can then
    alter table public.loan_applications drop constraint if exists loan_applications_nida_number_check;
    alter table public.loan_applications
      add constraint loan_applications_nida_number_check
      check (nida_number is null or nida_number ~ '^[0-9]{20}$');
  end if;

  -- Report which rule is live. This is a migration, not a silent decision.
  raise notice 'NIDA constraint: student_profiles=%, loan_applications=%',
    case when v_profile_can then 'exact 20 digits' else '20 digits after removing hyphens/spaces (legacy value present)' end,
    case when v_app_can then 'exact 20 digits' else '20 digits after removing hyphens/spaces (legacy value present)' end;
end $$;


-- ---------------------------------------------------------------------------------------
-- 4. Verification queries. Read-only.
-- ---------------------------------------------------------------------------------------
-- 4a. There must be exactly one save_application_guarantor, and it must take five arguments.
select case when count(*) = 1
               and min(pg_get_function_identity_arguments(p.oid)) = 'text, text, text, text, text'
            then 'PASS - one five-argument guarantor saver'
            else 'FAIL - ' || coalesce(string_agg(p.proname || '(' ||
                 pg_get_function_identity_arguments(p.oid) || ')', ', '), 'no function found')
       end as result
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname = 'save_application_guarantor';

-- 4b. Submission must not demand a guarantor registration number any more.
select case when p.prosrc not like '%guarantor_registration_number%'
            then 'PASS - submit no longer requires the guarantor registration number'
            else 'FAIL - still required at submit' end as result
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname = 'validate_application_submission';

-- 4c. The column and every historical value are still there.
select case when count(*) = 1 then 'PASS - column preserved' else 'FAIL - column missing' end as result
from information_schema.columns
where table_schema = 'public' and table_name = 'loan_applications'
  and column_name = 'guarantor_registration_number';

select count(*) as historical_guarantor_registration_numbers_preserved
from public.loan_applications where guarantor_registration_number is not null;

-- 4d. NIDA is text on both tables, and the live constraint is the exact-20 rule where it applies.
select table_name, data_type
from information_schema.columns
where table_schema = 'public' and column_name = 'nida_number'
order by table_name;

select conrelid::regclass::text as table_name, conname, pg_get_constraintdef(oid) as definition
from pg_constraint
where conrelid in ('public.student_profiles'::regclass, 'public.loan_applications'::regclass)
  and conname like '%nida_number_check'
order by 1;

notify pgrst, 'reload schema';

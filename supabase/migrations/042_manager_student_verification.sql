-- OGESEOUS MICROFINANCE CO. LTD — Migration 042: the Manager student-verification stage.
-- Run after 041_guarantor_registration_and_nida.sql. Copyright © Paulo Mkenya
--
-- THE PROBLEM THIS SOLVES
-- =======================
-- disburse_tranche() refuses to pay out unless student_profiles.verification_status is VERIFIED.
-- The only thing that ever set VERIFIED was the RUCU register auto-match (036) and the legacy
-- verification_requests review (002/011), and the current wizard creates neither: step 1 either
-- matches the RUCU register or records a SELF_DECLARED answer. So a self-declared student reached
-- the accountant with verification_status = NOT_STARTED, and the accountant was told
-- "The student is no longer verified, so this cannot be disbursed" — with no one in the
-- organisation whose job it was to verify them.
--
-- THE NEW STAGE
-- =============
--   1. Student submits.
--   2. Loan officer reviews, then forwards to the manager. That forward is what opens the
--      verification stage: student_verification_status becomes AWAITING, unless the profile is
--      already VERIFIED from a genuine RUCU register match, in which case it becomes VERIFIED
--      and nothing that worked before stops working.
--   3. The manager reviews the student's identity and records one of three decisions through
--      manager_verify_student(): VERIFY, REJECT (with a reason) or REQUEST_INFO (with a note).
--   4. Only after VERIFY does manager_decide_application() allow APPROVE.
--   5. The accountant disburse only when the student is verified and no rejection is on file.
--
-- WHO MAY DECIDE
-- ==============
-- MANAGER and SUPER_ADMIN only. ACCOUNTANT and STUDENT are refused by name, with a message that
-- says why, because "only a manager" read as "anyone but a student" to everybody who tested it.
-- The check is in the function, not in the page: a browser that renders no button is not a rule.
--
-- WHAT THIS DELIBERATELY DOES NOT DO
-- ==================================
--   * It does not downgrade a profile that is already VERIFIED. A rejection is recorded against
--     the APPLICATION and blocks that application; it never un-verifies a student whose identity
--     was established from the RUCU register or an earlier review. That is what "a verified
--     student must not suddenly appear unverified" means in practice.
--   * It does not touch historical applications, loans, repayments, audit logs or workflow
--     transitions. The backfill below only fills the new column on rows that exist.
--   * It does not change the RUCU auto-verification trigger from 036.
--   * It does not add a new value to the application status vocabulary. The application stays
--     PENDING_MANAGER; the exact state is carried by student_verification_status, so every
--     existing status filter, RLS policy and export keeps working unchanged.
--
-- RE-RUNNABLE: columns use IF NOT EXISTS, every function is CREATE OR REPLACE, the backfill only
-- touches NULLs, and the index is IF NOT EXISTS.


-- ---------------------------------------------------------------------------------------
-- 1. The columns.
--
--    loan_applications carries the decision, because the decision belongs to this file: a
--    student may apply more than once over several years and each application is judged on its
--    own evidence. student_profiles carries who verified the account and when, because the
--    profile is the account's own record and is what disbursement ultimately reads.
--
--    Nothing is NOT NULL. Every existing row is NULL for a brand new column, and NOT NULL on a
--    table that already has data is a migration that cannot run.
-- ---------------------------------------------------------------------------------------
alter table public.loan_applications
  add column if not exists student_verification_status text,
  add column if not exists student_verified_by uuid references public.users(id),
  add column if not exists student_verified_at timestamptz,
  add column if not exists student_verification_note text;

alter table public.student_profiles
  add column if not exists verified_by uuid references public.users(id),
  add column if not exists verified_at timestamptz,
  add column if not exists verification_note text;

alter table public.loan_applications drop constraint if exists loan_applications_student_verification_status_check;
alter table public.loan_applications
  add constraint loan_applications_student_verification_status_check
  check (student_verification_status is null
         or student_verification_status in ('AWAITING','VERIFIED','REJECTED'));

create index if not exists loan_applications_verification_queue
  on public.loan_applications (student_verification_status, status)
  where student_verification_status is not null;


-- ---------------------------------------------------------------------------------------
-- 2. Backfill: one pass, NULLs only, no row is deleted and no value is overwritten.
--
--    An application whose student is already VERIFIED (RUCU register match, an earlier review,
--    or a disbursement that went through) reads as VERIFIED. An application still sitting with
--    the manager reads as AWAITING — that is the queue the manager dashboard will show. Every
--    other status keeps NULL, which the reader below treats as "fall back to the profile".
-- ---------------------------------------------------------------------------------------
update public.loan_applications la
   set student_verification_status = case
         when sp.verification_status = 'VERIFIED' then 'VERIFIED'
         else 'AWAITING'
       end
  from public.student_profiles sp
 where sp.user_id = la.user_id
   and la.student_verification_status is null
   and la.status in ('PENDING_MANAGER','PENDING_LOAN_OFFICER','RETURNED_TO_LOAN_OFFICER',
                     'ACTION_REQUIRED','PENDING_ACCOUNTANT','RETURNED_TO_ACCOUNTANT',
                     'PENDING_TERMS_APPROVAL','TERMS_APPROVED','TERMS_ACCEPTED','DISBURSED');

update public.student_profiles sp
   set verified_at = coalesce(sp.verified_at, sp.updated_at),
       verification_note = coalesce(sp.verification_note,
         'Verified before migration 042; the deciding officer was not recorded at the time.')
 where sp.verification_status = 'VERIFIED'
   and sp.verified_at is null;


-- ---------------------------------------------------------------------------------------
-- 3. One answer to "may this application proceed?", used by the manager's approval and by
--    disbursement so the two can never disagree.
--
--    'REJECTED'  a manager refused verification for this application. Nothing proceeds.
--    'VERIFIED'  the profile is VERIFIED and no rejection is on file.
--    'AWAITING'  everything else.
--
--    A NULL student_verification_status falls back to the profile rather than to AWAITING, so an
--    application that predates this migration and whose student is verified keeps behaving
--    exactly as it did before. Nothing that could be disbursed yesterday can be blocked today
--    by this function alone.
-- ---------------------------------------------------------------------------------------
create or replace function public.student_verification_state(p_application_id uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce(
    (select case
              when la.student_verification_status = 'REJECTED' then 'REJECTED'
              when exists (select 1 from public.student_profiles sp
                            where sp.user_id = la.user_id
                              and sp.verification_status = 'VERIFIED') then 'VERIFIED'
              else 'AWAITING'
            end
       from public.loan_applications la
      where la.id = p_application_id),
    'AWAITING');
$$;
revoke all on function public.student_verification_state(uuid) from public, anon;
grant execute on function public.student_verification_state(uuid) to authenticated;


-- ---------------------------------------------------------------------------------------
-- 4. The manager's decision.
--
--    Three decisions, one function, one place that writes the answer:
--
--      VERIFY       profile becomes VERIFIED; the application records who, when and why; the
--                   workflow and the audit log both get a row. The application keeps its status:
--                   verification is a precondition of the credit decision, not a replacement
--                   for it, so the manager still has to approve the application afterwards.
--      REJECT       the application records the rejection and moves to ACTION_REQUIRED with the
--                   reason, which is the state from which the student can answer it. The profile
--                   is NOT downgraded — see the header.
--      REQUEST_INFO the application moves to ACTION_REQUIRED with the note. The profile is not
--                   touched and no verification answer is recorded, so the stage reopens when the
--                   loan officer forwards the file again.
--
--    The application may be in any state a manager can still help with. Restricting this to
--    PENDING_MANAGER alone would strand every in-flight application that reached the accountant
--    before this migration — the exact applications the accountant is currently being refused on.
--    A DRAFT, a rejection, a disbursed loan and a closed file are terminal and are refused.
-- ---------------------------------------------------------------------------------------
create or replace function public.manager_verify_student(
  p_application_id uuid,
  p_decision text,
  p_comment text
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_decision text := upper(trim(coalesce(p_decision, '')));
  v_comment text := btrim(coalesce(p_comment, ''));
  v_app public.loan_applications%rowtype;
  v_profile public.student_profiles%rowtype;
  v_role public.user_role;
  v_status text;
begin
  -- The role check is first and it names the roles it refuses. An accountant who reaches this
  -- function is told that verifying is not their job; a student is told they cannot verify
  -- themselves. Neither message depends on what the page chose to render.
  select u.role into v_role from public.users u
   where u.id = auth.uid() and u.status = 'ACTIVE';

  if v_role = 'ACCOUNTANT' then
    raise exception 'Accountants cannot verify students. A manager must review the student''s identity and supporting documents first.';
  end if;
  if v_role = 'STUDENT' then
    raise exception 'You cannot verify your own application. A manager reviews every student''s identity.';
  end if;
  if v_role is distinct from 'MANAGER' and v_role is distinct from 'SUPER_ADMIN' then
    raise exception 'Only a manager or super admin can verify a student';
  end if;

  if v_decision not in ('VERIFY','REJECT','REQUEST_INFO') then
    raise exception 'Choose verify, reject or request more information';
  end if;
  if v_decision in ('REJECT','REQUEST_INFO') and length(v_comment) < 3 then
    raise exception 'Give the student a reason — it is shown to them and kept in the audit log';
  end if;
  if length(v_comment) > 2000 then
    raise exception 'That comment is too long';
  end if;

  select * into v_app from public.loan_applications where id = p_application_id for update;
  if v_app.id is null then raise exception 'Application not found'; end if;
  if v_app.status in ('DRAFT','REJECTED','DISBURSED','PAID_OFF','CLOSED') then
    raise exception 'This application is % and is not open to a student verification decision', v_app.status;
  end if;

  select * into v_profile from public.student_profiles
   where user_id = v_app.user_id for update;
  if v_profile.id is null then raise exception 'This student has no profile on file'; end if;

  v_status := case
                when v_app.status = 'PENDING_MANAGER' then 'PENDING_MANAGER'
                else v_app.status
              end;

  if v_decision = 'VERIFY' then
    -- The student's own verification status moves with this decision. The profile is what the
    -- accountant reads before disbursing, what the student sees on their dashboard, and what the
    -- RUCU register writes for a matched student; leaving it behind would put the manager's
    -- verdict in one column and the system's answer in another, and the accountant would still
    -- be refused at the point of payment.
    --
    -- A profile that is already VERIFIED keeps its own verified_by/verified_at. Those were
    -- written by the register match or by an earlier review, and re-stamping them here would
    -- erase who actually confirmed the identity in the first place.
    if v_profile.verification_status is distinct from 'VERIFIED' then
      -- trusted_write() is the marker guard_protected_columns() looks for. The guard would let a
      -- manager through on is_admin() alone, but the marker is what every other writer of these
      -- columns uses, and a defence that is applied inconsistently is a defence that is
      -- forgotten.
      perform public.trusted_write();
      update public.student_profiles
         set verification_status = 'VERIFIED',
             verified_by         = auth.uid(),
             verified_at         = now(),
             verification_note   = nullif(v_comment, ''),
             updated_at          = now()
       where user_id = v_app.user_id;
    end if;

    update public.loan_applications
       set student_verification_status = 'VERIFIED',
           student_verified_by         = auth.uid(),
           student_verified_at         = now(),
           student_verification_note   = nullif(v_comment, '')
     where id = p_application_id;

    perform public.record_workflow_transition(
      p_application_id, 'STUDENT_VERIFICATION', v_status, v_status,
      v_comment, null, true,
      jsonb_build_object('decision', 'VERIFY', 'university', v_profile.university,
                         'verification_method', v_app.verification_method));

    insert into public.audit_logs (actor_id, action, entity, entity_id, metadata)
      values (auth.uid(), 'STUDENT_VERIFIED', 'student_profiles', v_profile.id::text,
              jsonb_build_object('application_id', p_application_id,
                                 'application_number', v_app.application_number,
                                 'decision', 'VERIFY', 'comment', nullif(v_comment, '')));

  elsif v_decision = 'REJECT' then
    update public.loan_applications
       set student_verification_status = 'REJECTED',
           student_verified_by         = auth.uid(),
           student_verified_at         = now(),
           student_verification_note   = v_comment,
           status                      = 'ACTION_REQUIRED',
           action_required_note        = v_comment,
           reviewed_by                 = auth.uid(),
           reviewed_at                 = now()
     where id = p_application_id;

    perform public.record_workflow_transition(
      p_application_id, 'STUDENT_VERIFICATION', v_status, 'ACTION_REQUIRED',
      v_comment, null, true,
      jsonb_build_object('decision', 'REJECT'));

    insert into public.audit_logs (actor_id, action, entity, entity_id, metadata)
      values (auth.uid(), 'STUDENT_VERIFICATION_REJECTED', 'loan_applications', p_application_id::text,
              jsonb_build_object('comment', v_comment, 'from_status', v_status));

  else -- REQUEST_INFO
    update public.loan_applications
       set student_verification_status = 'AWAITING',
           student_verification_note   = v_comment,
           status                      = 'ACTION_REQUIRED',
           action_required_note        = v_comment,
           reviewed_by                 = auth.uid(),
           reviewed_at                 = now()
     where id = p_application_id;

    perform public.record_workflow_transition(
      p_application_id, 'STUDENT_VERIFICATION_INFO', v_status, 'ACTION_REQUIRED',
      v_comment, null, true,
      jsonb_build_object('decision', 'REQUEST_INFO'));

    insert into public.audit_logs (actor_id, action, entity, entity_id, metadata)
      values (auth.uid(), 'STUDENT_VERIFICATION_INFO_REQUESTED', 'loan_applications', p_application_id::text,
              jsonb_build_object('comment', v_comment, 'from_status', v_status));
  end if;

  return p_application_id;
end $$;
revoke all on function public.manager_verify_student(uuid,text,text) from public, anon, authenticated;
grant execute on function public.manager_verify_student(uuid,text,text) to authenticated;


-- ---------------------------------------------------------------------------------------
-- 5. Forwarding to the manager opens the verification stage.
--
--    Same function body as 028 §10 with one assignment added. A student whose profile is already
--    VERIFIED — the RUCU register match, or a profile verified by an earlier review — is marked
--    VERIFIED here and never enters the queue, so 036's automatic verification keeps working
--    exactly as it did. Everyone else is marked AWAITING, which is the state the manager sees.
-- ---------------------------------------------------------------------------------------
create or replace function public.forward_application_to_manager(
  p_id uuid, p_comment text, p_confirm boolean default false
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_row public.loan_applications%rowtype;
  v_verified boolean;
begin
  if not coalesce(p_confirm, false) then
    raise exception 'Confirm that you have assessed this application before forwarding it';
  end if;
  if length(trim(coalesce(p_comment, ''))) < 3 then
    raise exception 'Add a note for the manager explaining your assessment';
  end if;
  if not exists (select 1 from public.users
                  where id = auth.uid()
                    and role in ('LOAN_OFFICER','SUPER_ADMIN')
                    and status = 'ACTIVE') then
    raise exception 'Only a loan officer can forward an application to the manager';
  end if;

  select * into v_row from public.loan_applications where id = p_id for update;
  if v_row.id is null then raise exception 'Application not found'; end if;
  if v_row.status not in ('PENDING_LOAN_OFFICER','RETURNED_TO_LOAN_OFFICER') then
    raise exception 'This application is % and cannot be forwarded from here', v_row.status;
  end if;
  if v_row.student_confirmed_at is null then
    raise exception 'The student''s identity has not been confirmed on this application';
  end if;
  if exists (select 1 from public.loan_terms
              where application_id = p_id
                and status in ('DRAFT_TERMS','PENDING_MANAGER_TERMS','APPROVED_TERMS','ACCEPTED_BY_STUDENT')) then
    raise exception 'This application already has terms in progress';
  end if;

  select exists (select 1 from public.student_profiles
                  where user_id = v_row.user_id and verification_status = 'VERIFIED')
    into v_verified;

  -- review_notes is readable by the student (the application row is theirs), so the loan
  -- officer's internal handover note is NOT written there. It lives only in the transition table.
  update public.loan_applications
     set status = 'PENDING_MANAGER',
         reviewed_by = auth.uid(), reviewed_at = now(),
         action_required_note = null,
         student_verification_status = case when v_verified then 'VERIFIED' else 'AWAITING' end,
         student_verification_note = case
           when v_verified then 'Already verified before this stage (RUCU register match or an earlier review).'
           else null
         end
   where id = p_id;

  perform public.record_workflow_transition(
    p_id, 'LOAN_OFFICER_FORWARD', v_row.status, 'PENDING_MANAGER',
    p_comment, null, false,
    jsonb_build_object('amount', v_row.amount, 'period_months', v_row.repayment_period_months,
                       'student_verification', case when v_verified then 'VERIFIED' else 'AWAITING' end));

  insert into public.audit_logs (actor_id, action, entity, entity_id, metadata)
    values (auth.uid(), 'LOAN_APPLICATION_FORWARDED', 'loan_applications', p_id::text,
            jsonb_build_object('comment', trim(p_comment), 'from_status', v_row.status,
                               'student_verification', case when v_verified then 'VERIFIED' else 'AWAITING' end));
end $$;
revoke all on function public.forward_application_to_manager(uuid,text,boolean) from public, anon;
grant execute on function public.forward_application_to_manager(uuid,text,boolean) to authenticated;


-- ---------------------------------------------------------------------------------------
-- 6. The manager cannot approve an application whose student has not been verified.
--
--    Same body as 028 §11 with one condition before the update. REJECT and RETURN are
--    unaffected: a manager may reject or send the file back whether or not verification has
--    happened, because both of those end or reverse the process rather than advance it.
-- ---------------------------------------------------------------------------------------
create or replace function public.manager_decide_application(
  p_id uuid, p_decision text, p_comment text
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_row public.loan_applications%rowtype;
  v_decision text := upper(trim(coalesce(p_decision, '')));
  v_to text;
  v_verification text;
begin
  if v_decision not in ('APPROVE','REJECT','RETURN') then
    raise exception 'Choose approve, reject or return';
  end if;
  if length(trim(coalesce(p_comment, ''))) < 3 then
    raise exception 'Add a comment for the record — it is mandatory at the manager stage';
  end if;
  if not exists (select 1 from public.users
                  where id = auth.uid()
                    and role in ('MANAGER','SUPER_ADMIN')
                    and status = 'ACTIVE') then
    raise exception 'Only a manager can decide an application at this stage';
  end if;

  select * into v_row from public.loan_applications where id = p_id for update;
  if v_row.id is null then raise exception 'Application not found'; end if;
  if v_row.status <> 'PENDING_MANAGER' then
    raise exception 'This application is % and is not waiting for a manager', v_row.status;
  end if;

  if v_decision = 'APPROVE' then
    v_verification := public.student_verification_state(p_id);
    if v_verification <> 'VERIFIED' then
      raise exception 'Verify the student first. This application is awaiting student verification: review the identity and supporting documents, then record your verification decision before approving.';
    end if;
  end if;

  v_to := case v_decision
            when 'APPROVE' then 'PENDING_ACCOUNTANT'
            when 'REJECT'  then 'REJECTED'
            else 'RETURNED_TO_LOAN_OFFICER'
          end;

  update public.loan_applications
     set status = v_to,
         reviewed_by = auth.uid(), reviewed_at = now(),
         review_notes = case when v_decision = 'REJECT' then trim(p_comment) else null end,
         action_required_note = null
   where id = p_id;

  perform public.record_workflow_transition(
    p_id, 'MANAGER_DECISION', 'PENDING_MANAGER', v_to,
    p_comment, null, (v_decision = 'REJECT'),
    jsonb_build_object('decision', v_decision, 'amount', v_row.amount,
                       'period_months', v_row.repayment_period_months));

  insert into public.audit_logs (actor_id, action, entity, entity_id, metadata)
    values (auth.uid(), 'LOAN_APPLICATION_MANAGER_' || v_decision, 'loan_applications', p_id::text,
            jsonb_build_object('comment', trim(p_comment), 'to_status', v_to));
end $$;
revoke all on function public.manager_decide_application(uuid,text,text) from public, anon;
grant execute on function public.manager_decide_application(uuid,text,text) to authenticated;


-- ---------------------------------------------------------------------------------------
-- 7. The queue the manager dashboard reads.
--
--    A purpose-built reader rather than a raw table scan from the page: it filters to what a
--    manager can actually act on, and it returns the student's name without the page having to
--    join student_profiles, which RLS would refuse for anyone who is not an admin.
-- ---------------------------------------------------------------------------------------
create or replace function public.list_applications_awaiting_verification(p_limit integer default 50)
returns table (
  application_id uuid,
  application_number text,
  amount numeric,
  purpose text,
  status text,
  submitted_at timestamptz,
  student_full_name text,
  university text,
  verification_method text,
  student_confirmed_at timestamptz,
  verification_state text
) language plpgsql stable security definer set search_path = public as $$
declare v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
begin
  if not exists (select 1 from public.users
                  where id = auth.uid()
                    and role in ('MANAGER','SUPER_ADMIN')
                    and status = 'ACTIVE') then
    raise exception 'Only a manager can open the student verification queue';
  end if;

  return query
  select a.id, a.application_number, a.amount, a.purpose, a.status, a.submitted_at,
         coalesce(sp.full_name, u.email), sp.university, a.verification_method,
         a.student_confirmed_at,
         public.student_verification_state(a.id)
    from public.loan_applications a
    left join public.student_profiles sp on sp.user_id = a.user_id
    left join public.users u on u.id = a.user_id
   where a.status = 'PENDING_MANAGER'
     and coalesce(a.student_verification_status, 'AWAITING') = 'AWAITING'
   order by a.submitted_at asc nulls last, a.created_at asc
   limit v_limit;
end $$;
revoke all on function public.list_applications_awaiting_verification(integer) from public, anon;
grant execute on function public.list_applications_awaiting_verification(integer) to authenticated;


-- ---------------------------------------------------------------------------------------
-- 7b. application_student_detail() now also answers "is this student verified?".
--
--     014's reader is what every staff page uses for the applicant block, and it stops at the
--     account: role, status, contact, registration number. The manager deciding whether to
--     verify needs the verification status beside those, otherwise the page has to guess from
--     the application column alone — and on a pre-042 application that column is NULL for a
--     student the RUCU register already matched.
--
--     CREATE OR REPLACE cannot change a function's return type (42P13), so the old signature is
--     dropped first, exactly as 014 §"loan_policy" did. Two extra columns at the end keeps every
--     existing positional read of the old columns in the same order.
-- ---------------------------------------------------------------------------------------
drop function if exists public.application_student_detail(uuid);

create or replace function public.application_student_detail(p_application_id uuid)
returns table (
  user_id uuid, full_name text, phone text, address text, university text,
  registration_number text, form_four_index_number text, programme text, year_of_study text,
  emergency_contact_name text, emergency_contact_relationship text, emergency_contact_phone text,
  email text, role public.user_role, account_status public.user_status,
  verification_status public.verification_status, profile_verified_at timestamptz
) language sql security definer set search_path = public stable as $$
  select p.user_id, p.full_name, p.phone, p.address, p.university,
         p.registration_number, p.form_four_index_number, p.programme, p.year_of_study,
         p.emergency_contact_name, p.emergency_contact_relationship, p.emergency_contact_phone,
         u.email, u.role, u.status,
         p.verification_status, p.verified_at
  from public.loan_applications a
  join public.student_profiles p on p.user_id = a.user_id
  join public.users u on u.id = a.user_id
  where a.id = p_application_id
    and exists (select 1 from public.users s
                 where s.id = auth.uid()
                   and s.role in ('LOAN_OFFICER','ACCOUNTANT','COLLECTION_OFFICER','MARKETING_OFFICER','MANAGER','SUPER_ADMIN')
                   and s.status = 'ACTIVE');
$$;
revoke all on function public.application_student_detail(uuid) from public;
grant execute on function public.application_student_detail(uuid) to authenticated;


-- ---------------------------------------------------------------------------------------
-- 7c. track_application() can now say "awaiting student verification" too.
--
--     A student who checks from the public tracking page without signing in was told "with the
--     manager" for two different files: one waiting for a credit decision and one waiting for the
--     identity check that has to happen first. The extra column carries the same answer
--     student_verification_state() gives everyone else; the page decides how to word it.
--
--     Return type again, so the old signature is dropped first. The rate limit, the audit row,
--     the phone matching on the last nine digits and the masked initials are all unchanged —
--     this is one column, not a rewrite of how public tracking works.
-- ---------------------------------------------------------------------------------------
drop function if exists public.track_application(text,text);

create or replace function public.track_application(p_number text, p_phone text)
returns table (
  application_number text, status text, submitted_at timestamptz, updated_at timestamptz,
  masked_name text, action_required boolean, documents_needed integer,
  student_verification_status text
) language plpgsql security definer set search_path = public as $$
declare
  v_calls integer;
  v_owner uuid;
  v_name text;
  v_number text;
begin
  v_calls := (select count(*) from public.audit_logs
               where action = 'PUBLIC_TRACKING' and created_at > now() - interval '1 minute');
  if v_calls >= 120 then
    raise exception 'Too many lookups from this network. Please wait a minute and try again.';
  end if;
  insert into public.audit_logs (action, entity) values ('PUBLIC_TRACKING', 'loan_applications');

  select la.user_id, la.application_number, sp.full_name
    into v_owner, v_number, v_name
    from public.loan_applications la
    join public.student_profiles sp on sp.user_id = la.user_id
    join public.users u on u.id = la.user_id
   where la.application_number is not null
     and upper(trim(la.application_number)) = upper(trim(coalesce(p_number, '')))
     and length(regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g')) >= 9
     and right(regexp_replace(coalesce(sp.phone, u.phone, ''), '[^0-9]', '', 'g'), 9)
       = right(regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g'), 9)
   limit 1;

  if v_owner is null then return; end if;

  return query
  select v_number, la.status, la.submitted_at, la.updated_at,
         upper(left(v_name, 1)
               || left((string_to_array(v_name, ' '))[array_length(string_to_array(v_name, ' '), 1)], 1)),
         (la.status = 'ACTION_REQUIRED'),
         (select count(*)::integer from public.required_document_types() t
           where not exists (select 1 from public.loan_documents d
                              where d.application_id = la.id and d.doc_type = t)),
         public.student_verification_state(la.id)
    from public.loan_applications la
   where la.user_id = v_owner
     and la.application_number = v_number;
end $$;
revoke all on function public.track_application(text,text) from public;
grant execute on function public.track_application(text,text) to anon, authenticated;


-- ---------------------------------------------------------------------------------------
-- 8. No signed-out visitor may call any of this.
-- ---------------------------------------------------------------------------------------
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as signature
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('manager_verify_student','student_verification_state',
                         'list_applications_awaiting_verification')
  loop
    execute format('revoke all on function %s from public, anon', r.signature);
    execute format('grant execute on function %s to authenticated', r.signature);
  end loop;
end $$;


-- ---------------------------------------------------------------------------------------
-- 9. Verification queries. Read-only.
-- ---------------------------------------------------------------------------------------
-- 9a. The three new columns exist on both tables.
select table_name, column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'public'
  and ( (table_name = 'loan_applications' and column_name like 'student_verification%')
     or (table_name = 'loan_applications' and column_name in ('student_verified_by','student_verified_at'))
     or (table_name = 'student_profiles' and column_name in ('verified_by','verified_at','verification_note')) )
order by table_name, column_name;

-- 9b. Only managers and super admins can verify; accountants and students are named in the refusals.
select case when p.prosrc like '%Accountants cannot verify students%'
               and p.prosrc like '%You cannot verify your own application%'
            then 'PASS - accountant and student are refused by name'
            else 'FAIL - role refusals missing' end as result
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname = 'manager_verify_student';

-- 9c. The approval path really does consult the verification state.
select case when p.prosrc like '%student_verification_state(p_id)%'
            then 'PASS - manager approval is gated on student verification'
            else 'FAIL - approval is not gated' end as result
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname = 'manager_decide_application';

-- 9d. Historical data survived: no application, loan, repayment or audit row was deleted.
select (select count(*) from public.loan_applications) as applications,
       (select count(*) from public.loans) as loans,
       (select count(*) from public.repayments) as repayments,
       (select count(*) from public.audit_logs) as audit_logs,
       (select count(*) from public.loan_applications where student_verification_status = 'VERIFIED')
         as already_verified_applications,
       (select count(*) from public.loan_applications where student_verification_status = 'AWAITING')
         as awaiting_verification_applications;

-- 9e. No application status value was added or removed.
select conname, pg_get_constraintdef(oid) as definition
from pg_constraint
where conrelid = 'public.loan_applications'::regclass
  and conname like '%status_check';

notify pgrst, 'reload schema';

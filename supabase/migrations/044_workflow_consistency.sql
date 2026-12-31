-- Migration 044: the ACTION_REQUIRED dead end, and two reports that counted the wrong statuses.
-- Runs after 043. Additive: no table is dropped, no column is dropped, no row is deleted, and no
-- type changes. Historical applications, loans, repayments, terms, disbursements and audit rows are
-- all preserved.
--
-- ------------------------------------------------------------------------------------------
-- 1. THE DEAD END
--
-- ACTION_REQUIRED has three entry points:
--
--     return_application_to_student()   from PENDING_LOAN_OFFICER / RETURNED_TO_LOAN_OFFICER
--                                       / PENDING_MANAGER
--     manager_verify_student(REJECT)     from any status the function allows
--     manager_verify_student(REQUEST_INFO)   "     "     "     "     "     "     "
--
-- The last two are allowed from PENDING_ACCOUNTANT, RETURNED_TO_ACCOUNTANT,
-- PENDING_TERMS_APPROVAL, TERMS_APPROVED and TERMS_ACCEPTED — the stages at which loan_terms
-- already exist. Migration 042 permits verification there on purpose: an application that reached
-- the accountant before 042 existed must stay recoverable.
--
-- What nobody joined up was the way back out. The student resubmits, resubmit_application() sends
-- the file to PENDING_LOAN_OFFICER (028 §5, deliberately — the loan officer owns the student
-- relationship), and then:
--
--     forward_application_to_manager()  refuses: 'This application already has terms in progress'
--     accountant_prepare_terms()        refuses: needs PENDING_ACCOUNTANT / RETURNED_TO_ACCOUNTANT
--                                       / DISBURSED
--     manager_decide_application()      refuses: needs PENDING_MANAGER
--
-- and no function anywhere can void or delete a pre-disbursement loan_terms row — voiding only
-- happens inside void_disbursement(), which needs a recorded disbursement first. The only ways out
-- were the loan officer rejecting the file (terminal) or a manual database change. The student's
-- own page kept offering a resubmit button that led nowhere.
--
-- The fix is an invariant rather than a patched path: **an application in ACTION_REQUIRED carries
-- no live terms.** It is enforced by a trigger, so every present and future writer of that status
-- obeys it, and it is backfilled below for the rows that are already stuck.
--
-- 'DISBURSED' terms are never touched — money has moved for those. 'VOIDED' is already the
-- terminal state. Everything else (DRAFT_TERMS, PENDING_MANAGER_TERMS, APPROVED_TERMS,
-- ACCEPTED_BY_STUDENT) is pre-disbursement and is stale the moment the file goes back to the
-- student for correction.
-- ------------------------------------------------------------------------------------------

create or replace function public.void_stale_terms_on_action_required()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_term public.loan_terms%rowtype;
  v_before jsonb;
  v_count integer := 0;
begin
  if new.status = 'ACTION_REQUIRED' and old.status is distinct from 'ACTION_REQUIRED' then
    for v_term in
      select * from public.loan_terms
       where application_id = new.id
         and status in ('DRAFT_TERMS','PENDING_MANAGER_TERMS','APPROVED_TERMS','ACCEPTED_BY_STUDENT')
       order by tranche_no
       for update
    loop
      v_before := to_jsonb(v_term);

      update public.loan_terms
         set status = 'VOIDED'
       where id = v_term.id
      returning * into v_term;

      -- The void is a financial event in its own right: the accountant is owed an audit trail for
      -- terms that stopped existing, and log_financial_event() is the table that trail lives in.
      -- It is revoked from every client role and is reachable only from a SECURITY DEFINER body,
      -- which is what this trigger is.
      perform public.log_financial_event(
        'loan_terms', v_term.id::text, 'TERMS_VOIDED',
        'The application went back to the student, so terms prepared for it are no longer valid.',
        v_before, to_jsonb(v_term),
        jsonb_build_object('application_id', new.id, 'from_status', old.status,
                           'tranche_no', v_term.tranche_no));

      v_count := v_count + 1;
    end loop;

    if v_count > 0 then
      insert into public.audit_logs (actor_id, action, entity, entity_id, metadata)
      values (coalesce(auth.uid(), new.reviewed_by), 'LOAN_TERMS_VOIDED_STALE',
              'loan_applications', new.id::text,
              jsonb_build_object('terms_voided', v_count, 'from_status', old.status,
                                 'to_status', 'ACTION_REQUIRED'));
    end if;
  end if;

  return new;
end $$;

drop trigger if exists trg_void_stale_terms on public.loan_applications;
create trigger trg_void_stale_terms
  after update of status on public.loan_applications
  for each row
  when (old.status is distinct from new.status and new.status = 'ACTION_REQUIRED')
  execute function public.void_stale_terms_on_action_required();

-- The trigger function is an internal helper: like log_financial_event() it must not be callable
-- from a browser. Triggers fire as the table's privileges, but the function itself is still a
-- public function until it is revoked, and an executable helper is one more thing to audit.
revoke all on function public.void_stale_terms_on_action_required() from public, anon, authenticated;


-- ------------------------------------------------------------------------------------------
-- 2. BACKFILL — the rows that are stuck today.
--
-- An application in a pre-accountant status that still carries live terms cannot move: forwarding
-- refuses on the terms, and the accountant cannot prepare terms from there either. Those statuses
-- are before the accountant takes the file in the current cycle, so terms on them are always the
-- leftovers of a cycle the student was sent back from.
--
-- Scoped by status rather than by "has terms" alone so the update touches only rows that are
-- provably stuck. DISBURSED / PAID_OFF / CLOSED applications are not touched: a second tranche in
-- progress on a disbursed loan is normal and must survive.
--
-- Written as a single statement, and the audit row for it is generated from the rows that were
-- actually changed — an UPDATE ... RETURNING inside a CTE, read by the INSERT below. Matching on
-- "has a VOIDED term" after the fact would also count terms voided months ago by void_disbursement()
-- or by an earlier manual repair, and the log would claim this migration did work it did not do.
--
-- The trigger created above does not fire here: it fires on loan_applications, and this updates
-- loan_terms.
-- ------------------------------------------------------------------------------------------
with voided as (
  update public.loan_terms t
     set status = 'VOIDED'
    from public.loan_applications a
   where a.id = t.application_id
     and a.status in ('ACTION_REQUIRED','PENDING_LOAN_OFFICER','RETURNED_TO_LOAN_OFFICER','PENDING_MANAGER')
     and t.status in ('DRAFT_TERMS','PENDING_MANAGER_TERMS','APPROVED_TERMS','ACCEPTED_BY_STUDENT')
  returning t.application_id, t.tranche_no
)
insert into public.audit_logs (actor_id, action, entity, entity_id, metadata)
select null, 'LOAN_TERMS_VOIDED_STALE_BACKFILL', 'loan_applications', v.application_id::text,
       jsonb_build_object('terms_voided', count(*), 'reason', 'migration 044')
  from voided v
 group by v.application_id;


-- ------------------------------------------------------------------------------------------
-- 3. "Awaiting disbursement" counted loans that had already been disbursed.
--
-- get_dashboard_stats() returns a column named approved_applications. The only place it is shown is
-- the admin dashboard, where it is labelled **"Awaiting disbursement"** (AdminDashboard.tsx) — and
-- the set it counted included DISBURSED, PAID_OFF and CLOSED, i.e. the three states in which the
-- money has already gone out. It also included 'APPROVED', a status that has not been written by
-- any function since migration 027 backfilled it away, so that term was dead weight in the list.
--
-- The set below is what the label says: past the manager's credit decision, not yet paid out.
-- Every other figure in the function is unchanged, and the signature is unchanged, so the page and
-- the TypeScript type keep working.
--
-- This is the fourth definition of this function (009 → 011 → 013 → 029). Body copied from 029
-- with only the approved_applications subquery altered.
-- ------------------------------------------------------------------------------------------
create or replace function public.get_dashboard_stats()
returns table (
  total_students bigint, verified_students bigint, total_applications bigint, submitted_applications bigint,
  approved_applications bigint, total_disbursed numeric, total_collected numeric, outstanding_portfolio numeric, active_loans bigint,
  total_repayable numeric, interest_billed numeric, overdue_balance numeric, loans_in_arrears bigint
) language sql security definer set search_path = public stable as $$
  select
    (select count(*) from public.users where role = 'STUDENT' and status = 'ACTIVE'),
    (select count(*) from public.student_profiles where verification_status = 'VERIFIED'),
    (select count(*) from public.loan_applications),
    (select count(*) from public.loan_applications where status <> 'DRAFT'),
    -- "Awaiting disbursement": approved by the manager, no money sent yet. DISBURSED, PAID_OFF and
    -- CLOSED are deliberately absent — they are the states this figure is waiting to leave.
    (select count(*) from public.loan_applications
      where status in ('PENDING_ACCOUNTANT','RETURNED_TO_ACCOUNTANT','PENDING_TERMS_APPROVAL',
                       'TERMS_APPROVED','TERMS_ACCEPTED')),
    (select coalesce(sum(principal_amount), 0) from public.loans where status <> 'VOIDED'),
    (select coalesce(sum(amount), 0) from public.repayments
      where status = 'VERIFIED' and reversed_at is null),
    (select coalesce(sum(outstanding_balance), 0) from public.loans
      where status in ('ACTIVE','DEFAULTED')),
    (select count(*) from public.loans where status in ('ACTIVE','DEFAULTED')),
    (select coalesce(sum(i.amount_due), 0) from public.loan_installments i where i.voided_at is null),
    (select coalesce(sum(i.amount_due), 0) from public.loan_installments i where i.voided_at is null)
      - (select coalesce(sum(principal_amount), 0) from public.loans where status <> 'VOIDED'),
    (select coalesce(sum(i.amount_due - i.amount_paid), 0)
       from public.loan_installments i
       join public.loans l on l.id = i.loan_id
      where l.status in ('ACTIVE','DEFAULTED')
        and i.voided_at is null
        and i.amount_due > i.amount_paid
        and i.due_date <= current_date),
    (select count(distinct i.loan_id)
       from public.loan_installments i
       join public.loans l on l.id = i.loan_id
      where l.status in ('ACTIVE','DEFAULTED')
        and i.voided_at is null
        and i.amount_due > i.amount_paid
        and i.due_date <= current_date)
  where exists (select 1 from public.users u where u.id = auth.uid()
    and u.role in ('ACCOUNTANT','MANAGER','SUPER_ADMIN') and u.status = 'ACTIVE');
$$;
revoke all on function public.get_dashboard_stats() from public;
grant execute on function public.get_dashboard_stats() to authenticated;


-- ------------------------------------------------------------------------------------------
-- 4. "Approved" by university counted only what had been disbursed.
--
-- get_applications_by_university() counted status in ('APPROVED','DISBURSED'). 'APPROVED' has not
-- existed as a live status since migration 027, so the filter had quietly collapsed to DISBURSED:
-- an application the manager had approved, priced by the accountant, approved by the manager again
-- and accepted by the student was reported as **not approved**, because the money had not left the
-- account yet. The column is headed "Approved" on the reports page.
--
-- The set below is everything past the manager's credit decision, including the states after the
-- money has gone out. REJECTED and every pre-decision status are excluded, as before.
-- ------------------------------------------------------------------------------------------
create or replace function public.get_applications_by_university()
returns table (university text, applications bigint, approved bigint)
language sql security definer set search_path = public stable as $$
  select sp.university, count(*),
         count(*) filter (where la.status in
           ('PENDING_ACCOUNTANT','RETURNED_TO_ACCOUNTANT','PENDING_TERMS_APPROVAL',
            'TERMS_APPROVED','TERMS_ACCEPTED','DISBURSED','PAID_OFF','CLOSED'))
  from public.loan_applications la
  join public.student_profiles sp on sp.user_id = la.user_id
  where exists (select 1 from public.users u where u.id = auth.uid()
    and u.role in ('ACCOUNTANT','MANAGER','SUPER_ADMIN') and u.status = 'ACTIVE')
  group by sp.university;
$$;
revoke all on function public.get_applications_by_university() from public;
grant execute on function public.get_applications_by_university() to authenticated;


-- ------------------------------------------------------------------------------------------
-- 5. Checks. Run these after applying. Everything below should return the stated answer.
-- ------------------------------------------------------------------------------------------

-- 5a. The trigger is installed.
--     Expected: trg_void_stale_terms, event AFTER UPDATE OF status, on loan_applications.
select tgname, tgtype::text, relname
  from pg_trigger t join pg_class c on c.oid = t.tgrelid
 where tgname = 'trg_void_stale_terms' and not tgisinternal;

-- 5b. No application in a pre-accountant status still carries live terms. Expected: 0 rows.
--     This is the dead end. A non-zero row here means something is still stuck.
select a.id, a.application_number, a.status, count(*) as live_terms
  from public.loan_applications a
  join public.loan_terms t on t.application_id = a.id
 where a.status in ('ACTION_REQUIRED','PENDING_LOAN_OFFICER','RETURNED_TO_LOAN_OFFICER','PENDING_MANAGER')
   and t.status in ('DRAFT_TERMS','PENDING_MANAGER_TERMS','APPROVED_TERMS','ACCEPTED_BY_STUDENT')
 group by a.id, a.application_number, a.status;

-- 5c. What this migration actually changed, for the record. The first query counts applications
--     the backfill unstuck — one row each, written by the INSERT in §2. The second counts every
--     void the trigger has recorded in the accountant's trail since it was installed; the
--     backfill does not write there because it changes terms without a live application event
--     to hang them from, and audit_logs is where a one-off repair belongs.
select
  (select count(*) from public.audit_logs where action = 'LOAN_TERMS_VOIDED_STALE_BACKFILL')
    as applications_unstuck_by_044,
  (select count(*) from public.financial_audit_events
    where entity = 'loan_terms' and action = 'TERMS_VOIDED')
    as voids_seen_by_the_trigger;

-- 5d. "Awaiting disbursement" agrees with the states it names. Expected: the two counts match.
select
  (select count(*) from public.loan_applications
    where status in ('PENDING_ACCOUNTANT','RETURNED_TO_ACCOUNTANT','PENDING_TERMS_APPROVAL',
                     'TERMS_APPROVED','TERMS_ACCEPTED')) as expected,
  (select approved_applications from public.get_dashboard_stats()) as reported;

-- 5e. The two internal helpers are not reachable from a browser. Expected: 0 rows.
--     Both are revoked from public/anon/authenticated and are callable only from a
--     SECURITY DEFINER body — which is how the trigger and accountant_prepare_terms() use them.
select p.proname, coalesce(array_to_string(p.proacl, ', '), 'no ACL entries')
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in ('void_stale_terms_on_action_required', 'log_financial_event')
   and has_function_privilege('authenticated', p.oid, 'EXECUTE');

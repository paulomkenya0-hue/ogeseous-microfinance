-- OGESEOUS MICROFINANCE CO. LTD — Migration 043: payment-method-specific proof of payment.
-- Run after 042_manager_student_verification.sql. Copyright © Paulo Mkenya
--
-- THE RULE, STATED ONCE
-- =====================
--   CASH          proof of payment is OPTIONAL. A drawer count needs no attachment.
--   MOBILE_MONEY  proof of payment is OPTIONAL. The transaction reference identifies the
--                 payment, and the reference is already required for this channel.
--   BANK_TRANSFER proof of payment is MANDATORY. The disbursement cannot be recorded until a
--                 file has been uploaded into the accountant's own folder and exists there.
--   CHEQUE        proof of payment is MANDATORY. A cheque is a bank instrument and is treated
--                 exactly like a bank transfer. The brief named three methods; cheque is the
--                 fourth channel the table already allows, and treating it as the loose end
--                 would be the wrong way round — where a requirement is silent, the safer
--                 financial control is the one that is kept.
--
-- WHY THE SERVER DECIDES AND NOT THE PAGE
-- =======================================
-- The requirement says the frontend must not be able to bypass the bank-proof rule. The only
-- way to guarantee that is for the same condition to exist in the function that writes the
-- money: p_proof_path is read, validated against the storage bucket and required or not
-- according to the channel the SERVER is given, not according to the channel the browser
-- rendered. The page's own check exists so the accountant is told before pressing the button;
-- it is a courtesy, not a control.
--
-- WHAT IS RECORDED
-- ================
-- Every disbursement row keeps channel (the payment method), reference, proof_path,
-- disbursed_by (the accountant) and disbursed_at (the timestamp), and every one of them is also
-- written to financial_audit_events and audit_logs by the same function. Voiding a disbursement
-- changes its status; it never deletes it, because the immutability triggers from 030 are still
-- in force.
--
-- FAILED TRANSACTIONS
-- ===================
-- The whole function runs in one transaction. If any check raises, no loan row, no
-- disbursement row, no installment and no status change is committed — there is no state in
-- which a loan reads DISBURSED while its transaction failed, because the read and the write
-- happen together or not at all. The explicit p_confirm flag is what records that the money
-- actually left; it is not security, it is a deliberate second action.
--
-- WHAT THIS DOES NOT CHANGE
-- =========================
--   * No approval, no status vocabulary, no existing row. Idempotency keys, the duplicate-
--     reference guard, the duplicate-disbursement guard and the cumulative payout cap are all
--     carried over from 032 unchanged.
--   * student_profiles.verification_status is still the authority for "is this student real";
--     this function additionally consults student_verification_state() so an application whose
--     manager refused verification can never be paid out either.
--   * disburse_loan() from 013 is untouched. Nothing in the frontend calls it, it still refuses
--     an unverified student, and it has never accepted a proof argument.
--
-- RE-RUNNABLE: one CREATE OR REPLACE of a function whose signature is unchanged.


create or replace function public.disburse_tranche(
  p_terms_id uuid,
  p_channel text,
  p_reference text,
  p_proof_path text,
  p_idempotency_key text default null,
  p_confirm boolean default false
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_terms public.loan_terms%rowtype;
  v_app public.loan_applications%rowtype;
  v_loan public.loans%rowtype;
  v_existing uuid;
  v_disbursement_id uuid;
  v_loan_id uuid;
  v_disbursed_at timestamptz := now();
  v_channel text := upper(trim(coalesce(p_channel, '')));
  v_reference text := nullif(trim(coalesce(p_reference, '')), '');
  v_proof text := nullif(trim(coalesce(p_proof_path, '')), '');
  v_key text := nullif(trim(coalesce(p_idempotency_key, '')), '');
  v_proof_required boolean;
  v_state text;
  v_disbursed_total numeric;
  v_scheduled record;
begin
  -- 1. Who is calling. Unchanged from 032: an accountant or a super admin, active, real.
  if not exists (
    select 1 from public.users
     where id = auth.uid() and role in ('ACCOUNTANT','SUPER_ADMIN') and status = 'ACTIVE'
  ) then
    raise exception 'Only an accountant can disburse loan money';
  end if;
  if not coalesce(p_confirm, false) then
    raise exception 'Confirm that the money has actually been paid before recording this disbursement';
  end if;

  -- 2. The payment method. Validated here, not on the page: an unknown channel never reaches
  --    the proof rule below, so a made-up channel cannot be used to skip the bank requirement.
  if v_channel not in ('CASH','MOBILE_MONEY','BANK_TRANSFER','CHEQUE') then
    raise exception 'Choose a valid payment method: cash, mobile money, bank transfer or cheque';
  end if;

  -- 3. The transaction reference. Unchanged from 032: required for every channel except cash,
  --    where there is no reference to give. Nothing optional has been made mandatory.
  if v_channel <> 'CASH' and v_reference is null then
    raise exception 'Enter the transaction reference for this % payment', lower(v_channel);
  end if;
  if v_reference is not null and length(v_reference) > 120 then
    raise exception 'The transaction reference is too long';
  end if;

  -- 4. The proof rule, decided by the channel the server was given.
  v_proof_required := v_channel in ('BANK_TRANSFER','CHEQUE');

  if v_proof_required and v_proof is null then
    raise exception 'A bank transfer or cheque cannot be recorded without proof of payment. Attach the bank confirmation or cheque image — it is the evidence that the money left the account.';
  end if;

  -- 5. If a proof was supplied it must really exist, in the accountant's own folder. This runs
  --    for every channel: an optional field that accepts a path nothing can open is worse than
  --    an absent one, because the row then claims evidence that cannot be produced.
  if v_proof is not null then
    if not exists (
      select 1 from storage.objects o
       where o.bucket_id = 'payment-proofs'
         and o.name = v_proof
         and (storage.foldername(o.name))[1] = auth.uid()::text
    ) then
      raise exception 'That proof of payment could not be found in your upload folder. Upload it again.';
    end if;
  end if;

  -- 6. The terms and the application, both locked for the duration of the transaction.
  select * into v_terms from public.loan_terms where id = p_terms_id for update;
  if v_terms.id is null then raise exception 'Loan terms not found'; end if;
  if v_terms.status <> 'ACCEPTED_BY_STUDENT' then
    raise exception 'These terms are % and have not been accepted by the student', v_terms.status;
  end if;

  select * into v_app from public.loan_applications where id = v_terms.application_id for update;
  if v_app.id is null then raise exception 'Application not found'; end if;
  if v_app.status <> 'TERMS_ACCEPTED' then
    raise exception 'This application is % and is not ready for disbursement', v_app.status;
  end if;

  -- 7. Duplicate protection. An idempotency key that has already been used returns the original
  --    row rather than raising, so a double-click is invisible; the same terms disbursed twice
  --    and the same reference used twice are both refused outright.
  if v_key is not null then
    select id into v_existing from public.disbursements where idempotency_key = v_key;
    if v_existing is not null then
      return v_existing;
    end if;
  end if;

  if exists (select 1 from public.disbursements where terms_id = p_terms_id and status = 'RECORDED') then
    raise exception 'These terms have already been disbursed. If this is a mistake, void the disbursement instead of recording a second one.';
  end if;

  if v_reference is not null and exists (
    select 1 from public.disbursements
     where lower(btrim(reference)) = lower(v_reference)
       and status = 'RECORDED'
  ) then
    raise exception 'Reference "%" is already recorded against another disbursement. Check for a duplicate.', v_reference;
  end if;

  select coalesce(sum(amount), 0) into v_disbursed_total
    from public.disbursements
   where application_id = v_app.id and status = 'RECORDED';
  if round(v_disbursed_total + v_terms.principal_amount, 2) > round(v_app.amount, 2) then
    raise exception 'Disbursing this tranche would pay out % against a % application',
      round(v_disbursed_total + v_terms.principal_amount, 2), round(v_app.amount, 2);
  end if;

  -- 8. Student verification, read from the same helper the manager's approval uses, so the two
  --    gates can never disagree about the same application.
  if not exists (select 1 from public.users where id = v_app.user_id and status = 'ACTIVE') then
    raise exception 'The student''s account is suspended, so this cannot be disbursed';
  end if;

  v_state := public.student_verification_state(v_app.id);
  if v_state = 'REJECTED' then
    raise exception 'A manager refused verification for this student, so this cannot be disbursed. The verification must be completed before any money is recorded.';
  end if;
  if v_state <> 'VERIFIED' then
    raise exception 'The student has not been verified yet, so this cannot be disbursed. A manager must verify the student''s identity first.';
  end if;

  -- 9. The loan row. Unchanged from 032, including the voided-tranche reset and the running
  --    total for a second tranche.
  select * into v_loan from public.loans where application_id = v_app.id for update;

  if v_loan.id is null then
    insert into public.loans
      (application_id, user_id, principal_amount, outstanding_balance, status,
       disbursed_by, disbursed_at, total_interest, total_repayable)
    values
      (v_app.id, v_app.user_id, v_terms.principal_amount, v_terms.total_repayable, 'ACTIVE',
       auth.uid(), v_disbursed_at, v_terms.total_interest, v_terms.total_repayable)
    returning * into v_loan;
  else
    if v_loan.status = 'CLOSED' then
      raise exception 'This loan is closed and cannot accept another tranche';
    end if;
    if v_loan.status = 'PAID_OFF' then
      raise exception 'This loan is paid off. A new tranche cannot be added after payoff.';
    end if;

    if v_loan.status = 'VOIDED' then
      update public.loans
         set principal_amount = v_terms.principal_amount,
             outstanding_balance = v_terms.total_repayable,
             total_interest = v_terms.total_interest,
             total_repayable = v_terms.total_repayable,
             amount_verified = 0,
             amount_pending = 0,
             status = 'ACTIVE',
             disbursed_by = auth.uid(),
             disbursed_at = v_disbursed_at,
             paid_off_at = null,
             closed_at = null,
             closed_by = null
       where id = v_loan.id
       returning * into v_loan;
    else
      update public.loans
         set principal_amount = principal_amount + v_terms.principal_amount,
             outstanding_balance = outstanding_balance + v_terms.total_repayable,
             total_interest = total_interest + v_terms.total_interest,
             total_repayable = total_repayable + v_terms.total_repayable,
             status = 'ACTIVE'
       where id = v_loan.id
       returning * into v_loan;
    end if;
  end if;

  -- 10. The disbursement itself. channel = the payment method, proof_path = the attachment when
  --     there is one, disbursed_by = the accountant, disbursed_at = the timestamp. All four are
  --     written in the same statement, so a row can never exist with one of them missing.
  insert into public.disbursements
    (application_id, loan_id, terms_id, tranche_no, amount, channel, reference, proof_path,
     status, disbursed_by, disbursed_at, idempotency_key)
  values
    (v_app.id, v_loan.id, p_terms_id, v_terms.tranche_no, v_terms.principal_amount,
     v_channel, v_reference, v_proof, 'RECORDED', auth.uid(), v_disbursed_at, v_key)
  returning id into v_disbursement_id;

  -- 11. One schedule per tranche, dated from this tranche's own disbursement.
  for v_scheduled in
    select * from public.flat_monthly_schedule(v_terms.principal_amount, v_terms.monthly_rate, v_terms.period_months)
    where v_terms.monthly_rate is not null
    union all
    select * from public.amortization_schedule(v_terms.principal_amount, v_terms.annual_rate, v_terms.period_months)
    where v_terms.monthly_rate is null
  loop
    insert into public.loan_installments
      (loan_id, terms_id, tranche_no, seq, due_date, amount_due, amount_paid, status,
       opening_balance, interest_amount, principal_amount, closing_balance)
    values
      (v_loan.id, p_terms_id, v_terms.tranche_no, v_scheduled.seq,
       (v_disbursed_at + make_interval(months => v_scheduled.seq))::date,
       v_scheduled.installment_amount, 0, 'PENDING',
       v_scheduled.opening_balance, v_scheduled.interest_amount,
       v_scheduled.principal_amount, v_scheduled.closing_balance);
  end loop;

  update public.loan_terms set status = 'DISBURSED' where id = p_terms_id;
  update public.loan_applications set status = 'DISBURSED' where id = v_app.id;

  perform public.rebuild_loan_payments_internal(v_loan.id);

  -- 12. The financial trail. proof_path is recorded with the rest of the evidence, so a later
  --     reader can see whether the payment method was one that required an attachment.
  perform public.log_financial_event(
    'disbursements', v_disbursement_id::text, 'DISBURSEMENT_RECORDED', null, null,
    jsonb_build_object('application_id', v_app.id, 'loan_id', v_loan.id,
                       'terms_id', p_terms_id, 'tranche_no', v_terms.tranche_no,
                       'amount', v_terms.principal_amount, 'channel', v_channel,
                       'reference', v_reference, 'proof_path', v_proof,
                       'proof_required', v_proof_required),
    jsonb_build_object('annuity', v_terms.installment_amount, 'period_months', v_terms.period_months,
                       'annual_rate', v_terms.annual_rate));

  insert into public.audit_logs (actor_id, action, entity, entity_id, metadata)
  values (auth.uid(), 'LOAN_TRANCHE_DISBURSED', 'disbursements', v_disbursement_id::text,
          jsonb_build_object('application_id', v_app.id, 'loan_id', v_loan.id,
                             'tranche_no', v_terms.tranche_no, 'amount', v_terms.principal_amount,
                             'channel', v_channel, 'reference', v_reference,
                             'proof_path', v_proof, 'proof_required', v_proof_required));

  return v_disbursement_id;
end $$;
revoke all on function public.disburse_tranche(uuid,text,text,text,text,boolean) from public, anon;
grant execute on function public.disburse_tranche(uuid,text,text,text,text,boolean) to authenticated;


-- ---------------------------------------------------------------------------------------
-- The proof rule as a readable function, so the page and any report ask the database rather
-- than re-deriving the table in TypeScript. It returns a boolean, never a policy the client
-- can act on by itself: disburse_tranche() above is still the only thing that enforces it.
-- ---------------------------------------------------------------------------------------
create or replace function public.disbursement_proof_required(p_channel text)
returns boolean language sql stable security definer set search_path = public as $$
  select upper(trim(coalesce(p_channel, ''))) in ('BANK_TRANSFER','CHEQUE');
$$;
revoke all on function public.disbursement_proof_required(text) from public, anon;
grant execute on function public.disbursement_proof_required(text) to authenticated;


-- ---------------------------------------------------------------------------------------
-- Verification queries. Read-only.
-- ---------------------------------------------------------------------------------------
-- 4a. The proof rule really is in the function body.
select case when p.prosrc like '%v_proof_required := v_channel in (''BANK_TRANSFER'',''CHEQUE'')%'
               and p.prosrc like '%cannot be recorded without proof of payment%'
            then 'PASS - bank and cheque demand proof server-side'
            else 'FAIL - server-side proof rule missing' end as result
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname = 'disburse_tranche';

-- 4b. A live check of the rule itself, not a grep: cash and mobile money must answer false,
--     bank transfer and cheque must answer true.
select case when public.disbursement_proof_required('CASH') = false
               and public.disbursement_proof_required('MOBILE_MONEY') = false
               and public.disbursement_proof_required('BANK_TRANSFER') = true
               and public.disbursement_proof_required('CHEQUE') = true
            then 'PASS - cash and mobile money optional, bank transfer and cheque mandatory'
            else 'FAIL - proof rule does not match the requirement' end as result;

-- 4c. The verification gate reads the shared helper, so approval and disbursement agree.
select case when p.prosrc like '%student_verification_state(v_app.id)%'
            then 'PASS - disbursement uses the shared verification state'
            else 'FAIL - verification gate missing' end as result
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname = 'disburse_tranche';

-- 4d. The payment method, proof path, accountant and timestamp are all recorded.
select column_name
from information_schema.columns
where table_schema = 'public' and table_name = 'disbursements'
  and column_name in ('channel','reference','proof_path','disbursed_by','disbursed_at','status')
order by column_name;

-- 4e. The historical evidence is intact.
select status, count(*) as rows, count(proof_path) as rows_with_proof
from public.disbursements
group by status
order by status;

-- 4f. Anon still cannot touch money.
select p.oid::regprocedure::text as function,
       case when has_function_privilege('anon', p.oid, 'execute') then 'FAIL - anon can execute'
            else 'PASS' end as result
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('disburse_tranche','disbursement_proof_required')
order by 1;

notify pgrst, 'reload schema';

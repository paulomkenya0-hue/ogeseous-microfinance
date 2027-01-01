-- Durable, idempotent loan notification queue. Only trusted RPCs/triggers create messages.
create table if not exists public.loan_sms_outbox (
 id uuid primary key default gen_random_uuid(), application_id uuid not null references public.loan_applications(id) on delete restrict,
 terms_id uuid not null references public.loan_terms(id) on delete restrict,
 event text not null check(event in ('APPROVED','ACCEPTED','DISBURSED')),
 event_key text not null unique, phone text not null, message text not null,
 status text not null default 'QUEUED' check(status in ('QUEUED','SENDING','ACCEPTED','DELIVERED','FAILED','REJECTED','UNKNOWN','CANCELLED')),
 provider_message_id text, provider_error text, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
alter table public.loan_sms_outbox enable row level security;
revoke all on public.loan_sms_outbox from anon,authenticated;
grant select on public.loan_sms_outbox to authenticated;
grant all on public.loan_sms_outbox to service_role;
drop policy if exists "authorized staff read loan sms" on public.loan_sms_outbox;
create policy "authorized staff read loan sms" on public.loan_sms_outbox for select to authenticated using (exists(select 1 from public.users u where u.id=auth.uid() and u.status='ACTIVE' and u.role in ('ACCOUNTANT','MANAGER','SUPER_ADMIN','LOAN_OFFICER')));
create index if not exists loan_sms_queue_idx on public.loan_sms_outbox(status,created_at);
create or replace function public.enqueue_loan_sms(p_terms uuid,p_event text) returns uuid language plpgsql security definer set search_path=public as $$
declare t public.loan_terms%rowtype; a public.loan_applications%rowtype; sp public.student_profiles%rowtype; v_phone text; v_msg text; v_key text; v_id uuid; v_due date; v_name text;
begin
 select * into strict t from public.loan_terms where id=p_terms;
 select * into strict a from public.loan_applications where id=t.application_id;
 select * into strict sp from public.student_profiles where user_id=a.user_id;
 v_phone:=regexp_replace(coalesce(sp.phone,''),'[^0-9]','','g');
 if v_phone ~ '^0[67][0-9]{8}$' then v_phone:='255'||substr(v_phone,2); end if;
 if v_phone ~ '^[67][0-9]{8}$' then v_phone:='255'||v_phone; end if;
 v_name:=left(split_part(trim(sp.full_name),' ',1),24);
 if p_event='APPROVED' and t.status='APPROVED_TERMS' then
  v_key:=t.id||':APPROVED:'||coalesce(t.approved_at::text,'');
  v_msg:=format('Ndg %s, mkopo Tsh %s umeidhinishwa. Riba %s, jumla %s, miezi %s. Ingia akaunti yako kuthibitisha. OGESEOUS',v_name,t.principal_amount,t.total_interest,t.total_repayable,t.period_months);
 elsif p_event='ACCEPTED' and t.status='ACCEPTED_BY_STUDENT' then
  v_key:=t.id||':ACCEPTED:'||coalesce(t.accepted_at::text,'');
  v_msg:=format('Ndg %s, umethibitisha mkopo Tsh %s. Utajulishwa baada ya fedha kutolewa. OGESEOUS',v_name,t.principal_amount);
 elsif p_event='DISBURSED' and t.status='DISBURSED' and exists(select 1 from public.disbursements d where d.terms_id=t.id and d.status='RECORDED') then
  select max(due_date) into v_due from public.loan_installments where terms_id=t.id and voided_at is null;
  if v_due is null then raise exception 'No repayment schedule'; end if;
  v_key:=t.id||':DISBURSED';
  v_msg:=format('Ndg %s, umepokea Tsh %s. Jumla ya kurejesha %s, mwisho %s. Angalia ratiba kwenye akaunti. OGESEOUS',v_name,t.principal_amount,t.total_repayable,to_char(v_due,'DD/MM/YYYY'));
 else raise exception 'Invalid notification stage'; end if;
 insert into public.loan_sms_outbox(application_id,terms_id,event,event_key,phone,message,status,provider_error)
 values(a.id,t.id,p_event,v_key,v_phone,v_msg,case when v_phone ~ '^255[67][0-9]{8}$' then 'QUEUED' else 'FAILED' end,case when v_phone !~ '^255[67][0-9]{8}$' then 'Invalid Tanzanian phone' end)
 on conflict(event_key) do nothing returning id into v_id;
 if v_id is null then select id into v_id from public.loan_sms_outbox where event_key=v_key; end if;
 return v_id;
end $$;
revoke all on function public.enqueue_loan_sms(uuid,text) from public,anon,authenticated;
create or replace function public.queue_loan_sms_on_terms() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if old.status is distinct from new.status then
  if new.status='APPROVED_TERMS' then perform public.enqueue_loan_sms(new.id,'APPROVED');
  elsif new.status='ACCEPTED_BY_STUDENT' then perform public.enqueue_loan_sms(new.id,'ACCEPTED');
  elsif new.status in ('VOIDED','DRAFT_TERMS') then update public.loan_sms_outbox set status='CANCELLED',updated_at=now() where terms_id=new.id and status='QUEUED'; end if;
 end if;
 return new;
end $$;
revoke all on function public.queue_loan_sms_on_terms() from public,anon,authenticated;
drop trigger if exists trg_queue_loan_sms on public.loan_terms;
create trigger trg_queue_loan_sms after update of status on public.loan_terms for each row execute function public.queue_loan_sms_on_terms();
create or replace function public.queue_disbursement_sms(p_terms_id uuid) returns uuid language plpgsql security definer set search_path=public as $$
begin
 if not exists(select 1 from public.users where id=auth.uid() and status='ACTIVE' and role in ('ACCOUNTANT','SUPER_ADMIN')) then raise exception 'Only authorized accounting staff can send'; end if;
 return public.enqueue_loan_sms(p_terms_id,'DISBURSED');
end $$;
revoke all on function public.queue_disbursement_sms(uuid) from public,anon;
grant execute on function public.queue_disbursement_sms(uuid) to authenticated;
create or replace function public.claim_loan_sms(p_limit integer default 20) returns setof public.loan_sms_outbox language sql security definer set search_path=public as $$
 update public.loan_sms_outbox q set status='SENDING',updated_at=now() where id in (select id from public.loan_sms_outbox where status='QUEUED' order by created_at for update skip locked limit least(greatest(p_limit,1),20)) returning q.*;
$$;
revoke all on function public.claim_loan_sms(integer) from public,anon,authenticated;
grant execute on function public.claim_loan_sms(integer) to service_role;
-- Interrupted requests are ambiguous, never retried automatically.
alter table public.collection_reminders drop constraint if exists collection_reminders_status_check;
alter table public.collection_reminders add constraint collection_reminders_status_check check(status in ('QUEUED','SENDING','SENT','FAILED','NOT_CONFIGURED','CANCELLED','ACCEPTED','DELIVERED','REJECTED','UNKNOWN'));
update public.collection_reminders set provider='DARSMS' where channel='SMS' and status='QUEUED' and attempts=0;
update public.collection_reminders set status='UNKNOWN' where channel='SMS' and (status='SENDING' or (status='QUEUED' and attempts>0));
create or replace function public.claim_darsms_reminders(p_limit integer default 2) returns setof public.collection_reminders language sql security definer set search_path=public as $$
 update public.collection_reminders r set status='SENDING',attempts=attempts+1,updated_at=now() where id in (select id from public.collection_reminders where channel='SMS' and provider='DARSMS' and status='QUEUED' and attempts=0 order by sent_at for update skip locked limit least(greatest(p_limit,1),5)) returning r.*;
$$;
revoke all on function public.claim_darsms_reminders(integer) from public,anon,authenticated;
grant execute on function public.claim_darsms_reminders(integer) to service_role;
grant select,update on public.collection_reminders to service_role;
-- New manual reminders are DARSMS, not Twilio. Prevent two queue requests for one loan per day.
create or replace function public.queue_sms_reminder(p_loan_id uuid, p_note text default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_staff public.users%rowtype;
  v_loan public.loans%rowtype;
  v_profile public.student_profiles%rowtype;
  v_phone text;
  v_message text;
  v_id uuid;
begin
  select * into v_staff from public.users
   where id = auth.uid() and status = 'ACTIVE'
     and role in ('COLLECTION_OFFICER','ACCOUNTANT','MANAGER','SUPER_ADMIN')
   limit 1;
  if v_staff.id is null then
    raise exception 'Only collection staff or managers can queue SMS reminders';
  end if;

  select * into v_loan from public.loans where id = p_loan_id;
  if v_loan.id is null then raise exception 'Loan not found'; end if;

  select * into v_profile from public.student_profiles where user_id = v_loan.user_id;
  v_phone := regexp_replace(coalesce(v_profile.phone,''),'[^0-9]','','g');
  if v_phone ~ '^0[67][0-9]{8}$' then v_phone := '255'||substr(v_phone,2); end if;
  if v_phone ~ '^[67][0-9]{8}$' then v_phone := '255'||v_phone; end if;
  if v_phone !~ '^255[67][0-9]{8}$' then raise exception 'Invalid customer phone'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_loan_id::text,0));
  select id into v_id from public.collection_reminders where loan_id=p_loan_id and channel='SMS' and sent_at >= (now() - interval '24 hours') and status in ('QUEUED','SENDING','ACCEPTED','SENT','DELIVERED','UNKNOWN') order by sent_at desc limit 1;
  if v_id is not null then return v_id; end if;

  if v_phone is null then
    raise exception 'The student has no phone number recorded';
  end if;

  v_message := 'Repayment reminder: please check your loan balance and due date in the OGESEOUS MICROFINANCE CO. LTD application.';
  -- Staff notes remain internal; never include them in an outbound SMS.

  insert into public.collection_reminders
    (loan_id, channel, note, sent_by, to_phone, message, provider, status, attempts, next_attempt_at)
  values
    (p_loan_id, 'SMS', nullif(btrim(coalesce(p_note, '')), ''), auth.uid(), v_phone,
     v_message, 'DARSMS', 'QUEUED', 0, now())
  returning id into v_id;

  insert into public.audit_logs(actor_id, action, entity, entity_id, metadata)
    values(auth.uid(), 'SMS_REMINDER_QUEUED', 'collection_reminders', v_id::text,
           jsonb_build_object('loan_id', p_loan_id, 'phone_masked', left(v_phone, 4) || '...' || right(v_phone, 3)));

  return v_id;
end $$;
notify pgrst, 'reload schema';

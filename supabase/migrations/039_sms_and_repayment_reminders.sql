-- Migration 039: Modules 8/9 — repayment reminders and SMS alerts.
-- Additive. Runs after 038. It uses the existing collection_reminders table and existing loan
-- schedule/arrears data; it does not invent a second reminder model or a second arrears model.
--
-- Provider policy: Twilio, read only by Supabase Edge Function secrets. The browser never receives
-- Account SID, auth token, or message service SID. Without credentials the queue is not sent.

-- =======================================================================================
-- 1. Settings
-- =======================================================================================
insert into public.app_settings (key, value) values
  ('sms_enabled', 'false'),
  ('sms_due_days', '3'),
  ('sms_arrears_days', '1')
on conflict (key) do nothing;


-- =======================================================================================
-- 2. Queue fields on the existing reminders table.
--
-- The 008 table is the delivery log, so the queue and the audit trail are one row. Existing rows
-- become legacy/manual entries; NULL means the old behavior and are not auto-processed.
-- =======================================================================================
alter table public.collection_reminders
  add column if not exists status text,
  add column if not exists to_phone text,
  add column if not exists message text,
  add column if not exists provider text,
  add column if not exists provider_message_id text,
  add column if not exists provider_error text,
  add column if not exists attempts integer,
  add column if not exists next_attempt_at timestamptz,
  add column if not exists delivered_at timestamptz,
  add column if not exists updated_at timestamptz;

alter table public.collection_reminders
  alter column status set default 'SENT',
  alter column attempts set default 0,
  alter column next_attempt_at set default now(),
  alter column updated_at set default now();

update public.collection_reminders
  set status = 'SENT', attempts = 0, updated_at = coalesce(updated_at, sent_at)
where status is null;

update public.collection_reminders
  set attempts = 0
where attempts is null;

alter table public.collection_reminders
  alter column status set not null,
  alter column attempts set not null,
  alter column updated_at set not null;

alter table public.collection_reminders drop constraint if exists collection_reminders_status_check;
alter table public.collection_reminders
  add constraint collection_reminders_status_check
  check (status in ('QUEUED','SENDING','SENT','FAILED','NOT_CONFIGURED','CANCELLED'));

alter table public.collection_reminders drop constraint if exists collection_reminders_channel_check;
alter table public.collection_reminders
  add constraint collection_reminders_channel_check
  check (channel in ('SMS','EMAIL','CALL','VISIT'));

alter table public.collection_reminders drop constraint if exists collection_reminders_attempts_check;
alter table public.collection_reminders
  add constraint collection_reminders_attempts_check
  check (attempts >= 0);

create index if not exists collection_reminders_queue_idx
  on public.collection_reminders(status, next_attempt_at)
  where channel = 'SMS';

create trigger trg_collection_reminders_touch before update on public.collection_reminders
  for each row execute function public.touch_updated_at();


-- =======================================================================================
-- 3. Staff enqueue RPC
-- =======================================================================================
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
  v_phone := nullif(btrim(coalesce(v_profile.phone, '')), '');

  if v_phone is null then
    raise exception 'The student has no phone number recorded';
  end if;

  v_message := 'Repayment reminder: please check your loan balance and due date in the OGESEOUS MICROFINANCE CO. LTD application.';
  if nullif(btrim(coalesce(p_note, '')), '') is not null then
    v_message := v_message || ' Staff note: ' || left(btrim(p_note), 180);
  end if;

  insert into public.collection_reminders
    (loan_id, channel, note, sent_by, to_phone, message, provider, status, attempts, next_attempt_at)
  values
    (p_loan_id, 'SMS', nullif(btrim(coalesce(p_note, '')), ''), auth.uid(), v_phone,
     v_message, 'TWILIO', 'QUEUED', 0, now())
  returning id into v_id;

  insert into public.audit_logs(actor_id, action, entity, entity_id, metadata)
    values(auth.uid(), 'SMS_REMINDER_QUEUED', 'collection_reminders', v_id::text,
           jsonb_build_object('loan_id', p_loan_id, 'phone_masked', left(v_phone, 4) || '...' || right(v_phone, 3)));

  return v_id;
end $$;
revoke all on function public.queue_sms_reminder(uuid,text) from public;
grant execute on function public.queue_sms_reminder(uuid,text) to authenticated;


-- Manual reminders remain manual. The old log_reminder() is re-created to keep all channel types
-- and return an explicit queue outcome for SMS without letting the browser call Twilio.
create or replace function public.log_reminder(p_loan_id uuid, p_channel text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.users
                  where id = auth.uid()
                    and role in ('COLLECTION_OFFICER','ACCOUNTANT','MANAGER','SUPER_ADMIN')
                    and status = 'ACTIVE') then
    raise exception 'Only collection staff or managers can log reminders';
  end if;

  if upper(trim(coalesce(p_channel, ''))) not in ('SMS','EMAIL','CALL','VISIT') then
    raise exception 'Invalid reminder channel';
  end if;

  insert into public.collection_reminders
    (loan_id, channel, note, sent_by, status, attempts, next_attempt_at)
  values
    (p_loan_id, upper(trim(p_channel)), nullif(btrim(coalesce(p_note, '')), ''), auth.uid(),
     case when upper(trim(p_channel)) = 'SMS' then 'NOT_CONFIGURED' else 'SENT' end,
     0, now());

  insert into public.audit_logs(actor_id, action, entity, entity_id, metadata)
    values(auth.uid(), 'REMINDER_LOGGED', 'loans', p_loan_id::text,
           jsonb_build_object('channel', upper(trim(p_channel))));
end $$;
revoke all on function public.log_reminder(uuid,text,text) from public;
grant execute on function public.log_reminder(uuid,text,text) to authenticated;


-- =======================================================================================
-- 4. Queue reader for the Edge Function (service role only).
--
-- The Edge Function authenticates with the service-role key, which never reaches a browser. The
-- RPC itself is not granted to authenticated/anon, so direct API callers cannot claim queue rows.
-- =======================================================================================
create or replace function public.claim_sms_reminders(p_limit integer default 20)
returns table (
  reminder_id uuid,
  loan_id uuid,
  phone text,
  message text,
  attempts integer
)
language plpgsql security definer set search_path = public as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 100);
begin
  return query
  with claims as (
    select r.id
      from public.collection_reminders r
     where r.channel = 'SMS'
       and r.status = 'QUEUED'
       and coalesce(r.next_attempt_at, now()) <= now()
       and coalesce(r.attempts, 0) < 3
     order by r.next_attempt_at asc, r.sent_at asc
     for update skip locked
     limit v_limit
  )
  update public.collection_reminders r
     set status = 'SENDING', attempts = r.attempts + 1,
         updated_at = now()
    from claims c
   where r.id = c.id
  returning r.id, r.loan_id, r.to_phone, r.message, r.attempts;
end $$;
revoke all on function public.claim_sms_reminders(integer) from public, anon, authenticated;

create or replace function public.complete_sms_reminder(
  p_id uuid,
  p_status text,
  p_provider_message_id text default null,
  p_error text default null
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_status text := upper(trim(coalesce(p_status, '')));
begin
  if v_status not in ('SENT','FAILED','NOT_CONFIGURED','CANCELLED') then
    raise exception 'Invalid SMS reminder status';
  end if;

  update public.collection_reminders
     set status = v_status,
         provider_message_id = nullif(btrim(coalesce(p_provider_message_id, '')), ''),
         provider_error = nullif(left(btrim(coalesce(p_error, '')), 1000), ''),
         delivered_at = case when v_status = 'SENT' then now() else delivered_at end,
         next_attempt_at = case
           when v_status = 'FAILED' then now() + interval '15 minutes'
           else next_attempt_at end,
         updated_at = now()
   where id = p_id;

  if not found then raise exception 'SMS reminder not found'; end if;
end $$;
revoke all on function public.complete_sms_reminder(uuid,text,text,text) from public, anon, authenticated;


-- =======================================================================================
-- 5. Due/arrears queue builders
--
-- A staff member can create queue entries for an overdue loan. This does not invent a scheduler;
-- it exposes the existing schedule to the Edge Function only. The setting sms_due_days and
-- sms_arrears_days are stored for operator policy, but Twilio sending requires sms_enabled=true.
-- =======================================================================================
create or replace function public.queue_due_sms_reminders(p_limit integer default 100)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_count integer := 0;
  r record;
begin
  if not exists (select 1 from public.users
                  where id = auth.uid()
                    and role in ('COLLECTION_OFFICER','MANAGER','SUPER_ADMIN')
                    and status = 'ACTIVE') then
    raise exception 'Only collection staff or managers can queue due reminders';
  end if;

  for r in
    select distinct i.loan_id
      from public.loan_installments i
      join public.loans l on l.id = i.loan_id
     where l.status in ('ACTIVE','DEFAULTED')
       and i.voided_at is null
       and i.amount_due > i.amount_paid
       and i.due_date >= current_date
       and i.due_date <= current_date + coalesce(nullif(trim((select value from public.app_settings where key='sms_due_days')), '')::int, 3)
       and not exists (
         select 1 from public.collection_reminders cr
          where cr.loan_id = i.loan_id and cr.channel='SMS'
            and cr.status in ('QUEUED','SENDING','SENT')
            and cr.sent_at >= current_date
       )
     order by i.loan_id
     limit least(greatest(coalesce(p_limit,100),1),500)
  loop
    begin
      perform public.queue_sms_reminder(r.loan_id, 'Scheduled repayment reminder');
      v_count := v_count + 1;
    exception when others then
      -- A missing or malformed student phone is one loan's problem, not a reason to reject a batch.
      continue;
    end;
  end loop;

  return v_count;
end $$;
revoke all on function public.queue_due_sms_reminders(integer) from public;
grant execute on function public.queue_due_sms_reminders(integer) to authenticated;

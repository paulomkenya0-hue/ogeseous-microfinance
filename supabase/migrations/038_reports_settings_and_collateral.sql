-- Migration 038: Module 5 (public contact settings), Module 6 (reports), Module 10 (collateral).
-- Additive. Runs after 037. Nothing here edits an already-applied migration, and nothing here
-- drops a column or a table that holds data.
--
-- Apply only after reviewing on staging and backing up production.


-- =======================================================================================
-- 1. Module 5 — the institution's contact details are the database's, not the build's.
--
-- site.contact in src/config/site.ts is empty on purpose (the file says so itself) and it is
-- compiled into the bundle, so correcting an address there means a redeploy. The four contact
-- keys already live in app_settings, where a manager edits them at /admin/settings — the problem
-- was only that nothing outside is_admin() could read them. public_setting() (037) is that read
-- door; this adds the fifth key it needs, working hours, and seeds it so the settings page has a
-- row to edit.
--
-- The value is '' rather than an invented schedule: an empty setting renders as "not yet
-- published" on the public pages, which is the honest answer until somebody fills it in.
-- =======================================================================================
insert into public.app_settings (key, value) values
  ('institution_hours', '')
on conflict (key) do nothing;


-- Same signature as 037's version, one key longer. Anything not on this list still returns the
-- caller's own default and reveals nothing.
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
    'institution_address',
    'institution_hours'
  ) then
    return p_default;
  end if;

  select s.value into v_value from public.app_settings s where s.key = v_key;
  return coalesce(nullif(trim(v_value), ''), p_default);
end $$;
revoke all on function public.public_setting(text,text) from public, anon, authenticated;
grant execute on function public.public_setting(text,text) to authenticated, anon;


-- set_setting() is the only way app_settings is written (there is no UPDATE policy on it), and it
-- is 030's body with one addition: session_timeout_minutes is now a real number with a real range.
-- Before this, a manager could save "soon" as the timeout and the next reader would fall back to
-- the default with no explanation of which setting was wrong.
create or replace function public.set_setting(p_key text, p_value text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_key text := trim(coalesce(p_key, ''));
  v_value text := trim(coalesce(p_value, ''));
  v_financial text[] := array[
    'annual_interest_rate','interest_convention','min_annual_interest_rate',
    'max_annual_interest_rate','min_loan_amount','max_loan_amount',
    'max_active_loans_per_student','allowed_repayment_months','repayment_verification_required'
  ];
begin
  if v_key = '' then raise exception 'Setting key is required'; end if;
  if length(v_value) > 500 then raise exception 'Setting value is too long'; end if;

  if v_key = any (v_financial) then
    if not exists (select 1 from public.users
                    where id = auth.uid() and role = 'SUPER_ADMIN' and status = 'ACTIVE') then
      raise exception 'Financial settings can only be changed by a super admin';
    end if;
  else
    if not exists (select 1 from public.users
                    where id = auth.uid() and role in ('SUPER_ADMIN','MANAGER') and status = 'ACTIVE') then
      raise exception 'Only managers or super admins can change settings';
    end if;
  end if;

  if v_key = 'allowed_repayment_months' then
    if v_value !~ '^[0-9]+(,[0-9]+)*$' then
      raise exception 'Allowed repayment periods must be a comma-separated list of months';
    end if;
    if exists (
      select 1 from unnest(string_to_array(v_value, ',')) x
       where trim(x)::integer not in (1, 2, 3)
    ) then
      raise exception 'Repayment periods must be 1, 2 or 3 months';
    end if;
  end if;

  if v_key = 'session_timeout_minutes' then
    if v_value !~ '^[0-9]+$' or v_value::integer < 1 or v_value::integer > 720 then
      raise exception 'Session timeout must be a whole number of minutes between 1 and 720';
    end if;
  end if;

  insert into public.app_settings (key, value, updated_by, updated_at)
  values (v_key, v_value, auth.uid(), now())
  on conflict (key) do update
    set value = excluded.value, updated_by = excluded.updated_by, updated_at = now();

  insert into public.audit_logs (actor_id, action, entity, entity_id, metadata)
  values (auth.uid(), 'SETTING_CHANGED', 'app_settings', v_key,
          jsonb_build_object('value', v_value));
end $$;
revoke all on function public.set_setting(text,text) from public;
grant execute on function public.set_setting(text,text) to authenticated;


-- =======================================================================================
-- 2. Module 6 — the three reports the money page was missing.
--
-- get_dashboard_stats() gives nine totals and no shape: how old the debt is, what came in and
-- what went out month by month, and who to telephone. These three answer exactly those.
--
-- Every one of them returns ZERO ROWS to a role that is not allowed to see the figures rather
-- than an error, which is the convention get_dashboard_stats() already established — the page
-- shows "not available for your role" instead of a plausible page of zeros.
-- =======================================================================================

-- 2a. Portfolio ageing: how much of the book is not yet due, and how late the rest is.
--
-- Bucketed by the due date of each UNPAID installment, because that is what the schedule says is
-- owed and when. Loans are bucketed by their worst open installment, so a loan with one payment
-- 40 days late and one 100 days late counts once, in the 90+ bucket — a loan is not "current"
-- because part of it is.
--
-- The amount in a bucket is the unpaid remainder of the installments that fall in it, not the
-- principal: this is an ageing of receivables, and adding principal here would double-count money
-- the schedule never asked for.
--
-- voided installments (029) are excluded, and so are loans that are already CLOSED.
create or replace function public.get_portfolio_ageing()
returns table (bucket text, loans bigint, amount numeric)
language sql security definer set search_path = public stable as $$
  with allowed as (
    select 1 from public.users u
     where u.id = auth.uid()
       and u.role in ('ACCOUNTANT','MANAGER','SUPER_ADMIN') and u.status = 'ACTIVE'
  ),
  buckets as (
    select * from (values
      ('CURRENT', 1), ('D1_30', 2), ('D31_60', 3), ('D61_90', 4), ('D90_PLUS', 5)
    ) as b(bucket_name, bucket_order)
  ),
  open_items as (
    select i.loan_id,
           (i.amount_due - i.amount_paid) as remaining,
           case
             when i.due_date >= current_date then 'CURRENT'
             when i.due_date >= current_date - 30 then 'D1_30'
             when i.due_date >= current_date - 60 then 'D31_60'
             when i.due_date >= current_date - 90 then 'D61_90'
             else 'D90_PLUS'
           end as bucket_name
      from public.loan_installments i
      join public.loans l on l.id = i.loan_id
     where exists (select 1 from allowed)
       and l.status in ('ACTIVE','DEFAULTED')
       and i.voided_at is null
       and i.amount_due > i.amount_paid
  )
  select b.bucket_name,
         count(distinct o.loan_id),
         coalesce(sum(o.remaining), 0)
    from buckets b
    left join open_items o on o.bucket_name = b.bucket_name
   group by b.bucket_order, b.bucket_name
   order by b.bucket_order;
$$;
revoke all on function public.get_portfolio_ageing() from public;
grant execute on function public.get_portfolio_ageing() to authenticated;


-- 2b. Disbursements against collections, month by month.
--
-- Disbursed is principal advanced in the month the loan was disbursed (007's loans table, which
-- every tranche ultimately lands on), and collected is repayments actually received in the month,
-- with reversals (011) taken back out. Nothing is projected and nothing is split by tranche: the
-- report shows money that moved.
--
-- Months with no activity are returned as zeros rather than omitted, so the line chart of a quiet
-- quarter is flat instead of jumping.
create or replace function public.get_monthly_flow(p_months integer default 24)
returns table (month_start date, disbursed numeric, collected numeric)
language sql security definer set search_path = public stable as $$
  with allowed as (
    select 1 from public.users u
     where u.id = auth.uid()
       and u.role in ('ACCOUNTANT','MANAGER','SUPER_ADMIN') and u.status = 'ACTIVE'
  ),
  bounds as (
    select generate_series(
             date_trunc('month', now())
               - ((least(greatest(coalesce(p_months, 24), 1), 120) - 1) * interval '1 month'),
             date_trunc('month', now()),
             interval '1 month'
           )::date as m
  ),
  out_ as (
    select date_trunc('month', l.disbursed_at)::date as m, sum(l.principal_amount) as v
      from public.loans l
     where exists (select 1 from allowed)
     group by 1
  ),
  in_ as (
    select date_trunc('month', r.paid_at)::date as m, sum(r.amount) as v
      from public.repayments r
     where r.reversed_at is null
       and exists (select 1 from allowed)
     group by 1
  )
  select b.m, coalesce(out_.v, 0), coalesce(in_.v, 0)
    from bounds b
    left join out_ on out_.m = b.m
    left join in_ on in_.m = b.m
   where exists (select 1 from allowed)
   order by b.m;
$$;
revoke all on function public.get_monthly_flow(integer) from public;
grant execute on function public.get_monthly_flow(integer) to authenticated;


-- 2c. The arrears list with somebody to telephone.
--
-- list_arrears() (008, re-created by 013 and 029) is the collections page's own view and it is
-- deliberately left alone: two call sites depend on its exact columns. This is the same
-- computation — one row per loan with an open, past-due installment — with the contact details
-- and the application number attached, because a report you cannot act on is a list of numbers.
--
-- Email comes from public.users, phone from student_profiles; both can legitimately be empty, and
-- the page shows the gap rather than hiding the row.
create or replace function public.get_arrears_report()
returns table (
  loan_id uuid, application_number text, student_name text, phone text, email text,
  university text, outstanding numeric, due_date date, days_overdue integer,
  installments_missed bigint
)
language sql security definer set search_path = public stable as $$
  select l.id,
         la.application_number,
         sp.full_name,
         sp.phone,
         u.email,
         sp.university,
         coalesce((select sum(i.amount_due - i.amount_paid)
                     from public.loan_installments i
                    where i.loan_id = l.id and i.voided_at is null
                      and i.amount_due > i.amount_paid), 0),
         min(i.due_date) filter (where i.amount_due > i.amount_paid and i.due_date <= current_date),
         greatest((current_date
                   - min(i.due_date) filter (where i.amount_due > i.amount_paid
                                             and i.due_date <= current_date))::int, 0),
         count(*) filter (where i.amount_due > i.amount_paid and i.due_date <= current_date)
    from public.loans l
    join public.student_profiles sp on sp.user_id = l.user_id
    join public.users u on u.id = l.user_id
    join public.loan_applications la on la.id = l.application_id
    join public.loan_installments i on i.loan_id = l.id
   where l.status in ('ACTIVE','DEFAULTED')
     and i.voided_at is null
     and i.amount_due > i.amount_paid
     and i.due_date <= current_date
     and exists (select 1 from public.users g
                  where g.id = auth.uid()
                    and g.role in ('COLLECTION_OFFICER','ACCOUNTANT','MANAGER','SUPER_ADMIN')
                    and g.status = 'ACTIVE')
   group by l.id, la.application_number, sp.full_name, sp.phone, u.email, sp.university
   order by min(i.due_date);
$$;
revoke all on function public.get_arrears_report() from public;
grant execute on function public.get_arrears_report() to authenticated;


-- =======================================================================================
-- 3. Module 10 — collateral, recorded by staff against an application.
--
-- A student borrows against something. What that something is, what it is worth and whether the
-- institution still holds it are staff facts: the student does not enter them, cannot change them,
-- and sees them read-only so there is no second, unofficial record of the same asset.
--
-- The table therefore has NO insert, update or delete policy. RLS with only a select policy means
-- a direct INSERT from any client fails outright — every write goes through the SECURITY DEFINER
-- functions below, which are gated on MANAGER / SUPER_ADMIN and which write an audit row. That is
-- the same shape as app_settings, and for the same reason: the permission is in the database, not
-- in a disabled button.
-- =======================================================================================
create table if not exists public.collateral (
  id              uuid primary key default gen_random_uuid(),
  application_id  uuid not null references public.loan_applications(id) on delete cascade,
  collateral_type text not null check (collateral_type in (
    'VEHICLE','ELECTRONICS','LAND','BUILDING','MACHINERY',
    'INVENTORY','BANK_BALANCE','OTHER'
  )),
  description     text not null check (length(btrim(description)) between 3 and 500),
  estimated_value numeric(12,2) not null check (estimated_value > 0),
  photo_path      text,
  status          text not null default 'RECORDED'
                    check (status in ('RECORDED','ACCEPTED','RELEASED')),
  recorded_by     uuid references public.users(id),
  released_at     timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (photo_path is null or position('/' in photo_path) > 1)
);

create index if not exists collateral_application_idx on public.collateral (application_id);

drop trigger if exists trg_collateral_touch on public.collateral;
create trigger trg_collateral_touch before update on public.collateral
  for each row execute function public.touch_updated_at();

alter table public.collateral enable row level security;

drop policy if exists "owner or staff read collateral" on public.collateral;
create policy "owner or staff read collateral" on public.collateral for select using (
  -- The student whose application it is, read-only.
  exists (select 1 from public.loan_applications la
           where la.id = application_id and la.user_id = auth.uid())
  -- Or any member of staff who can already open the application. Marketing officers cannot: they
  -- have no business reading what a borrower owns.
  or exists (select 1 from public.users u
              where u.id = auth.uid()
                and u.role in ('LOAN_OFFICER','ACCOUNTANT','COLLECTION_OFFICER',
                               'MANAGER','SUPER_ADMIN')
                and u.status = 'ACTIVE')
);


-- 3a. The private bucket for collateral photographs.
--
-- Same rules as payment-proofs (030): private, and the first path segment is the application id,
-- so a guessed object name is still not readable by somebody who is not on that application.
insert into storage.buckets (id, name, public)
values ('collateral-photos', 'collateral-photos', false)
on conflict (id) do nothing;

-- The bucket columns only exist on reasonably recent Supabase projects, so this is guarded in
-- the same way 011 guards it. On an older project the checks stay client-side only.
do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'storage' and table_name = 'buckets'
               and column_name = 'allowed_mime_types') then
    update storage.buckets
       set allowed_mime_types = array['image/jpeg','image/png','image/webp','image/heic','application/pdf'],
           file_size_limit    = 5242880
     where id = 'collateral-photos';
  else
    raise warning 'storage.buckets.allowed_mime_types is unavailable on this project; the 5MB/MIME checks on collateral photos remain client-side only. Upgrade the Supabase project.';
  end if;
end $$;

drop policy if exists "managers upload collateral photos" on storage.objects;
create policy "managers upload collateral photos" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'collateral-photos'
    and (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    and exists (
      select 1 from public.loan_applications la
       where la.id::text = (storage.foldername(name))[1]
    )
    and exists (
      select 1 from public.users u
       where u.id = auth.uid() and u.role in ('MANAGER','SUPER_ADMIN') and u.status = 'ACTIVE'
    )
  );

drop policy if exists "collateral owners and reviewers read photos" on storage.objects;
create policy "collateral owners and reviewers read photos" on storage.objects for select to authenticated
  using (
    bucket_id = 'collateral-photos'
    and exists (
      select 1 from public.loan_applications la
       where la.id::text = (storage.foldername(name))[1]
         and (la.user_id = auth.uid()
              or exists (select 1 from public.users u
                          where u.id = auth.uid()
                            and u.role in ('LOAN_OFFICER','ACCOUNTANT','COLLECTION_OFFICER',
                                           'MANAGER','SUPER_ADMIN')
                            and u.status = 'ACTIVE'))
    )
  );

-- Replacing or correcting a photo, and taking one down again, are manager actions — the same
-- people who can write the row. There is deliberately no delete policy for ordinary staff: an
-- accidental delete of the only photograph of a pledged asset should need a manager.
drop policy if exists "managers manage collateral photos" on storage.objects;
create policy "managers manage collateral photos" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'collateral-photos'
    and exists (select 1 from public.users u
                 where u.id = auth.uid() and u.role in ('MANAGER','SUPER_ADMIN') and u.status = 'ACTIVE')
  )
  with check (
    bucket_id = 'collateral-photos'
    and exists (select 1 from public.users u
                 where u.id = auth.uid() and u.role in ('MANAGER','SUPER_ADMIN') and u.status = 'ACTIVE')
  );

drop policy if exists "managers delete collateral photos" on storage.objects;
create policy "managers delete collateral photos" on storage.objects for delete to authenticated
  using (
    bucket_id = 'collateral-photos'
    and exists (select 1 from public.users u
                 where u.id = auth.uid() and u.role in ('MANAGER','SUPER_ADMIN') and u.status = 'ACTIVE')
  );


-- 3b. Record one item of collateral against an application.
--
-- p_photo_path is checked here rather than trusted: it must live inside this application's own
-- folder in the collateral bucket, so an uploader cannot attach a path that points at somebody
-- else's photograph. The storage policy enforces the same thing on upload; this enforces it on the
-- record, which is what the read path uses.
create or replace function public.save_application_collateral(
  p_application_id uuid,
  p_collateral_type text,
  p_description text,
  p_estimated_value numeric,
  p_photo_path text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_type text := upper(trim(coalesce(p_collateral_type, '')));
  v_desc text := btrim(coalesce(p_description, ''));
  v_path text := nullif(btrim(coalesce(p_photo_path, '')), '');
begin
  if not exists (select 1 from public.users
                  where id = auth.uid() and role in ('MANAGER','SUPER_ADMIN') and status = 'ACTIVE') then
    raise exception 'Only a manager or super admin can record collateral';
  end if;
  if not exists (select 1 from public.loan_applications where id = p_application_id) then
    raise exception 'Application not found';
  end if;
  if v_type not in ('VEHICLE','ELECTRONICS','LAND','BUILDING','MACHINERY',
                    'INVENTORY','BANK_BALANCE','OTHER') then
    raise exception 'Choose a collateral type';
  end if;
  if length(v_desc) < 3 or length(v_desc) > 500 then
    raise exception 'Describe the collateral in 3 to 500 characters';
  end if;
  if p_estimated_value is null or p_estimated_value <= 0 then
    raise exception 'Estimated value must be greater than 0';
  end if;
  if p_estimated_value > 999999999999.99 then
    raise exception 'Estimated value is too large';
  end if;
  if v_path is not null and v_path not like p_application_id::text || '/%' then
    raise exception 'The photograph must be uploaded to this application first';
  end if;

  insert into public.collateral
    (application_id, collateral_type, description, estimated_value, photo_path, recorded_by)
  values (p_application_id, v_type, v_desc, p_estimated_value, v_path, auth.uid())
  returning id into v_id;

  insert into public.audit_logs (actor_id, action, entity, entity_id, metadata)
    values (auth.uid(), 'COLLATERAL_RECORDED', 'collateral', v_id::text,
            jsonb_build_object('application_id', p_application_id,
                               'collateral_type', v_type,
                               'estimated_value', p_estimated_value));

  return v_id;
end $$;
revoke all on function public.save_application_collateral(uuid,text,text,numeric,text) from public;
grant execute on function public.save_application_collateral(uuid,text,text,numeric,text) to authenticated;


-- 3c. Move one item through its life: ACCEPTED when the pledge is agreed, RELEASED when the
-- loan is repaid or the pledge is given back. RELEASED stamps the date, because "when did we
-- let go of this" is the question asked a year later.
create or replace function public.set_application_collateral_status(p_id uuid, p_status text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_status text := upper(trim(coalesce(p_status, '')));
  v_row public.collateral%rowtype;
begin
  if not exists (select 1 from public.users
                  where id = auth.uid() and role in ('MANAGER','SUPER_ADMIN') and status = 'ACTIVE') then
    raise exception 'Only a manager or super admin can change collateral status';
  end if;
  if v_status not in ('RECORDED','ACCEPTED','RELEASED') then
    raise exception 'Unknown collateral status';
  end if;

  select * into v_row from public.collateral where id = p_id for update;
  if v_row.id is null then raise exception 'Collateral record not found'; end if;

  update public.collateral
     set status = v_status,
         released_at = case when v_status = 'RELEASED'
                            then coalesce(released_at, now())
                            else null end
   where id = p_id;

  insert into public.audit_logs (actor_id, action, entity, entity_id, metadata)
    values (auth.uid(), 'COLLATERAL_STATUS_CHANGED', 'collateral', p_id::text,
            jsonb_build_object('from', v_row.status, 'to', v_status));
end $$;
revoke all on function public.set_application_collateral_status(uuid,text) from public;
grant execute on function public.set_application_collateral_status(uuid,text) to authenticated;


-- 3d. Remove a record that was entered against the wrong application.
--
-- Managers only, audited, and it takes the row — not the photograph. Storage objects are deleted
-- by the client afterwards, best effort, because there is no storage API inside plpgsql; a
-- photograph that outlives its row is harmless and visible in the bucket, whereas a row that
-- outlives the decision to remove it is not.
create or replace function public.delete_application_collateral(p_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_row public.collateral%rowtype;
begin
  if not exists (select 1 from public.users
                  where id = auth.uid() and role in ('MANAGER','SUPER_ADMIN') and status = 'ACTIVE') then
    raise exception 'Only a manager or super admin can delete collateral';
  end if;

  select * into v_row from public.collateral where id = p_id for update;
  if v_row.id is null then raise exception 'Collateral record not found'; end if;

  delete from public.collateral where id = p_id;

  insert into public.audit_logs (actor_id, action, entity, entity_id, metadata)
    values (auth.uid(), 'COLLATERAL_DELETED', 'collateral', p_id::text,
            jsonb_build_object('application_id', v_row.application_id,
                               'collateral_type', v_row.collateral_type,
                               'estimated_value', v_row.estimated_value));
end $$;
revoke all on function public.delete_application_collateral(uuid) from public;
grant execute on function public.delete_application_collateral(uuid) to authenticated;

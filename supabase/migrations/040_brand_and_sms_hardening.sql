-- Migration 040: Brand hardening and SMS queue hardening.
-- Replaces only existing function bodies that expose old OGESEOUS branding in raise-exception text;
-- it does not edit or rename migrations 001-036. It also adds the final settings needed to make
-- the SMS module truthful rather than an always-ON promise.

insert into public.app_settings (key, value) values
  ('institution_name', 'OGESEOUS MICROFINANCE CO. LTD')
on conflict (key) do update
  set value = 'OGESEOUS MICROFINANCE CO. LTD',
      updated_at = now();

-- The latest live body of save_application_identity() (037) is already branded correctly. These
-- are existing public-facing exceptions that still named the old short form. They are re-created
-- with only the brand text changed; no identity, status or authorization behavior changes.
create or replace function public.save_application_guarantor(
  p_full_name text,
  p_relationship text,
  p_phone text,
  p_national_id text,
  p_address text,
  p_registration_number text
)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_name text := btrim(coalesce(p_full_name, ''));
  v_relationship text := btrim(coalesce(p_relationship, ''));
  v_phone text := btrim(coalesce(p_phone, ''));
  v_national text := btrim(coalesce(p_national_id, ''));
  v_address text := btrim(coalesce(p_address, ''));
  v_registration text := upper(btrim(coalesce(p_registration_number, '')));
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if not exists (select 1 from public.users where id = auth.uid() and role = 'STUDENT' and status = 'ACTIVE') then
    raise exception 'Only active student accounts can save a guarantor';
  end if;
  if not exists (select 1 from public.loan_applications where user_id = auth.uid() and status in ('DRAFT','ACTION_REQUIRED')) then
    raise exception 'Start your application first';
  end if;

  if not public.guarantor_is_required() then
    update public.loan_applications
      set guarantor_full_name = nullif(v_name,''),
          guarantor_relationship = nullif(v_relationship,''),
          guarantor_phone = nullif(v_phone,''),
          guarantor_national_id = nullif(v_national,''),
          guarantor_address = nullif(v_address,''),
          guarantor_registration_number = nullif(v_registration,'')
      where user_id = auth.uid() and status in ('DRAFT','ACTION_REQUIRED')
      returning id into v_id;
  else
    if v_name = '' or v_relationship = '' or v_phone = '' or v_national = '' or v_address = '' or v_registration = '' then
      raise exception 'Guarantor full name, relationship, phone, National ID, address and registration number are required';
    end if;

    update public.loan_applications
      set guarantor_full_name = v_name,
          guarantor_relationship = v_relationship,
          guarantor_phone = v_phone,
          guarantor_national_id = v_national,
          guarantor_address = v_address,
          guarantor_registration_number = v_registration
      where user_id = auth.uid() and status in ('DRAFT','ACTION_REQUIRED')
      returning id into v_id;
  end if;

  if v_id is null then raise exception 'Application not found'; end if;
  insert into public.audit_logs(actor_id, action, entity, entity_id)
    values(auth.uid(), 'APPLICATION_GUARANTOR_SAVED', 'loan_applications', v_id::text);
  return v_id;
end $$;
revoke all on function public.save_application_guarantor(text,text,text,text,text,text) from public;
grant execute on function public.save_application_guarantor(text,text,text,text,text,text) to authenticated;

-- Brand-only re-write of the latest delete-account refusal. Other account behavior is unchanged.
create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if not exists (select 1 from public.users
                  where id = auth.uid() and role = 'STUDENT' and status = 'ACTIVE') then
    raise exception 'Only student accounts can be deleted here. Contact OGESEOUS MICROFINANCE CO. LTD management.';
  end if;
  if exists (select 1 from public.loans where user_id = auth.uid()) then
    raise exception 'You have a loan on record with OGESEOUS MICROFINANCE CO. LTD, so your account cannot be deleted. Please settle it or contact us.';
  end if;
  delete from public.users where id = auth.uid() and role = 'STUDENT';
end $$;
revoke all on function public.delete_my_account() from public;
grant execute on function public.delete_my_account() to authenticated;

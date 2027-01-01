-- 045: manual applicant details, supporting documents and durable DARSMS outbox.
-- Apply only after 044; no historical financial rows are deleted.
drop trigger if exists trg_rucu_auto_verify_insert on public.loan_applications;
drop trigger if exists trg_rucu_auto_verify_update on public.loan_applications;
revoke execute on function public.verify_student_from_register(text,text), public.declare_application_student(text,text,text,text), public.submit_rucu_form_four_index(text), public.save_application_guarantor(text,text,text,text,text) from public, anon, authenticated;
alter table public.student_profiles drop constraint if exists student_profiles_university_check;
alter table public.student_profiles add constraint student_profiles_university_check check (university in ('RUCU','MKWAWA','IU','OTHER'));
alter table public.loan_documents drop constraint if exists loan_documents_doc_type_check;
alter table public.loan_documents add constraint loan_documents_doc_type_check check (doc_type in ('STUDENT_ID','NATIONAL_ID','GUARANTOR_ID','FORM_FOUR_CERTIFICATE','OTHER'));
insert into public.app_settings(key,value) values ('institution_phone','0622833881'),('institution_email','ogesaanthony664@gmail.com'),('institution_address','ILALA-IRINGA'),('institution_hours','24/7'),('required_application_documents','NATIONAL_ID,FORM_FOUR_CERTIFICATE,STUDENT_ID') on conflict(key) do update set value=excluded.value,updated_at=now();
-- Staff can still review documents and verify identity; new self-declarations reset prior verification.
create or replace function public.declare_application_customer(
  p_university text, p_full_name text, p_registration text, p_form_four_index text, p_programme text, p_year_of_study text
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_app uuid;
  v_holder uuid;
  v_name text := trim(coalesce(p_full_name, ''));
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if not exists (select 1 from public.users where id = auth.uid() and role = 'STUDENT' and status = 'ACTIVE') then
    raise exception 'Only active student accounts can apply for a loan';
  end if;
  if p_university is null or p_university not in ('RUCU','MKWAWA','IU','OTHER','NONE') then raise exception 'Select applicant status'; end if;
  if p_university <> 'NONE' and (length(trim(coalesce(p_programme,''))) < 1 or coalesce(p_year_of_study,'') !~ '^[1-9]$') then raise exception 'Programme and year of study are required'; end if;
  if length(v_name) > 200 or length(coalesce(p_registration,'')) > 100 or length(coalesce(p_form_four_index,'')) > 100 or length(coalesce(p_programme,'')) > 200 then raise exception 'Applicant details too long'; end if;
  if length(v_name) < 3 then raise exception 'Enter your full name as it appears on your registration'; end if;
  if p_university <> 'NONE' and length(trim(coalesce(p_registration, ''))) < 3 then raise exception 'Enter your registration number'; end if;
  if length(trim(coalesce(p_form_four_index, ''))) < 3 then raise exception 'Enter your Form Four Index Number'; end if;

  select sp.user_id into v_holder from public.student_profiles sp
   where sp.university = p_university and lower(sp.registration_number) = lower(trim(p_registration))
     and sp.user_id <> auth.uid() limit 1;
  if v_holder is not null then
    raise exception 'That registration number is already registered to an account here. Sign in with that account instead of creating a new one.';
  end if;

  perform public.trusted_write();
  update public.student_profiles
     set full_name = v_name, university = nullif(p_university,'NONE'),
         registration_number = case when p_university <> 'NONE' then trim(p_registration) end,
         programme = case when p_university <> 'NONE' then trim(p_programme) end,
         year_of_study = case when p_university <> 'NONE' then p_year_of_study end,
         verification_status = 'NOT_STARTED', verified_by = null, verified_at = null,
         form_four_index_number = trim(p_form_four_index)
   where user_id = auth.uid();

  insert into public.loan_applications
    (user_id, student_confirmed_at, verification_method, programme, year_of_study, student_verification_status)
  values (auth.uid(), now(), 'SELF_DECLARED', case when p_university <> 'NONE' then trim(p_programme) end, case when p_university <> 'NONE' then p_year_of_study end, 'AWAITING')
  on conflict (user_id) where status in (
    'DRAFT','PENDING_LOAN_OFFICER','RETURNED_TO_LOAN_OFFICER','ACTION_REQUIRED',
    'PENDING_MANAGER','PENDING_ACCOUNTANT','RETURNED_TO_ACCOUNTANT',
    'PENDING_TERMS_APPROVAL','TERMS_APPROVED','TERMS_ACCEPTED') do update
    set student_confirmed_at = excluded.student_confirmed_at,
        verification_method = excluded.verification_method, student_record_id=null, programme=excluded.programme, year_of_study=excluded.year_of_study, student_verification_status='AWAITING', student_verified_by=null, student_verified_at=null
    where public.loan_applications.status in ('DRAFT','ACTION_REQUIRED')
  returning id into v_app;
  if v_app is null then
    raise exception 'You already have an application with OGESEOUS. Open your dashboard to see its status.';
  end if;

  insert into public.audit_logs (actor_id, action, entity, entity_id, metadata)
    values (auth.uid(), 'STUDENT_DECLARED', 'loan_applications', v_app::text,
            jsonb_build_object('method', 'SELF_DECLARED', 'university', p_university));
  return v_app;
end $$;
revoke all on function public.declare_application_customer(text,text,text,text,text,text) from public,anon;
grant execute on function public.declare_application_customer(text,text,text,text,text,text) to authenticated;
create or replace function public.save_customer_guarantor(
  p_full_name text,
  p_relationship text,
  p_phone text,
  p_registration_number text,
  p_address text
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_name text := btrim(coalesce(p_full_name, ''));
  v_relationship text := btrim(coalesce(p_relationship, ''));
  v_phone text := btrim(coalesce(p_phone, ''));
  v_national text := btrim(coalesce(p_registration_number, ''));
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
      raise exception 'Guarantor full name, relationship, phone, registration number and address are required';
    end if;
    if length(v_name) < 3 then raise exception 'Enter your guarantor''s full name'; end if;
    if length(v_relationship) < 2 then raise exception 'State your relationship to the guarantor'; end if;
    if length(regexp_replace(v_phone, '[^0-9]', '', 'g')) < 9 then
      raise exception 'Enter a phone number we can reach the guarantor on';
    end if;
    if length(v_national) < 3 then raise exception 'Enter the guarantor''s registration number'; end if;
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
         guarantor_registration_number = nullif(v_national, ''),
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
revoke all on function public.save_customer_guarantor(text,text,text,text,text) from public,anon;
grant execute on function public.save_customer_guarantor(text,text,text,text,text) to authenticated;
create or replace function public.attach_application_document(
  p_application_id uuid, p_doc_type text, p_path text
) returns table (storage_path text, replaced_path text)
language plpgsql security definer set search_path = public as $$
declare v_old text; v_owner uuid;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if p_doc_type not in ('STUDENT_ID','NATIONAL_ID','FORM_FOUR_CERTIFICATE','OTHER') then raise exception 'Unknown document type'; end if;

  select user_id into v_owner from public.loan_applications where id = p_application_id;
  if v_owner is null then raise exception 'Application not found'; end if;
  if v_owner <> auth.uid() then raise exception 'You can only add documents to your own application'; end if;

  if not exists (select 1 from public.loan_applications
                  where id = p_application_id and status in ('DRAFT','ACTION_REQUIRED')) then
    raise exception 'This application is no longer editable here';
  end if;

  if not exists (
    select 1 from storage.objects o
     where o.bucket_id = 'verification-documents'
       and o.name = trim(p_path)
       and (storage.foldername(o.name))[1] = auth.uid()::text
  ) then raise exception 'That upload could not be found in your account. Please upload it again.'; end if;

  select d.storage_path into v_old from public.loan_documents d
   where d.application_id = p_application_id and d.doc_type = p_doc_type;

  insert into public.loan_documents (application_id, doc_type, storage_path)
  values (p_application_id, p_doc_type, trim(p_path))
  on conflict (application_id, doc_type) do update
    set storage_path = excluded.storage_path, uploaded_at = now();

  return query select trim(p_path), v_old;
end $$;
create or replace function public.required_document_types() returns text[] language sql stable security definer set search_path=public as $$
 select array['NATIONAL_ID','FORM_FOUR_CERTIFICATE']::text[] || case when exists(select 1 from public.student_profiles where user_id=auth.uid() and university is not null) then array['STUDENT_ID']::text[] else '{}'::text[] end;
$$;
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
  if v_row.student_confirmed_at is null or v_row.verification_method is distinct from 'SELF_DECLARED' then
    raise exception 'Enter your applicant details manually before submitting';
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

  if exists(select 1 from public.student_profiles where user_id=v_row.user_id and university is not null and (coalesce(programme,'')='' or coalesce(year_of_study,'') !~ '^[1-9]$')) then raise exception 'Programme and year of study are required'; end if;
  if public.guarantor_is_required() and length(trim(coalesce(v_row.guarantor_registration_number,''))) < 3 then raise exception 'Guarantor registration number is required'; end if;
  v_required := array['NATIONAL_ID','FORM_FOUR_CERTIFICATE']::text[] || case when exists(select 1 from public.student_profiles where user_id=v_row.user_id and university is not null) then array['STUDENT_ID']::text[] else '{}'::text[] end;
  select coalesce(array_agg(t order by t), '{}'::text[]) into v_missing
    from unnest(v_required) t
   where not exists (select 1 from public.loan_documents d
                      where d.application_id = p_id and d.doc_type = t);
  if array_length(v_missing, 1) > 0 then
    raise exception 'Please upload: %', array_to_string(v_missing, ', ');
  end if;
end $$;
notify pgrst, 'reload schema';
revoke execute on function public.search_rucu_student(text,text,text), public.submit_verification(text,text,text,text,text,uuid,text,text,text) from public,anon,authenticated;
-- Require manual entry for editable old register-only drafts, without changing historical approvals.
-- A new declaration is required before submitting an old editable register-derived application.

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
    raise exception 'Too many tracking lookups. Please wait a minute and try again.';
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
         (select count(*)::integer from unnest(array['NATIONAL_ID','FORM_FOUR_CERTIFICATE']::text[] || case when exists(select 1 from public.student_profiles sp2 where sp2.user_id=v_owner and sp2.university is not null) then array['STUDENT_ID']::text[] else '{}'::text[] end) as req(doc_type)
           where not exists (select 1 from public.loan_documents d
                              where d.application_id = la.id and d.doc_type = req.doc_type)),
         public.student_verification_state(la.id)
    from public.loan_applications la
   where la.user_id = v_owner
     and la.application_number = v_number;
end $$;

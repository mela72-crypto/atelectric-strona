-- A.T.-ELECTRIC CRM v1. Run in a new Supabase project, before configuring the app.
-- No sample customer data or credentials. Create the first AUTH user in the dashboard,
-- then grant that user's UUID membership in public.crm_admins (see setup.md).
begin;
create table if not exists public.crm_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create table if not exists public.crm_clients (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 180),
  email text not null default '' check (char_length(email)<=254),
  phone text not null default '' check (char_length(phone)<=60),
  city text not null default '' check (char_length(city)<=160),
  notes text not null default '' check (char_length(notes)<=3000),
  created_at timestamptz not null default now()
);
create table if not exists public.crm_jobs (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.crm_clients(id) on delete restrict,
  title text not null check (char_length(title) between 1 and 180),
  city text not null default '' check (char_length(city)<=160),
  status text not null default 'planned' check (status in ('planned','in_progress','done','cancelled')),
  assigned_to text not null default '' check (char_length(assigned_to)<=160),
  scheduled_date date,
  scheduled_time time,
  price_cents bigint not null default 0 check (price_cents between 0 and 1000000000),
  notes text not null default '' check (char_length(notes)<=3000),
  created_at timestamptz not null default now(),
  check (scheduled_time is null or scheduled_date is not null)
);
create table if not exists public.crm_leads (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 180),
  email text not null default '' check (char_length(email)<=254),
  phone text not null default '' check (char_length(phone)<=60),
  city text not null default '' check (char_length(city)<=160),
  service text not null check (char_length(service) between 1 and 180),
  status text not null default 'new' check (status in ('new','contacted','converted','lost')),
  source text not null default 'manual' check (source in ('manual','website')),
  page text not null default '' check (char_length(page)<=160),
  fields jsonb not null default '[]'::jsonb check (jsonb_typeof(fields)='array' and jsonb_array_length(fields)<=30),
  notes text not null default '' check (char_length(notes)<=3000),
  client_id uuid references public.crm_clients(id) on delete restrict,
  job_id uuid unique references public.crm_jobs(id) on delete restrict,
  created_at timestamptz not null default now(),
  check ((status='converted') = (client_id is not null and job_id is not null)),
  check ((client_id is null) = (job_id is null))
);
create table if not exists public.crm_payments (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.crm_jobs(id) on delete restrict,
  amount_cents bigint not null check (amount_cents between 1 and 1000000000),
  paid_on date not null,
  method text not null check (method in ('Przelew','Gotówka','Inna')),
  status text not null default 'received' check (status in ('received','void')),
  notes text not null default '' check (char_length(notes)<=3000),
  created_at timestamptz not null default now()
);
create index if not exists crm_jobs_client_idx on public.crm_jobs(client_id);
create index if not exists crm_jobs_schedule_idx on public.crm_jobs(scheduled_date);
create index if not exists crm_payments_job_idx on public.crm_payments(job_id);
create index if not exists crm_leads_client_idx on public.crm_leads(client_id);
create index if not exists crm_leads_created_idx on public.crm_leads(created_at desc);

-- Membership is administered in the Supabase SQL editor only. No public registration grants access.
alter table public.crm_admins enable row level security;
revoke all on public.crm_admins from public, anon, authenticated;
grant select on public.crm_admins to authenticated;
drop policy if exists crm_read_own_membership on public.crm_admins;
create policy crm_read_own_membership on public.crm_admins for select to authenticated
using (user_id = (select auth.uid()));

do $$
declare t text;
begin
  foreach t in array array['crm_clients','crm_jobs','crm_leads','crm_payments'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public, anon, authenticated',t);
    execute format('grant select, insert, update on public.%I to authenticated',t);
    execute format('drop policy if exists crm_staff_select on public.%I',t);
    execute format('drop policy if exists crm_staff_insert on public.%I',t);
    execute format('drop policy if exists crm_staff_update on public.%I',t);
    execute format('create policy crm_staff_select on public.%I for select to authenticated using (exists(select 1 from public.crm_admins m where m.user_id=(select auth.uid())))',t);
    execute format('create policy crm_staff_insert on public.%I for insert to authenticated with check (exists(select 1 from public.crm_admins m where m.user_id=(select auth.uid())))',t);
    execute format('create policy crm_staff_update on public.%I for update to authenticated using (exists(select 1 from public.crm_admins m where m.user_id=(select auth.uid()))) with check (exists(select 1 from public.crm_admins m where m.user_id=(select auth.uid())))',t);
  end loop;
end $$;

-- Only the server-side form endpoint uses the service key; the browser never receives it.
grant insert on public.crm_leads to service_role;

-- Atomic conversion, respecting the caller's RLS privileges. Row locking prevents duplicates.
create or replace function public.crm_convert_lead(lead_id uuid)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare l public.crm_leads%rowtype; new_client uuid; new_job uuid;
begin
  if not exists(select 1 from public.crm_admins m where m.user_id=(select auth.uid())) then
    raise exception 'not authorized' using errcode='42501';
  end if;
  select * into l from public.crm_leads where id=lead_id for update;
  if not found then raise exception 'lead not found'; end if;
  if l.job_id is not null then
    return jsonb_build_object('client_id',l.client_id,'job_id',l.job_id);
  end if;
  if l.status not in ('new','contacted') then raise exception 'lead cannot be converted'; end if;
  insert into public.crm_clients(name,email,phone,city,notes)
  values(l.name,l.email,l.phone,l.city,'Utworzono z zapytania') returning id into new_client;
  insert into public.crm_jobs(client_id,title,city,status,notes)
  values(new_client,l.service,l.city,'planned',l.notes) returning id into new_job;
  update public.crm_leads set status='converted',client_id=new_client,job_id=new_job where id=lead_id;
  return jsonb_build_object('client_id',new_client,'job_id',new_job);
end $$;
revoke all on function public.crm_convert_lead(uuid) from public, anon, authenticated;
grant execute on function public.crm_convert_lead(uuid) to authenticated;
commit;

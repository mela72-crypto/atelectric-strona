begin;
alter table public.crm_payments add column if not exists materials_cents bigint not null default 0 check(materials_cents>=0 and materials_cents<=amount_cents);
create schema if not exists crm_private;
revoke all on schema crm_private from public, anon, authenticated;
grant usage on schema crm_private to authenticated;
create table public.crm_staff (
 id uuid primary key default gen_random_uuid(), user_id uuid unique references auth.users(id) on delete set null,
 name text not null check(length(name) between 1 and 120), active boolean not null default true,
 created_at timestamptz not null default now()
);
create table public.crm_staff_rates (
 staff_id uuid primary key references public.crm_staff(id) on delete restrict,
 rate_cents integer not null check(rate_cents between 0 and 100000)
);
create table public.crm_assignments (
 id uuid primary key default gen_random_uuid(), staff_id uuid not null references public.crm_staff(id) on delete restrict,
 job_id uuid not null references public.crm_jobs(id) on delete restrict,
 title text not null check(length(title) between 1 and 180), location text not null default '' check(length(location)<=300),
 contact_phone text not null default '' check(length(contact_phone)<=60), work_details text not null default '' check(length(work_details)<=3000), work_date date not null, start_time time not null,
 status text not null default 'planned' check(status in ('planned','cancelled')),
 created_at timestamptz not null default now(), unique(staff_id,job_id,work_date,start_time)
);
create table public.crm_time_entries (
 id uuid primary key default gen_random_uuid(), staff_id uuid not null references public.crm_staff(id) on delete restrict,
 assignment_id uuid not null references public.crm_assignments(id) on delete restrict,
 started_at timestamptz not null, ended_at timestamptz, break_started_at timestamptz, break_seconds integer not null default 0 check(break_seconds>=0),
 review_status text not null default 'pending' check(review_status in ('pending','approved','rejected')),
 review_note text not null default '' check(length(review_note)<=1000), reviewed_at timestamptz,
 check(ended_at is null or ended_at>=started_at), check(break_started_at is null or (break_started_at>=started_at and ended_at is null)),
 check(ended_at is null or break_seconds <= extract(epoch from ended_at-started_at)),
 check(review_status='pending' or ended_at is not null)
);
create unique index crm_time_one_open on public.crm_time_entries(staff_id) where ended_at is null;
create index crm_time_staff_idx on public.crm_time_entries(staff_id,started_at desc);
create index crm_time_assignment_idx on public.crm_time_entries(assignment_id);
create index crm_assignments_job_idx on public.crm_assignments(job_id);
create index crm_assignments_staff_date_idx on public.crm_assignments(staff_id,work_date);
create table public.crm_time_costs (entry_id uuid primary key references public.crm_time_entries(id) on delete restrict, rate_cents integer not null check(rate_cents between 0 and 100000));
-- Time-change audit: authenticated staff cannot write or modify events directly.
create table public.crm_clock_events (id bigint generated always as identity primary key, entry_id uuid not null references public.crm_time_entries(id) on delete restrict, action text not null check(action in ('start','pause','resume','stop')), happened_at timestamptz not null, actor uuid not null);
create index crm_clock_events_entry_idx on public.crm_clock_events(entry_id);
do $$ declare t text; begin
 foreach t in array array['crm_staff','crm_staff_rates','crm_assignments','crm_time_entries','crm_time_costs','crm_clock_events'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public, anon, authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('create policy crm_admin_read on public.%I for select to authenticated using (exists(select 1 from public.crm_admins a where a.user_id=(select auth.uid())))',t);
 end loop;
end $$;
create policy crm_staff_self on public.crm_staff for select to authenticated using (user_id=(select auth.uid()) and active);
create policy crm_assignment_self on public.crm_assignments for select to authenticated using (exists(select 1 from public.crm_staff s where s.id=staff_id and s.user_id=(select auth.uid()) and s.active));
create policy crm_time_self on public.crm_time_entries for select to authenticated using (exists(select 1 from public.crm_staff s where s.id=staff_id and s.user_id=(select auth.uid()) and s.active));
grant insert, update on public.crm_assignments to authenticated;
create policy crm_admin_assign_insert on public.crm_assignments for insert to authenticated with check(exists(select 1 from public.crm_admins a where a.user_id=(select auth.uid())));
create policy crm_admin_assign_update on public.crm_assignments for update to authenticated using(exists(select 1 from public.crm_admins a where a.user_id=(select auth.uid()))) with check(exists(select 1 from public.crm_admins a where a.user_id=(select auth.uid())));
grant update(review_status,review_note,reviewed_at) on public.crm_time_entries to authenticated;
create policy crm_admin_review on public.crm_time_entries for update to authenticated using(ended_at is not null and exists(select 1 from public.crm_admins a where a.user_id=(select auth.uid()))) with check(ended_at is not null and exists(select 1 from public.crm_admins a where a.user_id=(select auth.uid())));
-- Privileged routines live only in the non-exposed schema. Public wrappers use invoker security.
create function crm_private.save_staff(p_id uuid,p_name text,p_user uuid,p_active boolean,p_rate integer) returns uuid
language plpgsql security definer set search_path='' as $$ declare v_id uuid; begin
 if not exists(select 1 from public.crm_admins where user_id=auth.uid()) then raise exception 'not authorized' using errcode='42501';end if;
 if p_id is null then insert into public.crm_staff(name,user_id,active) values(p_name,p_user,p_active) returning id into v_id;
 else if exists(select 1 from public.crm_staff where id=p_id and user_id is not null and user_id is distinct from p_user) then raise exception 'linked account cannot be reassigned';end if; update public.crm_staff set name=p_name,user_id=p_user,active=p_active where id=p_id returning id into v_id; if v_id is null then raise exception 'staff not found';end if;end if;
 insert into public.crm_staff_rates(staff_id,rate_cents) values(v_id,p_rate) on conflict(staff_id) do update set rate_cents=excluded.rate_cents;
 return v_id;
end $$;
revoke all on function crm_private.save_staff(uuid,text,uuid,boolean,integer) from public,anon,authenticated;
grant execute on function crm_private.save_staff(uuid,text,uuid,boolean,integer) to authenticated;
create function public.crm_save_staff(p_id uuid,p_name text,p_user uuid,p_active boolean,p_rate integer) returns uuid language sql security invoker set search_path='' as $$ select crm_private.save_staff(p_id,p_name,p_user,p_active,p_rate) $$;
revoke all on function public.crm_save_staff(uuid,text,uuid,boolean,integer) from public,anon,authenticated;
grant execute on function public.crm_save_staff(uuid,text,uuid,boolean,integer) to authenticated;
create function crm_private.clock(p_action text,p_assignment uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare s public.crm_staff%rowtype; a public.crm_assignments%rowtype; e public.crm_time_entries%rowtype; stamp timestamptz; v_id uuid; rate integer;
begin
 select * into s from public.crm_staff where user_id=auth.uid() and active for update;
 if not found then raise exception 'not authorized' using errcode='42501';end if;
 stamp:=clock_timestamp();
 select * into e from public.crm_time_entries where staff_id=s.id and ended_at is null for update;
 if p_action='start' then
  if e.id is not null then raise exception 'already working';end if;
  select * into a from public.crm_assignments where id=p_assignment and staff_id=s.id and status='planned' for share;
  if not found or a.work_date<>(stamp at time zone 'Europe/Warsaw')::date then raise exception 'assignment unavailable today';end if;
  select rate_cents into rate from public.crm_staff_rates where staff_id=s.id;
  if rate is null then raise exception 'rate not configured';end if;
  insert into public.crm_time_entries(staff_id,assignment_id,started_at) values(s.id,a.id,stamp) returning id into v_id;
  insert into public.crm_time_costs(entry_id,rate_cents) values(v_id,rate);
 else
  if e.id is null or e.assignment_id is distinct from p_assignment then raise exception 'no matching open shift';end if;
  v_id:=e.id;
  if p_action='pause' and e.break_started_at is null then update public.crm_time_entries set break_started_at=stamp where id=e.id;
  elsif p_action='resume' and e.break_started_at is not null then update public.crm_time_entries set break_seconds=break_seconds+floor(extract(epoch from stamp-break_started_at))::integer,break_started_at=null where id=e.id;
  elsif p_action='stop' then update public.crm_time_entries set ended_at=stamp,break_seconds=break_seconds+coalesce(floor(extract(epoch from stamp-break_started_at))::integer,0),break_started_at=null where id=e.id;
  else raise exception 'invalid clock transition';end if;
 end if;
 insert into public.crm_clock_events(entry_id,action,happened_at,actor) values(v_id,p_action,stamp,auth.uid());
 return v_id;
end $$;
revoke all on function crm_private.clock(text,uuid) from public,anon,authenticated;
grant execute on function crm_private.clock(text,uuid) to authenticated;
create function public.crm_clock(p_action text,p_assignment uuid) returns uuid language sql security invoker set search_path='' as $$ select crm_private.clock(p_action,p_assignment) $$;
revoke all on function public.crm_clock(text,uuid) from public,anon,authenticated;
grant execute on function public.crm_clock(text,uuid) to authenticated;
-- Do not allow overwriting a job card after a clock entry exists.
create function crm_private.guard_assignment() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if new is distinct from old and exists(select 1 from public.crm_time_entries where assignment_id=old.id) then
  raise exception 'assignment already has recorded time';
 end if;
 return new;
end $$;
revoke all on function crm_private.guard_assignment() from public,anon,authenticated;
create trigger crm_guard_assignment before update on public.crm_assignments for each row execute function crm_private.guard_assignment();
commit;

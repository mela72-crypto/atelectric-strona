begin;
create table public.crm_availability (
 id uuid primary key default gen_random_uuid(),
 staff_id uuid not null references public.crm_staff(id) on delete restrict,
 entry_date date not null check(entry_date between '2000-01-01' and '2100-12-31'),
 start_time time, end_time time,
 notes text not null default '' check(length(notes)<=500),
 created_at timestamptz not null default now(),
 check((start_time is null and end_time is null) or (start_time is not null and end_time is not null and start_time<end_time)),
 unique(staff_id,entry_date)
);
alter table public.crm_assignments add constraint crm_assignments_id_staff_unique unique(id,staff_id);
create table public.crm_mileage (
 id uuid primary key default gen_random_uuid(),
 staff_id uuid not null references public.crm_staff(id) on delete restrict,
 assignment_id uuid,
 entry_date date not null check(entry_date between '2000-01-01' and '2100-12-31'),
 vehicle text not null check(vehicle in ('jumper','transporter','mercedes_lift','own','none')),
 km_tenths integer not null check(km_tenths between 0 and 20000),
 lift boolean not null default false, excavator boolean not null default false,
 notes text not null default '' check(length(notes)<=500),
 created_at timestamptz not null default now(),
 foreign key(assignment_id,staff_id) references public.crm_assignments(id,staff_id) on delete restrict,
 check((vehicle='none' and km_tenths=0 and (lift or excavator)) or (vehicle<>'none' and km_tenths>0))
);
create table public.crm_fuel (
 id uuid primary key default gen_random_uuid(),
 staff_id uuid references public.crm_staff(id) on delete restrict,
 entry_date date not null check(entry_date between '2000-01-01' and '2100-12-31'),
 vehicle text not null check(vehicle in ('jumper','transporter','mercedes_lift','own','excavator')),
 amount_cents integer not null check(amount_cents between 1 and 10000000),
 liters_hundredths integer check(liters_hundredths between 1 and 100000),
 odometer_km integer check(odometer_km between 0 and 9999999),
 notes text not null default '' check(length(notes)<=500),
 created_at timestamptz not null default now()
);
create index crm_availability_date_idx on public.crm_availability(entry_date,id);
create index crm_mileage_date_idx on public.crm_mileage(entry_date,id);
create index crm_mileage_staff_idx on public.crm_mileage(staff_id);
create index crm_mileage_assignment_idx on public.crm_mileage(assignment_id,staff_id);
create index crm_fuel_date_idx on public.crm_fuel(entry_date,id);
create index crm_fuel_staff_idx on public.crm_fuel(staff_id);
do $$ declare t text; p text;
begin
 foreach t in array array['crm_availability','crm_mileage','crm_fuel'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select,insert,update,delete on public.%I to authenticated',t);
  p:=format('(exists(select 1 from public.crm_admins a where a.user_id=(select auth.uid())) or exists(select 1 from public.crm_staff s where s.id=%I.staff_id and s.user_id=(select auth.uid()) and s.active))',t);
  execute format('create policy crm_own_read on public.%I for select to authenticated using (%s)',t,p);
  execute format('create policy crm_own_insert on public.%I for insert to authenticated with check (%s)',t,p);
  execute format('create policy crm_own_update on public.%I for update to authenticated using (%s) with check (%s)',t,p,p);
  execute format('create policy crm_own_delete on public.%I for delete to authenticated using (%s)',t,p);
 end loop;
end $$;
commit;

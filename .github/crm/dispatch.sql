begin;
-- Open offers only expose scheduling information, not quotes, client contacts or payroll.
create table public.crm_job_offers(
 id uuid primary key default gen_random_uuid(),job_id uuid not null unique references public.crm_jobs(id) on delete cascade,
 title text not null, city text not null default '', scheduled_date date not null, scheduled_time time not null,
 is_open boolean not null default true, revision integer not null default 1, updated_at timestamptz not null default now()
);
create table public.crm_job_responses(
 offer_id uuid not null references public.crm_job_offers(id) on delete cascade,
 staff_id uuid not null references public.crm_staff(id) on delete restrict,
 revision integer not null, response text not null check(response in ('available','unavailable')),
 updated_at timestamptz not null default now(),primary key(offer_id,staff_id)
);
create index crm_job_responses_staff_idx on public.crm_job_responses(staff_id);
create index crm_job_offers_schedule_idx on public.crm_job_offers(scheduled_date,is_open);
alter table public.crm_job_offers enable row level security;
alter table public.crm_job_responses enable row level security;
revoke all on public.crm_job_offers,public.crm_job_responses from public,anon,authenticated;
grant select on public.crm_job_offers,public.crm_job_responses to authenticated;
grant insert,update on public.crm_job_offers to authenticated;
create policy crm_admin_offer on public.crm_job_offers for all to authenticated
 using(exists(select 1 from public.crm_admins a where a.user_id=(select auth.uid())))
 with check(exists(select 1 from public.crm_admins a where a.user_id=(select auth.uid())));
create policy crm_worker_offer on public.crm_job_offers for select to authenticated
 using(is_open and (scheduled_date+scheduled_time) at time zone 'Europe/Warsaw'>now() and exists(select 1 from public.crm_staff s where s.user_id=(select auth.uid()) and s.active));
create policy crm_read_response on public.crm_job_responses for select to authenticated using(
 exists(select 1 from public.crm_admins a where a.user_id=(select auth.uid())) or exists(select 1 from public.crm_staff s where s.id=staff_id and s.user_id=(select auth.uid()) and s.active));
create function crm_private.sync_job_offer() returns trigger language plpgsql security invoker set search_path='' as $$
declare status_changed boolean:=false;
begin
 if tg_op='UPDATE' then status_changed:=old.status is distinct from new.status;end if;
 if new.status='planned' and new.scheduled_date is not null and new.scheduled_time is not null and (new.scheduled_date+new.scheduled_time) at time zone 'Europe/Warsaw'>now() then
  insert into public.crm_job_offers(job_id,title,city,scheduled_date,scheduled_time) values(new.id,new.title,new.city,new.scheduled_date,new.scheduled_time)
  on conflict(job_id) do update set title=excluded.title,city=excluded.city,scheduled_date=excluded.scheduled_date,scheduled_time=excluded.scheduled_time,is_open=true,revision=crm_job_offers.revision+1,updated_at=now()
  where (crm_job_offers.title,crm_job_offers.city,crm_job_offers.scheduled_date,crm_job_offers.scheduled_time) is distinct from (excluded.title,excluded.city,excluded.scheduled_date,excluded.scheduled_time)
   or status_changed;
 else
  update public.crm_job_offers set is_open=false,updated_at=now() where job_id=new.id and is_open;
 end if;
 return new;
end $$;
create trigger crm_sync_job_offer after insert or update of title,city,scheduled_date,scheduled_time,status on public.crm_jobs for each row execute function crm_private.sync_job_offer();
revoke all on function crm_private.sync_job_offer() from public,anon,authenticated;
create function crm_private.respond_offer(p_offer uuid,p_revision integer,p_response text) returns boolean language plpgsql security definer set search_path='' as $$
declare s uuid; o public.crm_job_offers%rowtype;
begin
 select id into s from public.crm_staff where user_id=auth.uid() and active;
 if s is null then raise exception 'not authorized' using errcode='42501';end if;
 select * into o from public.crm_job_offers where id=p_offer and revision=p_revision and is_open and (scheduled_date+scheduled_time) at time zone 'Europe/Warsaw'>now() for share;
 if not found or p_response not in ('available','unavailable') then raise exception 'offer unavailable';end if;
 insert into public.crm_job_responses(offer_id,staff_id,revision,response) values(p_offer,s,p_revision,p_response)
 on conflict(offer_id,staff_id) do update set revision=excluded.revision,response=excluded.response,updated_at=now();
 return true;
end $$;
create function public.crm_respond_offer(p_offer uuid,p_revision integer,p_response text) returns boolean language sql security invoker set search_path='' as $$select crm_private.respond_offer(p_offer,p_revision,p_response)$$;
revoke all on function crm_private.respond_offer(uuid,integer,text),public.crm_respond_offer(uuid,integer,text) from public,anon,authenticated;
grant execute on function crm_private.respond_offer(uuid,integer,text),public.crm_respond_offer(uuid,integer,text) to authenticated;
-- Employee marks their assignment complete; admin still controls the entire job status.
create table public.crm_assignment_completions(
 assignment_id uuid primary key,staff_id uuid not null references public.crm_staff(id) on delete restrict,
 completed_at timestamptz not null default now(),notes text not null default '' check(length(notes)<=500),
 foreign key(assignment_id,staff_id) references public.crm_assignments(id,staff_id) on delete restrict
);
create index crm_assignment_completions_staff_idx on public.crm_assignment_completions(staff_id);
alter table public.crm_assignment_completions enable row level security;
revoke all on public.crm_assignment_completions from public,anon,authenticated;
grant select on public.crm_assignment_completions to authenticated;
create policy crm_read_completion on public.crm_assignment_completions for select to authenticated using(exists(select 1 from public.crm_admins a where a.user_id=(select auth.uid())) or exists(select 1 from public.crm_staff s where s.id=staff_id and s.user_id=(select auth.uid()) and s.active));
create function crm_private.complete_assignment(p_assignment uuid,p_notes text) returns boolean language plpgsql security definer set search_path='' as $$
declare s uuid;
begin
 select id into s from public.crm_staff where user_id=auth.uid() and active for update;
 if s is null then raise exception 'not authorized' using errcode='42501';end if;
 if not exists(select 1 from public.crm_assignments where id=p_assignment and staff_id=s and status='planned') or exists(select 1 from public.crm_time_entries where assignment_id=p_assignment and ended_at is null) or not exists(select 1 from public.crm_time_entries where assignment_id=p_assignment and ended_at is not null) then raise exception 'finish time first';end if;
 insert into public.crm_assignment_completions(assignment_id,staff_id,notes) values(p_assignment,s,coalesce(p_notes,'')) on conflict(assignment_id) do nothing;
 return true;
end $$;
create function public.crm_complete_assignment(p_assignment uuid,p_notes text) returns boolean language sql security invoker set search_path='' as $$select crm_private.complete_assignment(p_assignment,p_notes)$$;
revoke all on function crm_private.complete_assignment(uuid,text),public.crm_complete_assignment(uuid,text) from public,anon,authenticated;
grant execute on function crm_private.complete_assignment(uuid,text),public.crm_complete_assignment(uuid,text) to authenticated;
create function crm_private.block_completed_time() returns trigger language plpgsql security invoker set search_path='' as $$
begin if exists(select 1 from public.crm_assignment_completions where assignment_id=new.assignment_id) then raise exception 'assignment completed';end if;return new;end $$;
create trigger crm_block_completed_time before insert on public.crm_time_entries for each row execute function crm_private.block_completed_time();
revoke all on function crm_private.block_completed_time() from public,anon,authenticated;
-- A journey is independent from working time; end creates exactly one mileage record.
create table public.crm_drive_sessions(
 id uuid primary key default gen_random_uuid(),staff_id uuid not null references public.crm_staff(id) on delete restrict,
 assignment_id uuid,vehicle text not null check(vehicle in ('jumper','transporter','mercedes_lift','own')),
 started_at timestamptz not null default now(),ended_at timestamptz,
 odometer_start integer not null check(odometer_start between 0 and 9999999),odometer_end integer,
 notes text not null default '' check(length(notes)<=500),mileage_id uuid unique references public.crm_mileage(id) on delete restrict,
 foreign key(assignment_id,staff_id) references public.crm_assignments(id,staff_id) on delete restrict,
 check((ended_at is null and odometer_end is null and mileage_id is null) or (ended_at is not null and ended_at>=started_at and odometer_end is not null and odometer_end>=odometer_start and odometer_end<=9999999 and (odometer_end-odometer_start<=2000)))
);
create unique index crm_one_open_drive on public.crm_drive_sessions(staff_id) where ended_at is null;
create unique index crm_one_company_vehicle_drive on public.crm_drive_sessions(vehicle) where ended_at is null and vehicle<>'own';
create index crm_drive_staff_idx on public.crm_drive_sessions(staff_id,started_at);
create index crm_drive_assignment_idx on public.crm_drive_sessions(assignment_id,staff_id);
alter table public.crm_drive_sessions enable row level security;
revoke all on public.crm_drive_sessions from public,anon,authenticated;
grant select on public.crm_drive_sessions to authenticated;
create policy crm_read_drive on public.crm_drive_sessions for select to authenticated using(exists(select 1 from public.crm_admins a where a.user_id=(select auth.uid())) or exists(select 1 from public.crm_staff s where s.id=staff_id and s.user_id=(select auth.uid()) and s.active));
create function crm_private.drive(p_action text,p_assignment uuid,p_vehicle text,p_odometer integer,p_notes text) returns uuid language plpgsql security definer set search_path='' as $$
declare s uuid; d public.crm_drive_sessions%rowtype; m uuid; result uuid; stamp timestamptz:=clock_timestamp();
begin
 select id into s from public.crm_staff where user_id=auth.uid() and active for update;
 if s is null then raise exception 'not authorized' using errcode='42501';end if;
 select * into d from public.crm_drive_sessions where staff_id=s and ended_at is null for update;
 if p_action='start' then
  if d.id is not null or p_odometer is null or p_odometer<0 or p_odometer>9999999 or p_vehicle not in ('jumper','transporter','mercedes_lift','own') or (p_assignment is null and trim(coalesce(p_notes,''))='') or (p_assignment is not null and not exists(select 1 from public.crm_assignments where id=p_assignment and staff_id=s and status='planned')) then raise exception 'invalid journey';end if;
  insert into public.crm_drive_sessions(staff_id,assignment_id,vehicle,started_at,odometer_start,notes) values(s,p_assignment,p_vehicle,stamp,p_odometer,coalesce(p_notes,'')) returning id into result;
 elsif p_action='end' then
  if d.id is null or p_odometer is null or p_odometer<d.odometer_start or p_odometer>d.odometer_start+2000 or p_odometer>9999999 then raise exception 'invalid final odometer';end if;
  if p_odometer>d.odometer_start then
   insert into public.crm_mileage(staff_id,assignment_id,entry_date,vehicle,km_tenths,notes) values(s,d.assignment_id,(d.started_at at time zone 'Europe/Warsaw')::date,d.vehicle,(p_odometer-d.odometer_start)*10,d.notes) returning id into m;
  end if;
  update public.crm_drive_sessions set ended_at=stamp,odometer_end=p_odometer,mileage_id=m where id=d.id;result:=d.id;
 else raise exception 'invalid action';end if;
 return result;
end $$;
create function public.crm_drive(p_action text,p_assignment uuid,p_vehicle text,p_odometer integer,p_notes text) returns uuid language sql security invoker set search_path='' as $$select crm_private.drive(p_action,p_assignment,p_vehicle,p_odometer,p_notes)$$;
revoke all on function crm_private.drive(text,uuid,text,integer,text),public.crm_drive(text,uuid,text,integer,text) from public,anon,authenticated;
grant execute on function crm_private.drive(text,uuid,text,integer,text),public.crm_drive(text,uuid,text,integer,text) to authenticated;
-- Prevent accidental edits to auto-calculated trips; original odometer readings remain authoritative.
create function crm_private.guard_drive_mileage() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.crm_drive_sessions where mileage_id=old.id) then raise exception 'journey mileage is immutable';end if;
 if tg_op='DELETE' then return old;end if;return new;
end $$;
create trigger crm_guard_drive_mileage before update or delete on public.crm_mileage for each row execute function crm_private.guard_drive_mileage();
revoke all on function crm_private.guard_drive_mileage() from public,anon,authenticated;
commit;

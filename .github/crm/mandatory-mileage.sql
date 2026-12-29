-- Require odometer evidence for new driver declarations, without rewriting historic time or mileage.
alter table public.crm_time_entries add column arrival_driver boolean,
 add column arrival_drive_id uuid,
 add constraint crm_arrival_driver_evidence check (arrival_driver is null or (arrival_driver and arrival_vehicle in ('private','jumper','transporter','mercedes_lift') and arrival_drive_id is not null) or (not arrival_driver and arrival_drive_id is null));
create function crm_private.start_with_mileage(p_assignment uuid,p_vehicle text,p_driver boolean) returns uuid
language plpgsql security definer set search_path='' as $$
declare s uuid; a public.crm_assignments%rowtype; d uuid; t uuid; v text;
begin
 if auth.uid() is null or not crm_private.mobile_role('worker') then raise exception 'not authorized' using errcode='42501';end if;
 if p_vehicle is null or p_vehicle not in ('none','private','jumper','transporter','mercedes_lift') or p_driver is null or (p_vehicle='none' and p_driver) then raise exception 'crm_driver_required';end if;
 select id into s from public.crm_staff where user_id=auth.uid() and active for update;
 if s is null then raise exception 'not authorized' using errcode='42501';end if;
 select * into a from public.crm_assignments where id=p_assignment and staff_id=s and status='planned';
 if not found then raise exception 'not authorized' using errcode='42501';end if;
 if exists(select 1 from public.crm_drive_sessions where staff_id=s and ended_at is null) then raise exception 'crm_drive_open';end if;
 if p_driver then
  v:=case when p_vehicle='private' then 'own' else p_vehicle end;
  select id into d from public.crm_drive_sessions where staff_id=s and assignment_id=p_assignment and vehicle=v and ended_at is not null and odometer_end>=odometer_start and (ended_at at time zone 'Europe/Warsaw')::date=a.work_date order by ended_at desc limit 1;
  if d is null then raise exception 'crm_mileage_required';end if;
 end if;
 t:=crm_private.start_with_vehicle(p_assignment,p_vehicle);
 update public.crm_time_entries set arrival_driver=p_driver,arrival_drive_id=d where id=t;
 return t;
end $$;
revoke all on function crm_private.start_with_mileage(uuid,text,boolean) from public,anon,authenticated;
grant execute on function crm_private.start_with_mileage(uuid,text,boolean) to authenticated;
create function public.crm_start_with_mileage(p_assignment uuid,p_vehicle text,p_driver boolean) returns uuid language sql security invoker set search_path='' as $$ select crm_private.start_with_mileage(p_assignment,p_vehicle,p_driver) $$;
revoke all on function public.crm_start_with_mileage(uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.crm_start_with_mileage(uuid,text,boolean) to authenticated;
-- STOP work is deliberately independent of the mileage check. An open journey must be closed before reporting completion.
create or replace function crm_private.complete_assignment(p_assignment uuid,p_notes text) returns boolean language plpgsql security definer set search_path='' as $$
declare s uuid;
begin
 select id into s from public.crm_staff where user_id=auth.uid() and active for update;
 if s is null then raise exception 'not authorized' using errcode='42501';end if;
 if not exists(select 1 from public.crm_assignments where id=p_assignment and staff_id=s and status='planned') or exists(select 1 from public.crm_time_entries where assignment_id=p_assignment and ended_at is null) or not exists(select 1 from public.crm_time_entries where assignment_id=p_assignment and ended_at is not null) then raise exception 'finish time first';end if;
 if exists(select 1 from public.crm_drive_sessions where assignment_id=p_assignment and staff_id=s and ended_at is null) then raise exception 'crm_drive_open';end if;
 insert into public.crm_assignment_completions(assignment_id,staff_id,notes) values(p_assignment,s,coalesce(p_notes,'')) on conflict(assignment_id) do nothing;
 return true;
end $$;
-- Also prevent the administrator from marking a job done while a linked trip is running.
create function crm_private.guard_job_mileage() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.status='done' and old.status is distinct from new.status and exists(select 1 from public.crm_drive_sessions d join public.crm_assignments a on a.id=d.assignment_id where a.job_id=new.id and d.ended_at is null) then raise exception 'crm_drive_open';end if;
 return new;
end $$;
revoke all on function crm_private.guard_job_mileage() from public,anon,authenticated;
create trigger crm_guard_job_mileage before update of status on public.crm_jobs for each row execute function crm_private.guard_job_mileage();

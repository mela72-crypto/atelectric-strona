-- Return journey is confirmed independently of the already stopped work clock.
alter table public.crm_assignment_completions add column return_driver boolean,
 add column return_drive_id uuid,
 add column return_note text not null default '',
 add constraint crm_return_driver_evidence check (return_driver is null or (return_driver and return_drive_id is not null) or (not return_driver and return_drive_id is null)),
 add constraint crm_return_note_length check (char_length(return_note)<=500);
create function crm_private.complete_with_mileage(p_assignment uuid,p_notes text,p_return_driver boolean,p_return_note text) returns boolean language plpgsql security definer set search_path='' as $$
declare s uuid; finish timestamptz; need boolean; was_driver boolean; d uuid; why text:=trim(coalesce(p_return_note,''));
begin
 select id into s from public.crm_staff where user_id=auth.uid() and active for update;
 if s is null or not exists(select 1 from public.crm_assignments where id=p_assignment and staff_id=s and status='planned') then raise exception 'not authorized' using errcode='42501';end if;
 if exists(select 1 from public.crm_assignment_completions where assignment_id=p_assignment and staff_id=s) then return true;end if;
 select max(ended_at),coalesce(bool_or(arrival_driver is not null),false),coalesce(bool_or(arrival_driver),false) into finish,need,was_driver from public.crm_time_entries where assignment_id=p_assignment and staff_id=s;
 if finish is null or exists(select 1 from public.crm_time_entries where assignment_id=p_assignment and ended_at is null) then raise exception 'finish time first';end if;
 if exists(select 1 from public.crm_drive_sessions where assignment_id=p_assignment and staff_id=s and ended_at is null) then raise exception 'crm_drive_open';end if;
 if need or p_return_driver is not null then
  if p_return_driver is null or char_length(why)>500 then raise exception 'crm_return_required';end if;
  select id into d from public.crm_drive_sessions where assignment_id=p_assignment and staff_id=s and started_at>=finish and ended_at is not null and odometer_end>=odometer_start order by ended_at desc limit 1;
  if p_return_driver and d is null then raise exception 'crm_return_mileage_required';end if;
  if not p_return_driver and d is not null then raise exception 'crm_return_choice';end if;
  if not p_return_driver and was_driver and char_length(why)<4 then raise exception 'crm_return_reason';end if;
 end if;
 perform crm_private.complete_assignment(p_assignment,p_notes);
 update public.crm_assignment_completions set return_driver=p_return_driver,return_drive_id=case when p_return_driver then d else null end,return_note=why where assignment_id=p_assignment and staff_id=s;
 return true;
end $$;
revoke all on function crm_private.complete_with_mileage(uuid,text,boolean,text) from public,anon,authenticated;
grant execute on function crm_private.complete_with_mileage(uuid,text,boolean,text) to authenticated;
create function public.crm_complete_with_mileage(p_assignment uuid,p_notes text,p_return_driver boolean,p_return_note text) returns boolean language sql security invoker set search_path='' as $$ select crm_private.complete_with_mileage(p_assignment,p_notes,p_return_driver,p_return_note) $$;
revoke all on function public.crm_complete_with_mileage(uuid,text,boolean,text) from public,anon,authenticated;
grant execute on function public.crm_complete_with_mileage(uuid,text,boolean,text) to authenticated;
-- Admin cannot close work with unconfirmed returns for newly recorded shifts, nor open trips.
create or replace function crm_private.guard_job_mileage() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.status='done' and old.status is distinct from new.status then
  if exists(select 1 from public.crm_drive_sessions d join public.crm_assignments a on a.id=d.assignment_id where a.job_id=new.id and d.ended_at is null) then raise exception 'crm_drive_open';end if;
  if exists(select 1 from public.crm_time_entries t join public.crm_assignments a on a.id=t.assignment_id where a.job_id=new.id and a.status='planned' and t.arrival_driver is not null and not exists(select 1 from public.crm_assignment_completions c where c.assignment_id=a.id and c.return_driver is not null)) then raise exception 'crm_return_required';end if;
 end if;
 return new;
end $$;

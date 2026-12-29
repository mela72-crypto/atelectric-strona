begin;
-- NULL explicitly means individual settlement; it is not an hourly rate of zero.
alter table public.crm_staff_rates alter column rate_cents drop not null;
alter table public.crm_time_costs alter column rate_cents drop not null;
alter table public.crm_staff drop constraint crm_staff_position_check;
alter table public.crm_staff add constraint crm_staff_position_check check(position in ('worker','foreman','manager'));
-- Retain existing RLS and function grants; individual settlement stores an explicit NULL rate snapshot.
create or replace function crm_private.clock(p_action text,p_assignment uuid) returns uuid language plpgsql security definer set search_path='' as $$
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
  if not found then raise exception 'rate not configured';end if;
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
commit;

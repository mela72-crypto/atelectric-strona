-- Vehicle inventory and one shared packing check per job/day/vehicle.
-- No effect on clock or time review. Gate starts only for newly assigned work after inventory is configured.
create table crm_private.equipment_settings(
  singleton boolean primary key default true check(singleton),
  enabled_at timestamptz
);
insert into crm_private.equipment_settings(singleton) values(true);
create table crm_private.vehicle_inventory(
  id uuid primary key default gen_random_uuid(),
  vehicle text not null check(vehicle in ('jumper','transporter','mercedes_lift')),
  name text not null check(char_length(trim(name)) between 1 and 120),
  quantity integer not null check(quantity between 1 and 999),
  active boolean not null default true,
  updated_at timestamptz not null default now()
);
create unique index vehicle_inventory_active_name on crm_private.vehicle_inventory(vehicle, lower(name)) where active;
create table crm_private.vehicle_pack_checks(
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.crm_jobs(id) on delete restrict,
  work_date date not null,
  vehicle text not null check(vehicle in ('jumper','transporter','mercedes_lift','none')),
  responsible_staff_id uuid references public.crm_staff(id) on delete restrict,
  status text not null default 'pending' check(status in ('pending','packed','missing','resolved','exempt')),
  items jsonb not null default '[]'::jsonb check(jsonb_typeof(items)='array'),
  notes text not null default '' check(char_length(notes)<=500),
  checked_at timestamptz,
  created_at timestamptz not null default now(),
  unique(job_id,work_date,vehicle)
);
create table crm_private.vehicle_pack_events(
  id uuid primary key default gen_random_uuid(),
  check_id uuid not null references crm_private.vehicle_pack_checks(id) on delete restrict,
  actor uuid not null,
  staff_name text not null,
  status text not null,
  items jsonb not null,
  notes text not null,
  created_at timestamptz not null default now()
);
create index vehicle_pack_event_check on crm_private.vehicle_pack_events(check_id,created_at desc);
alter table crm_private.equipment_settings enable row level security;
alter table crm_private.vehicle_inventory enable row level security;
alter table crm_private.vehicle_pack_checks enable row level security;
alter table crm_private.vehicle_pack_events enable row level security;
revoke all on crm_private.equipment_settings,crm_private.vehicle_inventory,crm_private.vehicle_pack_checks,crm_private.vehicle_pack_events from public,anon,authenticated;

create or replace function crm_private.pack_recorded_vehicles(p_job uuid,p_day date)
returns table(vehicle text) language sql stable set search_path='' as $$
 select distinct d.vehicle from public.crm_drive_sessions d join public.crm_assignments a on a.id=d.assignment_id
 where a.job_id=p_job and a.work_date=p_day and d.vehicle in ('jumper','transporter','mercedes_lift')
 union
 select distinct m.vehicle from public.crm_mileage m join public.crm_assignments a on a.id=m.assignment_id
 where a.job_id=p_job and a.work_date=p_day and m.vehicle in ('jumper','transporter','mercedes_lift')
$$;

create or replace function crm_private.pack_required(p_job uuid,p_day date)
returns boolean language sql stable set search_path='' as $$
 select exists(select 1 from crm_private.vehicle_pack_checks c where c.job_id=p_job and c.work_date=p_day)
 or exists(select 1 from public.crm_assignments a cross join crm_private.equipment_settings s
   where a.job_id=p_job and a.work_date=p_day and a.status='planned' and s.enabled_at is not null and a.created_at>=s.enabled_at)
$$;
create or replace function crm_private.pack_ready(p_job uuid,p_day date)
returns boolean language sql stable set search_path='' as $$
 select not crm_private.pack_required(p_job,p_day) or (
   exists(select 1 from crm_private.vehicle_pack_checks c where c.job_id=p_job and c.work_date=p_day)
   and not exists(select 1 from crm_private.vehicle_pack_checks c where c.job_id=p_job and c.work_date=p_day and c.status not in ('packed','resolved','exempt'))
   and not exists(select 1 from crm_private.pack_recorded_vehicles(p_job,p_day) v where not exists(
     select 1 from crm_private.vehicle_pack_checks c where c.job_id=p_job and c.work_date=p_day and c.vehicle=v.vehicle and c.status in ('packed','resolved')))
   and (exists(select 1 from crm_private.vehicle_pack_checks c where c.job_id=p_job and c.work_date=p_day and c.vehicle<>'none' and c.status in ('packed','resolved'))
        or exists(select 1 from crm_private.vehicle_pack_checks c where c.job_id=p_job and c.work_date=p_day and c.vehicle='none' and c.status='exempt'))
 )
$$;
revoke all on function crm_private.pack_recorded_vehicles(uuid,date),crm_private.pack_required(uuid,date),crm_private.pack_ready(uuid,date) from public,anon,authenticated;

create or replace function crm_private.equipment_state()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare u uuid:=auth.uid(); s uuid; admin boolean; result jsonb;
begin
 select exists(select 1 from public.crm_admins a where a.user_id=u) into admin;
 select id into s from public.crm_staff where user_id=u and active;
 if u is null or (not admin and s is null) then raise exception 'not authorized' using errcode='42501';end if;
 with dates as (
   select distinct a.job_id,a.work_date from public.crm_assignments a
   where a.status='planned' and (admin or a.staff_id=s)
   order by a.work_date desc limit 250
 ), work as (
   select d.job_id,d.work_date,j.title,j.city,
     crm_private.pack_required(d.job_id,d.work_date) required,
     crm_private.pack_ready(d.job_id,d.work_date) ready,
     coalesce((select jsonb_agg(v.vehicle) from crm_private.pack_recorded_vehicles(d.job_id,d.work_date) v),'[]'::jsonb) recorded_vehicles,
     coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'stopped',exists(select 1 from public.crm_time_entries t where t.assignment_id=a.id and t.ended_at is not null) and not exists(select 1 from public.crm_time_entries t where t.assignment_id=a.id and t.ended_at is null)) order by p.name)
       from public.crm_assignments a join public.crm_staff p on p.id=a.staff_id where a.job_id=d.job_id and a.work_date=d.work_date and a.status='planned' and p.active),'[]'::jsonb) crew
   from dates d join public.crm_jobs j on j.id=d.job_id
 ), checks as (
   select c.*,p.name responsible_name from crm_private.vehicle_pack_checks c
   left join public.crm_staff p on p.id=c.responsible_staff_id
   where admin or exists(select 1 from dates d where d.job_id=c.job_id and d.work_date=c.work_date)
 ), events as (
   select e.*,c.job_id,c.work_date,c.vehicle,j.title from crm_private.vehicle_pack_events e join checks c on c.id=e.check_id join public.crm_jobs j on j.id=c.job_id
   order by e.created_at desc limit 150
 )
 select jsonb_build_object('role',case when admin then 'admin' else 'worker' end,'staff_id',s,
 'enabled',(select enabled_at is not null from crm_private.equipment_settings),
 'inventory',coalesce((select jsonb_agg(to_jsonb(i) order by i.vehicle,i.name) from crm_private.vehicle_inventory i where i.active),'[]'::jsonb),
 'work',coalesce((select jsonb_agg(to_jsonb(w) order by w.work_date desc,w.title) from work w),'[]'::jsonb),
 'checks',coalesce((select jsonb_agg(to_jsonb(c) order by c.created_at desc) from checks c),'[]'::jsonb),
 'events',coalesce((select jsonb_agg(to_jsonb(e)-'actor' order by e.created_at desc) from events e),'[]'::jsonb)) into result;
 return result;
end $$;

create or replace function crm_private.equipment_change(p_action text,p_values jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); s uuid; admin boolean; actor_name text; v text; j uuid; d date; x uuid; responsible uuid; c crm_private.vehicle_pack_checks%rowtype; snap jsonb; updates jsonb; row_item jsonb; supplied jsonb; n integer; shortage boolean:=false; note text; new_status text; qty integer;
begin
 select exists(select 1 from public.crm_admins a where a.user_id=u) into admin;
 select id,name into s,actor_name from public.crm_staff where user_id=u and active;
 if u is null or (not admin and s is null) then raise exception 'not authorized' using errcode='42501';end if;
 if admin then actor_name:='Administrator';end if;
 if jsonb_typeof(p_values)<>'object' then raise exception 'invalid data';end if;
 note:=trim(coalesce(p_values->>'notes',''));
 if char_length(note)>500 then raise exception 'invalid notes';end if;
 if p_action in ('item-save','item-archive') then
   if not admin then raise exception 'not authorized' using errcode='42501';end if;
   v:=p_values->>'vehicle';x:=nullif(p_values->>'id','')::uuid;
   if v not in ('jumper','transporter','mercedes_lift') or v is null then raise exception 'invalid vehicle';end if;
   perform pg_advisory_xact_lock(hashtext('equipment:'||v));
   if p_action='item-archive' then
      update crm_private.vehicle_inventory set active=false,updated_at=now() where id=x and vehicle=v and active;
      if not found then raise exception 'item not found';end if;
   else
      qty:=(p_values->>'quantity')::integer;
      if qty is null or qty<1 or qty>999 or char_length(trim(coalesce(p_values->>'name',''))) not between 1 and 120 then raise exception 'invalid item';end if;
      if x is null then
        if (select count(*) from crm_private.vehicle_inventory where vehicle=v and active)>=120 then raise exception 'too many items';end if;
        insert into crm_private.vehicle_inventory(vehicle,name,quantity) values(v,trim(p_values->>'name'),qty);
      else
        update crm_private.vehicle_inventory set name=trim(p_values->>'name'),quantity=qty,updated_at=now() where id=x and vehicle=v and active;
        if not found then raise exception 'item not found';end if;
      end if;
      update crm_private.equipment_settings set enabled_at=now() where singleton and enabled_at is null;
   end if;
   return true;
 end if;
 j:=(p_values->>'job_id')::uuid;d:=(p_values->>'work_date')::date;v:=p_values->>'vehicle';
 if j is null or d is null or v is null or v not in ('jumper','transporter','mercedes_lift','none') then raise exception 'invalid job/vehicle';end if;
 if not exists(select 1 from public.crm_assignments a where a.job_id=j and a.work_date=d and a.status='planned' and (admin or a.staff_id=s)) then raise exception 'not authorized' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtext('pack:'||j::text||':'||d::text));
 select * into c from crm_private.vehicle_pack_checks where job_id=j and work_date=d and vehicle=v for update;
 if p_action='claim' then
   if v='none' then
      if exists(select 1 from crm_private.pack_recorded_vehicles(j,d)) or exists(select 1 from crm_private.vehicle_pack_checks where job_id=j and work_date=d and vehicle<>'none') then raise exception 'company vehicle present';end if;
      if c.id is not null then raise exception 'already assigned';end if;
      if note='' then raise exception 'provide notes';end if;
      new_status:=case when admin then 'exempt' else 'pending' end;
      insert into crm_private.vehicle_pack_checks(job_id,work_date,vehicle,responsible_staff_id,status,notes,checked_at)
       values(j,d,v,s,new_status,note,case when admin then now() else null end) returning * into c;
   else
      if exists(select 1 from crm_private.vehicle_pack_checks where job_id=j and work_date=d and vehicle='none' and status='pending') then raise exception 'pending no-car request';end if;
      responsible:=case when admin then nullif(p_values->>'staff_id','')::uuid else s end;
      if responsible is null or not exists(select 1 from public.crm_assignments a join public.crm_staff p on p.id=a.staff_id where a.job_id=j and a.work_date=d and a.status='planned' and p.active and p.id=responsible) then raise exception 'select assigned worker';end if;
      if c.id is not null then
        if not admin or c.status not in ('pending','missing') then raise exception 'already assigned';end if;
        update crm_private.vehicle_pack_checks set responsible_staff_id=responsible where id=c.id returning * into c;
      else
        perform pg_advisory_xact_lock(hashtext('equipment:'||v));
        select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'name',i.name,'expected',i.quantity,'returned',null) order by i.name),'[]'::jsonb) into snap from crm_private.vehicle_inventory i where i.vehicle=v and i.active;
        if jsonb_array_length(snap)=0 then raise exception 'vehicle inventory empty';end if;
        insert into crm_private.vehicle_pack_checks(job_id,work_date,vehicle,responsible_staff_id,items) values(j,d,v,responsible,snap) returning * into c;
      end if;
      -- A previous approved no-car declaration cannot bypass a subsequently declared vehicle.
   end if;
 elsif p_action='submit' then
   if admin or c.id is null or c.responsible_staff_id is distinct from s or c.status not in ('pending','missing') or v='none' then raise exception 'not authorized' using errcode='42501';end if;
   if not exists(select 1 from public.crm_assignments a join public.crm_time_entries t on t.assignment_id=a.id where a.job_id=j and a.work_date=d and a.staff_id=s and t.ended_at is not null)
      or exists(select 1 from public.crm_assignments a join public.crm_time_entries t on t.assignment_id=a.id where a.job_id=j and a.work_date=d and a.staff_id=s and t.ended_at is null) then raise exception 'finish time first';end if;
   updates:=p_values->'items';
   if jsonb_typeof(updates) is distinct from 'array' or jsonb_array_length(updates)<>jsonb_array_length(c.items) or jsonb_array_length(c.items)=0 then raise exception 'complete every item';end if;
   snap:='[]'::jsonb;
   for row_item in select value from jsonb_array_elements(c.items) loop
     select value into supplied from jsonb_array_elements(updates) e(value) where e.value->>'id'=row_item->>'id';
     if supplied is null or (select count(*) from jsonb_array_elements(updates) e(value) where e.value->>'id'=row_item->>'id')<>1 or jsonb_typeof(supplied->'returned') is distinct from 'number' or (supplied->>'returned')!~'^[0-9]+$' then raise exception 'complete every item';end if;
     n:=(supplied->>'returned')::integer;
     if n<0 or n>(row_item->>'expected')::integer then raise exception 'invalid quantity';end if;
     if n<(row_item->>'expected')::integer then shortage:=true;end if;
     snap:=snap||jsonb_build_array(row_item||jsonb_build_object('returned',n));
   end loop;
   if shortage and note='' then raise exception 'describe shortage';end if;
   update crm_private.vehicle_pack_checks set items=snap,status=case when shortage then 'missing' else 'packed' end,notes=note,checked_at=now() where id=c.id returning * into c;
 elsif p_action='resolve' then
   if not admin or c.id is null then raise exception 'not authorized' using errcode='42501';end if;
   if note='' then raise exception 'provide notes';end if;
   if v='none' and c.status='pending' then
      if exists(select 1 from crm_private.pack_recorded_vehicles(j,d)) or exists(select 1 from crm_private.vehicle_pack_checks where job_id=j and work_date=d and vehicle<>'none') then raise exception 'company vehicle present';end if;
      new_status:='exempt';
   elsif v<>'none' and c.status='missing' then new_status:='resolved';
   else raise exception 'invalid status';end if;
   update crm_private.vehicle_pack_checks set status=new_status,notes=note,checked_at=now() where id=c.id returning * into c;
 elsif p_action='reject-exemption' then
   if not admin or v<>'none' or c.id is null or c.status<>'pending' or note='' then raise exception 'not authorized' using errcode='42501';end if;
   -- Reject by recording a resolved declaration, not a bypass: a real vehicle still required.
   -- Keep status pending but allow vehicle claims once rejection is recorded.
   update crm_private.vehicle_pack_checks set status='resolved',notes=note,checked_at=now() where id=c.id returning * into c;
 else raise exception 'unknown action';end if;
 insert into crm_private.vehicle_pack_events(check_id,actor,staff_name,status,items,notes) values(c.id,u,actor_name,c.status,c.items,c.notes);
 return true;
end $$;

create or replace function public.crm_equipment_state() returns jsonb language sql stable set search_path='' as $$select crm_private.equipment_state()$$;
create or replace function public.crm_equipment_change(p_action text,p_values jsonb) returns boolean language sql set search_path='' as $$select crm_private.equipment_change(p_action,p_values)$$;
revoke all on function crm_private.equipment_state(),crm_private.equipment_change(text,jsonb),public.crm_equipment_state(),public.crm_equipment_change(text,jsonb) from public,anon,authenticated;
grant execute on function crm_private.equipment_state(),crm_private.equipment_change(text,jsonb),public.crm_equipment_state(),public.crm_equipment_change(text,jsonb) to authenticated;

create or replace function crm_private.guard_completion_equipment() returns trigger language plpgsql security definer set search_path='' as $$
declare j uuid; d date;
begin
 select job_id,work_date into j,d from public.crm_assignments where id=new.assignment_id;
 if j is not null then
   perform pg_advisory_xact_lock(hashtext('pack:'||j::text||':'||d::text));
   if not crm_private.pack_ready(j,d) then raise exception 'crm_equipment_required';end if;
 end if;
 return new;
end $$;
create trigger crm_guard_completion_equipment before insert on public.crm_assignment_completions for each row execute function crm_private.guard_completion_equipment();

create or replace function crm_private.guard_job_equipment() returns trigger language plpgsql security definer set search_path='' as $$
declare d date;
begin
 if new.status='done' and old.status is distinct from 'done' then
   for d in select distinct work_date from public.crm_assignments where job_id=new.id and status='planned' order by work_date loop
     perform pg_advisory_xact_lock(hashtext('pack:'||new.id::text||':'||d::text));
     if not crm_private.pack_ready(new.id,d) then raise exception 'crm_equipment_required';end if;
   end loop;
 end if;
 return new;
end $$;
create trigger crm_guard_job_equipment before update of status on public.crm_jobs for each row execute function crm_private.guard_job_equipment();
revoke all on function crm_private.guard_completion_equipment(),crm_private.guard_job_equipment() from public,anon,authenticated;

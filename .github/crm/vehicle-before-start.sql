-- An arrival declaration is recorded for every new clock session, not retroactively.
alter table public.crm_time_entries add column arrival_vehicle text
 check(arrival_vehicle is null or arrival_vehicle in ('none','private','jumper','transporter','mercedes_lift'));
-- Preserve existing drive and mileage evidence as well as declarations.
create or replace function crm_private.pack_recorded_vehicles(p_job uuid,p_day date)
returns table(vehicle text) language sql stable set search_path='' as $$
 select distinct d.vehicle from public.crm_drive_sessions d join public.crm_assignments a on a.id=d.assignment_id
 where a.job_id=p_job and a.work_date=p_day and d.vehicle in ('jumper','transporter','mercedes_lift')
 union
 select distinct m.vehicle from public.crm_mileage m join public.crm_assignments a on a.id=m.assignment_id
 where a.job_id=p_job and a.work_date=p_day and m.vehicle in ('jumper','transporter','mercedes_lift')
 union
 select distinct t.arrival_vehicle from public.crm_time_entries t join public.crm_assignments a on a.id=t.assignment_id
 where a.job_id=p_job and a.work_date=p_day and t.arrival_vehicle in ('jumper','transporter','mercedes_lift')
$$;
create or replace function crm_private.pack_required(p_job uuid,p_day date)
returns boolean language sql stable set search_path='' as $$
 select exists(select 1 from crm_private.vehicle_pack_checks c where c.job_id=p_job and c.work_date=p_day)
 or exists(select 1 from public.crm_time_entries t join public.crm_assignments a on a.id=t.assignment_id where a.job_id=p_job and a.work_date=p_day and t.arrival_vehicle is not null)
 or exists(select 1 from public.crm_assignments a cross join crm_private.equipment_settings s
 where a.job_id=p_job and a.work_date=p_day and a.status='planned' and s.enabled_at is not null
 and (a.created_at>=s.enabled_at or a.work_date>(s.enabled_at at time zone 'Europe/Warsaw')::date))
$$;
create or replace function crm_private.pack_ready(p_job uuid,p_day date)
returns boolean language sql stable set search_path='' as $$
 select not crm_private.pack_required(p_job,p_day) or (
 not exists(select 1 from crm_private.vehicle_pack_checks c where c.job_id=p_job and c.work_date=p_day and c.status not in ('packed','resolved','exempt'))
 and not exists(select 1 from crm_private.pack_recorded_vehicles(p_job,p_day) v where not exists(
 select 1 from crm_private.vehicle_pack_checks c where c.job_id=p_job and c.work_date=p_day and c.vehicle=v.vehicle and c.status in ('packed','resolved')))
 and (
 exists(select 1 from crm_private.vehicle_pack_checks c where c.job_id=p_job and c.work_date=p_day and c.vehicle<>'none' and c.status in ('packed','resolved'))
 or exists(select 1 from crm_private.vehicle_pack_checks c where c.job_id=p_job and c.work_date=p_day and c.vehicle='none' and c.status='exempt')
 or (not exists(select 1 from crm_private.pack_recorded_vehicles(p_job,p_day))
 and exists(select 1 from public.crm_time_entries t join public.crm_assignments a on a.id=t.assignment_id where a.job_id=p_job and a.work_date=p_day and t.arrival_vehicle in ('none','private')))
 ))
$$;
create function crm_private.start_with_vehicle(p_assignment uuid,p_vehicle text) returns uuid
language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); s public.crm_staff%rowtype; a public.crm_assignments%rowtype; t uuid; j_status text;
 c crm_private.vehicle_pack_checks%rowtype; snap jsonb; prior crm_private.vehicle_pack_checks%rowtype;
begin
 if u is null or not crm_private.mobile_role('worker') then raise exception 'not authorized' using errcode='42501';end if;
 if p_vehicle is null or p_vehicle not in ('none','private','jumper','transporter','mercedes_lift') then raise exception 'crm_vehicle_required';end if;
 select * into s from public.crm_staff where user_id=u and active;
 select * into a from public.crm_assignments where id=p_assignment and staff_id=s.id and status='planned';
 if not found then raise exception 'not authorized' using errcode='42501';end if;
 -- Use the original clock and its fixed rate/transition rules. Transaction rollback preserves consistency.
 t:=crm_private.clock('start',p_assignment);
 select status into j_status from public.crm_jobs where id=a.job_id for share;
 if j_status in ('done','cancelled') then raise exception 'assignment unavailable today';end if;
 perform pg_advisory_xact_lock(hashtext('pack:'||a.job_id::text||':'||a.work_date::text));
 update public.crm_time_entries set arrival_vehicle=p_vehicle where id=t;
 if p_vehicle in ('jumper','transporter','mercedes_lift') then
  -- A real company car supersedes a prior pending no-company-car request, never a missing-tool report.
  update crm_private.vehicle_pack_checks set status='resolved',notes='Zgłoszono dojazd samochodem firmowym; wcześniejsze zgłoszenie bez auta zastąpiono.',checked_at=now()
  where job_id=a.job_id and work_date=a.work_date and vehicle='none' and status='pending' returning * into prior;
  if prior.id is not null then
   insert into crm_private.vehicle_pack_events(check_id,actor,staff_name,status,items,notes) values(prior.id,u,s.name,prior.status,prior.items,prior.notes);
  end if;
  select * into c from crm_private.vehicle_pack_checks where job_id=a.job_id and work_date=a.work_date and vehicle=p_vehicle for update;
  if c.id is null or c.status in ('packed','resolved') then
   perform pg_advisory_xact_lock(hashtext('equipment:'||p_vehicle));
   select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'name',i.name,'expected',i.quantity,'returned',null) order by i.name),'[]'::jsonb) into snap
    from crm_private.vehicle_inventory i where i.vehicle=p_vehicle and i.active;
   if c.id is null then
    insert into crm_private.vehicle_pack_checks(job_id,work_date,vehicle,responsible_staff_id,items) values(a.job_id,a.work_date,p_vehicle,s.id,snap) returning * into c;
   else
    update crm_private.vehicle_pack_checks set responsible_staff_id=s.id,status='pending',items=snap,notes='Ponowne rozpoczęcie pracy — sprawdź sprzęt po zakończeniu.',checked_at=null where id=c.id returning * into c;
   end if;
   insert into crm_private.vehicle_pack_events(check_id,actor,staff_name,status,items,notes) values(c.id,u,s.name,c.status,c.items,c.notes);
  end if;
 end if;
 return t;
end $$;
revoke all on function crm_private.start_with_vehicle(uuid,text) from public,anon,authenticated;
grant execute on function crm_private.start_with_vehicle(uuid,text) to authenticated;
create function public.crm_start_with_vehicle(p_assignment uuid,p_vehicle text) returns uuid language sql security invoker set search_path='' as $$
 select crm_private.start_with_vehicle(p_assignment,p_vehicle)
$$;
revoke all on function public.crm_start_with_vehicle(uuid,text) from public,anon,authenticated;
grant execute on function public.crm_start_with_vehicle(uuid,text) to authenticated;
-- Prevent old web clients from starting silently without declaration; STOP/pause/resume remain unchanged.
create or replace function public.crm_clock(p_action text,p_assignment uuid) returns uuid language plpgsql security invoker set search_path='' as $$
begin
 if p_action='start' then raise exception 'crm_vehicle_required';end if;
 return crm_private.clock(p_action,p_assignment);
end $$;

CREATE OR REPLACE FUNCTION crm_private.equipment_change(p_action text, p_values jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
        if c.status not in ('pending','missing') or (not admin and (c.responsible_staff_id is distinct from s or jsonb_array_length(c.items)<>0)) then raise exception 'already assigned';end if;
        if jsonb_array_length(c.items)=0 then
          perform pg_advisory_xact_lock(hashtext('equipment:'||v));
          select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'name',i.name,'expected',i.quantity,'returned',null) order by i.name),'[]'::jsonb) into snap from crm_private.vehicle_inventory i where i.vehicle=v and i.active;
          if jsonb_array_length(snap)=0 then raise exception 'vehicle inventory empty';end if;
          update crm_private.vehicle_pack_checks set responsible_staff_id=responsible,items=snap where id=c.id returning * into c;
        else
          update crm_private.vehicle_pack_checks set responsible_staff_id=responsible where id=c.id returning * into c;
        end if;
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
   if exists(select 1 from public.crm_time_entries t join public.crm_assignments a on a.id=t.assignment_id where a.job_id=j and a.work_date=d and t.arrival_vehicle=v and t.ended_at is null) then raise exception 'crew still working';end if;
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
end $function$;

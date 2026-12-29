-- Private data is accessible only through authorization-checked RPCs.
create policy equipment_settings_deny_direct on crm_private.equipment_settings for all to anon,authenticated using(false) with check(false);
create policy vehicle_inventory_deny_direct on crm_private.vehicle_inventory for all to anon,authenticated using(false) with check(false);
create policy vehicle_pack_checks_deny_direct on crm_private.vehicle_pack_checks for all to anon,authenticated using(false) with check(false);
create policy vehicle_pack_events_deny_direct on crm_private.vehicle_pack_events for all to anon,authenticated using(false) with check(false);
-- Future dates already scheduled before the first inventory entry also participate.
create or replace function crm_private.pack_required(p_job uuid,p_day date)
returns boolean language sql stable set search_path='' as $$
 select exists(select 1 from crm_private.vehicle_pack_checks c where c.job_id=p_job and c.work_date=p_day)
 or exists(select 1 from public.crm_assignments a cross join crm_private.equipment_settings s
   where a.job_id=p_job and a.work_date=p_day and a.status='planned' and s.enabled_at is not null
   and (a.created_at>=s.enabled_at or a.work_date>(s.enabled_at at time zone 'Europe/Warsaw')::date))
$$;

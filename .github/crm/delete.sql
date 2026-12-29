-- Admin-only physical deletion of unused jobs and assignments. Foreign keys
-- protect timesheets, payments and converted leads, including concurrent writes.
begin;
grant delete on public.crm_jobs, public.crm_assignments to authenticated;
create policy crm_admin_delete_job on public.crm_jobs for delete to authenticated
using (exists(select 1 from public.crm_admins a where a.user_id=(select auth.uid())));
create policy crm_admin_delete_assignment on public.crm_assignments for delete to authenticated
using (exists(select 1 from public.crm_admins a where a.user_id=(select auth.uid())));
create function public.crm_delete_record(p_kind text,p_id uuid)
returns text language plpgsql security invoker set search_path='' as $$
begin
  if not exists(select 1 from public.crm_admins a where a.user_id=(select auth.uid())) then
    raise exception 'not authorized' using errcode='42501';
  end if;
  if p_kind='jobs' then
    perform 1 from public.crm_jobs where id=p_id for update;
    if not found then return 'missing'; end if;
    delete from public.crm_assignments where job_id=p_id;
    delete from public.crm_jobs where id=p_id;
  elsif p_kind='assignments' then
    delete from public.crm_assignments where id=p_id;
    if not found then return 'missing'; end if;
  else
    raise exception 'invalid kind' using errcode='22023';
  end if;
  return 'deleted';
exception when foreign_key_violation then
  return 'protected';
end;
$$;
revoke all on function public.crm_delete_record(text,uuid) from public,anon,authenticated;
grant execute on function public.crm_delete_record(text,uuid) to authenticated;
commit;

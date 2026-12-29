-- Admin-only append-only protocol snapshots. No changes to jobs, hours or photos.
create table public.crm_job_protocol_versions (
 id uuid primary key default gen_random_uuid(),
 job_id uuid not null references public.crm_jobs(id) on delete restrict,
 kind text not null check (kind in ('draft','approved')),
 technical_facts text not null default '' check (char_length(technical_facts)<=7000),
 report text not null check (char_length(report) between 1 and 7000),
 snapshot jsonb not null check (jsonb_typeof(snapshot)='object' and octet_length(snapshot::text)<=100000),
 include_photos boolean not null default false,
 created_by uuid not null default auth.uid(),
 created_at timestamptz not null default now()
);
create index crm_protocol_job_created_idx on public.crm_job_protocol_versions(job_id,created_at desc);
alter table public.crm_job_protocol_versions enable row level security;
revoke all on public.crm_job_protocol_versions from public,anon,authenticated;
grant select,insert on public.crm_job_protocol_versions to authenticated;
create policy crm_protocol_admin_read on public.crm_job_protocol_versions for select to authenticated using (exists(select 1 from public.crm_admins a where a.user_id=(select auth.uid())));
create policy crm_protocol_admin_insert on public.crm_job_protocol_versions for insert to authenticated with check (created_by=(select auth.uid()) and exists(select 1 from public.crm_admins a where a.user_id=(select auth.uid())) and (kind='draft' or exists(select 1 from public.crm_jobs j where j.id=crm_job_protocol_versions.job_id and j.status='done')));
create table public.crm_protocol_ai_requests (
 id uuid primary key default gen_random_uuid(),
 job_id uuid not null references public.crm_jobs(id) on delete cascade,
 created_by uuid not null default auth.uid(),
 created_at timestamptz not null default now()
);
create index crm_protocol_ai_rate_idx on public.crm_protocol_ai_requests(created_by,created_at desc);
alter table public.crm_protocol_ai_requests enable row level security;
revoke all on public.crm_protocol_ai_requests from public,anon,authenticated;
grant select,insert on public.crm_protocol_ai_requests to authenticated;
create policy crm_protocol_ai_read on public.crm_protocol_ai_requests for select to authenticated using (created_by=(select auth.uid()) and exists(select 1 from public.crm_admins a where a.user_id=(select auth.uid())));
create policy crm_protocol_ai_insert on public.crm_protocol_ai_requests for insert to authenticated with check (created_by=(select auth.uid()) and exists(select 1 from public.crm_admins a where a.user_id=(select auth.uid())));
create or replace function public.crm_protocol_reserve_ai(p_job uuid) returns boolean language plpgsql security invoker set search_path='' as $$
declare u uuid:=auth.uid();
begin
 if u is null or not exists(select 1 from public.crm_admins where user_id=u) then raise exception 'not authorized' using errcode='42501';end if;
 if not exists(select 1 from public.crm_jobs where id=p_job) then return false;end if;
 perform pg_advisory_xact_lock(hashtext('crm_protocol:'||u::text));
 if (select count(*) from public.crm_protocol_ai_requests where created_by=u and created_at>now()-interval '24 hours')>=10 or (select count(*) from public.crm_protocol_ai_requests where created_by=u and job_id=p_job and created_at>now()-interval '24 hours')>=3 then return false;end if;
 insert into public.crm_protocol_ai_requests(job_id) values(p_job);
 return true;
end;$$;
revoke all on function public.crm_protocol_reserve_ai(uuid) from public,anon,authenticated;
grant execute on function public.crm_protocol_reserve_ai(uuid) to authenticated;

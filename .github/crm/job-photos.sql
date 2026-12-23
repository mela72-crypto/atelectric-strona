-- Shared, immutable private job photos. Existing jobs are grandfathered.
alter table public.crm_jobs add column photo_required boolean not null default false;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('crm-job-photos','crm-job-photos',false,900000,array['image/jpeg']);

create function crm_private.photo_path_job(p_name text) returns uuid
language sql immutable set search_path='' as $$
 select case when p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(before|during|after)/[0-9a-f]{64}\.jpg$'
 then split_part(p_name,'/',1)::uuid else null end
$$;
revoke all on function crm_private.photo_path_job(text) from public,anon,authenticated;

create function crm_private.photo_access(p_job uuid,p_write boolean) returns boolean
language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and exists (
 select 1 from public.crm_jobs j where j.id=p_job
 and (not p_write or j.status in ('planned','in_progress'))
 and (exists(select 1 from public.crm_admins a where a.user_id=auth.uid())
 or exists(select 1 from public.crm_assignments a join public.crm_staff s on s.id=a.staff_id
 where a.job_id=j.id and a.status='planned' and s.user_id=auth.uid() and s.active)))
$$;
revoke all on function crm_private.photo_access(uuid,boolean) from public,anon,authenticated;

create function crm_private.photo_object_access(p_name text,p_write boolean) returns boolean
language sql stable security definer set search_path='' as $$
 select crm_private.photo_access(crm_private.photo_path_job(p_name),p_write)
 and (not p_write or ((select count(*) from storage.objects o where o.bucket_id='crm-job-photos' and o.name like split_part(p_name,'/',1)||'/'||split_part(p_name,'/',2)||'/%')<12
 and not exists(select 1 from storage.objects o where o.bucket_id='crm-job-photos' and o.name like split_part(p_name,'/',1)||'/%' and split_part(o.name,'/',3)=split_part(p_name,'/',3))))
$$;
revoke all on function crm_private.photo_object_access(text,boolean) from public,anon,authenticated;
grant execute on function crm_private.photo_object_access(text,boolean) to authenticated;

create policy crm_job_photos_read on storage.objects for select to authenticated
using (bucket_id='crm-job-photos' and crm_private.photo_object_access(name,false));
create policy crm_job_photos_insert on storage.objects for insert to authenticated
with check (bucket_id='crm-job-photos' and crm_private.photo_object_access(name,true));
-- No client UPDATE/DELETE permissions. Once uploaded, a photograph cannot disappear
-- between the completion check and review of hours. No public links.

create function crm_private.photo_items(p_job uuid) returns table(name text,stage text,hash text,created_at timestamptz)
language sql stable security definer set search_path='' as $$
 select distinct on (split_part(o.name,'/',3)) o.name,split_part(o.name,'/',2),split_part(o.name,'/',3),o.created_at
 from storage.objects o
 where o.bucket_id='crm-job-photos' and o.name like p_job::text||'/%'
 and crm_private.photo_path_job(o.name)=p_job and not o.is_delete_marker and o.archived_at is null
 and o.metadata->>'mimetype'='image/jpeg' and (o.metadata->>'size') ~ '^[1-9][0-9]*$'
 order by split_part(o.name,'/',3),o.created_at,o.name
$$;
revoke all on function crm_private.photo_items(uuid) from public,anon,authenticated;

create function crm_private.photo_ready(p_job uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.crm_jobs j where j.id=p_job and
 (not j.photo_required or (select count(*)=3 from
 (select stage from crm_private.photo_items(p_job) group by stage having count(*)>=2) q)))
$$;
revoke all on function crm_private.photo_ready(uuid) from public,anon,authenticated;

create function crm_private.job_photo_state(p_job uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare j public.crm_jobs%rowtype;
begin
 if not crm_private.photo_access(p_job,false) then raise exception 'not authorized' using errcode='42501';end if;
 select * into j from public.crm_jobs where id=p_job;
 return jsonb_build_object('job_id',j.id,'title',j.title,'required',j.photo_required,
 'ready',crm_private.photo_ready(p_job),'can_upload',crm_private.photo_access(p_job,true),
 'items',coalesce((select jsonb_agg(jsonb_build_object('stage',i.stage,'file',i.hash,'created_at',i.created_at) order by i.created_at) from crm_private.photo_items(p_job) i),'[]'::jsonb));
end $$;
revoke all on function crm_private.job_photo_state(uuid) from public,anon,authenticated;
grant execute on function crm_private.job_photo_state(uuid) to authenticated;
create function public.crm_job_photo_state(p_job uuid) returns jsonb
language sql stable security invoker set search_path='' as $$select crm_private.job_photo_state(p_job)$$;
revoke all on function public.crm_job_photo_state(uuid) from public,anon,authenticated;
grant execute on function public.crm_job_photo_state(uuid) to authenticated;

create function crm_private.guard_completion_photos() returns trigger
language plpgsql security definer set search_path='' as $$
declare j uuid;
begin
 select job_id into j from public.crm_assignments where id=new.assignment_id;
 if not crm_private.photo_ready(j) then raise exception 'crm_photos_required' using errcode='P0001';end if;
 return new;
end $$;
revoke all on function crm_private.guard_completion_photos() from public,anon,authenticated;
create trigger crm_guard_completion_photos before insert on public.crm_assignment_completions
for each row execute function crm_private.guard_completion_photos();

create function crm_private.guard_review_photos() returns trigger
language plpgsql security definer set search_path='' as $$
declare j uuid;
begin
 if new.review_status='approved' and old.review_status is distinct from new.review_status then
 select job_id into j from public.crm_assignments where id=new.assignment_id;
 if not crm_private.photo_ready(j) then raise exception 'crm_photos_required' using errcode='P0001';end if;
 end if;
 return new;
end $$;
revoke all on function crm_private.guard_review_photos() from public,anon,authenticated;
create trigger crm_guard_review_photos before update of review_status on public.crm_time_entries
for each row execute function crm_private.guard_review_photos();

create function crm_private.guard_job_photos() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' then
 if exists(select 1 from storage.objects where bucket_id='crm-job-photos' and name like old.id::text||'/%') then
 raise exception 'crm_photos_present' using errcode='P0001';end if;
 return old;
 end if;
 if new.photo_required and new.status='done' and (tg_op='INSERT' or old.status is distinct from new.status) then
 if (select count(*) from (select stage from crm_private.photo_items(new.id) group by stage having count(*)>=2) q)<>3
 then raise exception 'crm_photos_required' using errcode='P0001';end if;
 end if;
 return new;
end $$;
revoke all on function crm_private.guard_job_photos() from public,anon,authenticated;
create trigger crm_guard_job_photos before insert or update of status or delete on public.crm_jobs
for each row execute function crm_private.guard_job_photos();

-- Automatic evidence-based summary, independent from paid AI.
alter table public.crm_job_protocol_versions add column automatic boolean not null default false;
create or replace function crm_private.build_job_summary(p_job uuid,p_reason text) returns void language plpgsql security definer set search_path='' as $$
declare
 j public.crm_jobs%rowtype; a_count int; c_count int; active_count int; dur bigint; photo_summary jsonb; pics jsonb; work_dates jsonb; complete_dates jsonb; facts text; report_text text; client_name text; snap jsonb; actor uuid:=auth.uid();
begin
 -- Only trigger wrappers may call this internal function; no execute granted to clients.
 if pg_trigger_depth()=0 or actor is null then return;end if;
 perform pg_advisory_xact_lock(hashtext('job_protocol:'||p_job::text));
 select * into j from public.crm_jobs where id=p_job;
 if not found or j.status='cancelled' then return;end if;
 select count(*) into a_count from public.crm_assignments where job_id=p_job and status='planned';
 select count(*) into c_count from public.crm_assignments a join public.crm_assignment_completions c on c.assignment_id=a.id where a.job_id=p_job and a.status='planned';
 if p_reason='crew-completed' and (a_count=0 or c_count<>a_count) then return;end if;
 if p_reason='job-done' and j.status<>'done' then return;end if;
 select coalesce(sum(greatest(0,extract(epoch from t.ended_at-t.started_at)::bigint-coalesce(t.break_seconds,0))) filter(where t.ended_at is not null),0) into dur from public.crm_time_entries t join public.crm_assignments a on a.id=t.assignment_id where a.job_id=p_job and a.status='planned';
 select count(*) into active_count from public.crm_time_entries t join public.crm_assignments a on a.id=t.assignment_id where a.job_id=p_job and a.status='planned' and t.ended_at is null;
 select coalesce(jsonb_agg(to_jsonb(d.d) order by d.d),'[]'::jsonb) into work_dates from (select distinct a.work_date d from public.crm_assignments a join public.crm_assignment_completions c on c.assignment_id=a.id where a.job_id=p_job and a.status='planned') d;
 -- Alias the values explicitly, not the composite objects.
 select coalesce(jsonb_agg(to_jsonb(d.completed_day) order by d.completed_day),'[]'::jsonb) into complete_dates from (select distinct (c.completed_at at time zone 'Europe/Warsaw')::date as completed_day from public.crm_assignments a join public.crm_assignment_completions c on c.assignment_id=a.id where a.job_id=p_job and a.status='planned') d;
 select coalesce(jsonb_agg(jsonb_build_object('stage',i.stage,'file',i.hash,'created_at',i.created_at) order by i.created_at),'[]'::jsonb),jsonb_build_object('before',count(*) filter(where i.stage='before'),'during',count(*) filter(where i.stage='during'),'after',count(*) filter(where i.stage='after')) into pics,photo_summary from crm_private.photo_items(p_job) i;
 select name into client_name from public.crm_clients where id=j.client_id;
 select left(coalesce(string_agg(trim(c.notes),E'\n' order by a.work_date,c.completed_at),''),7000) into facts from public.crm_assignments a join public.crm_assignment_completions c on c.assignment_id=a.id where a.job_id=p_job and a.status='planned' and trim(coalesce(c.notes,''))<>'';
 -- Keep notes as quoted evidence rather than treating plans or photos as proven work.
 report_text:=case when facts<>'' then left('Zgłoszony zakres wykonanych robót (na podstawie notatek ekipy — sprawdź przed zatwierdzeniem):'||E'\n'||facts,7000) else 'Zgłoszono zakończenie prac. Nie zapisano szczegółowego opisu technicznego — uzupełnij zakres rzeczywiście wykonanych robót na podstawie dokumentacji.' end;
 snap:=jsonb_build_object('title',j.title,'city',j.city,'client',client_name,'scheduled_date',j.scheduled_date,'completion_dates',complete_dates,'work_dates',work_dates,'photo_counts',photo_summary,'photos','[]'::jsonb,'summary',jsonb_build_object('reason',p_reason,'status',j.status,'assignments',a_count,'completions',c_count,'recorded_seconds',dur,'active_sessions',active_count,'photo_count',jsonb_array_length(pics)));
 insert into public.crm_job_protocol_versions(job_id,kind,technical_facts,report,snapshot,include_photos,created_by,automatic) values(p_job,'draft',facts,report_text,snap,false,actor,true);
end;$$;
revoke all on function crm_private.build_job_summary(uuid,text) from public,anon,authenticated;
create or replace function crm_private.on_job_done_summary() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.status='done' and (tg_op='INSERT' or old.status is distinct from new.status) then
   perform crm_private.build_job_summary(new.id,'job-done');
 end if;
 return new;
exception when others then raise warning 'Automatic job summary postponed (SQLSTATE %)',sqlstate;return new;
end;$$;
revoke all on function crm_private.on_job_done_summary() from public,anon,authenticated;
create trigger crm_protocol_on_job_done after insert or update of status on public.crm_jobs for each row execute function crm_private.on_job_done_summary();
create or replace function crm_private.on_crew_completion_summary() returns trigger language plpgsql security definer set search_path='' as $$
declare j uuid;
begin
 select job_id into j from public.crm_assignments where id=new.assignment_id;
 if j is not null then perform crm_private.build_job_summary(j,'crew-completed');end if;
 return new;
exception when others then raise warning 'Automatic crew summary postponed (SQLSTATE %)',sqlstate;return new;
end;$$;
revoke all on function crm_private.on_crew_completion_summary() from public,anon,authenticated;
create trigger crm_protocol_on_crew_completion after insert on public.crm_assignment_completions for each row execute function crm_private.on_crew_completion_summary();

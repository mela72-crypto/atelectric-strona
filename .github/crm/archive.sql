-- Archive markers hide inactive jobs and assignments without deleting time or documents.
alter table public.crm_jobs add column if not exists archived_at timestamptz;
alter table public.crm_assignments add column if not exists archived_at timestamptz;

-- Existing work records still prohibit changing any substantive assignment data.
-- Only this visibility marker may change once time has been recorded.
create or replace function crm_private.guard_assignment() returns trigger
language plpgsql set search_path to '' as $function$
begin
 if (to_jsonb(new)-'archived_at') is distinct from (to_jsonb(old)-'archived_at')
    and exists(select 1 from public.crm_time_entries where assignment_id=old.id) then
  raise exception 'assignment already has recorded time';
 end if;
 return new;
end $function$;

-- Archived work can still be finished/documented, but must not start another timer.
create or replace function crm_private.block_archived_time() returns trigger
language plpgsql set search_path to '' as $function$
begin
 if exists(select 1 from public.crm_assignments where id=new.assignment_id and archived_at is not null) then
  raise exception 'assignment archived';
 end if;
 return new;
end $function$;
drop trigger if exists crm_block_archived_time on public.crm_time_entries;
create trigger crm_block_archived_time before insert on public.crm_time_entries
for each row execute function crm_private.block_archived_time();

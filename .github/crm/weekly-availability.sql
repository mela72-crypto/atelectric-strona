begin;
alter table public.crm_availability add column available boolean not null default true;
alter table public.crm_availability add constraint crm_unavailable_no_hours check(available or (start_time is null and end_time is null));
-- Only minimal operational push diagnostics (no device identifiers, endpoints, keys or messages).
create table crm_private.mobile_push_health(
 user_id uuid not null references auth.users(id) on delete cascade,
 stage text not null check(stage in ('tap','permission','permission-granted','subscribe','subscribed','register','registered','local-test','test-queued','error')),
 permission text not null check(permission in ('default','granted','denied','unsupported')),
 error_kind text not null default '' check(error_kind in ('','TimeoutError','NotAllowedError','NotSupportedError','AbortError','InvalidStateError','InvalidAccessError','SecurityError','NetworkError','TypeError','Error','Other')),
 seen_at timestamptz not null default now(),primary key(user_id,stage)
);
alter table crm_private.mobile_push_health enable row level security;
revoke all on crm_private.mobile_push_health from public,anon,authenticated;
create function crm_private.record_push_health(p_role text,p_stage text,p_permission text,p_error text) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if not crm_private.mobile_role(p_role) then raise exception 'not authorized' using errcode='42501';end if;
 insert into crm_private.mobile_push_health(user_id,stage,permission,error_kind) values(auth.uid(),p_stage,p_permission,p_error)
 on conflict(user_id,stage) do update set permission=excluded.permission,error_kind=excluded.error_kind,seen_at=now();
 return true;
end $$;
create function public.crm_record_push_health(p_role text,p_stage text,p_permission text,p_error text) returns boolean language sql security invoker set search_path='' as $$select crm_private.record_push_health(p_role,p_stage,p_permission,p_error)$$;
revoke all on function crm_private.record_push_health(text,text,text,text),public.crm_record_push_health(text,text,text,text) from public,anon,authenticated;
grant execute on function crm_private.record_push_health(text,text,text,text),public.crm_record_push_health(text,text,text,text) to authenticated;
commit;

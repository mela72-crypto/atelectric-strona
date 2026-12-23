-- A.T.-ELECTRIC mobile: only additive changes. No existing records or policies are removed.
-- Private Web Push subscriptions, delivery log, role-validated API and worker's own pay.
begin;
create policy crm_staff_rate_self on public.crm_staff_rates for select to authenticated using
 (exists(select 1 from public.crm_staff s where s.id=staff_id and s.user_id=(select auth.uid()) and s.active));
create policy crm_time_cost_self on public.crm_time_costs for select to authenticated using
 (exists(select 1 from public.crm_time_entries t join public.crm_staff s on s.id=t.staff_id where t.id=entry_id and s.user_id=(select auth.uid()) and s.active));
create table crm_private.mobile_push_subscriptions (
 id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
 app_role text not null check(app_role in ('admin','worker')), endpoint text not null unique check(length(endpoint)<=1600),
 p256dh text not null check(p256dh ~ '^[A-Za-z0-9_-]{80,100}$'), auth_key text not null check(auth_key ~ '^[A-Za-z0-9_-]{20,30}$'),
 enabled boolean not null default true, updated_at timestamptz not null default now()
);
alter table crm_private.mobile_push_subscriptions enable row level security;
revoke all on crm_private.mobile_push_subscriptions from public,anon,authenticated;
create index mobile_push_sub_user on crm_private.mobile_push_subscriptions(user_id) where enabled;
create table crm_private.mobile_push_delivery (
 id uuid primary key default gen_random_uuid(), subscription_id uuid not null references crm_private.mobile_push_subscriptions(id) on delete cascade,
 assignment_id uuid not null references public.crm_assignments(id) on delete cascade, scheduled_at timestamptz not null,
 lead_minutes integer not null check(lead_minutes in (120,1440)), state text not null default 'pending' check(state in ('pending','sending','sent','failed')),
 attempts integer not null default 0, next_attempt timestamptz not null default now(), claim_id uuid, created_at timestamptz not null default now(),
 unique(subscription_id,assignment_id,scheduled_at,lead_minutes)
);
alter table crm_private.mobile_push_delivery enable row level security;
revoke all on crm_private.mobile_push_delivery from public,anon,authenticated;
create index mobile_push_due_idx on crm_private.mobile_push_delivery(state,next_attempt) where state in ('pending','sending');
create function crm_private.mobile_role(p_role text) returns boolean language sql stable security definer set search_path='' as $$
 select case when p_role='admin' then exists(select 1 from public.crm_admins where user_id=auth.uid())
 when p_role='worker' then exists(select 1 from public.crm_staff where user_id=auth.uid() and active) and not exists(select 1 from public.crm_admins where user_id=auth.uid()) else false end
$$;
revoke all on function crm_private.mobile_role(text) from public,anon,authenticated;
create function crm_private.mobile_push_key(p_role text) returns text language plpgsql security definer set search_path='' as $$
begin
 if not crm_private.mobile_role(p_role) then raise exception 'not authorized' using errcode='42501';end if;
 return (select decrypted_secret::jsonb->>'publicKey' from vault.decrypted_secrets where name='crm_web_push_config' limit 1);
end $$;
create function crm_private.mobile_push_register(p_role text,p_endpoint text,p_key text,p_auth text) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if not crm_private.mobile_role(p_role) then raise exception 'not authorized' using errcode='42501';end if;
 if p_endpoint is null or length(p_endpoint)>1600 or p_endpoint !~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com)/[^[:space:]#]+$' or p_key !~ '^[A-Za-z0-9_-]{80,100}$' or p_auth !~ '^[A-Za-z0-9_-]{20,30}$' then raise exception 'invalid subscription';end if;
 -- An endpoint can be reused by its browser after account switch. Require its exact encryption keys.
 insert into crm_private.mobile_push_subscriptions(user_id,app_role,endpoint,p256dh,auth_key,enabled)
 values(auth.uid(),p_role,p_endpoint,p_key,p_auth,true)
 on conflict(endpoint) do update set user_id=excluded.user_id,app_role=excluded.app_role,enabled=true,updated_at=now()
 where mobile_push_subscriptions.p256dh=excluded.p256dh and mobile_push_subscriptions.auth_key=excluded.auth_key;
 return found;
end $$;
create function crm_private.mobile_push_unregister(p_endpoint text) returns boolean language plpgsql security definer set search_path='' as $$
begin
 update crm_private.mobile_push_subscriptions set enabled=false,updated_at=now() where endpoint=p_endpoint and user_id=auth.uid();
 return true;
end $$;
revoke all on function crm_private.mobile_push_key(text),crm_private.mobile_push_register(text,text,text,text),crm_private.mobile_push_unregister(text) from public,anon,authenticated;
grant execute on function crm_private.mobile_push_key(text),crm_private.mobile_push_register(text,text,text,text),crm_private.mobile_push_unregister(text) to authenticated;
create function public.crm_mobile_push_key(p_role text) returns text language sql security invoker set search_path='' as $$select crm_private.mobile_push_key(p_role)$$;
create function public.crm_mobile_push_register(p_role text,p_endpoint text,p_key text,p_auth text) returns boolean language sql security invoker set search_path='' as $$select crm_private.mobile_push_register(p_role,p_endpoint,p_key,p_auth)$$;
create function public.crm_mobile_push_unregister(p_endpoint text) returns boolean language sql security invoker set search_path='' as $$select crm_private.mobile_push_unregister(p_endpoint)$$;
revoke all on function public.crm_mobile_push_key(text),public.crm_mobile_push_register(text,text,text,text),public.crm_mobile_push_unregister(text) from public,anon,authenticated;
grant execute on function public.crm_mobile_push_key(text),public.crm_mobile_push_register(text,text,text,text),public.crm_mobile_push_unregister(text) to authenticated;
-- Service-only entrypoints: the scheduler and sender never expose VAPID or endpoint keys to users.
create function crm_private.mobile_push_config() returns jsonb language sql security definer set search_path='' as $$
 select decrypted_secret::jsonb from vault.decrypted_secrets where name='crm_web_push_config' limit 1
$$;
create function crm_private.mobile_push_claim() returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; stamp timestamptz:=clock_timestamp();
begin
 insert into crm_private.mobile_push_delivery(subscription_id,assignment_id,scheduled_at,lead_minutes)
 select p.id,a.id,z.start_at,case when z.start_at<=stamp+interval '2 hours' then 120 else 1440 end
 from public.crm_assignments a join public.crm_staff s on s.id=a.staff_id and s.active
 cross join lateral (select (a.work_date+a.start_time) at time zone 'Europe/Warsaw' as start_at) z
 join crm_private.mobile_push_subscriptions p on p.enabled and ((p.app_role='worker' and p.user_id=s.user_id) or (p.app_role='admin' and exists(select 1 from public.crm_admins ad where ad.user_id=p.user_id)))
 where a.status='planned' and z.start_at>stamp and z.start_at<=stamp+interval '24 hours'
 and not exists(select 1 from public.crm_time_entries t where t.assignment_id=a.id)
 on conflict(subscription_id,assignment_id,scheduled_at,lead_minutes) do nothing;
 with candidates as (
 select d.id from crm_private.mobile_push_delivery d join crm_private.mobile_push_subscriptions p on p.id=d.subscription_id and p.enabled
 join public.crm_assignments a on a.id=d.assignment_id and a.status='planned'
 join public.crm_staff s on s.id=a.staff_id and s.active
 where d.state in ('pending','sending') and d.next_attempt<=stamp and d.attempts<3
 and d.scheduled_at=(a.work_date+a.start_time) at time zone 'Europe/Warsaw' and d.scheduled_at>stamp
 and ((p.app_role='worker' and p.user_id=s.user_id) or (p.app_role='admin' and exists(select 1 from public.crm_admins ad where ad.user_id=p.user_id)))
 and not exists(select 1 from public.crm_time_entries t where t.assignment_id=a.id)
 order by d.scheduled_at limit 30 for update of d skip locked
 ), claimed as (
 update crm_private.mobile_push_delivery d set state='sending',attempts=d.attempts+1,next_attempt=stamp+interval '10 minutes',claim_id=gen_random_uuid()
 from candidates c where d.id=c.id returning d.*
 ) select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'claim_id',d.claim_id,'endpoint',p.endpoint,'p256dh',p.p256dh,'auth',p.auth_key,'lead_minutes',d.lead_minutes,'scheduled_at',d.scheduled_at,'tag',d.assignment_id::text||'-'||d.lead_minutes::text||'-'||extract(epoch from d.scheduled_at)::bigint::text)), '[]'::jsonb) into result from claimed d join crm_private.mobile_push_subscriptions p on p.id=d.subscription_id;
 return result;
end $$;
create function crm_private.mobile_push_finish(p_id uuid,p_claim uuid,p_result text) returns boolean language plpgsql security definer set search_path='' as $$
declare subscription uuid;
begin
 if p_result not in ('sent','retry','gone','failed') then raise exception 'invalid result';end if;
 update crm_private.mobile_push_delivery set state=case when p_result='sent' then 'sent' when p_result='retry' and attempts<3 then 'pending' else 'failed' end,
 next_attempt=now()+interval '5 minutes',claim_id=null where id=p_id and state='sending' and claim_id=p_claim returning subscription_id into subscription;
 if not found then return false;end if;
 if p_result='gone' then update crm_private.mobile_push_subscriptions set enabled=false where id=subscription;end if;
 return true;
end $$;
revoke all on function crm_private.mobile_push_config(),crm_private.mobile_push_claim(),crm_private.mobile_push_finish(uuid,uuid,text) from public,anon,authenticated;
grant execute on function crm_private.mobile_push_config(),crm_private.mobile_push_claim(),crm_private.mobile_push_finish(uuid,uuid,text) to service_role;
create function public.crm_mobile_push_config() returns jsonb language sql security invoker set search_path='' as $$select crm_private.mobile_push_config()$$;
create function public.crm_mobile_push_claim() returns jsonb language sql security invoker set search_path='' as $$select crm_private.mobile_push_claim()$$;
create function public.crm_mobile_push_finish(p_id uuid,p_claim uuid,p_result text) returns boolean language sql security invoker set search_path='' as $$select crm_private.mobile_push_finish(p_id,p_claim,p_result)$$;
revoke all on function public.crm_mobile_push_config(),public.crm_mobile_push_claim(),public.crm_mobile_push_finish(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.crm_mobile_push_config(),public.crm_mobile_push_claim(),public.crm_mobile_push_finish(uuid,uuid,text) to service_role;
commit;

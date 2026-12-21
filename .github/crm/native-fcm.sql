-- Native FCM subscriptions use the existing private reminder and event queues.
-- Existing Web Push subscriptions and their delivery state remain intact.
alter table crm_private.mobile_push_subscriptions
  add column if not exists fcm_installation uuid,
  alter column p256dh drop not null,
  alter column auth_key drop not null;
alter table crm_private.mobile_push_subscriptions add constraint mobile_push_transport_check check (
 (fcm_installation is null and endpoint not like 'fcm:%' and p256dh is not null and auth_key is not null)
 or
 (fcm_installation is not null and app_role='worker' and length(endpoint) between 24 and 1028 and endpoint ~ '^fcm:[A-Za-z0-9_:-]+ and p256dh is null and auth_key is null)
);
create index if not exists mobile_push_fcm_installation_idx on crm_private.mobile_push_subscriptions(fcm_installation) where fcm_installation is not null;
create or replace function crm_private.mobile_fcm_register(p_token text,p_installation uuid) returns boolean language plpgsql security definer set search_path='' as $$
declare ep text;
begin
 if auth.uid() is null or not crm_private.mobile_role('worker') then raise exception 'not authorized' using errcode='42501';end if;
 if p_installation is null or p_token is null or length(p_token) not between 20 and 1024 or p_token !~ '^[A-Za-z0-9_:-]+ then raise exception 'invalid token';end if;
 ep:='fcm:'||p_token;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_installation::text,0));
 insert into crm_private.mobile_push_subscriptions(user_id,app_role,endpoint,p256dh,auth_key,fcm_installation,enabled)
 values(auth.uid(),'worker',ep,null,null,p_installation,true)
 on conflict(endpoint) do update set user_id=excluded.user_id,enabled=true,updated_at=now()
 where mobile_push_subscriptions.fcm_installation=excluded.fcm_installation;
 if not found then return false;end if;
 -- Rotate registration tokens for the same installation, including after an account switch.
 update crm_private.mobile_push_subscriptions set enabled=false,updated_at=now()
 where fcm_installation=p_installation and endpoint<>ep and enabled;
 return true;
end $$;
create or replace function public.crm_mobile_fcm_register(p_token text,p_installation uuid) returns boolean language sql security invoker set search_path='' as $$select crm_private.mobile_fcm_register(p_token,p_installation)$$;
revoke all on function crm_private.mobile_fcm_register(text,uuid),public.crm_mobile_fcm_register(text,uuid) from public,anon,authenticated;
grant execute on function crm_private.mobile_fcm_register(text,uuid),public.crm_mobile_fcm_register(text,uuid) to authenticated;
 and p256dh is null and auth_key is null)
);
create index if not exists mobile_push_fcm_installation_idx on crm_private.mobile_push_subscriptions(fcm_installation) where fcm_installation is not null;
create or replace function crm_private.mobile_fcm_register(p_token text,p_installation uuid) returns boolean language plpgsql security definer set search_path='' as $$
declare ep text;
begin
 if auth.uid() is null or not crm_private.mobile_role('worker') then raise exception 'not authorized' using errcode='42501';end if;
 if p_installation is null or p_token is null or p_token !~ '^[A-Za-z0-9_:\-]{20,1024}$' then raise exception 'invalid token';end if;
 ep:='fcm:'||p_token;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_installation::text,0));
 insert into crm_private.mobile_push_subscriptions(user_id,app_role,endpoint,p256dh,auth_key,fcm_installation,enabled)
 values(auth.uid(),'worker',ep,null,null,p_installation,true)
 on conflict(endpoint) do update set user_id=excluded.user_id,enabled=true,updated_at=now()
 where mobile_push_subscriptions.fcm_installation=excluded.fcm_installation;
 if not found then return false;end if;
 -- Rotate registration tokens for the same installation, including after an account switch.
 update crm_private.mobile_push_subscriptions set enabled=false,updated_at=now()
 where fcm_installation=p_installation and endpoint<>ep and enabled;
 return true;
end $$;
create or replace function public.crm_mobile_fcm_register(p_token text,p_installation uuid) returns boolean language sql security invoker set search_path='' as $$select crm_private.mobile_fcm_register(p_token,p_installation)$$;
revoke all on function crm_private.mobile_fcm_register(text,uuid),public.crm_mobile_fcm_register(text,uuid) from public,anon,authenticated;
grant execute on function crm_private.mobile_fcm_register(text,uuid),public.crm_mobile_fcm_register(text,uuid) to authenticated;
 then raise exception 'invalid token';end if;
 ep:='fcm:'||p_token;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_installation::text,0));
 insert into crm_private.mobile_push_subscriptions(user_id,app_role,endpoint,p256dh,auth_key,fcm_installation,enabled)
 values(auth.uid(),'worker',ep,null,null,p_installation,true)
 on conflict(endpoint) do update set user_id=excluded.user_id,enabled=true,updated_at=now()
 where mobile_push_subscriptions.fcm_installation=excluded.fcm_installation;
 if not found then return false;end if;
 -- Rotate registration tokens for the same installation, including after an account switch.
 update crm_private.mobile_push_subscriptions set enabled=false,updated_at=now()
 where fcm_installation=p_installation and endpoint<>ep and enabled;
 return true;
end $$;
create or replace function public.crm_mobile_fcm_register(p_token text,p_installation uuid) returns boolean language sql security invoker set search_path='' as $$select crm_private.mobile_fcm_register(p_token,p_installation)$$;
revoke all on function crm_private.mobile_fcm_register(text,uuid),public.crm_mobile_fcm_register(text,uuid) from public,anon,authenticated;
grant execute on function crm_private.mobile_fcm_register(text,uuid),public.crm_mobile_fcm_register(text,uuid) to authenticated;
 and p256dh is null and auth_key is null)
);
create index if not exists mobile_push_fcm_installation_idx on crm_private.mobile_push_subscriptions(fcm_installation) where fcm_installation is not null;
create or replace function crm_private.mobile_fcm_register(p_token text,p_installation uuid) returns boolean language plpgsql security definer set search_path='' as $$
declare ep text;
begin
 if auth.uid() is null or not crm_private.mobile_role('worker') then raise exception 'not authorized' using errcode='42501';end if;
 if p_installation is null or p_token is null or p_token !~ '^[A-Za-z0-9_:\-]{20,1024}$' then raise exception 'invalid token';end if;
 ep:='fcm:'||p_token;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_installation::text,0));
 insert into crm_private.mobile_push_subscriptions(user_id,app_role,endpoint,p256dh,auth_key,fcm_installation,enabled)
 values(auth.uid(),'worker',ep,null,null,p_installation,true)
 on conflict(endpoint) do update set user_id=excluded.user_id,enabled=true,updated_at=now()
 where mobile_push_subscriptions.fcm_installation=excluded.fcm_installation;
 if not found then return false;end if;
 -- Rotate registration tokens for the same installation, including after an account switch.
 update crm_private.mobile_push_subscriptions set enabled=false,updated_at=now()
 where fcm_installation=p_installation and endpoint<>ep and enabled;
 return true;
end $$;
create or replace function public.crm_mobile_fcm_register(p_token text,p_installation uuid) returns boolean language sql security invoker set search_path='' as $$select crm_private.mobile_fcm_register(p_token,p_installation)$$;
revoke all on function crm_private.mobile_fcm_register(text,uuid),public.crm_mobile_fcm_register(text,uuid) from public,anon,authenticated;
grant execute on function crm_private.mobile_fcm_register(text,uuid),public.crm_mobile_fcm_register(text,uuid) to authenticated;

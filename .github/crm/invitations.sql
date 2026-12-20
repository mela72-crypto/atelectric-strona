begin;
create table crm_private.staff_invites (
 staff_id uuid primary key references public.crm_staff(id) on delete cascade,
 token_hash text not null unique check(token_hash ~ '^[0-9a-f]{64}$'),
 email text not null, issued_by uuid not null,
 issued_at timestamptz not null default now(), expires_at timestamptz not null,
 state text not null check(state in ('pending','claimed','used','revoked')),
 claim_id uuid, check((state='claimed')=(claim_id is not null))
);
alter table crm_private.staff_invites enable row level security;
revoke all on crm_private.staff_invites from public,anon,authenticated;
grant usage on schema crm_private to service_role;
grant select,insert,update on crm_private.staff_invites to service_role;
grant select,update(user_id) on public.crm_staff to service_role;
grant select on public.crm_admins to service_role;

-- Trusted backend only; no token or email is returned in status lists.
create function public.crm_issue_staff_invite(p_staff uuid,p_actor uuid,p_hash text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare s public.crm_staff%rowtype; i crm_private.staff_invites%rowtype; expires timestamptz;
begin
 if not exists(select 1 from public.crm_admins where user_id=p_actor) then raise exception 'not authorized' using errcode='42501';end if;
 select * into s from public.crm_staff where id=p_staff for update;
 if not found or not s.active or s.user_id is not null or s.email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then raise exception 'staff is unavailable or has no email';end if;
 if exists(select 1 from public.crm_staff where id<>p_staff and lower(email)=lower(s.email)) then raise exception 'duplicate staff email';end if;
 select * into i from crm_private.staff_invites where staff_id=p_staff;
 if found and i.state='claimed' then raise exception 'activation in progress; contact administrator';end if;
 expires:=clock_timestamp()+interval '24 hours';
 insert into crm_private.staff_invites(staff_id,token_hash,email,issued_by,issued_at,expires_at,state)
 values(s.id,p_hash,lower(s.email),p_actor,clock_timestamp(),expires,'pending')
 on conflict(staff_id) do update set token_hash=excluded.token_hash,email=excluded.email,issued_by=excluded.issued_by,issued_at=excluded.issued_at,expires_at=excluded.expires_at,state='pending',claim_id=null;
 return jsonb_build_object('expires_at',expires,'email',s.email);
end $$;

create function public.crm_revoke_staff_invite(p_staff uuid,p_actor uuid)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
 if not exists(select 1 from public.crm_admins where user_id=p_actor) then raise exception 'not authorized' using errcode='42501';end if;
 perform 1 from public.crm_staff where id=p_staff for update;
 if not found then return false;end if;
 if exists(select 1 from crm_private.staff_invites where staff_id=p_staff and state='claimed') then raise exception 'activation in progress';end if;
 update crm_private.staff_invites set state='revoked' where staff_id=p_staff and state='pending';
 return true;
end $$;

create function public.crm_claim_staff_invite(p_hash text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare i crm_private.staff_invites%rowtype; s public.crm_staff%rowtype; claim uuid;
begin
 select * into i from crm_private.staff_invites where token_hash=p_hash;
 if not found then return null;end if;
 select * into s from public.crm_staff where id=i.staff_id for update;
 if not found or not s.active or s.user_id is not null or lower(s.email)<>i.email then return null;end if;
 claim:=gen_random_uuid();
 update crm_private.staff_invites set state='claimed',claim_id=claim where staff_id=s.id and token_hash=p_hash and state='pending' and expires_at>clock_timestamp() returning * into i;
 if not found then return null;end if;
 return jsonb_build_object('staff_id',s.id,'email',i.email,'claim_id',claim);
end $$;

create function public.crm_finish_staff_invite(p_staff uuid,p_claim uuid,p_user uuid)
returns boolean language plpgsql security invoker set search_path='' as $$
declare s public.crm_staff%rowtype; i crm_private.staff_invites%rowtype;
begin
 select * into s from public.crm_staff where id=p_staff for update;
 if not found or not s.active or s.user_id is not null then return false;end if;
 select * into i from crm_private.staff_invites where staff_id=p_staff and state='claimed' and claim_id=p_claim for update;
 if not found or lower(s.email)<>i.email or exists(select 1 from public.crm_admins where user_id=p_user) then return false;end if;
 update public.crm_staff set user_id=p_user where id=p_staff;
 update crm_private.staff_invites set state='used',claim_id=null where staff_id=p_staff;
 return true;
end $$;

create function public.crm_release_staff_invite(p_staff uuid,p_claim uuid)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
 update crm_private.staff_invites set state='pending',claim_id=null where staff_id=p_staff and state='claimed' and claim_id=p_claim;
 return found;
end $$;

-- Admin status only, no token hashes or claim IDs returned.
create function crm_private.staff_invite_status()
returns table(staff_id uuid,state text,expires_at timestamptz)
language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from public.crm_admins where user_id=auth.uid()) then raise exception 'not authorized' using errcode='42501';end if;
 return query select i.staff_id,case when i.state='pending' and i.expires_at<=clock_timestamp() then 'expired' else i.state end,i.expires_at from crm_private.staff_invites i;
end $$;
revoke all on function crm_private.staff_invite_status() from public,anon,authenticated;
grant execute on function crm_private.staff_invite_status() to authenticated;
create function public.crm_staff_invite_status()
returns table(staff_id uuid,state text,expires_at timestamptz)
language sql security invoker set search_path='' as $$select * from crm_private.staff_invite_status()$$;
revoke all on function public.crm_staff_invite_status() from public,anon,authenticated;
grant execute on function public.crm_staff_invite_status() to authenticated;

revoke all on function public.crm_issue_staff_invite(uuid,uuid,text), public.crm_revoke_staff_invite(uuid,uuid), public.crm_claim_staff_invite(text), public.crm_finish_staff_invite(uuid,uuid,uuid), public.crm_release_staff_invite(uuid,uuid) from public,anon,authenticated;
grant execute on function public.crm_issue_staff_invite(uuid,uuid,text), public.crm_revoke_staff_invite(uuid,uuid), public.crm_claim_staff_invite(text), public.crm_finish_staff_invite(uuid,uuid,uuid), public.crm_release_staff_invite(uuid,uuid) to service_role;
commit;

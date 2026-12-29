begin;
alter table public.crm_staff
  add column phone text not null default '' check (length(phone)<=60),
  add column email text not null default '' check (length(email)<=254),
  add column position text not null default 'worker' check(position in ('worker','foreman'));
-- Job titles do not grant any additional permissions. Staff row visibility remains
-- restricted to admins and the active account associated with that row.
create function crm_private.save_staff_profile(p_id uuid,p_name text,p_user uuid,p_active boolean,p_rate integer,p_phone text,p_email text,p_position text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;
begin
  if not exists(select 1 from public.crm_admins where user_id=auth.uid()) then
    raise exception 'not authorized' using errcode='42501';
  end if;
  v_id:=crm_private.save_staff(p_id,p_name,p_user,p_active,p_rate);
  update public.crm_staff set phone=p_phone,email=p_email,position=p_position where id=v_id;
  return v_id;
end $$;
revoke all on function crm_private.save_staff_profile(uuid,text,uuid,boolean,integer,text,text,text) from public,anon,authenticated;
grant execute on function crm_private.save_staff_profile(uuid,text,uuid,boolean,integer,text,text,text) to authenticated;
create function public.crm_save_staff_profile(p_id uuid,p_name text,p_user uuid,p_active boolean,p_rate integer,p_phone text,p_email text,p_position text)
returns uuid language sql security invoker set search_path='' as $$
  select crm_private.save_staff_profile(p_id,p_name,p_user,p_active,p_rate,p_phone,p_email,p_position)
$$;
revoke all on function public.crm_save_staff_profile(uuid,text,uuid,boolean,integer,text,text,text) from public,anon,authenticated;
grant execute on function public.crm_save_staff_profile(uuid,text,uuid,boolean,integer,text,text,text) to authenticated;
commit;

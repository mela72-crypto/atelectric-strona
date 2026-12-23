-- Enable enforcement after new frontend deployment is online.
revoke execute on function crm_private.start_with_vehicle(uuid,text) from authenticated;
create or replace function public.crm_start_with_vehicle(p_assignment uuid,p_vehicle text) returns uuid language plpgsql security invoker set search_path='' as $$ begin raise exception 'crm_driver_required';end $$;
-- Reject older clients that try to omit return transport confirmation for new sessions.
revoke execute on function crm_private.complete_assignment(uuid,text) from authenticated;
create or replace function public.crm_complete_assignment(p_assignment uuid,p_notes text) returns boolean language sql security invoker set search_path='' as $$ select crm_private.complete_with_mileage(p_assignment,p_notes,null,'') $$;

begin;
alter table public.crm_staff drop constraint crm_staff_position_check;
alter table public.crm_staff add constraint crm_staff_position_check
 check (position in ('worker','foreman','manager','contractor'));
commit;

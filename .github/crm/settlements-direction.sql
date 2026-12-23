begin;
-- Positive principal and payment amounts remain intact. Direction defines the signed remaining balance.
alter table public.crm_staff_settlements
 add column direction text not null default 'to_worker'
 check (direction in ('to_worker','to_company'));
grant insert (direction) on public.crm_staff_settlements to authenticated;
commit;

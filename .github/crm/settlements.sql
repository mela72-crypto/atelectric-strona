begin;
-- Independent, append-only settlement ledger. Existing time entries and client receipts are unaffected.
create table public.crm_staff_settlements (
 id uuid primary key default gen_random_uuid(),
 staff_id uuid not null references public.crm_staff(id) on delete restrict,
 title text not null check (length(btrim(title)) between 1 and 180),
 amount_cents integer not null check (amount_cents between 1 and 1000000000),
 paid_cents integer not null default 0 check (paid_cents between 0 and amount_cents),
 recorded_on date not null default (now() at time zone 'Europe/Warsaw')::date,
 created_at timestamptz not null default now()
);
create index crm_staff_settlements_staff_idx on public.crm_staff_settlements(staff_id,created_at desc);
create table public.crm_staff_payouts (
 id uuid primary key default gen_random_uuid(),
 settlement_id uuid not null references public.crm_staff_settlements(id) on delete restrict,
 amount_cents integer not null check (amount_cents between 1 and 1000000000),
 paid_on date not null check (paid_on between date '2000-01-01' and date '2100-12-31'),
 notes text not null default '' check (length(notes)<=500),
 created_at timestamptz not null default now()
);
create index crm_staff_payouts_settlement_idx on public.crm_staff_payouts(settlement_id,paid_on desc);
alter table public.crm_staff_settlements enable row level security;
alter table public.crm_staff_payouts enable row level security;
revoke all on public.crm_staff_settlements, public.crm_staff_payouts from public, anon, authenticated;
grant select on public.crm_staff_settlements,public.crm_staff_payouts to authenticated;
grant insert (id,staff_id,title,amount_cents,recorded_on) on public.crm_staff_settlements to authenticated;
grant insert (id,settlement_id,amount_cents,paid_on,notes) on public.crm_staff_payouts to authenticated;
create policy crm_settlement_read on public.crm_staff_settlements for select to authenticated using (
 exists(select 1 from public.crm_admins a where a.user_id=(select auth.uid())) or
 exists(select 1 from public.crm_staff s where s.id=staff_id and s.user_id=(select auth.uid()) and s.active)
);
create policy crm_settlement_insert on public.crm_staff_settlements for insert to authenticated with check (
 exists(select 1 from public.crm_admins a where a.user_id=(select auth.uid())) and paid_cents=0
);
create policy crm_payout_read on public.crm_staff_payouts for select to authenticated using (
 exists(select 1 from public.crm_admins a where a.user_id=(select auth.uid())) or
 exists(select 1 from public.crm_staff_settlements z join public.crm_staff s on s.id=z.staff_id
   where z.id=crm_staff_payouts.settlement_id and s.user_id=(select auth.uid()) and s.active)
);
create policy crm_payout_insert on public.crm_staff_payouts for insert to authenticated with check (
 exists(select 1 from public.crm_admins a where a.user_id=(select auth.uid()))
);
-- Atomic conditional UPDATE serializes concurrent partial payouts. No authenticated user can alter paid_cents directly.
create function crm_private.apply_staff_payout() returns trigger
 language plpgsql security definer set search_path='' as $$
begin
 update public.crm_staff_settlements
 set paid_cents=paid_cents+new.amount_cents
 where id=new.settlement_id and paid_cents<=amount_cents-new.amount_cents;
 if not found then raise exception 'crm_payout_exceeds_balance' using errcode='23514'; end if;
 return new;
end $$;
revoke all on function crm_private.apply_staff_payout() from public,anon,authenticated;
create trigger crm_apply_staff_payout after insert on public.crm_staff_payouts for each row execute function crm_private.apply_staff_payout();
commit;

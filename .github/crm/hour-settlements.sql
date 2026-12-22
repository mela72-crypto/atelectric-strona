-- Hourly receipts are independent from approval and individual settlements.
-- No backfill: no historical payment is inferred from approval.
create table public.crm_hour_settlements (
 id uuid primary key default gen_random_uuid(),
 staff_id uuid not null references public.crm_staff(id) on delete restrict,
 recipient_user_id uuid,
 created_by uuid not null,
 created_at timestamptz not null default now(),
 seconds bigint not null check(seconds>=0),
 amount_cents bigint not null check(amount_cents>=0),
 entry_count integer not null check(entry_count between 1 and 100)
);
alter table public.crm_hour_settlements enable row level security;
revoke all on public.crm_hour_settlements from public,anon,authenticated;
grant select(id,staff_id,created_at,seconds,amount_cents,entry_count) on public.crm_hour_settlements to authenticated;
create policy crm_hour_receipt_read on public.crm_hour_settlements for select to authenticated using (
 exists(select 1 from public.crm_admins a where a.user_id=(select auth.uid()))
 or exists(select 1 from public.crm_staff s where s.id=crm_hour_settlements.staff_id and s.user_id=(select auth.uid()) and s.active)
);
create index crm_hour_receipt_staff_date on public.crm_hour_settlements(staff_id,created_at desc);
alter table public.crm_time_entries
 add column settlement_id uuid references public.crm_hour_settlements(id) on delete restrict,
 add column settled_at timestamptz,
 add column settled_cents bigint,
 add constraint crm_hour_settlement_consistent check (
 (settlement_id is null and settled_at is null and settled_cents is null)
 or (settlement_id is not null and settled_at is not null and settled_cents is not null and settled_cents>=0 and review_status='approved' and ended_at is not null)
 );
create index crm_time_settlement_idx on public.crm_time_entries(settlement_id) where settlement_id is not null;

-- Prevent later review edits/deletions from destroying payment history.
create function crm_private.guard_settled_hours() returns trigger language plpgsql set search_path='' as $$
begin
 if old.settlement_id is not null then
  raise exception 'crm_hours_already_settled' using errcode='P0001';
 end if;
 if tg_op='DELETE' then return old;end if;
 return new;
end $$;
create trigger crm_guard_settled_hours before update or delete on public.crm_time_entries
 for each row execute function crm_private.guard_settled_hours();

-- Reuse the existing private, retryable push outbox.
alter table crm_private.mobile_events add column settlement_id uuid references public.crm_hour_settlements(id) on delete restrict;
alter table crm_private.mobile_events drop constraint mobile_events_kind_check;
alter table crm_private.mobile_events add constraint mobile_events_kind_check check(kind in ('offer','test','response','hour_settlement'));
alter table crm_private.mobile_events drop constraint mobile_events_check;
alter table crm_private.mobile_events add constraint mobile_events_check check(
 (kind='offer' and offer_id is not null and revision is not null and response_offer_id is null and response_revision is null and settlement_id is null)
 or (kind='test' and offer_id is null and revision is null and response_offer_id is null and response_revision is null and settlement_id is null)
 or (kind='response' and offer_id is null and revision is null and response_offer_id is not null and response_revision is not null and settlement_id is null)
 or (kind='hour_settlement' and offer_id is null and revision is null and response_offer_id is null and response_revision is null and settlement_id is not null)
);
create unique index crm_mobile_event_settlement_idx on crm_private.mobile_events(subscription_id,settlement_id) where settlement_id is not null;

create function crm_private.settle_hours(p_entries uuid[],p_expected_cents bigint) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); n integer; locked integer; person uuid; recipient uuid; pay bigint; elapsed bigint; r uuid; stamp timestamptz:=now(); queued integer;
begin
 if u is null or not exists(select 1 from public.crm_admins a where a.user_id=u) then raise exception 'not authorized' using errcode='42501';end if;
 n:=coalesce(cardinality(p_entries),0);
 if n<1 or n>100 or p_expected_cents is null or p_expected_cents<0 or (select count(distinct x) from unnest(p_entries) as x)<>n then raise exception 'crm_hours_invalid';end if;
 -- Lock every selected row, in deterministic order, before checking status or amount.
 perform 1 from public.crm_time_entries t where t.id=any(p_entries) order by t.id for update;
 get diagnostics locked=row_count;
 if locked<>n then raise exception 'crm_hours_invalid';end if;
 if exists(select 1 from public.crm_time_entries t where t.id=any(p_entries) and (t.settlement_id is not null or t.ended_at is null or t.review_status='rejected')) then raise exception 'crm_hours_unavailable';end if;
 if (select count(distinct t.staff_id) from public.crm_time_entries t where t.id=any(p_entries))<>1 then raise exception 'crm_hours_one_worker';end if;
 select t.staff_id into person from public.crm_time_entries t where t.id=p_entries[1];
 select s.user_id into recipient from public.crm_staff s where s.id=person;
 if exists(select 1 from public.crm_time_entries t left join public.crm_time_costs c on c.entry_id=t.id where t.id=any(p_entries) and c.rate_cents is null) then raise exception 'crm_hours_no_rate';end if;
 select sum(greatest(0,floor(extract(epoch from (t.ended_at-t.started_at)))-t.break_seconds))::bigint,
 sum(round(greatest(0,floor(extract(epoch from (t.ended_at-t.started_at)))-t.break_seconds)*c.rate_cents/3600))::bigint
 into elapsed,pay from public.crm_time_entries t join public.crm_time_costs c on c.entry_id=t.id where t.id=any(p_entries);
 if pay is distinct from p_expected_cents then raise exception 'crm_hours_amount_changed';end if;
 insert into public.crm_hour_settlements(staff_id,recipient_user_id,created_by,created_at,seconds,amount_cents,entry_count) values(person,recipient,u,stamp,elapsed,pay,n) returning id into r;
 -- Existing photo-review guard still applies on pending -> approved.
 update public.crm_time_entries t set review_status='approved',reviewed_at=coalesce(t.reviewed_at,stamp),
 settlement_id=r,settled_at=stamp,settled_cents=round(greatest(0,floor(extract(epoch from (t.ended_at-t.started_at)))-t.break_seconds)*c.rate_cents/3600)::bigint
 from public.crm_time_costs c where c.entry_id=t.id and t.id=any(p_entries);
 insert into crm_private.mobile_events(subscription_id,kind,settlement_id)
 select p.id,'hour_settlement',r from crm_private.mobile_push_subscriptions p join public.crm_staff s on s.id=person and s.user_id=p.user_id and s.active
 where p.enabled and p.app_role='worker' and p.user_id=recipient;
 get diagnostics queued=row_count;
 return jsonb_build_object('id',r,'amount_cents',pay,'seconds',elapsed,'entry_count',n,'queued',queued,'settled_at',stamp);
end $$;
revoke all on function crm_private.settle_hours(uuid[],bigint) from public,anon,authenticated;
grant execute on function crm_private.settle_hours(uuid[],bigint) to authenticated;
create function public.crm_settle_hours(p_entries uuid[],p_expected_cents bigint) returns jsonb language sql security invoker set search_path='' as $$
 select crm_private.settle_hours(p_entries,p_expected_cents)
$$;
revoke all on function public.crm_settle_hours(uuid[],bigint) from public,anon,authenticated;
grant execute on function public.crm_settle_hours(uuid[],bigint) to authenticated;

CREATE OR REPLACE FUNCTION crm_private.mobile_event_claim()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare result jsonb; stamp timestamptz:=clock_timestamp();
begin
 insert into crm_private.mobile_events(subscription_id,offer_id,revision,kind)
 select p.id,o.id,o.revision,'offer' from public.crm_job_offers o cross join crm_private.mobile_push_subscriptions p
 join public.crm_staff s on s.user_id=p.user_id and s.active
 where p.enabled and p.app_role='worker' and o.is_open and o.updated_at>stamp-interval '24 hours' and (o.scheduled_date+o.scheduled_time) at time zone 'Europe/Warsaw'>stamp
 and not exists(select 1 from public.crm_assignments a where a.job_id=o.job_id and a.staff_id=s.id and a.status='planned')
 on conflict(subscription_id,offer_id,revision) do nothing;
 with candidates as (
 select d.id from crm_private.mobile_events d join crm_private.mobile_push_subscriptions p on p.id=d.subscription_id and p.enabled
 left join public.crm_job_offers o on o.id=d.offer_id
 where d.state in ('pending','sending') and d.next_attempt<=stamp and d.attempts<3 and d.created_at>stamp-interval '24 hours'
 and ((p.app_role='worker' and exists(select 1 from public.crm_staff s where s.user_id=p.user_id and s.active)) or (p.app_role='admin' and exists(select 1 from public.crm_admins a where a.user_id=p.user_id)))
 and ((d.kind='hour_settlement' and p.app_role='worker' and exists(select 1 from public.crm_hour_settlements h join public.crm_staff s on s.id=h.staff_id and s.active and s.user_id=p.user_id where h.id=d.settlement_id and h.recipient_user_id=p.user_id)) or d.kind='test' or (d.kind='response' and p.app_role='admin' and exists(select 1 from public.crm_job_offers ro where ro.id=d.response_offer_id and ro.revision=d.response_revision)) or (d.kind='offer' and p.app_role='worker' and o.is_open and o.revision=d.revision and (o.scheduled_date+o.scheduled_time) at time zone 'Europe/Warsaw'>stamp
 and not exists(select 1 from public.crm_job_responses r join public.crm_staff s on s.id=r.staff_id where r.offer_id=o.id and r.revision=o.revision and s.user_id=p.user_id)
 and not exists(select 1 from public.crm_assignments a join public.crm_staff s on s.id=a.staff_id where a.job_id=o.job_id and a.status='planned' and s.user_id=p.user_id)))
 order by case when d.kind='test' then 0 else 1 end,d.created_at limit 30 for update of d skip locked
 ),claimed as(
 update crm_private.mobile_events d set state='sending',attempts=d.attempts+1,next_attempt=stamp+interval '5 minutes',claim_id=gen_random_uuid()
 from candidates c where d.id=c.id returning d.*
 ) select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'claim_id',d.claim_id,'endpoint',p.endpoint,'p256dh',p.p256dh,'auth',p.auth_key,'kind',d.kind,'tag','event-'||d.id::text)), '[]'::jsonb) into result from claimed d join crm_private.mobile_push_subscriptions p on p.id=d.subscription_id;
 return result;
end $function$;

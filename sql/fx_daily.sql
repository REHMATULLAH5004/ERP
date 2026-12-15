-- =====================================================================================
-- Griffins ERP - daily USD payables revaluation using Bank of Zambia rates (Frankfurter)
-- Run ONCE in Supabase > SQL Editor > New query > paste everything > Run.
-- Safe to run again: every step checks first, nothing is posted twice.
--   PART A  tables, rate source label, calculation
--   PART B  posting function (one journal per day: only the CHANGE since the previous day)
--   PART C  nightly job (00:00 Lusaka = 22:00 UTC) + fetch/post functions
--   PART D  backfill 1 Sep 2026 - 13 Dec 2026 using the daily Frankfurter rates
-- =====================================================================================

-- ---------- PART A ----------
alter table public.exchange_rates add column if not exists source text not null default 'manual';

create table if not exists public.fx_opening_rate_overrides (
  supplier_id    uuid primary key references public.suppliers(id),
  carry_rate     numeric(12,4) not null,
  effective_from date not null default date '2000-01-01',
  note           text
);
insert into public.fx_opening_rate_overrides(supplier_id, carry_rate, effective_from, note)
values ('615efb60-8ac4-49ec-bbc2-2b4d6eab5018', 20.5000, date '2026-10-31',
        'Ocean opening balance restated from 19.50 to 20.50 by FX-LOSS-OCEAN-REVAL-20261031')
on conflict (supplier_id) do nothing;

create table if not exists public.fx_reval_runs (
  id            uuid primary key default gen_random_uuid(),
  run_for_date  date not null,
  rate          numeric(12,4),
  rate_source   text,
  status        text not null,          -- OK | WARNING | FAILED
  usd_open      numeric(14,2),
  zmw_carry     numeric(14,2),
  delta         numeric(14,2),          -- change posted for the day (loss +, gain -)
  journal_number text,
  message       text,
  created_at    timestamptz not null default now()
);
alter table public.fx_reval_runs enable row level security;
drop policy if exists fx_reval_runs_read on public.fx_reval_runs;
create policy fx_reval_runs_read on public.fx_reval_runs for select to authenticated using (true);

create table if not exists public.fx_rate_fetch (
  id          bigserial primary key,
  request_id  bigint,
  created_at  timestamptz not null default now(),
  processed   boolean not null default false
);
alter table public.fx_rate_fetch enable row level security;

-- USD owed to suppliers at the end of p_date and what the books carry it at (booking rates)
create or replace function public.fx_payables_position(p_date date)
returns jsonb language sql stable security definer set search_path = public as $$
with inv as (
  select sp.total_amount, sp.exchange_rate,
         coalesce((select sum(pi.amount_paid) from payment_invoices pi
                    where pi.payable_id = sp.id and pi.payment_date::date <= p_date), 0) paid
    from supplier_payables sp
   where sp.currency = 'USD' and sp.invoice_date::date <= p_date
), inv_tot as (
  select coalesce(round(sum(total_amount - paid), 2), 0) usd,
         coalesce(round(sum((total_amount - paid) * exchange_rate), 2), 0) carry from inv
), opn as (
  select (coalesce(s.opening_balance_usd, 0) -
          coalesce((select sum(pi.amount_paid) from payment_invoices pi
                     where pi.supplier_id = s.id and pi.is_opening_balance is true
                       and pi.currency = 'USD' and pi.payment_date::date <= p_date), 0)) left_usd,
         coalesce((select o.carry_rate from fx_opening_rate_overrides o
                    where o.supplier_id = s.id and p_date >= o.effective_from), 19.5) rate
    from suppliers s where coalesce(s.opening_balance_usd, 0) > 0
), opn_tot as (
  select coalesce(round(sum(left_usd), 2), 0) usd, coalesce(round(sum(left_usd * rate), 2), 0) carry from opn
)
select jsonb_build_object(
  'date', p_date,
  'usd_open',  (select usd from inv_tot) + (select usd from opn_tot),
  'zmw_carry', (select carry from inv_tot) + (select carry from opn_tot));
$$;
revoke all on function public.fx_payables_position(date) from public, anon;
grant execute on function public.fx_payables_position(date) to authenticated;

-- ---------- PART B ----------
-- One journal per day (FX-DAILY-AP-YYYYMMDD) holding only the change since the previous day.
-- Loss: Dr 6910 Exchange Loss / Cr 2001 Payables.  Gain: Dr 2001 / Cr 4910 Exchange Gain.
create or replace function public.post_fx_payables_reval(
  p_date date, p_rate numeric, p_source text, p_status text default 'OK', p_message text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_pos jsonb; v_usd numeric; v_carry numeric; v_target numeric; v_prev numeric; v_diff numeric;
  jn text := 'FX-DAILY-AP-' || to_char(p_date, 'YYYYMMDD'); jid uuid;
begin
  if p_rate is null or p_rate <= 0 then raise exception 'No valid rate for %', p_date; end if;
  if exists (select 1 from journal_entries where journal_number = jn) then
    return jsonb_build_object('date', p_date, 'skipped', 'already posted');
  end if;

  v_pos   := fx_payables_position(p_date);
  v_usd   := (v_pos->>'usd_open')::numeric;
  v_carry := (v_pos->>'zmw_carry')::numeric;
  v_target := round(v_usd * p_rate - v_carry, 2);                       -- total unrealised loss(+)/gain(-) wanted today

  select coalesce(round(sum(l.credit - l.debit), 2), 0) into v_prev      -- already booked by earlier days
    from journal_lines l join journal_entries j on j.id = l.journal_entry_id
   where j.journal_number like 'FX-DAILY-AP-%' and j.status <> 'Voided'
     and l.account_code = '2001' and j.entry_date < p_date;
  v_diff := round(v_target - v_prev, 2);

  if v_diff = 0 then
    insert into fx_reval_runs(run_for_date, rate, rate_source, status, usd_open, zmw_carry, delta, message)
    values (p_date, p_rate, p_source, p_status, v_usd, v_carry, 0, coalesce(p_message, 'No change today'));
    return jsonb_build_object('date', p_date, 'rate', p_rate, 'delta', 0);
  end if;

  insert into journal_entries(entry_date, journal_number, reference, description, status, created_at)
  values (p_date, jn, jn,
          format('Unrealised exchange %s on USD payables: USD %s revalued at %s (change since previous day)',
                 case when v_diff > 0 then 'loss' else 'gain' end, to_char(v_usd, 'FM999,999,990.00'), p_rate),
          'Posted', now())
  returning id into jid;
  if v_diff > 0 then
    insert into journal_lines(journal_entry_id, account_code, description, debit, credit) values
      (jid, '6910', 'Unrealised exchange loss - USD payables at ' || p_rate, v_diff, 0),
      (jid, '2001', 'USD payables revalued at ' || p_rate, 0, v_diff);
  else
    insert into journal_lines(journal_entry_id, account_code, description, debit, credit) values
      (jid, '2001', 'USD payables revalued at ' || p_rate, -v_diff, 0),
      (jid, '4910', 'Unrealised exchange gain - USD payables at ' || p_rate, 0, -v_diff);
  end if;

  insert into fx_reval_runs(run_for_date, rate, rate_source, status, usd_open, zmw_carry, delta, journal_number, message)
  values (p_date, p_rate, p_source, p_status, v_usd, v_carry, v_diff, jn, p_message);
  return jsonb_build_object('date', p_date, 'rate', p_rate, 'delta', v_diff, 'journal', jn);
end $$;
revoke all on function public.post_fx_payables_reval(date, numeric, text, text, text) from public, anon, authenticated;

-- ---------- PART C ----------
-- 00:00 Lusaka: ask Frankfurter for the Bank of Zambia rates (answer arrives a moment later)
create or replace function public.fx_start_daily()
returns void language plpgsql security definer set search_path = public, net, extensions as $$
declare rid bigint;
begin
  select net.http_get(
           url := 'https://api.frankfurter.dev/v2/rates?providers=boz&base=EUR&quotes=USD,ZMW&from='
                  || to_char(current_date - 10, 'YYYY-MM-DD') || '&to=' || to_char(current_date, 'YYYY-MM-DD'),
           timeout_milliseconds := 20000)
    into rid;
  insert into fx_rate_fetch(request_id) values (rid);
end $$;
revoke all on function public.fx_start_daily() from public, anon, authenticated;

-- 00:03 Lusaka: pick the rate, save it in the exchange-rate box, post the day's change.
-- Rate order: (1) a rate someone typed during that day  (2) Frankfurter / Bank of Zambia
--             (3) last saved rate, with a WARNING.  A made-up figure is never used.
create or replace function public.fx_finish_daily(p_day date default null)
returns jsonb language plpgsql security definer set search_path = public, net as $$
declare
  d date := coalesce(p_day, ((now() at time zone 'Africa/Lusaka')::date) - 1);   -- the day that just ended
  f record; resp record; j jsonb;
  r_date date; r_usd numeric; r_zmw numeric; boz numeric;
  manual numeric; last_saved numeric;
  use_rate numeric; use_src text; st text := 'OK'; msg text := null;
begin
  select * into f from fx_rate_fetch where not processed order by id desc limit 1;
  update fx_rate_fetch set processed = true where not processed;

  if f.id is not null then
    select r.status_code, r.content, r.error_msg into resp from net._http_response r where r.id = f.request_id;
    if resp.status_code = 200 then
      begin
        j := resp.content::jsonb;
        -- latest day (not after d) that has BOTH the USD and the ZMW quote
        select t.dt, t.u, t.z into r_date, r_usd, r_zmw from (
          select (x->>'date')::date dt,
                 max(case when x->>'quote' = 'USD' then (x->>'rate')::numeric end) u,
                 max(case when x->>'quote' = 'ZMW' then (x->>'rate')::numeric end) z
            from jsonb_array_elements(j) x
           where (x->>'date')::date <= d
           group by 1) t
         where t.u > 0 and t.z > 0 order by t.dt desc limit 1;
        if r_usd > 0 and r_zmw > 0 then boz := round(r_zmw / r_usd, 4); end if;
      exception when others then
        boz := null; msg := 'Could not read the Frankfurter reply: ' || sqlerrm;
      end;
    else
      msg := 'Frankfurter request failed (status ' || coalesce(resp.status_code::text, 'none') || ' ' || coalesce(resp.error_msg, '') || ')';
    end if;
  else
    msg := 'No Frankfurter request was made tonight';
  end if;

  select usd_to_zmw into last_saved from exchange_rates order by created_at desc limit 1;
  select usd_to_zmw into manual from exchange_rates
   where source <> 'frankfurter-boz' and ((created_at + interval '2 hours')::date) = d
   order by created_at desc limit 1;

  if boz is not null and last_saved is not null and abs(boz / last_saved - 1) > 0.05 then
    msg := 'Frankfurter rate ' || boz || ' differs by more than 5% from the last saved rate ' || last_saved || ' - not used';
    boz := null;
  end if;

  if manual is not null then
    use_rate := manual; use_src := 'Rate typed for the day';
  elsif boz is not null then
    use_rate := boz; use_src := 'Frankfurter / Bank of Zambia (rate dated ' || r_date || ')';
    if d - r_date > 3 then st := 'WARNING'; msg := 'Latest Frankfurter rate is ' || (d - r_date) || ' days old'; end if;
    if last_saved is null or abs(last_saved - boz) >= 0.0001 then
      insert into exchange_rates(usd_to_zmw, zmw_to_usd, source) values (boz, round(1 / boz, 4), 'frankfurter-boz');
    end if;
  else
    use_rate := last_saved; use_src := 'Last saved rate (Frankfurter not available)'; st := 'WARNING';
    msg := coalesce(msg, 'Frankfurter rate not received') || ' - used last saved rate ' || last_saved;
  end if;

  return post_fx_payables_reval(d, use_rate, use_src, st, msg);
exception when others then
  insert into fx_reval_runs(run_for_date, status, message) values (d, 'FAILED', sqlerrm);
  return jsonb_build_object('failed', sqlerrm);
end $$;
revoke all on function public.fx_finish_daily(date) from public, anon, authenticated;

do $$ begin perform cron.unschedule('fx-daily-fetch'); exception when others then null; end $$;
do $$ begin perform cron.unschedule('fx-daily-post');  exception when others then null; end $$;
select cron.schedule('fx-daily-fetch', '0 22 * * *', 'select public.fx_start_daily()');   -- 22:00 UTC = 00:00 Lusaka
select cron.schedule('fx-daily-post',  '3 22 * * *', 'select public.fx_finish_daily()');  -- 22:03 UTC = 00:03 Lusaka

-- ---------- PART D: backfill 1 Sep - 13 Dec 2026 with the daily Bank of Zambia rates ----------
do $$
declare d date; r numeric; res jsonb; n int := 0;
begin
  for d in select g::date from generate_series(date '2026-09-01', date '2026-12-13', interval '1 day') g loop
    select round(ez / eu, 4) into r from (values
(date '2026-08-31',1.16,22.063754881),(date '2026-09-02',1.158,22.0555576107),(date '2026-09-03',1.1626,22.2156276429),(date '2026-09-04',1.16,22.2189539714),(date '2026-09-07',1.1628,22.3122047917),(date '2026-09-08',1.162,22.343253995),(date '2026-09-09',1.1645,22.440339),(date '2026-09-10',1.1604,22.4047017857),(date '2026-09-11',1.1603,22.454568125),(date '2026-09-14',1.1534,22.3812488869),(date '2026-09-15',1.1549,22.5235772381),(date '2026-09-16',1.1534,22.5937354048),(date '2026-09-17',1.1488,22.5728967738),(date '2026-09-18',1.1463,22.50855825),(date '2026-09-21',1.1479,22.49597275),(date '2026-09-22',1.1457,22.4175621798),(date '2026-09-23',1.1414,22.2703470714),(date '2026-09-24',1.1361,22.16301425),(date '2026-09-25',1.1398,22.2271615179),(date '2026-09-28',1.1365,22.1793112083),(date '2026-09-29',1.134,22.1401375),(date '2026-09-30',1.136,22.2378786905),
(date '2026-10-01',1.1287,22.1551338679),(date '2026-10-02',1.1258,22.1281478036),(date '2026-10-05',1.1207,22.0983520804),(date '2026-10-06',1.1261,22.2954024946),(date '2026-10-07',1.1176,22.2044526905),(date '2026-10-08',1.1194,22.285790619),(date '2026-10-09',1.1193,22.270344747),(date '2026-10-12',1.1178,22.2386335),(date '2026-10-13',1.1192,22.279144119),(date '2026-10-14',1.1133,22.1855533214),(date '2026-10-15',1.1209,22.3695902952),(date '2026-10-16',1.1244,22.4839867857),(date '2026-10-19',1.122,22.4552962381),(date '2026-10-20',1.1226,22.5007809732),(date '2026-10-21',1.1231,22.5362990548),(date '2026-10-22',1.1199,22.4964972562),(date '2026-10-23',1.1197,22.5265136631),(date '2026-10-26',1.1181,22.5220238714),(date '2026-10-27',1.1145,22.4716914464),(date '2026-10-28',1.1146,22.4998090536),(date '2026-10-29',1.1125,22.4920242262),(date '2026-10-30',1.1164,22.5810373244),
(date '2026-11-02',1.1216,22.7079092746),(date '2026-11-03',1.1193,22.683563075),(date '2026-11-04',1.1266,22.8479467405),(date '2026-11-05',1.1225,22.7797101488),(date '2026-11-06',1.1133,22.6107820012),(date '2026-11-09',1.1196,22.7745164067),(date '2026-11-10',1.119,22.8039594825),(date '2026-11-11',1.1117,22.6802021643),(date '2026-11-12',1.1092,22.6541708108),(date '2026-11-13',1.1056,22.601312675),(date '2026-11-16',1.101,22.5400546071),(date '2026-11-17',1.098,22.4985913798),(date '2026-11-18',1.0972,22.5316314714),(date '2026-11-19',1.0999,22.615321375),(date '2026-11-20',1.0995,22.6298853214),(date '2026-11-23',1.0938,22.5511635405),(date '2026-11-24',1.0968,22.6716516667),(date '2026-11-25',1.0942,22.702529231),(date '2026-11-26',1.0987,22.8612336167),(date '2026-11-27',1.0948,22.8705569667),(date '2026-11-30',1.0895,22.8103346857),
(date '2026-12-01',1.0897,22.8568109786),(date '2026-12-02',1.0847,22.8312846238),(date '2026-12-03',1.0813,22.821006344),(date '2026-12-04',1.0833,22.9095728202),(date '2026-12-07',1.0873,23.0504260833),(date '2026-12-08',1.0858,23.0696719452),(date '2026-12-09',1.0887,23.2037465524),(date '2026-12-10',1.0799,23.1049989196),(date '2026-12-11',1.0801,23.2535268333)
    ) as t(dt, eu, ez) where t.dt <= d order by t.dt desc limit 1;
    res := public.post_fx_payables_reval(d, r, 'Frankfurter / Bank of Zambia (backfill)');
    n := n + 1;
  end loop;
  raise notice 'Backfill finished: % days processed', n;
end $$;

-- ---------- CHECK (shows the result) ----------
select to_char(run_for_date, 'YYYY-MM') as month, count(*) filter (where delta <> 0) as entries,
       round(sum(delta), 2) as net_loss_positive, min(rate) as min_rate, max(rate) as max_rate
  from public.fx_reval_runs group by 1 order by 1;

-- ============================================================
-- SALE CREDIT NOTES (retail + wholesale)
-- Replaces deleting an invoice. A credit note keeps the invoice, and
-- posts equal-and-opposite accounting, in ONE database step.
-- Safe to run more than once.
-- ============================================================

-- 1) track credit on the invoice itself
alter table public.sales add column if not exists credited_amount numeric(14,2) not null default 0;
alter table public.sales add column if not exists credit_status text;   -- null | 'PARTIAL' | 'FULL'

-- 2) numbering
create sequence if not exists public.sale_credit_note_seq;

-- 3) credit note header
create table if not exists public.sale_credit_notes (
  id               uuid primary key default gen_random_uuid(),
  credit_note_number text not null unique,
  sale_id          uuid not null references public.sales(id),
  sale_number      text not null,
  client_type      text,
  client_sub_type  text,
  customer_id      uuid,
  customer_name    text,
  reason           text not null,
  refund_to        text,                       -- CASH | BANK | ACCOUNT | NULL (credit/NHIMA invoice)
  total_amount     numeric(14,2) not null default 0,
  refund_amount    numeric(14,2) not null default 0,   -- money actually paid back out (cash/bank)
  cogs_reversed    numeric(14,2) not null default 0,
  status           text not null default 'POSTED',
  created_by       uuid,
  created_by_role  text,
  created_at       timestamptz not null default now()
);
create index if not exists idx_sale_credit_notes_sale on public.sale_credit_notes(sale_id);

-- 4) credit note lines
create table if not exists public.sale_credit_note_lines (
  id               uuid primary key default gen_random_uuid(),
  credit_note_id   uuid not null references public.sale_credit_notes(id) on delete cascade,
  sale_item_id     uuid not null,
  product_id       uuid,
  batch_id         uuid,
  product_name     text,
  pack_size        text,
  quantity         integer not null check (quantity > 0),
  unit_price       numeric,
  line_amount      numeric(14,2) not null default 0,
  cost_per_unit    numeric,
  disposition      text not null default 'RESTOCK' check (disposition in ('RESTOCK','DAMAGED')),
  created_at       timestamptz not null default now()
);
create index if not exists idx_sale_credit_note_lines_cn on public.sale_credit_note_lines(credit_note_id);
create index if not exists idx_sale_credit_note_lines_item on public.sale_credit_note_lines(sale_item_id);

-- 5) read-only from the app; ALL writing goes through the function below
alter table public.sale_credit_notes enable row level security;
alter table public.sale_credit_note_lines enable row level security;
drop policy if exists sale_credit_notes_read on public.sale_credit_notes;
create policy sale_credit_notes_read on public.sale_credit_notes for select to authenticated using (true);
drop policy if exists sale_credit_note_lines_read on public.sale_credit_note_lines;
create policy sale_credit_note_lines_read on public.sale_credit_note_lines for select to authenticated using (true);

-- 6) the one function that issues a credit note
-- p_lines: [{"sale_item_id": "...", "quantity": 2, "disposition": "RESTOCK"|"DAMAGED"}]
-- p_refund_to:
--    invoice paid at the till (cash/bank): 'CASH' | 'BANK' | 'ACCOUNT' (credit on the customer's account)
--    invoice on credit / NHIMA: not needed; the receivable is reduced. Use it only with
--    p_overpay_refund > 0 (customer had already paid) as 'CASH' | 'BANK'.
create or replace function public.issue_sale_credit_note(
  p_sale_id uuid,
  p_reason text,
  p_lines jsonb,
  p_refund_to text default null,
  p_overpay_refund numeric default 0
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role   text := get_current_user_role();
  v_uid    uuid := auth.uid();
  s        sales%rowtype;
  v_year   int  := extract(year from now())::int;
  v_items_total numeric;
  v_total  numeric := 0;
  v_cogs   numeric := 0;
  v_over   numeric := coalesce(p_overpay_refund, 0);
  v_cn_no  text;
  v_cn_id  uuid;
  v_rev    text;
  v_orig_dr text;
  v_cr     text;
  v_cogs_acct text;
  v_jid    uuid;
  v_cjid   uuid;
  v_ptype  text;
  r        record;
  v_prev   int;
  v_amt    numeric;
  v_pack   numeric;
  v_units  numeric;
  v_remaining_after int;
  v_all_done boolean;
  v_paid   numeric;
  v_refunded_before numeric;
  v_overpaid numeric;
  v_target uuid;
  c        record;
  v_dispo  text;
begin
  -- who
  if v_uid is null or v_role is null or v_role not in ('Admin','Manager') then
    raise exception 'Only an Admin or Manager can issue a credit note';
  end if;
  if p_reason is null or length(btrim(p_reason)) < 3 then
    raise exception 'A reason is required for a credit note';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Choose at least one item to credit';
  end if;

  -- the invoice (locked, so two credit notes cannot race)
  select * into s from sales where id = p_sale_id for update;
  if not found then raise exception 'Invoice not found'; end if;
  if coalesce(s.is_quotation, false) or s.client_type not in ('RETAIL','WHOLESALE') then
    raise exception 'Credit notes apply to retail and wholesale invoices only';
  end if;

  select coalesce(sum(total), 0) into v_items_total from sale_items where sale_id = s.id;
  if v_items_total <= 0 and coalesce(s.grand_total, 0) > 0 then
    raise exception 'This invoice has no item lines, so it cannot be credited automatically';
  end if;

  -- duplicate item in the request
  if (select count(*) from jsonb_array_elements(p_lines)) <>
     (select count(distinct e->>'sale_item_id') from jsonb_array_elements(p_lines) e) then
    raise exception 'Each item can appear only once on a credit note';
  end if;

  -- validate every line and add up the money + cost
  for r in
    select (e->>'sale_item_id')::uuid as sale_item_id,
           (e->>'quantity')::int      as qty,
           upper(coalesce(nullif(e->>'disposition',''), 'RESTOCK')) as dispo
    from jsonb_array_elements(p_lines) e
  loop
    if r.qty is null or r.qty <= 0 then raise exception 'Quantity must be more than zero'; end if;
    if r.dispo not in ('RESTOCK','DAMAGED') then raise exception 'Unknown stock choice %', r.dispo; end if;
    select * into c from sale_items where id = r.sale_item_id and sale_id = s.id;
    if not found then raise exception 'An item does not belong to this invoice'; end if;
    select coalesce(sum(l.quantity), 0) into v_prev
      from sale_credit_note_lines l join sale_credit_notes n on n.id = l.credit_note_id
      where l.sale_item_id = c.id and n.status = 'POSTED';
    if r.qty > c.quantity - v_prev then
      raise exception 'Cannot credit % of an item: only % left to credit', r.qty, c.quantity - v_prev;
    end if;
    v_pack := case when c.pack_size is null or c.pack_size = 'EACH' then 1
                   else coalesce(nullif(regexp_replace(c.pack_size, '[^0-9]', '', 'g'), '')::numeric, 1) end;
    if v_pack <= 0 then v_pack := 1; end if;
    if v_items_total > 0 then
      v_amt := round(coalesce(s.grand_total,0) * (c.total * r.qty / nullif(c.quantity,0)) / v_items_total, 2);
    else
      v_amt := 0;
    end if;
    v_total := v_total + v_amt;
    if r.dispo = 'RESTOCK' then
      v_cogs := v_cogs + coalesce(c.cost_per_unit, 0) * r.qty * v_pack;
    end if;
  end loop;

  -- is everything on the invoice now credited? then true-up the last rounding
  select not exists (
    select 1 from sale_items i
    where i.quantity - coalesce((select sum(l.quantity) from sale_credit_note_lines l
                                 join sale_credit_notes n on n.id = l.credit_note_id
                                 where l.sale_item_id = i.id and n.status = 'POSTED'), 0)
          - coalesce((select sum((e->>'quantity')::int) from jsonb_array_elements(p_lines) e
                      where (e->>'sale_item_id')::uuid = i.id), 0) > 0
      and i.sale_id = s.id
  ) into v_all_done;
  if v_all_done then
    v_total := coalesce(s.grand_total, 0) - coalesce(s.credited_amount, 0);
  end if;
  if coalesce(s.credited_amount, 0) + v_total > coalesce(s.grand_total, 0) + 0.005 then
    raise exception 'The credit would be more than the invoice total';
  end if;
  v_total := round(v_total, 2);
  v_cogs  := round(v_cogs, 2);

  -- accounts: copy what the original sale posted
  select l.account_code into v_rev
    from journal_entries j join journal_lines l on l.journal_entry_id = j.id
    where j.reference = s.sale_id and j.status <> 'Voided' and l.credit > 0
    order by j.created_at, l.credit desc limit 1;
  select l.account_code into v_orig_dr
    from journal_entries j join journal_lines l on l.journal_entry_id = j.id
    where j.reference = s.sale_id and j.status <> 'Voided' and l.debit > 0
    order by j.created_at, l.debit desc limit 1;
  v_ptype := s.payment ->> 'type';
  if v_rev is null then
    v_rev := case
      when s.client_type = 'WHOLESALE' then case when s.client_sub_type = 'INTERNAL' then '4102' else '4101' end
      when s.client_sub_type = 'NHIMA'  then '4001'
      when s.client_sub_type = 'STAFF'  then '4004'
      when s.client_sub_type = 'ONLINE' then '4003'
      else '4002' end;
  end if;
  if v_orig_dr is null then
    v_orig_dr := case when s.client_sub_type = 'NHIMA' or v_ptype = 'Credit' then '1200'
                      when v_ptype = 'Bank Transfer' then '1121'
                      else '1111' end;
  end if;
  v_cogs_acct := case when s.client_type = 'WHOLESALE' then '5002' else '5001' end;

  -- where the credit goes
  if v_orig_dr = '1200' then
    v_cr := '1200';
    if s.client_sub_type = 'NHIMA' and v_over > 0 then
      raise exception 'NHIMA credit notes reduce the NHIMA receivable; there is no cash refund';
    end if;
    if v_over > 0 then
      if upper(coalesce(p_refund_to,'')) not in ('CASH','BANK') then
        raise exception 'Choose Cash or Bank for the refund';
      end if;
      select coalesce(sum(amount_paid), 0) into v_paid from customer_receipt_invoices
        where sale_id = s.id and coalesce(is_opening_balance, false) = false;
      select coalesce(sum(refund_amount), 0) into v_refunded_before from sale_credit_notes
        where sale_id = s.id and status = 'POSTED';
      v_overpaid := v_paid - (coalesce(s.grand_total,0) - (coalesce(s.credited_amount,0) + v_total)) - v_refunded_before;
      if v_over > v_overpaid + 0.005 then
        raise exception 'The customer has only overpaid by % on this invoice, so that much at most can be refunded', greatest(v_overpaid, 0);
      end if;
    end if;
  else
    v_over := 0;
    case upper(coalesce(p_refund_to,''))
      when 'CASH'    then v_cr := '1111';
      when 'BANK'    then v_cr := '1121';
      when 'ACCOUNT' then
        if s.customer_id is null then raise exception 'This invoice has no customer account, so choose Cash or Bank'; end if;
        v_cr := '1200';
      else raise exception 'Choose how the customer is repaid: Cash, Bank, or credit on their account';
    end case;
  end if;

  -- header
  v_cn_no := 'CN-' || v_year || '-' || lpad(nextval('sale_credit_note_seq')::text, 5, '0');
  insert into sale_credit_notes(credit_note_number, sale_id, sale_number, client_type, client_sub_type, customer_id,
        customer_name, reason, refund_to, total_amount, refund_amount, cogs_reversed, created_by, created_by_role)
  values (v_cn_no, s.id, s.sale_id, s.client_type, s.client_sub_type, s.customer_id,
        coalesce(s.customer_data ->> 'full_name', s.customer_data ->> 'name'), btrim(p_reason),
        case when v_orig_dr = '1200' and v_over = 0 then null else upper(p_refund_to) end,
        v_total, v_over, v_cogs, v_uid, v_role)
  returning id into v_cn_id;

  -- lines + stock
  for r in
    select (e->>'sale_item_id')::uuid as sale_item_id,
           (e->>'quantity')::int      as qty,
           upper(coalesce(nullif(e->>'disposition',''), 'RESTOCK')) as dispo
    from jsonb_array_elements(p_lines) e
  loop
    select * into c from sale_items where id = r.sale_item_id;
    v_pack := case when c.pack_size is null or c.pack_size = 'EACH' then 1
                   else coalesce(nullif(regexp_replace(c.pack_size, '[^0-9]', '', 'g'), '')::numeric, 1) end;
    if v_pack <= 0 then v_pack := 1; end if;
    v_amt := case when v_items_total > 0
                  then round(coalesce(s.grand_total,0) * (c.total * r.qty / nullif(c.quantity,0)) / v_items_total, 2)
                  else 0 end;
    insert into sale_credit_note_lines(credit_note_id, sale_item_id, product_id, batch_id, product_name, pack_size,
           quantity, unit_price, line_amount, cost_per_unit, disposition)
    values (v_cn_id, c.id, c.product_id, c.batch_id,
            (select product_name from products where id = c.product_id), c.pack_size,
            r.qty, c.unit_price, v_amt, c.cost_per_unit, r.dispo);

    if r.dispo = 'RESTOCK' then
      if coalesce((select is_bundle from products where id = c.product_id), false) then
        for v_target, v_units in
          select (select b.id from batches b where b.product_id = bc.component_product_id order by b.expiry_date asc nulls last limit 1),
                 r.qty * bc.qty_per_bundle
          from bundle_components bc where bc.bundle_product_id = c.product_id
        loop
          if v_target is not null then
            update batches set total_qty = total_qty + v_units where id = v_target;
          end if;
        end loop;
      elsif c.batch_id is not null then
        update batches set total_qty = total_qty + (r.qty * v_pack) where id = c.batch_id;
      end if;
    end if;
  end loop;

  -- accounting: sale side
  if v_total > 0 then
    insert into journal_entries(entry_date, reference, description, journal_number, status, created_at)
    values (current_date, v_cn_no,
            'Credit note ' || v_cn_no || ' against invoice ' || s.sale_id || ' - ' || btrim(p_reason),
            v_cn_no, 'Posted', now())
    returning id into v_jid;
    insert into journal_lines(journal_entry_id, account_code, description, debit, credit) values
      (v_jid, v_rev, 'Sales returned - ' || s.sale_id, v_total, 0),
      (v_jid, v_cr,  'Credit note ' || v_cn_no || ' - ' || s.sale_id, 0, v_total);
    if v_over > 0 then
      insert into journal_lines(journal_entry_id, account_code, description, debit, credit) values
        (v_jid, '1200', 'Refund paid to customer - ' || v_cn_no, v_over, 0),
        (v_jid, case when upper(p_refund_to) = 'BANK' then '1121' else '1111' end,
                'Refund paid to customer - ' || v_cn_no, 0, v_over);
    end if;
  end if;

  -- accounting: cost side (only for stock put back on the shelf)
  if v_cogs > 0 then
    insert into journal_entries(entry_date, reference, description, journal_number, status, created_at)
    values (current_date, v_cn_no || '-COGS',
            'Cost reversed on credit note ' || v_cn_no || ' (stock returned) - ' || s.sale_id,
            v_cn_no || '-COGS', 'Posted', now())
    returning id into v_cjid;
    insert into journal_lines(journal_entry_id, account_code, description, debit, credit) values
      (v_cjid, '1400',       'Stock returned - ' || v_cn_no, v_cogs, 0),
      (v_cjid, v_cogs_acct,  'Cost reversed - ' || v_cn_no, 0, v_cogs);
  end if;

  -- the invoice now shows it has been credited
  update sales
     set credited_amount = coalesce(credited_amount, 0) + v_total,
         credit_status   = case when v_all_done then 'FULL' else 'PARTIAL' end,
         remaining_balance = case when coalesce(is_partially_paid, false)
                                  then greatest(0, coalesce(remaining_balance, 0) - v_total)
                                  else remaining_balance end
   where id = s.id;

  insert into sale_edit_audit(sale_id, action, user_id, user_role, details)
  values (s.sale_id, 'credit_note', v_uid, v_role,
          jsonb_build_object('credit_note', v_cn_no, 'amount', v_total, 'cogs', v_cogs, 'refund', v_over,
                             'refund_to', p_refund_to, 'reason', btrim(p_reason), 'full', v_all_done));

  return jsonb_build_object('id', v_cn_id, 'credit_note_number', v_cn_no, 'total', v_total,
                            'cogs', v_cogs, 'refund', v_over, 'full', v_all_done, 'sale_number', s.sale_id);
end
$$;

revoke all on function public.issue_sale_credit_note(uuid, text, jsonb, text, numeric) from public, anon;
grant execute on function public.issue_sale_credit_note(uuid, text, jsonb, text, numeric) to authenticated;

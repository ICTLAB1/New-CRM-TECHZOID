/* ═══════════════════════════════════════════════════════════════════════
   THE MINIMUM SELLING PRICE IS SET FROM WHAT WE PAY, NOT FROM THE LIST
   ═══════════════════════════════════════════════════════════════════════

   Reported: "still showing old non dtp prices" — a line added from the
   price book opened at a rate that owed nothing to the DTP column, on a
   price book that had been carrying DTP since migration 064.

   ── WHAT WAS HAPPENING ───────────────────────────────────────────────

   Every one of these functions worked out the floor the same way:

       min_selling_price(i.reseller_price, min_margin_pct(...))

   i.reseller_price is the figure printed on the DISTRIBUTOR'S LIST. It
   is not what this company pays and never was — 064 added i.dtp for
   that, and taught buying_price() to prefer it. But the floor was left
   on the list price, so the two numbers sitting side by side in the same
   query answered two different questions, and the one that reached the
   salesperson was the wrong one.

   Microsoft 365 Business Basic, annual, on the list loaded at the time:
   list 1,870 x 1.09 = 2,040, which is the figure on the screen in the
   report. The DTP for the same SKU is lower, and a floor worked out from
   it is the number the margin rule was always meant to protect.

   ── WHAT IT IS NOW ───────────────────────────────────────────────────

       min_selling_price(floor_base(i.dtp, i.reseller_price), ...)

   ── WHY coalesce AND NOT buying_price() ──────────────────────────────

   buying_price(dtp, reseller, pct) falls back to reseller MINUS a
   distributor discount when there is no DTP. It is the right answer, and
   it cannot be used here: only price_book_search_costed carries
   p_distributor_pct. The other four functions — the plain search, the
   minimums lookup, the approval request and the trigger that enforces
   the floor — have no such parameter, and the trigger could not take one
   if it wanted to.

   Reaching for buying_price() in the one function that can call it would
   give the SAME SKU TWO DIFFERENT FLOORS depending on whether the person
   looking at it may see cost. A quotation that passes the trigger but
   fails the picker's own minimum, or the reverse, is a worse bug than
   the one being fixed. So: one rule, in one function, used by all five.

   Where a month's list carried no DTP column, floor_base falls back to
   the reseller price and the floor is EXACTLY WHAT IT IS TODAY. Nothing
   regresses on older lists; the floor only moves where there is real
   cost data to move it to.

   ── THE CONSEQUENCE, STATED PLAINLY ──────────────────────────────────

   DTP is below the list price, so most floors FALL. A salesperson can
   now quote lower before the discount-approval gate stops them. That is
   the intended effect — the gate is meant to protect the margin over
   what we pay — but it does loosen a money control, and it was agreed
   before this was written.

   Re-runnable: create or replace throughout, no data touched.
   ═══════════════════════════════════════════════════════════════════ */

/**
 * The figure a minimum selling price is worked out from.
 *
 * What we pay when the list states it, and the list price otherwise.
 * ONE DEFINITION, so the floor cannot differ between the screen that
 * shows it and the trigger that enforces it.
 *
 * Not callable by a browser, for the same reason min_selling_price is
 * not: cost is Admin's to see. The functions below are SECURITY DEFINER
 * and call it as their owner.
 */
create or replace function public.floor_base(p_dtp numeric, p_reseller numeric)
returns numeric language sql immutable as $$
  select coalesce(p_dtp, p_reseller)
$$;

revoke execute on function public.floor_base(numeric, numeric) from public, authenticated, anon;


/* ── price_book_search — from 063_price_book_variants.sql ── */

create or replace function public.price_book_search(
  p_company uuid,
  p_query text,
  p_oem text,
  p_limit int,
  p_term text default null,
  p_billing text default null,
  p_segment text default null
) returns table (
  item_id uuid,
  oem text,
  sku text,
  product_name text,
  category text,
  licence_type text,
  billing_plan text,
  unit text,
  currency text,
  min_price numeric,
  period text
) language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if not public.is_member(p_company) then raise exception 'not a member of that company'; end if;

  return query
    select i.id,
           l.oem,
           i.sku,
           i.product_name,
           i.category,
           i.licence_type,
           i.billing_plan,
           i.unit,
           i.currency,
           public.min_selling_price(
             public.floor_base(i.dtp, i.reseller_price),
             public.min_margin_pct(i.company_id, l.oem, i.category, i.sku)
           ) as min_price,
           to_char(make_date(l.period_year, l.period_month, 1), 'YYYY-MM') as period
      from public.price_list_items i
      join public.price_lists l on l.id = i.price_list_id
     where i.company_id = p_company
       and l.status = 'active'
       and (p_oem is null or lower(l.oem) = lower(p_oem))
       /* Null is "any". An empty string is the same thing arriving from a
          <select> whose first option is "All", and must not be read as
          "rows whose term is the empty string" — which is no rows. */
       and (coalesce(btrim(p_term), '') = '' or lower(i.licence_type) = lower(btrim(p_term)))
       and (coalesce(btrim(p_billing), '') = '' or lower(i.billing_plan) = lower(btrim(p_billing)))
       and (coalesce(btrim(p_segment), '') = '' or lower(i.category) = lower(btrim(p_segment)))
       and (
         p_query is null or btrim(p_query) = ''
         or i.sku ilike '%' || p_query || '%'
         or i.product_name ilike '%' || p_query || '%'
       )
     order by i.product_name, i.licence_type, i.billing_plan
     limit greatest(1, least(coalesce(p_limit, 50), 200));
end $$;

/* ── price_book_search_costed — from 064_price_book_dtp.sql ── */

create or replace function public.price_book_search_costed(
  p_company uuid,
  p_query text,
  p_oem text,
  p_limit int,
  p_distributor_pct numeric,
  p_term text default null,
  p_billing text default null,
  p_segment text default null
) returns table (
  item_id uuid,
  oem text,
  sku text,
  product_name text,
  category text,
  licence_type text,
  billing_plan text,
  unit text,
  currency text,
  reseller_price numeric,
  dtp numeric,
  buying_price numeric,
  min_margin_pct numeric,
  min_price numeric,
  period text
) language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if not public.is_privileged_in(p_company) then
    raise exception 'cost prices are for Admin and Manager only';
  end if;

  return query
    select i.id,
           l.oem,
           i.sku,
           i.product_name,
           i.category,
           i.licence_type,
           i.billing_plan,
           i.unit,
           i.currency,
           i.reseller_price,
           i.dtp,
           public.buying_price(i.dtp, i.reseller_price, p_distributor_pct) as buying_price,
           public.min_margin_pct(i.company_id, l.oem, i.category, i.sku) as min_margin_pct,
           public.min_selling_price(
             public.floor_base(i.dtp, i.reseller_price),
             public.min_margin_pct(i.company_id, l.oem, i.category, i.sku)
           ) as min_price,
           to_char(make_date(l.period_year, l.period_month, 1), 'YYYY-MM') as period
      from public.price_list_items i
      join public.price_lists l on l.id = i.price_list_id
     where i.company_id = p_company
       and l.status = 'active'
       and (p_oem is null or lower(l.oem) = lower(p_oem))
       and (coalesce(btrim(p_term), '') = '' or lower(i.licence_type) = lower(btrim(p_term)))
       and (coalesce(btrim(p_billing), '') = '' or lower(i.billing_plan) = lower(btrim(p_billing)))
       and (coalesce(btrim(p_segment), '') = '' or lower(i.category) = lower(btrim(p_segment)))
       and (
         p_query is null or btrim(p_query) = ''
         or i.sku ilike '%' || p_query || '%'
         or i.product_name ilike '%' || p_query || '%'
       )
     order by i.product_name, i.licence_type, i.billing_plan
     limit greatest(1, least(coalesce(p_limit, 50), 200));
end $$;

/* ── price_book_minimums — from 056_price_book.sql ── */

create or replace function public.price_book_minimums(p_company uuid, p_item_ids uuid[])
returns table (item_id uuid, sku text, min_price numeric, currency text, period text)
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if not public.is_member(p_company) then raise exception 'not a member of that company'; end if;

  return query
    select i.id, i.sku,
           public.min_selling_price(
             public.floor_base(i.dtp, i.reseller_price),
             public.min_margin_pct(i.company_id, l.oem, i.category, i.sku)
           ),
           i.currency,
           to_char(make_date(l.period_year, l.period_month, 1), 'YYYY-MM')
      from public.price_list_items i
      join public.price_lists l on l.id = i.price_list_id
     where i.company_id = p_company
       and i.id = any(coalesce(p_item_ids, '{}'::uuid[]));
end $$;

/* ── request_discount_approval — from 056_price_book.sql ── */

create or replace function public.request_discount_approval(
  p_company uuid,
  p_quote_id text,
  p_quote_number text,
  p_reason text,
  p_note text,
  p_lines jsonb
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_lines jsonb;
  v_count int;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if not public.is_member(p_company) then raise exception 'not a member of that company'; end if;
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'say why the discount is needed';
  end if;

  /* The floor, from the price book, per line. */
  with asked as (
    select r->>'lineId'                        as line_id,
           nullif(r->>'itemId', '')::uuid      as item_id,
           coalesce((r->>'qty')::numeric, 1)   as qty,
           round((r->>'requestedPrice')::numeric, 2) as requested
      from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) as r
  ),
  priced as (
    select a.line_id, a.item_id, a.qty, a.requested,
           i.sku, i.product_name,
           public.min_selling_price(
             public.floor_base(i.dtp, i.reseller_price),
             public.min_margin_pct(i.company_id, l.oem, i.category, i.sku)) as min_price
      from asked a
      join public.price_list_items i on i.id = a.item_id
      join public.price_lists l on l.id = i.price_list_id
     where i.company_id = p_company and l.status = 'active'
  )
  select jsonb_agg(jsonb_build_object(
           'lineId', line_id, 'itemId', item_id, 'sku', sku, 'productName', product_name,
           'qty', qty, 'minPrice', min_price, 'requestedPrice', requested)
         order by line_id)
    into v_lines
    from priced
   where requested < min_price - 0.005;

  if v_lines is null or jsonb_array_length(v_lines) = 0 then
    raise exception 'none of those lines is below its minimum selling price';
  end if;

  insert into public.discount_approvals(
    company_id, quote_id, quote_number, requested_by, reason, note, state, lines)
  values (p_company, p_quote_id, nullif(btrim(coalesce(p_quote_number, '')), ''),
          auth.uid(), btrim(p_reason), nullif(btrim(coalesce(p_note, '')), ''), 'pending', v_lines)
  returning id into v_id;

  insert into public.approval_audit_log(company_id, approval_id, quote_id, line_id, action, actor, old_price, new_price, detail)
  select p_company, v_id, p_quote_id, r->>'lineId', 'requested', auth.uid(),
         (r->>'minPrice')::numeric, (r->>'requestedPrice')::numeric,
         jsonb_build_object('sku', r->>'sku', 'reason', btrim(p_reason))
    from jsonb_array_elements(v_lines) as r;

  select jsonb_array_length(v_lines) into v_count;
  return v_id;
end $$;

/* ── enforce_discount_approval — from 075_discount_floor_net.sql ── */

create or replace function public.enforce_discount_approval()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_old text := coalesce(OLD.data->>'status', '');
  v_new text := coalesce(NEW.data->>'status', '');
  v_bad record;
begin
  if v_new = v_old then return NEW; end if;
  if v_new not in ('Sent', 'Accepted', 'Paid') then return NEW; end if;
  if auth.role() = 'service_role' then return NEW; end if;
  if jsonb_typeof(NEW.data->'items') <> 'array' then return NEW; end if;

  with raw as (
    select it->>'id'                                           as id,
           coalesce(it->>'sku', '')                            as sku,
           nullif(it->>'priceBookItemId', '')::uuid            as book_item,
           greatest(coalesce(nullif(it->>'qty', '')::numeric, 1), 0)   as qty,
           greatest(coalesce(nullif(it->>'rate', '')::numeric, 0), 0)  as rate,
           /* A Disc % outside 0-100 is not a discount; clamped rather than
              trusted, so a negative one cannot lift a line over its floor. */
           least(greatest(coalesce(nullif(it->>'disc', '')::numeric, 0), 0), 100) as disc
      from jsonb_array_elements(NEW.data->'items') as it
  ),
  priced as (
    select *,
           rate * (1 - disc / 100.0)             as unit_after_line,
           qty * rate * (1 - disc / 100.0)       as line_value
      from raw
  ),
  book as (select coalesce(sum(line_value), 0) as subtotal from priced),
  doc as (
    select least(
             greatest(
               case
                 when coalesce(NEW.data->>'overallDiscType', '') = 'percent'
                   then (select subtotal from book)
                        * coalesce(nullif(NEW.data->>'overallDisc', '')::numeric, 0) / 100.0
                 else coalesce(nullif(NEW.data->>'overallDisc', '')::numeric, 0)
               end, 0),
             (select subtotal from book)
           ) as overall
  ),
  net as (
    select p.id, p.sku, p.book_item, p.qty,
           greatest(
             p.unit_after_line
             - case
                 when p.qty > 0 and (select subtotal from book) > 0
                   then (select overall from doc) * (p.line_value / (select subtotal from book)) / p.qty
                 else 0
               end,
             0) as net_unit
      from priced p
  )
  select line.id as line_id, line.sku, line.net_unit as rate, line.min_price
    into v_bad
    from (
      select n.id, n.sku, round(n.net_unit, 2) as net_unit,
             public.min_selling_price(
               public.floor_base(i.dtp, i.reseller_price),
               public.min_margin_pct(i.company_id, l.oem, i.category, i.sku)) as min_price
        from net n
        join public.price_list_items i on i.id = n.book_item
        join public.price_lists l on l.id = i.price_list_id
       where l.status = 'active'
         and i.company_id = NEW.company_id
    ) as line
   where line.net_unit < line.min_price - 0.005
     /* ...and no approval that covers this line at this price. The
        approved price is a floor of its own: quoting at or above what was
        approved is allowed, below it is a fresh ask. */
     and not exists (
       select 1
         from public.discount_approvals a,
              jsonb_array_elements(coalesce(a.approved_lines, '[]'::jsonb)) as c
        where a.quote_id = NEW.id
          and a.state = 'approved'
          and c->>'lineId' = line.id
          and line.net_unit >= (c->>'approvedPrice')::numeric - 0.005
     )
   limit 1;

  if found then
    raise exception
      'Line % (%) works out at % after discount, against a minimum of %. An Admin has to approve that discount before this quotation can be sent.',
      v_bad.line_id, v_bad.sku, v_bad.rate, v_bad.min_price
      using errcode = 'check_violation';
  end if;

  return NEW;
end $$;

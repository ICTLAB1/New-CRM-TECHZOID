/* ─────────────────────────────────────────────────────────────────────
   THE DISCOUNT FLOOR WAS MEASURING THE WRONG NUMBER.

   056 locked a quotation from being sent when a price-book line sat below
   its minimum selling price, and compared the line's `rate` — the figure
   typed in the Rate column — against that floor.

   `rate` is the price BEFORE any discount. Two things come off it
   afterwards and neither was counted:

     - the line's own Disc %, right there in the next column;
     - a document-wide discount, applied to the whole quotation.

   So the lock could be walked straight around, without anybody setting
   out to do it: put the list price in the Rate column, type 25 in the
   Disc column, and the quotation sends a quarter below its floor with no
   approval and no warning. A document-wide discount did it to every line
   at once. The control has been in place since 056 and has never applied
   to the number anyone actually pays.

   This replaces the check with the NET unit price: rate less its own
   discount, less its share of any document-wide discount.

   ── WHAT IS DELIBERATELY APPROXIMATE ───────────────────────────────

   The document-wide discount is apportioned here pro rata by line value.
   The browser's arithmetic (src/domain/tax/compute.ts) does the same, and
   then gives the last line whatever rounding is left over and clamps a
   share that would exceed its line. Both differences are sub-paisa, and
   both make this check very slightly MORE generous than the document —
   so this never refuses a quotation the editor said was fine. It is a
   floor check, not a second totals engine: there is one of those and it
   is not in SQL.

   ── WHAT IS UNCHANGED ──────────────────────────────────────────────

   Everything else about the rule. It fires only on the way to Sent,
   Accepted or Paid; only lines that came from an active price list have a
   floor at all; service_role passes; an approval at or above its approved
   price still covers the line.
   ───────────────────────────────────────────────────────────────────── */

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
               i.reseller_price,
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

drop trigger if exists trg_enforce_discount_approval on public.quotes;
create trigger trg_enforce_discount_approval
  before update on public.quotes
  for each row execute function public.enforce_discount_approval();

-- The purchase orders that were already out when approval was introduced.
--
-- SCHEMA CHANGE: adds one small table and two functions. Nothing is
-- dropped and no data is deleted. Safe to re-run.
--
-- ── WHY ANYTHING IS NEEDED ───────────────────────────────────────────
--
-- 077 made every purchase order unapproved, because the only safe
-- reading of "I cannot tell whether this was authorised" is "it was
-- not". That is right for an order nobody has acted on and wrong for one
-- the supplier delivered against three months ago: the record now says
-- unapproved about a thing that demonstrably happened, and the PDF of it
-- prints NOT APPROVED across its face.
--
-- Asked for: "authorise the old purchase orders."
--
-- ── WHAT THIS IS NOT ─────────────────────────────────────────────────
--
-- It is not a bulk approve button. Three things keep it from becoming
-- one:
--
--   1. A CUT-OFF, fixed at the moment this migration runs and never
--      moved. An order raised a minute afterwards is outside it for
--      ever, so the sweep cannot be used again on anything new. Run it
--      twice and the second run finds nothing.
--   2. ONLY ORDERS THAT WENT OUT. Issued, Acknowledged, Partially
--      Received, Received, Sent. A draft from before the cut-off is
--      still a draft nobody committed to, and it goes through the
--      ordinary approval like anything else. A cancelled order is not
--      authorised either: there is nothing left to issue.
--   3. IT SAYS WHAT IT IS. Every row written here carries a note saying
--      it was authorised under a standing instruction when approval was
--      introduced, and was not reviewed one by one, and the log records
--      the action as `grandfathered` rather than `approved`. The whole
--      point of 077 is that "who authorised this" has a true answer;
--      writing a fabricated individual decision onto two hundred orders
--      to make a screen look tidy would destroy exactly that.
--
-- It runs as the Admin who presses it, so the name on the record is a
-- real person who really gave the instruction — not a name this
-- migration guessed at from the company's member list.

create table if not exists public.po_approval_grandfather (
  /* One row, for ever. */
  only_row boolean primary key default true check (only_row),
  cutoff timestamptz not null default now(),
  created_at timestamptz not null default now()
);

/* Seeded once. A re-run must NOT move the cut-off forward, or every
   order raised since the first run would fall inside it — which is the
   one way this could turn into the bulk approve button it is not. */
insert into public.po_approval_grandfather(only_row) values (true)
  on conflict (only_row) do nothing;

alter table public.po_approval_grandfather enable row level security;
do $$
begin
  execute 'drop policy if exists po_grandfather_select on public.po_approval_grandfather';
  execute 'create policy po_grandfather_select on public.po_approval_grandfather
    for select using (auth.role() = ''authenticated'')';
end $$;
revoke insert, update, delete on public.po_approval_grandfather from authenticated;

/* The statuses that mean the order left the building. */
create or replace function public.po_was_issued(p_status text)
returns boolean language sql immutable as $$
  select coalesce(btrim(p_status), '') in
    ('Sent', 'Issued', 'Acknowledged', 'Partially Received', 'Received')
$$;

/** How many of this company's orders the sweep would take. */
create or replace function public.legacy_po_count()
returns integer language sql stable security definer set search_path = public as $$
  select count(*)::int
    from public.purchase_orders p
    cross join public.po_approval_grandfather g
   where p.approval_state = 'draft'
     and p.created_at < g.cutoff
     and public.po_was_issued(p.data->>'status')
     and public.is_admin_in(p.company_id)
$$;

/**
 * Authorise them, as the Admin pressing the button.
 *
 * Returns how many were taken. Zero is the ordinary answer on every run
 * after the first, and is not an error.
 */
create or replace function public.grandfather_po_approvals()
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_cutoff timestamptz;
  v_name text;
  v_done int := 0;
  v_appr uuid;
  v_po record;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;

  select cutoff into v_cutoff from public.po_approval_grandfather limit 1;
  if v_cutoff is null then raise exception 'no cut-off recorded'; end if;

  select name into v_name from public.profiles where id = auth.uid();

  for v_po in
    select p.* from public.purchase_orders p
     where p.approval_state = 'draft'
       and p.created_at < v_cutoff
       and public.po_was_issued(p.data->>'status')
       /* THE ROLE IS CHECKED PER COMPANY, not once for the caller. A
          person who is an Admin of one company and a salesperson in
          another must not sweep the second one's orders from inside the
          first one's screen. */
       and public.is_admin_in(p.company_id)
  loop
    insert into public.purchase_order_approvals(
      company_id, po_id, po_number, requested_by, request_note, fingerprint, state,
      decided_by, decided_at, decision_note)
    values (
      v_po.company_id, v_po.id, nullif(btrim(coalesce(v_po.data->>'number', '')), ''),
      auth.uid(),
      'Raised before purchase orders needed approval.',
      public.po_fingerprint(v_po.data), 'approved',
      auth.uid(), now(),
      'Authorised under a standing instruction when approval was introduced. '
      || 'This order had already been issued to the supplier; it was not reviewed individually.')
    returning id into v_appr;

    perform set_config('techzoid.po_approval', 'on', true);
    update public.purchase_orders
       set approval_state = 'approved',
           approved_by = auth.uid(),
           approved_at = now(),
           approval_ref = public.po_approval_ref(v_appr),
           approved_by_name = v_name,
           approved_fingerprint = public.po_fingerprint(v_po.data),
           updated_at = now()
     where id = v_po.id;
    perform set_config('techzoid.po_approval', 'off', true);

    /* `grandfathered`, never `approved`. Six months from now the
       difference between "an Admin read this order and said yes" and
       "this was swept up when the control was switched on" is the whole
       value of the log. */
    insert into public.purchase_order_approval_log(
      company_id, approval_id, po_id, po_number, action, actor, actor_name, note, fingerprint)
    values (v_po.company_id, v_appr, v_po.id, v_po.data->>'number', 'grandfathered',
            auth.uid(), v_name,
            'Already issued before approval existed; authorised in bulk, not reviewed individually.',
            public.po_fingerprint(v_po.data));

    v_done := v_done + 1;
  end loop;

  return v_done;
end $$;

grant execute on function public.legacy_po_count() to authenticated;
grant execute on function public.grandfather_po_approvals() to authenticated;
grant execute on function public.po_was_issued(text) to authenticated;

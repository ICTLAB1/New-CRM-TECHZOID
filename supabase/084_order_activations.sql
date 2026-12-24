/* ─────────────────────────────────────────────────────────────────────
   The activation keys we hand over, kept so they can be handed over again.

   WHY KEEP THEM AT ALL. A customer who loses a licence key asks us for it,
   and until now the only answer was to go back to the distributor and ask
   them to re-issue — which costs a day and sometimes a key. The business
   decision was made deliberately, with the alternatives on the table: the
   CRM keeps the key.

   WHAT THAT COSTS, AND WHAT IS DONE ABOUT IT. An activation key is a
   bearer credential. Whoever reads it can redeem it, once, and the
   customer who paid for it then cannot. So it is treated here the way
   cost prices are treated in the price book — see the long note in
   064_price_book_dtp.sql — and for the same reason: the damage is done
   silently and is not reversible.

     · The table is closed to Sales by row-level security. A salesperson
       cannot read it through the API, with or without a hand-written
       query, whether or not they own the customer.
     · There is NO function that returns a key to an unprivileged caller,
       and there must never be. The return type is the door.
     · The customer timeline does NOT carry the key. It carries
       maskKey() — the last four characters — which is enough to tell two
       keys apart in a dispute and useless to anybody who reads it. That
       split is the whole point: activities are readable by Sales, this
       table is not, and a note holding the real key would hand it back
       through the door this migration closes.
     · The key is written once, when the mail goes out, and never updated.
       A key that needs correcting is a new row; the old one stays, because
       "which key did we actually send that customer in March" is exactly
       the question this table exists to answer.

   WHAT IS NOT HERE. No delete policy for the person who sent it. Removing
   the record of a credential that has already left the building does not
   un-send it, it only removes our ability to answer for it. An Admin can
   clear a test row; nobody else removes anything.
   ───────────────────────────────────────────────────────────────────── */

create table if not exists public.order_activations (
  id text primary key,
  owner_id uuid not null default auth.uid(),
  company_id uuid not null default public.default_company_id()
    references public.companies(id) on delete cascade,

  /* Who it went to. Loose like activities.subject_id: a key can hang off a
     customer today and an order record tomorrow without a new column. */
  customer_id text not null,

  /* Our own reference for the order, as printed in the email. */
  order_ref text not null default '',

  /* What the key unlocks, in the customer's language. */
  product text not null default '',

  /* The credential. Closed by RLS below; never returned by any function. */
  activation_key text not null check (btrim(activation_key) <> ''),

  /* Where it went, so a dispute can be answered without guessing. */
  sent_to text not null default '',
  sent_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists order_activations_customer_idx
  on public.order_activations (company_id, customer_id, sent_at desc);

alter table public.order_activations enable row level security;

/* ── who may read a key ───────────────────────────────────────────────
   Admin and Manager only. Note what is NOT in this policy: the usual
   "or owner_id = auth.uid()" that every other table in this schema
   carries. A salesperson who sent the key still may not read it back.

   That is not distrust of the sender. It is that "the person who sent it"
   is the easiest thing in this system for a compromised or borrowed
   session to look like, and a credential store whose contents can be
   read by whoever most recently touched the record is not a credential
   store. The sender has the key in their sent mail if they need it. */
drop policy if exists "order_activations_select" on public.order_activations;
create policy "order_activations_select" on public.order_activations for select
  to authenticated
  using (public.is_member(company_id) and public.is_privileged_in(company_id));

/* Anybody who may email the customer may record what they sent. Writing
   is not reading: this lets a salesperson's send be logged without
   letting them read back the column afterwards. */
drop policy if exists "order_activations_insert" on public.order_activations;
create policy "order_activations_insert" on public.order_activations for insert
  to authenticated
  with check (public.is_member(company_id) and owner_id = auth.uid());

/* No update policy at all. A key is a fact about something that already
   happened; editing it rewrites history we may be asked to produce. */

drop policy if exists "order_activations_delete" on public.order_activations;
create policy "order_activations_delete" on public.order_activations for delete
  to authenticated
  using (public.is_privileged_in(company_id));

/* UPDATE IS NOT GRANTED, not merely unpoliced. A missing policy already
   refuses the write, but leaving the privilege in place says the omission
   was an oversight; withholding it says the table is append-only on
   purpose. */
grant select, insert, delete on public.order_activations to authenticated;

/* ── what Sales may see ───────────────────────────────────────────────
   The counts and the masked tails, so the account panel can say "3 keys
   sent, ••••QRJW among them" without the keys crossing the line. The
   masking happens HERE rather than in the browser, so the real key never
   travels to a client that is not allowed it.

   right() on a short key would leak most of it, so anything under five
   characters masks to nothing at all. */
create or replace function public.activation_summary(p_customer text)
returns table (
  id text,
  order_ref text,
  product text,
  key_tail text,
  sent_to text,
  sent_at timestamptz
) language plpgsql stable security definer set search_path = public as $$
declare
  v_company uuid := public.default_company_id();
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if not public.is_member(v_company) then
    raise exception 'not a member of this company';
  end if;

  return query
    select a.id,
           a.order_ref,
           a.product,
           case when length(btrim(a.activation_key)) <= 4
                then '••••'
                else '••••' || right(btrim(a.activation_key), 4)
           end as key_tail,
           a.sent_to,
           a.sent_at
      from public.order_activations a
     where a.company_id = v_company
       and a.customer_id = p_customer
     order by a.sent_at desc;
end;
$$;

revoke execute on function public.activation_summary(text) from public, anon;
grant execute on function public.activation_summary(text) to authenticated;

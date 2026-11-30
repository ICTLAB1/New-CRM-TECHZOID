/*
 * Asking a customer for a review, and remembering that we asked.
 *
 * WHAT THIS TABLE IS FOR, and it is not a log for its own sake. A review
 * request is a favour asked of somebody who already paid us. Asking twice
 * is not twice as effective; it is the point at which a pleasant note
 * becomes pestering, and the customer who would have written something
 * kind writes nothing. Nobody can hold six months of "did we already ask
 * Northwind?" in their head, and two salespeople working the same account
 * certainly cannot hold it between them. The table is what they ask
 * instead.
 *
 * THE ROW IS CLAIMED BEFORE THE MESSAGE GOES, exactly as payment_receipts
 * works: inserted as `sending`, then moved to `sent` or `failed`. A send
 * that dies halfway — the tab closed, the token expired mid-flight —
 * leaves a row saying so rather than leaving no trace of a message the
 * customer may well have received. For a feature whose whole job is to
 * avoid asking twice, an attempt that vanishes is the one failure that
 * matters, and counting a `sending` row against the ninety days errs
 * towards the customer's peace and away from ours.
 *
 * WHO MAY WRITE IT. Any member of the company may send a request, which is
 * what the business asked for: Sales and Admin both. `sent_by =
 * auth.uid()` is enforced in the policy rather than trusted from the
 * browser, so nobody can file a request under a colleague's name — the
 * screen puts "requested by" in front of the whole team and a name there
 * has to mean something.
 *
 * WHAT THIS DOES NOT PROVE. The browser writes this row, so a page that
 * wanted to could mark a customer asked without sending anything. That
 * would suppress a future nudge and nothing worse, which is why it is not
 * worth the round trip of a server-side claim; payment_receipts is written
 * by the server because a forged row there would tell somebody a customer
 * had been thanked for money. Said plainly here rather than implied.
 *
 * Idempotent: safe to run twice.
 */

create table if not exists public.feedback_requests (
  id text primary key,
  company_id uuid not null references public.companies(id) on delete cascade,
  /* customers.id is text in this schema, not a uuid. No foreign key: a
     customer deleted after a request was sent should not take the record
     of that request with them — "we asked them in March" stays true. */
  customer_id text not null,
  contact_email text not null,
  sent_by uuid not null references public.profiles(id),
  sent_at timestamptz not null default now(),
  /* What the message said we supported them with. Kept because the
     template lets the sender change it, so the log should say what the
     customer was actually told rather than what the default would be. */
  product text not null default '',
  /* sending | sent | failed */
  status text not null default 'sending',
  error text
);

/* The question this table exists to answer is "when did anyone last ask
   THIS customer", asked once per row on the Customers list. */
create index if not exists feedback_requests_customer_idx
  on public.feedback_requests (customer_id, sent_at desc);
create index if not exists feedback_requests_company_idx
  on public.feedback_requests (company_id, sent_at desc);

alter table public.feedback_requests enable row level security;

do $$
begin
  /* READ: anyone in the company. The badge has to appear for whoever is
     looking at the customer, not only for the person who sent it —
     otherwise the second salesperson sees no warning and asks again,
     which is the whole thing this is here to stop. */
  execute 'drop policy if exists feedback_requests_select on public.feedback_requests';
  execute 'create policy feedback_requests_select on public.feedback_requests for select
    using (public.is_member(company_id))';

  /* WRITE: in your own name, in your own company. */
  execute 'drop policy if exists feedback_requests_insert on public.feedback_requests';
  execute 'create policy feedback_requests_insert on public.feedback_requests for insert
    with check (public.is_member(company_id) and sent_by = auth.uid())';

  /* UPDATE is how `sending` becomes `sent` or `failed`, so it is limited
     to the row''s own sender and cannot be used to rewrite somebody
     else''s history. */
  execute 'drop policy if exists feedback_requests_update on public.feedback_requests';
  execute 'create policy feedback_requests_update on public.feedback_requests for update
    using (public.is_member(company_id) and sent_by = auth.uid())
    with check (public.is_member(company_id) and sent_by = auth.uid())';
end $$;

/* REVOKE FIRST, THEN GRANT, and the order is the whole point.
   000_bootstrap.sql carries `alter default privileges in schema public
   grant all on tables to anon, authenticated, service_role`, reproducing
   what Supabase does, so a table arrives with every privilege already
   handed to both roles. Listing three of them in a GRANT adds nothing and
   takes nothing away: the delete this table must never allow was there
   from the moment it was created. 066's proof asked `has_table_privilege`
   and said so.

   No DELETE policy and no delete privilege, deliberately. "We already
   asked this customer" is not something a sender should be able to take
   back in order to get another go. */
revoke all on public.feedback_requests from public, anon, authenticated;
grant select, insert, update on public.feedback_requests to authenticated;

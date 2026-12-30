/* ─────────────────────────────────────────────────────────────────────
   DELETING IS AN ADMIN POWER. And so is seeing what we pay.

   ASKED FOR: "admin only can delete", answering "No delete options
   anywhere either" — raised on the Vendor invoices screen, where a filed
   vendor invoice could not be removed at all.

   The missing button was only half the problem. The schema had grown
   FOUR different answers to "who may delete this", none of them Admin:

     owner_id = auth.uid() or is_privileged_in(company_id)
        — the creator, OR any Admin or Manager.
        customers, quotes, proformas, orders, challans, invoices,
        purchase_orders, subscriptions, follow_ups, deals, contacts,
        activities, tasks, automation_rules, payment_bills

     is_privileged_in(company_id)
        — any Admin or MANAGER, which is what is_privileged_in means
        (033_companies: role in ('Admin','Manager')).
        purchase_bills, vendors, requisitions, receipt_vouchers,
        order_activations, company_profiles, leads, catalog_costs

     may_manage_customer(...)     — portal and onboarding plumbing
     is_admin() / is_admin_in()   — broadcasts and the price book only

   So before this file, a Manager could delete a filed vendor invoice, a
   receipt voucher, a tax invoice or a customer, and the person who
   raised a document could delete it outright. That is not what was
   asked for, and on the accounting records it is not something that
   should be reachable by four different routes.

   ── ONE RULE ─────────────────────────────────────────────────────────

   Every business record below now deletes on is_admin_in(company_id),
   which 056_price_book already defines as exactly role = 'Admin'. One
   definition, reused, rather than a fifth one written here that can
   drift from the other four.

   is_member() is kept alongside it. is_admin_in() already implies
   membership, but the pair is what every other policy in the schema
   reads like, and a policy that looks different invites a reader to
   wonder what it means differently.

   ── CANCEL IS STILL THE ORDINARY ROUTE ───────────────────────────────

   This is deliberately a NARROW power, not a convenient one. A bill
   entered wrongly is CANCELLED — it keeps its number, its trail and its
   place in the audit — and cancelling is still open to the people it
   always was. Deleting is for a test row or a genuine mistake that
   should never have existed, and after it there is nothing left to
   explain the gap. That is the reason it belongs to one role.

   ── WHAT IS DELIBERATELY NOT HERE ────────────────────────────────────

   attachments. Removing a file you have just attached to your own draft
   is correcting a slip, several times a week, and routing that through
   an Admin would make the common case worse to no end. The attachment
   row is also not the accounting record — the document it hangs off is,
   and that one is covered above.

   ms_mail_accounts. Disconnecting your own mailbox is not deleting a
   company record; it is the user's own connection to their own inbox.

   portal_tokens, tenant_onboarding, customer_tenants. Gated by
   may_manage_customer(), which is about who may act for that customer
   at all. Changing those would change who can run the onboarding, not
   who can delete a record.

   ── RE-RUNNABLE ──────────────────────────────────────────────────────

   infra/migrate.sh applies every supabase/NNN_*.sql on every deploy, so
   this runs again on each one. Every policy is dropped before it is
   created, and each table is guarded by to_regclass so that a table
   which does not exist in some environment is skipped rather than
   failing the deploy for everything after it.
   ───────────────────────────────────────────────────────────────────── */

do $$
declare t text;
begin
  foreach t in array array[
    /* Selling side: the documents and the ledger. */
    'customers', 'quotes', 'proformas', 'orders', 'challans', 'invoices',
    'subscriptions', 'follow_ups', 'payment_bills', 'receipt_vouchers',
    /* Buying side, where this was reported. */
    'purchase_orders', 'purchase_bills', 'vendors', 'requisitions',
    /* The CRM objects, and the rest. */
    'deals', 'contacts', 'activities', 'tasks', 'automation_rules',
    'leads', 'order_activations', 'company_profiles'
  ] loop
    /* A table absent from this environment is skipped, not fatal. */
    continue when to_regclass('public.' || t) is null;

    execute format('drop policy if exists %I on public.%I', t || '_delete', t);
    execute format($f$
      create policy %2$I on public.%1$I for delete
        to authenticated
        using (public.is_member(company_id) and public.is_admin_in(company_id))
    $f$, t, t || '_delete');
  end loop;
end $$;

/* ─────────────────────────────────────────────────────────────────────
   WHAT WE PAY IS ADMIN-ONLY TOO.

   DECIDED EARLIER, and not carried through: cost and profit are visible
   to Admin alone — "only admin can enter the cost per item before GST.
   And only admin can see the profit or cost, no one else".

   058_catalog_costs put every command on is_privileged_in(), which is
   Admin OR MANAGER, with a comment explaining that it matched the price
   book. The price book's own table (056, line 285) is on is_admin_in().
   So the two definitions that comment set out to keep together had
   already drifted apart, and the looser one was guarding the buying
   price of every product.

   A Manager who could read catalog_costs could read the margin on every
   deal in the company. That is the thing that was explicitly not to be
   visible, so it is closed here on every command, not only on delete.
   ───────────────────────────────────────────────────────────────────── */

do $$
begin
  if to_regclass('public.catalog_costs') is null then return; end if;

  execute 'drop policy if exists catalog_costs_select on public.catalog_costs';
  execute 'create policy catalog_costs_select on public.catalog_costs for select
    to authenticated
    using (public.is_admin_in(company_id))';

  execute 'drop policy if exists catalog_costs_insert on public.catalog_costs';
  execute 'create policy catalog_costs_insert on public.catalog_costs for insert
    to authenticated
    with check (public.is_admin_in(company_id))';

  execute 'drop policy if exists catalog_costs_update on public.catalog_costs';
  execute 'create policy catalog_costs_update on public.catalog_costs for update
    to authenticated
    using (public.is_admin_in(company_id))
    with check (public.is_admin_in(company_id))';

  execute 'drop policy if exists catalog_costs_delete on public.catalog_costs';
  execute 'create policy catalog_costs_delete on public.catalog_costs for delete
    to authenticated
    using (public.is_admin_in(company_id))';
end $$;

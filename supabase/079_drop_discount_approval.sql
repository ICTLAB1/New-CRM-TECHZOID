/* ─────────────────────────────────────────────────────────────────────
   THE DISCOUNT FLOOR STOPS BLOCKING ANYTHING.

   056 locked a quotation from being marked Sent, Accepted or Paid while
   any price-book line sat below its minimum selling price, and 075 fixed
   that rule to measure the price actually charged rather than the rate
   typed in the Rate column. An Admin cleared such a quotation from the
   approvals screen, line by line, with the cost picture in front of
   them.

   REMOVED ON INSTRUCTION: "remove this discount approval thing." A
   salesperson may now quote any price, at any discount, and send it. The
   price book is unchanged and so is the minimum it computes — it is a
   price to quote FROM now, shown beside a product as it is picked, and
   nothing is enforced against it anywhere.

   ── WHAT THIS MIGRATION DOES NOT DO ──────────────────────────────────

   IT DELETES NO RECORDS. discount_approvals and approval_audit_log
   keep every request and every decision. They
   are a record of discounts this company actually granted, and of who
   granted them; a feature being switched off is not a reason to destroy
   the history it produced, and somebody will ask next year why a deal
   went out at that price. The tables keep their policies, so what could
   be read before can still be read.

   IT LEAVES min_selling_price(), min_margin_pct() AND THE MARGIN RULES
   ALONE. They are what computes the minimum the price book shows, and
   the reports lean on them.

   TO PUT IT BACK: re-run the two statements this file drops, from
   056_price_book.sql (enforce_discount_approval and its trigger) as
   amended by 075_discount_floor_net.sql. Nothing here is destructive of
   anything needed to do that.
   ───────────────────────────────────────────────────────────────────── */

/* The lock itself. Dropped before the function, because the function
   cannot go while a trigger still points at it. */
drop trigger if exists trg_enforce_discount_approval on public.quotes;
drop function if exists public.enforce_discount_approval();

/* The calls the screens made. Each one is gone from the browser and from
   the API's callable list in the same change; dropping them here means a
   caller that still has yesterday's bundle cached gets "function does not
   exist" rather than quietly recording a request into a queue nobody
   reads any more.

   The argument lists are spelled out because these names are overloaded
   nowhere, but a bare `drop function name` fails if they ever are. */
drop function if exists public.request_discount_approval(uuid, text, text, text, text, jsonb);
drop function if exists public.decide_discount_approval(uuid, text, jsonb, numeric, text);
drop function if exists public.withdraw_discount_approval(uuid);
drop function if exists public.my_discount_approvals(uuid);
drop function if exists public.approval_lines(uuid, numeric);
drop function if exists public.price_book_minimums(uuid, uuid[]);

/* ─────────────────────────────────────────────────────────────────────
   How each vendor's licences are redeemed, in our own words, kept.

   WHY THIS IS STORED AND NOT SHIPPED. The order-completion email carries
   the steps a customer follows to redeem an activation key. The CRM
   deliberately ships none of its own — see the note in
   domain/orders/orderStatus.ts — because vendor portals move and a dead
   redemption link in a mail carrying a licence somebody has just paid
   for is worse than no link at all. The words have to come from a person
   who has checked them.

   Having to retype them for every order is how they stop being checked.
   So they are written once per vendor, prefilled next time, and edited
   when the vendor changes something.

   WHO MAY WRITE THEM, and why this is not Admin-only like the margin
   rules next door. These are not commercially sensitive: they are the
   paragraph a salesperson is about to put in their own email, over their
   own name, to their own customer. The redemption box is free text and
   always was, so letting them save it changes nothing about what a
   customer can be sent. What it changes is the DEFAULT other people
   start from, which is why saving is never a side effect of sending:
   the dialog asks, in as many words, before it overwrites what is here.

   ONE ROW PER VENDOR PER COMPANY, keyed case-insensitively, so
   "Microsoft" and "microsoft" cannot drift into two sets of steps that
   disagree.
   ───────────────────────────────────────────────────────────────────── */

create table if not exists public.redemption_steps (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.default_company_id()
    references public.companies(id) on delete cascade,

  /* The vendor, in the price book's own vocabulary: "Microsoft",
     "Adobe". Matched case-insensitively by the index below. */
  oem text not null check (btrim(oem) <> ''),

  /* The steps themselves. Blank lines separate paragraphs, exactly as
     in the email body, because that is where this text ends up. */
  steps text not null default '',

  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now()
);

create unique index if not exists redemption_steps_one
  on public.redemption_steps (company_id, lower(btrim(oem)));

alter table public.redemption_steps enable row level security;

/* ── any member reads ─────────────────────────────────────────────────
   Not privileged-only. A salesperson completing an order is exactly who
   needs these, and a default they cannot see is a default that does not
   exist. There is nothing here worth closing: it is text we send to
   customers. */
drop policy if exists "redemption_steps_select" on public.redemption_steps;
create policy "redemption_steps_select" on public.redemption_steps for select
  to authenticated
  using (public.is_member(company_id));

/* ── and any member writes ───────────────────────────────────────────
   See the header: this is the paragraph they are about to send anyway.
   The guard against a careless overwrite is in the dialog, which asks
   before saving and never saves merely because a mail went out. */
drop policy if exists "redemption_steps_write" on public.redemption_steps;
create policy "redemption_steps_write" on public.redemption_steps for all
  to authenticated
  using (public.is_member(company_id))
  with check (public.is_member(company_id));

grant select, insert, update, delete on public.redemption_steps to authenticated;

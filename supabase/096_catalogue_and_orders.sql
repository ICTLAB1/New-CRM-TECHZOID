-- The product catalogue a customer can order from, and what they order.
--
-- RE-RUNNABLE, like every file here: infra/migrate.sh applies all of
-- them on every deploy.
--
-- ── WHERE THE PRICES COME FROM ───────────────────────────────────────
--
-- Our own website, not the price book. The price book holds what we
-- PAY — reseller price, DTP, distributor discount, margin floor — and
-- none of it may ever reach a customer. The website holds what we
-- SELL, at prices already public to anybody with a browser, so showing
-- them in a customer's account publishes nothing new.
--
-- It also means the website and the portal cannot quote different
-- numbers for the same licence, which they would within a month if
-- this were maintained by hand in two places.
--
-- ── A BASKET IS NOT AN ORDER ─────────────────────────────────────────
--
-- What a customer submits here is a REQUEST. No price is committed, no
-- stock is moved, nothing is sent to a distributor. A salesperson turns
-- it into a quotation, with the margin rules and approvals that every
-- other quotation goes through. The alternative — letting the portal
-- create a real order at website list prices — would route around the
-- discount floor and the approval gate in one step.

-- ── 1. THE CATALOGUE ─────────────────────────────────────────────────

create table if not exists public.website_products (
  id          uuid primary key default gen_random_uuid(),

  -- The site-relative path, and the identity. NOT the sku: a vendor
  -- renaming a plan changes the sku, and two pages have carried the
  -- same one. The path is what a customer bookmarks and what the
  -- sitemap lists, so it is what a re-sync matches on.
  path        text not null,

  name        text not null,
  description text not null default '',
  sku         text not null default '',
  category    text not null default '',
  brand       text not null default '',

  url         text not null default '',
  image_url   text not null default '',

  currency    text not null default 'INR',
  -- The cheapest and dearest tier, so a list can say "from ₹x" without
  -- reading every offer.
  from_price  numeric(14,2),
  to_price    numeric(14,2),

  available   boolean not null default true,

  -- WHEN WE LAST SAW IT ON THE SITE. A product taken off the website
  -- is not deleted here, because an order request may point at it and
  -- a deleted row would make that request unreadable. It is marked
  -- gone instead, and the portal stops offering it.
  synced_at   timestamptz not null default now(),
  gone_at     timestamptz,

  created_at  timestamptz not null default now()
);

-- The identity, as a named index rather than a column-level `unique`.
-- catalogue-sync upserts on (path), and a conflict target has to be
-- matchable: src/data/upsertKeys.test.ts checks every upsert in the repo
-- against the indexes the migrations actually declare, and reads only
-- explicit ones.
create unique index if not exists website_products_path_idx
  on public.website_products (path);

create index if not exists website_products_brand_idx
  on public.website_products (brand)
  where gone_at is null;

create table if not exists public.website_product_offers (
  id         uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.website_products (id) on delete cascade,

  sku        text not null default '',
  -- The tier: "1-9 users, billed yearly". The only thing that tells
  -- two offers of the same product apart on screen.
  label      text not null default 'Standard',
  price      numeric(14,2) not null,
  currency   text not null default 'INR',
  -- "user", "device" — from the page's own unit text, so the portal
  -- can say "per user" rather than guessing.
  unit       text not null default '',
  available  boolean not null default true,
  position   integer not null default 0,

  created_at timestamptz not null default now()
);

create index if not exists website_product_offers_product_idx
  on public.website_product_offers (product_id, position);

alter table public.website_products enable row level security;
alter table public.website_product_offers enable row level security;
revoke all on public.website_products from anon, authenticated;
revoke all on public.website_product_offers from anon, authenticated;

-- ── 2. WHAT THE CUSTOMER ASKS FOR ────────────────────────────────────

create sequence if not exists public.portal_order_seq start with 1001;

create table if not exists public.portal_orders (
  id          uuid primary key default gen_random_uuid(),

  reference   text unique not null default
                'REQ-' || lpad((nextval('public.portal_order_seq'))::text, 4, '0'),

  customer_id text not null references public.customers (id) on delete cascade,

  -- Which door it came through, for the same reason a ticket records
  -- it. Null for a signed-in customer, who has no link.
  token_id    uuid references public.portal_tokens (id) on delete set null,

  status      text not null default 'new'
                check (status in ('new', 'quoted', 'ordered', 'declined', 'cancelled')),

  -- What the customer typed alongside the basket: a PO number, a start
  -- date, "same as last year".
  note        text not null default '',

  -- Captured from the customer record at the time, never accepted from
  -- the request — the same rule as a support ticket. A request that
  -- can name its own reply address is a way to make us email a
  -- stranger on our letterhead.
  contact_name  text not null default '',
  contact_email text not null default '',
  contact_phone text not null default '',

  -- What the basket added up to AT THE TIME, in the customer's sight.
  -- Kept because the website's prices move and "what did they think
  -- they were asking for" must still be answerable next month.
  currency      text not null default 'INR',
  quoted_total  numeric(14,2) not null default 0,

  -- The quotation a salesperson raised from it, once they have.
  quote_id    uuid,

  handled_by  uuid references public.profiles (id) on delete set null,
  handled_at  timestamptz,

  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists portal_orders_customer_idx
  on public.portal_orders (customer_id, created_at desc);

create index if not exists portal_orders_open_idx
  on public.portal_orders (created_at)
  where status = 'new';

create table if not exists public.portal_order_items (
  id         uuid primary key default gen_random_uuid(),
  order_id   uuid not null references public.portal_orders (id) on delete cascade,

  -- Where it came from. set null, not cascade: a product withdrawn
  -- from the website must not delete the record of somebody having
  -- asked for it.
  product_id uuid references public.website_products (id) on delete set null,
  offer_id   uuid references public.website_product_offers (id) on delete set null,

  -- COPIED, NOT JOINED. The name, tier and price as the customer saw
  -- them. A join would show today's price against last month's
  -- request and quietly rewrite what they asked for.
  name       text not null,
  tier       text not null default '',
  sku        text not null default '',
  unit_price numeric(14,2) not null default 0,
  currency   text not null default 'INR',
  quantity   integer not null default 1 check (quantity between 1 and 10000),
  unit       text not null default '',

  created_at timestamptz not null default now()
);

create index if not exists portal_order_items_order_idx
  on public.portal_order_items (order_id);

alter table public.portal_orders enable row level security;
alter table public.portal_order_items enable row level security;
revoke all on public.portal_orders from anon, authenticated;
revoke all on public.portal_order_items from anon, authenticated;

-- updated_at, kept honest by the database rather than by whichever
-- caller remembered.
create or replace function public.touch_portal_order()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  if tg_op = 'UPDATE' and new.status is distinct from old.status
     and new.status <> 'new' and new.handled_at is null then
    new.handled_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists portal_orders_touch on public.portal_orders;
create trigger portal_orders_touch
  before insert or update on public.portal_orders
  for each row execute function public.touch_portal_order();

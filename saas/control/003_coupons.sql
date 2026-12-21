-- Discount coupons for the subscription edition.
--
-- A coupon takes a percentage or a flat rupee amount off the term's price
-- (after any 3-year discount, before GST). It can be limited to plans,
-- terms, new sales or renewals, a date window, and a number of uses.

create table if not exists coupons (
  code          text primary key check (code ~ '^[A-Z0-9][A-Z0-9_-]{2,30}$'),
  description   text not null default '',
  kind          text not null check (kind in ('percent', 'flat')),
  value         numeric(12,2) not null check (value > 0),
  plans         text[] not null default '{}',      -- empty = every paid plan
  terms         int[] not null default '{}',       -- empty = 1 and 3 years
  applies_to    text not null default 'both' check (applies_to in ('new', 'renewal', 'both')),
  valid_from    date,
  valid_until   date,
  max_uses      int check (max_uses is null or max_uses > 0),
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  constraint coupon_percent_range check (kind <> 'percent' or value <= 100)
);

alter table subscriptions add column if not exists coupon_code text not null default '';
alter table subscriptions add column if not exists coupon_discount numeric(14,2) not null default 0;

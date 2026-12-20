-- Support tickets raised by customers from inside their CRM.
--
-- They live HERE, in the control database, not in the customer's own CRM
-- database: the people answering them (you) must see every customer's
-- tickets in one inbox, and a customer whose subscription has lapsed must
-- still be able to ask for help. Safe to re-run.

create table if not exists support_tickets (
  id            uuid primary key default gen_random_uuid(),
  number        bigserial unique,                       -- TKT-1024, what people quote
  tenant_id     uuid not null references tenants(id) on delete cascade,
  raised_by     uuid,                                   -- their user id, in THEIR database
  raised_email  text not null default '',
  raised_name   text not null default '',
  subject       text not null,
  category      text not null default 'question'
                check (category in ('bug','question','feature','billing','data','other')),
  priority      text not null default 'normal'
                check (priority in ('low','normal','high','urgent')),
  status        text not null default 'open'
                check (status in ('open','in_progress','waiting_customer','resolved','closed')),
  assigned_to   uuid references platform_admins(id) on delete set null,
  context       jsonb not null default '{}'::jsonb,     -- screen, browser, app version at the time
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  first_response_at timestamptz,
  resolved_at   timestamptz,
  customer_unread boolean not null default false,       -- a support reply they haven't opened
  support_unread  boolean not null default true          -- a customer message you haven't opened
);
create index if not exists support_tickets_tenant on support_tickets (tenant_id, updated_at desc);
create index if not exists support_tickets_status on support_tickets (status, updated_at desc);

create table if not exists support_messages (
  id          bigserial primary key,
  ticket_id   uuid not null references support_tickets(id) on delete cascade,
  author_kind text not null check (author_kind in ('customer','support','system')),
  author_email text not null default '',
  author_name text not null default '',
  body        text not null,
  -- A screenshot or two, as data URIs, capped in the API. Kept small on
  -- purpose: a ticket is a conversation, not a file store.
  attachments jsonb not null default '[]'::jsonb,
  internal    boolean not null default false,          -- a note between support staff; never shown to the customer
  at          timestamptz not null default now()
);
create index if not exists support_messages_ticket on support_messages (ticket_id, at);

revoke all on all tables in schema public from public;

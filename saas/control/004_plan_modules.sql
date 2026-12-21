-- Plans include different parts of the CRM (api/lib/saas/modules.mjs).
-- plans.modules lists the module keys a plan includes; NULL = everything.
--
-- This file runs on every deploy, so every statement is written to do its
-- work once and then leave the owner's later edits alone.

alter table plans add column if not exists modules text[];
alter table plans add column if not exists description text not null default '';

-- The first three ZoidFlow plans. Inserted once; edit them in the console.
insert into plans (code, name, price_per_user_month, min_users, three_year_discount, features, modules, description, active, sort) values
  ('starter', 'Starter', 499, 1, 15,
   '["Email support"]',
   '{}',
   'The essentials for a small team: customers, pipeline, quotations, invoices and tasks.', true, 1),
  ('growth', 'Growth', 999, 3, 20,
   '["Priority email support"]',
   '{mail,whatsapp,followups,renewals,orders,purchasing,payment_tracker,portal,reports}',
   'For growing sales teams: WhatsApp, automatic follow-ups, renewals, orders, payment collection and reports.', true, 2),
  ('enterprise', 'Enterprise', 1499, 5, 25,
   '["Priority support with a named contact","Onboarding and data import help"]',
   null,
   'Everything in ZoidFlow: campaigns, lead capture, price book and approvals, AI assistant, incentives and multiple companies.', true, 3)
on conflict (code) do nothing;

-- The two launch plans stay for customers already on them, but are no
-- longer offered for new sales. Done once: only while modules is unset.
update plans set modules = '{mail,whatsapp,followups,renewals,orders,purchasing,payment_tracker,portal,reports}', active = false, sort = 8
 where code = 'standard' and modules is null and description = '';
update plans set description = 'Launch plan (no longer sold).' where code = 'standard' and description = '';
update plans set active = false, sort = 9, description = 'Launch plan (no longer sold); includes everything.'
 where code = 'professional' and description = '';
update plans set description = 'Everything, free for 14 days, up to 3 users.' where code = 'trial' and description = '';

# The subscription edition

TechZoid's CRM, sold to other companies on 1-year or 3-year subscriptions.
Same code, same features; every customer gets **their own empty CRM**.

## How it is built

| Piece | What it is |
|---|---|
| One CRM database per customer | Built from `supabase/` exactly like TechZoid's, empty. One customer's data cannot appear in another's — different database, different sign-in key. |
| Control database (`crm_control`) | Customers, plans, subscriptions, user licences, charges, payments, support tickets, audit log. Never holds CRM records. |
| Licence Console — `/console/` | Your panel: create customers, renew, add users, pause, record payments, answer support tickets. |
| One app, one API | Customers sign in at the same address with a **workspace code** (`acme`) + email + password. |

Branch `claude/saas-edition`. TechZoid's own CRM (`claude/crm-redesign-preview`, crm.ttpldelhi.com) is untouched: every change here is either new code or switched on only by `SAAS_MODE=on` / `VITE_SAAS=on`.

## Subscription rules

- **Term**: 1 year or 3 years (3 years takes the plan's discount, default 20%). 14-day trial plan, capped at 3 users.
- **Users**: the Admin adds people from Team up to the number bought; the next one is refused with "All N user licences are in use". Removing a person frees the licence. Extra users mid-term are charged pro rata.
- **Expiry**: 30-day warning banner → term ends → 15 days **grace** (everything works, red banner) → 30 days **read-only** (view/export only) → **locked** (data kept). Renewing restores it instantly. **Pause** locks immediately.
- **Support** keeps working in every state.

## Support tickets

Customer: **Help** button on every screen → raise a ticket (type, urgency, description, up to two screenshots; the screen and browser are attached automatically) → see replies and reply back, close when sorted. Admins and managers see the whole company's tickets.

You: email to `SAAS_SUPPORT_EMAIL` on every new ticket and customer reply (reply-to is the customer) → **Support tickets** in the console: queue sorted urgent/unread first, thread, reply (emailed to the customer and shown in their CRM), internal notes they never see, status and priority. A customer reply to a resolved ticket re-opens it.

## TechZoid-specific things that are NOT any customer's default

Logo, partner badges, round seal, letterhead artwork, bank account, Kuldeep's PO-approval copy, Abhinav's WhatsApp alert address, the Google review link, sender addresses and the "TechZoid" wording in terms. Each customer's admin fills in their own under Settings.

## Suggested pricing (adjust in Console → Plans)

| Plan | List price | Min users | 3-year |
|---|---|---|---|
| Standard | ₹999 / user / month + GST | 3 | 20% off |
| Professional | ₹1,499 / user / month + GST | 5 | 20% off |
| One-time set-up & customisation | ₹15,000 – ₹50,000 | | |

For reference, Indian CRMs list roughly ₹800–₹2,500 per user per month; this one's GST quotations, proformas, POs, renewals and payment tracker are the reason to sit mid-range.

## Going live

1. Azure Cloud Shell → `bash infra/saas/create.sh` (new resource group `techzoid-saas`; secrets generated, never shown).
2. Re-run **deploy the subscription edition** in GitHub Actions (every push to the branch redeploys after that).
3. Open `https://<site>/console/` → *First time here? Set up* with the owner email.
4. Optional: own domain on the Static Web App; ticket emails go through Azure Communication Services Email (set up by `infra/saas/provision-azure.sh`); from no-reply@techzoidtechnologies.com once its DNS records are added, from an Azure address until then.

## Trying it on one machine

```
npm run build:saas
SAAS_DEV_PG=postgresql://postgres@localhost:5432/postgres npm run dev:saas
```

## Known follow-ups

- Per-user Microsoft 365 mailbox connection and per-customer WhatsApp need each customer's own keys (Console → customer → Integration keys) and one redirect address per platform; email through the shared sender works from day one.
- New features built on TechZoid's branch reach customers by merging into `claude/saas-edition`; the deploy then upgrades every customer's database.
- Online payment (Razorpay) for self-serve renewal is not built; renewals are recorded in the console.

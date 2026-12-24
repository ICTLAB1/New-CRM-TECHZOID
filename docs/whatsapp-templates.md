# The WhatsApp templates, and the exact wording to submit to Meta

Meta holds the wording of every template. This repository holds only the
*names* and the *order of the blanks* — see `netlify/lib/whatsappTemplates.mjs`,
which says so at the top and means it. So the sentences below are not a copy of
what is live; they are **what to paste into WhatsApp Manager** when creating
each template, written to match the blanks the CRM fills.

## The three rules that break sends

1. **The blank count must match exactly.** The CRM refuses to send a template
   whose approved wording takes a different number of `{{n}}` than the list
   here. This is how `customer_review_request` stopped sending once before —
   *"the approved wording uses 1 blank and the CRM fills 2"*.
2. **The language must be `en`.** Not `en_US`, not `en_GB`. Meta treats those
   as three different templates.
3. **Never put a currency symbol before an amount blank.** See *Money* below.

## Money: read this before creating any template with an amount

Every older money template (`proforma_sent`, `payment_due_reminder`,
`payment_overdue_reminder`, `payment_received`, `proforma_advance_reminder`)
fills its amount blank with a **bare grouped number** — `1,18,000` — with no
currency anywhere. That is fine for a business that only ever invoices in one
currency. This one invoices in **INR, USD and AED**.

"We have received 1,200" against a dirham invoice is ambiguous by a factor of
23; against a dollar one, by a factor of 85. So for those five templates the
approved wording **must name the currency itself**, e.g. `₹{{3}}` — and they
can then only ever be used for rupee documents.

The two new templates below do it the other way round: they fill the blank with
`INR 1,18,000` / `AED 4,500`, currency included, built from the document's own
currency field. Their wording must therefore have **nothing** before `{{3}}`.
This is the pattern worth moving the others to; see *What is still open*.

---

# The two new ones

These are what you asked for, and neither existed before. Both are marked
`fresh: true` in code, meaning they go to Meta **under their own name** — do
not add a `_v2` suffix.

## 1. `invoice_sent` — sending a tax invoice

- **Category:** Utility · **Language:** `en` · **Blanks:** 4
- **Footer:** `Automated message. Reply here or ask your salesperson.`

**Body — paste this:**

```
Hello {{1}},

Your invoice {{2}} for {{3}} is on its way to you by email.

Payment is due by {{4}}. If anything on it needs correcting, tell us before you pay and we will raise a revised invoice.

Thank you for your business.
```

| Blank | Filled with | Example |
|---|---|---|
| `{{1}}` | Customer name | `Acme Industries` |
| `{{2}}` | Invoice number | `TZ/INV/26-27/0042` |
| `{{3}}` | **Amount, currency included** | `INR 1,18,000` |
| `{{4}}` | Due date | `10 Dec 2026` |

## 2. `receipt_voucher_sent` — the payment receipt

- **Category:** Utility · **Language:** `en` · **Blanks:** 4
- **Footer:** `Automated message. No reply needed — ask your salesperson.`

It gets the *no reply needed* footer because a receipt is the **end** of a
conversation about money — it confirms what already happened and asks for
nothing. An invoice is the start of one, and keeps the reply footer.

**Body — paste this:**

```
Hello {{1}},

We have received {{3}} against {{4}}.

Your receipt voucher {{2}} is attached and has also been emailed to you. Please keep it for your records.

Thank you.
```

| Blank | Filled with | Example |
|---|---|---|
| `{{1}}` | Customer name | `Acme Industries` |
| `{{2}}` | Voucher number | `RV/26-27/0006` |
| `{{3}}` | **Amount, currency included** | `AED 4,500` |
| `{{4}}` | What it is against | `advance on proforma TZ/PI/0007` |

---

# The order-status pair (already defined, never wired)

`order_delivered` and `licence_delivered` have been defined in code for some
time. `order_delivered` is sent from the Orders screen. **`licence_delivered`
is defined but no code has ever called it** — create it anyway, because it is
what the new Order update dialog should use.

## 3. `order_delivered`

- **Category:** Utility · **Language:** `en` · **Blanks:** 4
- **Footer:** `Automated message. No reply needed — ask your salesperson.`

```
Hello {{1}},

Your order {{2}} has been completed.

Items: {{3}}
Completed on: {{4}}

The full details are in the email we have sent you.
```

`{{1}}` customer · `{{2}}` order number · `{{3}}` items · `{{4}}` date

## 4. `licence_delivered`

- **Category:** Utility · **Language:** `en` · **Blanks:** 4
- **Footer:** `Automated message. No reply needed — ask your salesperson.`

**The activation key is deliberately not in this message, and must never be
added to it.** WhatsApp is the nudge; the key travels by email only. If a blank
for a key is ever added here, the CRM will refuse to fill it.

```
Hello {{1}},

The licences for {{2}} on order {{3}} have been issued.

The activation details and the steps to redeem them have been emailed to {{4}}. Please check that inbox, including the spam folder.
```

`{{1}}` customer · `{{2}}` product · `{{3}}` order number · `{{4}}` email it went to

---

# The rest, for completeness

These already exist in code. If they are **already approved in WhatsApp
Manager, leave their wording alone** — only the blank count has to agree with
this table. Recreate from this list only if a template is missing or rejected.

| Template | Blanks, in order | Footer |
|---|---|---|
| `quotation_sent` | customer, quote no, product, valid till | reply |
| `quotation_followup` | customer, quote no, product, shared on | reply |
| `proforma_sent` | customer, proforma no, **amount**, valid till | reply |
| `proforma_followup` | customer, proforma no, product, shared on | reply |
| `proforma_advance_reminder` | customer, proforma no, **amount**, shared on | reply |
| `company_profile` | customer, our company name | reply |
| `payment_due_reminder` | customer, invoice no, **amount**, due on | reply |
| `payment_overdue_reminder` | customer, invoice no, **amount**, due on, days overdue | reply |
| `payment_received` | customer, **amount**, what it is against | notice |
| `renewal_reminder` | customer, product, renews on | reply |
| `customer_review_request` | customer | reply |

**Bold amount** = fills with a bare number, no currency. Its wording must name
the currency, and it is then rupee-only.

Several of these go to Meta as `<name>_v2` with the original kept as a
fallback. `netlify/lib/whatsappTemplates.mjs` is the authority on which; do not
guess from this table.

---

# What is still open

- **None of this sends until `WHATSAPP_API_TOKEN` is set** on the Azure
  Function App, or an approved Meta template name is supplied. The email path
  works today regardless.
- **`invoice_sent` and `receipt_voucher_sent` are defined but not yet called
  from any screen.** Creating them in Meta is step one; wiring the Send buttons
  to them is a separate change, not yet made.
- **`licence_delivered` is still not wired.** The Order update dialog currently
  sends free text, which only reaches a customer inside the 24-hour window.
  Moving it onto this template is what makes it work outside that window.
- **The five bare-number money templates.** Moving them onto the
  currency-carrying pattern would let one template serve all three currencies,
  but it changes their approved wording and so needs resubmission to Meta.
  Worth doing; not done here.

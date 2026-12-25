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

# Every step of the journey, in order

Sixteen templates. Each one is a point where the CRM already knows
something the customer is waiting to hear. Create them all, or create the
ones you will actually use — but create each one under the **exact name in
its heading**: several carry a `_v2` suffix and the CRM asks Meta for that
name first.

Every template below is **Category: Utility** and **Language: `en`**.

The two footers, verbatim:

| | |
|---|---|
| **Notice** | `Automated message. No reply needed — ask your salesperson.` |
| **Reply** | `Automated message. Reply here or ask your salesperson.` |

---

## Stage 1 — Before they have bought anything

### 1. `company_profile` — introducing ourselves
2 blanks · Reply footer · **DOCUMENT header, required** · *sent by hand, carries the profile PDF*

```
Hello {{1}},

Thank you for your time today. I have attached {{2}}'s company profile, which sets out the products we supply and the certifications we hold.

If you would like pricing on anything in it, tell me what you need and roughly how many users, and I will send a quotation.
```

`{{1}}` customer · `{{2}}` our company name

---

## Stage 2 — Quotation

### 2. `quotation_sent_v2` — quotation issued
4 blanks · Reply footer · **DOCUMENT header, required**

```
Hello {{1}},

Your quotation {{2}} for ₹{{3}} has been emailed to you.

It holds good until {{4}}. If you would like anything changed — quantities, a different plan, a longer term — reply here and we will revise it.
```

`{{1}}` customer · `{{2}}` quote no · `{{3}}` product · `{{4}}` valid till

### 3. `quotation_followup_v2` — no answer after three days
4 blanks · Reply footer

```
Hello {{1}},

Just checking you received quotation {{2}} for {{3}}, which we sent on {{4}}.

If the pricing or the quantities need adjusting, tell us and we will rework it. If the timing is wrong, let us know roughly when to come back to you.
```

`{{1}}` customer · `{{2}}` quote no · `{{3}}` product · `{{4}}` date it was shared

---

## Stage 3 — Proforma invoice

### 4. `proforma_sent` — PI issued
4 blanks · Reply footer · **DOCUMENT header, required** · rupee-only

```
Hello {{1}},

Your proforma invoice {{2}} for ₹{{3}} has been emailed to you.

It is valid until {{4}}. Once the payment reaches us we will raise the order and send you a receipt.
```

`{{1}}` customer · `{{2}}` proforma no · `{{3}}` amount, bare (INR only) · `{{4}}` valid till

### 5. `proforma_followup` — no answer after three days
4 blanks · Reply footer

```
Hello {{1}},

Checking in on proforma invoice {{2}} for {{3}}, sent on {{4}}.

If you need it reissued in a different name, split across entities, or with a revised quantity, reply here and we will sort it out.
```

`{{1}}` customer · `{{2}}` proforma no · `{{3}}` product · `{{4}}` date it was shared

### 6. `proforma_advance_reminder` — asking for the advance
4 blanks · Reply footer · *amount arrives with its currency*

```
Hello {{1}},

A reminder about the advance of ₹{{3}} against proforma invoice {{2}}, which we sent on {{4}}.

We will raise the order as soon as it reaches us. If the payment is already on its way, reply with the reference so we can match it.
```

`{{1}}` customer · `{{2}}` proforma no · `{{3}}` amount, bare (INR only) · `{{4}}` date it was shared

---

## Stage 4 — Money in

### 7. `receipt_voucher_sent` — payment receipt
4 blanks · **Notice** footer · **DOCUMENT header, required** · *amount arrives with its currency*

A receipt is the end of a conversation about money, not the start of one,
which is why it gets the notice footer.

```
Hello {{1}},

We have received {{3}} against {{4}}.

Your receipt voucher {{2}} is attached and has also been emailed to you. Please keep it for your records.

Thank you.
```

`{{1}}` customer · `{{2}}` voucher no · `{{3}}` **amount with currency** · `{{4}}` what it is against

### 8. `payment_received_v2` — payment recorded
3 blanks · **Notice** footer · *amount arrives with its currency*

```
Hello {{1}},

We have received ₹{{2}} against {{3}}.

Thank you. Your account has been updated and a receipt will follow by email.
```

`{{1}}` customer · `{{2}}` amount, bare (INR only) · `{{3}}` what it is against

---

## Stage 5 — The order

### 9. `order_confirmed` — order accepted and under way
3 blanks · Reply footer

**This step had no message at all until now.** "We have your order and are
working on it" is the single update a waiting customer most wants, and
nothing could send it.

It gets the reply footer on purpose: a confirmation is exactly when
somebody notices the quantity is wrong, and that correction needs to
arrive before the licences are bought, not after.

```
Hello {{1}},

Thank you — we have your order {{2}} and work on it has started.

Ordered: {{3}}

Please check that is right. If anything needs changing, reply here today and we will amend it before we buy.
```

`{{1}}` customer · `{{2}}` order no · `{{3}}` items

### 10. `order_delivered_v2` — order completed
4 blanks · **Notice** footer

```
Hello {{1}},

Your order {{2}} has been completed.

Items: {{3}}
Completed on: {{4}}

The full details are in the email we have sent you.
```

`{{1}}` customer · `{{2}}` order no · `{{3}}` items · `{{4}}` date

### 11. `licence_delivered_v2` — activation keys issued
4 blanks · **Notice** footer

> **Never add a blank for the key itself.** Keys travel by email only. A
> fifth blank here makes the counts disagree and the CRM refuses to send.

```
Hello {{1}},

The licences for {{2}} on order {{3}} have been issued.

The activation details and the steps to redeem them have been emailed to {{4}}. Please check that inbox, including the spam folder.
```

`{{1}}` customer · `{{2}}` product · `{{3}}` order no · `{{4}}` email it went to

---

## Stage 6 — Invoice and collection

### 12a. `tax_invoice_notification` — rupee tax invoice
**5 blanks** · Reply footer · **DOCUMENT header, required** · rupee-only

USE THIS for every INR tax invoice. `INR` is already written before
`{{4}}`, so that blank takes a bare grouped number. Its "Call accounts"
button is fixed in the approved wording — send no button parameters.

```
Hello {{1}},

Your tax invoice {{2}} dated {{3}} is attached.

Amount payable: INR {{4}}
Due by: {{5}}

If anything on it needs correcting, tell us before you pay and we will raise a revised invoice.
```

`{{1}}` customer · `{{2}}` invoice no · `{{3}}` invoice date · `{{4}}` amount, bare · `{{5}}` due date


### 12. `invoice_sent` — tax invoice issued
4 blanks · Reply footer · *amount arrives with its currency*

```
Hello {{1}},

Your invoice {{2}} for {{3}} is on its way to you by email.

Payment is due by {{4}}. If anything on it needs correcting, tell us before you pay and we will raise a revised invoice.

Thank you for your business.
```

`{{1}}` customer · `{{2}}` invoice no · `{{3}}` **amount with currency** · `{{4}}` due date

### 13. `payment_due_reminder_v2` — due in three days
4 blanks · Reply footer · *amount arrives with its currency*

```
Hello {{1}},

A friendly reminder that invoice {{2}} for ₹{{3}} falls due on {{4}}.

If it is already paid, please ignore this and let us know the reference so we can match it.
```

`{{1}}` customer · `{{2}}` invoice no · `{{3}}` amount, bare (INR only) · `{{4}}` due date

### 14. `payment_overdue_reminder_v2` — overdue
**5 blanks** · Reply footer · *amount arrives with its currency*

```
Hello {{1}},

Invoice {{2}} for ₹{{3}} was due on {{4}} and is now {{5}} days overdue.

If there is a problem with the invoice or the payment is already on its way, reply here and we will sort it out.
```

`{{1}}` customer · `{{2}}` invoice no · `{{3}}` amount, bare (INR only) · `{{4}}` due date · `{{5}}` days overdue

---

## Stage 7 — Afterwards

### 15. `renewal_reminder_v2` — subscription coming up for renewal
3 blanks · Reply footer · *fires at 60, 30 and 7 days, so the wording must
suit all three — never write "in 30 days"*

The CRM stores no auto-renew flag, so this must not promise that the
subscription renews by itself. For one the customer has already stopped,
"there is nothing to do" would be badly wrong.

```
Hello {{1}},

Your {{2}} subscription is due for renewal on {{3}}.

If you would like to continue as you are, there is nothing to do. To cancel, or to add or remove seats, please tell us before that date so we can make the change in time.
```

`{{1}}` customer · `{{2}}` product · `{{3}}` renewal date

### 16. `customer_review_request` — asking for a review
1 blank · Reply footer · *manual only — no job may ever fire this*

```
Hello {{1}},

Thank you for your business this year — it has been a pleasure working with you.

If you have two minutes, a short review would help other businesses find us. The link is in the email we have just sent. If anything has fallen short instead, tell us here and we will put it right.
```

`{{1}}` customer

---

---

## The foreign-currency halves

Three rupee messages have a second approved template for the documents
their wording cannot describe. **The document's currency picks which one
goes** — INR uses the rupee template, USD and AED use the `_fx` one, and
never both for the same document. Nothing is written before the amount
blank in any of these.

### 18. `payment_due_reminder_fx` — due in three days (USD/AED)
4 blanks · Reply footer · no header

```
Hello {{1}},

A friendly reminder that invoice {{2}} for {{3}} falls due on {{4}}.

If it is already paid, please ignore this and let us know the reference so we can match it.
```

`{{1}}` customer · `{{2}}` invoice no · `{{3}}` **amount with currency** · `{{4}}` due date

### 19. `payment_overdue_reminder_fx` — overdue (USD/AED)
**5 blanks** · Reply footer · no header

```
Hello {{1}},

Invoice {{2}} for {{3}} was due on {{4}} and is now {{5}} days overdue.

If there is a problem with the invoice or the payment is already on its way, reply here and we will sort it out.
```

`{{1}}` customer · `{{2}}` invoice no · `{{3}}` **amount with currency** · `{{4}}` due date · `{{5}}` days overdue

### 20. `proforma_advance_reminder_fx` — advance pending (USD/AED)
4 blanks · Reply footer · no header

```
Hello {{1}},

A reminder about the advance of {{3}} against proforma invoice {{2}}, which we sent on {{4}}.

We will raise the order as soon as it reaches us. If the payment is already on its way, reply with the reference so we can match it.
```

`{{1}}` customer · `{{2}}` proforma no · `{{3}}` **amount with currency** · `{{4}}` date it was shared


# Which of these actually send today

Defined in code and **already wired**, so they send as soon as
`WHATSAPP_API_TOKEN` is set:

`quotation_sent_v2`, `quotation_followup_v2`, `proforma_followup`,
`company_profile`, `order_delivered_v2`, `payment_due_reminder_v2`,
`payment_overdue_reminder_v2`, `payment_received_v2`,
`renewal_reminder_v2`, `customer_review_request`

Defined but **no screen calls them yet** — create them at Meta, but they
stay silent until the send buttons are wired up:

`order_confirmed`, `invoice_sent`, `receipt_voucher_sent`,
`licence_delivered_v2`, `proforma_sent`, `proforma_advance_reminder`

---

# The three things that break a send

1. **Blank count must match exactly.** This is what silently stopped
   `customer_review_request` once before.
2. **Language must be `en`** — not `en_US`, not `en_GB`.
3. **Use the `_v2` name where shown.** The CRM asks Meta for that first.

# What is still open

- **Nothing sends until `WHATSAPP_API_TOKEN` is set** on the Azure
  Function App. Approval at Meta takes time, so submitting first is the
  right order.
- **Six templates are not wired to any button** (listed above). Wiring
  them is a separate change.
- **Every amount now carries its own currency.** All seven money
  templates fill their amount blank as `INR 1,18,000` / `AED 4,500` /
  `USD 1,200`, so one template serves all three currencies. Put NOTHING
  before an amount blank: a `₹` in the wording would print
  `₹AED 4,500`. An amount that reaches the sender without a currency
  code is treated as a missing blank and the send stops, rather than a
  wrong figure going out in writing.

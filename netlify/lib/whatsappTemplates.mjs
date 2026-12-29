/**
 * The approved WhatsApp templates, and what goes in their blanks.
 *
 * THE WORDING IS NOT HERE, AND MUST NOT BE. Each template's sentences were
 * approved by Meta and live in the WhatsApp Business account; this file only
 * decides what is substituted into {{1}}, {{2}} and so on, in order. Writing
 * the words here too would create a second copy that drifts from the
 * approved one, and the preview on screen would then show a customer
 * something they will never receive. The real wording is read from Meta
 * through the WABA id — see readApprovedTemplates below.
 *
 * WHAT META REFUSES, which is most of the care taken in this file:
 *
 *   · an EMPTY parameter. "param text cannot be empty" fails the whole
 *     message, so every value here has a fallback and none can come out "".
 *   · a parameter containing a NEWLINE or a TAB, or four spaces in a row.
 *     A list of order items is the obvious way to trip this, so lists are
 *     flattened onto one line here rather than at the call site.
 *   · more or fewer parameters than the approved template expects.
 *
 * Each of these is a message that silently does not reach a customer, so
 * each is handled rather than hoped about.
 */

/* ── formatting, as the customer reads it ───────────────────────────── */

/** "15 Nov 2026". The format the business asked for, in every template. */
export function waDate(value) {
  if (!value) return "";
  const d = value instanceof Date ? value : new Date(String(value).length <= 10 ? `${value}T00:00:00` : value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

/**
 * "1,18,000" — Indian grouping, no symbol, no paise.
 *
 * No ₹ because the approved wording carries the currency word itself, and
 * no paise because an invoice for 1,18,000.00 reads as a machine wrote it.
 * A figure with real paise keeps them.
 */
/**
 * An amount with the currency it is actually in.
 *
 * WHY THIS EXISTS AND waMoney() IS NOT ENOUGH. waMoney() groups digits
 * Indian-style and adds no symbol, which is right when the approved
 * wording already says "INR" -- and wrong for a business that invoices
 * in INR, USD and AED alike. A customer in Dubai reading "we have
 * received 1,200" against a dirham invoice has no way to know whether
 * we mean dirhams or rupees, and the two differ by a factor of 23.
 *
 * THE CODE, NOT THE SYMBOL. "AED 1,200", not "د.إ 1,200": Meta counts a
 * parameter in characters and a symbol that arrives mis-encoded on one
 * handset is worse than three plain letters that arrive everywhere.
 */
export function waAmount(amount, currency) {
  const code = String(currency ?? "").trim().toUpperCase() || "INR";
  const n = Number(amount);
  if (!Number.isFinite(n)) return "";
  const whole = Math.abs(n % 1) < 0.005;
  /* INDIAN GROUPING FOR RUPEES, WESTERN FOR THE REST. "USD 12,50,000"
     is not a sum anybody outside India reads at a glance, and a figure
     somebody has to stop and parse on an invoice is a figure they query
     rather than pay. Below a lakh the two agree, which is why this went
     unnoticed. */
  const locale = code === "INR" ? "en-IN" : "en-US";
  return `${code} ${n.toLocaleString(locale, {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  })}`;
}

export function waMoney(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value ?? "");
  const whole = Math.abs(n % 1) < 0.005;
  return n.toLocaleString("en-IN", {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  });
}

/**
 * One line, no runs of spaces, trimmed to length.
 *
 * Meta rejects a parameter with a newline or a tab in it, and the natural
 * way to fill "items" is to join a list with newlines. Rather than trust
 * every call site to remember, everything passes through here.
 */
export function waText(value, max = 300) {
  let flat = String(value ?? "");

  /* THE COMMAS GO IN ONLY WHERE A LINE BREAK CAME OUT. An earlier version
     tidied commas everywhere, and turned the amount 1,18,000 into
     "1, 18, 000" on its way to a customer's invoice reminder. The joining
     is a list problem; a number is not a list. */
  if (/[\r\n\t]/.test(flat)) {
    flat = flat
      .split(/[\r\n\t]+/)
      .map((part) => part.trim().replace(/^,+|,+$/g, "").trim())
      .filter(Boolean)
      .join(", ");
  }

  flat = flat.replace(/\s{2,}/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

/** A list of things, as one readable line: "M365 E3 ×10, Visio Plan 2 ×2". */
export function waList(items, max = 300) {
  const parts = (Array.isArray(items) ? items : [])
    .map((it) => {
      if (typeof it === "string") return waText(it, 80);
      const desc = waText(it?.desc ?? it?.name ?? it?.product ?? "", 80);
      const qty = Number(it?.qty ?? 0);
      return desc && qty > 1 ? `${desc} ×${qty}` : desc;
    })
    .filter(Boolean);
  if (!parts.length) return "";
  /* Three named, then a count. A customer does not read a line of nine
     SKUs, and Meta will not take one that long anyway. */
  const shown = parts.slice(0, 3).join(", ");
  const rest = parts.length - 3;
  return waText(rest > 0 ? `${shown} and ${rest} more item${rest === 1 ? "" : "s"}` : shown, max);
}

/* ── the eight ──────────────────────────────────────────────────────── */

/**
 * `params` is the ORDER Meta expects, and the order is the whole contract:
 * swapping two of them sends a customer somebody else's invoice number with
 * no error anywhere. `fallback` is what goes in when the record has nothing,
 * because an empty parameter fails the send outright.
 *
 * `auto` is the settings key for this message's on/off switch. Every one of
 * them is off until somebody turns it on.
 */
/** The language code every send names. Meta treats "en", "en_US" and
 *  "en_GB" as three different templates, so this has to match what was
 *  approved, exactly. */
export const SEND_LANGUAGE = "en";

/**
 * THE LINE AT THE FOOT OF EVERY APPROVED MESSAGE.
 *
 * WHAT THESE ARE AND ARE NOT. Meta holds the wording of every template;
 * this file holds only the blanks the CRM fills. These two strings are
 * therefore a RECORD OF WHAT THE FOOTER SHOULD SAY, to be pasted into the
 * WhatsApp Manager when a template is created or edited — not something the
 * CRM can send. Settings → WhatsApp shows each one so it can be copied
 * without reading this file.
 *
 * WHY A FOOTER AND NOT A SENTENCE IN THE BODY. A footer is static text with
 * no {{n}} in it, so adding one does not change how many blanks the approved
 * wording takes. Editing the BODY to add this sentence risks changing that
 * count, and the CRM refuses to send a template whose blank count disagrees
 * with the list here — which is exactly how customer_review_request stopped
 * sending ("the approved wording uses 1 blank and the CRM fills 2"). Meta
 * caps a footer at 60 characters and allows no variables in it.
 *
 * WHY THERE ARE TWO. "No reply needed" is true of a delivery note and false
 * of everything else here. Telling a customer no reply is needed on a
 * message that asks them to pay an overdue invoice, confirm a renewal or
 * accept a quotation would be the CRM contradicting its own message — and
 * the reply is how the business finds out the answer. So the notices get one
 * line and the questions get another, and neither ever says "do not reply":
 * WhatsApp replies reach a person here, through whatsapp-webhook.
 */

/** For a message that tells the customer something and wants nothing back. */
export const FOOTER_NOTICE = "Automated message. No reply needed — ask your salesperson.";

/** For a message that asks the customer for an answer. */
export const FOOTER_REPLY = "Automated message. Reply here or ask your salesperson.";

export const TEMPLATES = {
  quotation_sent: {
    name: "quotation_sent",
    document: true,
    footer: FOOTER_REPLY,
    label: "Quotation sent",
    when: "A quotation is emailed to the customer",
    auto: "quotationSent",
    manual: true,
    params: [
      { key: "customer", label: "Customer name" },
      { key: "quoteNo", label: "Quotation number" },
      { key: "product", label: "Product" },
      { key: "validTill", label: "Valid till", kind: "date" },
    ],
  },
  quotation_followup: {
    name: "quotation_followup",
    footer: FOOTER_REPLY,
    label: "Quotation follow-up",
    when: "A quotation has had no answer for three days",
    auto: "quotationFollowup",
    manual: true,
    params: [
      { key: "customer", label: "Customer name" },
      { key: "quoteNo", label: "Quotation number" },
      { key: "product", label: "Product" },
      { key: "sharedOn", label: "Date shared", kind: "date" },
    ],
  },
  /* ── the proforma, which is a quotation that has become a bill ──────
     A proforma is not a quotation and must not be described as one: the
     customer is being asked to pay against it, often in advance, and a
     message calling it a quotation invites them to treat it as a price
     they may still haggle over. So these three carry their own wording
     and their own number, and none of them reuses the quotation's. */
  proforma_sent: {
    name: "proforma_sent",
    document: true,
    /* RUPEE-ONLY: the approved wording already prints ₹ (or INR) before
       the blank, so the blank takes a bare Indian-grouped number and the
       template may only describe an INR document. */
    money: "rupee",
    footer: FOOTER_REPLY,
    fresh: true,
    label: "Proforma invoice sent",
    when: "A proforma invoice is sent to the customer",
    auto: "proformaSent",
    manual: true,
    params: [
      { key: "customer", label: "Customer name" },
      { key: "proformaNo", label: "Proforma number" },
      { key: "amount", label: "Amount, bare", kind: "money" },
      { key: "validTill", label: "Valid till", kind: "date" },
    ],
  },
  proforma_followup: {
    name: "proforma_followup",
    footer: FOOTER_REPLY,
    fresh: true,
    label: "Proforma follow-up",
    when: "A proforma has had no answer for three days",
    auto: "proformaFollowup",
    manual: true,
    /* NO AMOUNT, AND THAT IS WHY IT CAN BE AUTOMATIC. This one goes out
       from the 10am job, where there is no browser — and a document's
       total is computed from its lines and its tax rules by code that
       only runs in one, so the server does not have a figure it can
       stand behind. Chasing the document needs no figure; chasing the
       money does, which is why the advance reminder below is sent by
       hand. */
    params: [
      { key: "customer", label: "Customer name" },
      { key: "proformaNo", label: "Proforma number" },
      { key: "product", label: "Product" },
      { key: "sharedOn", label: "Date shared", kind: "date" },
    ],
  },
  proforma_advance_reminder: {
    name: "proforma_advance_reminder",
    /* RUPEE-ONLY: the approved wording already prints ₹ (or INR) before
       the blank, so the blank takes a bare Indian-grouped number and the
       template may only describe an INR document. */
    money: "rupee",
    footer: FOOTER_REPLY,
    fresh: true,
    label: "Advance payment reminder",
    when: "Sent by hand from the proforma, to ask for the advance",
    /* BY HAND ONLY — no `auto` key, so no switch and no scheduled send.
       See the note above: the amount is the point of this message and
       the figure is only available where the document is drawn. Asking a
       customer for an advance is also a judgement about that customer,
       which is a reasonable thing to want a person behind.

       AND THE FIGURE IS THE PROFORMA'S VALUE, NOT THE ADVANCE SLICE OF IT.
       A proforma can ask for part of its total up front, and when it does
       it prints that row itself. So the approved wording asks for "the
       advance against" a proforma of this value rather than naming a
       number that would be wrong on every part-advance document — one
       figure, true whether the advance is half of it or all of it. */
    manual: true,
    params: [
      { key: "customer", label: "Customer name" },
      { key: "proformaNo", label: "Proforma number" },
      { key: "amount", label: "Amount, bare", kind: "money" },
      { key: "sharedOn", label: "Date shared", kind: "date" },
    ],
  },
  /* ── the one message that is not about a transaction ───────────────
     THIS ONE IS MARKETING, AND THE DISTINCTION IS NOT PAPERWORK. Every
     other template here is Utility: it is about a document the customer
     already has — their quotation, their proforma, their order, their
     invoice. This one is an introduction. Sending an introduction on a
     Utility template is a policy breach, and the penalty lands on the
     company's only WhatsApp number, which is also the number its payment
     reminders go out on.

     SENT ABOUT A CUSTOMER, NOT A DOCUMENT, which is what makes it the odd
     one out in `RECORD_FOR` too. There is no quotation to name and no
     amount to state: the recipient IS the record.

     AND IT CARRIES THE PROFILE PDF, the same stored file the email
     mailshot attaches. Without the document there is nothing to send — an
     introduction with no profile attached is a cold message with no
     purpose, so like the proforma it refuses rather than going bare. */
  company_profile: {
    name: "company_profile",
    document: true,
    footer: FOOTER_REPLY,
    fresh: true,
    label: "Company profile",
    when: "Sent by hand to customers who have opted in, with the profile attached",
    /* NO `auto` KEY, DELIBERATELY. Nothing schedules an introduction.
       Every other automatic message is triggered by something the customer
       did — they asked for a quotation, they owe an invoice, their licence
       expires. There is no event that means "introduce ourselves again",
       and a switch that broadcast on a timer would be the single fastest
       way to lose the number. */
    manual: true,
    params: [
      { key: "customer", label: "Customer name" },
      { key: "senderCompany", label: "Your company name" },
    ],
  },
  /* THE STEP THAT HAD NO MESSAGE. The customer panel's Order update
     dialog has two stages, processing and completed, and only the second
     had a template -- so "we have your order and are working on it", the
     one update a waiting customer most wants, could not be sent at all.

     REPLY, not notice. An order confirmation is precisely when somebody
     reads it and says "that is the wrong quantity", and telling them no
     reply is needed is how that correction arrives after the licences
     have been bought instead of before. */
  order_confirmed: {
    name: "order_confirmed",
    fresh: true,
    footer: FOOTER_REPLY,
    label: "Order confirmed",
    when: "An order is accepted and work on it starts",
    manual: true,
    params: [
      { key: "customer", label: "Customer name" },
      { key: "orderNo", label: "Order number" },
      { key: "items", label: "Items" },
    ],
  },
  order_delivered: {
    name: "order_delivered",
    footer: FOOTER_NOTICE,
    label: "Order delivered",
    when: "An order is marked delivered",
    auto: "orderDelivered",
    manual: true,
    params: [
      { key: "customer", label: "Customer name" },
      { key: "orderNo", label: "Order number" },
      { key: "items", label: "Items" },
      { key: "deliveredOn", label: "Delivery date", kind: "date" },
    ],
  },
  licence_delivered: {
    name: "licence_delivered",
    footer: FOOTER_NOTICE,
    label: "Licence keys sent",
    when: "Licence keys are marked as sent",
    auto: "licenceDelivered",
    manual: true,
    params: [
      { key: "customer", label: "Customer name" },
      { key: "product", label: "Product" },
      { key: "orderNo", label: "Order number" },
      { key: "sentTo", label: "Email they went to" },
    ],
  },
  /* ── sending a document, rather than chasing it ───────────────────────
     THE AMOUNT CARRIES ITS OWN CURRENCY, and these two are the only
     money templates that do. `kind: "money"` runs the value through
     waMoney(), which groups the digits in the Indian style and adds NO
     symbol, so every older template sends a bare "1,20,000". This
     business invoices in INR, USD and AED, where that number means three
     different things -- "we have received 1,200" is a 85x difference
     between rupees and dollars, and the customer cannot tell which.
     So these build the whole phrase ("INR 1,20,000") in factsFor and
     pass it as plain text. The approved wording must therefore NOT put a
     currency symbol before the blank. */
  /* ── the rupee tax invoice ──────────────────────────────────────────
     USED FOR EVERY INR TAX INVOICE, and invoice_sent is used for none of
     them. Meta approved this one with "INR" written into the sentence
     and with the invoice attached as a header, which is what a customer
     actually wants: the document, not a line saying one exists. Its
     "Call accounts" button is part of the approved wording, so no button
     parameters are ever sent with it. */
  tax_invoice_notification: {
    name: "tax_invoice_notification",
    fresh: true,
    document: true,
    money: "rupee",
    footer: FOOTER_REPLY,
    label: "Tax invoice (INR)",
    when: "A rupee tax invoice is issued to the customer",
    /* No `auto` key: a person issues an invoice. */
    manual: true,
    params: [
      { key: "customer", label: "Customer name" },
      { key: "invoiceNo", label: "Invoice number" },
      { key: "invoiceDate", label: "Invoice date", kind: "date" },
      { key: "amount", label: "Amount, bare", kind: "money" },
      { key: "dueOn", label: "Due date", kind: "date" },
    ],
  },
  invoice_sent: {
    name: "invoice_sent",
    /* CURRENCY-INCLUDED: nothing precedes the blank in the approved
       wording, so the value brings its own code -- "AED 4,500.00". */
    money: "currency",
    /* Never submitted under any earlier name, so it goes to Meta as
       itself. Without this the loop below would ask for "invoice_sent_v2",
       which nobody has created, and every send would cost a failed
       round trip before falling back. */
    fresh: true,
    footer: FOOTER_REPLY,
    label: "Invoice sent (USD/AED)",
    when: "A tax invoice is emailed to the customer",
    /* NO `auto` KEY, DELIBERATELY. Nothing sends an invoice on a timer --
       a person presses Send on a document. Giving this a switch would put
       a control in Settings that turns nothing on, and the switch guard
       next door exists to stop exactly that. */
    manual: true,
    params: [
      { key: "customer", label: "Customer name" },
      { key: "invoiceNo", label: "Invoice number" },
      { key: "amount", label: "Amount with currency", kind: "amount" },
      { key: "dueOn", label: "Due date", kind: "date" },
    ],
  },
  receipt_voucher_sent: {
    name: "receipt_voucher_sent",
    document: true,
    /* CURRENCY-INCLUDED: nothing precedes the blank in the approved
       wording, so the value brings its own code -- "AED 4,500.00". */
    money: "currency",
    /* Never submitted under any earlier name, so it goes to Meta as
       itself. Without this the loop below would ask for "receipt_voucher_sent_v2",
       which nobody has created, and every send would cost a failed
       round trip before falling back. */
    fresh: true,
    /* NOTICE, not REPLY. A receipt is the end of a conversation about
       money, not the start of one: nothing is being asked for. */
    footer: FOOTER_NOTICE,
    label: "Payment receipt sent",
    when: "A receipt voucher is issued for money received",
    /* No `auto` key either: a receipt follows money arriving, which a
       person records. See invoice_sent above. */
    manual: true,
    params: [
      { key: "customer", label: "Customer name" },
      { key: "voucherNo", label: "Receipt voucher number" },
      { key: "amount", label: "Amount with currency", kind: "amount" },
      { key: "against", label: "What it is against" },
    ],
  },
  payment_due_reminder: {
    name: "payment_due_reminder",
    /* RUPEE-ONLY: the approved wording already prints ₹ (or INR) before
       the blank, so the blank takes a bare Indian-grouped number and the
       template may only describe an INR document. */
    money: "rupee",
    footer: FOOTER_REPLY,
    label: "Payment due in 3 days",
    when: "Three days before an invoice falls due",
    auto: "paymentDue",
    manual: true,
    params: [
      { key: "customer", label: "Customer name" },
      { key: "invoiceNo", label: "Invoice number" },
      { key: "amount", label: "Amount, bare", kind: "money" },
      { key: "dueOn", label: "Due date", kind: "date" },
    ],
  },
  payment_overdue_reminder: {
    name: "payment_overdue_reminder",
    /* RUPEE-ONLY: the approved wording already prints ₹ (or INR) before
       the blank, so the blank takes a bare Indian-grouped number and the
       template may only describe an INR document. */
    money: "rupee",
    footer: FOOTER_REPLY,
    label: "Payment overdue",
    when: "1, 7, 15 and 30 days overdue, then no more",
    auto: "paymentOverdue",
    manual: true,
    params: [
      { key: "customer", label: "Customer name" },
      { key: "invoiceNo", label: "Invoice number" },
      { key: "amount", label: "Amount, bare", kind: "money" },
      { key: "dueOn", label: "Due date", kind: "date" },
      { key: "daysOverdue", label: "Days overdue" },
    ],
  },
  payment_received: {
    name: "payment_received",
    /* RUPEE-ONLY: the approved wording already prints ₹ (or INR) before
       the blank, so the blank takes a bare Indian-grouped number and the
       template may only describe an INR document. */
    money: "rupee",
    footer: FOOTER_NOTICE,
    label: "Payment received",
    when: "A payment is recorded",
    auto: "paymentReceived",
    manual: true,
    params: [
      { key: "customer", label: "Customer name" },
      { key: "amount", label: "Amount, bare", kind: "money" },
      { key: "against", label: "Against" },
    ],
  },
  /* ── the foreign-currency halves ────────────────────────────────────
     THREE MESSAGES THAT EXIST TWICE AT META. A rupee template cannot
     describe a dirham invoice: ₹ is in the sentence Meta approved, so
     the figure would be stated in the wrong money to somebody being
     asked to pay it. These are the same messages with nothing before
     the amount blank. `fxFor` names the rupee half, and pickByCurrency
     chooses between them from the document's own currency -- never
     both for one document.

     EACH SHARES ITS PARENT'S SWITCH. Turning on "payment due reminders"
     is one decision; which half goes out is the invoice's business. */
  payment_due_reminder_fx: {
    name: "payment_due_reminder_fx",
    fresh: true,
    money: "currency",
    fxFor: "payment_due_reminder",
    auto: "paymentDue",
    footer: FOOTER_REPLY,
    label: "Payment due in 3 days (USD/AED)",
    when: "Three days before a dollar or dirham invoice falls due",
    manual: true,
    params: [
      { key: "customer", label: "Customer name" },
      { key: "invoiceNo", label: "Invoice number" },
      { key: "amount", label: "Amount with currency", kind: "amount" },
      { key: "dueOn", label: "Due date", kind: "date" },
    ],
  },
  payment_overdue_reminder_fx: {
    name: "payment_overdue_reminder_fx",
    fresh: true,
    money: "currency",
    fxFor: "payment_overdue_reminder",
    auto: "paymentOverdue",
    footer: FOOTER_REPLY,
    label: "Payment overdue (USD/AED)",
    when: "A dollar or dirham invoice is past its due date",
    manual: true,
    params: [
      { key: "customer", label: "Customer name" },
      { key: "invoiceNo", label: "Invoice number" },
      { key: "amount", label: "Amount with currency", kind: "amount" },
      { key: "dueOn", label: "Due date", kind: "date" },
      { key: "daysOverdue", label: "Days overdue" },
    ],
  },
  proforma_advance_reminder_fx: {
    name: "proforma_advance_reminder_fx",
    fresh: true,
    money: "currency",
    fxFor: "proforma_advance_reminder",
    footer: FOOTER_REPLY,
    label: "Advance reminder (USD/AED)",
    when: "Sent by hand from a dollar or dirham proforma",
    /* By hand only, like its rupee half. */
    manual: true,
    params: [
      { key: "customer", label: "Customer name" },
      { key: "proformaNo", label: "Proforma number" },
      { key: "amount", label: "Amount with currency", kind: "amount" },
      { key: "sharedOn", label: "Date shared", kind: "date" },
    ],
  },
  renewal_reminder: {
    name: "renewal_reminder",
    footer: FOOTER_REPLY,
    label: "Renewal reminder",
    when: "60, 30 and 7 days before a subscription renews",
    auto: "renewalReminder",
    manual: true,
    params: [
      { key: "customer", label: "Customer name" },
      { key: "product", label: "Product" },
      { key: "renewsOn", label: "Renewal date", kind: "date" },
    ],
  },

  /* ── asking for a review ────────────────────────────────────────────
     MANUAL ONLY, AND DELIBERATELY SO. Every other template here can be
     fired by the daily job; this one cannot and must not. A review is a
     favour asked of somebody who already paid us, and the judgement of
     whether this particular customer is in the mood to be asked is the
     salesperson's, not a cron schedule's. The ninety-day history in
     feedback_requests is the second guard behind that one.

     `fresh: true` is load-bearing: the loop below names a non-fresh
     template `<key>_v2` in Meta, and the template approved in this WhatsApp
     account is called customer_review_request exactly. Without this flag
     every send would ask Meta for customer_review_request_v2, which does
     not exist, and nothing would arrive while the template list looked
     perfect in WhatsApp Manager.

     ONE BLANK: the person's name, and nothing else.

     It was written here as two — name, then company — and the guard caught
     it before a single message went out. The preview came back "the
     approved wording uses 1 blank and the CRM fills 2" and refused the
     send. The approved wording names TechZoid in the sentence itself
     rather than through a blank, so there is no second one to fill.

     That is exactly what checkTemplate is for: Meta fixes the count when
     it approves the wording, and this list is compared against it before
     anything is sent. Without that comparison every send would have been
     rejected at Meta's end, in a log nobody reads, while this list and the
     template in WhatsApp Manager each looked perfectly reasonable on their
     own. If the approved wording is ever edited to take the company back,
     this list changes with it — not the other way round. */
  customer_review_request: {
    name: "customer_review_request",
    footer: FOOTER_REPLY,
    fresh: true,
    label: "Review request",
    when: "A salesperson asks a customer for a Google or Trustpilot review",
    manual: true,
    params: [
      { key: "customer", label: "Customer name" },
    ],
  },
};

/** Every template name, in the order the settings screen lists them. */
export const TEMPLATE_NAMES = Object.keys(TEMPLATES);

/** The settings key for a template's automatic switch. */
export const autoKeyOf = (name) => TEMPLATES[name]?.auto ?? "";


/**
 * Which half of a currency pair this document gets.
 *
 * Returns the template to actually send: the rupee half for an INR
 * document, the `_fx` half for anything else, and the name unchanged
 * for a template that has no second half. Either name can be passed in
 * -- the caller asks for the message, and this decides the half.
 */
export function pickByCurrency(templateName, currency) {
  const code = String(currency ?? "").trim().toUpperCase() || "INR";
  const spec = TEMPLATES[templateName];
  if (!spec) return templateName;
  if (spec.fxFor) return code === "INR" ? spec.fxFor : templateName;
  if (code === "INR") return templateName;
  const fx = Object.entries(TEMPLATES).find(([, t]) => t.fxFor === templateName);
  return fx ? fx[0] : templateName;
}

/** Whether this template may describe a document in this currency. */
export function currencyFits(templateName, currency) {
  const spec = TEMPLATES[templateName];
  if (!spec || !spec.money) return { ok: true, why: "" };
  const code = String(currency ?? "").trim().toUpperCase() || "INR";
  if (spec.money === "currency" || code === "INR") return { ok: true, why: "" };
  return { ok: false, why: "This template is for rupee documents only" };
}

/**
 * Everything that must be true before a send is attempted.
 *
 * WHY A SINGLE GATE. Meta refuses a wrong blank count, an empty blank
 * and a newline, each with a developer's error message, and a template
 * with a document header sent without its file arrives as a message
 * about a PDF that is not there. Checking here means the screen can say
 * what is wrong in words the person can act on, before anything leaves.
 */
export function checkSend(templateName, values = [], opts = {}) {
  const spec = TEMPLATES[templateName];
  if (!spec) return { ok: false, why: `There is no template called ${templateName}.` };
  if (values.length !== spec.params.length) {
    return {
      ok: false,
      why: `“${spec.label}” takes ${spec.params.length} values and was given ${values.length}.`,
    };
  }
  for (let i = 0; i < values.length; i += 1) {
    const v = String(values[i] ?? "");
    if (v.trim() === "") return { ok: false, why: `${spec.params[i].label} is empty, and Meta refuses an empty value.` };
    if (/[\n\r\t]/.test(v)) return { ok: false, why: `${spec.params[i].label} runs onto a second line.` };
  }
  if (spec.document && !opts.document) return { ok: false, why: "PDF missing" };
  const fits = currencyFits(templateName, opts.currency);
  if (!fits.ok) return fits;
  return { ok: true, why: "" };
}

/**
 * A phone number as Meta wants it: digits only, country code included.
 *
 * A ten-digit number is Indian and gets 91; anything longer is already
 * international and only loses its punctuation. A leading zero is a
 * domestic trunk prefix and is never part of the number Meta wants.
 */
export function waPhone(raw) {
  const digits = String(raw ?? "").replace(/[^0-9]/g, "").replace(/^0+/, "");
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

/**
 * Turn named facts into the ordered list of strings Meta wants.
 *
 * Returns `{ values, missing }`: `missing` names the facts that fell back,
 * so a preview can say "we do not have a quotation number for this" rather
 * than quietly sending the word "your quotation" to a customer.
 */
export function buildParams(templateName, facts = {}) {
  const template = TEMPLATES[templateName];
  if (!template) return { values: [], missing: [], error: `There is no template called ${templateName}.` };

  const values = [];
  const missing = [];

  for (const param of template.params) {
    const raw = facts[param.key];
    let text = "";

    if (raw !== undefined && raw !== null && String(raw).trim() !== "") {
      if (param.kind === "date") text = waText(waDate(raw), 40);
      else if (param.kind === "money") text = waText(waMoney(raw), 40);
      /* A MONEY BLANK THAT MUST ALREADY CARRY ITS CURRENCY.
         factsFor() formats these with money(), which puts the code in
         front: "AED 4,500". A bare number reaching here means a caller
         skipped that, and sending "4,500" to a customer in Dubai against
         a dirham invoice is a figure they cannot read -- and against a
         dollar one it understates by a factor of eighty. So this does
         not quietly format it: a value with no three-letter code is left
         empty, which puts the blank in `missing` and stops the send. A
         refused send is recoverable; a wrong number in writing is not. */
      else if (param.kind === "amount") {
        text = /^[A-Z]{3} /.test(String(raw).trim()) ? waText(raw, 40) : "";
      }
      else if (Array.isArray(raw)) text = waList(raw);
      else text = waText(raw);
    }

    if (!text) missing.push(param.key);
    values.push(text);
  }

  return { values, missing };
}

/**
 * Fill the approved wording for a preview.
 *
 * `body` is the text as Meta holds it, with {{1}} … {{n}} in it. This only
 * substitutes; it never invents a sentence. When the approved wording could
 * not be read, the caller shows the parameters on their own and says so.
 */
export function fillBody(body, values) {
  return String(body ?? "").replace(/\{\{\s*(\d+)\s*\}\}/g, (whole, n) => {
    const value = values[Number(n) - 1];
    return value === undefined ? whole : String(value);
  });
}

/**
 * The approved templates, read from the WhatsApp Business account.
 *
 * WHY ASK META RATHER THAN KEEP A COPY. The words belong to the approved
 * template; a copy here would be a second source of truth and the first
 * edit in Meta's console would make the preview a lie. This also surfaces
 * the two failures that otherwise show up as a silently unsent message: a
 * template that is not approved yet, and one whose parameter count does not
 * match what this file sends.
 *
 * Returns { ok: true, templates: {...} } or { ok: false, error } — never
 * throws, because a preview that cannot reach Meta should still show the
 * parameters.
 */
/**
 * The same, remembered for a few minutes.
 *
 * WHY: the daily reminder run can send two hundred messages, and each one
 * wants the approved wording so the log holds what the customer actually
 * read. Asking Meta two hundred times for the same answer is two hundred
 * round trips and a rate limit waiting to happen. The wording changes when
 * somebody edits a template in Meta and waits for it to be approved again,
 * which is not a thing that happens between two messages in one run.
 *
 * ONLY SUCCESSES ARE KEPT. A failure must be tried again — otherwise one
 * blip would leave every message in the run with no words recorded.
 */
let cached = { at: 0, key: "", result: null };

export async function approvedTemplates({ token, wabaId, fetchImpl = fetch, maxAgeMs = 600_000 } = {}) {
  const key = String(wabaId ?? "");
  const now = Date.now();
  if (cached.result && cached.key === key && now - cached.at < maxAgeMs) return cached.result;

  const result = await readApprovedTemplates({ token, wabaId, fetchImpl });
  if (result.ok) cached = { at: now, key, result };
  return result;
}

/** For tests, and for anything that has just changed a template in Meta. */
export function forgetApprovedTemplates() {
  cached = { at: 0, key: "", result: null };
}

export async function readApprovedTemplates({ token, wabaId, fetchImpl = fetch } = {}) {
  if (!token || !wabaId) {
    return { ok: false, error: "The WhatsApp Business account id or token is not set on the server." };
  }
  try {
    const url = `https://graph.facebook.com/v25.0/${encodeURIComponent(wabaId)}/message_templates`
      + "?fields=name,status,language,components&limit=100";
    const resp = await fetchImpl(url, { headers: { Authorization: `Bearer ${token}` } });
    const result = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      return { ok: false, error: metaError(result) || "Meta would not list the templates." };
    }

    const templates = {};
    for (const row of result?.data ?? []) {
      const body = (row?.components ?? []).find((c) => String(c?.type).toUpperCase() === "BODY");
      const text = String(body?.text ?? "");
      /* The header Meta actually holds, which decides whether a file may
         be sent with this template at all. A template created body-only
         refuses a document; one created with a document header refuses to
         go without one. Either way the message fails at send time, which
         is the worst place to find out. */
      const header = (row?.components ?? []).find((c) => String(c?.type).toUpperCase() === "HEADER");
      templates[row.name] = {
        name: row.name,
        status: String(row.status ?? "").toUpperCase(),
        language: row.language ?? "",
        headerFormat: String(header?.format ?? "").toUpperCase(),
        body: text,
        /* The highest {{n}} the approved wording actually uses. */
        placeholders: Math.max(0, ...[...text.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1]))),
      };
    }
    return { ok: true, templates };
  } catch (err) {
    return { ok: false, error: `Could not reach Meta. ${err?.message ?? ""}`.trim() };
  }
}

/**
 * What is wrong with a template, if anything, before anybody relies on it.
 *
 * Checked against what Meta says rather than against hope: a template that
 * is still in review, or that was edited to take five parameters while this
 * file sends four, fails at send time with an error nobody is watching for.
 */
export function checkTemplate(templateName, approved) {
  const mine = TEMPLATES[templateName];
  if (!mine) return { ok: false, problem: `There is no template called ${templateName}.` };
  if (!approved) return { ok: false, problem: "Not found in the WhatsApp Business account." };
  if (approved.status !== "APPROVED") {
    return { ok: false, problem: `Meta has it as ${approved.status.toLowerCase() || "not approved"}.` };
  }
  if (approved.placeholders !== mine.params.length) {
    return {
      ok: false,
      problem: `The approved wording uses ${approved.placeholders} blank${approved.placeholders === 1 ? "" : "s"}`
        + ` and the CRM fills ${mine.params.length}.`,
    };
  }

  /* THE LANGUAGE HAS TO MATCH EXACTLY. Every send names the code "en", and
     Meta treats "en", "en_US" and "en_GB" as three different templates —
     so a template approved under the wrong one is not found at send time
     and the message simply does not go. The template list looks perfect in
     WhatsApp Manager while nothing arrives, which is a bad afternoon. */
  if (approved.language && approved.language !== SEND_LANGUAGE) {
    return {
      ok: false,
      problem: `It is approved in "${approved.language}" and the CRM sends "${SEND_LANGUAGE}". `
        + `Meta treats those as different templates, so nothing would arrive. `
        + `Create it again under the plain English (${SEND_LANGUAGE}) entry.`,
    };
  }

  /* AND SO DOES THE HEADER. A template with a document header cannot be
     sent without a file; one without a header cannot be sent with one. The
     CRM decides which it sends by what is in this file, so a mismatch here
     means every send of it fails. */
  const wantsDocument = !!mine.document;
  const hasDocument = approved.headerFormat === "DOCUMENT";
  if (wantsDocument && !hasDocument) {
    return {
      ok: false,
      problem: approved.headerFormat
        ? `The CRM attaches a file to this one, but Meta has it with a ${approved.headerFormat.toLowerCase()} header.`
        : "The CRM attaches a file to this one, but Meta has it with no header. "
          + "Create it again with Header → Media → Document.",
    };
  }
  if (!wantsDocument && hasDocument) {
    return {
      ok: false,
      problem: "Meta has this one with a document header, but the CRM sends it as text. "
        + "A template with a header cannot be sent without a file, so nothing would arrive.",
    };
  }

  return { ok: true, problem: "" };
}

/**
 * WHAT EACH ONE IS CALLED IN META, and what it used to be called.
 *
 * The names inside this CRM do not change: they are the keys of the switches
 * a company has already set, the `template` written against every message
 * ever sent, and what the screens look messages up by. Renaming them would
 * rewrite history and silently turn switches off.
 *
 * What changed is the name AT META. The templates were resubmitted as
 * `_v2`, so that is what goes on the wire — with the old name kept beside it
 * because the new ones are in review and a message must still go out in the
 * meantime. `sendMessage` tries the new name and falls back to the old one
 * when Meta says it does not have it.
 *
 * A TEMPLATE THAT NEVER HAD A FIRST VERSION gets neither: the proforma
 * three were created once, under their own names, so there is no `_v2` to
 * prefer and no older name to fall back to. Giving them one anyway would
 * mean every send asking Meta for a name nobody ever submitted, failing,
 * and then asking for the real one — two round trips and a misleading line
 * in the log for every message.
 */
for (const [key, spec] of Object.entries(TEMPLATES)) {
  const resubmitted = !spec.fresh;
  spec.metaName = resubmitted ? `${key}_v2` : key;
  /* NEVER A FALLBACK. The _v2 wording is what is approved at Meta; the
     name without the suffix is either gone or holds older wording whose
     blanks no longer match what this table sends. Retrying under it
     would fill the right values into the wrong sentence and report
     success, which is worse than the refusal it replaced. */
  spec.legacyName = "";
}

/* THE QUOTATION MESSAGE CARRIES THE QUOTATION. `quotation_sent_v2` is
   created in Meta with a document header, so every send of it must have the
   PDF; without one there is nothing to do but send the old text-only
   template instead. The follow-up stays text-only in both versions — it goes
   out from the 10am job, where there is no browser and so no way to render a
   quotation. */
TEMPLATES.quotation_sent.document = { kind: "Quotation", numberFrom: "quoteNo" };

/* AND THE PROFORMA MESSAGE CARRIES THE PROFORMA, for the same reason and
   with one difference that matters: it has no older text-only version to
   drop back to. A proforma is a request for money and the document is the
   request, so a message announcing one without it attached is worse than
   no message — `nameFor` refuses rather than sending a bare sentence. */
TEMPLATES.proforma_sent.document = { kind: "Proforma", numberFrom: "proformaNo" };

/* The profile PDF, named for what it is. `numberFrom` names no fact,
   so the file is "CompanyProfile_TechZoid.pdf" — the fallback in
   documentName, which is right here: a company profile has no number
   and inventing one would be odder than leaving it out. */
TEMPLATES.company_profile.document = { kind: "CompanyProfile", numberFrom: "senderCompany" };

/** Does the name Meta knows this by take a document header? */
export const needsDocument = (templateName) => !!TEMPLATES[templateName]?.document;

/**
 * Which name to try at Meta, and what to try if that one is not there.
 *
 * THE NEW NAMES ARE IN REVIEW. `quotation_sent_v2` and the rest were
 * resubmitted and Meta takes its time; until each is approved, sending it
 * comes back as "template name does not exist". So every send names the new
 * one, and `sendMessage` falls back once to the old one when Meta says it
 * does not have it. Nothing has to be edited on the day a review finishes —
 * the next message simply goes out on the new template.
 *
 * THE QUOTATION MESSAGE IS THE ONE EXCEPTION, because its new version
 * carries the PDF in a header and its old version does not. With a PDF in
 * hand, the new name is tried and the old one is the fallback, sent without
 * the attachment. With no PDF there is no point trying: a template with a
 * header cannot be sent without a file, so the old name is used directly.
 */
export function nameFor(templateName, { hasPdf = false } = {}) {
  const spec = TEMPLATES[templateName];
  if (!spec) return { meta: "", legacy: "", wantsPdf: false, why: `There is no template called ${templateName}.` };

  if (spec.document && !hasPdf) {
    /* NOTHING TO FALL BACK TO. A template created once, with a header, has
       no text-only twin — naming it without a file is refused by Meta, and
       naming nothing at all would reach `sendTemplate` as an empty string
       and come back as "No WhatsApp template was named", which tells the
       person at the screen nothing about what went wrong. */
    if (!spec.legacyName) {
      return {
        meta: "",
        legacy: "",
        wantsPdf: false,
        why: `“${spec.label}” carries the document itself, so it cannot be sent without one.`,
      };
    }
    return {
      meta: spec.legacyName,
      legacy: "",
      wantsPdf: false,
      why: "the quotation PDF could not be built, so the message goes without it",
    };
  }
  return { meta: spec.metaName, legacy: spec.legacyName, wantsPdf: !!spec.document, why: "" };
}

/** What the attached file is called, as the customer sees it. */
export function documentName(number, kind = "Quotation") {
  const clean = String(number ?? "").trim().replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  const label = String(kind ?? "").trim().replace(/[^A-Za-z0-9]+/g, "") || "Quotation";
  return `${label}_${clean || "TechZoid"}.pdf`;
}

/**
 * The file a message carries, named from the record it is about.
 *
 * WHY THE TEMPLATE DECIDES AND NOT THE SENDER. "Quotation_…pdf" arriving on
 * a customer's phone attached to a proforma invoice is the same mistake as
 * the wording calling it a quotation, in the one part of the message they
 * are most likely to keep. Each template that carries a file says which
 * fact holds its number and what the file is called, beside the template
 * itself, rather than the sender guessing from the record type.
 */
export function documentFor(templateName, facts = {}) {
  const spec = TEMPLATES[templateName];
  const doc = spec?.document;
  if (!doc) return "";
  if (doc === true) return documentName(facts.quoteNo);
  return documentName(facts[doc.numberFrom], doc.kind);
}

/** Meta's error wording, dug out of whichever shape it arrived in. */
export function metaError(result) {
  const e = result?.error ?? {};
  return String(e.error_user_title ? `${e.error_user_title}: ${e.error_user_msg ?? ""}` : e.message ?? "").trim();
}

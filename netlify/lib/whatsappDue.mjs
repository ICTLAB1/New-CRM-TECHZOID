import {
  awaitingAnswer, daysOverdue, followUpDueToday, paymentDueToday, paymentOverdueToday,
  remindersAllowed, stillOwed,
} from "./whatsappSchedule.mjs";

/**
 * What a WhatsApp reminder is due on today, as a list, deciding nothing else.
 *
 * WHY THIS IS NOT INSIDE THE 10AM JOB ANY MORE. It was, and the screens had
 * no way to ask the same question. Every one of the eight switches starts
 * off, so on most installations the job correctly sends nothing and a
 * salesperson has no idea that four customers are three days into an
 * unanswered quotation. The obvious fix -- a screen that works out what is
 * due -- would have been the second copy of these rules, and the day the
 * two disagreed the list would have shown a chase the job had already sent,
 * or hidden one it had not.
 *
 * So the decision lives here once. The job walks this list and sends; the
 * follow-ups screen walks the same list and offers each as a button. They
 * cannot drift, because there is nothing to drift from.
 *
 * IT DECIDES WHAT IS DUE, NOT WHAT MAY BE SENT. Consent, the switches and
 * the already-sent-today rule are settled in whatsappSender.mjs, for every
 * path, and the database's unique index is what actually guarantees a
 * customer is not messaged twice. A row appearing here means "this would be
 * the right message today", never "send this".
 *
 * THE RUPEE/FOREIGN CHOICE IS NOT MADE HERE EITHER. Each row names the
 * message; sendMessage picks the half from the document's own currency, so
 * this file never has to know which currencies exist.
 */

/** A quotation nobody has answered, three days on. */
export function quotationsDue(quotes, today) {
  const out = [];
  for (const quote of quotes ?? []) {
    const d = quote.data ?? {};
    if (!awaitingAnswer(d.status)) continue;
    const sentOn = String(d.sentAt ?? d.date ?? "").slice(0, 10);
    if (!followUpDueToday(sentOn, today)) continue;
    out.push({
      template: "quotation_followup", recordType: "quote", recordId: quote.id,
      customerId: quote.customer_id, trigger: "daily:quotation_followup",
      extra: { today },
      /* For the screen only: what a person needs to recognise the row
         without opening it. The sender reads its own facts from the
         record and ignores these. */
      about: { number: String(d.number ?? ""), sentOn, why: "No answer in three days" },
    });
  }
  return out;
}

/**
 * A proforma nobody has answered.
 *
 * SEPARATE FROM THE QUOTATION WALK, as it was in the job, and for the same
 * reason: a proforma is a request for payment and will grow its own rules
 * about when chasing stops. A shared function with a flag is how one
 * document type quietly starts behaving like the other.
 *
 * NOT THE ADVANCE REMINDER, which names a figure. A document's total is
 * computed where the document is drawn, so the only message that can be
 * offered from a list is the one that chases the document.
 */
export function proformasDue(proformas, today) {
  const out = [];
  for (const proforma of proformas ?? []) {
    const d = proforma.data ?? {};
    if (!awaitingAnswer(d.status)) continue;
    const sentOn = String(d.sentAt ?? d.date ?? "").slice(0, 10);
    if (!followUpDueToday(sentOn, today)) continue;
    out.push({
      template: "proforma_followup", recordType: "proforma", recordId: proforma.id,
      customerId: proforma.customer_id, trigger: "daily:proforma_followup",
      extra: { today },
      about: { number: String(d.number ?? ""), sentOn, why: "No answer in three days" },
    });
  }
  return out;
}

/** An invoice coming due in three days, or one already past its date. */
export function paymentsDue(bills, today) {
  const out = [];
  for (const bill of bills ?? []) {
    if (!stillOwed(bill) || !remindersAllowed(bill, today)) continue;
    const due = String(bill.due_date ?? "").slice(0, 10);

    if (paymentDueToday(due, today)) {
      out.push({
        template: "payment_due_reminder", recordType: "bill", recordId: bill.id,
        customerId: bill.customer_id, trigger: "daily:payment_due",
        extra: { today },
        about: { number: String(bill.invoice_no ?? ""), dueOn: due, why: "Falls due in three days" },
      });
      continue;
    }

    if (paymentOverdueToday(due, today)) {
      const late = daysOverdue(due, today);
      out.push({
        template: "payment_overdue_reminder", recordType: "bill", recordId: bill.id,
        customerId: bill.customer_id, trigger: "daily:payment_overdue",
        extra: { today, daysOverdue: late },
        about: { number: String(bill.invoice_no ?? ""), dueOn: due, why: `${late} days overdue` },
      });
    }
  }
  return out;
}

/**
 * Everything due for one company today, in the order a person would work it.
 *
 * MONEY FIRST. An overdue invoice is worth more attention than an
 * unanswered quotation, and a list that opens with the chases nobody has
 * to make today is a list people stop opening.
 */
export async function dueToday(admin, companyId, today) {
  const read = async (table, select, extraEq = null) => {
    let q = admin.from(table).select(select).eq("company_id", companyId);
    if (extraEq) q = q.eq(extraEq[0], extraEq[1]);
    const { data, error } = await q;
    if (error) {
      /* A table that will not read is reported, not guessed at: an empty
         list here would read on the screen as "nothing to chase". */
      return { rows: [], problem: `${table} could not be read — ${error.message}` };
    }
    return { rows: data ?? [], problem: "" };
  };

  const bills = await read("payment_bills", "*", ["status", "open"]);
  const quotes = await read("quotes", "id, customer_id, data");
  const proformas = await read("proformas", "id, customer_id, data");

  return {
    items: [
      ...paymentsDue(bills.rows, today),
      ...quotationsDue(quotes.rows, today),
      ...proformasDue(proformas.rows, today),
    ],
    problems: [bills.problem, quotes.problem, proformas.problem].filter(Boolean),
  };
}

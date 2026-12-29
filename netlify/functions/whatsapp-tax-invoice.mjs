import { fail, guard, json, readJson } from "../lib/http.mjs";
import { adminClient, signedInProfile } from "../lib/auth.mjs";
import { str } from "../lib/validate.mjs";
import { planInvoiceWhatsApp, senderBody } from "../lib/invoiceWhatsApp.mjs";
import { invoiceLinkFor, mintInvoiceToken } from "../lib/invoicePdfLink.mjs";
import { SENDER_URL } from "../lib/taxInvoiceTemplate.mjs";

/**
 * "Send the tax invoice on WhatsApp."
 *
 *   preview  the values and the file name, without sending
 *   send     the same, actually sent
 *
 * ── WHY NO TAX INVOICE EVER ARRIVED ──────────────────────────────────
 *
 * REPORTED: "tax invoices are not reaching customers on WhatsApp."
 *
 * They were not reaching Meta either. This handler used to POST to a
 * relay at wa.techzoidtechnologies.com, in that relay's own body shape,
 * keyed by WA_SENDER_API_KEY — which is not set — and needing
 * CRM_PUBLIC_URL to build a public link for Meta to fetch, which is not
 * set either. It returned 500 at one of those two guards before any
 * request was made. There was no Meta response to read, no error code
 * and no wamid, because nothing ever left the building.
 *
 * Both are now set, and the three real faults behind them are fixed:
 * the currency never chose the template, no failure was ever visible,
 * and the send was written where the delivery webhook never looks.
 *
 * ── THE RELAY STAYS, DELIBERATELY ────────────────────────────────────
 *
 * It would be less fragile to hand Meta the PDF bytes and skip the link
 * entirely. We do not, BECAUSE THE SENDER LOGS EVERY OUTBOUND MESSAGE
 * INTO THE ADMIN'S CHAT PANEL and a direct send would bypass it. A
 * message that reaches the customer but appears nowhere internally is
 * worse than the bug this replaces.
 *
 * The price is the header LINK, which Meta fetches itself: public
 * HTTPS, live when Meta reaches for it, served as a PDF, or the send is
 * accepted and fails afterwards (131053). /api/invoice-pdf?t=<token>
 * was checked from outside — public, nothing in front of it — and the
 * token is good for 48 hours. It needs JWT_SECRET to be minted; without
 * it this refuses rather than sending a link that cannot be verified.
 *
 * ── NO FAILURE IS SILENT ─────────────────────────────────────────────
 *
 * Every outcome — refused before sending, refused by Meta, or accepted —
 * is written to whatsapp_messages against this bill, with Meta's own
 * code and message where there is one. That is the table the delivery
 * webhook updates by wamid, so "sent" later becomes "delivered" or
 * "failed" on the same row. The previous code logged into the bill's own
 * JSON, which the webhook has never looked at, so even a send that did
 * leave could never have reported back.
 *
 * ── ONLY FOR AN ISSUED INVOICE, AND NEVER BY ITSELF ──────────────────
 *
 * tax_invoice_notification is approved as UTILITY. Using it for a
 * renewal, an AMC, an offer or a payment nudge gets it re-categorised as
 * MARKETING, which costs more, needs its own opt-in and drags the
 * number's quality rating with it. A person presses the button, reads
 * the values, and confirms. Nothing here runs on a timer.
 */

/** The Sender should answer in a second or two; it is not a long job. */
const TIMEOUT_MS = 20_000;

export async function handler(event) {
  const stop = guard(event);
  if (stop) return stop;

  const who = await signedInProfile(event);
  if (!who) return fail(event, 403, "Sign in required.");

  const body = readJson(event) ?? {};
  const mode = body.mode === "send" ? "send" : "preview";
  const billId = str(body.billId, 64);
  if (!billId) return fail(event, 400, "Which invoice?");

  let admin;
  try {
    admin = adminClient();
  } catch (err) {
    return fail(event, 500, "WhatsApp is not configured on the server yet.", err?.message);
  }

  /* THE RECORD, READ AS THE SERVER. The browser named an id and nothing
     else: a browser that could supply the name, the amount or the number
     could send any customer any text inside an approved UTILITY
     template. The preview a person confirms is built by this code from
     this row, so what they approved is what goes. */
  let bill;
  try {
    const { data, error } = await admin
      .from("payment_bills")
      .select("id, invoice_no, invoice_date, due_date, amount, currency, customer_id, customer_name, phone, company_id")
      .eq("id", billId)
      .limit(1);
    if (error) throw new Error(error.message);
    bill = (data ?? [])[0] ?? null;
  } catch (err) {
    return fail(event, 500, "That invoice could not be read.", err?.message);
  }
  if (!bill) return fail(event, 404, "That invoice is no longer here.");

  /* IS THERE ACTUALLY A PDF? The rupee template carries the document
     itself, and one sent without its file arrives as a message about a
     PDF that is not there. Checked before the send, not after it. */
  let file = null;
  try {
    const { data } = await admin
      .from("attachments")
      .select("path, name")
      .eq("record_type", "payment_bill")
      .eq("record_id", billId)
      .eq("kind", "Invoice")
      .order("created_at", { ascending: false })
      .limit(1);
    file = (data ?? [])[0] ?? null;
  } catch {
    /* Cannot tell, which the plan below turns into a refusal rather than
       a send with nothing attached. */
    file = null;
  }

  const plan = planInvoiceWhatsApp({
    customerName: bill.customer_name,
    invoiceNo: bill.invoice_no,
    invoiceDate: str(bill.invoice_date, 32),
    amount: bill.amount,
    currency: str(bill.currency, 8),
    dueDate: str(bill.due_date, 32),
    phone: bill.phone,
  }, { hasDocument: !!file?.path });

  if (!plan.ok) {
    /* NAMED, NOT COUNTED. "Something is missing" sends somebody hunting
       through a form; this says which box to fill. Recorded too, so a
       refusal is visible on the customer rather than only in the dialog
       of whoever happened to press the button. */
    if (mode === "send") {
      await record(admin, { bill, who, plan: null, reason: plan.why });
    }
    return json(event, 200, { ok: false, missing: [plan.why] });
  }

  const preview = {
    ok: true,
    to: plan.to,
    name: plan.values[0],
    template: plan.templateName,
    language: plan.language,
    variables: plan.values,
    filename: plan.needsDocument ? plan.filename : "",
    currency: plan.currency,
  };

  if (mode === "preview") return json(event, 200, preview);

  const key = String(process.env.WA_SENDER_API_KEY ?? "").trim();
  if (!key) {
    const why = "The WhatsApp Sender key is not set on the server. An admin needs to add WA_SENDER_API_KEY.";
    await record(admin, { bill, who, plan, reason: why });
    return json(event, 200, { ...preview, sent: false, error: why });
  }

  /* ── the link Meta will fetch ─────────────────────────────────────
     Only for the template that declares a header. invoice_sent does
     not, and a header sent to a template without one is refused. */
  let link = "";
  if (plan.needsDocument) {
    link = invoiceLinkFor(mintInvoiceToken(billId));
    if (!link) {
      const why = "The server cannot build a public link to the invoice PDF. An admin needs to set CRM_PUBLIC_URL and JWT_SECRET.";
      await record(admin, { bill, who, plan, reason: why });
      return json(event, 200, { ...preview, sent: false, error: why });
    }
  }

  let answer;
  let status = 0;
  try {
    const response = await fetch(SENDER_URL, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": key },
      body: JSON.stringify(senderBody(plan, link)),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    status = response.status;
    answer = await response.json().catch(() => ({}));
  } catch (err) {
    /* The key is in the request this failed on. The message is ours. */
    console.error("whatsapp-tax-invoice: the Sender could not be reached —", err?.name ?? err);
    const why = "The WhatsApp Sender could not be reached. Try again.";
    await record(admin, { bill, who, plan, reason: why });
    return json(event, 200, { ...preview, sent: false, error: why });
  }

  const wamid = str(answer?.wamid, 200);

  /* A NON-200 IS A FAILURE EVEN WITHOUT AN {error}, and an {error} is a
     failure even with a 200. Either alone would let a send that never
     happened be reported as one that did. */
  if (status < 200 || status >= 300 || answer?.error || !wamid) {
    const why = str(answer?.error, 300)
      || (status && (status < 200 || status >= 300)
        ? `The WhatsApp Sender refused that message (${status}).`
        : "The WhatsApp Sender did not accept that message.");
    await record(admin, { bill, who, plan, reason: why });
    return json(event, 200, { ...preview, sent: false, error: why });
  }

  await record(admin, { bill, who, plan, wamid });

  return json(event, 200, { ...preview, sent: true, wamid });
}

/**
 * Write down what happened, where the delivery webhook can find it.
 *
 * A send nobody can account for afterwards is one that gets made twice,
 * and a failure nobody can see is a message that silently never arrived.
 * The row goes in whatsapp_messages keyed by wamid, because that is what
 * the webhook updates when Meta reports delivered or failed — a status
 * for a message with no row here is dropped on the floor.
 *
 * `plan` is null when the send was refused before one could be built.
 */
async function record(admin, { bill, who, plan, wamid = "", reason = "", code = 0 }) {
  try {
    await admin.from("whatsapp_messages").insert({
      company_id: bill.company_id,
      direction: "out",
      customer_id: bill.customer_id || null,
      phone: plan?.to || str(bill.phone, 20) || "",
      contact_name: str(bill.customer_name, 120),
      template: plan?.templateName ?? "",
      params: plan?.values ?? [],
      document_name: plan?.needsDocument ? plan.filename : "",
      status: wamid ? "sent" : "failed",
      wa_message_id: wamid || null,
      error: reason ? `${code ? `[${code}] ` : ""}${reason}`.slice(0, 500) : "",
      trigger: "manual",
      record_type: "payment_bill",
      record_id: bill.id,
      sent_by: who?.user?.id ?? null,
    });
  } catch (err) {
    /* The message has gone, or has failed, either way for real. Failing
       the request now would have somebody send it a second time. */
    console.error("whatsapp-tax-invoice: could not record the attempt —", err?.message ?? err);
  }
}

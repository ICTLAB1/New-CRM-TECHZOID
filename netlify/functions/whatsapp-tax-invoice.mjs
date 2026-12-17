import { fail, guard, json, readJson } from "../lib/http.mjs";
import { adminClient, signedInProfile } from "../lib/auth.mjs";
import { str } from "../lib/validate.mjs";
import { invoiceLinkFor, mintInvoiceToken } from "../lib/invoicePdfLink.mjs";
import { SENDER_URL, planTaxInvoice, senderRequest } from "../lib/taxInvoiceTemplate.mjs";

/**
 * "Send the tax invoice on WhatsApp."
 *
 *   preview  the five values and the file name, without sending
 *   send     the same, actually sent
 *
 * ── THE BROWSER NAMES THE BILL AND NOTHING ELSE ──────────────────────
 *
 * Every value in the message is read back out of the bill here. A browser
 * that could supply the customer's name, the amount or the number could
 * send any customer any text inside an approved UTILITY template — which
 * is both a way to message strangers and a way to get the template
 * re-categorised. The preview a person confirms is built by this same
 * code from this same row, so what they approved is what goes.
 *
 * ── ONLY FOR AN ISSUED INVOICE ───────────────────────────────────────
 *
 * `tax_invoice_notification` is approved as UTILITY. It is for an invoice
 * that exists, with a PDF filed against it. Never for a renewal, an AMC,
 * an offer or a payment nudge: Meta re-categorises a template used that
 * way as MARKETING, which costs more, needs its own opt-in, and drags the
 * number's quality rating with it.
 *
 * ── NEVER BY ITSELF ──────────────────────────────────────────────────
 *
 * There is no automatic path into this. A person presses the button,
 * reads the five values, and confirms.
 *
 * ── THE KEY ──────────────────────────────────────────────────────────
 *
 * WA_SENDER_API_KEY, from the environment, read at the moment of sending
 * and never returned, logged, or echoed in an error.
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

  /* THE RECORD, READ AS THE SERVER. The browser named an id; whether this
     person may see it is the policies' business, so it is read back as
     them first and only then used. */
  let bill;
  try {
    const { data, error } = await admin
      .from("payment_bills")
      .select("id, invoice_no, invoice_date, due_date, amount, currency, customer_name, phone, company_id")
      .eq("id", billId)
      .limit(1);
    if (error) throw new Error(error.message);
    bill = (data ?? [])[0] ?? null;
  } catch (err) {
    return fail(event, 500, "That invoice could not be read.", err?.message);
  }
  if (!bill) return fail(event, 404, "That invoice is no longer here.");

  const plan = planTaxInvoice({
    customerName: bill.customer_name,
    invoiceNo: bill.invoice_no,
    invoiceDate: str(bill.invoice_date, 32),
    amount: bill.amount,
    dueDate: str(bill.due_date, 32),
    phone: bill.phone,
  });

  if (!plan.ok) {
    /* NAMED, NOT COUNTED. "Something is missing" sends somebody hunting
       through a form; this says which boxes to fill. */
    return json(event, 200, { ok: false, missing: plan.missing });
  }

  /* IS THERE ACTUALLY A PDF? Meta fetches the link and fails the message
     if it 404s, and the customer then gets nothing with no explanation.
     Checked before the send, not discovered after it. */
  let hasFile = false;
  try {
    const { data } = await admin
      .from("attachments")
      .select("id")
      .eq("record_type", "payment_bill")
      .eq("record_id", billId)
      .eq("kind", "Invoice")
      .limit(1);
    hasFile = (data ?? []).length > 0;
  } catch {
    /* Treated as "cannot tell", which the next check turns into a
       refusal rather than a send with a dead link. */
    hasFile = false;
  }
  if (!hasFile) {
    return json(event, 200, {
      ok: false,
      missing: ["the invoice PDF — upload it against this bill first"],
    });
  }

  const token = mintInvoiceToken(billId);
  const link = invoiceLinkFor(token);
  if (!link) {
    return fail(event, 500, "The server cannot build a link to the invoice PDF yet. An admin needs to finish the setup.");
  }

  const preview = {
    ok: true,
    to: plan.to,
    name: plan.name,
    template: plan.template,
    language: plan.language,
    variables: plan.variables,
    filename: plan.filename,
  };

  if (mode === "preview") return json(event, 200, preview);

  const key = String(process.env.WA_SENDER_API_KEY ?? "").trim();
  if (!key) {
    return fail(event, 500, "The WhatsApp Sender key is not set on the server. An admin needs to add WA_SENDER_API_KEY.");
  }

  let answer;
  try {
    const response = await fetch(SENDER_URL, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": key },
      body: JSON.stringify(senderRequest(plan, link)),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    answer = await response.json().catch(() => ({}));
    if (!response.ok && !answer?.error) {
      answer = { error: `The WhatsApp Sender refused that message (${response.status}).` };
    }
  } catch (err) {
    /* The key is in the request this failed on. The message is ours. */
    console.error("whatsapp-tax-invoice: the Sender could not be reached —", err?.name ?? err);
    return fail(event, 502, "The WhatsApp Sender could not be reached. Try again.");
  }

  if (answer?.error || answer?.ok !== true) {
    return json(event, 200, {
      ...preview,
      sent: false,
      error: str(answer?.error, 300) || "The WhatsApp Sender did not accept that message.",
    });
  }

  const wamid = str(answer.wamid, 200);

  /* WHAT WENT, WHEN AND BY WHOM, on the bill. A send nobody can account
     for afterwards is one that gets made twice. */
  try {
    const { data } = await admin.from("payment_bills").select("data").eq("id", billId).limit(1);
    const blob = (data ?? [])[0]?.data ?? {};
    const log = Array.isArray(blob.whatsappSends) ? blob.whatsappSends : [];
    await admin.from("payment_bills").update({
      data: {
        ...blob,
        whatsappSends: [...log.slice(-19), {
          at: new Date().toISOString(),
          by: who.user?.id ?? "",
          byName: str(who.profile?.name, 120),
          to: plan.to,
          wamid,
          status: "accepted",
          template: plan.template,
        }],
      },
    }).eq("id", billId);
  } catch (err) {
    /* The message has gone. Failing the request now would have somebody
       send it a second time. */
    console.error("whatsapp-tax-invoice: sent but could not be logged —", err?.message ?? err);
  }

  return json(event, 200, { ...preview, sent: true, wamid });
}

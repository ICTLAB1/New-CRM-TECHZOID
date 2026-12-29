import { fail, guard, json, readJson } from "../lib/http.mjs";
import { adminClient, signedInProfile } from "../lib/auth.mjs";
import { str } from "../lib/validate.mjs";
import { planInvoiceWhatsApp } from "../lib/invoiceWhatsApp.mjs";
import { metaConfigured, sendTemplate, uploadDocument } from "../lib/whatsappMeta.mjs";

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
 * It now goes to the Graph API through whatsappMeta.mjs, which was
 * already here, already correct, and used by every other send.
 *
 * ── THE PDF GOES TO META, NOT A LINK TO IT ───────────────────────────
 *
 * The old design asked Meta to fetch a URL. That is the commonest way a
 * document template fails (131053): the link must be public HTTPS, live
 * at the moment Meta reaches for it, and served as a PDF — and when it
 * is not, the send still looks accepted and the failure arrives later,
 * if anyone is watching. Uploading the bytes first removes that class of
 * failure outright: the media id cannot expire in the second between the
 * upload and the send, and nothing outside has to be reachable.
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

/** A tax invoice is a few hundred kilobytes. This is a sanity bound. */
const MAX_PDF_BYTES = 10 * 1024 * 1024;

/** How long a signed read of the stored PDF stays good. Seconds. */
const READ_SECONDS = 300;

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

  if (!metaConfigured()) {
    const why = "WhatsApp is not connected on the server. An admin needs to set WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID.";
    await record(admin, { bill, who, plan, reason: why });
    return json(event, 200, { ...preview, sent: false, error: why });
  }

  /* ── the PDF, handed to Meta itself ──────────────────────────────── */
  let document = null;
  if (plan.needsDocument) {
    let bytes;
    try {
      /* Imported here, not at module scope: this is the one line needing
         the storage SDK, and a deployment without attachments configured
         must still load every other handler. */
      const { getBlobs } = await import("../../lib/azureBlob.mjs");
      const blobs = await getBlobs();
      if (!blobs) throw new Error("storage is not configured");

      const url = await blobs.sign(file.path, "r", READ_SECONDS);
      const response = await fetch(url);
      if (!response.ok) throw new Error(`storage answered ${response.status}`);

      const buffer = Buffer.from(await response.arrayBuffer());
      if (!buffer.byteLength || buffer.byteLength > MAX_PDF_BYTES) {
        throw new Error(`unexpected size ${buffer.byteLength}`);
      }
      bytes = buffer;
    } catch (err) {
      const why = `The invoice PDF could not be read to send it (${err?.message ?? err}).`;
      await record(admin, { bill, who, plan, reason: why });
      return json(event, 200, { ...preview, sent: false, error: why });
    }

    const up = await uploadDocument({ bytes, filename: plan.filename });
    if (!up?.ok || !up.id) {
      /* META'S OWN WORDS, kept. "Could not send" tells nobody whether to
         retry, fix the file, or call Meta. */
      const why = up?.error || "Meta would not accept the invoice PDF.";
      await record(admin, { bill, who, plan, reason: why, code: up?.code });
      return json(event, 200, { ...preview, sent: false, error: why, code: up?.code ?? null });
    }
    document = { id: up.id, filename: plan.filename };
  }

  const result = await sendTemplate({
    to: plan.to,
    templateName: plan.templateName,
    values: plan.values,
    languageCode: plan.language,
    document,
  });

  if (!result?.ok) {
    const why = result?.error || "Meta would not accept that message.";
    await record(admin, { bill, who, plan, reason: why, code: result?.code });
    return json(event, 200, {
      ...preview, sent: false, error: why, code: result?.code ?? null,
    });
  }

  const wamid = str(result.id, 200);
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

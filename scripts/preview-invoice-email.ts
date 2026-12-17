/**
 * A preview of the invoice email and the WhatsApp message beside it.
 *
 * NOTHING IS WRITTEN HERE. The subject and the body come out of
 * domain/documents/invoiceEmail, the letter out of
 * domain/integrations/emailTemplate, and the WhatsApp text out of
 * domain/customers/invoiceDelivery — the same functions that run when an
 * uploaded invoice sends itself. So this preview cannot drift from what
 * is actually sent, which is the whole reason it exists rather than a
 * drawing.
 *
 * THE COMPANY IS THE DEMO WORKSPACE'S OWN SETTINGS, so no address, GSTIN
 * or registration is invented here. The customer is a made-up one.
 *
 *   npx vite-node scripts/preview-invoice-email.ts > /tmp/invoice.html
 */
import { SETTINGS } from "../src/app/demoData";
import { composeInvoiceMessage, invoiceEmailBodies } from "../src/features/customers/invoiceMessage";
import { invoiceWhatsApp, ccList } from "../src/domain/customers/invoiceDelivery";

const BILL = {
  invoiceNo: "TZ/INV/2026-27/0033",
  invoiceDate: "2026-12-17",
  dueDate: "2027-01-16",
  amount: 1750973,
  currency: "INR",
  contactName: "Rajesh Kumar",
  email: "rajesh.kumar@acme-mfg.example",
  cc: "purchase@acme-mfg.example, finance@acme-mfg.example",
  phone: "+91 98100 12345",
  customerName: "Acme Manufacturing India Pvt Ltd",
};

const composed = composeInvoiceMessage({
  bill: BILL,
  currentUser: { name: "Priyanshi Sharma", email: "priyanshi@techzoidtechnologies.com", phone: "+91 97114 92098" },
  settings: SETTINGS,
});

const { html } = invoiceEmailBodies({
  body: composed.body,
  sender: composed.sender,
  company: composed.company,
  attachmentName: "TZ-INV-2026-27-0033.pdf",
});

const whatsapp = invoiceWhatsApp({ ...composed.facts, emailedTo: composed.to });
const copies = ccList(BILL.cc, composed.to);

const escape = (s: string) => s
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

process.stdout.write(`<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Invoice email preview</title>
<style>
  :root { color-scheme: light; --ink:#15161A; --ink-3:#5A5D66; --ink-4:#80838C;
          --rule:#EBEBEF; --surface:#fff; --bg:#F5F5F7; --brand:#EE6A24; }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--ink); padding:28px 16px;
         font:14px/1.6 -apple-system, "Segoe UI", Roboto, sans-serif; }
  .wrap { max-width:1180px; margin:0 auto; display:grid; gap:24px;
          grid-template-columns:minmax(0,1fr) 380px; align-items:start; }
  @media (max-width:980px){ .wrap{grid-template-columns:1fr;} }
  h1 { font-size:22px; margin:0 0 4px; letter-spacing:-.01em; }
  .sub { color:var(--ink-4); margin:0 0 20px; font-size:13px; }
  .card { background:var(--surface); border:1px solid var(--rule); border-radius:14px; overflow:hidden; }
  .card > h2 { margin:0; padding:12px 16px; font-size:11px; letter-spacing:.07em;
               text-transform:uppercase; color:var(--ink-4); border-bottom:1px solid var(--rule); font-weight:600; }
  .hdr { padding:14px 16px; border-bottom:1px solid var(--rule); font-size:13px; }
  .hdr div { display:flex; gap:10px; padding:2px 0; }
  .hdr b { color:var(--ink-3); font-weight:500; min-width:62px; }
  .body { padding:0; }
  iframe { width:100%; height:1240px; border:0; display:block; }
  .wa { background:#E5DDD5; padding:18px; }
  .bubble { background:#fff; border-radius:8px 8px 8px 2px; padding:10px 12px;
            white-space:pre-wrap; font-size:13.5px; max-width:100%;
            box-shadow:0 1px 1px rgba(0,0,0,.13); }
  .note { font-size:12px; color:var(--ink-4); padding:12px 16px; border-top:1px solid var(--rule); }
  code { font:12px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; background:#F2F2F5;
         padding:1px 5px; border-radius:4px; }
</style></head><body>
<h1>What the customer gets when an invoice is uploaded</h1>
<p class="sub">Rendered by the code that sends it &mdash; <code>invoiceMessage.ts</code>,
<code>emailTemplate.ts</code> and <code>invoiceDelivery.ts</code>. Not a mock-up.</p>
<div class="wrap">
  <div class="card">
    <h2>Email &mdash; the invoice PDF is attached</h2>
    <div class="hdr">
      <div><b>From</b><span>${escape(composed.sender.name ?? "")} &lt;${escape(composed.sender.email ?? "")}&gt;</span></div>
      <div><b>To</b><span>${escape(composed.to)}</span></div>
      <div><b>Cc</b><span>${copies.length ? escape(copies.join(", ")) : "&mdash;"}</span></div>
      <div><b>Subject</b><span><strong>${escape(composed.subject)}</strong></span></div>
      <div><b>Attached</b><span>TZ-INV-2026-27-0033.pdf</span></div>
    </div>
    <div class="body">
      <iframe title="The email" srcdoc="${html.replace(/"/g, "&quot;")}"></iframe>
    </div>
  </div>

  <div>
    <div class="card">
      <h2>WhatsApp &mdash; the same facts, no file</h2>
      <div class="wa"><div class="bubble">${escape(whatsapp)}</div></div>
      <p class="note">
        The connected provider sends text only, so the message states the number, the amount and the
        due date, and says which inbox the copy went to &mdash; it never claims an attachment the
        customer cannot find. It says that <em>only</em> when the email actually went.
      </p>
    </div>
  </div>
</div>
</body></html>
`);

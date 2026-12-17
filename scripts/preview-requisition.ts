/**
 * A preview of what a requisition looks like in the two places a vendor
 * meets it, and of the flow it belongs to.
 *
 * THE MESSAGES ARE NOT WRITTEN HERE. They come out of
 * domain/purchasing/requisitionNotice, the same function the server
 * calls, so this preview cannot drift from what is actually sent — which
 * is the whole reason it exists rather than a mock-up in a drawing tool.
 *
 *   npx vite-node scripts/preview-requisition.ts > /tmp/preview.html
 */
import { requisitionNotice, planSend } from "../src/domain/purchasing/requisitionNotice";
/* The server's JavaScript, from a TypeScript preview: declared here
   rather than given a .d.ts of its own, because one preview script is
   not a reason to start shipping type declarations for netlify/lib. */
// @ts-expect-error - server JavaScript, no declaration file
import { sendSummary } from "../netlify/lib/requisitionSend.mjs";
import type { Requisition } from "../src/domain/purchasing/requisition";

const REQ: Requisition = {
  id: "req-1",
  ownerId: "u1",
  number: "TZ/REQ/2627/0004",
  state: "sent",
  date: "2026-12-17",
  closesAt: "2026-12-22",
  currency: "INR",
  customerId: "c-99",
  customerName: "Acme Manufacturing India Pvt Ltd",
  privateNotes: "Acme pays 30 days. Target landed 1,02,000 for the laptops.",
  notes: "Delivery to Noida. This requirement repeats monthly if the price is right.",
  lines: [
    { id: "l1", desc: "HP EliteBook 840 G11", sku: "9G0K8PT", brand: "HP", qty: 10, unit: "Nos." },
    { id: "l2", desc: "Microsoft 365 Business Standard", sku: "CFQ7TTC0LDPB:1P1Y:Annual", brand: "Microsoft", qty: 25, unit: "User" },
    { id: "l3", desc: "Managed installation and user migration", qty: 1, unit: "Project" },
  ],
};

const VENDORS = [
  { id: "v1", name: "Ingram Micro India", contacts: [{ email: "sales@ingrammicro.example", phone: "+91 98100 11111" }] },
  { id: "v2", name: "Redington (India) Limited", contacts: [{ email: "orders@redington.example", phone: "+91 98100 22222" }] },
  { id: "v3", name: "Savex Technologies", contacts: [{ email: "quotes@savex.example" }] },
  { id: "v4", name: "Alpha Networks", contacts: [{ phone: "+91 98100 44444" }] },
  { id: "v5", name: "Beta Systems", contacts: [] },
];

const notice = requisitionNotice({
  req: REQ,
  companyName: "TechZoid Technologies Private Limited",
  buyerName: "Abhinav Jain",
  buyerPhone: "+91 98100 12345",
  link: "https://crm.ttpldelhi.com/v/8Kd2xQ",
  vendorName: "Ingram Micro India",
});

const plan = planSend(VENDORS);

/* THE REAL SUMMARY FUNCTION, not a copy of it. Nothing has been sent
   here, so the outcomes are built from the plan as if every reachable
   vendor had been reached — but the sentence itself comes from the
   server's own code, which is the only way a preview of it cannot
   drift from the sentence the buyer will actually read. */
const summary = sendSummary(
  plan.reachable.map((v) => ({
    emailed: v.emails, whatsapped: v.phones, problems: [], reached: true,
  })),
  plan.unreachable,
);

const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/* WhatsApp's own emphasis: *bold* between asterisks. */
const wa = (s: string): string =>
  esc(s).replace(/\*([^*]+)\*/g, "<b>$1</b>").replace(/\n/g, "<br>");

const STEPS = [
  ["1", "Purchase team raises the requisition", "Parts, quantities, reply-by date. From a customer enquiry or from scratch."],
  ["2", "Picks the vendors", "Suggested by what they supply. Three, six, as many as are worth asking."],
  ["3", "Every vendor gets an email and a WhatsApp", "The same words in both. One link each. Nobody sees who else was asked."],
  ["4", "Vendors send their best price", "On the link: price, GST, lead time, freight, remarks. Or they reply and you type it in."],
  ["5", "The prices are compared on landed cost", "Freight and duty carried, currency converted, tax excluded. Cheapest marked."],
  ["6", "Award it, and the purchase order comes out", "Straight into the director approval that already exists."],
];

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<title>Requisition preview</title>
<style>
  :root { --navy:#13294b; --ink:#15161A; --ink3:#5A5D66; --ink4:#80838C;
          --rule:#E4E6EB; --surface:#fff; --canvas:#F3F4F7; --orange:#F28C28; }
  * { box-sizing: border-box; }
  body { margin:0; padding:32px; background:var(--canvas); color:var(--ink);
         font-family:"Segoe UI",system-ui,-apple-system,sans-serif; }
  h1 { font-size:20px; margin:0 0 4px; }
  .sub { color:var(--ink4); font-size:13px; margin:0 0 24px; }
  h2 { font-size:12px; letter-spacing:.09em; text-transform:uppercase; color:var(--ink3);
       margin:0 0 10px; font-weight:600; }
  .wrap { display:grid; grid-template-columns: 420px 1fr; gap:24px; align-items:start; }
  .card { background:var(--surface); border:1px solid var(--rule); border-radius:12px; padding:18px; }

  /* the flow */
  .step { display:flex; gap:12px; padding:11px 0; border-bottom:1px solid var(--rule); }
  .step:last-child { border-bottom:0; }
  .n { flex:0 0 24px; height:24px; border-radius:50%; background:var(--navy); color:#fff;
       font-size:12px; font-weight:700; display:flex; align-items:center; justify-content:center; }
  .what { font-weight:600; font-size:13.5px; }
  .why { color:var(--ink4); font-size:12.5px; margin-top:2px; line-height:1.45; }

  /* whatsapp */
  .phone { background:#ECE5DD; border-radius:14px; padding:14px; }
  .bar { background:#075E54; color:#fff; margin:-14px -14px 12px; padding:9px 14px;
         border-radius:14px 14px 0 0; font-size:13px; font-weight:600; }
  .bubble { background:#DCF8C6; border-radius:8px 0 8px 8px; padding:9px 11px; font-size:12.5px;
            line-height:1.5; white-space:normal; margin-left:auto; max-width:94%; }
  .bubble a { color:#1f7ae0; word-break:break-all; }
  .tick { text-align:right; color:#667781; font-size:10.5px; margin-top:3px; }

  /* email */
  .mail-head { border-bottom:1px solid var(--rule); padding-bottom:9px; margin-bottom:11px; font-size:12.5px; }
  .mail-head b { display:inline-block; width:58px; color:var(--ink4); font-weight:500; }
  .mail-body { font-size:12.5px; line-height:1.62; white-space:pre-wrap; }

  .note { margin-top:10px; font-size:12px; color:var(--ink4); line-height:1.5; }
  .pill { display:inline-block; background:#FDF1E3; color:#8a4b00; border:1px solid #F6D6AE;
          border-radius:999px; padding:2px 9px; font-size:11.5px; font-weight:600; }
  .stack { display:grid; gap:24px; }
</style></head>
<body>
  <h1>Raising a requisition</h1>
  <p class="sub">Composed by the same code the server sends — not a mock-up.</p>

  <div class="wrap">
    <div class="card">
      <h2>The flow</h2>
      ${STEPS.map((step) => `
        <div class="step"><div class="n">${esc(step[0] ?? "")}</div>
          <div><div class="what">${esc(step[1] ?? "")}</div><div class="why">${esc(step[2] ?? "")}</div></div>
        </div>`).join("")}
      <div class="note"><span class="pill">After sending</span><br>
        ${esc(summary)}
      </div>
    </div>

    <div class="stack">
      <div class="card">
        <h2>What Ingram gets on WhatsApp</h2>
        <div class="phone">
          <div class="bar">TechZoid Technologies</div>
          <div class="bubble">${wa(notice.whatsapp).replace(
            /(https:\/\/[^\s<]+)/,
            '<a href="$1">$1</a>',
          )}</div>
          <div class="tick">12:04 ✓✓</div>
        </div>
      </div>

      <div class="card">
        <h2>And in their inbox</h2>
        <div class="mail-head">
          <div><b>From</b> TechZoid Technologies &lt;sales@techzoidtechnologies.com&gt;</div>
          <div><b>To</b> sales@ingrammicro.example</div>
          <div><b>Subject</b> <strong>${esc(notice.subject)}</strong></div>
        </div>
        <div class="mail-body">${esc(notice.body)}</div>
      </div>
    </div>
  </div>
</body></html>`;

process.stdout.write(html);

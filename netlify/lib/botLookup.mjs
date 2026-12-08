import { createHmac, timingSafeEqual } from "node:crypto";
import { isVisibleToCustomer } from "./portalView.mjs";

/**
 * What the WhatsApp Sender's AI agent may tell a customer about themselves.
 *
 * TWO RULES HOLD THE PRIVACY LINE, AND BOTH LIVE HERE IN CODE.
 *
 * 1. A record is found ONLY by the phone number the message came from,
 *    compared with the numbers on file. Never by a quote or invoice number
 *    the customer types: a forwarded or guessed number must reveal nothing.
 *
 * 2. What leaves is built field by field below. Costs, margins, discounts
 *    given, owners, notes, stages, deal values, approvals — none of them is
 *    ever copied into the summary, so none can be repeated back.
 *
 * WHO MAY ASK. The Sender signs the request body with the Meta App Secret it
 * already holds (HMAC-SHA256, the same scheme Meta uses for its webhooks),
 * so no new shared secret has to be created or pasted anywhere. The body
 * carries a timestamp, and anything older than five minutes is refused.
 */

export const MAX_AGE_MS = 5 * 60 * 1000;

export function signBody(raw, secret) {
  return "sha256=" + createHmac("sha256", secret).update(raw).digest("hex");
}

export function verifyRequest(raw, supplied, secret, now = Date.now()) {
  if (!secret || !supplied) return false;
  const expected = signBody(raw, secret);
  const a = Buffer.from(String(supplied));
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
  let body;
  try { body = JSON.parse(raw); } catch { return false; }
  const ts = Number(body?.ts);
  return Number.isFinite(ts) && Math.abs(now - ts) <= MAX_AGE_MS;
}

/**
 * The other way to prove the caller, needing no shared secret: the Sender
 * puts a one-time random nonce on each lookup and answers, over HTTPS on its
 * own domain, whether it issued that nonce for that phone. The address is
 * fixed here, not taken from the request; a nonce is good once, for a minute.
 */
export const SENDER_VERIFY_URL = "https://wa.techzoidtechnologies.com/api/lookup-verify";
export async function senderConfirms(nonce, phone, fetchImpl = fetch) {
  const digits = String(phone ?? "").replace(/\D/g, "");
  if (!nonce || !/^[a-f0-9]{48}$/.test(String(nonce)) || digits.length < 10) return false;
  try {
    const r = await fetchImpl(`${SENDER_VERIFY_URL}?nonce=${nonce}&phone=${digits}`, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) return false;
    const j = await r.json();
    return j?.ok === true;
  } catch {
    return false;
  }
}

/** Digits only. */
export const digitsOf = (v) => String(v ?? "").replace(/\D/g, "");

/**
 * Whether two numbers are the same phone.
 *
 * Numbers on file are typed every way there is — "+91 98180 55519",
 * "09818055519", "9818055519". The last ten digits decide, and both sides
 * must have at least ten, so "55519" never matches anything.
 */
export function samePhone(a, b) {
  const x = digitsOf(a);
  const y = digitsOf(b);
  if (x.length < 10 || y.length < 10) return false;
  return x.slice(-10) === y.slice(-10);
}

const text = (v, max = 200) => String(v ?? "").trim().slice(0, max);
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const money = (n) => Math.round(num(n) * 100) / 100;

export function customerPhones(row) {
  const d = row?.data ?? {};
  return [d.phone, d.whatsappPhone, d.altPhone].filter(Boolean);
}

export function matchCustomers(customerRows, phone) {
  return (customerRows ?? []).filter((r) => customerPhones(r).some((p) => samePhone(p, phone)));
}

function itemsOf(d) {
  return (Array.isArray(d.items) ? d.items : []).slice(0, 15).map((i) => ({
    product: text(i?.desc, 160),
    qty: num(i?.qty),
    unit: text(i?.unit, 20),
  })).filter((i) => i.product);
}

/**
 * The quotation's grand total, the way src/domain/tax/compute.ts works it
 * out (line discounts, then the document-wide discount shared across lines,
 * then GST per line, then optional round-off). Repeated here rather than
 * imported because the API package ships netlify/ and api/ only — src/ is
 * not in it — and an import from there fails to load in production.
 * Paise may differ in rare cases; the bot quotes rupees.
 */
export function quoteTotal(d) {
  const items = Array.isArray(d?.items) ? d.items : [];
  const lines = items.map((it) => {
    const gross = num(it?.qty) * num(it?.rate);
    return { taxable: gross - gross * (num(it?.disc) / 100), gst: num(it?.gst) };
  });
  const subtotal = lines.reduce((a, l) => a + l.taxable, 0);
  let overall = num(d?.overallDisc);
  if (d?.overallDiscType === "percent") overall = subtotal * (overall / 100);
  overall = Math.min(Math.max(0, overall), subtotal);
  const exempt = d?.taxType === "none";
  let grand = 0;
  for (const l of lines) {
    const taxable = Math.max(0, l.taxable - (subtotal > 0 ? overall * (l.taxable / subtotal) : 0));
    grand += taxable + (exempt ? 0 : taxable * (l.gst / 100));
  }
  return d?.roundOff ? Math.round(grand) : money(grand);
}

const STAGE_LABEL = {
  confirmed: "Order confirmed",
  procurement: "Being procured from the vendor",
  ready: "Ready to dispatch",
  dispatched: "Dispatched",
  delivered: "Delivered",
  closed: "Completed",
  cancelled: "Cancelled",
};

const daysBetween = (from, to) => {
  const a = Date.parse(from);
  const b = Date.parse(to);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.round((b - a) / 86_400_000);
};

/**
 * The summary. Every field is chosen here; nothing is passed through.
 */
export function buildSummary({ customers, quotes, orders, challans, bills, subscriptions, sellerState, today }) {
  const ids = new Set((customers ?? []).map((c) => c.id));
  const mine = (rows) => (rows ?? []).filter((r) => ids.has(r.customer_id));

  const quotations = mine(quotes)
    .filter((r) => isVisibleToCustomer("quotation", r?.data?.status))
    .map((r) => {
      const d = r.data ?? {};
      const total = quoteTotal(d);
      return {
        number: text(d.number, 60),
        date: text(d.date, 20),
        validUntil: text(d.validUntil, 20),
        status: text(d.status, 20),
        currency: text(d.currency, 8) || "INR",
        totalWithTax: money(total),
        items: itemsOf(d),
      };
    })
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))
    .slice(0, 6);

  const challansByOrder = new Map();
  for (const c of challans ?? []) {
    const oid = c.order_id ?? c?.data?.orderId;
    if (!oid) continue;
    if (!challansByOrder.has(oid)) challansByOrder.set(oid, []);
    challansByOrder.get(oid).push(c);
  }

  const orderList = mine(orders)
    .map((r) => {
      const d = r.data ?? {};
      const dispatches = (challansByOrder.get(r.id) ?? []).map((c) => {
        const x = c.data ?? {};
        return {
          number: text(x.number, 60),
          status: text(x.status, 30),
          dispatchDate: text(x.dispatchDate, 20),
          expectedDeliveryDate: text(x.expectedDeliveryDate, 20),
          deliveredDate: text(x.deliveredDate, 20),
          courier: text(x.transporter, 80),
          trackingNo: text(x.trackingNo || x.lrNo, 80),
        };
      });
      return {
        number: text(d.number, 60),
        date: text(d.date, 20),
        yourPoNumber: text(d.poNumber, 80),
        status: STAGE_LABEL[d.stage] ?? "In progress",
        expectedDate: text(d.expectedDate, 20),
        items: itemsOf(d),
        dispatches,
      };
    })
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))
    .slice(0, 6);

  /* A bill belongs to the customer by id, or — for bills typed in before the
     customer existed in the CRM — by the phone on the bill itself. */
  const pendingPayments = (bills ?? [])
    .filter((b) => b.status === "open" && (ids.has(b.customer_id)))
    .map((b) => {
      const due = money(num(b.amount) - num(b.amount_paid));
      const overdue = daysBetween(b.due_date, today);
      return {
        invoiceNo: text(b.invoice_no, 60),
        invoiceDate: text(b.invoice_date, 20),
        dueDate: text(b.due_date, 20),
        currency: text(b.currency, 8) || "INR",
        invoiceAmount: money(b.amount),
        alreadyPaid: money(b.amount_paid),
        balanceDue: due,
        daysOverdue: overdue !== null && overdue > 0 ? overdue : 0,
      };
    })
    .filter((b) => b.balanceDue > 0)
    .sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)))
    .slice(0, 10);

  const renewals = mine(subscriptions)
    .map((r) => {
      const d = r.data ?? {};
      const left = daysBetween(today, d.expiryDate);
      return {
        product: text(d.product, 160),
        vendor: text(d.vendor, 60),
        seats: num(d.seats),
        expiryDate: text(d.expiryDate, 20),
        daysLeft: left,
      };
    })
    .filter((s) => s.expiryDate && s.daysLeft !== null && s.daysLeft >= -30 && s.daysLeft <= 120)
    .sort((a, b) => String(a.expiryDate).localeCompare(String(b.expiryDate)))
    .slice(0, 10);

  const first = (customers ?? [])[0]?.data ?? {};
  return {
    found: (customers ?? []).length > 0,
    customer: { company: text(first.company, 160), contact: text(first.contact, 120) },
    quotations,
    orders: orderList,
    pendingPayments,
    renewals,
  };
}

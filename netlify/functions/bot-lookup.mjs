import { adminClient } from "../lib/auth.mjs";
import { buildSummary, matchCustomers, senderConfirms, verifyRequest } from "../lib/botLookup.mjs";
import { officeToday } from "../lib/today.mjs";

/**
 * POST /api/bot-lookup — the WhatsApp Sender's AI agent asking what this
 * customer may be told about their own quotations, orders, pending payments
 * and renewals. See netlify/lib/botLookup.mjs for the two privacy rules and
 * for how the request is authenticated.
 *
 * Body: {"phone": "<the WhatsApp number the message came from>", "ts": <ms>}
 * Header: x-tz-signature: sha256=<HMAC of the raw body with WHATSAPP_APP_SECRET>
 */

const MAX_BODY_BYTES = 2_000;

export async function handler(event) {
  if (event.httpMethod !== "POST") return { statusCode: 405, body: "Method not allowed" };
  const raw = event.body || "";
  if (raw.length > MAX_BODY_BYTES) return { statusCode: 413, body: "Payload too large" };

  let parsed;
  try { parsed = JSON.parse(raw); } catch { return { statusCode: 400, body: "Bad request" }; }
  const phone = String(parsed?.phone ?? "");

  const secret = process.env.WHATSAPP_APP_SECRET ?? "";
  const signed = secret && verifyRequest(raw, event.headers?.["x-tz-signature"], secret);
  if (!signed && !(await senderConfirms(event.headers?.["x-tz-nonce"], phone))) {
    return { statusCode: 401, body: "Unauthorized" };
  }
  const json = (body) => ({ statusCode: 200, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  try {
    const admin = adminClient();
    const { data: allCustomers, error } = await admin.from("customers").select("id, data");
    if (error) throw new Error(error.message ?? String(error));
    const customers = matchCustomers(allCustomers, phone);
    if (!customers.length) return json({ found: false });

    const ids = customers.map((c) => c.id);
    const [quotes, orders, bills, subs, settings] = await Promise.all([
      admin.from("quotes").select("id, customer_id, data").in("customer_id", ids),
      admin.from("orders").select("id, customer_id, data").in("customer_id", ids),
      admin.from("payment_bills").select("customer_id, invoice_no, invoice_date, due_date, amount, amount_paid, currency, status").in("customer_id", ids),
      admin.from("subscriptions").select("id, customer_id, data").in("customer_id", ids),
      admin.from("settings").select("data").eq("id", "main").maybeSingle(),
    ]);
    const orderIds = (orders.data ?? []).map((o) => o.id);
    const challans = orderIds.length
      ? await admin.from("challans").select("id, order_id, data").in("order_id", orderIds)
      : { data: [] };

    return json(buildSummary({
      customers,
      quotes: quotes.data,
      orders: orders.data,
      challans: challans.data,
      bills: bills.data,
      subscriptions: subs.data,
      sellerState: settings.data?.data?.company?.state,
      today: officeToday(),
    }));
  } catch (err) {
    console.error("bot-lookup failed:", err?.message ?? err);
    return { statusCode: 500, body: "Lookup failed" };
  }
}

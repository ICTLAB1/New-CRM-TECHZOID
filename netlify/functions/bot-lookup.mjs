import { adminClient } from "../lib/auth.mjs";
import { buildSummary, cleanEmail, customersWithEmail, matchCustomers, publicCatalog, senderConfirms, verifyRequest } from "../lib/botLookup.mjs";
import { sendMail } from "../lib/mailer.mjs";
import { followupSender } from "../lib/followupSender.mjs";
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
    const settingsRows = (await admin.from("settings").select("company_id, data")).data ?? [];
    const settings = settingsRows.map((r) => r.data ?? {}).sort((a, b) => (b.productCatalog?.length ?? 0) - (a.productCatalog?.length ?? 0))[0] ?? {};

    /* The product list, for any customer — known or not. */
    if (parsed?.catalog) return json({ products: publicCatalog(settings.productCatalog, parsed.q) });

    const { data: allCustomers, error } = await admin.from("customers").select("id, owner_id, data");
    if (error) throw new Error(error.message ?? String(error));
    const contactRows = (await admin.from("contacts").select("customer_id, email, phone, data")).data ?? [];

    /* Email the one-time code the Sender made up to an address ALREADY ON
       FILE. The answer is the same whether or not the address matched, so
       the chat cannot be used to find out who is a customer. */
    if (parsed?.sendCode) {
      const email = cleanEmail(parsed.sendCode.email);
      const code = String(parsed.sendCode.code ?? "");
      if (email && /^\d{6}$/.test(code)) {
        const owners = customersWithEmail(allCustomers, contactRows, email);
        if (owners.length) {
          const sender = followupSender({ settings, ownerId: owners[0].owner_id });
          const r = await sendMail({
            admin, accountId: sender.accountId, userId: sender.userId, from: sender.from,
            fallbackToMailbox: true, fallbackUserId: owners[0].owner_id,
            to: email,
            subject: `Your TechZoid WhatsApp verification code: ${code}`,
            message: `Your verification code is ${code}.\n\nType it in your WhatsApp chat with TechZoid Technologies to see your quotations, orders and payments there. The code works for 15 minutes.\n\nIf you did not ask for this, ignore this email — nothing has been shared.\n\nTeam TechZoid Technologies`,
          });
          if (!r.ok) console.error("bot-lookup: verification email failed —", r.error);
        }
      }
      return json({ sent: true });
    }

    const customers = matchCustomers(allCustomers, phone, contactRows, parsed?.verifiedEmail);
    if (!customers.length) return json({ found: false });

    const ids = customers.map((c) => c.id);
    const [quotes, orders, bills, subs] = await Promise.all([
      admin.from("quotes").select("id, customer_id, data").in("customer_id", ids),
      admin.from("orders").select("id, customer_id, data").in("customer_id", ids),
      admin.from("payment_bills").select("customer_id, invoice_no, invoice_date, due_date, amount, amount_paid, currency, status").in("customer_id", ids),
      admin.from("subscriptions").select("id, customer_id, data").in("customer_id", ids),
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
      sellerState: settings?.company?.state,
      today: officeToday(),
    }));
  } catch (err) {
    console.error("bot-lookup failed:", err?.message ?? err);
    return { statusCode: 500, body: "Lookup failed" };
  }
}

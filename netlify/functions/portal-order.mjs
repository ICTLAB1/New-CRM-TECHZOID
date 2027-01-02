import { adminClient } from "../lib/auth.mjs";
import { clientIp, fail, guard, json, readJson } from "../lib/http.mjs";
import { consume, tooManyMessage } from "../lib/ratelimit.mjs";
import { str } from "../lib/validate.mjs";
import { resolvePortalCaller } from "../lib/portalCaller.mjs";
import { priceBasket, readBasket } from "../lib/portalBasket.mjs";

/**
 * A customer asking us to quote for a basket of products.
 *
 * ── WHAT THIS IS NOT ─────────────────────────────────────────────────
 *
 * It is not an order. Nothing is committed, nothing is bought, no
 * price is promised. A salesperson picks it up and raises a quotation
 * through the usual route, with the margin floor and the approval gate
 * that every other quotation goes through.
 *
 * Letting the portal create a real order at website list prices would
 * route around both in a single step — and the floor exists because
 * list price is not always above it.
 *
 * ── THE CUSTOMER IS THE CREDENTIAL'S, NOT THE REQUEST'S ──────────────
 *
 * Same rule as portal-ticket.mjs. The request may name a product and a
 * quantity. It may not name a customer, a price or a reply address.
 */

const PER_HOUR = 10;

export async function handler(event) {
  const stop = guard(event, "POST", "POST, OPTIONS");
  if (stop) return stop;

  const token = str(event.queryStringParameters?.t, 200);
  const session = str(event.queryStringParameters?.s, 200);
  if (!token && !session) return fail(event, 400, "This link looks incomplete.", null, "POST, OPTIONS");

  let admin;
  try {
    admin = adminClient();
  } catch (err) {
    return fail(event, 500, "This isn't available just now.", err?.message, "POST, OPTIONS");
  }

  const body = readJson(event);
  if (!body) return fail(event, 400, "Expected a JSON body.", null, "POST, OPTIONS");

  const rl = await consume(admin, "portal-order", clientIp(event), { limit: PER_HOUR, windowSeconds: 3600 });
  if (!rl.allowed) return fail(event, 429, tooManyMessage(rl.retryAfterSeconds), null, "POST, OPTIONS");

  try {
    const found = await resolvePortalCaller(admin, { token, session });
    if (!found.ok) {
      return json(event, 200, {
        valid: false,
        ...(found.via === "session" ? { signedOut: true } : {}),
      }, "POST, OPTIONS");
    }

    const read = readBasket(body);
    if (!read.ok) return fail(event, 400, read.error, null, "POST, OPTIONS");

    /* OUR PRICES, BY THE IDS THEY NAMED. See portalBasket.mjs — the
       request carries no money of its own. */
    const { data: offers } = await admin
      .from("website_product_offers")
      .select("id, product_id, sku, label, price, currency, unit, available, website_products!inner(name, gone_at)")
      .in("id", read.lines.map((l) => l.offerId));

    const flat = (offers ?? []).map((o) => ({
      ...o,
      product_name: o.website_products?.name ?? "",
      /* A product withdrawn from the website since the page loaded is
         treated as unavailable, not quietly sold. */
      available: o.available && !o.website_products?.gone_at,
    }));

    const priced = priceBasket(read.lines, flat);
    if (!priced.ok) return fail(event, 409, priced.error, null, "POST, OPTIONS");

    /* Who to reply to, from the customer record. Never from the
       request — a basket that can name its own address is a way to
       make our sales team email a stranger on our letterhead. */
    const { data: customer } = await admin
      .from("customers").select("data").eq("id", found.customerId).maybeSingle();

    const c = customer?.data ?? {};
    const contact = Array.isArray(c.contacts) && c.contacts[0] ? c.contacts[0] : {};

    const { data: order, error } = await admin.from("portal_orders").insert({
      customer_id: found.customerId,
      token_id: found.link?.id ?? null,
      note: read.note,
      contact_name: String(contact.name ?? c.contact ?? "").slice(0, 200),
      contact_email: String(contact.email ?? c.email ?? "").slice(0, 200),
      contact_phone: String(contact.phone ?? c.phone ?? "").slice(0, 40),
      currency: priced.currency,
      quoted_total: priced.total,
    }).select("id, reference, created_at").single();

    if (error || !order) throw error ?? new Error("the request could not be saved");

    const { error: itemsError } = await admin
      .from("portal_order_items")
      .insert(priced.items.map((i) => ({ ...i, order_id: order.id })));

    if (itemsError) {
      /* A request with no lines is worse than none: a salesperson
         would open it, find nothing, and have no way to ask what was
         wanted. Take it back out and tell the customer honestly. */
      await admin.from("portal_orders").delete().eq("id", order.id);
      throw itemsError;
    }

    return json(event, 200, {
      valid: true,
      ok: true,
      reference: order.reference,
      total: priced.total,
      currency: priced.currency,
      lines: priced.items.length,
    }, "POST, OPTIONS");
  } catch (err) {
    console.error("portal-order:", err?.message ?? err);
    return fail(event, 500, "We couldn't send that request. Please try again, or email us.", err?.message, "POST, OPTIONS");
  }
}

/**
 * Reading a basket a customer submitted.
 *
 * ── THE PRICE IS NEVER TAKEN FROM THE REQUEST ────────────────────────
 *
 * This is the rule the whole file exists for. The browser sends offer
 * ids and quantities and NOTHING ELSE that costs money. Every price,
 * name, tier and sku is read back from our own database by that id.
 *
 * A basket that carried its own prices would let anybody with the
 * portal open post `{"price": 1}` and have the CRM record that a
 * customer asked for Autodesk at a rupee — and since a salesperson
 * works from that request, the wrong number would be in front of the
 * person writing the quotation.
 *
 * ── AND NEITHER IS THE CUSTOMER ──────────────────────────────────────
 *
 * The request does not say whose basket it is. The credential does, in
 * the endpoint, exactly as a support ticket works.
 */

export const MAX_LINES = 40;
export const MAX_QTY = 10_000;
export const MAX_NOTE = 2_000;

/**
 * What the browser is allowed to say: which offer, how many.
 *
 * @returns `{ ok: true, lines, note }` or `{ ok: false, error }`.
 */
export function readBasket(body) {
  const raw = Array.isArray(body?.items) ? body.items : null;
  if (!raw) return { ok: false, error: "Tell us what you would like to order." };
  if (!raw.length) return { ok: false, error: "Your list is empty." };
  if (raw.length > MAX_LINES) {
    return { ok: false, error: `A request can hold ${MAX_LINES} lines. Send the rest as a second one.` };
  }

  const lines = [];
  const seen = new Set();

  for (const item of raw) {
    const offerId = String(item?.offerId ?? "").trim();
    /* A uuid or it is not one of ours. Checked here so a malformed id
       never reaches a query. */
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(offerId)) {
      return { ok: false, error: "One of those products is no longer available. Refresh and try again." };
    }

    /* TWO LINES FOR THE SAME TIER ARE ONE LINE. Otherwise a customer
       who pressed add twice sends two rows of five and a salesperson
       reads it as ten of something and five of the same thing. */
    if (seen.has(offerId)) {
      const existing = lines.find((l) => l.offerId === offerId);
      if (existing) existing.quantity = Math.min(MAX_QTY, existing.quantity + quantityOf(item));
      continue;
    }

    const quantity = quantityOf(item);
    if (quantity < 1) return { ok: false, error: "Every line needs a quantity of at least one." };

    seen.add(offerId);
    lines.push({ offerId, quantity });
  }

  if (!lines.length) return { ok: false, error: "Your list is empty." };

  return {
    ok: true,
    lines,
    note: String(body?.note ?? "").trim().slice(0, MAX_NOTE),
  };
}

function quantityOf(item) {
  const n = Number(item?.quantity);
  if (!Number.isFinite(n)) return 0;
  return Math.min(MAX_QTY, Math.max(0, Math.floor(n)));
}

/**
 * Turn the lines into rows, using OUR prices for the offers named.
 *
 * @param offers the rows read from website_product_offers, joined to
 *   their product.
 * @returns `{ ok, items, total, currency }` or `{ ok: false, error }`.
 */
export function priceBasket(lines, offers) {
  const byId = new Map((offers ?? []).map((o) => [o.id, o]));

  const items = [];
  for (const line of lines) {
    const offer = byId.get(line.offerId);
    /* An offer that has gone since the page was opened. Refusing the
       whole basket is deliberate: silently dropping a line would have
       the customer believe they ordered something they did not. */
    if (!offer) {
      return { ok: false, error: "One of those products has changed since you opened the page. Refresh and try again." };
    }
    if (offer.available === false) {
      return { ok: false, error: `${offer.product_name ?? "One of those products"} is no longer available.` };
    }

    const unitPrice = Number(offer.price);
    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      return { ok: false, error: "We could not price one of those lines. Please ask us instead." };
    }

    items.push({
      product_id: offer.product_id,
      offer_id: offer.id,
      name: String(offer.product_name ?? ""),
      tier: String(offer.label ?? ""),
      sku: String(offer.sku ?? ""),
      unit_price: unitPrice,
      currency: String(offer.currency ?? "INR"),
      quantity: line.quantity,
      unit: String(offer.unit ?? ""),
    });
  }

  /* ONE CURRENCY PER REQUEST. A basket mixing INR and AED would add up
     to a number that means nothing, and the total is what a
     salesperson glances at. */
  const currencies = new Set(items.map((i) => i.currency));
  if (currencies.size > 1) {
    return { ok: false, error: "Those products are priced in different currencies. Please send them as separate requests." };
  }

  const total = items.reduce((sum, i) => sum + i.unit_price * i.quantity, 0);

  return {
    ok: true,
    items,
    currency: items[0]?.currency ?? "INR",
    /* Rounded once, at the end. Summing rounded lines and rounding
       again drifts by paise on a long basket. */
    total: Math.round(total * 100) / 100,
  };
}

import { adminClient } from "../lib/auth.mjs";
import { clientIp, fail, guard, json } from "../lib/http.mjs";
import { consume, tooManyMessage } from "../lib/ratelimit.mjs";
import { str } from "../lib/validate.mjs";
import { resolvePortalCaller } from "../lib/portalCaller.mjs";

/**
 * The products a customer may browse and order from their account.
 *
 * ── WHY THIS IS BEHIND THE PORTAL CREDENTIAL AT ALL ──────────────────
 *
 * Every price here is on the open website, so none of it is secret and
 * an unauthenticated version would leak nothing. It is behind the
 * credential anyway for two reasons: an open endpoint on our API is a
 * free scraping target that costs us bandwidth for somebody else's
 * price comparison, and a customer's basket has to belong to somebody
 * — there is no point serving a catalogue to a visitor who could not
 * then order from it.
 *
 * ── WHICH BRANDS ─────────────────────────────────────────────────────
 *
 * Microsoft, Adobe and Autodesk, as asked. The list lives in settings
 * rather than in this file so that turning Zoho or Corel on later is a
 * switch somebody presses, not a deploy — the website publishes those
 * too and the sync already stores them.
 */

const DEFAULT_BRANDS = ["Microsoft", "Adobe", "Autodesk"];

export async function handler(event) {
  const stop = guard(event, "GET", "GET, OPTIONS");
  if (stop) return stop;

  const token = str(event.queryStringParameters?.t, 200);
  const session = str(event.queryStringParameters?.s, 200);
  if (!token && !session) return fail(event, 400, "This link looks incomplete.", null, "GET, OPTIONS");

  let admin;
  try {
    admin = adminClient();
  } catch (err) {
    return fail(event, 500, "This page isn't available just now.", err?.message, "GET, OPTIONS");
  }

  const rl = await consume(admin, "portal-catalogue", clientIp(event));
  if (!rl.allowed) return fail(event, 429, tooManyMessage(rl.retryAfterSeconds), null, "GET, OPTIONS");

  try {
    const found = await resolvePortalCaller(admin, { token, session });
    if (!found.ok) {
      return json(event, 200, {
        valid: false,
        ...(found.via === "session" ? { signedOut: true } : {}),
      }, "GET, OPTIONS");
    }

    const { data: settingsRow } = await admin
      .from("settings").select("data").eq("id", "main").maybeSingle();

    const configured = settingsRow?.data?.catalogueBrands;
    const brands = Array.isArray(configured) && configured.length
      ? configured.map((b) => String(b)).slice(0, 20)
      : DEFAULT_BRANDS;

    const { data: products } = await admin
      .from("website_products")
      .select("id, path, name, description, sku, category, brand, url, image_url, currency, from_price, to_price, available")
      .is("gone_at", null)
      .eq("available", true)
      .in("brand", brands)
      .order("brand")
      .order("name");

    const list = products ?? [];
    if (!list.length) return json(event, 200, { valid: true, brands, products: [] }, "GET, OPTIONS");

    const { data: offers } = await admin
      .from("website_product_offers")
      .select("id, product_id, sku, label, price, currency, unit, available, position")
      .in("product_id", list.map((p) => p.id))
      .eq("available", true)
      .order("position");

    const byProduct = new Map();
    for (const o of offers ?? []) {
      const bucket = byProduct.get(o.product_id) ?? [];
      bucket.push({
        id: o.id, sku: o.sku, label: o.label,
        price: Number(o.price), currency: o.currency, unit: o.unit,
      });
      byProduct.set(o.product_id, bucket);
    }

    return json(event, 200, {
      valid: true,
      brands,
      /* A PRODUCT WITH NO SELLABLE TIER IS NOT LISTED. It would be a
         row a customer can read and cannot order, which only prompts
         them to ask why. */
      products: list
        .map((p) => ({
          id: p.id,
          name: p.name,
          description: p.description,
          category: p.category,
          brand: p.brand,
          url: p.url,
          image: p.image_url,
          currency: p.currency,
          fromPrice: p.from_price === null ? null : Number(p.from_price),
          toPrice: p.to_price === null ? null : Number(p.to_price),
          offers: byProduct.get(p.id) ?? [],
        }))
        .filter((p) => p.offers.length),
    }, "GET, OPTIONS");
  } catch (err) {
    console.error("portal-catalogue:", err?.message ?? err);
    return fail(event, 500, "This page isn't available just now.", err?.message, "GET, OPTIONS");
  }
}

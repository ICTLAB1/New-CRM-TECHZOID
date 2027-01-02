/**
 * Reading the product catalogue off our own website.
 *
 * ── WHY THE WEBSITE AND NOT THE PRICE BOOK ───────────────────────────
 *
 * The price book holds what we PAY — reseller prices, DTP, distributor
 * discounts, margin floors. None of it may ever reach a customer, and
 * a catalogue built from it would be one mistake away from publishing
 * our buying prices.
 *
 * The website holds what we SELL, at prices already public to anybody
 * with a browser. Showing those same prices in a customer's account
 * leaks nothing that is not already on the open internet, and it means
 * the portal and the website cannot quote different numbers for the
 * same thing — which they would, within a month, if this were typed in
 * twice.
 *
 * ── JSON-LD, NOT HTML ────────────────────────────────────────────────
 *
 * Every product page publishes a schema.org Product block for Google.
 * That block is a CONTRACT: it is what the site promises search engines
 * the page means, and it does not change when somebody restyles a
 * div. Scraping the rendered HTML instead would break on the next
 * design tweak, silently, and a catalogue that silently empties is
 * worse than one that is not there.
 *
 * ── EVERYTHING HERE IS UNTRUSTED ─────────────────────────────────────
 *
 * This is text fetched over the network. It is parsed defensively, each
 * field is coerced to the type it must be, a page that does not fit is
 * skipped rather than guessed at, and nothing is ever eval'd or passed
 * through to a query unescaped.
 */

/** A page with no Product block is not a product. Informational pages —
 *  Autodesk Flex, the consumer Microsoft 365 plans — are exactly that,
 *  and must not appear as something a customer can order. */
export function findProductBlock(html) {
  const text = String(html ?? "");
  for (const m of text.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    const raw = m[1];
    if (!raw) continue;
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      /* A block that is not JSON is not our block. The page may have
         several and one being broken must not lose the others. */
      continue;
    }
    const found = pickProduct(parsed);
    if (found) return found;
  }
  return null;
}

/** schema.org allows a bare object, an array, or an @graph wrapper. */
function pickProduct(node) {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = pickProduct(item);
      if (found) return found;
    }
    return null;
  }
  if (node["@type"] === "Product") return node;
  if (Array.isArray(node["@graph"])) return pickProduct(node["@graph"]);
  return null;
}

/** "Adobe", from either a string or a Brand object. */
function brandName(brand) {
  if (typeof brand === "string") return brand.trim();
  if (brand && typeof brand === "object") return String(brand.name ?? "").trim();
  return "";
}

/**
 * A price, or null.
 *
 * NULL RATHER THAN ZERO for a missing price. Zero is a number a
 * customer would read as free, and "we could not read the price" is
 * not the same statement as "this costs nothing".
 */
function money(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(String(value).replace(/[, ]/g, ""));
  if (!Number.isFinite(n) || n < 0) return null;
  /* Above a crore for one licence is a decimal point in the wrong
     place, not a price. Refuse it rather than show it. */
  if (n > 10_000_000) return null;
  return Math.round(n * 100) / 100;
}

/** schema.org availability is a URL; we only care whether it sells. */
function sellable(availability) {
  const s = String(availability ?? "").toLowerCase();
  if (!s) return true;
  return s.includes("instock") || s.includes("inStock".toLowerCase()) || s.includes("limitedavailability");
}

function text(value, max = 400) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

/** Only our own https pages and images. A URL the page supplied that
 *  points anywhere else is dropped, not followed and not stored. */
function ownUrl(value, host) {
  const s = String(value ?? "").trim();
  if (!s) return "";
  try {
    const u = new URL(s);
    if (u.protocol !== "https:") return "";
    if (host && u.hostname !== host) return "";
    return u.toString();
  } catch {
    return "";
  }
}

/**
 * One product page → the rows we keep, or null if it is not a product.
 *
 * @param path the site-relative path, which is the stable identity. The
 *   sku would be the obvious key, and is not: two pages have carried
 *   the same sku, and a page's sku changes when the vendor renames a
 *   plan. The path is what a customer bookmarks.
 */
export function readProduct(html, path, host = "techzoidtechnologies.com") {
  const block = findProductBlock(html);
  if (!block) return null;

  const name = text(block.name, 200);
  if (!name) return null;

  const agg = block.offers && typeof block.offers === "object" ? block.offers : {};
  const list = Array.isArray(agg.offers) ? agg.offers : (agg.price !== undefined ? [agg] : []);

  const offers = list
    .map((o, index) => {
      const price = money(o?.price ?? o?.priceSpecification?.price);
      if (price === null) return null;
      const unit = text(o?.priceSpecification?.referenceQuantity?.unitText, 24);
      return {
        sku: text(o?.sku, 80),
        /* The tier: "1–9 users, billed yearly". The only thing that
           tells two offers of one product apart on screen. */
        label: text(o?.name, 140) || "Standard",
        price,
        currency: text(o?.priceCurrency ?? agg.priceCurrency, 8).toUpperCase() || "INR",
        unit,
        available: sellable(o?.availability ?? agg.availability),
        position: index,
      };
    })
    .filter(Boolean);

  /* A PRODUCT WITH NO READABLE PRICE IS NOT OFFERED. Showing a row a
     customer cannot order, or can order at an unknown price, is worse
     than not showing it — they would ask us why, and we would have to
     say we could not read our own website. */
  if (!offers.length) return null;

  const prices = offers.map((o) => o.price);

  return {
    path,
    name,
    description: text(block.description, 600),
    sku: text(block.sku, 80),
    category: text(block.category, 120),
    brand: text(brandName(block.brand), 80),
    url: ownUrl(block.url, host) || `https://${host}${path}`,
    image_url: ownUrl(block.image, host),
    currency: offers[0].currency,
    from_price: Math.min(...prices),
    to_price: Math.max(...prices),
    available: offers.some((o) => o.available),
    offers,
  };
}

/** The product paths in a sitemap. Parsed with a regex rather than an
 *  XML parser on purpose: we want the <loc> values and nothing else,
 *  and an XML parser on untrusted input is a larger surface than this
 *  job needs. */
export function productPaths(sitemapXml, host = "techzoidtechnologies.com") {
  const seen = new Set();
  for (const m of String(sitemapXml ?? "").matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)) {
    const raw = m[1];
    if (!raw) continue;
    let u;
    try {
      u = new URL(raw);
    } catch {
      continue;
    }
    if (u.protocol !== "https:" || u.hostname !== host) continue;
    if (!/^\/products\/[^/]+\/?$/.test(u.pathname)) continue;
    seen.add(u.pathname.replace(/\/$/, ""));
  }
  return [...seen].sort();
}

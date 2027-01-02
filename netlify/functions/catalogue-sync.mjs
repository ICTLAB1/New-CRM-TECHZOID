import { adminClient } from "../lib/auth.mjs";
import { fail, guard, json } from "../lib/http.mjs";
import { productPaths, readProduct } from "../lib/websiteCatalogue.mjs";

/**
 * Reads the product catalogue off our own website, once a day.
 *
 * THE SCHEDULE IS IN netlify.toml, not here — the same arrangement as
 * followups-run.mjs and website-pull.mjs.
 *
 * ── WHY A COPY AND NOT A LIVE FETCH ──────────────────────────────────
 *
 * The portal could ask the website for prices when a customer opens
 * the page. It must not: that makes every customer's page load depend
 * on the website being up, turns one slow page into a slow portal, and
 * means a customer browsing 30 products sends us 30 fetches. A daily
 * copy is a day stale at worst, which for licence list prices is
 * nothing — they move a few times a year.
 *
 * ── NOTHING IS DELETED ───────────────────────────────────────────────
 *
 * A product that has come off the website is marked gone, not removed.
 * An order request made last week points at it, and a deleted row
 * would make that request unreadable — the customer asked for
 * something and we would no longer be able to say what.
 *
 * ── A FAILED SYNC CHANGES NOTHING ────────────────────────────────────
 *
 * If the sitemap cannot be read, or fewer products come back than a
 * sane catalogue has, the run stops and leaves yesterday's copy alone.
 * The failure mode this guards against is the website returning a
 * maintenance page with a 200 — which would otherwise read as "every
 * product has been withdrawn" and empty the portal.
 */

const HOST = "techzoidtechnologies.com";
const CONCURRENCY = 6;

/* Below this, something is wrong with the site rather than with our
   range. The real figure is around 155; a sync that finds a handful
   has read an error page, and must not be allowed to mark the rest
   gone. */
const MIN_SANE = 40;

/** One page, or null. A single page failing must not fail the run. */
async function readOne(path) {
  try {
    const res = await fetch(`https://${HOST}${path}`, {
      headers: { "user-agent": "TechZoid-CRM-catalogue/1.0" },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) return null;
    return readProduct(await res.text(), path, HOST);
  } catch {
    return null;
  }
}

export async function handler(event) {
  const stop = guard(event, "POST", "POST, GET, OPTIONS");
  if (stop && event.httpMethod !== "GET") return stop;

  let admin;
  try {
    admin = adminClient();
  } catch (err) {
    return fail(event, 500, "The catalogue sync isn't available.", err?.message);
  }

  try {
    const sitemap = await fetch(`https://${HOST}/sitemap.xml`, {
      headers: { "user-agent": "TechZoid-CRM-catalogue/1.0" },
      signal: AbortSignal.timeout(30_000),
    });
    if (!sitemap.ok) {
      return json(event, 200, { ok: false, why: `sitemap returned ${sitemap.status}` });
    }

    const paths = productPaths(await sitemap.text(), HOST);
    if (paths.length < MIN_SANE) {
      return json(event, 200, { ok: false, why: `sitemap listed only ${paths.length} products` });
    }

    const rows = [];
    let cursor = 0;
    const worker = async () => {
      while (cursor < paths.length) {
        const path = paths[cursor++];
        const row = await readOne(path);
        if (row) rows.push(row);
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));

    if (rows.length < MIN_SANE) {
      /* See MIN_SANE above: this is the maintenance-page case, and the
         right response is to change nothing at all. */
      return json(event, 200, { ok: false, why: `only ${rows.length} products parsed; left yesterday's copy alone` });
    }

    const seen = new Set();
    let written = 0;

    for (const row of rows) {
      const { offers, ...product } = row;
      seen.add(product.path);

      const { data: saved, error } = await admin
        .from("website_products")
        .upsert({ ...product, synced_at: new Date().toISOString(), gone_at: null }, { onConflict: "path" })
        .select("id")
        .single();
      if (error || !saved) {
        console.error("catalogue: could not save", product.path, error?.message);
        continue;
      }

      /* The offers are REPLACED, not merged. A tier withdrawn from the
         website must disappear; merging would leave it orderable for
         ever because nothing would ever say to remove it. */
      await admin.from("website_product_offers").delete().eq("product_id", saved.id);
      if (offers.length) {
        await admin.from("website_product_offers").insert(
          offers.map((o) => ({ ...o, product_id: saved.id })),
        );
      }
      written += 1;
    }

    /* Everything we did not see today, that was not already gone. */
    const { data: live } = await admin
      .from("website_products").select("id, path").is("gone_at", null);

    const vanished = (live ?? []).filter((p) => !seen.has(p.path)).map((p) => p.id);
    if (vanished.length) {
      await admin.from("website_products")
        .update({ gone_at: new Date().toISOString() })
        .in("id", vanished);
    }

    return json(event, 200, {
      ok: true,
      listed: paths.length,
      parsed: rows.length,
      written,
      withdrawn: vanished.length,
    });
  } catch (err) {
    console.error("catalogue-sync:", err?.message ?? err);
    return fail(event, 500, "The catalogue sync failed.", err?.message);
  }
}

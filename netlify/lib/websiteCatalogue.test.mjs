import { describe, expect, it } from "vitest";

import { findProductBlock, productPaths, readProduct } from "./websiteCatalogue.mjs";

/**
 * Reading the catalogue off our own website.
 *
 * WHAT THESE PROTECT, worst first:
 *
 *   1. A PAGE WE CANNOT PRICE IS NOT LISTED. A product shown without a
 *      readable price is a row the customer asks us about and we have
 *      to admit we could not read our own website.
 *   2. An informational page is not a product. Autodesk Flex is a
 *      licensing model and the consumer Microsoft 365 plans are not
 *      sold here; neither carries a Product block, and neither may
 *      appear as something to order.
 *   3. Nothing from the page is trusted. It is fetched over a network,
 *      and a URL it supplies that points somewhere else is dropped.
 */

const page = (blocks) => `
<!doctype html><html><head>
${blocks.map((b) => `<script type="application/ld+json">${typeof b === "string" ? b : JSON.stringify(b)}</script>`).join("\n")}
</head><body>…</body></html>`;

const PRODUCT = {
  "@context": "https://schema.org",
  "@type": "Product",
  name: "Adobe Acrobat Pro for Teams",
  description: "PDF creation, editing, e-signature and redaction.",
  sku: "ADB-ACR-PRO-TEAM-A1",
  category: "Document Workflow",
  brand: { "@type": "Brand", name: "Adobe" },
  url: "https://techzoidtechnologies.com/products/adobe-acrobat-pro-teams",
  image: "https://techzoidtechnologies.com/products/tiles/logo-adobe-acrobat-pro.webp",
  offers: {
    "@type": "AggregateOffer",
    priceCurrency: "INR",
    price: "27780.00",
    offerCount: 2,
    availability: "https://schema.org/InStock",
    offers: [
      {
        "@type": "Offer", sku: "A1", name: "1–9 users, billed yearly",
        price: "27780.00", priceCurrency: "INR",
        availability: "https://schema.org/InStock",
        priceSpecification: { referenceQuantity: { unitText: "user" } },
      },
      {
        "@type": "Offer", sku: "A2", name: "10–49 users, billed yearly",
        price: "25900.00", priceCurrency: "INR",
        availability: "https://schema.org/InStock",
      },
    ],
  },
};

describe("finding the product block", () => {
  it("picks it out from among the others", () => {
    const html = page([
      { "@type": "BreadcrumbList" }, { "@type": "FAQPage" },
      PRODUCT, { "@type": "Organization" },
    ]);
    expect(findProductBlock(html)?.name).toBe("Adobe Acrobat Pro for Teams");
  });

  it("survives a neighbouring block that is broken", () => {
    /* One malformed block must not lose the others — a page with a
       truncated FAQ would otherwise drop the whole product. */
    const html = page(["{ this is not json", PRODUCT]);
    expect(findProductBlock(html)?.name).toBe("Adobe Acrobat Pro for Teams");
  });

  it("finds one inside an array or an @graph", () => {
    expect(findProductBlock(page([[{ "@type": "WebPage" }, PRODUCT]]))?.sku).toBe("ADB-ACR-PRO-TEAM-A1");
    expect(findProductBlock(page([{ "@graph": [PRODUCT] }]))?.sku).toBe("ADB-ACR-PRO-TEAM-A1");
  });

  it("says no when the page is not about a product", () => {
    /* Autodesk Flex, the consumer Microsoft 365 plans: real pages with
       no Product block, which must never become orderable rows. */
    expect(findProductBlock(page([{ "@type": "FAQPage" }, { "@type": "WebSite" }]))).toBeNull();
    expect(findProductBlock("<html>nothing here</html>")).toBeNull();
    expect(findProductBlock("")).toBeNull();
  });
});

describe("reading one into rows", () => {
  const row = readProduct(page([PRODUCT]), "/products/adobe-acrobat-pro-teams");

  it("keeps what a customer needs to choose", () => {
    expect(row).toMatchObject({
      path: "/products/adobe-acrobat-pro-teams",
      name: "Adobe Acrobat Pro for Teams",
      brand: "Adobe",
      category: "Document Workflow",
      currency: "INR",
      available: true,
    });
    expect(row.offers).toHaveLength(2);
  });

  it("works out the range across the tiers", () => {
    expect(row.from_price).toBe(25900);
    expect(row.to_price).toBe(27780);
  });

  it("keeps the unit, so the page can say 'per user'", () => {
    expect(row.offers[0].unit).toBe("user");
    expect(row.offers[1].unit).toBe("");
  });

  it("keeps the tier labels, which are the only thing telling them apart", () => {
    expect(row.offers.map((o) => o.label)).toEqual(["1–9 users, billed yearly", "10–49 users, billed yearly"]);
  });

  it("reads a lone offer that is not in a list", () => {
    const one = readProduct(page([{
      ...PRODUCT,
      offers: { "@type": "Offer", price: "1200", priceCurrency: "INR" },
    }]), "/products/x");
    expect(one.offers).toHaveLength(1);
    expect(one.from_price).toBe(1200);
  });

  it("takes a brand written as a plain string", () => {
    const s = readProduct(page([{ ...PRODUCT, brand: "Autodesk" }]), "/products/x");
    expect(s.brand).toBe("Autodesk");
  });
});

describe("refusing what it cannot price", () => {
  it("drops a product with no readable price at all", () => {
    /* THE ONE THAT MATTERS MOST. A row a customer can see and cannot
       order is worse than no row. */
    expect(readProduct(page([{ ...PRODUCT, offers: {} }]), "/products/x")).toBeNull();
    expect(readProduct(page([{ ...PRODUCT, offers: { offers: [{ name: "A tier" }] } }]), "/products/x")).toBeNull();
  });

  it("drops a tier whose price is nonsense, keeping the rest", () => {
    const row = readProduct(page([{
      ...PRODUCT,
      offers: { priceCurrency: "INR", offers: [
        { sku: "A", name: "Good", price: "1000" },
        { sku: "B", name: "Bad", price: "not a number" },
        { sku: "C", name: "Negative", price: "-50" },
        { sku: "D", name: "Absurd", price: "99999999999" },
      ] },
    }]), "/products/x");
    expect(row.offers.map((o) => o.sku)).toEqual(["A"]);
  });

  it("never reads a missing price as free", () => {
    /* Zero is a number a customer reads as "no charge". "We could not
       read it" is a different statement and must not become that one. */
    const row = readProduct(page([{
      ...PRODUCT,
      offers: { priceCurrency: "INR", offers: [{ name: "x", price: "" }, { name: "y", price: "500" }] },
    }]), "/products/x");
    expect(row.offers).toHaveLength(1);
    expect(row.offers[0].price).toBe(500);
  });

  it("drops a product with no name", () => {
    expect(readProduct(page([{ ...PRODUCT, name: "" }]), "/products/x")).toBeNull();
  });
});

describe("not trusting the page", () => {
  it("refuses a url or image pointing at somebody else's site", () => {
    const row = readProduct(page([{
      ...PRODUCT,
      url: "https://evil.example/steal",
      image: "http://evil.example/tracker.gif",
    }]), "/products/adobe-acrobat-pro-teams");

    expect(row.image_url).toBe("");
    /* Falls back to the path we fetched, which we know is ours. */
    expect(row.url).toBe("https://techzoidtechnologies.com/products/adobe-acrobat-pro-teams");
  });

  it("refuses a plain-http image even on our own host", () => {
    const row = readProduct(page([{
      ...PRODUCT, image: "http://techzoidtechnologies.com/x.webp",
    }]), "/products/x");
    expect(row.image_url).toBe("");
  });

  it("does not let a long field become a long column", () => {
    const row = readProduct(page([{
      ...PRODUCT, name: "N".repeat(5000), description: "D".repeat(9000),
    }]), "/products/x");
    expect(row.name.length).toBeLessThanOrEqual(200);
    expect(row.description.length).toBeLessThanOrEqual(600);
  });
});

describe("the sitemap", () => {
  const xml = `<?xml version="1.0"?><urlset>
    <url><loc>https://techzoidtechnologies.com</loc></url>
    <url><loc>https://techzoidtechnologies.com/products/adobe-acrobat-pro-teams</loc></url>
    <url><loc>https://techzoidtechnologies.com/products/3ds-max/</loc></url>
    <url><loc>https://techzoidtechnologies.com/blog/a-post</loc></url>
    <url><loc>https://techzoidtechnologies.com/products/a/deeper/path</loc></url>
    <url><loc>https://techzoid.ae/products/elsewhere</loc></url>
    <url><loc>http://techzoidtechnologies.com/products/insecure</loc></url>
    <url><loc>https://techzoidtechnologies.com/products/adobe-acrobat-pro-teams</loc></url>
  </urlset>`;

  it("takes only our own https product pages, once each", () => {
    expect(productPaths(xml)).toEqual(["/products/3ds-max", "/products/adobe-acrobat-pro-teams"]);
  });

  it("is empty rather than broken on rubbish", () => {
    expect(productPaths("")).toEqual([]);
    expect(productPaths("<html>not a sitemap</html>")).toEqual([]);
    expect(productPaths(null)).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { licenceLines, welcomeWording } from "./tenantWelcome.mjs";

/**
 * The "what was on your order" block, built from the quotation's lines.
 */

const TENANT = {
  tenantId: "72f988bf-86f1-41af-91ab-2d7cd011db47",
  tenantDomain: "acme.onmicrosoft.com",
  adminUser: "admin@acme.onmicrosoft.com",
  orderRef: "TZ/QT/2026-27/0248",
};

describe("turning quotation lines into something a customer reads", () => {
  it("keeps the description and the quantity", () => {
    expect(licenceLines([{ desc: "Microsoft 365 Business Standard", qty: 25, unit: "Nos" }]))
      .toEqual(["Microsoft 365 Business Standard × 25"]);
  });

  /* "× 25 Nos" reads worse than "× 25" and says no more. */
  it("prints the unit only when it is not the ordinary one", () => {
    expect(licenceLines([{ desc: "Implementation", qty: 8, unit: "Hours" }]))
      .toEqual(["Implementation × 8 Hours"]);
    expect(licenceLines([{ desc: "A", qty: 2, unit: "NOS" }])).toEqual(["A × 2"]);
    expect(licenceLines([{ desc: "A", qty: 2, unit: "" }])).toEqual(["A × 2"]);
  });

  /* NOT THE MONEY. The prices were agreed on the quotation; repeating
     them invites a second argument about them in a welcome message. */
  it("carries no prices", () => {
    const out = licenceLines([
      { desc: "Business Standard", qty: 25, rate: 9500, disc: 12, gst: 18 },
    ]);
    expect(out.join(" ")).not.toMatch(/9500|12|18|₹|Rs/);
  });

  it("skips a blank line rather than printing an empty bullet", () => {
    expect(licenceLines([{ desc: "", qty: 3 }, { desc: "   ", qty: 1 }])).toEqual([]);
  });

  it("prints a description with no usable quantity on its own", () => {
    expect(licenceLines([{ desc: "Annual support", qty: 0 }])).toEqual(["Annual support"]);
    expect(licenceLines([{ desc: "Annual support" }])).toEqual(["Annual support"]);
  });

  it("caps a very long quotation", () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ desc: `Item ${i}`, qty: 1 }));
    expect(licenceLines(many)).toHaveLength(20);
    expect(licenceLines(many, 5)).toHaveLength(5);
  });

  it("copes with anything that is not a list of lines", () => {
    for (const junk of [null, undefined, "nope", 7, {}]) {
      expect(licenceLines(junk), String(junk)).toEqual([]);
    }
  });
});

describe("the block in the mail", () => {
  it("is headed by the order it came from", () => {
    const { body } = welcomeWording({
      contactName: "Rajesh", companyName: "Acme", tenant: TENANT, password: "p",
      licences: ["Business Standard × 25"],
    });
    expect(body).toContain("What was on your order (TZ/QT/2026-27/0248):");
    expect(body).toContain("  - Business Standard × 25");
  });

  /* A quotation can carry a laptop. "What is on the tenant" over a line
     for one would be plainly wrong, and the customer is the one person
     certain to notice. */
  it("does not claim the lines are on the tenant", () => {
    const { body } = welcomeWording({
      contactName: "R", companyName: "A", tenant: TENANT, password: "p",
      licences: ["Dell Latitude 5450 × 3"],
    });
    expect(body).not.toMatch(/on the tenant:/i);
  });

  it("leaves the heading unqualified when there is no reference", () => {
    const { body } = welcomeWording({
      contactName: "R", companyName: "A",
      tenant: { ...TENANT, orderRef: "" }, password: "p",
      licences: ["Business Standard × 25"],
    });
    expect(body).toContain("What was on your order:");
  });

  it("leaves the block out entirely when there is nothing to list", () => {
    const { body } = welcomeWording({
      contactName: "R", companyName: "A", tenant: TENANT, password: "p", licences: [],
    });
    expect(body).not.toMatch(/What was on your order/);
  });
});

/**
 * The lookup itself runs against the database, so what is held still
 * here is the shape of the query — and the one thing about it that
 * matters. `order_ref` is free text somebody typed, so matching on the
 * number alone would let a reference typed against one customer pull
 * another's quotation into an email to the wrong company.
 */
describe("how the order is looked up", () => {
  const src = readFileSync(join(process.cwd(), "netlify/functions/tenant-welcome-send.mjs"), "utf8");
  const fn = src.slice(src.indexOf("async function orderedLines"), src.indexOf("async function mayManage"));

  it("filters by the customer as well as the number", () => {
    expect(fn).toContain('.eq("customer_id", customerId)');
    expect(fn).toContain('.eq("data->>number", ref)');
  });

  it("takes the customer from the tenant row, never from the request", () => {
    const call = src.slice(src.indexOf("await orderedLines("));
    expect(call.slice(0, 80)).toContain("row.customer_id");
    expect(call.slice(0, 80)).not.toContain("body.");
  });

  it("looks at quotations first", () => {
    expect(fn).toMatch(/\["quotes", "proformas"\]/);
  });

  /* The sign-in details are the point of the mail; the licence list is a
     courtesy. A failed lookup must not stop the send. */
  it("carries on when the lookup fails", () => {
    expect(fn).toContain("console.warn");
    expect(fn).toContain("continue;");
  });
});

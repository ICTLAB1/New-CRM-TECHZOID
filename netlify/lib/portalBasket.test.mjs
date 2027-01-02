import { describe, expect, it } from "vitest";

import { MAX_LINES, priceBasket, readBasket } from "./portalBasket.mjs";

/**
 * The basket a customer submits.
 *
 * THE ONE THAT MATTERS: the request carries offer ids and quantities
 * and no money. Every price comes back from our own database. A basket
 * that could carry its own prices would let anybody with the portal
 * open record that a customer asked for Autodesk at a rupee — and a
 * salesperson writes the quotation from that request.
 */

const OFFERS = [
  {
    id: "11111111-1111-4111-8111-111111111111", product_id: "p1",
    sku: "ADB-A1", label: "1–9 users, yearly", price: "27780.00",
    currency: "INR", unit: "user", available: true, product_name: "Adobe Acrobat Pro for Teams",
  },
  {
    id: "22222222-2222-4222-8222-222222222222", product_id: "p2",
    sku: "MS-BB", label: "Annual", price: "1870.50",
    currency: "INR", unit: "user", available: true, product_name: "Microsoft 365 Business Basic",
  },
  {
    id: "33333333-3333-4333-8333-333333333333", product_id: "p3",
    sku: "AED-ONE", label: "Annual", price: "400.00",
    currency: "AED", unit: "user", available: true, product_name: "A UAE-priced thing",
  },
  {
    id: "44444444-4444-4444-8444-444444444444", product_id: "p4",
    sku: "GONE", label: "Annual", price: "100.00",
    currency: "INR", unit: "", available: false, product_name: "Withdrawn",
  },
];

const A = OFFERS[0].id;
const B = OFFERS[1].id;

describe("what the browser is allowed to say", () => {
  it("takes offer ids and quantities", () => {
    const out = readBasket({ items: [{ offerId: A, quantity: 5 }, { offerId: B, quantity: 12 }] });
    expect(out.ok).toBe(true);
    expect(out.lines).toEqual([{ offerId: A, quantity: 5 }, { offerId: B, quantity: 12 }]);
  });

  it("ignores a price the browser tries to send", () => {
    /* THE WHOLE POINT. Nothing that costs money survives the read. */
    const out = readBasket({ items: [{ offerId: A, quantity: 1, price: 1, unitPrice: 1, total: 1 }] });
    expect(JSON.stringify(out.lines)).not.toContain("1,");
    expect(out.lines[0]).toEqual({ offerId: A, quantity: 1 });
  });

  it("adds up two lines for the same tier rather than listing both", () => {
    /* A customer who pressed add twice must not read as ten of one
       thing and five of the same thing. */
    const out = readBasket({ items: [{ offerId: A, quantity: 10 }, { offerId: A, quantity: 5 }] });
    expect(out.lines).toEqual([{ offerId: A, quantity: 15 }]);
  });

  it("refuses an id that is not one of ours", () => {
    for (const bad of ["", "not-a-uuid", "' or 1=1 --", "../../etc/passwd", 42, null]) {
      expect(readBasket({ items: [{ offerId: bad, quantity: 1 }] }).ok, String(bad)).toBe(false);
    }
  });

  it("refuses an empty, missing or oversized list", () => {
    expect(readBasket({}).ok).toBe(false);
    expect(readBasket({ items: [] }).ok).toBe(false);
    expect(readBasket({ items: "lots" }).ok).toBe(false);
    const many = Array.from({ length: MAX_LINES + 1 }, (_, i) =>
      ({ offerId: `${String(i).padStart(8, "0")}-1111-4111-8111-111111111111`, quantity: 1 }));
    expect(readBasket({ items: many }).ok).toBe(false);
  });

  it("refuses a quantity that is not a real count", () => {
    for (const q of [0, -5, "many", null, NaN, Infinity]) {
      expect(readBasket({ items: [{ offerId: A, quantity: q }] }).ok, String(q)).toBe(false);
    }
  });

  it("rounds a fractional quantity down rather than ordering 2.7 licences", () => {
    expect(readBasket({ items: [{ offerId: A, quantity: 2.7 }] }).lines[0].quantity).toBe(2);
  });

  it("caps the note rather than storing an essay", () => {
    const out = readBasket({ items: [{ offerId: A, quantity: 1 }], note: "x".repeat(9000) });
    expect(out.note.length).toBeLessThanOrEqual(2000);
  });
});

describe("pricing it from our own rows", () => {
  it("uses our price and our names, not the request's", () => {
    const out = priceBasket([{ offerId: A, quantity: 3 }], OFFERS);
    expect(out.ok).toBe(true);
    expect(out.items[0]).toMatchObject({
      name: "Adobe Acrobat Pro for Teams",
      tier: "1–9 users, yearly",
      sku: "ADB-A1",
      unit_price: 27780,
      quantity: 3,
      unit: "user",
    });
    expect(out.total).toBe(83340);
  });

  it("adds up to the paisa without drifting", () => {
    const out = priceBasket([{ offerId: B, quantity: 7 }], OFFERS);
    expect(out.total).toBe(13093.5);
  });

  it("refuses the whole basket when one line has vanished", () => {
    /* Dropping it silently would have the customer believe they
       ordered something they did not. */
    const out = priceBasket([{ offerId: A, quantity: 1 }, { offerId: "99999999-9999-4999-8999-999999999999", quantity: 1 }], OFFERS);
    expect(out.ok).toBe(false);
    expect(out.error).toMatch(/changed since you opened/);
  });

  it("refuses a line that is no longer available, and names it", () => {
    const out = priceBasket([{ offerId: OFFERS[3].id, quantity: 1 }], OFFERS);
    expect(out.ok).toBe(false);
    expect(out.error).toContain("Withdrawn");
  });

  it("refuses a basket that mixes currencies", () => {
    /* A total adding INR to AED is a number that means nothing, and
       the total is what a salesperson glances at. */
    const out = priceBasket([{ offerId: A, quantity: 1 }, { offerId: OFFERS[2].id, quantity: 1 }], OFFERS);
    expect(out.ok).toBe(false);
    expect(out.error).toMatch(/different currencies/);
  });

  it("carries the currency through rather than assuming rupees", () => {
    const out = priceBasket([{ offerId: OFFERS[2].id, quantity: 2 }], OFFERS);
    expect(out.currency).toBe("AED");
    expect(out.total).toBe(800);
  });

  it("ignores a price on the line itself, even if one gets that far", () => {
    /* readBasket already strips these, so this is the SECOND lock on the
       same door: if that stripping is ever loosened, the pricing layer
       still refuses to read money from anything but our own rows. Without
       this test, a one-line change in readBasket silently lets a browser
       name its own price. */
    const out = priceBasket(
      [{ offerId: A, quantity: 2, price: 1, unitPrice: 1, unit_price: 1, total: 2 }],
      OFFERS,
    );
    expect(out.items[0].unit_price).toBe(27780);
    expect(out.total).toBe(55560);
  });

  it("ignores a name, tier or sku on the line, which a quotation is written from", () => {
    /* Not money, but read by a salesperson as what the customer asked
       for. "Acrobat Pro" must not become whatever the request said. */
    const out = priceBasket(
      [{ offerId: A, quantity: 1, name: "Something else entirely", tier: "Free", sku: "FAKE" }],
      OFFERS,
    );
    expect(out.items[0]).toMatchObject({
      name: "Adobe Acrobat Pro for Teams",
      tier: "1–9 users, yearly",
      sku: "ADB-A1",
    });
  });

  it("refuses a row whose stored price is unusable", () => {
    const broken = [{ ...OFFERS[0], price: "nonsense" }];
    expect(priceBasket([{ offerId: A, quantity: 1 }], broken).ok).toBe(false);
  });
});

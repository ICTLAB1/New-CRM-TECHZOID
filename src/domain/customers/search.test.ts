import { describe, expect, it } from "vitest";
import { customerMatches, customerSubtitle, searchCustomers } from "./search";
import { blankCustomer, type Customer } from "./customer";

const make = (o: Partial<Customer>): Customer => ({ ...blankCustomer("u1", "c1"), ...o });

const ACME = make({
  id: "c-acme", code: "CUST-000124",
  company: "Acme Industries Pvt Ltd", contact: "Rajesh Kumar",
  email: "rajesh@acme.in", phone: "+91 98100 12345",
  city: "New Delhi", state: "Delhi", gstin: "07AAPFU0939F1ZX",
});
const SAPPHIRE = make({
  id: "c-sapphire", code: "CUST-000311",
  company: "Sapphire Auxiliary Pvt. Ltd. (SAPL)", contact: "Meera Nair",
  city: "Bhiwadi", state: "Rajasthan",
});
const LEAD = make({
  id: "web-AB7741", company: "Lootly Manufacturing Company",
  websiteReference: "AB7741",
});

const ALL = [ACME, SAPPHIRE, LEAD];

describe("finding a customer", () => {
  it("matches a name, however it is cased", () => {
    expect(customerMatches(ACME, "acme")).toBe(true);
    expect(customerMatches(ACME, "ACME")).toBe(true);
    expect(customerMatches(ACME, "industries")).toBe(true);
  });

  it("matches the person, not only the company", () => {
    expect(customerMatches(ACME, "rajesh")).toBe(true);
  });

  it("matches a city, for when the name has gone", () => {
    expect(searchCustomers(ALL, "bhiwadi")).toEqual([SAPPHIRE]);
  });

  it("matches a GSTIN pasted off a purchase order", () => {
    expect(searchCustomers(ALL, "07AAPFU0939F1ZX")).toEqual([ACME]);
  });

  /* The Customers list searched `id` — the database key the customer record
     itself says nobody should ever be shown — and not `code`, which is the
     ID printed on every document. Reading one off a quotation and pasting
     it in found nothing at all. */
  it("matches the customer ID a person can actually see", () => {
    expect(searchCustomers(ALL, "CUST-000124")).toEqual([ACME]);
    expect(searchCustomers(ALL, "000311")).toEqual([SAPPHIRE]);
  });

  it("still matches the website reference a lead was filed under", () => {
    expect(searchCustomers(ALL, "AB7741")).toEqual([LEAD]);
  });

  /* "acme delhi" is two facts about one customer, and no single substring
     of any field contains both. */
  it("takes several words as all having to match, in any order", () => {
    expect(customerMatches(ACME, "acme delhi")).toBe(true);
    expect(customerMatches(ACME, "delhi acme")).toBe(true);
    expect(customerMatches(ACME, "acme bhiwadi")).toBe(false);
  });

  it("ignores stray spaces", () => {
    expect(customerMatches(ACME, "  acme   delhi  ")).toBe(true);
  });

  it("matches everybody on an empty query, and keeps the order given", () => {
    expect(searchCustomers(ALL, "")).toEqual(ALL);
    expect(searchCustomers(ALL, "   ")).toEqual(ALL);
  });

  it("returns a copy, so a caller sorting the result cannot reorder the list", () => {
    const out = searchCustomers(ALL, "");
    expect(out).not.toBe(ALL);
    out.reverse();
    expect(ALL[0]).toBe(ACME);
  });

  it("matches nothing rather than everything when nothing matches", () => {
    expect(searchCustomers(ALL, "zzzz")).toEqual([]);
  });
});

describe("the line under the name in a picker", () => {
  it("says what tells two similar names apart", () => {
    expect(customerSubtitle(ACME)).toBe("CUST-000124 · Rajesh Kumar · New Delhi");
  });

  it("falls back to the state when there is no city", () => {
    expect(customerSubtitle(make({ code: "CUST-9", city: "", state: "Kerala" })))
      .toBe("CUST-9 · Kerala");
  });

  it("is empty rather than a row of separators when nothing is known", () => {
    expect(customerSubtitle(make({ code: "", contact: "", city: "", state: "" }))).toBe("");
  });
});

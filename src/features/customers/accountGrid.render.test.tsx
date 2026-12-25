// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { CustomerSheet } from "./CustomerSheet";
import { readFileSync } from "node:fs";
import type { Customer } from "../../domain/customers/customer";

/**
 * The fields get the whole dialog when there is no account beside them.
 *
 * REPORTED AS "no edit options, no detailed version". The sheet lays out
 * as a 1fr account column and a 380px form column. The account column is
 * empty until a profile loads — on a new record, and on any sheet opened
 * before its documents arrive — but the grid went on reserving 1fr for
 * it, so twenty-eight fields were crammed into a narrow strip beside half
 * a dialog of white space. It read as a screen that had failed to load
 * rather than as a form, and the fields past the fold looked missing.
 */
const customer = (over: Partial<Customer> = {}): Customer => ({
  id: "c1", ownerId: "u1", company: "Highbrow Infotech Pvt Ltd",
  contact: "Devesh Kumar", email: "devesh@highbrow.in", phone: "+91 98100 45512",
  currency: "INR", country: "India", state: "Uttar Pradesh",
  createdAt: 0, updatedAt: 0, ...over,
} as Customer);

const sheet = (c: Customer) => {
  render(
    <CustomerSheet
      customer={c}
      users={[{ id: "u1", name: "Abhinav" }]}
      customFields={[]}
      canReassign={false}
      sellerState="Delhi"
      onSave={() => {}}
      onClose={() => {}}
    />,
  );
  return document.querySelector(".account-grid");
};

afterEach(cleanup);

describe("the customer sheet's two columns", () => {
  it("drops to one column when no account has loaded", () => {
    expect(sheet(customer())?.getAttribute("data-solo")).toBe("form");
  });

  /* And the fields are all still there — the complaint was that they
     looked missing, and the reason was the width, not the markup. */
  it("still carries the whole form, not a cut-down one", () => {
    sheet(customer());
    /* Fifteen-odd on a thin record: the "more …" sections stay folded
       while their fields are empty, which is the point of them. A filled
       customer renders nearer thirty. */
    const inputs = document.querySelectorAll("input, select, textarea");
    expect(inputs.length).toBeGreaterThan(15);
    const html = document.body.innerHTML;
    for (const label of ["Company name", "Contact person", "Email", "Phone", "GSTIN", "PAN"]) {
      expect(html, `${label} is missing from the sheet`).toContain(label);
    }
  });

  it("offers the ways out of the form", () => {
    sheet(customer());
    const labels = [...document.querySelectorAll("button")].map((b) => b.textContent?.trim());
    expect(labels).toContain("Save customer");
    expect(labels).toContain("Cancel");
  });

  /* THE ATTRIBUTE ON ITS OWN PROVES NOTHING. jsdom does no layout, so
     every test above still passed with the stylesheet rule deleted —
     the markup said "solo" and nothing made it so. This reads the CSS
     as text, the way the design rules do, so the attribute and the rule
     that gives it meaning cannot be separated. */
  it("has a stylesheet rule that actually collapses the column", () => {
    const css = readFileSync("src/styles/components.css", "utf8");
    const rule = /\.account-grid\[data-solo="form"\]\s*\{([^}]*)\}/.exec(css);
    expect(rule, "no rule in components.css acts on data-solo").toBeTruthy();
    expect(rule?.[1]).toMatch(/grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  });
});

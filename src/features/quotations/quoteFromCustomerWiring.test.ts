import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { newQuotation, type DocSettings } from "../../domain/documents/create";
import type { Customer } from "../../domain/customers/customer";

/**
 * Quote the customer you have open.
 *
 * ── THE ASK ──────────────────────────────────────────────────────────
 *
 * "Here one option must be there to send quotation from the customer
 * panel to the same customer."
 *
 * Quoting somebody you were already looking at meant leaving the customer,
 * opening Quotations, pressing New and finding the same company again in a
 * picker of a few hundred. That is work, and it is a chance to raise the
 * document against the wrong company — which is only noticed once it has
 * been sent.
 *
 * ── WHAT MUST HOLD ───────────────────────────────────────────────────
 *
 * 1. The document is still raised on the screen that owns quotations. The
 *    numbering, the approval floor and the send all live there, and a
 *    second place that makes quotations is a second place for them to
 *    drift apart. Only the customer travels.
 * 2. It travels as the intent's id, which the Workbench already has a
 *    route for — `request(view, kind, id)`.
 * 3. A "new" intent with an id that matches nobody opens an EMPTY
 *    document, not one half-addressed to a customer who is not there.
 * 4. The constructor is what puts the party on, so the delivery address
 *    and the terms come with it.
 *
 * ── WHY PART OF THIS IS A SOURCE TEST ────────────────────────────────
 *
 * The same reason as customerRefreshWiring.test.ts beside it: the screens
 * want an API, a catalog, a price book and a settings object before they
 * will mount, and what matters here is a handful of lines of wiring. What
 * the constructor DOES is checked below against the real function.
 */

const read = (...p: string[]) => readFileSync(join(__dirname, "..", "..", ...p), "utf8");

const SETTINGS = { company: { state: "Delhi" }, defaultGst: 18 } as unknown as DocSettings;
const USER = { id: "u1", name: "Abhinav" };

const customer = (o: Partial<Customer> = {}): Customer =>
  ({ id: "c1", ownerId: "u1", company: "Trident Realty Pvt Ltd", contact: "Rajesh Kumar",
     email: "rajesh@trident.example", stage: "customer", notes: [], ...o } as Customer);

describe("raising a quotation for the customer in front of you", () => {
  it("puts that customer on the document, not a blank party block", () => {
    const doc = newQuotation({ settings: SETTINGS, user: USER, customer: customer() });
    expect(doc.customerId).toBe("c1");
    expect(doc.billName).toContain("Trident Realty");
  });

  it("still makes an ordinary empty quotation when nobody is named", () => {
    /* The + New button on the quotations screen itself, which is the
       path everybody used before this and must keep working. */
    const doc = newQuotation({ settings: SETTINGS, user: USER, customer: null });
    expect(doc.customerId).toBe("");
  });

  it("is offered from the customer row and from the open account", () => {
    const screen = read("features", "customers", "CustomersScreen.tsx");
    expect(screen).toMatch(/onNewQuotation\?: \(customerId: string\) => void/);
    /* The row action. */
    expect(screen).toMatch(/onNewQuotation\(c\.id\)/);
    /* And handed down to the sheet, which closes on the way out — the
       sheet is a modal over this screen, and two records on the page at
       once is how an unsaved-changes prompt lands over a document being
       written. */
    expect(screen).toMatch(/setEditing\(null\);[^}]*onNewQuotation\(id\)/);
  });

  it("is not offered on a customer who has not been saved yet", () => {
    /* There is no customer to quote until the record exists: the
       document would carry an id the database has never seen. */
    expect(read("features", "customers", "CustomersScreen.tsx"))
      .toMatch(/onNewQuotation && !isNew/);
  });

  it("will not throw away unsaved edits to the customer", () => {
    const sheet = read("features", "customers", "CustomerSheet.tsx");
    expect(sheet).toMatch(/disabled=\{unsaved\}/);
    expect(sheet).toMatch(/Save this customer first/);
  });

  it("asks the quotations screen for it, rather than making one here", () => {
    const bench = read("app", "Workbench.tsx");
    expect(bench).toMatch(/onNewQuotation=\{\(id\) => request\("quotations", "new", id\)\}/);
  });

  it("resolves that id against the customer list before building", () => {
    const quotes = read("features", "quotations", "QuotationsScreen.tsx");
    /* A "new" intent now carries a customer. An id that matches nobody
       falls back to null — an empty document, never a half-filled one. */
    expect(quotes).toMatch(/create\(intent\.id \? customers\.find\(\(c\) => c\.id === intent\.id\) \?\? null : null\)/);
    expect(quotes).toMatch(/const create = \(forCustomer: Customer \| null = null\)/);
  });
});

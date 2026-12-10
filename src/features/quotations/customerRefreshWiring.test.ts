import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * An open draft re-reads the customer record.
 *
 * ── WHY A SOURCE TEST ────────────────────────────────────────────────
 *
 * The same reason as saveStaysOpenWiring.test.ts beside it: DocumentEditor
 * wants an API, a catalog, a price book, a customer list and a settings
 * object before it will mount, and what matters here is a handful of lines
 * of wiring. What refreshCustomer DOES is covered properly, against the
 * real function, in domain/documents/create.test.ts. This is what stops the
 * editor quietly stopping calling it.
 *
 * ── THE FAULT IT IS FOR ──────────────────────────────────────────────
 *
 * REPORTED: "after saving additional customer details or any thing updated
 * in segment customer, it is not getting automatically updated or used in
 * while making quotation proforma or anything."
 *
 * The party block on a document is a copy of the customer's details, taken
 * when the customer is picked. Nothing read the record again, so a GSTIN or
 * a delivery address filled in later never reached a draft that had already
 * been started — the person had to retype it, or re-pick the customer.
 *
 * ── WHAT MUST HOLD ───────────────────────────────────────────────────
 *
 * 1. The editor looks the customer up in the list it is given, by the
 *    document's customerId, rather than trusting the copy on the document.
 * 2. It hands that record to refreshCustomer on every change — the effect
 *    depends on the record, and `customers` is rebuilt on every save
 *    anywhere in the app, which is exactly when it should look.
 * 3. It goes through refreshCustomer and NOT applyCustomer. applyCustomer
 *    overwrites the whole block and bumps updatedAt; using it here would
 *    wipe a one-off billing name every time somebody opened the document.
 * 4. The Draft-only rule and the hand-edited rule stay in the domain
 *    function, where they are tested, not spelled out again here.
 */

const read = (f: string) => readFileSync(join(process.cwd(), "src/features/quotations", f), "utf8");

describe("an open draft follows the customer record", () => {
  const editor = read("DocumentEditor.tsx");

  it("finds the customer as the list has them now, by the document's id", () => {
    expect(editor).toMatch(
      /const linked = doc\.customerId \? customers\.find\(\(c\) => c\.id === doc\.customerId\) \?\? null : null;/,
    );
  });

  it("hands that record to refreshCustomer whenever it changes", () => {
    const effect = editor.slice(editor.indexOf("useEffect(() => {"));
    expect(effect).toContain("setDoc((d) => refreshCustomer(d, linked, settings as DocSettings));");
    /* depending on `linked` is what makes it look again after a save */
    expect(effect).toMatch(/\}, \[linked, settings\]\);/);
  });

  it("imports refreshCustomer from the domain, not a local copy", () => {
    expect(editor).toContain("applyCustomer, refreshCustomer,");
    expect(editor).toContain('} from "../../domain/documents/create";');
  });

  /* The picker overwrites on purpose: somebody who has just chosen a
     customer has chosen their details too. A refresh must not. */
  it("does not use the overwriting apply for the refresh", () => {
    const effect = editor.slice(editor.indexOf("useEffect(() => {"));
    const body = effect.slice(0, effect.indexOf("}, [linked, settings]);"));
    expect(body).not.toContain("applyCustomer");
  });

  it("leaves the draft-only and hand-edited rules to the domain", () => {
    const effect = editor.slice(editor.indexOf("useEffect(() => {"));
    const body = effect.slice(0, effect.indexOf("}, [linked, settings]);"));
    expect(body).not.toContain('"Draft"');
    expect(body).not.toContain("partySource");
  });
});

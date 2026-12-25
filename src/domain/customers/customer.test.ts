import { describe, expect, it } from "vitest";
import { blankCustomer, upsertCustomer, type Customer } from "./customer";

describe("putting a saved customer back in the list", () => {
  const c = (id: string, company: string): Customer =>
    ({ ...blankCustomer("u1", id), company });

  it("prepends one that is not there yet", () => {
    const out = upsertCustomer([c("a", "Acme")], c("b", "Beta"));
    expect(out.map((x) => x.id)).toEqual(["b", "a"]);
  });

  /* THE ONE IT EXISTS FOR. A GSTIN corrected from a quotation must not
     leave the old row behind it: every screen reading the list by id would
     get whichever it found first, and half of them would print the GSTIN
     that was just fixed. */
  it("replaces one that is, in place, leaving no duplicate", () => {
    const before = [c("a", "Acme"), c("b", "Beta"), c("x", "Xeno")];
    const out = upsertCustomer(before, c("b", "Beta Industries Pvt Ltd"));
    expect(out.map((x) => x.id)).toEqual(["a", "b", "x"]);
    expect(out.filter((x) => x.id === "b")).toHaveLength(1);
    expect(out[1]?.company).toBe("Beta Industries Pvt Ltd");
  });

  it("does not disturb the list it was given", () => {
    const before = [c("a", "Acme")];
    upsertCustomer(before, c("a", "Changed"));
    expect(before[0]?.company).toBe("Acme");
  });
});

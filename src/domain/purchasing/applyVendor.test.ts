import { describe, expect, it } from "vitest";
import { applyVendor, fullAddress, vendorMatching } from "./applyVendor";
import type { Vendor } from "./vendor";
import type { SalesDocument } from "../documents/create";

/**
 * REPORTED: "why supplier list not coming here" — typing "Mir" into the
 * Supplier box on a purchase order offered nothing.
 *
 * Nothing was wrong with the vendor master. The editor never had it, and
 * the Supplier box was a plain text input, so every purchase order had
 * its supplier's name, GSTIN, address and state typed out again from a
 * record the CRM already held.
 */

const vendor = (over: Partial<Vendor> = {}): Vendor => ({
  id: "v1", ownerId: "u1",
  name: "Microgenesis Cadsoft Limited",
  gstin: "33AAACR5074P1ZK",
  address: "No 5, Residency Road",
  city: "Bengaluru",
  state: "Karnataka",
  pincode: "560025",
  country: "India",
  contacts: [
    { id: "c1", name: "Priya Nair", email: "priya@example.com", phone: "9845012345", forQuotes: true },
  ],
  ...over,
} as Vendor);

const po = (over: Partial<SalesDocument> = {}): SalesDocument => ({
  vendorName: "", vendorGstin: "", vendorAddress: "", vendorState: "",
  vendorCountry: "India", vendorContact: "", vendorEmail: "", vendorPhone: "",
  ...over,
} as SalesDocument);

describe("putting a vendor on a purchase order", () => {
  it("fills the name", () => {
    expect(applyVendor(po(), vendor()).vendorName).toBe("Microgenesis Cadsoft Limited");
  });

  it("fills the GSTIN, which was being typed off a bill every time", () => {
    expect(applyVendor(po(), vendor()).vendorGstin).toBe("33AAACR5074P1ZK");
  });

  /* The field that decides CGST+SGST versus IGST on what they charge. */
  it("fills the state", () => {
    expect(applyVendor(po(), vendor()).vendorState).toBe("Karnataka");
  });

  it("builds the address with the city and pincode", () => {
    const out = applyVendor(po(), vendor());
    expect(out.vendorAddress).toContain("No 5, Residency Road");
    expect(out.vendorAddress).toContain("Bengaluru");
    expect(out.vendorAddress).toContain("560025");
  });

  it("takes the contact marked for quotes", () => {
    const out = applyVendor(po(), vendor({
      contacts: [
        { id: "c1", name: "Reception", email: "hello@example.com" },
        { id: "c2", name: "Priya Nair", email: "priya@example.com", forQuotes: true },
      ],
    }));
    expect(out.vendorContact).toBe("Priya Nair");
    expect(out.vendorEmail).toBe("priya@example.com");
  });

  it("falls back to the only contact there is", () => {
    const out = applyVendor(po(), vendor({
      contacts: [{ id: "c1", name: "Reception", phone: "9845000000" }],
    }));
    expect(out.vendorContact).toBe("Reception");
    expect(out.vendorPhone).toBe("9845000000");
  });

  it("defaults the country to India when the vendor names none", () => {
    expect(applyVendor(po(), vendor({ country: "" })).vendorCountry).toBe("India");
  });

  it("keeps a country the vendor does name", () => {
    expect(applyVendor(po(), vendor({ country: "Singapore" })).vendorCountry).toBe("Singapore");
  });

  it("leaves the rest of the document alone", () => {
    const before = po({ notes: "Deliver before the 10th" } as Partial<SalesDocument>);
    const after = applyVendor(before, vendor());
    expect((after as { notes?: string }).notes).toBe("Deliver before the 10th");
  });
});

describe("what it refuses to wipe", () => {
  /* Half the master is filled in over time — a vendor added in a hurry
     has a name and little else. Picking one must not empty the form. */
  it("does not erase a typed GSTIN with a vendor that has none", () => {
    const out = applyVendor(po({ vendorGstin: "29AAFCD5862R1ZM" }), vendor({ gstin: "" }));
    expect(out.vendorGstin).toBe("29AAFCD5862R1ZM");
  });

  it("does not erase a typed address", () => {
    const out = applyVendor(
      po({ vendorAddress: "Plot 4, Okhla Phase II" }),
      vendor({ address: "", city: "", pincode: "" }),
    );
    expect(out.vendorAddress).toBe("Plot 4, Okhla Phase II");
  });

  it("does not erase a typed state", () => {
    const out = applyVendor(po({ vendorState: "Delhi" }), vendor({ state: "" }));
    expect(out.vendorState).toBe("Delhi");
  });

  it("does not touch the contact fields when the vendor has no contacts", () => {
    const out = applyVendor(
      po({ vendorContact: "Ravi", vendorEmail: "ravi@example.com" }),
      vendor({ contacts: [] }),
    );
    expect(out.vendorContact).toBe("Ravi");
    expect(out.vendorEmail).toBe("ravi@example.com");
  });

  /* Un-picking is a choice to type one, not a request to be emptied. */
  it("changes nothing at all when the choice is cleared", () => {
    const before = po({ vendorName: "Someone Typed", vendorGstin: "29AAFCD5862R1ZM" });
    expect(applyVendor(before, null)).toEqual(before);
  });
});

describe("finding the vendor a document is already against", () => {
  const all = [vendor(), vendor({ id: "v2", name: "ASD Technologies" })];

  it("matches on the name", () => {
    expect(vendorMatching(all, "ASD Technologies")?.id).toBe("v2");
  });

  /* A name typed before the master existed differs in small ways. */
  it("ignores case, spacing and punctuation", () => {
    expect(vendorMatching(all, "  microgenesis  cadsoft limited. ")?.id).toBe("v1");
  });

  it("finds nothing for a supplier who is not on file", () => {
    expect(vendorMatching(all, "Somebody Else")).toBe(null);
  });

  it("finds nothing for an empty name", () => {
    expect(vendorMatching(all, "")).toBe(null);
    expect(vendorMatching(all, undefined)).toBe(null);
  });
});

describe("the address as it prints", () => {
  it("puts the city and pincode under the street", () => {
    expect(fullAddress(vendor())).toBe("No 5, Residency Road\nBengaluru 560025");
  });

  it("copes with a vendor that has only a street", () => {
    expect(fullAddress(vendor({ city: "", pincode: "" }))).toBe("No 5, Residency Road");
  });

  it("copes with a vendor that has nothing", () => {
    expect(fullAddress(vendor({ address: "", city: "", pincode: "" }))).toBe("");
  });
});

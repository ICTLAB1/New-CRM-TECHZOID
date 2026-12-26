import { OBJ_TYPE } from "./objType";
import { describe, expect, it } from "vitest";
import {
  applyCustomer, CARRIED_FIELDS, CUSTOMER_DERIVED_FIELDS, documentFieldsFrom,
  duplicateQuotation, effectiveStatus, invoiceFrom, newProforma, newQuotation,
  proformaFromQuotation, refreshCustomer, shippingFieldsFrom, taxTypeFor,
  type DocSettings, type SalesDocument,
} from "./create";
import { SELLER_TOKEN } from "./terms";
import { blankCustomer, type Customer } from "../customers/customer";

const SETTINGS: DocSettings = {
  quotePrefix: "TZ/QT", quoteSeq: 7,
  proformaPrefix: "TZ/PI", proformaSeq: 3,
  defaultCurrency: "INR", defaultTaxType: "gst", defaultGst: 18, defaultValidityDays: 15,
};
const USER = { id: "u1", name: "Priyanshi Sharma" };
const TODAY = "2026-08-24";

const domestic = (o: Partial<Customer> = {}): Customer => ({
  ...blankCustomer("u-owner", "c1"),
  company: "Acme Industries Pvt Ltd", contact: "Rajesh Kumar",
  address: "12 Industrial Area", city: "New Delhi", pincode: "110034",
  state: "Delhi", country: "India",
  gstin: "07AAPFU0939F1ZX", pan: "AAPFU0939F",
  email: "rajesh@acme.in", phone: "+91 98100 12345",
  currency: "INR", taxType: "gst", ...o,
});

const foreign = (): Customer => domestic({
  company: "Gulf Marine Services FZ-LLC", country: "United Arab Emirates",
  state: "", gstin: "", pan: "", currency: "AED", taxType: "none",
});

describe("customer to document", () => {
  it("carries every field on the list", () => {
    const fields = documentFieldsFrom(domestic(), SETTINGS);
    for (const key of CUSTOMER_DERIVED_FIELDS) {
      expect(fields, key).toHaveProperty(key);
    }
  });

  it("carries the four fields v1 dropped", () => {
    // billCountry, billPan, currency and taxType were lost by the customer
    // picker — and again, separately, by proforma generation.
    const fields = documentFieldsFrom(foreign(), SETTINGS);
    expect(fields.billCountry).toBe("United Arab Emirates");
    expect(fields.currency).toBe("AED");
    expect(fields.taxType).toBe("none");
    expect(documentFieldsFrom(domestic(), SETTINGS).billPan).toBe("AAPFU0939F");
  });

  it("builds the address from the parts the customer record holds", () => {
    expect(documentFieldsFrom(domestic(), SETTINGS).billAddress).toBe("12 Industrial Area, New Delhi, 110034");
  });

  it("moves ownership to the customer's owner", () => {
    expect(documentFieldsFrom(domestic(), SETTINGS).ownerId).toBe("u-owner");
  });

  it("falls back to settings defaults with no customer", () => {
    const fields = documentFieldsFrom(null, SETTINGS);
    expect(fields).toMatchObject({ currency: "INR", taxType: "gst", billCountry: "India", billState: "Delhi" });
  });
});

describe("tax regime for a customer", () => {
  it("uses the customer's own setting first", () => {
    expect(taxTypeFor(domestic({ taxType: "vat" }), SETTINGS)).toBe("vat");
  });

  it("exempts an export, because GST cannot apply to one", () => {
    expect(taxTypeFor(domestic({ country: "Singapore", taxType: "" }), SETTINGS)).toBe("none");
  });

  it("uses the configured default at home", () => {
    expect(taxTypeFor(domestic({ taxType: "" }), SETTINGS)).toBe("gst");
  });
});

describe("applying a customer to an existing document", () => {
  it("sets every derived field", () => {
    // New documents are created with no customer and linked afterwards, so
    // this is the real entry point for these fields.
    const blank = newQuotation({ settings: SETTINGS, user: USER, today: TODAY });
    const linked = applyCustomer(blank, foreign(), SETTINGS);
    expect(linked.billCountry).toBe("United Arab Emirates");
    expect(linked.currency).toBe("AED");
    expect(linked.taxType).toBe("none");
    expect(linked.billName).toBe("Gulf Marine Services FZ-LLC");
  });

  it("leaves everything else untouched", () => {
    const q = newQuotation({ settings: SETTINGS, user: USER, today: TODAY });
    const edited = { ...q, subject: "Custom subject", referenceNo: "PO/123", items: [] };
    const linked = applyCustomer(edited, domestic(), SETTINGS);
    expect(linked.subject).toBe("Custom subject");
    expect(linked.referenceNo).toBe("PO/123");
    expect(linked.number).toBe(q.number);
  });

  it("clears the link when the customer is removed", () => {
    const q = applyCustomer(newQuotation({ settings: SETTINGS, user: USER }), domestic(), SETTINGS);
    expect(applyCustomer(q, null, SETTINGS).customerId).toBe("");
  });
});

describe("new quotation", () => {
  const q = newQuotation({ settings: SETTINGS, user: USER, customer: domestic(), today: TODAY });

  it("numbers from the configured prefix and sequence", () => {
    expect(q.number).toBe("TZ/QT/2026-27/0007");
  });

  it("starts as a draft, valid for the configured period", () => {
    expect(q.status).toBe("Draft");
    expect(q.date).toBe(TODAY);
    expect(q.validUntil).toBe("2026-09-08");
  });

  it("opens with one empty line at the default tax rate", () => {
    expect(q.items).toHaveLength(1);
    expect(q.items[0]?.gst).toBe(18);
  });

  it("falls back to seven days when Settings has no validity set", () => {
    /* The fallback is load-bearing: a company whose settings row has no
       defaultValidityDays gets this, and it has to agree with clause 1 of
       the terms the same document carries. */
    const { defaultValidityDays: _omitted, ...noValidity } = SETTINGS;
    const q = newQuotation({ settings: noValidity, user: USER, customer: domestic(), today: TODAY });
    /* TODAY is 2026-08-24. */
    expect(q.validUntil).toBe("2026-08-31");
    expect(q.terms[0]).toContain("valid for 7 days");
  });

  it("uses domestic terms for an Indian customer", () => {
    expect(q.terms[0]).toContain("valid for 7 days");
  });

  it("uses export terms for a customer outside India", () => {
    // An export quotation carrying GST clauses and Indian jurisdiction is a
    // real commercial problem, not a cosmetic one.
    const e = newQuotation({ settings: SETTINGS, user: USER, customer: foreign(), today: TODAY });
    expect(e.terms.join(" ")).toContain("Incoterms 2020");
    expect(e.terms.join(" ")).not.toContain("CGST");
  });

  it("records who prepared it", () => {
    expect(q.preparedBy).toBe("Priyanshi Sharma");
  });
});

describe("proforma from a quotation", () => {
  const quote: SalesDocument = {
    ...newQuotation({ settings: SETTINGS, user: USER, customer: foreign(), today: TODAY }),
    shipSameAsBilling: false,
    shipName: "Gulf Marine Warehouse", shipAddress: "Plot 9, Free Zone",
    shipState: "Ajman", shipCountry: "United Arab Emirates",
    shipContact: "Omar", shipPhone: "+971 50 123 4567", shipEmail: "omar@gulf.ae",
    shipGstin: "", shipPan: "",
    referenceNo: "PO/GM/2026/12", enquiryRef: "ENQ-99", customerCode: "CUST-000123",
    subject: "Marine IT refresh", status: "Accepted", roundOff: false,
  };
  const pf = proformaFromQuotation(quote, SETTINGS, USER, TODAY);

  it("carries EVERY field on the carried list", () => {
    // This is the test that would have caught hard-won detail #4.
    for (const key of CARRIED_FIELDS) {
      expect(pf[key], key).toEqual(quote[key]);
    }
  });

  it("carries the four fields v1 dropped, and all the shipping ones", () => {
    expect(pf.billCountry).toBe("United Arab Emirates");
    expect(pf.billPan).toBe(quote.billPan);
    expect(pf.currency).toBe("AED");
    expect(pf.taxType).toBe("none");
    expect(pf.shipName).toBe("Gulf Marine Warehouse");
    expect(pf.shipState).toBe("Ajman");
    expect(pf.shipEmail).toBe("omar@gulf.ae");
    expect(pf.shipSameAsBilling).toBe(false);
  });

  it("does NOT inherit the quotation's terms", () => {
    /* THE REPORT: a proforma invoice printed "Quotation Validity: This
       quotation is valid for 7 days" and asked for acceptance of an
       offer it was no longer making. It takes the proforma set, and
       this one is a UAE customer so it takes the export one. */
    const joined = pf.terms.join(" ");
    expect(joined.toLowerCase()).not.toContain("quotation");
    expect(joined).toContain("Incoterms 2020");
    expect(joined).toContain("It is not a tax invoice");
  });

  it("takes a fresh proforma number and keeps the link back", () => {
    expect(pf.number).toBe("TZ/PI/2026-27/0003");
    expect(pf.quoteId).toBe(quote.id);
    expect(pf.quoteNumber).toBe(quote.number);
    expect(pf.id).not.toBe(quote.id);
  });

  it("starts as a draft, whatever the quotation's status was", () => {
    expect(pf.status).toBe("Draft");
  });

  it("copies the line items with fresh ids, so editing one does not edit both", () => {
    expect(pf.items.map((i) => i.desc)).toEqual(quote.items.map((i) => i.desc));
    expect(pf.items[0]?.id).not.toBe(quote.items[0]?.id);
  });

  it("opens an empty payment ledger", () => {
    expect(pf.paymentHistory).toEqual([]);
    expect(pf.advancePercent).toBe(100);
  });
});

describe("duplicating a quotation", () => {
  const quote = {
    ...newQuotation({ settings: SETTINGS, user: USER, customer: domestic(), today: "2026-01-01" }),
    status: "Accepted", revisionNo: 3, referenceNo: "PO/9",
  };
  const copy = duplicateQuotation(quote, SETTINGS, TODAY);

  /* The copy's lines point back at the ones they were copied from, which
     is how the Admin-only costs follow a document that is duplicated
     rather than being re-entered. See supabase/087_carry_line_costs.sql. */
  it("remembers which line of the original each line came from", () => {
    expect(copy.items.map((i) => i.sourceLineId)).toEqual(quote.items.map((i) => i.id));
    expect(copy.items.every((i) => i.id !== i.sourceLineId)).toBe(true);
  });

  it("takes a fresh number", () => {
    // Two live documents claiming to be the same one is worse than no copy.
    expect(copy.number).toBe("TZ/QT/2026-27/0007");
    expect(copy.id).not.toBe(quote.id);
  });

  it("resets to Draft", () => {
    // Copying "Accepted" would claim the customer accepted something they
    // have never seen.
    expect(copy.status).toBe("Draft");
    expect(copy.revisionNo).toBe(0);
  });

  it("refreshes the dates", () => {
    expect(copy.date).toBe(TODAY);
    expect(copy.validUntil).toBe("2026-09-08");
  });

  it("keeps every party, shipping and commercial field", () => {
    for (const key of CARRIED_FIELDS) {
      expect(copy[key], key).toEqual(quote[key]);
    }
  });

  it("copies items with fresh ids", () => {
    expect(copy.items[0]?.id).not.toBe(quote.items[0]?.id);
  });
});

describe("the carried field list", () => {
  it("covers every party and shipping field a document has", () => {
    // The guard: a new field added to the document must be considered here,
    // not silently dropped by conversion. If this fails, add the field to
    // CARRIED_FIELDS or state why it should not carry.
    const q = newQuotation({ settings: SETTINGS, user: USER, customer: domestic() });
    const partyFields = Object.keys(q).filter((k) => /^(bill|ship)/.test(k));
    for (const key of partyFields) {
      expect(CARRIED_FIELDS as readonly string[], key).toContain(key);
    }
    for (const key of ["currency", "taxType", "customerId"]) {
      expect(CARRIED_FIELDS as readonly string[], key).toContain(key);
    }
  });

  it("does not carry anything that must be fresh", () => {
    for (const key of ["id", "number", "status", "date", "validUntil", "createdAt", "revisionNo"]) {
      expect(CARRIED_FIELDS as readonly string[], key).not.toContain(key);
    }
  });
});

describe("effective status", () => {
  it("reads a sent quotation past its validity as expired", () => {
    expect(effectiveStatus({ status: "Sent", validUntil: "2026-08-01" }, TODAY)).toBe("Expired");
  });

  it("leaves an accepted quotation alone, however old", () => {
    expect(effectiveStatus({ status: "Accepted", validUntil: "2020-01-01" }, TODAY)).toBe("Accepted");
  });

  it("leaves a draft alone — it was never sent to anyone", () => {
    expect(effectiveStatus({ status: "Draft", validUntil: "2020-01-01" }, TODAY)).toBe("Draft");
  });

  it("does not expire on the validity date itself", () => {
    expect(effectiveStatus({ status: "Sent", validUntil: TODAY }, TODAY)).toBe("Sent");
  });
});

describe("where the goods go", () => {
  /* A head office billing in Delhi and taking delivery at a plant in
     Bhiwadi is the ordinary case. Asked once on the customer; carried onto
     every document from there. */
  const withDelivery = (o: Partial<Customer> = {}): Customer => domestic({
    shipSame: false,
    shipAddress: "Plot 44, RIICO Industrial Area",
    shipCity: "Bhiwadi",
    shipState: "Rajasthan",
    shipPincode: "301019",
    shipContact: "Stores — Mr Yadav",
    shipPhone: "+91 99999 00000",
    ...o,
  });

  it("ships to billing when the customer has said nothing", () => {
    const ship = shippingFieldsFrom(domestic());
    expect(ship.shipSameAsBilling).toBe(true);
    expect(ship.shipAddress).toBe("");
  });

  it("ships to billing when the customer says they are the same", () => {
    expect(shippingFieldsFrom(withDelivery({ shipSame: true })).shipSameAsBilling).toBe(true);
  });

  it("ignores a delivery address that is only a tick with nothing behind it", () => {
    // Half-filled is how a document ends up addressed to a blank line.
    expect(shippingFieldsFrom(withDelivery({ shipAddress: "   " })).shipSameAsBilling).toBe(true);
  });

  it("carries the whole delivery address onto the document", () => {
    const ship = shippingFieldsFrom(withDelivery());
    expect(ship.shipSameAsBilling).toBe(false);
    expect(ship.shipAddress).toBe("Plot 44, RIICO Industrial Area, Bhiwadi, 301019");
    expect(ship.shipState).toBe("Rajasthan");
    expect(ship.shipContact).toBe("Stores — Mr Yadav");
    expect(ship.shipPhone).toBe("+91 99999 00000");
  });

  it("falls back to the main contact where the delivery site names nobody", () => {
    const ship = shippingFieldsFrom(withDelivery({ shipContact: "", shipPhone: "" }));
    expect(ship.shipContact).toBe("Rajesh Kumar");
    expect(ship.shipPhone).toBe("+91 98100 12345");
  });

  it("never guesses a GSTIN for the delivery site", () => {
    // A tax figure nobody checked is worse than a blank one.
    const ship = shippingFieldsFrom(withDelivery());
    expect(ship.shipGstin).toBe("");
    expect(ship.shipPan).toBe("");
  });

  it("reaches a new quotation, not just the helper", () => {
    const doc = newQuotation({ settings: SETTINGS, user: USER, customer: withDelivery(), today: TODAY });
    expect(doc.shipSameAsBilling).toBe(false);
    expect(doc.shipAddress).toContain("Bhiwadi");
  });
});

describe("terms follow the customer", () => {
  const invoice = () => invoiceFrom(null, SETTINGS, USER, TODAY);

  it("gives a new tax invoice invoice terms, not the quotation's", () => {
    /* The reported symptom: every tax invoice opened with "Quotation is
       valid for 30 days from the date of issue". */
    const terms = invoice().terms.join(" ");
    expect(terms).toContain("Payment is due by the date stated on this invoice");
    expect(terms.toLowerCase()).not.toContain("quotation");
  });

  it("switches a domestic invoice to the export set when the customer is abroad", () => {
    const linked = applyCustomer(invoice(), foreign(), SETTINGS, "invoice");
    const terms = linked.terms.join(" ");
    expect(terms).toContain("zero-rated");
    expect(terms).toContain("importer of record");
    /* GST charged and Delhi courts on a Sharjah invoice is a tax figure
       and a jurisdiction, not a wording. */
    expect(terms).not.toContain("Goods and services tax has been charged");
  });

  it("and back again", () => {
    const abroad = applyCustomer(invoice(), foreign(), SETTINGS, "invoice");
    const home = applyCustomer(abroad, domestic(), SETTINGS, "invoice");
    expect(home.terms.join(" ")).toContain("Goods and services tax has been charged");
  });

  it("never overwrites a clause somebody has edited", () => {
    /* A negotiated term is an agreement. Replacing it because the customer
       field changed would lose it with nothing on screen to show for it. */
    const negotiated = { ...invoice(), terms: ["Payment within 7 days, agreed by phone."] };
    expect(applyCustomer(negotiated, foreign(), SETTINGS, "invoice").terms)
      .toEqual(["Payment within 7 days, agreed by phone."]);
  });

  it("does the same for a quotation, which is where it was already right", () => {
    const q = newQuotation({ settings: SETTINGS, user: USER });
    expect(applyCustomer(q, foreign(), SETTINGS).terms.join(" ")).toContain("Incoterms 2020");
  });
});

describe("duplicating a document of any kind", () => {
  /* It was quotation-only in everything but name: it stamped the quotation
     objType and drew its preview number from the quotation prefix whatever
     it was handed, which is why the button was only ever offered on
     quotations and purchase orders. */
  const base = { ...newQuotation({ settings: SETTINGS, user: USER, today: TODAY }), billName: "Acme" };

  it("keeps a purchase order a purchase order", () => {
    const copy = duplicateQuotation({ ...base }, SETTINGS, TODAY, "purchase_order");
    expect(copy.objType).toBe(OBJ_TYPE.purchase_order);
    expect(copy.number).toContain("PO");
  });

  it("keeps a tax invoice a tax invoice", () => {
    const copy = duplicateQuotation({ ...base }, SETTINGS, TODAY, "invoice");
    expect(copy.objType).toBe(OBJ_TYPE.invoice);
    expect(copy.number).toContain("INV");
  });

  it("keeps a proforma a proforma", () => {
    const copy = duplicateQuotation({ ...base }, SETTINGS, TODAY, "proforma");
    expect(copy.objType).toBe(OBJ_TYPE.proforma);
    expect(copy.number).toContain("PI");
  });

  it("still defaults to a quotation", () => {
    expect(duplicateQuotation({ ...base }, SETTINGS, TODAY).objType).toBe(OBJ_TYPE.quotation);
  });

  it("carries no payments across", () => {
    /* Copying a tax invoice to bill the same customer again must not
       present itself as part paid, which would take it out of the
       receivables it belongs in. */
    const paid = { ...base, paymentHistory: [{ id: "p1", amount: 5000, date: TODAY, method: "NEFT", reference: "x" }] };
    expect(duplicateQuotation(paid as never, SETTINGS, TODAY, "invoice").paymentHistory).toEqual([]);
  });

  it("comes back as a draft, whatever the original was", () => {
    const sent = { ...base, status: "Sent" as const };
    expect(duplicateQuotation(sent, SETTINGS, TODAY, "invoice").status).toBe("Draft");
  });
});

describe("new proforma", () => {
  it("asks for proforma terms, not a quotation's", () => {
    /* newProforma called termsFor() without saying what it was making,
       so it got the default — "quotation" — and with it the workspace's
       quotation terms. */
    const pf = newProforma({ settings: SETTINGS, user: USER, customer: domestic(), today: TODAY });
    const joined = pf.terms.join(" ");
    /* THIS USED TO BAN THE WORD "quotation" ANYWHERE IN THEM, which was a
       fair proxy while the set was derived from the quotation's by
       rewriting every mention of the document. The supplied schedule of
       sale terms is not: it applies to quotations AND proformas and says
       so in its first clause, so the word belongs in it.
       What must never happen is this DOCUMENT calling itself a quotation,
       and that is what is asserted now. */
    expect(joined.toLowerCase()).not.toContain("this quotation");
    expect(joined).toContain("ACCEPTANCE AND BINDING NATURE OF ORDERS");
    expect(joined).toContain("payment schedule mentioned in the Proforma Invoice");
  });

  it("ignores the workspace's quotation default, which is a quotation's", () => {
    /* The default under Settings → "Default terms and conditions" is
       copied onto every new QUOTATION. A proforma taking it is how the
       wording came to be wrong in the first place. */
    const withDefault = { ...SETTINGS, defaultTerms: ["Quotation is valid for 30 days.", "Pay us."] };
    const pf = newProforma({ settings: withDefault, user: USER, customer: domestic(), today: TODAY });
    expect(pf.terms.join(" ")).not.toContain("Pay us.");
    expect(pf.terms.length).toBeGreaterThan(10);
  });

  it("fills the company's name in, as every other set does", () => {
    const pf = newProforma({ settings: SETTINGS, user: USER, customer: domestic(), today: TODAY });
    expect(pf.terms.join(" ")).not.toContain(SELLER_TOKEN);
  });
});

describe("a document follows the customer record", () => {
  const withDelivery = (o: Partial<Customer> = {}): Customer => domestic({
    shipSame: false,
    shipAddress: "Plot 44, RIICO Industrial Area",
    shipCity: "Bhiwadi", shipState: "Rajasthan", shipPincode: "301019",
    shipContact: "Stores - Mr Yadav", shipPhone: "+91 99999 00000",
    ...o,
  });

  /* A document is always created unlinked and linked through the picker, so
     applyCustomer is the only path that matters. It applied the billing copy
     and not the delivery one, and every document went to the head office. */
  const picked = (c: Customer) =>
    applyCustomer(newQuotation({ settings: SETTINGS, user: USER, today: TODAY }), c, SETTINGS);

  it("carries the delivery address through the picker", () => {
    const q = picked(withDelivery());
    expect(q.shipSameAsBilling).toBe(false);
    expect(q.shipAddress).toBe("Plot 44, RIICO Industrial Area, Bhiwadi, 301019");
    expect(q.shipState).toBe("Rajasthan");
    expect(q.shipContact).toBe("Stores - Mr Yadav");
  });

  it("still ships to billing for a customer who has said nothing", () => {
    const q = picked(domestic());
    expect(q.shipSameAsBilling).toBe(true);
    expect(q.shipAddress).toBe("");
  });

  it("records what the customer record supplied, so a refresh can tell", () => {
    const q = picked(withDelivery());
    expect(q.partySource?.billGstin).toBe("07AAPFU0939F1ZX");
    expect(q.partySource?.shipAddress).toBe(q.shipAddress);
    /* identity and ownership are not party details */
    expect(q.partySource).not.toHaveProperty("customerId");
    expect(q.partySource).not.toHaveProperty("ownerId");
  });

  describe("refreshCustomer", () => {
    const draft = (c: Customer) => ({ ...picked(c), status: "Draft" });

    it("picks up a detail added to the customer afterwards", () => {
      const d = draft(domestic({ gstin: "", email: "" }));
      expect(d.billGstin).toBe("");
      const r = refreshCustomer(d, domestic({ email: "accounts@acme.in" }), SETTINGS);
      expect(r.billGstin).toBe("07AAPFU0939F1ZX");
      expect(r.billEmail).toBe("accounts@acme.in");
    });

    it("picks up a delivery address added afterwards", () => {
      const d = draft(domestic());
      const r = refreshCustomer(d, withDelivery(), SETTINGS);
      expect(r.shipSameAsBilling).toBe(false);
      expect(r.shipAddress).toBe("Plot 44, RIICO Industrial Area, Bhiwadi, 301019");
    });

    it("leaves a field somebody typed over on the document alone", () => {
      const d = { ...draft(domestic()), billAddress: "C/o their Gurgaon office, Sector 44" };
      const r = refreshCustomer(d, domestic({ address: "17 Industrial Area" }), SETTINGS);
      expect(r.billAddress).toBe("C/o their Gurgaon office, Sector 44");
      /* and goes on refreshing the rest of the block */
      expect(r.billPan).toBe("AAPFU0939F");
      expect(refreshCustomer(d, domestic({ address: "17 Industrial Area", phone: "+91 90000 11111" }), SETTINGS)
        .billPhone).toBe("+91 90000 11111");
    });

    /* Clearing a field on the document is itself a deliberate edit — "do
       not print their email on this one" — and putting it back would undo
       it. Only the picker overwrites. */
    it("treats a field cleared on the document as typed over", () => {
      const d = { ...draft(domestic()), billEmail: "" };
      expect(refreshCustomer(d, domestic(), SETTINGS).billEmail).toBe("");
    });

    it("leaves a delivery address typed on the document alone", () => {
      const d = { ...draft(withDelivery()), shipAddress: "Gate 3, night shift only" };
      const r = refreshCustomer(d, withDelivery({ shipCity: "Alwar" }), SETTINGS);
      expect(r.shipAddress).toBe("Gate 3, night shift only");
    });

    /* Past Draft the document has been sent, issued or accepted, and the
       party block is what the customer was actually told. */
    it("will not touch a document that has left Draft", () => {
      for (const status of ["Sent", "Accepted", "Issued", "Cancelled"]) {
        const d = { ...draft(domestic({ gstin: "" })), status };
        expect(refreshCustomer(d, domestic(), SETTINGS).billGstin).toBe("");
      }
    });

    it("will not touch a document belonging to a different customer", () => {
      const d = draft(domestic({ gstin: "" }));
      const other = { ...domestic(), id: "c2" };
      expect(refreshCustomer(d, other, SETTINGS).billGstin).toBe("");
      expect(refreshCustomer(d, null, SETTINGS)).toBe(d);
    });

    it("does not reassign the document when the customer is reassigned", () => {
      const d = draft(domestic());
      const r = refreshCustomer(d, domestic({ ownerId: "u-someone-else" }), SETTINGS);
      expect(r.ownerId).toBe("u-owner");
    });

    it("adds and corrects, but never empties a detail the document has", () => {
      const d = draft(domestic());
      const r = refreshCustomer(d, domestic({ gstin: "", phone: "" }), SETTINGS);
      expect(r.billGstin).toBe("07AAPFU0939F1ZX");
      expect(r.billPhone).toBe("+91 98100 12345");
    });

    it("returns the very same document when there is nothing to do", () => {
      const d = draft(withDelivery());
      expect(refreshCustomer(d, withDelivery(), SETTINGS)).toBe(d);
    });

    it("does not mark the document as touched", () => {
      const d = { ...draft(domestic({ gstin: "" })), updatedAt: 1 };
      expect(refreshCustomer(d, domestic(), SETTINGS).updatedAt).toBe(1);
    });

    /* Documents raised before partySource existed. Filling a blank can take
       nothing away; a field already filled is left as it is, because there
       is no way to tell a copy from something typed. */
    it("fills only the blanks on a document with no snapshot", () => {
      const legacy = { ...draft(domestic()), billGstin: "", billName: "Acme Inds.", partySource: undefined };
      const r = refreshCustomer(legacy, domestic(), SETTINGS);
      expect(r.billGstin).toBe("07AAPFU0939F1ZX");
      expect(r.billName).toBe("Acme Inds.");
    });

    /* The case this was written for: the old code could not put a delivery
       address on a document at all, so every one of them has the "same as
       billing" tick set and no address. Judging the tick alone would leave
       them all behind. */
    it("adopts the delivery block of a legacy document with no address", () => {
      const legacy = { ...draft(domestic()), partySource: undefined };
      expect(legacy.shipSameAsBilling).toBe(true);
      const r = refreshCustomer(legacy, withDelivery(), SETTINGS);
      expect(r.shipSameAsBilling).toBe(false);
      expect(r.shipAddress).toBe("Plot 44, RIICO Industrial Area, Bhiwadi, 301019");
    });
  });
});

describe("the party snapshot survives a round trip through the database", () => {
  const withDelivery = (o: Partial<Customer> = {}): Customer => domestic({
    shipSame: false, shipAddress: "Plot 44", shipCity: "Bhiwadi",
    shipState: "Rajasthan", shipPincode: "301019", ...o,
  });

  /* `partySource` is stored in a jsonb column, and POSTGRES DOES NOT KEEP
     THE KEY ORDER — it sorts them. So the snapshot that comes back is the
     same set of answers in a different order, and anything comparing the
     two by their serialised form says "different" every single time.

     That is not a loop, because the effect that calls this only re-runs
     when the customer record changes identity. It is a document rewritten
     on every pass for no reason, which is the kind of churn that later
     turns into a loop when somebody adds a dependency. */
  const reorderedLikeJsonb = (
    snapshot: Record<string, string | boolean>,
  ): Record<string, string | boolean> =>
    Object.fromEntries(
      Object.entries(snapshot).sort(([a], [b]) => a.length - b.length || a.localeCompare(b)),
    );

  it("does not rewrite the document when only the key order differs", () => {
    const base = applyCustomer(
      newQuotation({ settings: SETTINGS, user: USER, today: TODAY }),
      withDelivery(), SETTINGS,
    );
    const asStored = {
      ...base,
      status: "Draft",
      partySource: reorderedLikeJsonb(base.partySource ?? {}),
    };
    /* Same customer, same answers — nothing to do. */
    expect(refreshCustomer(asStored, withDelivery(), SETTINGS)).toBe(asStored);
  });

  it("still notices a real change through a reordered snapshot", () => {
    const base = applyCustomer(
      newQuotation({ settings: SETTINGS, user: USER, today: TODAY }),
      domestic({ gstin: "" }), SETTINGS,
    );
    const asStored = {
      ...base,
      status: "Draft",
      partySource: reorderedLikeJsonb(base.partySource ?? {}),
    };
    expect(refreshCustomer(asStored, domestic(), SETTINGS).billGstin).toBe("07AAPFU0939F1ZX");
  });
});

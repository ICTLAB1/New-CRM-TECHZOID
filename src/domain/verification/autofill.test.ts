import { describe, expect, it } from "vitest";

import { describe as describeStatus, fieldsFromGstin } from "./autofill";
import type { GstinVerification } from "./gstin";

/* Fabricated throughout. A real customer's registration is never written
   into a test file. 27AAPFU0939F1ZV is a well-formed Maharashtra GSTIN. */
const REGISTERED: GstinVerification = {
  gstin: "27AAPFU0939F1ZV",
  legalName: "UMBRELLA TRADING COMPANY PRIVATE LIMITED",
  tradeName: "Umbrella",
  status: "Active",
  taxpayerType: "Regular",
  constitution: "Private Limited Company",
  registeredOn: "2018-07-01",
  cancelledOn: "",
  address: { line: "14, 3rd Floor, MG Road", city: "Pune", state: "", pincode: "411001" },
  natureOfBusiness: ["Wholesale Business"],
};

const EMPTY = { company: "", state: "", city: "", address: "", pincode: "", pan: "" };

describe("filling an empty form", () => {
  it("fills every field the register can answer", () => {
    const { fills } = fieldsFromGstin(REGISTERED, EMPTY);

    expect(fills).toEqual({
      company: "Umbrella",
      address: "14, 3rd Floor, MG Road",
      city: "Pune",
      pincode: "411001",
      state: "Maharashtra",
      pan: "AAPFU0939F",
    });
  });

  it("READS THE STATE OFF THE NUMBER when the register did not say", () => {
    /* The first two characters are the state code. Nothing can disagree
       with them, so this field never depends on the lookup succeeding. */
    expect(fieldsFromGstin(REGISTERED, EMPTY).fills.state).toBe("Maharashtra");
  });

  it("reads the PAN out of the GSTIN, with no provider involved", () => {
    expect(fieldsFromGstin(REGISTERED, EMPTY).fills.pan).toBe("AAPFU0939F");
  });

  it("prefers the trade name, which is what people call the business", () => {
    expect(fieldsFromGstin(REGISTERED, EMPTY).fills.company).toBe("Umbrella");
  });

  it("falls back to the legal name where there is no trade name", () => {
    const out = fieldsFromGstin({ ...REGISTERED, tradeName: "" }, EMPTY);
    expect(out.fills.company).toBe("UMBRELLA TRADING COMPANY PRIVATE LIMITED");
  });

  it("leaves out a field the register had nothing for", () => {
    const out = fieldsFromGstin(
      { ...REGISTERED, address: { line: "", city: "", state: "", pincode: "" } },
      EMPTY,
    );
    expect(out.fills).not.toHaveProperty("address");
    expect(out.fills).not.toHaveProperty("city");
  });
});

describe("what somebody already typed", () => {
  it("NEVER OVERWRITES IT", () => {
    /* The whole rule. A person who typed an address had a reason — often
       that the registered office is not where the goods should go. */
    const typed = { ...EMPTY, address: "Unit 7, Industrial Estate", city: "Nashik" };
    const { fills } = fieldsFromGstin(REGISTERED, typed);

    expect(fills).not.toHaveProperty("address");
    expect(fills).not.toHaveProperty("city");
    /* The blanks beside it are still filled. */
    expect(fills.pincode).toBe("411001");
  });

  it("reports the disagreement so it can be offered rather than imposed", () => {
    const typed = { ...EMPTY, city: "Nashik" };
    const { kept } = fieldsFromGstin(REGISTERED, typed);

    expect(kept).toContainEqual({ field: "city", typed: "Nashik", register: "Pune" });
  });

  it("does not call it a disagreement when it is the same with different spacing", () => {
    const typed = { ...EMPTY, city: "  pune " };
    const out = fieldsFromGstin(REGISTERED, typed);

    expect(out.kept).toHaveLength(0);
    expect(out.fills).not.toHaveProperty("city");
  });

  it("changes nothing at all when the form already matches", () => {
    const full = {
      company: "Umbrella", address: "14, 3rd Floor, MG Road", city: "Pune",
      pincode: "411001", state: "Maharashtra", pan: "AAPFU0939F",
    };
    const out = fieldsFromGstin(REGISTERED, full);

    expect(out.fills).toEqual({});
    expect(out.kept).toHaveLength(0);
  });
});

describe("what the status means", () => {
  it("reads an active registration as good, and does not block", () => {
    const s = describeStatus(REGISTERED);
    expect(s.tone).toBe("good");
    expect(s.blocking).toBe(false);
    expect(s.text).toContain("Active");
  });

  it("BLOCKS A CANCELLED ONE and says why, with the date", () => {
    const s = describeStatus({ ...REGISTERED, status: "Cancelled", cancelledOn: "2025-03-31" });

    expect(s.tone).toBe("bad");
    expect(s.blocking).toBe(true);
    expect(s.text).toContain("cancelled");
    expect(s.text).toContain("2025-03-31");
    expect(s.text).toContain("rejected");
  });

  it("blocks a suspended one too", () => {
    const s = describeStatus({ ...REGISTERED, status: "Suspended" });
    expect(s.blocking).toBe(true);
  });

  it("DOES NOT READ A BLANK STATUS AS ACTIVE", () => {
    /* Guessing in the reassuring direction is how a cancelled
       registration gets invoiced. */
    const s = describeStatus({ ...REGISTERED, status: "" });

    expect(s.tone).not.toBe("good");
    expect(s.text).toContain("did not say");
  });

  it("passes through a status it has no opinion about", () => {
    const s = describeStatus({ ...REGISTERED, status: "Provisional" });
    expect(s.text).toBe("Provisional");
    expect(s.blocking).toBe(false);
  });
});

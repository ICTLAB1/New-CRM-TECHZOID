// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { whyNoWhatsApp } from "./DocumentActions";
import type { Customer } from "../../domain/customers/customer";

/**
 * THE SENTENCE A SALESPERSON READS WHEN WHATSAPP IS GREYED OUT.
 *
 * REPORTED: the line under the unticked "By WhatsApp" box read
 *
 *   "No approved WhatsApp templates are named yet — Settings → Follow-ups.
 *    Without all three, Meta refuses the message."
 *
 * Wrong twice over. "All three" never said three of WHAT — the clause that
 * once listed them had been cut, leaving a number pointing at nothing. And
 * it claimed NONE were named when the check fails on any one of the three
 * being blank, so two set and one missing sent somebody hunting for a
 * problem they had almost finished fixing.
 *
 * A message that cannot be acted on is worse than no message: this one is
 * the only thing standing between a follow-up and Meta refusing it at
 * 09:30 the next morning, against a row nobody is watching.
 */

const ok = { countryCode: "91", phoneNumber: "9810012345" };
const optedIn = { id: "c1", whatsappOptIn: true } as unknown as Customer;
const names = (over: Partial<Record<"nudge" | "check" | "final", string>> = {}) => ({
  nudge: "quotation_followup_nudge",
  check: "quotation_followup_check",
  final: "quotation_followup_final",
  ...over,
});

describe("why WhatsApp is not on offer", () => {
  it("says nothing when everything is in place", () => {
    expect(whyNoWhatsApp(ok, optedIn, names())).toBe("");
  });

  it("names the one template that is missing, and does not claim all are", () => {
    const why = whyNoWhatsApp(ok, optedIn, names({ final: "" }));
    expect(why).toContain('"Before it expires"');
    expect(why).toContain("has no approved template name yet");
    expect(why).toContain("Settings → Follow-ups");
    /* The old sentence, which was a lie in this case. */
    expect(why).not.toContain("No approved WhatsApp templates are named yet");
    /* And it must not say "have" about one of them. */
    expect(why).not.toContain("have no approved");
  });

  it("names both when two are missing", () => {
    const why = whyNoWhatsApp(ok, optedIn, names({ check: "", final: "" }));
    expect(why).toContain('"Checking in" and "Before it expires"');
    expect(why).toContain("have no approved template name yet");
  });

  it("only says none are set when none are set", () => {
    const why = whyNoWhatsApp(ok, optedIn, names({ nudge: "", check: "", final: "" }));
    expect(why).toContain("No WhatsApp template names are set yet");
    expect(why).toContain("Settings → Follow-ups");
  });

  it("never leaves a number pointing at nothing", () => {
    /* The actual reported fault. Wherever "three" appears it must be next
       to the thing there are three of, not stranded on its own. */
    for (const over of [{ final: "" }, { check: "", final: "" }, { nudge: "", check: "", final: "" }]) {
      const why = whyNoWhatsApp(ok, optedIn, names(over));
      expect(why, why).not.toContain("Without all three,");
      if (why.includes("three")) {
        expect(why, why).toMatch(/three (follow-ups|need)/);
      }
    }
  });

  it("still puts the other reasons first, because they come first", () => {
    /* No point naming templates to somebody whose customer has not agreed
       to be messaged at all. */
    expect(whyNoWhatsApp(ok, null, names({ final: "" })))
      .toContain("not linked to a customer record");
    const noOptIn = { id: "c1", whatsappOptIn: false } as unknown as Customer;
    expect(whyNoWhatsApp(ok, noOptIn, names({ final: "" })))
      .toContain("hasn't agreed to WhatsApp");
    expect(whyNoWhatsApp(null, optedIn, names({ final: "" })))
      .toContain("no usable phone number");
  });
});

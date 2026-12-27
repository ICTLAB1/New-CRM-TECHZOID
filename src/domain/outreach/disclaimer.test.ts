import { describe, expect, it } from "vitest";
import { DEFAULT_DISCLAIMER, renderSignature, signatureFrom } from "./signature";

/**
 * The disclaimer is a value, not a suggestion.
 *
 * It used to be neither. The Settings field showed the sentence in grey
 * as placeholder text — which reads exactly like a saved setting — while
 * the stored value was empty and the renderer printed nothing. The screen
 * said the company put a disclaimer on its email; the email did not have
 * one. These tests hold both halves: the default is real, and "blank
 * means none" still means none.
 */

const company = { name: "TechZoid Technologies", email: "sales@example.com" };

describe("a workspace that has never set one", () => {
  it("gets the default", () => {
    expect(signatureFrom({ company }, {}).disclaimer).toBe(DEFAULT_DISCLAIMER);
  });

  it("and it reaches the email", () => {
    const html = renderSignature(signatureFrom({ company }, {}));
    expect(html).toContain("binding agreement");
  });
});

describe("a workspace that has set one", () => {
  it("keeps its own words", () => {
    const sig = signatureFrom({ company, emailSignature: { disclaimer: "Ours, not yours." } }, {});
    expect(sig.disclaimer).toBe("Ours, not yours.");
    expect(renderSignature(sig)).toContain("Ours, not yours.");
  });
});

/* ────────────────────────────────────────────────────────────────────
   THE HALF THAT IS EASY TO BREAK.

   The field's own hint promises "leave blank for none". A default
   applied with `?? ""` collapses "never set" and "cleared on purpose"
   into the same empty string, and would quietly put the sentence back on
   the email of a company that had deliberately removed it — most likely
   for a legal reason.
   ──────────────────────────────────────────────────────────────────── */
describe("a workspace that cleared it on purpose", () => {
  it("stays cleared", () => {
    expect(signatureFrom({ company, emailSignature: { disclaimer: "" } }, {}).disclaimer).toBe("");
  });

  it("sends no disclaimer line at all", () => {
    const html = renderSignature(signatureFrom({ company, emailSignature: { disclaimer: "" } }, {}));
    expect(html).not.toContain("binding agreement");
  });

  it("treats a blanked field as cleared, not as never set", () => {
    expect(signatureFrom({ company, emailSignature: { disclaimer: "   " } }, {}).disclaimer).toBe("   ");
  });
});

describe("the default itself", () => {
  it("is the sentence that was sitting in the placeholder", () => {
    expect(DEFAULT_DISCLAIMER).toMatch(/^No employee or agent is authorized/);
    expect(DEFAULT_DISCLAIMER).toMatch(/without specific confirmation\.$/);
  });

  /* It is legal boilerplate about THIS company's authority, so it must
     not name a company, a person or a jurisdiction that would have to be
     kept in step with the rest of Settings. */
  it("names nobody, so it needs no maintenance", () => {
    expect(DEFAULT_DISCLAIMER).not.toMatch(/TechZoid|India|UAE|Delhi/);
  });
});

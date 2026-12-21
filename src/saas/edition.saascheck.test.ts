import { describe, expect, it } from "vitest";
describe("ZoidFlow defaults name no industry", async () => {
  const { IS_SAAS } = await import("../domain/edition");
  it.runIf(IS_SAAS)("terms, templates and profile mail are generic", async () => {
    const terms = await import("../domain/documents/terms");
    const { QUOTATION_TERMS } = await import("../domain/documents/quotationTerms");
    const { TEMPLATES } = await import("../domain/outreach/templates");
    const { PROFILE_BODY, profileCallToAction } = await import("../domain/outreach/profileMail");
    const all = [
      ...QUOTATION_TERMS, ...terms.INVOICE_TERMS, ...terms.PURCHASE_ORDER_TERMS, ...terms.INVOICE_EXPORT_TERMS,
      ...terms.INTERNATIONAL_TERMS, ...terms.PROFORMA_TERMS,
      ...TEMPLATES.flatMap((t) => [t.subject, t.preheader, ...t.blocks.map((b) => JSON.stringify(b))]),
      PROFILE_BODY, ...profileCallToAction("a@b.in").lines,
    ].join("\n");
    expect(all).not.toMatch(/software|licen[cs]|Microsoft|Adobe|Autodesk|TechZoid|New Delhi|\bIT\b/);
    expect(TEMPLATES.length).toBeGreaterThan(5);
  });
});

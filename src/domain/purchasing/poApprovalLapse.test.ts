import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  APPROVAL_FIELDS_DOC, APPROVAL_FIELDS_LINE, approvalLapsed, withLapsedApproval,
} from "./poApproval";

/**
 * THE WINDOW THE DATABASE CANNOT COVER.
 *
 * The trigger revokes an approval the moment an edited row is written,
 * and supabase/tests/po_approval.sql proves it. But the editor holds its
 * own copy of the document: approve an order, change a price, and until
 * the screen is reloaded that copy still says "approved". The chip stays
 * green, the send button stays live, and the PDF prints the
 * authorisation block — for an order whose approval has just been
 * revoked. That is the exact failure the feature exists to stop, and it
 * is reachable without doing anything unusual.
 */

const order = (over: Record<string, unknown> = {}) => ({
  id: "po-1",
  approvalState: "approved",
  approvedByName: "Abhinav Jain",
  approvedAt: "2026-12-11T06:42:00.000Z",
  approvalRef: "7F3C-9A21",
  vendorName: "Redington (India) Limited",
  vendorGstin: "33AAACR0977P1ZL",
  currency: "INR",
  taxType: "gst",
  subject: "Stock for the Acme order",
  items: [{ id: "1", desc: "HP ProBook 450", hsn: "847130", qty: 10, rate: 68000, disc: 0, gst: 18, unit: "Nos." }],
  ...over,
});

describe("what costs an order its approval", () => {
  it("a changed price", () => {
    const after = order({ items: [{ ...order().items[0], rate: 680000 }] });
    expect(approvalLapsed(order(), after)).toBe(true);
  });

  it("a changed quantity", () => {
    expect(approvalLapsed(order(), order({ items: [{ ...order().items[0], qty: 100 }] }))).toBe(true);
  });

  it("a changed supplier", () => {
    expect(approvalLapsed(order(), order({ vendorName: "Somebody Else" }))).toBe(true);
  });

  it("a line added, and a line removed", () => {
    const extra = [...order().items, { id: "2", desc: "Dock", qty: 1, rate: 9000, gst: 18 }];
    expect(approvalLapsed(order(), order({ items: extra }))).toBe(true);
    expect(approvalLapsed(order(), order({ items: [] }))).toBe(true);
  });

  it("a changed discount or tax treatment", () => {
    expect(approvalLapsed(order(), order({ overallDisc: 5, overallDiscType: "percent" }))).toBe(true);
    expect(approvalLapsed(order(), order({ taxType: "none" }))).toBe(true);
  });
});

describe("what does not", () => {
  it("a fixed typo in the subject", () => {
    /* An approval that lapses whenever anybody touches anything is one
       nobody trusts, and the Admins start approving without reading. */
    expect(approvalLapsed(order(), order({ subject: "Stock for the ACME order" }))).toBe(false);
  });

  it("the document being saved unchanged", () => {
    expect(approvalLapsed(order(), order())).toBe(false);
  });

  it("an order that was never approved in the first place", () => {
    /* Nothing to lose, and it must not report a lapse that would make
       the screen say something changed when nothing did. */
    const draft = order({ approvalState: "draft" });
    expect(approvalLapsed(draft, order({ ...draft, vendorName: "Other" }))).toBe(false);
  });
});

describe("what the screen is given", () => {
  it("hands back the same object when nothing lapsed", () => {
    const now = order();
    expect(withLapsedApproval(order(), now)).toBe(now);
  });

  it("takes the approval off the copy on screen when it has lapsed", () => {
    /* Not only the state: the approver's name too, or the PDF goes on
       printing "Approved by Abhinav Jain" under a watermark that says
       NOT APPROVED. */
    const after = withLapsedApproval(order(), order({ vendorName: "Somebody Else" }));
    expect(after.approvalState).toBe("draft");
    expect(after.approvedByName).toBeNull();
    expect(after.approvalRef).toBeNull();
    expect(after.approvedAt).toBeNull();
  });
});

describe("the browser and the trigger name the same fields", () => {
  /* TWO LISTS, ONE RULE. The database fingerprints the order in SQL and
     this file compares it in TypeScript — deliberately a field list and
     not a second hash, because hashing it twice in two languages is how
     the two drift apart. This is what holds them together: it reads the
     migration and checks that every field one of them pins, the other
     pins too. */
  const sql = readFileSync(
    join(__dirname, "..", "..", "..", "supabase", "077_po_approval.sql"), "utf8",
  );
  const fingerprint = sql.slice(
    sql.indexOf("create or replace function public.po_fingerprint"),
    sql.indexOf("/* ── the approval requests"),
  );

  it("found the function to compare against", () => {
    expect(fingerprint).toContain("md5(");
    expect(fingerprint.length).toBeGreaterThan(400);
  });

  it("pins every document field the trigger pins", () => {
    const inSql = [...fingerprint.matchAll(/p_data->>'([a-zA-Z]+)'/g)].map((m) => m[1]);
    expect([...new Set(inSql)].sort()).toEqual([...APPROVAL_FIELDS_DOC].sort());
  });

  it("pins every line field the trigger pins", () => {
    const inSql = [...fingerprint.matchAll(/i->>'([a-zA-Z]+)'/g)].map((m) => m[1]);
    expect([...new Set(inSql)].sort()).toEqual([...APPROVAL_FIELDS_LINE].sort());
  });
});

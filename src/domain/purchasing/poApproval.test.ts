import { describe, expect, it } from "vitest";
import {
  approvalLabel, approvalStamp, approvalTone, approvalWatermark,
  canIssuePurchaseOrder, mayDecidePoApproval, mayRequestPoApproval,
  mayWithdrawPoApproval, poApprovalState,
} from "./poApproval";

/**
 * A purchase order is the company promising to pay somebody. These guard
 * the one question that matters — may this one go out — and the failures
 * they exist to stop all look the same on screen: a document that leaves
 * the building without anybody having authorised the money.
 */

describe("reading the state off a record", () => {
  it("treats an order that says nothing as unapproved", () => {
    /* THE DEFAULT HAS TO FALL THIS WAY. Every purchase order raised
       before this existed carries no state, and the only safe reading of
       "I cannot tell" is "it was not approved". The other default issues
       the whole back catalogue. */
    expect(poApprovalState(null)).toBe("draft");
    expect(poApprovalState(undefined)).toBe("draft");
    expect(poApprovalState({})).toBe("draft");
    expect(poApprovalState({ approvalState: null })).toBe("draft");
    expect(poApprovalState({ approvalState: "" })).toBe("draft");
  });

  it("does not believe a word it does not recognise", () => {
    /* A value from a newer version of this CRM, or one typed into the
       jsonb by hand, is not an approval. */
    expect(poApprovalState({ approvalState: "authorised" })).toBe("draft");
    expect(poApprovalState({ approvalState: "APPROVED BY ME" })).toBe("draft");
    expect(poApprovalState({ approvalState: "yes" })).toBe("draft");
  });

  it("reads the four it knows, whatever the case and spacing", () => {
    expect(poApprovalState({ approvalState: "approved" })).toBe("approved");
    expect(poApprovalState({ approvalState: "  Approved " })).toBe("approved");
    expect(poApprovalState({ approvalState: "PENDING" })).toBe("pending");
    expect(poApprovalState({ approvalState: "rejected" })).toBe("rejected");
    expect(poApprovalState({ approvalState: "draft" })).toBe("draft");
  });
});

describe("who decides", () => {
  it("is the Admin, and nobody else", () => {
    /* Asked for in these words: "it must be approved by the
       admin/director". Manager is privileged elsewhere in this CRM —
       it reads and edits other people's records — but reading is not
       spending. */
    expect(mayDecidePoApproval("Admin")).toBe(true);
    expect(mayDecidePoApproval("Manager")).toBe(false);
    expect(mayDecidePoApproval("Sales")).toBe(false);
    expect(mayDecidePoApproval("Accounts")).toBe(false);
  });

  it("refuses a missing or unknown role rather than assuming one", () => {
    expect(mayDecidePoApproval(null)).toBe(false);
    expect(mayDecidePoApproval(undefined)).toBe(false);
    expect(mayDecidePoApproval("")).toBe(false);
    expect(mayDecidePoApproval("admin")).toBe(false);
  });
});

describe("asking, and taking it back", () => {
  it("can be asked when it is a draft or has been rejected", () => {
    expect(mayRequestPoApproval("draft")).toBe(true);
    expect(mayRequestPoApproval("rejected")).toBe(true);
  });

  it("cannot be asked twice, or asked once it is approved", () => {
    /* A second "please approve" while the first is still on the desk is
       the same conversation, not a new one. */
    expect(mayRequestPoApproval("pending")).toBe(false);
    expect(mayRequestPoApproval("approved")).toBe(false);
  });

  it("can be withdrawn only while it is pending", () => {
    expect(mayWithdrawPoApproval("pending")).toBe(true);
    expect(mayWithdrawPoApproval("draft")).toBe(false);
    expect(mayWithdrawPoApproval("approved")).toBe(false);
    expect(mayWithdrawPoApproval("rejected")).toBe(false);
  });
});

describe("may this document go out", () => {
  it("lets every other kind of document through untouched", () => {
    /* None of them commits the company to pay anybody. Guarding them
       would be a gate across a corridor nobody was walking down. */
    for (const kind of ["quotation", "proforma", "invoice", "challan"]) {
      expect(canIssuePurchaseOrder({}, kind).ok, kind).toBe(true);
      expect(canIssuePurchaseOrder({ approvalState: "draft" }, kind).ok, kind).toBe(true);
    }
  });

  it("stops a purchase order that nobody has approved", () => {
    const gate = canIssuePurchaseOrder({ approvalState: "draft" }, "purchase_order");
    expect(gate.ok).toBe(false);
    expect(gate.state).toBe("draft");
    expect(gate.reason).toContain("Send it for approval");
  });

  it("stops one that is still on the Admin's desk, and says so", () => {
    const gate = canIssuePurchaseOrder({ approvalState: "pending" }, "purchase_order");
    expect(gate.ok).toBe(false);
    /* Not the same sentence as a draft: the person who sent it needs to
       know it is waiting on somebody else, not on them. */
    expect(gate.reason).toContain("with an Admin");
  });

  it("stops a rejected one, and points at the way forward", () => {
    const gate = canIssuePurchaseOrder({ approvalState: "rejected" }, "purchase_order");
    expect(gate.ok).toBe(false);
    expect(gate.reason).toContain("Amend it");
  });

  it("lets an approved one through", () => {
    expect(canIssuePurchaseOrder({ approvalState: "approved" }, "purchase_order").ok).toBe(true);
  });

  it("stops an order carrying no state at all", () => {
    /* The historic ones. They go through the same gate as everything
       else rather than being grandfathered: an old unapproved order is
       still an unapproved order. */
    expect(canIssuePurchaseOrder(null, "purchase_order").ok).toBe(false);
    expect(canIssuePurchaseOrder({}, "purchase_order").ok).toBe(false);
  });
});

describe("the stamp on the paper", () => {
  const APPROVED = {
    approvalState: "approved",
    approvedByName: "Abhinav Jain",
    approvedAt: "2026-12-11T06:42:00.000Z",
    approvalRef: "7F3C-9A21",
  };

  it("names who approved it, when, and under which reference", () => {
    const stamp = approvalStamp(APPROVED)!;
    expect(stamp.by).toBe("Approved by Abhinav Jain");
    expect(stamp.when).toContain("11 Dec 2026");
    expect(stamp.when).toContain("Ref 7F3C-9A21");
  });

  it("prints nothing at all on an order that is not approved", () => {
    for (const state of ["draft", "pending", "rejected"]) {
      expect(approvalStamp({ ...APPROVED, approvalState: state }), state).toBeNull();
    }
  });

  it("prints nothing when the record cannot say who approved it", () => {
    /* "Approved by" with nothing after it reads as a system that lost
       the name, not as an order that was never approved — which is the
       wrong thing for a supplier to conclude. */
    expect(approvalStamp({ ...APPROVED, approvedByName: "" })).toBeNull();
    expect(approvalStamp({ ...APPROVED, approvedByName: null })).toBeNull();
  });

  it("drops a date it cannot read rather than printing Invalid Date", () => {
    const stamp = approvalStamp({ ...APPROVED, approvedAt: "last tuesday" })!;
    expect(stamp.when).not.toContain("Invalid");
    expect(stamp.when).toBe("Ref 7F3C-9A21");
  });

  it("writes the month in words, because 11/12 is two different days", () => {
    const stamp = approvalStamp({ ...APPROVED, approvedAt: "2026-01-05T10:00:00.000Z" })!;
    expect(stamp.when).toContain("05 Jan 2026");
  });
});

describe("the watermark", () => {
  it("marks an unapproved purchase order on its face", () => {
    expect(approvalWatermark({ approvalState: "draft" }, "purchase_order")).toBe("NOT APPROVED");
    expect(approvalWatermark({ approvalState: "pending" }, "purchase_order")).toBe("AWAITING APPROVAL");
    expect(approvalWatermark({ approvalState: "rejected" }, "purchase_order")).toBe("REJECTED");
  });

  it("comes off once it is approved", () => {
    expect(approvalWatermark({ approvalState: "approved" }, "purchase_order")).toBeNull();
  });

  it("never touches any other kind of document", () => {
    for (const kind of ["quotation", "proforma", "invoice"]) {
      expect(approvalWatermark({ approvalState: "draft" }, kind), kind).toBeNull();
    }
  });
});

describe("the chip", () => {
  it("says what the state is in the words a person would use", () => {
    expect(approvalLabel("draft")).toBe("Not approved");
    expect(approvalLabel("pending")).toBe("Awaiting approval");
    expect(approvalLabel("approved")).toBe("Approved");
    expect(approvalLabel("rejected")).toBe("Rejected");
  });

  it("colours approved green and rejected red, and never the other way", () => {
    expect(approvalTone("approved")).toBe("good");
    expect(approvalTone("rejected")).toBe("bad");
    expect(approvalTone("pending")).toBe("warn");
    expect(approvalTone("draft")).toBe("neutral");
  });
});

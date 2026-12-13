import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_PO_APPROVAL_CC, approvalCopies } from "./poApprovalCopies.mjs";

describe("who is copied on a decided purchase order", () => {
  it("copies the standing address when the company has set nothing", () => {
    expect(approvalCopies(undefined)).toEqual([DEFAULT_PO_APPROVAL_CC]);
    expect(approvalCopies(null)).toEqual([DEFAULT_PO_APPROVAL_CC]);
  });

  it("treats an empty setting as OFF, not as unset", () => {
    /* The difference matters: somebody who clears the box means "stop
       copying this", and falling back to the default there would be the
       CRM overruling them every time. */
    expect(approvalCopies("")).toEqual([]);
    expect(approvalCopies("   ")).toEqual([]);
  });

  it("takes a list, however it was punctuated", () => {
    expect(approvalCopies("a@x.com, b@y.com;c@z.com")).toEqual(["a@x.com", "b@y.com", "c@z.com"]);
  });

  it("drops what is not an address rather than guessing", () => {
    /* Typed by hand into a settings box. "kuldeep.k@techzoid" is a typo
       to drop, not a domain to invent the rest of. */
    expect(approvalCopies("kuldeep.k@techzoid, good@example.com, @nope, plain-text"))
      .toEqual(["good@example.com"]);
  });

  it("never copies somebody already on the To line", () => {
    /* A message that arrives twice reads as a system that has lost track
       of who it is writing to. */
    expect(approvalCopies("rahul@techzoid.com, kuldeep.k@techzoid.com", ["RAHUL@techzoid.com"]))
      .toEqual(["kuldeep.k@techzoid.com"]);
  });

  it("copies one address once, whatever the case", () => {
    expect(approvalCopies("x@y.com, X@Y.COM")).toEqual(["x@y.com"]);
  });
});

describe("where the copy is applied", () => {
  const src = readFileSync(
    join(import.meta.dirname, "..", "functions", "po-approval-notify.mjs"), "utf8",
  );

  it("is built on a decision and never on a request", () => {
    /* Approved or rejected, purchasing hears what was settled. An order
       still on an Admin's desk is nobody else's business yet, so the
       copy must sit inside the not-asking branch and nowhere else.

       The guard is read out of the source because the alternative —
       standing up a mailbox, a database and a signed-in user to find out
       who would have been on the CC line — tests the scaffolding more
       than the rule. */
    const at = src.indexOf("approvalCopies(");
    expect(at).toBeGreaterThan(-1);
    const guard = src.lastIndexOf("if (!asking) {", at);
    expect(guard, "the copy is built inside the decided branch").toBeGreaterThan(-1);
    /* And it is built in exactly one place, so nothing further down the
       file can re-enable it for a request still waiting. */
    expect(src.split("approvalCopies(").length - 1, "one call, in one branch").toBe(1);
  });

  it("sends the copy rather than computing it and forgetting it", () => {
    expect(src).toMatch(/sendMail\({[\s\S]{0,160}\bcc\b/);
  });

  it("still copies purchasing when there is nobody to tell", () => {
    /* An Admin raising an order approves it as they raise it, so the
       person who would be told is the person who did it and the To line
       is empty. Stopping there would mean every order the director
       raises themselves tells purchasing nothing. */
    expect(src).toContain("list.length ? list.map((r) => r.email) : copies");
  });

  it("reads the address from settings so it can be changed without a deploy", () => {
    expect(src).toContain("poApprovalCc");
  });
});

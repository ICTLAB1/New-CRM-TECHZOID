import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_PO_APPROVAL_CC, approvalCopies } from "./poApprovalCopies.mjs";

describe("who is copied on an approved purchase order", () => {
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

  it("is built on an approved decision and on nothing else", () => {
    /* A rejected order commits the company to nothing. The guard is read
       out of the source because the alternative — standing up a mailbox,
       a database and a signed-in user to find out who would have been on
       the CC line — tests the scaffolding more than the rule. */
    expect(src).toContain('approval.state === "approved"');
    const at = src.indexOf("approvalCopies(");
    expect(at).toBeGreaterThan(-1);
    const guard = src.lastIndexOf('if (approval.state === "approved")', at);
    expect(guard, "the copy is built inside the approved branch").toBeGreaterThan(-1);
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

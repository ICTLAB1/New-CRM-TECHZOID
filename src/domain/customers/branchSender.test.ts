import { describe, expect, it } from "vitest";

import { DEFAULT_BRANCHES, branchFor, branchSend, domainOf, readBranches } from "./branchSender";

/**
 * Which arm of the company a customer is quoted by.
 *
 * ASKED FOR: a quotation to a UAE customer goes from the salesperson's
 * own @techzoid.ae address, with the other UAE colleague copied — and
 * the same the other way round.
 *
 * The failures worth guarding are the quiet ones: a Dubai customer
 * quoted from the Indian company because no .ae mailbox was connected
 * and nobody was told, and an Indian customer suddenly being copied to
 * the UAE because the rule leaked.
 *
 * The two real addresses in the request are used here because they are
 * the seed the CRM actually ships with; every other address is invented.
 */

const vikasAe = { id: "mb-ae-v", email: "vikas.g@techzoid.ae" };
const abhinavAe = { id: "mb-ae-a", email: "abhinav.jain@techzoid.ae" };
const vikasIn = { id: "mb-in-v", email: "hr.vikas@techzoidtechnologies.com" };

const UAE = "United Arab Emirates";

describe("what the CRM starts with", () => {
  it("knows the UAE branch without anybody opening Settings", () => {
    const b = readBranches({});
    expect(b).toHaveLength(1);
    expect(b[0]!.country).toBe(UAE);
    expect(b[0]!.domain).toBe("techzoid.ae");
    expect(b[0]!.people).toEqual(["vikas.g@techzoid.ae", "abhinav.jain@techzoid.ae"]);
  });

  it("TAKES AN EMPTY LIST AS A DECISION, not as nothing configured", () => {
    /* Somebody who deletes the branch has decided to have none. Quietly
       refilling it from the default would put the rule back the next
       time the page loaded. */
    expect(readBranches({ branches: [] })).toEqual([]);
  });

  it("uses what was configured instead, once there is any", () => {
    const b = readBranches({
      branches: [{ id: "x", country: "Singapore", domain: "@example.test", people: ["a@example.test"] }],
    });
    expect(b).toEqual([{ id: "x", country: "Singapore", domain: "example.test", people: ["a@example.test"] }]);
  });

  it("drops a half-filled branch rather than acting on it", () => {
    expect(readBranches({ branches: [{ country: "", domain: "x.test" }, { country: "Oman", domain: "" }] })).toEqual([]);
  });

  it("does not care how the country was capitalised", () => {
    expect(branchFor("UNITED ARAB EMIRATES", DEFAULT_BRANCHES)?.domain).toBe("techzoid.ae");
    expect(branchFor("  united arab emirates ", DEFAULT_BRANCHES)?.domain).toBe("techzoid.ae");
  });

  it("reads the domain off an address", () => {
    expect(domainOf("Vikas.G@TechZoid.ae")).toBe("techzoid.ae");
    expect(domainOf("nonsense")).toBe("");
  });
});

describe("a UAE customer", () => {
  it("GOES FROM THE SENDER'S OWN .ae MAILBOX", () => {
    const out = branchSend({
      country: UAE,
      settings: {},
      mailboxes: [vikasIn, vikasAe],
      meEmail: "hr.vikas@techzoidtechnologies.com",
    });
    expect(out.from).toEqual(vikasAe);
    expect(out.warning).toBe("");
  });

  it("copies the rest of the branch, and not the sender themselves", () => {
    const out = branchSend({ country: UAE, settings: {}, mailboxes: [vikasAe] });
    expect(out.cc).toEqual(["abhinav.jain@techzoid.ae"]);
  });

  it("WORKS THE OTHER WAY ROUND WITHOUT A SECOND RULE", () => {
    /* The same branch, read by the other person. Nobody is named in the
       logic; the From is whichever branch mailbox is theirs and the Cc
       is whoever is left. */
    const out = branchSend({ country: UAE, settings: {}, mailboxes: [abhinavAe] });
    expect(out.from).toEqual(abhinavAe);
    expect(out.cc).toEqual(["vikas.g@techzoid.ae"]);
  });

  it("does not copy somebody on their own usual address either", () => {
    const out = branchSend({
      country: UAE,
      settings: { branches: [{ id: "ae", country: UAE, domain: "techzoid.ae", people: ["vikas.g@techzoid.ae", "abhinav.jain@techzoid.ae"] }] },
      mailboxes: [],
      meEmail: "ABHINAV.JAIN@techzoid.ae",
    });
    expect(out.cc).toEqual(["vikas.g@techzoid.ae"]);
  });

  it("SAYS SO WHEN THERE IS NO .ae MAILBOX TO SEND FROM", () => {
    /* The quiet failure this exists for: the dialog opens on the Indian
       address, the quotation goes out from the wrong company, and the
       first anybody knows is the customer's reply. It still sends — a
       blocked quotation helps nobody — but it is said out loud. */
    const out = branchSend({ country: UAE, settings: {}, mailboxes: [vikasIn] });
    expect(out.from).toBe(null);
    expect(out.warning).toContain("United Arab Emirates");
    expect(out.warning).toContain("techzoid.ae");
    expect(out.warning).toContain("no techzoid.ae mailbox of your own connected");
    /* The colleague is still copied: that part works without a mailbox. */
    expect(out.cc).toEqual(["vikas.g@techzoid.ae", "abhinav.jain@techzoid.ae"]);
  });
});

describe("whose mailbox it picks", () => {
  it("NEVER PICKS A COLLEAGUE'S, EVEN WHEN ALLOWED TO USE IT", () => {
    /* THE BUG THIS EXISTS FOR, met in production. An Admin may send from
       every mailbox in the company, so the list handed in carries their
       colleagues' too. Matching on the domain alone took whichever
       techzoid.ae mailbox came first — and a quotation Abhinav sent went
       out as Vikas, with Vikas's name on it. "From his .ae email" means
       his own. */
    const out = branchSend({
      country: UAE,
      settings: {},
      mailboxes: [
        { ...vikasAe, isMine: false },
        { ...abhinavAe, isMine: true },
      ],
    });
    expect(out.from).toEqual({ ...abhinavAe, isMine: true });
    expect(out.warning).toBe("");
  });

  it("WARNS RATHER THAN BORROWING ONE", () => {
    /* Only somebody else's is on that domain. Sending as them would be
       worse than sending from the usual address and saying so. */
    const out = branchSend({
      country: UAE,
      settings: {},
      mailboxes: [{ ...vikasAe, isMine: false }],
    });
    expect(out.from).toBe(null);
    expect(out.warning).toContain("of your own connected here");
  });

  it("takes a mailbox that does not say, so a caller that cannot tell still works", () => {
    expect(branchSend({ country: UAE, settings: {}, mailboxes: [vikasAe] }).from).toEqual(vikasAe);
  });
});

describe("everybody else", () => {
  it("IS LEFT COMPLETELY ALONE", () => {
    /* An Indian customer must not start being copied to the UAE, and
       must not have their From changed. */
    const out = branchSend({ country: "India", settings: {}, mailboxes: [vikasIn, vikasAe] });
    expect(out).toEqual({ branch: null, from: null, cc: [], warning: "" });
  });

  it("is left alone when the country is blank", () => {
    expect(branchSend({ country: "", settings: {}, mailboxes: [vikasAe] }).branch).toBe(null);
    expect(branchSend({ country: undefined, settings: {}, mailboxes: [vikasAe] }).branch).toBe(null);
  });

  it("is left alone when the branches have been cleared", () => {
    const out = branchSend({ country: UAE, settings: { branches: [] }, mailboxes: [vikasAe] });
    expect(out.branch).toBe(null);
    expect(out.warning).toBe("");
  });
});

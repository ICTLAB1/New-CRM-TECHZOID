import { describe, expect, it } from "vitest";
import {
  greeting,
  maskKey,
  orderStatusBody,
  orderStatusSubject,
  problemWith,
  timelineNote,
  usableKeys,
  whatsAppNudge,
  type OrderStatusFields,
} from "./orderStatus";

/* A key shaped like the ones that actually arrive, so the masking tests
   are about a real length rather than a toy string. Fabricated. */
const KEY = "NKJFK-GPHP7-G8C3J-P6JXR-HQRJW";
const KEY2 = "7XQ2M-4BNRT-V9D8L-K3FWC-2PZHY";

const base: OrderStatusFields = {
  customerName: "Trident Industries",
  contactName: "Rajesh",
  orderRef: "SO/26-27/0042",
  items: ["Microsoft 365 Business Standard — 25 users — annual"],
  stage: "completed",
  senderName: "Kuldeep Singh",
};

describe("which stage the mail is for", () => {
  it("confirms rather than completes while it is still with the vendor", () => {
    const body = orderStatusBody({ ...base, stage: "processing" });
    expect(body).toContain("being processed with the vendor");
    expect(body).not.toContain("Your order is complete");
  });

  it("says plainly when it is done", () => {
    expect(orderStatusBody(base)).toContain("Your order is complete.");
  });

  it("puts the reference in the subject so a reply threads to the order", () => {
    expect(orderStatusSubject(base, "TechZoid Technologies")).toBe(
      "Your order is complete — SO/26-27/0042 | TechZoid Technologies",
    );
  });

  it("does not leave a dangling dash when there is no reference", () => {
    const s = orderStatusSubject({ ...base, orderRef: "" }, "TechZoid Technologies");
    expect(s).toBe("Your order is complete | TechZoid Technologies");
    expect(s).not.toContain("—");
  });
});

describe("who it is addressed to", () => {
  it("names the person when we have one", () => {
    expect(greeting(base)).toBe("Dear Rajesh,");
  });

  it("falls back to the company rather than to nobody", () => {
    expect(greeting({ ...base, contactName: "" })).toBe("Dear Trident Industries team,");
  });

  it("still greets when we know neither", () => {
    expect(greeting({ ...base, contactName: "", customerName: "" })).toBe("Hello,");
  });
});

/**
 * The masking rules, which are the ones with teeth. Everything here is
 * about a credential not reaching somewhere it cannot be taken back from.
 */
describe("masking an activation key", () => {
  it("keeps the last four, which is the part that differs", () => {
    expect(maskKey(KEY)).toBe("••••QRJW");
  });

  it("never returns the leading block, which a batch can share", () => {
    expect(maskKey(KEY)).not.toContain("NKJFK");
    expect(maskKey(KEY)).not.toContain(KEY.slice(0, 5));
  });

  it("gives back no characters at all when the key is too short to mask", () => {
    expect(maskKey("ABC")).toBe("••••");
    expect(maskKey("ABCD")).toBe("••••");
  });

  it("masks rather than passes through anything it is handed", () => {
    expect(maskKey(KEY)).not.toBe(KEY);
    expect(maskKey("")).toBe("");
  });
});

describe("counting the keys worth sending", () => {
  it("drops the blank rows a half-filled form leaves behind", () => {
    const keys = usableKeys([
      { product: "M365", key: KEY },
      { product: "", key: "   " },
      { product: "Acrobat", key: "" },
    ]);
    expect(keys).toEqual([{ product: "M365", key: KEY }]);
  });

  it("keeps a key whose product nobody typed", () => {
    expect(usableKeys([{ product: "  ", key: KEY }])).toEqual([{ product: "", key: KEY }]);
  });

  it("trims what the sender pasted", () => {
    expect(usableKeys([{ product: " M365 ", key: ` ${KEY} ` }])).toEqual([
      { product: "M365", key: KEY },
    ]);
  });
});

/**
 * The two places a key must never appear. Both are readable by people and
 * systems the keys table deliberately excludes.
 */
describe("where a key must never turn up", () => {
  const withKeys: OrderStatusFields = {
    ...base,
    keys: [{ product: "Microsoft 365", key: KEY }, { product: "Acrobat Pro", key: KEY2 }],
    redemption: "Sign in and paste the key.",
  };

  it("is not in the WhatsApp nudge", () => {
    const note = whatsAppNudge(withKeys, "TechZoid Technologies");
    expect(note).not.toContain(KEY);
    expect(note).not.toContain(KEY2);
    expect(note).toContain("in the email");
  });

  it("does not name what was bought over WhatsApp either", () => {
    expect(whatsAppNudge(withKeys)).not.toContain("Microsoft 365 Business Standard");
  });

  it("is not in the timeline note", () => {
    const note = timelineNote(withKeys);
    expect(note).not.toContain(KEY);
    expect(note).not.toContain(KEY2);
  });

  it("leaves the timeline enough to tell two keys apart", () => {
    const note = timelineNote(withKeys);
    expect(note).toContain("2 activation keys sent");
    expect(note).toContain("Microsoft 365: ••••QRJW");
    expect(note).toContain("Acrobat Pro: ••••PZHY");
  });

  it("says nothing about keys on a timeline note that had none", () => {
    expect(timelineNote({ ...base, keys: [] })).not.toContain("activation");
  });

  it("is not in the letter's own body, which renders them separately", () => {
    expect(orderStatusBody(withKeys)).not.toContain(KEY);
  });
});

describe("what it refuses to send", () => {
  it("will not put keys on a confirmation", () => {
    const problem = problemWith({ ...base, stage: "processing", keys: [{ product: "M365", key: KEY }] });
    expect(problem).toContain("completion email");
  });

  it("does not silently drop them instead of complaining", () => {
    /* The sender pasted a credential. Posting the letter without it is how
       a customer waits for a mail that already went. */
    expect(problemWith({ ...base, stage: "processing", keys: [{ product: "M365", key: KEY }] })).not.toBeNull();
  });

  it("catches redemption steps left behind with no key", () => {
    expect(problemWith({ ...base, keys: [], redemption: "Paste it here" })).toContain("no key");
  });

  it("is happy with a plain confirmation", () => {
    expect(problemWith({ ...base, stage: "processing", keys: [] })).toBeNull();
  });

  it("is happy with a completion carrying keys and steps", () => {
    expect(problemWith({ ...base, keys: [{ product: "M365", key: KEY }], redemption: "Steps" })).toBeNull();
  });

  it("is happy with a completion carrying no keys at all", () => {
    /* Hardware and services complete without anything to redeem. */
    expect(problemWith({ ...base, keys: [], redemption: "" })).toBeNull();
  });
});

describe("what was bought", () => {
  it("lists the items under a heading that matches the stage", () => {
    expect(orderStatusBody({ ...base, stage: "processing" })).toContain("What is on order:");
    expect(orderStatusBody(base)).toContain("What has been delivered:");
  });

  it("prints nothing at all when nobody listed any", () => {
    const body = orderStatusBody({ ...base, items: [] });
    expect(body).not.toContain("What has been delivered");
    expect(body).not.toContain("•");
  });

  it("signs off in the sender's own name", () => {
    expect(orderStatusBody(base)).toContain("Kuldeep Singh");
  });
});

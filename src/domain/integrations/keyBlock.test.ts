import { describe, expect, it } from "vitest";
import { buildEmailHtml, buildEmailText, type EmailContent } from "./emailTemplate";

const KEY = "NKJFK-GPHP7-G8C3J-P6JXR-HQRJW";
const KEY2 = "7XQ2M-4BNRT-V9D8L-K3FWC-2PZHY";

const content = (keyBlock: EmailContent["keyBlock"]): EmailContent => ({
  body: "Dear Rajesh,\n\nYour order is complete.",
  sender: { name: "Kuldeep Singh", email: "kuldeep@example.com" } as EmailContent["sender"],
  company: { name: "TechZoid Technologies" } as EmailContent["company"],
  keyBlock,
});

describe("handing over an activation key", () => {
  it("prints the key in the HTML", () => {
    const html = buildEmailHtml(content({ keys: [{ product: "Microsoft 365", key: KEY }] }));
    expect(html).toContain(KEY);
    expect(html).toContain("Microsoft 365");
  });

  /**
   * The reason this is a field of its own rather than more body text. A
   * licence set in the proportional face the rest of the mail uses makes
   * 0/O and 1/l near identical, and the customer is going to retype it.
   */
  it("sets the key in a monospace face", () => {
    const html = buildEmailHtml(content({ keys: [{ product: "M365", key: KEY }] }));
    const at = html.indexOf(KEY);
    const cell = html.slice(html.lastIndexOf("<td", at), at);
    expect(cell).toMatch(/monospace/);
  });

  it("does not set the surrounding letter in monospace", () => {
    const html = buildEmailHtml(content({ keys: [{ product: "M365", key: KEY }] }));
    const at = html.indexOf("Your order is complete");
    const cell = html.slice(html.lastIndexOf("<td", at), at);
    expect(cell).not.toMatch(/monospace/);
  });

  /**
   * A gateway that strips HTML, or a client showing the plain
   * alternative, must still deliver what the customer paid for.
   */
  it("puts the key in the plain-text part as well", () => {
    const text = buildEmailText(content({ keys: [{ product: "Microsoft 365", key: KEY }] }));
    expect(text).toContain(KEY);
  });

  it("puts the key on a line of its own, so a double-click selects it whole", () => {
    const text = buildEmailText(content({ keys: [{ product: "Microsoft 365", key: KEY }] }));
    expect(text.split("\n")).toContain(KEY);
  });

  it("carries several keys, in the order they were given", () => {
    const text = buildEmailText(content({
      keys: [{ product: "M365", key: KEY }, { product: "Acrobat", key: KEY2 }],
    }));
    expect(text.indexOf(KEY)).toBeLessThan(text.indexOf(KEY2));
    expect(text).toContain(KEY2);
  });

  it("names the block for one key in the singular", () => {
    const text = buildEmailText(content({ keys: [{ product: "M365", key: KEY }] }));
    expect(text).toContain("YOUR ACTIVATION KEY");
  });

  it("and in the plural for more than one", () => {
    const text = buildEmailText(content({
      keys: [{ product: "M365", key: KEY }, { product: "Acrobat", key: KEY2 }],
    }));
    expect(text).toContain("YOUR ACTIVATION KEYS");
  });
});

describe("the redemption steps", () => {
  it("prints the sender's own words when they wrote some", () => {
    const steps = "Sign in at the portal with the admin account, then paste the key under Billing.";
    const html = buildEmailHtml(content({ keys: [{ product: "M365", key: KEY }], redemption: steps }));
    expect(html).toContain("How to redeem");
    expect(html).toContain("Billing");
  });

  it("says nothing about redeeming when nobody wrote any steps", () => {
    const html = buildEmailHtml(content({ keys: [{ product: "M365", key: KEY }] }));
    expect(html).not.toContain("How to redeem");
    const text = buildEmailText(content({ keys: [{ product: "M365", key: KEY }] }));
    expect(text).not.toContain("HOW TO REDEEM");
  });

  /**
   * This file ships no vendor instructions of its own. Portals move, and
   * a dead redemption link in a mail carrying a licence the customer has
   * just paid for is worse than no link.
   */
  it("invents no portal, URL or vendor step of its own", () => {
    const html = buildEmailHtml(content({ keys: [{ product: "M365", key: KEY }] }));
    expect(html).not.toMatch(/account\.microsoft|redeem\.|setup\.office|licensing\./i);
  });
});

describe("a block with nothing in it", () => {
  it("prints no empty box when every key is blank", () => {
    const html = buildEmailHtml(content({ keys: [{ product: "M365", key: "   " }] }));
    expect(html).not.toContain("activation");
  });

  it("prints nothing in the text part either", () => {
    const text = buildEmailText(content({ keys: [] }));
    expect(text).not.toContain("ACTIVATION");
  });

  it("leaves an ordinary email untouched when there is no block at all", () => {
    const plain = buildEmailHtml(content(null));
    expect(plain).not.toContain("activation");
    expect(plain).toContain("Your order is complete");
  });
});

describe("what a key must survive", () => {
  it("escapes a key rather than letting it close a tag", () => {
    /* Keys come from a distributor's file and are pasted by hand. A
       stray angle bracket must not be able to end the cell it sits in. */
    const html = buildEmailHtml(content({ keys: [{ product: "X", key: 'A<b>"&C' }] }));
    expect(html).not.toContain("<b>");
    expect(html).toContain("&lt;b&gt;");
  });

  it("escapes the product name too", () => {
    const html = buildEmailHtml(content({ keys: [{ product: "<script>x</script>", key: KEY }] }));
    expect(html).not.toContain("<script>");
  });
});

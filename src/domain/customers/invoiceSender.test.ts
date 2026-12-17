import { describe, expect, it } from "vitest";

import { invoiceFromLabel, invoiceSender, readInvoiceFrom } from "./invoiceSender";

/**
 * REPORTED: "why invoice is getting send from my email.. it must go
 * through accounts email"
 */

const ACCOUNTS = { id: "mb-accounts", email: "accounts@techzoidgroup.example" };
const CAMPAIGN = { id: "mb-campaign", email: "hello@techzoidgroup.example" };

const withAccounts = { invoiceEmail: { fromAccountId: ACCOUNTS.id } };

describe("which mailbox an invoice leaves from", () => {
  it("uses the accounts mailbox an admin configured", () => {
    const sender = invoiceSender({ settings: withAccounts, mailboxes: [CAMPAIGN, ACCOUNTS] });
    expect(sender).toEqual({
      from: "mailbox", accountId: ACCOUNTS.id, email: ACCOUNTS.email,
    });
  });

  it("refuses rather than quietly falling back to the person's own", () => {
    /* THE SILENT FALLBACK IS THE BUG. It looks like it worked, and the
       wrong address is discovered in the customer's reply. */
    const sender = invoiceSender({ settings: withAccounts, mailboxes: [CAMPAIGN] });
    expect(sender.from).toBe("blocked");
    if (sender.from !== "blocked") return;
    expect(sender.why).toMatch(/Ask an admin/);
  });

  it("keeps working where no accounts mailbox has been set", () => {
    /* Not every workspace has one. That is a different thing from a
       configured mailbox that cannot be used, and must not read the same. */
    const sender = invoiceSender({ settings: {}, mailboxes: [] });
    expect(sender.from).toBe("me");
    if (sender.from !== "me") return;
    expect(sender.why).toMatch(/Settings/);
  });

  it("treats a blank setting as none, not as a mailbox called nothing", () => {
    expect(invoiceSender({ settings: { invoiceEmail: { fromAccountId: "   " } }, mailboxes: [] }).from)
      .toBe("me");
  });

  it("survives settings that have never been written", () => {
    expect(readInvoiceFrom(null)).toBe("");
    expect(readInvoiceFrom(undefined)).toBe("");
    expect(readInvoiceFrom({})).toBe("");
    expect(invoiceSender({ settings: null, mailboxes: [] }).from).toBe("me");
  });

  it("names the configured address for the settings screen", () => {
    expect(invoiceFromLabel(withAccounts, [CAMPAIGN, ACCOUNTS])).toBe(ACCOUNTS.email);
    /* One that is no longer connected names nothing rather than an id. */
    expect(invoiceFromLabel(withAccounts, [CAMPAIGN])).toBe("");
  });
});

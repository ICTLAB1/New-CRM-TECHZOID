import { describe, expect, it } from "vitest";

import {
  defaultAccountsMailbox, invoiceFromLabel, invoiceSender, readInvoiceFrom,
} from "./invoiceSender";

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

/**
 * ASKED: "now set accounts mailbox as default sender."
 *
 * Rather than every workspace having to find a dropdown first, a mailbox
 * that is plainly the accounts one is the default.
 */
describe("the accounts mailbox as the default", () => {
  const mine = { id: "mb-mine", email: "abhinav@techzoidgroup.example", isMine: true };
  const accounts = { id: "mb-acc", email: "accounts@techzoidgroup.example", isMine: false };
  const billing = { id: "mb-bill", email: "billing@techzoidgroup.example", isMine: false };

  it("is used with nothing configured at all", () => {
    const sender = invoiceSender({ settings: {}, mailboxes: [mine, accounts] });
    expect(sender).toEqual({ from: "mailbox", accountId: "mb-acc", email: accounts.email });
  });

  it("recognises the usual names for it", () => {
    for (const local of ["accounts", "account", "accounting", "billing", "invoice", "invoices", "invoicing", "finance"]) {
      const box = { id: "x", email: `${local}@techzoidgroup.example`, isMine: false };
      expect(defaultAccountsMailbox([mine, box])?.id).toBe("x");
    }
  });

  it("never picks a person's own mailbox, whatever it is called", () => {
    /* The list carries your own, plus everything you were granted, plus
       every mailbox in the company if you are privileged. */
    const ownAccounts = { id: "mb-own", email: "accounts@techzoidgroup.example", isMine: true };
    expect(defaultAccountsMailbox([ownAccounts])).toBeNull();
    expect(invoiceSender({ settings: {}, mailboxes: [ownAccounts] }).from).toBe("me");
  });

  it("never picks a colleague's mailbox just because it is not yours", () => {
    /* An admin sees everybody's. "The one that is not mine" would hand
       them a salesperson's personal address. */
    const colleague = { id: "mb-k", email: "kuldeep@techzoidgroup.example", isMine: false };
    expect(defaultAccountsMailbox([mine, colleague])).toBeNull();
  });

  it("will not choose between two candidates", () => {
    /* accounts@ and billing@ both existing is a decision somebody has to
       make. Making it for them is how invoices go out from the wrong one
       for a year before anybody looks. */
    expect(defaultAccountsMailbox([accounts, billing])).toBeNull();
    expect(invoiceSender({ settings: {}, mailboxes: [accounts, billing] }).from).toBe("me");
  });

  it("is overridden by an admin's explicit choice", () => {
    const sender = invoiceSender({
      settings: { invoiceEmail: { fromAccountId: billing.id } },
      mailboxes: [accounts, billing],
    });
    expect(sender).toEqual({ from: "mailbox", accountId: billing.id, email: billing.email });
  });

  it("changes nothing where there is no company mailbox at all", () => {
    expect(invoiceSender({ settings: {}, mailboxes: [mine] }).from).toBe("me");
  });
});

// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

import { AccountHeader } from "./AccountHeader";
import type { Settlement } from "../../domain/receipts/against";
import { DocumentsPanel } from "./DocumentsPanel";
import { accountSummary } from "../../domain/customers/accountSummary";
import { buildCustomerProfile } from "../../domain/customers/profile";
import { paidAgainst } from "../../domain/customers/paidAgainst";
import { buildStatement, type LedgerBill } from "../../domain/customers/ledger";
import type { Customer } from "../../domain/customers/customer";
import type { SalesDocument } from "../../domain/documents/create";

/**
 * The account as a workspace: who they are, the four figures, and
 * paperwork that opens the record it names.
 */

afterEach(cleanup);

const customer = (o: Partial<Customer> = {}): Customer =>
  ({ id: "c1", ownerId: "u1", company: "Trident Realty Pvt Ltd", contact: "Rajesh Kumar",
     designation: "IT Head", email: "rajesh@trident.example", phone: "+91 98100 12345",
     stage: "customer", notes: [], ...o } as Customer);

const doc = (o: Partial<SalesDocument>): SalesDocument => ({
  id: "d1", number: "TZ/QT/2627/0117", ownerId: "u1", customerId: "c1",
  date: "2026-08-24", status: "Sent", currency: "INR", validUntil: "2099-01-01",
  items: [{ id: "i1", qty: 1, rate: 1000, gst: 18 }],
  billState: "Delhi",
  ...o,
} as unknown as SalesDocument);

const profileOf = (sources: Parameters<typeof buildCustomerProfile>[1] = {}, c = customer()) =>
  buildCustomerProfile(c, { sellerState: "Delhi", ...sources });

describe("the head of a customer's account", () => {
  const show = (sources: Parameters<typeof buildCustomerProfile>[1] = {}, c = customer()) => {
    const profile = profileOf(sources, c);
    render(
      <AccountHeader
        name={String(c.company)}
        stage={c.stage}
        since="2026-08-24"
        contact={profile.contacts[0]}
        summary={accountSummary(profile)}
      />,
    );
  };

  it("names them, says what they are to us and since when", () => {
    show();
    expect(screen.getByText("Trident Realty Pvt Ltd")).toBeTruthy();
    expect(screen.getByText("Active customer")).toBeTruthy();
    expect(screen.getByText(/Customer since/)).toBeTruthy();
  });

  it("puts the person you would ring at the top, with their number", () => {
    show();
    expect(screen.getByText("Rajesh Kumar")).toBeTruthy();
    const phone = screen.getByText("+91 98100 12345").closest("a");
    expect(phone?.getAttribute("href")).toBe("tel:+91 98100 12345");
    expect(screen.getByText("rajesh@trident.example").closest("a")?.getAttribute("href"))
      .toBe("mailto:rajesh@trident.example");
  });

  it("carries the four figures, each with what qualifies it", () => {
    show({
      documents: {
        quotations: [doc({ id: "q1" }), doc({ id: "q2", number: "QT-2" })],
        invoices: [doc({ id: "i1", number: "INV-1" })],
      },
      subscriptions: [
        { id: "s1", ownerId: "u1", customerId: "c1", product: "Microsoft 365 E3", seats: 250, expiryDate: "2027-08-31" },
      ] as never,
    });

    const tile = (label: string) => screen.getByText(label).closest(".acct-tile") as HTMLElement;
    expect(within(tile("Quoted")).getByText("2")).toBeTruthy();
    expect(within(tile("Quoted")).getByText(/2,360/)).toBeTruthy();
    expect(within(tile("Invoiced")).getByText("1")).toBeTruthy();
    expect(within(tile("Products held")).getByText("250 seats")).toBeTruthy();
    expect(within(tile("Next renewal")).getByText("Microsoft 365 E3")).toBeTruthy();
  });

  it("says a dash, not a zero, where there is nothing to count", () => {
    show();
    const tile = screen.getByText("Quoted").closest(".acct-tile") as HTMLElement;
    expect(within(tile).getByText("—")).toBeTruthy();
  });

  it("refuses to add two currencies into one figure", () => {
    show({
      documents: {
        quotations: [doc({ id: "q1", currency: "INR" }), doc({ id: "q2", number: "QT-2", currency: "USD" })],
      },
    });
    const tile = screen.getByText("Quoted").closest(".acct-tile") as HTMLElement;
    /* The count is a fact either way; the sum is not. */
    expect(within(tile).getByText("2")).toBeTruthy();
    expect(within(tile).getByText("more than one currency")).toBeTruthy();
  });

  it("leaves out a customer-since nobody recorded", () => {
    const profile = profileOf();
    render(
      <AccountHeader name="Trident" summary={accountSummary(profile)} contact={profile.contacts[0]} since="" />,
    );
    expect(screen.queryByText(/Customer since/)).toBeNull();
  });
});

describe("the paperwork list", () => {
  const rows = () => profileOf({
    documents: {
      quotations: [doc({ id: "q1", number: "TZ/QT/2627/0117" })],
      invoices: [doc({ id: "inv1", number: "TZ/INV/2026-27/0030", status: "Issued" })],
    },
  }).documents;

  const bill = (over: Partial<LedgerBill> = {}): LedgerBill => ({
    id: "b1", invoiceNo: "TZ/INV/2026-27/0030", invoiceDate: "2026-08-24",
    amount: 1180, currency: "INR", status: "open", payments: [], ...over,
  });

  it("opens the record a row names", () => {
    const onOpen = vi.fn();
    render(<DocumentsPanel documents={rows()} onOpen={onOpen} />);
    fireEvent.click(screen.getByText("TZ/QT/2627/0117").closest("tr") as HTMLElement);
    expect(onOpen).toHaveBeenCalledWith("quotation", "q1");
  });

  it("gives a keyboard a real control, not just a clickable row", () => {
    /* A <tr onClick> is a huge target for a mouse and nothing at all for
       a keyboard — the rule in app/accessibility.test.ts. */
    const onOpen = vi.fn();
    render(<DocumentsPanel documents={rows()} onOpen={onOpen} />);
    fireEvent.click(screen.getByRole("button", { name: "TZ/INV/2026-27/0030" }));
    expect(onOpen).toHaveBeenCalledWith("invoice", "inv1");
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  /* ── THE INVOICE ROW OPENS THE INVOICE ───────────────────────────
     REPORTED: "now showing invoice but not able to click it to download
     or show preview." A row naming an invoice that cannot be opened is
     a row that sends the reader off to find the same invoice somewhere
     else, which is the errand this list exists to save them. */
  const billRow = {
    id: "b1", number: "TTPL/2026-27/412", kind: "Tax invoice",
    date: "2026-12-29", status: "Paid", amount: "71980",
    currency: "INR", source: "bill" as const,
  };

  it("opens the file filed against an invoice row", () => {
    const onOpenBill = vi.fn();
    render(<DocumentsPanel documents={[billRow]} onOpenBill={onOpenBill} />);
    fireEvent.click(screen.getByRole("button", { name: "TTPL/2026-27/412" }));
    expect(onOpenBill).toHaveBeenCalledWith("b1", "TTPL/2026-27/412");
  });

  it("does not send a bill to the document navigator, which has nowhere to put it", () => {
    const onOpen = vi.fn();
    const onOpenBill = vi.fn();
    render(<DocumentsPanel documents={[billRow]} onOpen={onOpen} onOpenBill={onOpenBill} />);
    fireEvent.click(screen.getByRole("button", { name: "TTPL/2026-27/412" }));
    expect(onOpen).not.toHaveBeenCalled();
    expect(onOpenBill).toHaveBeenCalledTimes(1);
  });

  it("offers no Copy on a bill, there being no screen to copy it from", () => {
    const onCopy = vi.fn();
    render(<DocumentsPanel documents={[billRow]} onCopy={onCopy} />);
    expect(screen.queryByRole("button", { name: "Copy" })).toBeNull();
  });

  it("still leaves an invoice row plain when nothing can open it", () => {
    render(<DocumentsPanel documents={[billRow]} />);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("does not dress a row as a button where nothing can open it", () => {
    render(<DocumentsPanel documents={rows()} />);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(document.querySelectorAll(".row-opens")).toHaveLength(0);
  });

  it("says what is left on an invoice a bill is tracking", () => {
    const paid = paidAgainst(buildStatement([bill({
      payments: [{ id: "p1", date: "2026-09-01", amount: 180 }],
    })]));
    render(<DocumentsPanel documents={rows()} paid={paid} />);
    const row = screen.getByText("TZ/INV/2026-27/0030").closest("tr") as HTMLElement;
    expect(within(row).getByText(/1,000 outstanding/)).toBeTruthy();
  });

  it("says when one is settled", () => {
    const paid = paidAgainst(buildStatement([bill({
      payments: [{ id: "p1", date: "2026-09-01", amount: 1180 }],
    })]));
    render(<DocumentsPanel documents={rows()} paid={paid} />);
    const row = screen.getByText("TZ/INV/2026-27/0030").closest("tr") as HTMLElement;
    expect(within(row).getByText("paid in full")).toBeTruthy();
  });

  it("says nothing at all about an invoice no bill tracks", () => {
    /* Untracked is not unpaid, and claiming the second is how a customer
       gets chased for money they have already sent. */
    render(<DocumentsPanel documents={rows()} paid={paidAgainst(buildStatement([]))} />);
    const row = screen.getByText("TZ/INV/2026-27/0030").closest("tr") as HTMLElement;
    expect(within(row).queryByText(/outstanding|paid in full/)).toBeNull();
  });

  it("never puts a paid line on a quotation", () => {
    const paid = paidAgainst(buildStatement([bill({ invoiceNo: "TZ/QT/2627/0117" })]));
    render(<DocumentsPanel documents={rows()} paid={paid} />);
    const row = screen.getByText("TZ/QT/2627/0117").closest("tr") as HTMLElement;
    expect(within(row).queryByText(/outstanding/)).toBeNull();
  });
});

describe("what the documents list says about money received", () => {
  const rows = () => profileOf({
    documents: {
      proformas: [doc({ id: "pf1", number: "TZ/PI/26-27/0032", status: "Sent" })],
    },
  }).documents;

  /* ASKED FOR: the proforma that asked for the money should say it
     arrived, in the list as well as on the document itself. */

  const settled = (over: Partial<Settlement> = {}): Settlement => ({
    receipts: [{ id: "r1", number: "RV/26-27/0001", amount: 50000, currency: "INR",
      receivedOn: "2026-12-05", state: "issued" }],
    paid: 50000, left: 150000, settled: false, over: false, currency: "INR",
    ...over,
  });

  it("SAYS WHAT CAME IN AND WHAT IS STILL DUE", () => {
    render(
      <DocumentsPanel
        documents={rows()}
        settledBy={new Map([[rows()[0]!.id, settled()]])}
      />,
    );
    expect(screen.getByText(/still due/i)).toBeTruthy();
  });

  it("says nothing on a document nothing was received against", () => {
    render(<DocumentsPanel documents={rows()} settledBy={new Map()} />);
    expect(screen.queryByText(/still due/i)).toBe(null);
  });

  it("LEAVES AN INVOICE THE PAYMENT TRACKER FOLLOWS TO THE TRACKER", () => {
    /* Two lines quoting different figures for one document would be
       worse than the one line that was missing, so where the tracker
       speaks this one stays quiet. */
    const invoices = profileOf({
      documents: { invoices: [doc({ id: "inv9", number: "TTPL/26-27/0400", status: "Issued" })] },
    }).documents;
    render(
      <DocumentsPanel
        documents={invoices}
        paid={new Map([["TTPL/26-27/0400", {
          settled: false, writtenOff: false, outstanding: 90000, currency: "INR",
        } as never]])}
        settledBy={new Map([["inv9", settled()]])}
      />,
    );
    expect(screen.queryByText(/still due/i)).toBe(null);
    expect(screen.getByText(/outstanding/i)).toBeTruthy();
  });
});

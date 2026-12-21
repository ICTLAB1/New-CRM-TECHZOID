import { describe, expect, it } from "vitest";
import {
  WHATSAPP_LINES as SERVER_LIMIT, lineLabel as serverLabel,
  requisitionNotice as serverNotice,
} from "./requisitionNotice.mjs";
import {
  WHATSAPP_LINES as APP_LIMIT, lineLabel as appLabel,
  requisitionNotice as appNotice,
} from "../../src/domain/purchasing/requisitionNotice";

/**
 * The browser and the server must send the same words.
 *
 * The screen composes this to show the buyer a preview; the endpoint
 * composes it again to send, because the link carries a secret that is
 * minted server-side and never handed to a browser. Two copies of the
 * same wording is a liability, and this is where it is paid off.
 *
 * If you change one, change the other, and this will tell you if you did
 * not. Do not "fix" a difference by editing the test.
 *
 * All names and figures are invented.
 */

const req = (over = {}) => ({
  id: "r1",
  ownerId: "u1",
  number: "TZ/RFQ/26-27/0004",
  closesAt: "2026-12-29",
  notes: "Needed for a government tender — originals only.",
  lines: [
    { id: "l1", desc: "HP EliteBook 840 G11", sku: "9G0K8PT", qty: 10, unit: "nos" },
    { id: "l2", desc: "Kingston 16GB DDR5 SODIMM", qty: 20 },
  ],
  ...over,
});

const input = (over = {}) => ({
  req: req(over.req ?? {}),
  companyName: "TechZoid Technologies Pvt Ltd",
  buyerName: "Rohan Mehta",
  buyerPhone: "+91 11 41459235",
  link: "https://crm.example.test/rfq/abc123",
  vendorName: "TEST Distributors - ignore",
  ...over,
});

/** Every shape the composer has a branch for. */
const CASES = [
  ["everything filled in", input()],
  ["one line only", input({ req: { lines: [{ id: "l1", desc: "Solo item", qty: 1 }] } })],
  ["no number", input({ req: { number: "" } })],
  ["no reply-by date", input({ req: { closesAt: "" } })],
  ["a reply-by date that is not a date", input({ req: { closesAt: "whenever" } })],
  ["no notes", input({ req: { notes: "" } })],
  ["no vendor name", input({ vendorName: undefined })],
  ["no buyer name or phone", input({ buyerName: undefined, buyerPhone: undefined })],
  ["more lines than WhatsApp spells out", input({
    req: { lines: Array.from({ length: 9 }, (_, i) => ({ id: `l${i}`, desc: `Item ${i + 1}`, qty: i + 1 })) },
  })],
  ["exactly the WhatsApp limit", input({
    req: { lines: Array.from({ length: 6 }, (_, i) => ({ id: `l${i}`, desc: `Item ${i + 1}`, qty: 2 })) },
  })],
  ["no lines at all", input({ req: { lines: [] } })],
  ["a line with no quantity", input({ req: { lines: [{ id: "l1", desc: "Odd", qty: 0 }] } })],
];

describe("the two copies of the vendor notice", () => {
  it.each(CASES)("compose the same message: %s", (_name, given) => {
    const server = serverNotice(given);
    const app = appNotice(given);
    expect(server.subject).toBe(app.subject);
    expect(server.body).toBe(app.body);
    expect(server.whatsapp).toBe(app.whatsapp);
  });

  it("label a line the same way", () => {
    const lines = [
      { id: "a", desc: "HP EliteBook", sku: "9G0K8PT", qty: 10, unit: "nos" },
      { id: "b", desc: "No sku", qty: 3 },
      { id: "c", desc: "", qty: 0 },
      { id: "d", desc: "  Padded  ", sku: "  X1  ", qty: "4" },
    ];
    for (const l of lines) expect(serverLabel(l), l.id).toBe(appLabel(l));
  });

  it("stop spelling out WhatsApp lines at the same point", () => {
    expect(SERVER_LIMIT).toBe(APP_LIMIT);
  });

  it("NEVER CARRY THE CUSTOMER TO THE VENDOR, in either copy", () => {
    /* A distributor who learns whose order this is has been handed the
       one thing a reseller sells. Both copies strip it; this is what
       would catch a new line of wording that reached for it. */
    const withCustomer = input({
      req: {
        /* Distinctive on purpose: a short id like "c1" matches inside
           the link's own random text and fails this test for the wrong
           reason — which it did, on the first run. */
        customerId: "CUSTOMER-ID-NEVER-SEND-7731",
        customerName: "ACME NEVER SEND THIS LTD",
        privateNotes: "SECRET margin note",
      },
    });
    for (const notice of [serverNotice(withCustomer), appNotice(withCustomer)]) {
      const all = `${notice.subject}\n${notice.body}\n${notice.whatsapp}`;
      expect(all).not.toContain("ACME NEVER SEND THIS LTD");
      expect(all).not.toContain("SECRET margin note");
      expect(all).not.toContain("CUSTOMER-ID-NEVER-SEND-7731");
    }
  });

  it("NEVER CALL IT AN ORDER, in either copy", () => {
    for (const notice of [serverNotice(input()), appNotice(input())]) {
      expect(notice.body).toContain("It is not an order.");
      expect(notice.whatsapp).toContain("not an order");
      /* "order" appears only in the denial, never as an instruction. */
      expect(notice.body).not.toMatch(/purchase order|confirmed order|your order/i);
    }
  });
});

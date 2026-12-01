import { computeDocument } from "../../src/domain/tax/compute";
import { isVisibleToCustomer, publicDocument } from "./portalView.mjs";

/**
 * A quotation, as the website is told about it.
 *
 * ONLY WHAT THE CUSTOMER ALREADY HOLDS. The body is the portal's allowlisted
 * document (`publicDocument`) — the same reduction the customer-facing link
 * applies — plus the totals worked out by the CRM's one tax function. It never
 * carries a line's buying price, the deal's owner, its stage or anybody's notes:
 * the website shows this to the customer and to staff, and neither needs the
 * margin. Anything not named in `publicDocument` cannot reach it by accident.
 *
 * STATE, NOT EVENTS. The website is sent a quotation's current state whenever
 * it differs from what was last sent, rather than being told "status changed".
 * That makes the sync idempotent and self-healing: a lost delivery is simply
 * sent again on the next run, and the website keeps the newest by `updatedAt`.
 */

const num = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

/** When this quotation last changed, in ms: the later of its own stamp and the row's. */
export function stampOf(row) {
  const own = num(row?.data?.updatedAt);
  const rowTime = Date.parse(row?.updated_at ?? "");
  return Math.max(own, Number.isFinite(rowTime) ? rowTime : 0);
}

/** The key the website files this customer's lead under, when they came from it. */
export function websiteKeyOf(customerRow) {
  const stored = customerRow?.data?.websiteDealId;
  if (stored) return String(stored);
  const id = String(customerRow?.id ?? "");
  return id.startsWith("web-") ? id.slice(4) : null;
}

/** Whether the website should be showing this quotation at all. */
export function shouldShow(row) {
  return isVisibleToCustomer("quotation", row?.data?.status);
}

export function quotationPayload(row, customerRow, sellerState) {
  const d = row?.data ?? {};
  const totals = computeDocument(
    { items: d.items, taxType: d.taxType, billState: d.billState, roundOff: !!d.roundOff },
    sellerState || "Delhi",
  );
  const customer = customerRow?.data ?? {};
  return {
    crmQuoteId: String(row.id),
    dealId: websiteKeyOf(customerRow),
    customer: {
      email: String(customer.email ?? "").slice(0, 200),
      company: String(customer.company ?? "").slice(0, 200),
      contact: String(customer.contact ?? "").slice(0, 120),
    },
    quotation: publicDocument("quotation", row),
    totals: {
      taxable: totals.taxable,
      tax: totals.taxTotal,
      grand: totals.grand,
    },
    updatedAt: stampOf(row),
  };
}

export function withdrawnPayload(quoteId, stamp) {
  return { crmQuoteId: String(quoteId), withdrawn: true, updatedAt: stamp };
}

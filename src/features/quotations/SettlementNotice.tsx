import { useEffect, useState } from "react";

import { listVouchers } from "../../data/receiptVouchers";
import { moneyList } from "../../domain/currency/format";
import { computeDocument } from "../../domain/tax/compute";
import { settlementLabel, settlementOf, type Settlement } from "../../domain/receipts/against";
import type { SalesDocument } from "../../domain/documents/create";

/**
 * What has been received against this document, on the document.
 *
 * ── ASKED FOR ────────────────────────────────────────────────────────
 *
 * Once a receipt could say which proforma it paid, the proforma still
 * could not say it had been paid. A part-paid one looked exactly like
 * an unpaid one and was chased as though it were — which is worse than
 * not knowing, because the customer knows they have paid.
 *
 * ── ONLY WHERE MONEY CAN ARRIVE ──────────────────────────────────────
 *
 * A proforma or an invoice. Not a quotation — nobody settles an offer —
 * and not a purchase order, where the money goes the other way. Asking
 * the server for receipts on documents that can never have any would be
 * a query per document for a line that never renders.
 *
 * ── AND ONLY WHERE SOME HAS ─────────────────────────────────────────
 *
 * Nothing renders when nothing has been received. "No receipts yet" on
 * every draft is noise, and on a document nobody has sent it is not
 * even true in a useful sense.
 */

const CAN_BE_PAID = new Set(["proforma", "invoice"]);

export function SettlementNotice({
  doc, docType,
}: {
  doc: SalesDocument;
  docType: string;
}) {
  const [settlement, setSettlement] = useState<Settlement | null>(null);

  useEffect(() => {
    if (!CAN_BE_PAID.has(docType) || !doc.customerId || !doc.id) {
      setSettlement(null);
      return;
    }
    let live = true;
    void listVouchers(doc.customerId)
      .then((vouchers) => {
        if (!live) return;
        const total = computeDocument(doc, "").grand;
        const s = settlementOf(
          {
            kind: docType === "invoice" ? "invoice" : "proforma",
            id: doc.id,
            number: doc.number,
            date: doc.date ?? "",
            total,
            currency: doc.currency || "INR",
          },
          vouchers,
        );
        setSettlement(s.receipts.length ? s : null);
      })
      /* A READ THAT FAILS SAYS NOTHING, rather than "nothing received".
         The second is a claim about the customer's money, and this
         screen has no business making one it could not check. */
      .catch(() => { if (live) setSettlement(null); });
    return () => { live = false; };
  }, [doc, docType]);

  if (!settlement) return null;

  const said = settlementLabel(settlement, moneyList);
  if (!said) return null;

  return (
    <div className={`notice ${settlement.settled ? "notice-good" : settlement.over ? "notice-bad" : ""}`}>
      <strong>{said}</strong>
      {" "}
      <span className="muted">
        on {settlement.receipts.map((r) => r.number).join(", ")}
      </span>
    </div>
  );
}

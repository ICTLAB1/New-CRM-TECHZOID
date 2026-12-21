import { useMemo, useState } from "react";
import { Button, Chip, Empty } from "../../components/primitives";
import { Modal } from "../../components/Modal";
import { moneyList } from "../../domain/currency/format";
import { fmtDate } from "../../domain/dates";
import { refundable } from "../../domain/receipts/refund";
import type { ReceiptVoucher } from "../../domain/receipts/voucher";
import { owedOn, whyNot } from "../../data/applyAdvance";

/** What this dialog needs of a bill. The write re-reads the real one by
 *  id — see data/applyAdvance — so this is only what is shown. */
export interface BillChoice {
  id: string;
  invoiceNo: string;
  invoiceDate?: string;
  amount?: number;
  currency?: string;
  status?: string;
  payments?: { amount?: number }[];
}

/**
 * Setting an advance against one of this customer's invoices.
 *
 * ── WHAT THIS CLOSES ─────────────────────────────────────────────────
 *
 * Reported: a ₹2,21,250 invoice shown as outstanding on an account
 * holding exactly ₹2,21,250 of the same customer's money. The screen was
 * right about both figures and there was nothing anybody could press to
 * resolve them — the money could only be allocated from inside the
 * Payment Tracker's bill editor, three screens away from where both
 * numbers are visible.
 *
 * ── IT IS A PAYMENT, NOT A DISCOUNT ──────────────────────────────────
 *
 * The invoice keeps its full value and its full tax. What comes down is
 * what is PAYABLE, so the advance goes on as money received carrying the
 * receipt voucher's number — see domain/receipts/refund.applyAdvance,
 * which is the rule, and data/applyAdvance, which is the only way it is
 * written.
 *
 * ── WHAT IT REFUSES, AND SAYS WHY ────────────────────────────────────
 *
 * An invoice in another currency, one already settled, one written off.
 * Each is listed with its reason rather than hidden, because an invoice
 * missing from this list with no explanation reads as the list being
 * broken.
 */

export function ApplyAdvanceDialog({
  open, advance, bills, busy, onApply, onClose,
}: {
  open: boolean;
  advance: ReceiptVoucher | null;
  /** This customer's bills. Filtered and explained here, not by the caller. */
  bills: readonly BillChoice[];
  busy: boolean;
  onApply: (billId: string) => void;
  onClose: () => void;
}) {
  const [picked, setPicked] = useState("");

  const available = advance ? refundable(advance) : 0;

  const rows = useMemo(() => {
    if (!advance) return [];
    return bills
      .map((bill) => ({ bill, owed: owedOn(bill), refusal: whyNot(advance, bill) }))
      /* Settled invoices are left out entirely — there are dozens of them
         on an old account and none of them is a candidate. Everything
         else is shown WITH its reason. */
      .filter((r) => r.refusal !== "That invoice is already settled.")
      .sort((a, b) => {
        if (!a.refusal !== !b.refusal) return a.refusal ? 1 : -1;
        return String(a.bill.invoiceDate ?? "").localeCompare(String(b.bill.invoiceDate ?? ""));
      });
  }, [advance, bills]);

  const usable = rows.filter((r) => !r.refusal);
  const chosen = usable.find((r) => r.bill.id === picked) ?? usable[0] ?? null;
  const would = chosen ? Math.min(available, chosen.owed) : 0;

  return (
    <Modal
      open={open}
      title="Set this advance against an invoice"
      description={advance
        ? `${advance.number} · ${moneyList(available, advance.currency)} available`
        : undefined}
      onClose={onClose}
      footer={
        <>
          <Button
            tone="primary"
            loading={busy}
            disabled={!chosen || would <= 0}
            onClick={() => chosen && onApply(chosen.bill.id)}
          >
            {chosen && would > 0
              ? `Apply ${moneyList(would, advance?.currency)}`
              : "Apply"}
          </Button>
          <Button tone="quiet" onClick={onClose} disabled={busy}>Cancel</Button>
        </>
      }
    >
      {rows.length === 0 ? (
        <Empty
          title="Nothing to set it against"
          body="Every invoice on this customer is settled, or there are none yet. The advance stays on the account for the next one."
        />
      ) : (
        <>
          <p className="field-hint" style={{ marginTop: 0 }}>
            The invoice keeps its full value and its full tax — the advance goes on as money
            already received, carrying {advance?.number} as the reference.
          </p>

          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th />
                  <th>Invoice</th>
                  <th>Dated</th>
                  <th className="num">Still owed</th>
                  <th className="num">Would apply</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ bill, owed, refusal }) => {
                  const on = !refusal && chosen?.bill.id === bill.id;
                  return (
                    <tr key={bill.id} className={refusal ? "muted" : undefined}>
                      <td>
                        <input
                          type="radio"
                          name="apply-advance-to"
                          aria-label={`Set it against ${bill.invoiceNo}`}
                          checked={on}
                          disabled={!!refusal || busy}
                          onChange={() => setPicked(bill.id)}
                        />
                      </td>
                      <td data-head className="strong">
                        {bill.invoiceNo}
                        {refusal ? <div className="muted doc-paid">{refusal}</div> : null}
                      </td>
                      <td data-label="Dated" className="muted">{fmtDate(bill.invoiceDate)}</td>
                      <td data-label="Still owed" className="num">
                        {moneyList(owed, bill.currency)}
                      </td>
                      <td data-label="Would apply" className="num strong">
                        {refusal
                          ? "—"
                          : <Chip tone="good">{moneyList(Math.min(available, owed), bill.currency)}</Chip>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* WHAT IS LEFT AFTERWARDS, said before it happens. An advance
              bigger than the invoice is the ordinary case on a part
              delivery, and somebody has to know the remainder stays on
              the account rather than being spent. */}
          {chosen && would > 0 && available - would > 0.005 ? (
            <p className="field-hint">
              {moneyList(available - would, advance?.currency)} stays on the account for the next invoice.
            </p>
          ) : null}
          {usable.length === 0 ? (
            <p className="field-hint">
              None of these can take this advance. The reasons are beside each one.
            </p>
          ) : null}
        </>
      )}
    </Modal>
  );
}

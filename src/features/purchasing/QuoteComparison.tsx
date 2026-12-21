import { useMemo, useState } from "react";

import { Button, Card, Chip, Empty } from "../../components/primitives";
import { moneyList } from "../../domain/currency/format";
import {
  cheapestAwards, orderSubtotal, ordersFromAwards,
  type Awards, type DraftOrder,
} from "../../domain/purchasing/award";
import {
  compareQuotes, isAComparison,
  type Candidate, type Requisition,
} from "../../domain/purchasing/requisition";
import type { StoredQuote } from "../../data/requisitionQuotes";

/**
 * What the suppliers said, side by side, and the order that comes out.
 *
 * ── THE MATRIX IS THE SCREEN ─────────────────────────────────────────
 *
 * One row per line of the requirement, one cell per supplier who
 * answered. The cheapest landed cost on each line is marked and the gap
 * to the next one is printed beside it, because "we saved ₹400 a unit"
 * and "we saved ₹4" are different decisions and a buyer cannot tell
 * them apart from a tick.
 *
 * ── THE BUYER AWARDS, LINE BY LINE ───────────────────────────────────
 *
 * "Take the cheapest everywhere" fills the form in; it does not place
 * anything. Every cell is a choice that can be changed, because lead
 * time, credit and whether a supplier actually delivers do not reduce
 * to a number — and the laptops from one distributor and the licences
 * from another is the ordinary outcome, not an exception.
 *
 * ── AND IT SHOWS WHAT IT IS ABOUT TO RAISE, BEFORE RAISING IT ────────
 *
 * The orders, what each comes to, and — in the same breath — every line
 * that will NOT be ordered and why. A requirement that looks fully
 * awarded and is half ordered is found weeks later by a customer
 * asking where the rest of it is.
 *
 * ── LANDED, NOT QUOTED, IS WHAT RANKS THEM ───────────────────────────
 *
 * The figure the comparison sorts on includes freight and duty
 * apportioned by value and excludes the GST this company reclaims — see
 * landedUnitCost. What the supplier actually quoted is printed under
 * it, because that is the number the buyer will discuss on the phone.
 */

const money = (n: number | null, currency: string): string =>
  n === null ? "—" : moneyList(n, currency);

export function QuoteComparison({
  req, quotes, loading, raising, onRaise,
}: {
  req: Requisition;
  quotes: readonly StoredQuote[];
  loading?: boolean;
  raising?: boolean;
  /** Hands back one draft order per supplier, and the quotes behind them. */
  onRaise: (orders: DraftOrder[]) => void;
}) {
  const rows = useMemo(() => compareQuotes(req, quotes), [req, quotes]);
  const [awards, setAwards] = useState<Awards>({});

  const built = useMemo(
    () => ordersFromAwards({ req, quotes, awards }),
    [req, quotes, awards],
  );

  const suppliers = useMemo(() => {
    const seen = new Map<string, StoredQuote>();
    for (const q of quotes) seen.set(q.vendorId, q);
    return [...seen.values()];
  }, [quotes]);

  if (loading) return <Card title="What the suppliers said"><p className="muted">Reading the answers…</p></Card>;

  if (quotes.length === 0) {
    return (
      <Card title="What the suppliers said">
        <Empty
          title="No answers yet"
          body="Nobody has put prices on this requirement. Their links stay open until the reply-by date, and a late answer is still accepted and marked late."
        />
      </Card>
    );
  }

  const award = (lineId: string, vendorId: string) =>
    setAwards((cur) => {
      const next = { ...cur };
      if (next[lineId] === vendorId) delete next[lineId];
      else next[lineId] = vendorId;
      return next;
    });

  const anyAwarded = Object.keys(awards).length > 0;
  const onlyOne = !isAComparison(rows);

  return (
    <Card
      title="What the suppliers said"
      actions={
        <div className="row-tight">
          <Chip tone={onlyOne ? "warn" : "good"}>
            {suppliers.length} {suppliers.length === 1 ? "answer" : "answers"}
          </Chip>
          <Button size="sm" tone="quiet" onClick={() => setAwards(cheapestAwards(rows))}>
            Take the cheapest everywhere
          </Button>
          {anyAwarded ? (
            <Button size="sm" tone="quiet" onClick={() => setAwards({})}>Clear</Button>
          ) : null}
        </div>
      }
    >
      {onlyOne ? (
        <p className="field-hint" style={{ marginTop: 0 }}>
          Only one supplier has priced anything here, so there is nothing to compare it against yet.
          It can still be awarded — but a single quote is a price, not a market.
        </p>
      ) : null}

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>What we asked for</th>
              {suppliers.map((s) => (
                <th key={s.vendorId}>
                  {s.vendorName}
                  {s.late ? <> <Chip tone="warn">late</Chip></> : null}
                  {s.revision > 1 ? <> <Chip tone="neutral">rev {s.revision}</Chip></> : null}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.lineId}>
                <td data-head>
                  <div className="strong">{row.desc}</div>
                  <div className="muted">{row.qty} asked for</div>
                  {row.best && row.nextBestGap !== null ? (
                    <div className="muted">
                      Cheapest saves {moneyList(row.nextBestGap, req.currency || "INR")} a unit
                    </div>
                  ) : null}
                </td>
                {suppliers.map((s) => {
                  const c: Candidate | undefined = row.candidates.find((x) => x.vendorId === s.vendorId);
                  const isBest = row.best?.vendorId === s.vendorId && row.best?.landed !== null;
                  const picked = awards[row.lineId] === s.vendorId;
                  if (!c) {
                    return <td key={s.vendorId} data-label={s.vendorName} className="muted">No answer</td>;
                  }
                  if (c.unable) {
                    return (
                      <td key={s.vendorId} data-label={s.vendorName}>
                        <Chip tone="bad">Cannot supply</Chip>
                        {c.remarks ? <div className="muted">{c.remarks}</div> : null}
                      </td>
                    );
                  }
                  return (
                    <td key={s.vendorId} data-label={s.vendorName}>
                      <button
                        type="button"
                        className={picked ? "btn btn-primary btn-sm" : "btn btn-quiet btn-sm"}
                        disabled={c.landed === null}
                        aria-pressed={picked}
                        onClick={() => award(row.lineId, s.vendorId)}
                      >
                        {picked ? "Awarded" : "Award"}
                      </button>
                      <div className="strong" style={{ marginTop: 4 }}>
                        {money(c.landed, req.currency || "INR")}
                        {isBest ? <> <Chip tone="good">cheapest</Chip></> : null}
                      </div>
                      <div className="muted">
                        {c.price === null ? "no price" : `${moneyList(c.price, c.currency)} quoted`}
                        {c.leadDays !== null ? ` · ${c.leadDays} days` : ""}
                      </div>
                      {c.warranty ? <div className="muted">{c.warranty}</div> : null}
                      {c.remarks ? <div className="muted">{c.remarks}</div> : null}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="field-hint">
        The big figure is the landed cost a unit — the quoted price with freight and duty
        shared across the lines by value, and GST left out because we reclaim it. The
        quoted price is underneath, because that is the one to argue about.
      </p>

      {/* ── WHAT IS ABOUT TO BE RAISED ───────────────────────────────── */}
      {anyAwarded ? (
        <div className="stack" style={{ marginTop: 16 }}>
          <span className="eyebrow">About to be raised</span>
          {built.orders.map((o) => (
            <div key={o.vendorId} className="notice">
              <span>
                <strong>{o.vendorName}</strong> · {o.lines.filter((l) => l.lineId).length} line
                {o.lines.filter((l) => l.lineId).length === 1 ? "" : "s"} ·{" "}
                {moneyList(orderSubtotal(o), o.currency)} before tax
                {o.extras.freight > 0 ? `, freight ${moneyList(o.extras.freight, o.currency)}` : ""}
                {o.extras.duty > 0 ? `, duty ${moneyList(o.extras.duty, o.currency)}` : ""}
              </span>
            </div>
          ))}

          {built.unordered.length > 0 ? (
            <div className="notice notice-bad">
              <span>
                <strong>Not on any order:</strong>{" "}
                {built.unordered.map((u) => `${u.desc} — ${u.why}`).join(" ")}
              </span>
            </div>
          ) : null}

          <div className="row-tight">
            <Button
              tone="primary"
              loading={raising}
              disabled={built.orders.length === 0}
              onClick={() => onRaise(built.orders)}
            >
              {built.orders.length === 1
                ? "Raise the purchase order"
                : `Raise ${built.orders.length} purchase orders`}
            </Button>
            <span className="muted">
              They are raised as drafts. Nothing reaches a supplier until you send it.
            </span>
          </div>
        </div>
      ) : (
        <p className="field-hint">
          Award each line to a supplier to raise the orders. One order per supplier — the
          laptops from one and the licences from another is perfectly normal.
        </p>
      )}
    </Card>
  );
}

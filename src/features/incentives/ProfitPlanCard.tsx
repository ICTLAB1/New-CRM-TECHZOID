import { Card, Chip, StatTile, SummaryBar } from "../../components/primitives";
import { inr, inrList, inrShort } from "../../domain/currency/format";
import {
  JUSTIFICATION_MULTIPLE, MIN_MARGIN_PERCENT, PLAN_FROM, PLAN_TO, PROFIT_SLABS,
  monthFigures, runPlan, type MonthResult,
} from "../../domain/incentives/profitPlan";
import type { SalesDocument } from "../../domain/documents/create";

/**
 * The incentive plan of 26 November 2026, for one person.
 *
 * EVERY MONTH FROM THE START OF THE PLAN, not only this one — the plan
 * carries an unrecovered salary justification forward, so this month's
 * payout cannot be read without the months behind it. Showing December in
 * isolation would show a figure nobody could check.
 *
 * The arithmetic is all in domain/incentives/profitPlan. This file decides
 * nothing about money; it only draws what that returns, including the
 * sentence it writes about why a month paid what it paid.
 */

/** The months the circular covers, oldest first: 2026-12 … 2027-03. */
function planMonths(): string[] {
  const out: string[] = [];
  const [y0, m0] = PLAN_FROM.slice(0, 7).split("-").map(Number) as [number, number];
  const last = PLAN_TO.slice(0, 7);
  let y = y0;
  let m = m0;
  for (let i = 0; i < 60; i += 1) {
    const key = `${y}-${String(m).padStart(2, "0")}`;
    out.push(key);
    if (key >= last) break;
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return out;
}

export function ProfitPlanCard({
  invoices, ownerId, personName, salary, sellerState, today = new Date(),
}: {
  invoices: readonly SalesDocument[];
  ownerId: string;
  personName: string;
  /** From Settings → Incentives. 0 or absent means nobody has filled it in. */
  salary: number;
  sellerState: string;
  today?: Date;
}) {
  const months = planMonths();
  const thisMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;

  const results = runPlan(
    months.map((month) => {
      const figures = monthFigures(invoices, ownerId, month, sellerState);
      return { month, profit: figures.profit, revenue: figures.revenue, salary };
    }),
  );
  const uncosted = months.reduce(
    (n, month) => n + monthFigures(invoices, ownerId, month, sellerState).uncosted, 0,
  );

  /* The months that have actually happened. A plan running to March shows
     January onwards as blank rows, and a blank row is not a zero month —
     so the totals only count what is behind us. */
  const done = results.filter((r) => r.month <= thisMonth);
  const earned = done.reduce((a, r) => a + r.payout, 0);
  const current = done.at(-1);
  const owing = current?.carryOut ?? 0;

  return (
    <Card
      title="Sales Incentive Plan — circular of 26 Nov 2026"
      actions={
        <span className="row-tight">
          <Chip tone="neutral" dot={false}>{PLAN_FROM} to {PLAN_TO}</Chip>
          <span className="value-lg mono">{inr(earned)}</span>
        </span>
      }
    >
      {salary > 0 ? null : (
        <div className="notice notice-warn" style={{ marginTop: 0, marginBottom: 14 }}>
          <span>
            <strong>No monthly salary on file for {personName}.</strong>{" "}
            This plan is worked out in multiples of salary, so nothing can be calculated until
            an admin fills it in under Settings → Incentives.
          </span>
        </div>
      )}

      <SummaryBar columns={4}>
        <StatTile
          label="Earned so far"
          value={inrShort(earned)}
          tone={earned > 0 ? "good" : undefined}
          meta={`${done.length} month${done.length === 1 ? "" : "s"} of the plan so far`}
        />
        <StatTile
          label="Monthly salary"
          value={salary > 0 ? inrShort(salary) : "—"}
          meta={salary > 0 ? `Pays from ${inrList(salary * JUSTIFICATION_MULTIPLE)} of profit` : "Not set"}
        />
        <StatTile
          label="This month's profit"
          value={current ? inrShort(current.profit) : "—"}
          meta={current?.marginPercent !== null && current?.marginPercent !== undefined
            ? `${current.marginPercent.toFixed(1)}% margin`
            : "Nothing settled yet"}
          tone={current && current.revenue > 0 && !current.marginMet ? "bad" : undefined}
        />
        <StatTile
          label="Still to justify"
          value={owing > 0 ? inrShort(owing) : "—"}
          tone={owing > 0 ? "warn" : "good"}
          meta={owing > 0 ? "Carried into next month" : "Nothing outstanding"}
        />
      </SummaryBar>

      <div className="table-wrap" style={{ marginTop: 16 }}>
        <table className="table">
          <thead>
            <tr>
              <th>Month</th>
              <th className="num">Profit</th>
              <th className="num">Margin</th>
              <th className="num">Brought forward</th>
              <th className="num">Eligible</th>
              <th>Slab</th>
              <th className="num">Pays</th>
              <th className="num">Carried on</th>
            </tr>
          </thead>
          <tbody>
            {results.map((r) => <MonthRow key={r.month} r={r} future={r.month > thisMonth} />)}
          </tbody>
        </table>
      </div>

      {uncosted > 0 ? (
        <div className="notice notice-warn" style={{ marginTop: 14 }}>
          <span>
            {/* AN UNCOSTED LINE IS UNKNOWN, NOT FREE. Counting it as pure
                profit would be a 100% margin and a very large payout. */}
            <strong>{uncosted} settled invoice{uncosted === 1 ? "" : "s"} carried no cost on any line</strong>,
            so {uncosted === 1 ? "it is" : "they are"} left out of the profit above rather than counted
            as all profit. Costing those lines is what brings {uncosted === 1 ? "it" : "them"} in.
          </span>
        </div>
      ) : null}

      <details style={{ marginTop: 14 }}>
        <summary className="field-hint">What the plan says</summary>
        <div className="table-wrap" style={{ marginTop: 10 }}>
          <table className="table">
            <thead><tr><th>Monthly profit achievement</th><th className="num">Incentive rate</th></tr></thead>
            <tbody>
              {PROFIT_SLABS.map((s) => (
                <tr key={s.label}>
                  <td>{s.label}</td>
                  <td className="num strong">{s.rate === 0 ? "Nil" : `${s.rate}%`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="field-hint">
          Worked out on profit before tax, from invoices settled in full, in the month the
          last payment arrived. A month whose blended margin is under {MIN_MARGIN_PERCENT}% pays
          nothing. Profit short of {JUSTIFICATION_MULTIPLE}× salary is carried forward and comes
          off the next month before anything is payable.
        </p>
      </details>
    </Card>
  );
}

function MonthRow({ r, future }: { r: MonthResult; future: boolean }) {
  if (future) {
    return (
      <tr>
        <td data-head className="muted">{monthLabel(r.month)}</td>
        <td colSpan={7} className="muted">Not yet</td>
      </tr>
    );
  }
  return (
    <tr>
      <td data-head className="strong">{monthLabel(r.month)}</td>
      <td data-label="Profit" className="num">{r.profit > 0 ? inrList(r.profit) : "—"}</td>
      <td data-label="Margin" className="num">
        {r.marginPercent === null
          ? "—"
          : <Chip tone={r.marginMet ? "good" : "bad"}>{r.marginPercent.toFixed(1)}%</Chip>}
      </td>
      <td data-label="Brought forward" className="num muted">{r.carryIn > 0 ? inrList(r.carryIn) : "—"}</td>
      <td data-label="Eligible" className="num">{r.eligible > 0 ? inrList(r.eligible) : "—"}</td>
      <td data-label="Slab">
        {r.salary > 0 && r.eligible > 0
          ? <Chip tone={r.slab.rate > 0 ? "accent" : "neutral"}>{r.multiple.toFixed(2)}× · {r.slab.rate === 0 ? "Nil" : `${r.slab.rate}%`}</Chip>
          : "—"}
      </td>
      {/* THE SENTENCE THE RULE WROTE, not one this file guessed at. */}
      <td data-label="Pays" className="num strong" title={r.why}>{r.payout > 0 ? inr(r.payout) : "—"}</td>
      <td data-label="Carried on" className="num">{r.carryOut > 0 ? inrList(r.carryOut) : "—"}</td>
    </tr>
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthLabel = (key: string): string => {
  const [y, m] = key.split("-").map(Number) as [number, number];
  return `${MONTHS[m - 1] ?? key} ${y}`;
};

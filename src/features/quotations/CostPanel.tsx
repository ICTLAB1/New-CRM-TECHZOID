import { useEffect, useState } from "react";
import { Card, Input } from "../../components/primitives";
import { moneyList } from "../../domain/currency/format";
import { documentMargin } from "../../domain/margin/margin";
import { indexCosts, mismatchedCurrencies, withCosts, type LineCost } from "../../domain/margin/costs";
import { loadLineCosts, setLineCost, type CostDocType } from "../../data/lineCosts";
import type { LineItem } from "../../domain/tax/types";

/**
 * What this deal cost us, and what it made. Admin only.
 *
 * ASKED FOR: "Only admin can enter the cost per item before GST. And only
 * admin can see the profit or cost, no one else can see the actual profit
 * made on a deal."
 *
 * TWO REASONS THIS IS A PANEL OF ITS OWN rather than a column in the line
 * table. The first is that the line table is the thing people turn their
 * laptop round to show a colleague, and a profit column sitting in it is
 * one shoulder away from being read by somebody it is being kept from.
 * The second is that cost is not part of the document — it lives in its
 * own table now, is saved on its own, and belongs to a different set of
 * eyes. A thing that is stored separately and seen separately should look
 * separate.
 *
 * NOTHING RENDERS FOR A NON-ADMIN — not a locked box, not a row of
 * asterisks. A greyed-out "profit hidden" panel tells everybody there is a
 * figure here worth wanting, which is a worse screen than one that simply
 * does not mention it.
 *
 * The hiding itself is NOT done here. The database refuses to serve a
 * non-Admin a single cost row (supabase/086_line_costs.sql, proved in
 * supabase/proofs/086_line_costs_proof.sql, as the salesperson who owns
 * the document). This component's role check only keeps a useless empty
 * panel off their screen. If this check were deleted tomorrow, a
 * salesperson would see an empty panel — not a profit figure.
 */

interface Props {
  docType: CostDocType;
  docId: string;
  items: readonly LineItem[];
  currency: string;
  /** The signed-in person's role. Anything but "Admin" renders nothing. */
  role: string | undefined;
}

export function CostPanel({ docType, docId, items, currency, role }: Props) {
  const [costs, setCosts] = useState<LineCost[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  /* What is in the boxes, which is not the same as what is stored: a
     half-typed "12" must not be saved as twelve and must not be thrown
     away while somebody is still typing the rest of it. */
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<Record<string, boolean>>({});
  const [problem, setProblem] = useState("");

  const isAdmin = role === "Admin";

  useEffect(() => {
    if (!isAdmin || !docId) return;
    let live = true;
    setState("loading");
    loadLineCosts(docType, docId)
      .then((got) => {
        if (!live) return;
        setCosts(got);
        setDraft(Object.fromEntries(got.map((c) => [c.lineId, String(c.unitCost)])));
        setState("ready");
      })
      .catch(() => { if (live) setState("failed"); });
    return () => { live = false; };
  }, [isAdmin, docType, docId]);

  if (!isAdmin) return null;

  const index = indexCosts(costs);
  const costed = withCosts(items as LineItem[], index, currency);
  const margin = documentMargin(costed);
  const strandedCurrencies = mismatchedCurrencies(items as LineItem[], index, currency);

  const commit = async (lineId: string, raw: string) => {
    const trimmed = raw.trim();
    /* A BLANK CLEARS IT, and does not store a zero. Zero is a price — a
       line that genuinely cost nothing — and it is a different claim from
       a line nobody has costed. The margin refuses to average the second
       one in as free, which it could not do if they looked alike. */
    const value = trimmed === "" ? null : Number(trimmed);
    if (value !== null && (!Number.isFinite(value) || value < 0)) {
      setProblem("A cost has to be a number, and not a negative one.");
      return;
    }
    setProblem("");
    setSaving((s) => ({ ...s, [lineId]: true }));
    try {
      await setLineCost(docType, docId, lineId, value, currency);
      setCosts((prev) => {
        const rest = prev.filter((c) => c.lineId !== lineId);
        return value === null ? rest : [...rest, { lineId, unitCost: value, currency }];
      });
    } catch (err) {
      setProblem(err instanceof Error ? err.message : "That cost could not be saved.");
    } finally {
      setSaving((s) => ({ ...s, [lineId]: false }));
    }
  };

  return (
    <Card
      title="Cost and profit"
      actions={<span className="field-hint">Admin only · never shown to anyone else</span>}
    >
      {state === "failed" ? (
        <div className="notice notice-warn">
          <span>The costs on this document could not be read. The profit below is not complete.</span>
        </div>
      ) : null}

      <table className="lines-table">
        <thead>
          <tr>
            <th style={{ minWidth: 220 }}>Item</th>
            <th style={{ width: 90 }}>Qty</th>
            <th style={{ width: 140 }}>Cost each, before tax</th>
            <th style={{ width: 130 }}>Profit on the line</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => {
            const line = costed.find((c) => c.id === item.id);
            const hasCost = line?.cost !== undefined;
            const qty = Number(item.qty) || 0;
            const revenue = qty * (Number(item.rate) || 0) * (1 - (Number(item.disc) || 0) / 100);
            const profit = hasCost ? revenue - Number(line?.cost) * qty : null;
            return (
              <tr key={item.id}>
                <td>{item.desc || <span className="field-hint">Untitled line</span>}</td>
                <td>{item.qty ?? ""}</td>
                <td>
                  <Input
                    inputMode="decimal"
                    aria-label={`Cost each for ${item.desc || "this line"}`}
                    value={draft[item.id] ?? ""}
                    disabled={!!saving[item.id]}
                    onChange={(e) => setDraft((d) => ({ ...d, [item.id]: e.target.value }))}
                    onBlur={(e) => void commit(item.id, e.target.value)}
                  />
                </td>
                <td style={profit !== null && profit < 0 ? { color: "var(--bad)" } : undefined}>
                  {profit === null
                    ? <span className="field-hint">not costed</span>
                    : moneyList(profit, currency)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {problem ? <div className="field-msg">{problem}</div> : null}

      {strandedCurrencies.length ? (
        <div className="notice notice-warn">
          <span>
            {/* "this {currency} document", never "a {currency} document": whether a
                currency code takes a or an depends on how it is said — an AED, a
                USD, an INR — and no rule about vowels gets that right. "this"
                is correct in front of every code there is. */}
            {strandedCurrencies.join(" and ")} cost{strandedCurrencies.length > 1 ? "s were" : " was"} entered
            on this {currency} document, so {strandedCurrencies.length > 1 ? "they are" : "it is"} left out of the
            profit below. Re-enter in {currency} to include {strandedCurrencies.length > 1 ? "them" : "it"}.
          </span>
        </div>
      ) : null}

      <div className="stack-tight" style={{ marginTop: 12 }}>
        <strong style={{ display: "block" }}>
          {/* A NEGATIVE PROFIT IS A LOSS, and saying "−₹2,650 profit" makes the
              reader do the arithmetic of a minus sign to find that out. The
              word carries it; the sign is then redundant, so the amount is
              printed without one. */}
          {margin.known
            ? <>
              {moneyList(Math.abs(margin.amount), currency)} {margin.amount < 0 ? "loss" : "profit"}
              {margin.percent !== null ? ` (${Math.abs(margin.percent).toFixed(1)}%)` : ""}
            </>
            : "No profit figure yet — nothing on this document has been costed."}
        </strong>
        {/* WHAT THE FIGURE DOES NOT COVER. A percentage that quietly treats
            uncosted lines as pure profit is worse than no percentage. */}
        {margin.known && margin.costedLines < margin.totalLines ? (
          <div className="field-hint">
            Counting {margin.costedLines} of {margin.totalLines} lines. The rest have no cost entered,
            so they are left out rather than treated as free.
          </div>
        ) : null}
        {margin.anyBelowCost ? (
          <div className="field-msg">At least one line is priced below what it cost.</div>
        ) : null}
      </div>
    </Card>
  );
}

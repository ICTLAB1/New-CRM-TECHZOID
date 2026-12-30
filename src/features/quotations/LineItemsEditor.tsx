import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import { Button, Chip, Input, Textarea } from "../../components/primitives";
import { layoutSpring, listRow } from "../../components/motion";
import type { LineItem } from "../../domain/tax/types";
import type { ComputedRow } from "../../domain/tax/types";
import { fmtMoneyCellPdf } from "../../domain/currency/format";
import { ProductSuggest } from "./ProductSuggest";
import type { ProductSuggestion } from "../../domain/catalog/suggest";

/**
 * The line items.
 *
 * Every field the document can print is editable here: description and the
 * sub-description beneath it, brand, SKU, HSN/SAC, quantity, unit, rate,
 * discount percentage and tax rate. The document's Discount column shows the
 * resulting AMOUNT — the percentage is what a salesperson negotiates, the
 * amount is what a customer reads.
 *
 * The description is a field you can type anything into AND the way into
 * both product lists: what matches drops down under it, and taking one
 * fills the rest of the row in — see ProductSuggest. The two buttons at
 * the foot still open the lists in full, for browsing.
 */
export interface LineItemsEditorProps {
  items: LineItem[];
  rows: ComputedRow[];
  currency: string;
  showTax: boolean;
  onChange: (items: LineItem[]) => void;
  onPickFromCatalog: () => void;
  /** Absent where there is no price book to pick from — a purchase order,
   *  or a workspace with no company context. */
  onPickFromPriceBook?: () => void;
  /** Products matching what is being typed into a description. Absent
   *  leaves the description a plain field, which is what it was. */
  suggest?: (query: string) => Promise<ProductSuggestion[]>;
  /** Fills the line in from a chosen suggestion. The editor above does it,
   *  not this component: taking a price book row also sets the month the
   *  whole document is priced from. */
  onPickSuggestion?: (itemId: string, suggestion: ProductSuggestion) => void;
}

export function LineItemsEditor({
  items, rows, currency, showTax, onChange,
  onPickFromCatalog, onPickFromPriceBook, suggest, onPickSuggestion,
}: LineItemsEditorProps) {
  const set = (id: string, key: keyof LineItem, value: string) =>
    onChange(items.map((it) => (it.id === id ? { ...it, [key]: value } : it)));

  /* Typing in the specification box makes it yours: the flag that let a
     chosen product fill it comes off, so the next product chosen on this
     line adds its features BELOW nothing and replaces nothing. */
  const setSpecs = (id: string, value: string) =>
    onChange(items.map((it) => (
      it.id === id ? { ...it, subDesc: value, specsAuto: undefined, specsAi: undefined } : it)));

  const remove = (id: string) => onChange(items.filter((it) => it.id !== id));

  const move = (index: number, delta: number) => {
    const next = [...items];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    const [row] = next.splice(index, 1);
    next.splice(target, 0, row as LineItem);
    onChange(next);
  };

  const add = () =>
    onChange([
      ...items,
      { id: Math.random().toString(36).slice(2, 10), desc: "", subDesc: "", brand: "", sku: "", hsn: "", qty: 1, unit: "Nos", rate: "", disc: 0, gst: items.at(-1)?.gst ?? 18 },
    ]);

  return (
    <div className="stack">
      {/* ONE LAYOUT GROUP for the whole list, so a row moved with the arrows
          travels to its new place and the rows it displaced slide around it
          — rather than the three of them repainting in their new order and
          leaving the eye to work out what moved. The same group carries the
          rows below an added or removed line into the gap. */}
      <LayoutGroup>
      <AnimatePresence initial={false}>
      {items.map((item, i) => {
        const row = rows[i];
        return (
          <motion.div
            className="card card-pad"
            key={item.id}
            layout
            layoutId={"line-" + item.id}
            transition={layoutSpring}
            variants={listRow}
            initial="initial"
            animate="animate"
            exit="exit"
            style={{ background: "var(--surface-2)" }}
          >
            <div className="spread" style={{ marginBottom: "var(--gap-tight)" }}>
              <span className="eyebrow">Item {i + 1}</span>
              <span className="row-tight">
                <Button size="sm" tone="quiet" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up">↑</Button>
                <Button size="sm" tone="quiet" onClick={() => move(i, 1)} disabled={i === items.length - 1} aria-label="Move down">↓</Button>
                <Button size="sm" tone="danger" onClick={() => remove(item.id)} disabled={items.length === 1}>Remove</Button>
              </span>
            </div>

            <div className="stack">
              {suggest && onPickSuggestion ? (
                <ProductSuggest
                  value={String(item.desc ?? "")}
                  onChange={(v) => set(item.id, "desc", v)}
                  onPick={(s) => onPickSuggestion(item.id, s)}
                  suggest={suggest}
                  currency={currency}
                  placeholder="Product or service description"
                />
              ) : (
                <Input value={String(item.desc ?? "")} onChange={(e) => set(item.id, "desc", e.target.value)} placeholder="Product or service description" />
              )}
              {/* Multi-line: the design's description cell runs to five or six
                  lines of specification, and a single-line input silently
                  joined them into one. */}
              {/* Three rows, not two. A licensing specification runs to
                  five or six lines, and at two rows the box was always
                  scrolled to the middle of its own text — which is what
                  made it look, in the report, like it was overlapping the
                  description above it. */}
              <Textarea
                rows={3}
                value={String(item.subDesc ?? "")}
                onChange={(e) => setSpecs(item.id, e.target.value)}
                placeholder="Specification, term, seat count — one per line, printed beneath the description"
              />
              {/* SAID IN AS MANY WORDS, because this prints on a document
                  a customer reads and acts on. The notice goes the moment
                  somebody types in that box — which is the only evidence
                  this screen has that a person has actually read it. */}
              {item.specsAi ? (
                <div className="row-tight wrap field-hint">
                  <Chip tone="warn">Drafted by the assistant</Chip>
                  <span>Check it before you send — it prints under the product on the document.</span>
                </div>
              ) : null}

              <div className="grid grid-3">
                <label className="label">Brand
                  <Input value={String(item.brand ?? "")} onChange={(e) => set(item.id, "brand", e.target.value)} />
                </label>
                {/* Takes the whole row once the pane is narrow — see
                    .field-wide. A part number read half-way is worse than
                    one not shown: it is what gets quoted to the
                    distributor. */}
                <label className="label field-wide">Part / SKU
                  <Input value={String(item.sku ?? "")} onChange={(e) => set(item.id, "sku", e.target.value)} />
                </label>
                <label className="label">HSN / SAC
                  <Input value={String(item.hsn ?? "")} onChange={(e) => set(item.id, "hsn", e.target.value)} />
                </label>
              </div>

              <div className="grid grid-5">
                <label className="label">Qty
                  <Input numeric value={String(item.qty ?? "")} onChange={(e) => set(item.id, "qty", e.target.value)} />
                </label>
                <label className="label">Unit
                  <Input value={String(item.unit ?? "")} onChange={(e) => set(item.id, "unit", e.target.value)} />
                </label>
                {/* The currency is named here because this is where the
                    number is typed. It used to say only "Rate", on the one
                    tab that showed no currency anywhere — so a rate entered
                    against a dirham quotation looked exactly like a rupee
                    one. */}
                <label className="label">Rate ({currency})
                  <Input numeric value={String(item.rate ?? "")} onChange={(e) => set(item.id, "rate", e.target.value)} />
                </label>
                <label className="label">Disc %
                  <Input numeric value={String(item.disc ?? "")} onChange={(e) => set(item.id, "disc", e.target.value)} />
                </label>
                <label className="label" style={{ opacity: showTax ? 1 : 0.5 }}>Tax %
                  <Input numeric value={String(item.gst ?? "")} onChange={(e) => set(item.id, "gst", e.target.value)} disabled={!showTax} />
                </label>
              </div>

              {row ? (
                <div className="row-tight wrap field-hint" style={{ justifyContent: "flex-end" }}>
                  <span>Gross {fmtMoneyCellPdf(row.gross, currency)}</span>
                  <span>· Discount {fmtMoneyCellPdf(row.discAmt, currency)}</span>
                  <span>· Taxable <strong>{fmtMoneyCellPdf(row.taxable, currency)}</strong></span>
                  {showTax ? <span>· Tax {fmtMoneyCellPdf(row.tax, currency)}</span> : null}
                </div>
              ) : null}
            </div>
          </motion.div>
        );
      })}
      </AnimatePresence>
      </LayoutGroup>

      <div className="row-tight">
        <Button tone="default" onClick={add}>Add a line</Button>
        <Button tone="default" onClick={onPickFromCatalog}>Add from catalog</Button>
        {onPickFromPriceBook ? (
          <Button tone="default" onClick={onPickFromPriceBook}>Add from price book</Button>
        ) : null}
      </div>

      {!showTax ? (
        <div className="field-hint">
          This document is tax exempt, so every line is taxed at zero regardless of the rate above.
        </div>
      ) : null}
    </div>
  );
}

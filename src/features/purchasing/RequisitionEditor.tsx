import { useMemo, useState } from "react";
import { Button, Card, Chip, Field, Input, Textarea } from "../../components/primitives";
import { lineLabel, requisitionNotice } from "../../domain/purchasing/requisitionNotice";
import { planSend } from "../../domain/purchasing/requisitionNotice";
import { suggestVendors, vendorLabel, type Vendor } from "../../domain/purchasing/vendor";
import type { Requisition, RequisitionLine } from "../../domain/purchasing/requisition";
import { initialsOf, toneOf } from "../../domain/customers/avatar";

/**
 * Raising a requirement and choosing who to ask.
 *
 * ── THE PREVIEW IS THE REAL MESSAGE ──────────────────────────────────
 *
 * It is composed by the same rule the server sends with — see
 * netlify/lib/requisitionNotice.mjs and the test that pins the two
 * together character for character. Only the link differs, because the
 * link is a secret minted at send time and a browser is never given it.
 * A preview built by a second, friendlier renderer is a preview that
 * lies.
 *
 * ── THE SUGGESTION IS NEVER A FILTER ─────────────────────────────────
 *
 * suggestVendors puts the suppliers who carry these brands first and
 * returns everybody. A buyer who wants to ask somebody unexpected must
 * always be able to — that is how a new supplier gets its first order.
 */

const uid = (p: string): string => `${p}-${Math.random().toString(36).slice(2, 10)}`;

export function RequisitionEditor({
  req, vendors, companyName, buyer, chosen, onChange, onChoose, saving, onSave, onSend,
}: {
  req: Requisition;
  vendors: readonly Vendor[];
  companyName: string;
  buyer: { name?: string; phone?: string };
  chosen: ReadonlySet<string>;
  onChange: (next: Requisition) => void;
  onChoose: (next: Set<string>) => void;
  saving: boolean;
  onSave: () => void;
  onSend: () => void;
}) {
  const [showPreview, setShowPreview] = useState(false);

  const set = <K extends keyof Requisition>(key: K, value: Requisition[K]) =>
    onChange({ ...req, [key]: value });

  const setLine = (id: string, patch: Partial<RequisitionLine>) =>
    onChange({ ...req, lines: (req.lines ?? []).map((l) => (l.id === id ? { ...l, ...patch } : l)) });

  const addLine = () =>
    onChange({ ...req, lines: [...(req.lines ?? []), { id: uid("rl"), desc: "", qty: 1 }] });

  const removeLine = (id: string) =>
    onChange({ ...req, lines: (req.lines ?? []).filter((l) => l.id !== id) });

  /* The brands on the lines, which is what decides who is suggested. */
  const brands = useMemo(
    () => [...new Set((req.lines ?? []).map((l) => String(l.brand ?? "").trim()).filter(Boolean))],
    [req.lines],
  );
  const suggested = useMemo(() => suggestVendors(vendors, brands), [vendors, brands]);
  /* Suppliers who cannot be asked at all are listed apart rather than
     hidden: somebody has to go and put an address on the record, and
     they cannot do that if the supplier is invisible. */
  const unreachable = useMemo(
    () => vendors.filter((v) => v.active !== false && !suggested.some((s) => s.id === v.id)),
    [vendors, suggested],
  );

  const lines = req.lines ?? [];
  const ready = lines.some((l) => String(l.desc ?? "").trim()) && chosen.size > 0;
  const plan = useMemo(
    () => planSend(vendors.filter((v) => chosen.has(v.id)).map((v) => ({ id: v.id, name: v.name, contacts: v.contacts }))),
    [vendors, chosen],
  );

  /* The message, as it will go — with the link standing in, because the
     real one is minted at send time and never reaches a browser. */
  const preview = useMemo(() => requisitionNotice({
    req,
    companyName,
    buyerName: buyer.name,
    buyerPhone: buyer.phone,
    link: "https://…  (each supplier gets their own link)",
    vendorName: plan.reachable[0]?.vendorName,
  }), [req, companyName, buyer, plan]);

  const toggle = (id: string) => {
    const next = new Set(chosen);
    if (next.has(id)) next.delete(id); else next.add(id);
    onChoose(next);
  };

  return (
    <div className="stack">
      <Card title="What we need to buy">
        <div className="grid grid-2">
          <Field label="Reply by" hint="Printed on the request. A late answer is still taken, and marked late.">
            <Input type="date" value={req.closesAt ?? ""} onChange={(e) => set("closesAt", e.target.value)} />
          </Field>
          <Field label="Deliver to" hint="Where the goods would go, if they ask.">
            <Input value={req.deliverTo ?? ""} onChange={(e) => set("deliverTo", e.target.value)} />
          </Field>
        </div>

        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr><th>What</th><th>Part number</th><th>Brand</th><th className="num">Qty</th><th>Unit</th><th /></tr>
            </thead>
            <tbody>
              {lines.length === 0 ? (
                <tr><td colSpan={6} className="muted">Nothing on it yet.</td></tr>
              ) : lines.map((l) => (
                <tr key={l.id}>
                  <td data-head>
                    <Input
                      aria-label="What is needed"
                      value={l.desc ?? ""}
                      onChange={(e) => setLine(l.id, { desc: e.target.value })}
                      placeholder="HP EliteBook 840 G11"
                    />
                  </td>
                  <td data-label="Part number">
                    <Input aria-label="Part number" value={l.sku ?? ""} onChange={(e) => setLine(l.id, { sku: e.target.value })} />
                  </td>
                  <td data-label="Brand">
                    <Input
                      aria-label="Brand"
                      value={l.brand ?? ""}
                      onChange={(e) => setLine(l.id, { brand: e.target.value })}
                      placeholder="HP"
                    />
                  </td>
                  <td data-label="Qty" className="num">
                    <Input
                      aria-label="Quantity"
                      inputMode="numeric"
                      style={{ maxWidth: 90, textAlign: "right" }}
                      value={String(l.qty ?? "")}
                      onChange={(e) => setLine(l.id, { qty: e.target.value })}
                    />
                  </td>
                  <td data-label="Unit">
                    <Input aria-label="Unit" style={{ maxWidth: 90 }} value={l.unit ?? ""} onChange={(e) => setLine(l.id, { unit: e.target.value })} />
                  </td>
                  <td data-actions>
                    <Button size="sm" tone="quiet" onClick={() => removeLine(l.id)}>Remove</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Button size="sm" tone="default" onClick={addLine}>Add a line</Button>

        <div className="grid grid-2" style={{ marginTop: 14 }}>
          <Field label="What the supplier should know" hint="Goes out to every supplier. Never the customer's name.">
            <Textarea rows={2} value={req.notes ?? ""} onChange={(e) => set("notes", e.target.value)} />
          </Field>
          {/* INTERNAL, AND SAID SO ON THE LABEL. requisitionForVendor
              strips it, but the person typing has to know that before
              they type, not after. */}
          <Field label="Your own notes" hint="Never sent. For you and the team only.">
            <Textarea rows={2} value={req.privateNotes ?? ""} onChange={(e) => set("privateNotes", e.target.value)} />
          </Field>
        </div>
      </Card>

      <Card
        title="Who to ask"
        actions={<Chip tone={chosen.size ? "good" : "neutral"}>{chosen.size} chosen</Chip>}
      >
        {brands.length > 0 ? (
          <p className="field-hint" style={{ marginTop: 0 }}>
            Suppliers who carry {brands.join(", ")} are first. Ask anybody you like — the brands
            suggest, they do not restrict.
          </p>
        ) : null}

        {suggested.length === 0 ? (
          <p className="muted">
            No supplier can be asked yet. A supplier needs an email address or a phone number on
            one of its people — Buy → Suppliers.
          </p>
        ) : (
          <div className="card-grid">
            {suggested.map((v) => {
              const on = chosen.has(v.id);
              return (
                <button
                  key={v.id}
                  type="button"
                  className={on ? "mini-card is-selected" : "mini-card"}
                  aria-pressed={on}
                  onClick={() => toggle(v.id)}
                >
                  <span className="cell-id">
                    <span className="obj-tile obj-tile-md" data-obj={toneOf(vendorLabel(v))} aria-hidden>
                      {initialsOf(vendorLabel(v))}
                    </span>
                    <span className="id-words">
                      <span className="mini-card-name">{vendorLabel(v)}</span>
                      {(v.brands ?? []).length ? <span className="id-sub">{(v.brands ?? []).join(", ")}</span> : null}
                    </span>
                  </span>
                  <span className="mini-card-foot">
                    <Chip tone={on ? "good" : "neutral"}>{on ? "Will be asked" : "Not asked"}</Chip>
                    <span className="muted">{v.paymentTerms || ""}</span>
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {unreachable.length > 0 ? (
          <p className="field-hint">
            {unreachable.length} supplier{unreachable.length === 1 ? "" : "s"} cannot be asked —
            nobody on the record has an email or a phone:{" "}
            {unreachable.map(vendorLabel).join(", ")}.
          </p>
        ) : null}

        {plan.unreachable.length > 0 ? (
          <p className="field-hint">
            Chosen but unreachable: {plan.unreachable.join(", ")}. They will be reported, not skipped quietly.
          </p>
        ) : null}
      </Card>

      <Card
        title="What they will receive"
        actions={
          <Button size="sm" tone="quiet" onClick={() => setShowPreview((s) => !s)}>
            {showPreview ? "Hide" : "Show"} the message
          </Button>
        }
      >
        <p className="field-hint" style={{ marginTop: 0 }}>
          {lines.length === 0
            ? "Add a line and the message writes itself."
            : <>Each supplier gets their own link. Nobody is told who else was asked, and the
              customer's name never travels.</>}
        </p>
        {showPreview && lines.length > 0 ? (
          <>
            <Field label="Subject"><Input readOnly value={preview.subject} /></Field>
            <Field label="Email"><Textarea readOnly rows={14} value={preview.body} /></Field>
            <Field label="WhatsApp" hint="Shorter, because it is read on a phone.">
              <Textarea readOnly rows={10} value={preview.whatsapp} />
            </Field>
          </>
        ) : null}

        <div className="row-tight" style={{ marginTop: 14 }}>
          <Button tone="default" loading={saving} onClick={onSave}>Save as a draft</Button>
          <Button
            tone="primary"
            loading={saving}
            disabled={!ready}
            title={ready ? undefined : "Add at least one line and choose a supplier."}
            onClick={onSend}
          >
            {/* AN ELLIPSIS READ AS A LOADING STATE. With nobody chosen
                the button is disabled anyway, so its words are the only
                thing saying what is missing — and "Send to … suppliers"
                said nothing. */}
            {chosen.size === 0
              ? "Choose who to ask"
              : `Send to ${chosen.size} supplier${chosen.size === 1 ? "" : "s"}`}
          </Button>
          {lines.length > 0 ? (
            <span className="field-hint">
              {lines.length} line{lines.length === 1 ? "" : "s"}: {lines.slice(0, 2).map(lineLabel).join("; ")}
              {lines.length > 2 ? ` and ${lines.length - 2} more` : ""}
            </span>
          ) : null}
        </div>
      </Card>
    </div>
  );
}

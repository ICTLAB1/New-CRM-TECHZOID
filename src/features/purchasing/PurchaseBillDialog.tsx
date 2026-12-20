import { useMemo, useRef, useState } from "react";
import { FileUp } from "lucide-react";

import { Modal } from "../../components/Modal";
import { Button, Field, Input, Select, Textarea } from "../../components/primitives";
import { useToast } from "../../components/Toast";
import { moneyList } from "../../domain/currency/format";
import { checkFile } from "../../domain/attachments/files";
import { attachmentsAvailable, uploadAttachment } from "../../data/attachments";
import { blankPurchaseBill, savePurchaseBill } from "../../data/purchaseBills";
import {
  billProblem, billWarning, computedTotal, taxShape, type PurchaseBill,
} from "../../domain/purchasing/purchaseBill";

/**
 * The vendor's invoice, filed against the purchase order it answers.
 *
 * ── ASKED FOR ────────────────────────────────────────────────────────
 *
 * "उस परचेज ऑर्डर के अगेंस्ट जो भी इनवॉइस आएगा वो हमें अपलोड करना है परचेज
 * सेक्शन में, जिससे वो परचेज अपडेट हो जाए प्लस उसकी PDF अपलोड हो जाए, ताकि
 * मेरा अकाउंटेंट उस PDF को डाउनलोड कर सके और इनवॉइस अपने सिस्टम में एंट्री
 * कर सके."
 *
 * So two things have to come out of this, not one: the FIGURES, which
 * the accountant keys into Tally, and the FILE, which they file. Either
 * without the other leaves them doing the job by hand.
 *
 * ── THE ORDER IS NOT A FIELD HERE ────────────────────────────────────
 *
 * It is handed in. This dialog is only ever opened from a purchase
 * order, which is the business rule made physical: there is no path
 * through this screen that files a bill answering nothing.
 *
 * ── THE BILL IS SAVED BEFORE THE FILE IS ATTACHED ────────────────────
 *
 * Deliberate, and the same order the customer-side upload uses. The bill
 * is what the accountant works from and what the payables total counts;
 * a bill that exists without its file is worth far more than neither. A
 * failed upload is reported and nothing is rolled back — the file can be
 * attached again from the invoice.
 */

const CURRENCIES = ["INR", "USD", "AED", "EUR", "GBP"];

export function PurchaseBillDialog({
  open, order, currentUser, companyId, onClose, onSaved,
}: {
  open: boolean;
  /** The purchase order this invoice answers. Never absent. */
  order: { id: string; number: string; vendorName?: string; vendorGstin?: string; currency?: string };
  currentUser: { id: string; name: string };
  companyId: string | null;
  onClose: () => void;
  onSaved?: (bill: PurchaseBill) => void;
}) {
  const toast = useToast();
  const [b, setB] = useState<PurchaseBill>(() => blankPurchaseBill({
    ownerId: currentUser.id,
    companyId,
    poId: order.id,
    poNumber: order.number,
    vendorName: order.vendorName,
    vendorGstin: order.vendorGstin,
    currency: order.currency,
  }));
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const set = (patch: Partial<PurchaseBill>) => setB((cur) => ({ ...cur, ...patch }));

  /* Typed as text and converted on the way out: a number input that
     rewrites "1800" to 1800 while somebody is still typing "18000" is
     how a tax figure ends up an order of magnitude wrong. */
  const [figures, setFigures] = useState({ taxable: "", cgst: "", sgst: "", igst: "", total: "" });
  const money = (s: string) => {
    const n = Number(String(s).trim());
    return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : 0;
  };
  const current: PurchaseBill = useMemo(() => ({
    ...b,
    taxableValue: money(figures.taxable),
    cgst: money(figures.cgst),
    sgst: money(figures.sgst),
    igst: money(figures.igst),
    total: money(figures.total),
  }), [b, figures]);

  const problem = billProblem(current);
  const warning = billWarning(current);
  const worked = computedTotal(current);

  const pick = (chosen: File | null) => {
    setError(null);
    if (!chosen) { setFile(null); return; }
    const check = checkFile(chosen);
    if (!check.ok) { setError(check.reason ?? "That file can't be attached."); setFile(null); return; }
    setFile(chosen);
  };

  const save = async () => {
    if (problem) { setError(problem); return; }
    setSaving(true);
    setError(null);
    try {
      const saved = await savePurchaseBill(current);

      if (file) {
        try {
          if (!attachmentsAvailable()) throw new Error("this workspace has nowhere to keep files");
          await uploadAttachment({
            file,
            recordType: "purchase_bill",
            recordId: saved.id,
            ownerId: saved.ownerId,
            uploaderId: currentUser.id,
            uploadedBy: currentUser.name,
            kind: "Vendor invoice",
            note: saved.poNumber ? `Against ${saved.poNumber}` : "",
          });
          toast(`${saved.invoiceNo} filed against ${saved.poNumber}, with ${file.name} attached.`, "good");
        } catch (err) {
          /* THE BILL STANDS. Reported, not rolled back: it is what the
             accountant works from, and the file can be attached again. */
          toast(
            `${saved.invoiceNo} filed, but the file could not be attached: ${err instanceof Error ? err.message : String(err)}`,
            "bad",
          );
        }
      } else {
        toast(`${saved.invoiceNo} filed against ${saved.poNumber}. No file attached yet.`, "warn");
      }

      onSaved?.(saved);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  return (
    <Modal
      open
      side
      title="The vendor's invoice"
      description={`Against ${order.number}. The figures go to the accountant; the file is what they file.`}
      unsavedChanges
      onClose={onClose}
      onSubmit={() => void save()}
      footer={
        <>
          <Button tone="quiet" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button tone="primary" loading={saving} onClick={() => void save()}>File this invoice</Button>
        </>
      }
    >
      <div className="stack-wide">
        {error ? <div className="notice notice-bad"><span>{error}</span></div> : null}

        <div className="grid grid-2">
          <Field label="Vendor">
            <Input value={b.vendorName} onChange={(e) => set({ vendorName: e.target.value })}
              placeholder="Redington (India) Limited" />
          </Field>
          <Field label="Vendor GSTIN" hint="Needed for the purchase entry and the 2B match.">
            <Input value={b.vendorGstin} onChange={(e) => set({ vendorGstin: e.target.value.toUpperCase() })}
              placeholder="33AAACR5074P1ZK" />
          </Field>
        </div>

        <div className="grid grid-2">
          <Field label="Their invoice number">
            <Input value={b.invoiceNo} onChange={(e) => set({ invoiceNo: e.target.value })}
              placeholder="RED/26-27/5512" />
          </Field>
          <Field label="Their invoice date">
            <Input type="date" value={b.invoiceDate} onChange={(e) => set({ invoiceDate: e.target.value })} />
          </Field>
        </div>

        {/* THE FIGURES THE ACCOUNTANT KEYS IN. Taxable value and the tax
            heads, so nothing has to be read off the PDF twice. */}
        <div className="stack">
          <span className="eyebrow">What the invoice says</span>
          <div className="grid grid-2">
            <Field label="Taxable value">
              <Input inputMode="decimal" value={figures.taxable}
                onChange={(e) => setFigures({ ...figures, taxable: e.target.value })} placeholder="100000.00" />
            </Field>
            <Field label="Currency">
              <Select value={b.currency} onChange={(e) => set({ currency: e.target.value })}>
                {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </Select>
            </Field>
          </div>
          <div className="grid grid-3">
            <Field label="CGST">
              <Input inputMode="decimal" value={figures.cgst}
                onChange={(e) => setFigures({ ...figures, cgst: e.target.value })} placeholder="0.00" />
            </Field>
            <Field label="SGST">
              <Input inputMode="decimal" value={figures.sgst}
                onChange={(e) => setFigures({ ...figures, sgst: e.target.value })} placeholder="0.00" />
            </Field>
            <Field label="IGST">
              <Input inputMode="decimal" value={figures.igst}
                onChange={(e) => setFigures({ ...figures, igst: e.target.value })} placeholder="18000.00" />
            </Field>
          </div>
          <Field
            label="Invoice total"
            hint={worked > 0 ? `Taxable plus tax comes to ${moneyList(worked, b.currency)} · ${taxShape(current)}` : undefined}
          >
            <Input inputMode="decimal" value={figures.total}
              onChange={(e) => setFigures({ ...figures, total: e.target.value })} placeholder="118000.00" />
          </Field>
          {warning ? <p className="field-msg">{warning}</p> : null}
        </div>

        {/* THE FILE. What the accountant downloads and files. */}
        <Field
          label="The invoice itself"
          hint="PDF or an image. This is the copy your accountant downloads."
        >
          <input
            ref={fileInput}
            type="file"
            accept=".pdf,.png,.jpg,.jpeg,.webp"
            style={{ display: "none" }}
            onChange={(e) => pick(e.target.files?.[0] ?? null)}
          />
          <div className="row-tight">
            <Button tone="quiet" onClick={() => fileInput.current?.click()}>
              <FileUp size={15} /> {file ? "Choose another" : "Choose the file"}
            </Button>
            {file ? <span className="muted">{file.name}</span> : null}
          </div>
        </Field>

        {!file ? (
          <p className="field-msg">
            It can be filed without the file and the file added later — but the accountant cannot
            make the entry until it is there.
          </p>
        ) : null}

        <Field label="Notes" hint="Optional. Anything the accountant should know about this bill.">
          <Textarea rows={2} value={b.notes} onChange={(e) => set({ notes: e.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}

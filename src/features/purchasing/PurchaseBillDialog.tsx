import { useMemo, useRef, useState } from "react";
import { FileUp } from "lucide-react";

import { Modal } from "../../components/Modal";
import { Button, Field, Input, Select, Textarea } from "../../components/primitives";
import { useToast } from "../../components/Toast";
import { moneyList } from "../../domain/currency/format";
import { checkFile } from "../../domain/attachments/files";
import { attachmentsAvailable, uploadAttachment } from "../../data/attachments";
import { blankPurchaseBill, savePurchaseBill } from "../../data/purchaseBills";
import { editProblem, editWarnings, mayEditBill } from "../../domain/purchasing/editBill";
import { scanPurchaseInvoice } from "../../data/paymentTracker";
import { billFromScan } from "../../domain/purchasing/billFromScan";
import { sendBillToAccountant, type BillNoticeApi } from "../../data/billNoticeSend";
import { accountantEmail } from "../../domain/purchasing/billNotice";
import { fileAsBase64 } from "../customers/invoiceMessage";
import { integrations } from "../../integrations";
import { currencyOptions } from "../../domain/currency/currencies";
import {
  billProblem, billWarning, computedTotal, taxShape,
  type BillLine, type PurchaseBill,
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



/** A stored figure as the text box wants it; zero shows as empty. */
const fig = (n: number | undefined) => (Number(n ?? 0) ? String(n) : "");

export function PurchaseBillDialog({
  open, order, bill: filed, currentUser, companyId, settings, api = integrations, onClose, onSaved,
}: {
  open: boolean;
  /**
   * The bill being CORRECTED, when there is one.
   *
   * ASKED FOR: "now do the edit option for filed vendor bills".
   *
   * Absent, this dialog files a new invoice as it always has. Present,
   * it opens that one for correction — the same form deliberately, not
   * a second one: a bill corrected in a hurry is exactly the one that
   * most needs the duplicate check and the tax-shape warning, and two
   * forms would drift apart within a month.
   */
  bill?: PurchaseBill | null;
  /** The purchase order this invoice answers. Never absent. */
  order: {
    id: string; number: string; vendorName?: string; vendorGstin?: string; currency?: string;
    /* The order's own lines, so the supplier's can be checked against
       something rather than typed from scratch. Absent on a caller that
       does not have them, and the bill is then filed without lines —
       which the match reports as unchecked rather than as a pass. */
    items?: { id: string; desc?: string; qty?: number | string; rate?: number | string; gst?: number | string; hsn?: string }[];
  };
  currentUser: { id: string; name: string };
  companyId: string | null;
  /** Read for the accountant's address; the default stands without it. */
  settings?: Record<string, unknown>;
  /** Injected by the tests. The app sends through the real one. */
  api?: BillNoticeApi | null;
  onClose: () => void;
  onSaved?: (bill: PurchaseBill) => void;
}) {
  const toast = useToast();
  const editing = !!filed;
  /* Mounted fresh each time the caller opens it, so the initialisers
     below run against the bill in hand rather than a stale one. */
  const [b, setB] = useState<PurchaseBill>(() => filed ? { ...filed } : blankPurchaseBill({
    ownerId: currentUser.id,
    companyId,
    poId: order.id,
    poNumber: order.number,
    vendorName: order.vendorName,
    vendorGstin: order.vendorGstin,
    currency: order.currency,
  }));
  /**
   * The supplier's own lines, started from the order's.
   *
   * PRE-FILLED SO THEY ARE CORRECTED, NOT TYPED. An accountant who has
   * to key twelve lines to file one bill will not do it, and a line
   * match nobody feeds is a line match that never runs. What is on the
   * order is almost always what was billed; the work is changing the
   * two lines where it was not.
   *
   * ANY OF THEM CAN BE TAKEN OFF. A part shipment is billed for part of
   * the order, and a line left on at full quantity would be read as
   * billing ahead of delivery.
   */
  const [lines, setLines] = useState<BillLine[]>(() =>
    /* CORRECTING A BILL STARTS FROM WHAT WAS FILED, not from the order
       again: the lines already on it are the ones that were checked and
       adjusted, and re-deriving them would throw that work away. */
    filed?.lines?.length ? filed.lines.map((l) => ({ ...l })) :
    (order.items ?? []).map((it, i) => ({
      id: `bl-${i + 1}`,
      itemId: it.id,
      desc: String(it.desc ?? ""),
      qty: it.qty ?? 0,
      rate: it.rate ?? 0,
      gst: it.gst ?? 18,
      hsn: String(it.hsn ?? ""),
    })),
  );
  /* A bill filed without lines stays without them unless somebody adds
     them: an empty list would read as "the supplier billed nothing". */
  const [withLines, setWithLines] = useState(() => (editing ? !!filed?.lines?.length : true));

  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  /* WE are the buyer on a vendor's invoice, so this is how the reader
     knows which of the two parties on the page is the vendor. */
  const ourNames = useMemo(
    () => [String((settings?.["company"] as { name?: string } | undefined)?.name ?? "").trim()]
      .filter(Boolean),
    [settings],
  );
  const [reading, setReading] = useState(false);
  const [scanNotes, setScanNotes] = useState<string[]>([]);

  const set = (patch: Partial<PurchaseBill>) => setB((cur) => ({ ...cur, ...patch }));

  /* Typed as text and converted on the way out: a number input that
     rewrites "1800" to 1800 while somebody is still typing "18000" is
     how a tax figure ends up an order of magnitude wrong. */
  /* Seeded from the filed bill so a correction starts from what is on
     the record. A blank box on an edit form reads as "this invoice has
     no tax", which is a different claim from "nobody typed it yet". */
  const [figures, setFigures] = useState(() => filed ? {
    taxable: fig(filed.taxableValue), cgst: fig(filed.cgst), sgst: fig(filed.sgst),
    igst: fig(filed.igst), total: fig(filed.total),
  } : { taxable: "", cgst: "", sgst: "", igst: "", total: "" });
  const money = (s: string) => {
    const n = Number(String(s).trim());
    return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : 0;
  };
  const current: PurchaseBill = useMemo(() => ({
    ...b,
    /* Only when there is something to check. An empty list would read
       as "the supplier billed nothing", which is a different claim from
       "nobody captured the lines". */
    lines: withLines && lines.length ? lines : undefined,
    taxableValue: money(figures.taxable),
    cgst: money(figures.cgst),
    sgst: money(figures.sgst),
    igst: money(figures.igst),
    total: money(figures.total),
  }), [b, figures, lines, withLines]);

  /* THE EDIT'S OWN OBJECTIONS COME FIRST. billProblem asks whether this
     is a coherent invoice; these ask whether this CHANGE to an invoice
     already on the record is one. A bill can be perfectly well-formed
     and still not be a legitimate correction of what was filed. */
  const blocked = editing && filed ? editProblem(filed, current) : "";
  const locked = editing ? mayEditBill(filed ?? null) : { ok: true, why: "" };
  const problem = locked.why || blocked || billProblem(current);
  const warning = billWarning(current);
  const editNotes = editing && filed ? editWarnings(filed, current) : [];
  const worked = computedTotal(current);

  /**
   * REPORTED: "this asking me to fill everything manually. it must gets
   * fulfilled after uploading the invoice."
   *
   * It did not read the file at all — it checked the size, kept it, and
   * left every figure to be typed off a PDF open next to the form. That
   * is how a bill ends up with the FILE NAME in its invoice-number box:
   * it is the only thing to hand.
   *
   * The reader fills what is empty and never argues with what the order
   * already established — see domain/purchasing/billFromScan. Whatever
   * it could not do, or disagrees about, is said out loud rather than
   * left for somebody to notice.
   */
  const pick = async (chosen: File | null) => {
    setError(null);
    setScanNotes([]);
    if (!chosen) { setFile(null); return; }
    const check = checkFile(chosen);
    if (!check.ok) { setError(check.reason ?? "That file can't be attached."); setFile(null); return; }
    setFile(chosen);

    setReading(true);
    try {
      const result = await scanPurchaseInvoice(chosen, ourNames);
      const { bill: filled, notes } = billFromScan(b, result.fields ?? null, {
        fileName: result.fileName,
        error: result.error ?? "",
      });
      setB(filled);
      setScanNotes(notes);
    } catch (err) {
      /* A READER THAT FELL OVER NEVER COSTS SOMEBODY THE FILE they just
         chose. The bill can be typed; being thrown back to the start
         because the reading failed cannot be. */
      setScanNotes([
        `${chosen.name} could not be read — ${err instanceof Error ? err.message : String(err)}. `
        + "Everything below has to be filled in by hand.",
      ]);
    } finally {
      setReading(false);
    }
  };

  const save = async () => {
    if (problem) { setError(problem); return; }
    setSaving(true);
    setError(null);
    try {
      const saved = await savePurchaseBill(current);
      const what = editing ? "updated" : "filed";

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
          toast(`${saved.invoiceNo} ${what} against ${saved.poNumber}, with ${file.name} attached.`, "good");
        } catch (err) {
          /* THE BILL STANDS. Reported, not rolled back: it is what the
             accountant works from, and the file can be attached again. */
          toast(
            `${saved.invoiceNo} ${what}, but the file could not be attached: ${err instanceof Error ? err.message : String(err)}`,
            "bad",
          );
        }
      } else {
        /* On an edit the file that is already on the record stays
           there — saying "no file attached yet" would read as having
           lost it. */
        toast(
          editing
            ? `${saved.invoiceNo} updated. The file already on it is unchanged.`
            : `${saved.invoiceNo} filed against ${saved.poNumber}. No file attached yet.`,
          editing ? "good" : "warn",
        );
      }

      /* ── AND IT GOES TO THE ACCOUNTANT, BY ITSELF ─────────────────
         Asked for: "when purchase invoice is added here, it must
         automatically go to kuldeep.k@techzoidtechnologies.com".

         AFTER the save and the upload, and never instead of them. The
         filing is the thing that must not be lost; the notice is how
         somebody hears about it. A send that fails is said out loud
         rather than swallowed, because an accountant who was never
         told is indistinguishable from one who was. */
      /* ── THE NOTICE GOES ONCE, WHEN IT IS FILED ──────────────────
         Asked for: "when purchase invoice is added here, it must
         automatically go to kuldeep.k@techzoidtechnologies.com".

         ADDED, not amended. An accountant who gets a fresh copy every
         time somebody fixes a GSTIN stops reading them, and then the
         one that mattered goes unread too. A correction worth telling
         them about is flagged on the form instead, so the person making
         it decides.

         The edit warnings say so where it counts — changing the invoice
         number means the copy they already filed carries the old one. */
      if (!editing) {
        let attachment: { base64: string; filename: string } | null = null;
        if (file) {
          try {
            attachment = { base64: await fileAsBase64(file), filename: file.name };
          } catch {
            /* The notice still goes, and says the file is not on it. */
            attachment = null;
          }
        }
        const notice = await sendBillToAccountant(api, {
          bill: saved,
          to: accountantEmail(settings),
          attachment,
          filedBy: currentUser.name,
          companyId,
        });
        if (notice.emailed) {
          toast(`Sent to ${notice.emailed}${notice.attached ? " with the invoice attached" : ", without the file"}.`, notice.attached ? "good" : "warn");
        } else {
          toast(`Filed, but not sent to the accountant: ${notice.error}`, "bad");
        }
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
      title={editing ? "Correct this invoice" : "The vendor's invoice"}
      description={editing
        ? `${filed?.invoiceNo || "This invoice"}, against ${order.number}. `
          + "Corrections only — the accountant is not sent a fresh copy."
        : `Against ${order.number}. The figures go to the accountant; the file is what they file.`}
      unsavedChanges
      onClose={onClose}
      onSubmit={() => void save()}
      footer={
        <>
          <Button tone="quiet" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button tone="primary" loading={saving} disabled={editing && !locked.ok} onClick={() => void save()}>
            {editing ? "Save the correction" : "File this invoice"}
          </Button>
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
                {currencyOptions(b.currency).map((c) => <option key={c} value={c}>{c}</option>)}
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

        {/* ── THE SUPPLIER'S OWN LINES ─────────────────────────────
            What makes a LINE match possible instead of a value one.
            Started from the order, so the work is correcting the two
            lines that differ rather than keying all twelve. */}
        {order.items?.length ? (
          <div className="stack">
            <span className="eyebrow">What the invoice charges for</span>
            <label className="row-tight">
              <input
                type="checkbox"
                checked={withLines}
                onChange={(e) => setWithLines(e.target.checked)}
              />
              <span>
                Check this invoice line by line
              </span>
            </label>
            {withLines ? (
              <>
                <p className="field-hint" style={{ marginTop: 0 }}>
                  Started from {order.number}. Correct anything the supplier billed differently, and
                  take off what this invoice does not cover — a part shipment billed for the whole
                  order reads as billing ahead of delivery.
                </p>
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      {/* The description carries the weight: a part
                          number truncated to "HP EliteBook 840 G…" is
                          exactly the detail somebody is checking. */}
                      <tr>
                        <th>Line</th>
                        <th className="num" style={{ width: 96 }}>Qty</th>
                        <th className="num" style={{ width: 140 }}>Rate</th>
                        <th style={{ width: 150 }} />
                      </tr>
                    </thead>
                    <tbody>
                      {lines.map((l, i) => (
                        <tr key={l.id}>
                          <td data-head>
                            <Input
                              aria-label={`Line ${i + 1} description`}
                              value={l.desc}
                              onChange={(e) => setLines((cur) =>
                                cur.map((x) => (x.id === l.id ? { ...x, desc: e.target.value } : x)))}
                            />
                          </td>
                          <td data-label="Qty" className="num">
                            <Input
                              aria-label={`Line ${i + 1} quantity`}
                              inputMode="decimal"
                              value={String(l.qty ?? "")}
                              onChange={(e) => setLines((cur) =>
                                cur.map((x) => (x.id === l.id ? { ...x, qty: e.target.value } : x)))}
                            />
                          </td>
                          <td data-label="Rate" className="num">
                            <Input
                              aria-label={`Line ${i + 1} rate`}
                              inputMode="decimal"
                              value={String(l.rate ?? "")}
                              onChange={(e) => setLines((cur) =>
                                cur.map((x) => (x.id === l.id ? { ...x, rate: e.target.value } : x)))}
                            />
                          </td>
                          <td>
                            <Button
                              size="sm"
                              tone="quiet"
                              onClick={() => setLines((cur) => cur.filter((x) => x.id !== l.id))}
                            >
                              Not on this bill
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="row-tight">
                  <Button
                    size="sm"
                    tone="quiet"
                    onClick={() => setLines((cur) => [...cur, {
                      id: `bl-extra-${cur.length + 1}-${Date.now()}`,
                      /* NO itemId: a line added here answers nothing on
                         the order, and the match says so. */
                      desc: "", qty: 1, rate: 0, gst: 18,
                    }])}
                  >
                    Something not on the order
                  </Button>
                </div>
              </>
            ) : (
              <p className="field-hint" style={{ marginTop: 0 }}>
                It will be filed without lines, and the match will list it as one it could not check.
              </p>
            )}
          </div>
        ) : null}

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
            onChange={(e) => { void pick(e.target.files?.[0] ?? null); e.target.value = ""; }}
          />
          <div className="row-tight">
            <Button tone="quiet" loading={reading} onClick={() => fileInput.current?.click()}>
              <FileUp size={15} /> {file ? "Choose another" : "Choose the file"}
            </Button>
            {file ? <span className="muted">{file.name}</span> : null}
          </div>
          {/* SAID WHILE IT HAPPENS. Reading takes seconds, and a form
              that sits there unchanged reads as one that did nothing —
              which is what it used to do. */}
          {reading ? (
            <p className="field-msg">Reading the invoice and filling in what it says…</p>
          ) : null}
        </Field>

        {/* WHAT THE READER COULD NOT DO, OR DISAGREES ABOUT. A figure it
            could not read is worth more said than left blank for
            somebody to discover after filing. */}
        {scanNotes.length > 0 ? (
          <div className="notice notice-warn">
            <div className="stack">
              {scanNotes.map((n) => <span key={n}>{n}</span>)}
            </div>
          </div>
        ) : null}

        {/* WHAT HAS ALREADY HAPPENED TO THIS BILL. Not refusals — an
            accountant correcting a bill that has been paid is doing
            something ordinary — but the record has been acted on, and
            they should know before they save, not after. */}
        {editNotes.length > 0 ? (
          <div className="notice notice-warn">
            <div className="stack">
              {editNotes.map((n) => <span key={n}>{n}</span>)}
            </div>
          </div>
        ) : null}

        {!file && !editing ? (
          <p className="field-msg">
            It can be filed without the file and the file added later — but the accountant cannot
            make the entry until it is there.
          </p>
        ) : null}

        {editing && !file ? (
          <p className="field-msg">
            The file already attached to this invoice stays as it is. Choosing one above adds
            another rather than replacing it.
          </p>
        ) : null}

        <Field label="Notes" hint="Optional. Anything the accountant should know about this bill.">
          <Textarea rows={2} value={b.notes} onChange={(e) => set({ notes: e.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}

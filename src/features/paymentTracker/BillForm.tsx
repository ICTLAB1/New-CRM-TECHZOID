import { useMemo, useState } from "react";
import { Modal } from "../../components/Modal";
import { Button, Field, Input, Select, Textarea } from "../../components/primitives";
import { MoreFields } from "../../components/MoreFields";
import { fmtDate } from "../../domain/dates";
import { moneyList } from "../../domain/currency/format";
import { dueDateFor, daysBetween, statusAfterPayments } from "../../domain/paymentTracker/schedule";
import { phoneForStorage, saveBill, type PaymentBill } from "../../data/paymentTracker";
import { applyAdvance, refundable } from "../../domain/receipts/refund";
import {
  alreadyBilledWarning, billableDocuments, linkTo, suggestAgainst, type OfferedDocument,
} from "../../domain/paymentTracker/against";
import { saveVoucher } from "../../data/receiptVouchers";
import type { ReceiptVoucher } from "../../domain/receipts/voucher";
import { currencyOptions } from "../../domain/currency/currencies";

const TERMS = [0, 7, 15, 30, 45, 60, 90];


/** Adding or editing one bill given on credit. */
export function BillForm({
  open, bill, customers, existing, onClose, onSaved, scan, advances = [], documents = [],
}: {
  open: boolean;
  bill: PaymentBill;
  /**
   * What this customer has paid in advance and not yet used.
   *
   * OFFERED HERE BECAUSE THIS IS WHERE IT IS NEEDED. An advance sitting
   * on the account is money already received against a supply that is
   * now being invoiced, and the question "do we hold anything of
   * theirs?" was answerable only by closing this form and reading the
   * statement.
   */
  advances?: ReceiptVoucher[];
  /**
   * This customer's quotations and proformas, so the invoice can say
   * which one it bills.
   *
   * REPORTED: "Invoice must be against a quotation ... Everything must
   * be interconnected." A bill filed from a customer's account knew the
   * customer and nothing else, so nothing in the CRM could answer "did
   * we ever invoice that quote?".
   */
  documents?: OfferedDocument[];
  customers: { id: string; company?: string; contact?: string; email?: string; phone?: string; gstin?: string }[];
  /** Set when this bill was read from a scanned/uploaded invoice. */
  scan?: { fileName: string; previewUrl: string; isPdf: boolean; matched: string | null; notes: string; remaining: number };
  existing: PaymentBill[];
  onClose: () => void;
  onSaved: (bill: PaymentBill) => void;
}) {
  const isNew = !bill.createdAt && !existing.some((b) => b.id === bill.id);
  const [b, setB] = useState<PaymentBill>(bill);
  const [phoneText, setPhoneText] = useState(bill.phone);
  const [amountText, setAmountText] = useState(bill.amount ? String(bill.amount) : "");
  /* Once someone types a due date by hand, credit days stop driving it. */
  const [dueByHand, setDueByHand] = useState(!isNew && bill.dueDate !== dueDateFor(bill.invoiceDate, bill.creditDays));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /* ── HAS IT ALREADY BEEN PAID? ────────────────────────────────────
     REPORTED: "your panel is not asking when the payment is due or is
     advance payment received", of an invoice emailed asking for money
     that was already in the bank.

     An invoice uploaded here is often one raised AFTER the money
     arrived — a licence activated on payment, which is most of this
     business. Nothing asked, so every such bill was filed as unpaid,
     chased by the reminders, and emailed with a due date on it.

     Offered on a NEW bill only. An existing one records its payments
     through the Payment Tracker, which has the whole history; a second
     way in here is how the same money gets entered twice. */
  /* ── WHICH DOCUMENT DOES THIS INVOICE BILL? ───────────────────────
     Suggested, never chosen: `suggestAgainst` fills the box from the
     reference printed on the invoice, or from the one unbilled document
     whose total matches, so the common case is a glance and no typing.
     The person still confirms it — an invoice attached to the WRONG
     quotation is worse than one attached to none. */
  const offered = useMemo(() => billableDocuments(documents), [documents]);
  const suggested = useMemo(
    () => (isNew && !bill.against
      ? suggestAgainst({
        documents, bills: existing,
        reference: `${bill.invoiceNo} ${bill.notes ?? ""}`,
        amount: bill.amount,
      })
      : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const [againstId, setAgainstId] = useState(bill.against?.id ?? suggested?.id ?? "");
  const chosenDoc = offered.find((d) => d.id === againstId) ?? null;
  const billedWarning = alreadyBilledWarning(againstId, existing, b.id);

  /* ── PAID, OR ON CREDIT? ─────────────────────────────────────────
     REPORTED TWICE. The checkbox below this was the first answer and it
     was not enough, because a thing you have to NOTICE is a thing that
     gets missed: the form opened pre-filled with thirty days credit and
     the box unticked, so an invoice raised after the money landed — a
     licence activated on payment, which is most of this business — was
     filed as unpaid, chased by the reminders, and emailed to the
     customer with a due date on it.

     Nothing is preselected now and the bill will not save until one of
     the two is picked. A default is a guess the form makes on the
     person's behalf and then never mentions again; this is the one
     question where that guess is wrong often enough, and expensively
     enough, to be worth stopping for.

     An EXISTING bill starts as "credit" and never shows the question:
     it records its payments through the Payment Tracker, which has the
     whole history, and a second way in here is how the same money gets
     entered twice. */
  const [basis, setBasis] = useState<"" | "paid" | "credit">(isNew ? "" : "credit");
  const paidAlready = basis === "paid";
  const [paidText, setPaidText] = useState("");
  const [paidOn, setPaidOn] = useState(bill.invoiceDate || "");
  const [paidMethod, setPaidMethod] = useState("Bank Transfer / NEFT / RTGS");
  const [paidRef, setPaidRef] = useState("");

  const set = (patch: Partial<PaymentBill>) => setB((cur) => {
    const next = { ...cur, ...patch };
    if (!dueByHand && ("invoiceDate" in patch || "creditDays" in patch)) {
      next.dueDate = dueDateFor(next.invoiceDate, next.creditDays);
    }
    return next;
  });

  const customerNames = useMemo(
    () => [...new Set(customers.map((c) => (c.company ?? "").trim()).filter(Boolean))].sort(),
    [customers],
  );

  /* Picking a CRM customer fills in who to remind. */
  const pickCustomer = (name: string) => {
    const match = customers.find((c) => (c.company ?? "").trim().toLowerCase() === name.trim().toLowerCase());
    if (!match) { set({ customerName: name }); return; }
    set({
      customerName: name,
      customerId: match.id,
      contactName: b.contactName || match.contact || "",
      email: b.email || match.email || "",
    });
    if (!phoneText && match.phone) setPhoneText(match.phone);
  };

  const amount = Number(amountText.replace(/,/g, "")) || 0;
  /* Blank means the whole invoice: the common case is paid in full, and
     making somebody retype a figure that is already on the screen is how
     the two come to disagree by a rupee. */
  const paidNow = paidAlready
    ? (paidText.trim() ? Number(paidText) || 0 : amount)
    : 0;

  const phoneStored = phoneForStorage(phoneText);
  const phoneBad = !!phoneText.trim() && !phoneStored;
  const duplicate = existing.some((x) => x.id !== b.id && x.invoiceNo.trim().toLowerCase() === b.invoiceNo.trim().toLowerCase() && b.invoiceNo.trim());

  const problems = [
    !b.customerName.trim() && "Enter the customer.",
    !b.invoiceNo.trim() && "Enter the invoice number.",
    amount <= 0 && "Enter the invoice amount.",
    !b.invoiceDate && "Enter the invoice date.",
    b.email.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(b.email.trim()) && "That email address does not look right.",
    isNew && !basis && "Say whether this invoice has been paid or is on credit.",
    paidAlready && paidNow <= 0 && "Enter what was received, or file it as on credit instead.",
    paidAlready && paidNow > amount + 0.005 && "More has been received than the invoice is for. Check the figure.",
    paidAlready && !paidOn && "Enter the date the payment was received.",
  ].filter(Boolean) as string[];

  const save = async () => {
    if (problems.length) { setError(problems[0] ?? null); return; }
    setSaving(true);
    setError(null);
    try {
      let next: PaymentBill = {
        ...b,
        amount,
        phone: phoneStored,
        invoiceNo: b.invoiceNo.trim(),
        /* The id AND the number, so the invoice still says what it
           billed even if that quotation is later deleted. */
        against: chosenDoc ? linkTo(chosenDoc) : null,
      };

      /* MONEY THAT ARRIVED BEFORE THE INVOICE WAS FILED. Recorded as an
         ordinary payment, so the statement, the reminders and the email
         all read it the same way — there is no second notion of "paid"
         anywhere in the CRM. */
      if (paidAlready && paidNow > 0) {
        next = {
          ...next,
          payments: [...(next.payments ?? []), {
            id: `p${Date.now().toString(36)}`,
            amount: paidNow,
            date: paidOn,
            method: paidMethod.trim(),
            reference: paidRef.trim(),
          }],
        };
      }

      /* THE ADVANCE GOES ON AS A PAYMENT, so the invoice keeps its full
         value and its full tax and only the amount PAYABLE comes down.
         Written before the bill is saved so the two land together; the
         voucher is marked afterwards, because a bill that exists with
         its advance on it is worth more than neither. */
      if (useAdvance && chosenAdvance) {
        const applied = applyAdvance({ against: chosenAdvance, owed: stillOwed, on: next.invoiceDate });
        if (applied) {
          next = { ...next, payments: [...(next.payments ?? []), applied.payment] };
        }
      }

      /* A BILL PAID IN FULL IS NOT CHASED. Worked out from the payments
         actually on it — the advance and the money received alike — by
         the same function the Payment Tracker uses, so a bill filed as
         settled here and one settled there end up in the same state. */
      next = {
        ...next,
        status: statusAfterPayments(
          next.status,
          next.amount,
          (next.payments ?? []).reduce((sum, p) => sum + (Number(p.amount) || 0), 0),
        ),
      };

      const saved = await saveBill(next);

      if (useAdvance && chosenAdvance) {
        const applied = applyAdvance({ against: chosenAdvance, owed: stillOwed, on: next.invoiceDate });
        if (applied) {
          try {
            await saveVoucher({ ...chosenAdvance, adjusted: applied.adjusted, state: applied.state });
          } catch {
            /* The bill carries the advance either way; the voucher being
               a moment behind is visible on the account and fixable,
               and it must not undo a saved bill. */
            setError("The bill was saved, but the advance could not be marked used. Check the account.");
          }
        }
      }

      onSaved(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  /* What is left on each advance, and the one being applied. */
  const usable = advances.filter((a) => refundable(a) > 0);
  const heldInAdvance = usable.reduce((sum, a) => sum + refundable(a), 0);
  /* What this bill already says it has taken. An advance plus a payment
     for the same money is the mistake worth catching here. */
  const paidOnThisBill = (b.payments ?? []).reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
  const [useAdvance, setUseAdvance] = useState(false);
  const [advanceId, setAdvanceId] = useState("");
  const chosenAdvance = usable.find((a) => a.id === advanceId) ?? usable[0] ?? null;
  /* WHAT IS STILL OWED, not the invoice total: an advance offered against
     a bill that already records the money would hand the customer credit
     for paying twice. With the bill fully paid this is nil, the offer
     disappears, and only the warning above is left — which is the right
     order of operations: take the duplicate payment off first. */
  const stillOwed = Math.max(0, Math.round((amount - paidOnThisBill) * 100) / 100);
  const advanceWould = chosenAdvance
    ? applyAdvance({ against: chosenAdvance, owed: stillOwed, on: b.invoiceDate })
    : null;

  const noContact = !b.email.trim() && !phoneStored;
  const daysToDue = daysBetween(new Date().toISOString().slice(0, 10), b.dueDate);

  return (
    <Modal
      open={open}
      side
      title={isNew ? "Add a bill on credit" : `Edit ${bill.invoiceNo}`}
      description="The due date is worked out from the credit days. Reminders go to the email and WhatsApp number below."
      unsavedChanges
      onClose={onClose}
      onSubmit={() => void save()}
      canSubmit={!saving}
      footer={
        <>
          <Button tone="quiet" onClick={onClose}>{scan && scan.remaining > 0 ? "Skip this one" : "Cancel"}</Button>
          <Button tone="primary" loading={saving} onClick={() => void save()}>{isNew ? "Add bill" : "Save changes"}</Button>
        </>
      }
    >
      <div className="stack">
        {scan ? (
          <div className="pt-scan-note">
            <div className="row-tight" style={{ justifyContent: "space-between", gap: 8 }}>
              <strong>Read from {scan.fileName}</strong>
              <a href={scan.previewUrl} target="_blank" rel="noreferrer">View invoice</a>
            </div>
            <div>Check the amount, dates and customer before saving — nothing is saved until you press Add bill.</div>
            {scan.matched ? <div>Matched to CRM customer <strong>{scan.matched}</strong>; missing contact details were filled from there.</div> : null}
            {scan.notes ? <div>Note from the reader: {scan.notes}</div> : null}
            {scan.remaining > 0 ? <div>{scan.remaining} more invoice(s) waiting after this one.</div> : null}
            {!scan.isPdf ? <img src={scan.previewUrl} alt="Scanned invoice" className="pt-scan-thumb" /> : null}
          </div>
        ) : null}
        <Field label="Customer" hint="Start typing — picking a CRM customer fills in their contact details.">
          <Input
            list="pt-customers"
            value={b.customerName}
            autoFocus={isNew}
            onChange={(e) => pickCustomer(e.target.value)}
            placeholder="Company name"
          />
          <datalist id="pt-customers">
            {customerNames.map((n) => <option key={n} value={n} />)}
          </datalist>
        </Field>

        <div className="grid grid-2">
          <Field label="Invoice number" error={duplicate ? "Another bill already has this number." : undefined}>
            <Input value={b.invoiceNo} invalid={duplicate} onChange={(e) => set({ invoiceNo: e.target.value })} placeholder="TZ/26-27/0142" />
          </Field>
          <Field label="Invoice date">
            <Input type="date" value={b.invoiceDate} onChange={(e) => set({ invoiceDate: e.target.value })} />
          </Field>
        </div>

        {/* WHAT THIS INVOICE BILLS. Directly under the invoice number,
            because it is part of saying what this document IS — not an
            afterthought below the reminder settings. */}
        {offered.length > 0 ? (
          <Field
            label="Against"
            hint={chosenDoc
              ? `${chosenDoc.kind} dated ${fmtDate(chosenDoc.date)} · ${moneyList(Number(chosenDoc.amount) || 0, chosenDoc.currency || b.currency)}`
              : "Which quotation or proforma this invoice bills."}
          >
            <Select value={againstId} onChange={(e) => setAgainstId(e.target.value)}>
              {/* AN ANSWER, NOT A BLANK. Most invoices here answer a
                  quotation; some genuinely do not, and saying so is a
                  decision somebody makes rather than a box they skipped. */}
              <option value="">No quotation — raised outside the CRM</option>
              {offered.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.number} · {d.kind} · {moneyList(Number(d.amount) || 0, d.currency || b.currency)}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}

        {billedWarning ? (
          <div className="notice notice-bad">
            <span>{billedWarning}</span>
          </div>
        ) : null}

        <div className="grid grid-2">
          <Field label="Amount (incl. GST)">
            <Input numeric inputMode="decimal" value={amountText} onChange={(e) => setAmountText(e.target.value)} placeholder="0.00" />
          </Field>
          <Field label="Currency">
            <Select value={b.currency} onChange={(e) => set({ currency: e.target.value })}>
              {currencyOptions(b.currency).map((c) => <option key={c}>{c}</option>)}
            </Select>
          </Field>
        </div>

        {/* The resulting date, said here. It used to be the hint under the
            Due date box, and folding that box away took the answer with it:
            picking "30 days" told you nothing about when that falls. */}
        {/* ASKED BEFORE EITHER ANSWER IS SHOWN, so neither is the one
            that happens by default. The credit period appears only once
            somebody has said this is on credit, and the payment fields
            only once they have said it is paid. */}
        {isNew ? (
          <Field
            label="How is this invoice being paid?"
            hint={basis ? undefined : "Pick one — this decides whether the Payment Tracker chases it."}
          >
            <div className="pt-terms">
              <button
                type="button"
                className={"pt-term" + (basis === "paid" ? " is-on" : "")}
                onClick={() => setBasis("paid")}
              >
                Already paid
              </button>
              <button
                type="button"
                className={"pt-term" + (basis === "credit" ? " is-on" : "")}
                onClick={() => setBasis("credit")}
              >
                On credit
              </button>
            </div>
          </Field>
        ) : null}

        {/* On a new bill this is the answer to "on credit" and is not
            shown until that is said. A paid invoice with something still
            outstanding gets it too, because the remainder has a due date
            like any other balance. */}
        {!isNew || basis === "credit" || (basis === "paid" && paidNow > 0 && paidNow < amount - 0.005) ? (
        <Field
          label="Credit period"
          hint={b.dueDate
            ? `${dueByHand ? "Due" : "Payment due"} ${fmtDate(b.dueDate)}`
              + ` — ${daysToDue >= 0 ? `in ${daysToDue} day(s)` : `${-daysToDue} day(s) ago`}`
            : undefined}
        >
          <div className="pt-terms">
            {TERMS.map((t) => (
              <button
                type="button"
                key={t}
                className={"pt-term" + (b.creditDays === t && !dueByHand ? " is-on" : "")}
                onClick={() => { setDueByHand(false); setB((cur) => ({ ...cur, creditDays: t, dueDate: dueDateFor(cur.invoiceDate, t) })); }}
              >
                {t === 0 ? "Immediate" : `${t} days`}
              </button>
            ))}
          </div>
        </Field>
        ) : null}

        {/* WHAT CAME IN, once the question above has been answered with
            "already paid". The answer changes three things at once:
            whether it is chased, what the statement says, and whether
            the customer is emailed a due date or thanked.

            The tickbox that used to stand here is gone — it was the
            thing that had to be noticed. */}
        {isNew && paidAlready ? (
          <div className="stack">
            {(
              <>
                <div className="grid grid-2">
                  <Field
                    label="Amount received"
                    hint={paidText.trim() ? undefined : `Blank means the whole invoice — ${moneyList(amount, b.currency)}`}
                  >
                    <Input
                      inputMode="decimal"
                      value={paidText}
                      onChange={(e) => setPaidText(e.target.value)}
                      placeholder={String(amount || "")}
                    />
                  </Field>
                  <Field label="Received on">
                    <Input type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
                  </Field>
                </div>
                <div className="grid grid-2">
                  <Field label="How">
                    <Input value={paidMethod} onChange={(e) => setPaidMethod(e.target.value)} />
                  </Field>
                  <Field label="Reference" hint="UTR, cheque number — optional.">
                    <Input value={paidRef} onChange={(e) => setPaidRef(e.target.value)} />
                  </Field>
                </div>
                <p className="field-msg">
                  {paidNow >= amount - 0.005
                    ? "It will be filed as paid, no reminders will go out, and the customer's copy will thank them for the payment rather than ask for it."
                    : `${moneyList(Math.max(0, amount - paidNow), b.currency)} will still be shown as owed, and the customer's copy will name both figures.`}
                </p>
              </>
            )}
          </div>
        ) : null}

        {/* THE SAME MONEY, RECORDED TWICE. REPORTED: an advance was taken,
            then the invoice was saved with a payment on it for the same
            amount, and the account showed the sum both as received and as
            still held. It is one payment. Said here, where the second
            record is being made, because afterwards it reads as a
            customer who has paid twice. */}
        {usable.length > 0 && paidOnThisBill > 0 ? (
          <div className="notice notice-bad">
            <div className="stack">
              <strong>
                {moneyList(heldInAdvance, b.currency)} is already held in advance for this customer,
                and this bill records {moneyList(paidOnThisBill, b.currency)} received.
              </strong>
              <span>
                If that payment IS the advance, take it off the bill and tick the box below
                instead — otherwise the same money is counted twice, once against the invoice and
                once on the account.
              </span>
            </div>
          </div>
        ) : null}

        {/* ADVANCE ALREADY RECEIVED. Money of theirs is sitting on the
            account and this is the invoice it was paid against; the
            question was answerable only by closing this form and reading
            the statement. Offered, never applied by itself: which
            invoice an advance belongs to is a decision. */}
        {usable.length > 0 && advanceWould ? (
          <div className="notice">
            <div className="stack">
              <label className="check">
                <input
                  type="checkbox"
                  checked={useAdvance}
                  onChange={(e) => setUseAdvance(e.target.checked)}
                />
                <span>
                  Set <strong>{moneyList(advanceWould.payment.amount, b.currency)}</strong> of
                  their advance against this bill
                </span>
              </label>

              {usable.length > 1 ? (
                <Field label="Which advance">
                  <Select value={chosenAdvance?.id ?? ""} onChange={(e) => setAdvanceId(e.target.value)}>
                    {usable.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.number} — {moneyList(refundable(a), a.currency)} left
                      </option>
                    ))}
                  </Select>
                </Field>
              ) : null}

              <p className="field-hint" style={{ margin: 0 }}>
                {/* THE INVOICE IS NOT REDUCED. Its value and its tax stay
                    whole; the advance comes off what is payable, which is
                    what the receipt voucher was for. */}
                Receipt voucher {chosenAdvance?.number}. The invoice keeps its full value and tax —
                the advance is recorded as money already received, so only the balance is chased.
                {refundable(chosenAdvance ?? ({} as ReceiptVoucher)) > advanceWould.payment.amount
                  ? ` ${moneyList(
                      refundable(chosenAdvance ?? ({} as ReceiptVoucher)) - advanceWould.payment.amount,
                      b.currency,
                    )} stays on the account.`
                  : ""}
              </p>
            </div>
          </div>
        ) : null}

        {/* The chips above already set both of these. They are here for the
            21-day term and the due date agreed on the phone, which is a
            minority of bills — and three controls for one concept read as
            three decisions to make. Opens itself on a bill that used
            them. */}
        <MoreFields
          label="an unusual credit period or an exact due date"
          filled={[dueByHand, !TERMS.includes(b.creditDays)]}
        >
        <div className="grid grid-2">
          <Field label="Credit days" hint="Any number — e.g. 21 or 120.">
            <Input
              numeric
              inputMode="numeric"
              value={String(b.creditDays)}
              onChange={(e) => { setDueByHand(false); const n = Math.max(0, Math.min(730, parseInt(e.target.value || "0", 10) || 0)); setB((cur) => ({ ...cur, creditDays: n, dueDate: dueDateFor(cur.invoiceDate, n) })); }}
            />
          </Field>
          <Field
            label="Due date"
            hint={dueByHand ? "Set by hand." : `${daysToDue >= 0 ? `In ${daysToDue} day(s)` : `${-daysToDue} day(s) ago`} — ${fmtDate(b.dueDate)}`}
          >
            <Input type="date" value={b.dueDate} onChange={(e) => { setDueByHand(true); setB((cur) => ({ ...cur, dueDate: e.target.value })); }} />
          </Field>
        </div>
        </MoreFields>

        <div className="pt-section-title">Who gets the reminders</div>
        <div className="grid grid-2">
          <Field label="Contact person">
            <Input value={b.contactName} onChange={(e) => set({ contactName: e.target.value })} placeholder="Mr. Sharma (Accounts)" />
          </Field>
          <Field label="WhatsApp number" error={phoneBad ? "Add the country code, e.g. +91 98100 12345." : undefined}>
            <Input value={phoneText} invalid={phoneBad} onChange={(e) => setPhoneText(e.target.value)} placeholder="+91 98100 12345" />
          </Field>
        </div>
        <Field label="Email">
          <Input type="email" value={b.email} onChange={(e) => set({ email: e.target.value })} placeholder="accounts@customer.com" />
        </Field>

        <label className="pt-check">
          <input type="checkbox" checked={b.remindersOn} onChange={(e) => set({ remindersOn: e.target.checked })} />
          Send automatic reminders for this bill
        </label>
        {noContact && b.remindersOn && b.customerName.trim() ? (
          <div className="field-hint" style={{ color: "var(--warn)" }}>
            No email or WhatsApp number — this bill will be tracked, but no reminder can be sent.
          </div>
        ) : null}

        <MoreFields label="a CC and internal notes" filled={[b.cc, b.notes]}>
          <Field label="CC" hint="Separate several addresses with commas — e.g. the purchase head.">
            <Input value={b.cc} onChange={(e) => set({ cc: e.target.value })} />
          </Field>
          <Field label="Notes (internal)">
            <Textarea rows={3} value={b.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="PO number, who approved the credit, anything useful…" />
          </Field>
        </MoreFields>

        {amount > 0 ? (
          <div className="field-hint">
            {moneyList(amount, b.currency)} due on {fmtDate(b.dueDate)}.
          </div>
        ) : null}
        {error ? <div className="field-msg">{error}</div> : null}
      </div>
    </Modal>
  );
}

import { useRef, useState } from "react";
import { Mail, MessageCircle, Pencil } from "lucide-react";
import { Modal } from "../../components/Modal";
import { Meter, Button, Chip, Field, Input, Select } from "../../components/primitives";
import { AnimatedNumber } from "../../components/AnimatedNumber";
import { useToast } from "../../components/Toast";
import { fmtDate } from "../../domain/dates";
import { moneyList } from "../../domain/currency/format";
import { PAYMENT_METHODS } from "../../domain/payments/ledger";
import { sendThanksFor, thanksNote } from "../../data/paymentThanks";
import {
  daysBetween, dueDateFor, upcomingReminder, outstandingOf, standingOf, statusAfterPayments,
  stepDueToday, stepKey, toneFor,
} from "../../domain/paymentTracker/schedule";
import {
  deleteBill, newPaymentId, previewEmail, sendNow, trackerLive,
  type PaymentBill, type ReminderLog, type TrackerSettings,
} from "../../data/paymentTracker";
import { StandingChip } from "./StandingChip";
import { BillInvoice } from "./BillInvoice";

const TONE_LABEL: Record<string, string> = {
  upcoming: "Friendly heads-up", due: "Due today", overdue: "Overdue reminder", firm: "Firm reminder", final: "Final reminder",
};

const stepLabel = (offset: number) =>
  offset < 0 ? `${-offset} days before due` : offset === 0 ? "On the due date" : `${offset} days overdue`;

/** One bill: what is owed, what was received, and every reminder. */
export function BillPanel({
  open, bill, logs, settings, today, ownerName, currentUser,
  onClose, onEdit, onSave, onDeleted, onReminderSent,
}: {
  open: boolean;
  bill: PaymentBill;
  logs: ReminderLog[];
  settings: TrackerSettings;
  today: string;
  ownerName: string;
  /** Who is looking, for attaching a file as themselves. */
  currentUser: { id: string; name: string };
  onClose: () => void;
  onEdit: () => void;
  onSave: (bill: PaymentBill, message: string) => Promise<void>;
  onDeleted: () => void;
  onReminderSent: () => void;
}) {
  const toast = useToast();
  const balance = outstandingOf(bill);
  const days = daysBetween(bill.dueDate, today);
  const closed = bill.status !== "open" || balance <= 0;
  /* Guarded against a zero-value bill, which would otherwise read NaN%. */
  const paidPct = bill.amount > 0
    ? Math.max(0, Math.min(100, (bill.amountPaid / bill.amount) * 100))
    : (balance <= 0 ? 100 : 0);

  /**
   * null when no payment form is open, "new" when recording one, and a
   * payment's id when correcting that one.
   *
   * CORRECTING ONE MATTERS MORE THAN RECORDING ONE. A bill was reported
   * showing 198% settled — the same payment entered twice, against an
   * invoice of ₹3,17,520 — and the only way out of it was to delete the
   * whole bill and retype it, losing its reminder history with it.
   */
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [amount, setAmount] = useState(String(balance));
  const [date, setDate] = useState(today);
  const [method, setMethod] = useState<string>(PAYMENT_METHODS[0]);
  const [reference, setReference] = useState("");
  const [pauseTo, setPauseTo] = useState(bill.pausedUntil ?? dueDateFor(today, 7));
  const [sending, setSending] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ subject: string; html: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [recording, setRecording] = useState(false);

  const startNew = () => {
    setEditing("new");
    setAmount(String(balance));
    setDate(today);
    setMethod(PAYMENT_METHODS[0]);
    setReference("");
  };

  const startEdit = (p: { id: string; amount: number; date: string; method: string; reference: string }) => {
    setEditing(p.id);
    setAmount(String(p.amount));
    setDate(p.date);
    setMethod(p.method || PAYMENT_METHODS[0]);
    setReference(p.reference ?? "");
  };

  const savePayment = async () => {
    const value = Number(amount.replace(/,/g, "")) || 0;
    if (value <= 0 || !editing) return;
    /* Recording a payment is a write to the server, and the button said
       nothing about it — so a slow connection looked like a dead click,
       and a second click filed the payment twice. */
    if (recording) return;
    setRecording(true);
    try {
      const isNew = editing === "new";
      const paymentId = isNew ? newPaymentId() : editing;
      const entry = { id: paymentId, amount: value, date, method, reference: reference.trim() };
      const payments = isNew
        ? [...bill.payments, entry]
        : bill.payments.map((p) => (p.id === editing ? entry : p));
      const paidNow = payments.reduce((a, p) => a + (Number(p.amount) || 0), 0);
      const status = statusAfterPayments(bill.status, bill.amount, paidNow);
      await onSave(
        { ...bill, payments, status },
        isNew
          ? (status === "paid"
              ? `${bill.invoiceNo} fully paid — reminders stopped`
              : `${moneyList(value, bill.currency)} recorded against ${bill.invoiceNo}`)
          : `Payment corrected — ${moneyList(paidNow, bill.currency)} received against ${bill.invoiceNo}`,
      );
      setEditing(null);
      setReference("");

      /* ONLY A NEW PAYMENT IS ACKNOWLEDGED. The customer is thanked for
         it, after the save rather than as part of it: this bill has just
         stopped being chased, and the acknowledgement is the other half
         of that. It is not awaited — a slow mailbox must not make
         recording a payment feel slow — and the server sends one per
         payment however many times this button is pressed.
         A CORRECTION SENDS NOTHING. The customer was thanked when the
         payment was first entered; thanking them again because somebody
         fixed a typo in the UTR reads as a second receipt. */
      if (!isNew) return;
      void sendThanksFor({ source: "bill", refId: bill.id, paymentId }).then((outcome) => {
        const note = thanksNote(outcome, bill.email || bill.customerName);
        if (note) toast(note, outcome.state === "failed" ? "warn" : "good");
      });
    } finally {
      setRecording(false);
    }
  };

  const removePayment = async (id: string) => {
    if (recording) return;
    setRecording(true);
    try {
      const payments = bill.payments.filter((p) => p.id !== id);
      const paidNow = payments.reduce((a, p) => a + (Number(p.amount) || 0), 0);
      await onSave(
        { ...bill, payments, status: statusAfterPayments(bill.status, bill.amount, paidNow) },
        `Payment removed — ${moneyList(paidNow, bill.currency)} received against ${bill.invoiceNo}`,
      );
      setRemoving(null);
      if (editing === id) setEditing(null);
    } finally {
      setRecording(false);
    }
  };

  const send = async (channel: "email" | "whatsapp") => {
    setSending(channel);
    try {
      const { results } = await sendNow(bill.id, [channel]);
      const r = results[channel];
      if (r?.state === "sent") toast(`Reminder sent by ${channel === "email" ? "email" : "WhatsApp"}`, "good");
      else toast(r?.error || "Not sent.", "bad");
      onReminderSent();
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "bad");
    } finally {
      setSending(null);
    }
  };

  const [previewing, setPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const previewRef = useRef<HTMLDivElement>(null);

  /* Shown directly under the button and scrolled into view, so it cannot
     land somewhere off-screen. Pressing again hides it. */
  const showPreview = async () => {
    if (preview) { setPreview(null); return; }
    setPreviewing(true);
    setPreviewError(null);
    try {
      const p = await previewEmail(bill.id);
      setPreview({ subject: p.subject, html: p.html });
      requestAnimationFrame(() => previewRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : String(err));
    } finally {
      setPreviewing(false);
    }
  };

  /* ── the reminder timeline: every step of the schedule, and what happened ── */
  const offsets = [...settings.schedule.offsets].sort((a, b) => a - b);
  const last = offsets[offsets.length - 1] ?? 0;
  const repeats: number[] = [];
  if (settings.schedule.repeatEvery > 0) {
    for (let o = last + settings.schedule.repeatEvery; o <= Math.max(days, last) + settings.schedule.repeatEvery && repeats.length < 6; o += settings.schedule.repeatEvery) repeats.push(o);
  }
  const allSteps = [...offsets, ...repeats];
  const next = !closed && settings.enabled ? upcomingReminder(bill, today, new Set(logs.map((l) => l.step)), settings.schedule) : null;
  const dueNow = stepDueToday(bill, today, settings.schedule);
  const manual = logs.filter((l) => l.step.startsWith("manual"));
  /* Past steps with nothing logged are noise once listed one by one; they are
     counted instead. The step owed today always shows. */
  const isQuietPast = (o: number) => {
    const key = stepKey(o);
    return dueDateFor(bill.dueDate, o) < today && !logs.some((l) => l.step === key) && dueNow?.key !== key;
  };
  const visibleSteps = allSteps.filter((o) => !isQuietPast(o));
  const skippedCount = allSteps.length - visibleSteps.length;

  const deleteIt = async () => {
    try {
      await deleteBill(bill.id);
      toast(`${bill.invoiceNo} deleted`, "good");
      onDeleted();
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "bad");
    }
  };

  return (
    <Modal
      open={open}
      side
      title={
        <span className="row-tight" style={{ gap: 8 }}>
          {bill.customerName}
        </span>
      }
      description={`Invoice ${bill.invoiceNo} · ${fmtDate(bill.invoiceDate)} · ${bill.creditDays} days credit${ownerName ? ` · ${ownerName}` : ""}`}
      onClose={onClose}
      footer={
        <>
          {confirmDelete ? (
            <>
              <span className="field-hint">Delete this bill and its reminder history?</span>
              <Button tone="quiet" onClick={() => setConfirmDelete(false)}>Keep</Button>
              <Button tone="danger" onClick={() => void deleteIt()}>Delete</Button>
            </>
          ) : (
            <>
              <Button tone="quiet" onClick={() => setConfirmDelete(true)}>Delete</Button>
              <span className="grow" />
              <Button onClick={onEdit}><Pencil size={14} /> Edit</Button>
              {!closed ? <Button tone="primary" onClick={startNew}>Record payment</Button> : null}
            </>
          )}
        </>
      }
    >
      <div className="stack">
        <div className="row-tight wrap" style={{ gap: 8 }}>
          <StandingChip standing={standingOf(bill, today)} days={days} />
          {bill.pausedUntil && bill.pausedUntil >= today ? <Chip tone="warn">Paused till {fmtDate(bill.pausedUntil)}</Chip> : null}
          {!bill.remindersOn ? <Chip tone="neutral">Reminders off</Chip> : null}
        </div>

        <dl className="pt-kv">
          <dt>Due date</dt><dd>{fmtDate(bill.dueDate)}</dd>
          <dt>Invoice amount</dt><dd>{moneyList(bill.amount, bill.currency)}</dd>
          {/* THESE TWO MOVE WHEN A PAYMENT LANDS, and they move in opposite
              directions: received climbs, balance falls. A figure that
              simply replaces itself shows neither — and on this screen the
              direction is the whole news. */}
          <dt>Received</dt>
          <dd><AnimatedNumber value={moneyList(bill.amountPaid, bill.currency)} duration={620} /></dd>
          <dt><strong>Balance</strong></dt>
          <dd><strong><AnimatedNumber value={moneyList(balance, bill.currency)} duration={620} /></strong></dd>
          <dt>Settled</dt>
          <dd>
            {/* HOW FAR THROUGH, which the three figures above never said.
                A part payment on a large bill reads very differently from
                the same sum against a small one, and the bar is the only
                thing on this panel that says which this is. */}
            <div className="pt-settled">
              <Meter pct={paidPct} tone={paidPct >= 100 ? "good" : paidPct > 0 ? "warn" : undefined} />
              <span className="field-hint">
                <AnimatedNumber value={`${Math.round(paidPct)}%`} duration={620} /> of {moneyList(bill.amount, bill.currency)}
              </span>
            </div>
          </dd>
          <dt>Contact</dt><dd>{bill.contactName || "—"}</dd>
          <dt>Email</dt><dd>{bill.email || <span style={{ color: "var(--warn)" }}>none</span>}</dd>
          <dt>WhatsApp</dt><dd>{bill.phone || <span style={{ color: "var(--warn)" }}>none</span>}</dd>
        </dl>

        {editing ? (
          <div className="stack" style={{ border: "1px solid var(--accent-rule)", background: "var(--accent-weak)", borderRadius: "var(--radius)", padding: "var(--gap-wide)" }}>
            <div className="grid grid-2">
              <Field label="Amount received" hint={(Number(amount) || 0) > balance ? "More than the balance." : undefined}>
                <Input numeric value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
              </Field>
              <Field label="Date received">
                <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </Field>
            </div>
            <div className="grid grid-2">
              <Field label="Method">
                <Select value={method} onChange={(e) => setMethod(e.target.value)}>
                  {PAYMENT_METHODS.map((m) => <option key={m}>{m}</option>)}
                </Select>
              </Field>
              <Field label="Reference" hint="UTR or cheque no.">
                <Input value={reference} onChange={(e) => setReference(e.target.value)} />
              </Field>
            </div>
            <div className="row-tight" style={{ justifyContent: "flex-end", gap: 8 }}>
              <Button tone="quiet" onClick={() => setEditing(null)}>Cancel</Button>
              <Button
                tone="primary"
                loading={recording}
                loadingLabel={editing === "new" ? "Recording…" : "Saving…"}
                disabled={recording || (Number(amount) || 0) <= 0}
                onClick={() => void savePayment()}
              >
                {editing === "new" ? "Save payment" : "Save correction"}
              </Button>
            </div>
          </div>
        ) : null}

        {bill.payments.length ? (
          <>
            <div className="pt-section-title">Payments received</div>
            {/* A LIST YOU CAN CORRECT. It was read-only, so the same
                payment entered twice could only be undone by deleting
                the bill and retyping it — which takes its reminder
                history with it. Available even on a settled bill,
                because a bill settled by a payment entered twice is
                exactly the one that needs correcting. */}
            <ul className="pay-list">
              {bill.payments.map((p) => (
                <li key={p.id}>
                  <span className="pay-when">
                    {fmtDate(p.date)} · {p.method}{p.reference ? ` · ${p.reference}` : ""}
                  </span>
                  <span className="pay-sum">{moneyList(p.amount, bill.currency)}</span>
                  {removing === p.id ? (
                    <span className="row-tight" style={{ gap: 6 }}>
                      <span className="field-hint">Remove it?</span>
                      <Button size="sm" tone="danger" loading={recording} onClick={() => void removePayment(p.id)}>Remove</Button>
                      <Button size="sm" tone="quiet" onClick={() => setRemoving(null)}>Keep</Button>
                    </span>
                  ) : (
                    <span className="row-tight" style={{ gap: 6 }}>
                      <Button size="sm" tone="quiet" onClick={() => startEdit(p)}>Edit</Button>
                      <Button size="sm" tone="quiet" onClick={() => setRemoving(p.id)}>Remove</Button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
            {bill.amountPaid > bill.amount + 0.005 ? (
              <p className="field-hint" style={{ color: "var(--warn)" }}>
                {moneyList(bill.amountPaid - bill.amount, bill.currency)} more than the invoice — check for a
                payment entered twice.
              </p>
            ) : null}
            <p className="field-hint">
              Correcting a payment does not email the customer again; they were thanked when it was first
              entered.
            </p>
          </>
        ) : null}

        {!closed ? (
          <>
            <div className="pt-section-title">Send a reminder now</div>
            <div className="row-tight wrap" style={{ gap: 8 }}>
              <Button size="sm" disabled={!bill.email || !trackerLive()} loading={sending === "email"} onClick={() => void send("email")}>
                <Mail size={14} /> Email now
              </Button>
              <Button size="sm" disabled={!bill.phone || !trackerLive()} loading={sending === "whatsapp"} onClick={() => void send("whatsapp")}>
                <MessageCircle size={14} /> WhatsApp now
              </Button>
              <Button size="sm" tone="quiet" disabled={!trackerLive()} loading={previewing} onClick={() => void showPreview()}>
                {preview ? "Hide preview" : "Preview email"}
              </Button>
            </div>
            <div className="field-hint">
              Uses the {TONE_LABEL[dueNow?.tone ?? (days < 0 ? "upcoming" : toneFor(days, settings.schedule))]?.toLowerCase()} wording.
            </div>
            {previewError ? <div className="field-msg">Could not load the preview — {previewError}</div> : null}
            {preview ? (
              <div ref={previewRef} className="pt-preview-wrap">
                <div className="pt-preview-subject">
                  <span className="pt-sub">Subject</span>
                  <strong>{preview.subject}</strong>
                  <span className="pt-sub">To {bill.email}</span>
                </div>
                <iframe title="Email preview" className="pt-preview" sandbox="" srcDoc={preview.html} />
              </div>
            ) : null}

            <div className="pt-section-title">Hold reminders</div>
            <div className="row-tight wrap" style={{ gap: 8, alignItems: "flex-end" }}>
              <Field label="Customer promised to pay by">
                <Input type="date" value={pauseTo} onChange={(e) => setPauseTo(e.target.value)} />
              </Field>
              <Button size="sm" onClick={() => void onSave({ ...bill, pausedUntil: pauseTo }, `Reminders paused until ${fmtDate(pauseTo)}`)}>
                Pause until then
              </Button>
              {bill.pausedUntil ? (
                <Button size="sm" tone="quiet" onClick={() => void onSave({ ...bill, pausedUntil: null }, "Reminders resumed")}>Resume now</Button>
              ) : null}
            </div>
            <label className="pt-check">
              <input
                type="checkbox"
                checked={bill.remindersOn}
                onChange={(e) => void onSave({ ...bill, remindersOn: e.target.checked }, e.target.checked ? "Reminders on" : "Reminders off for this bill")}
              />
              Automatic reminders for this bill
            </label>
          </>
        ) : null}

        <div className="pt-section-title">Reminder timeline</div>
        {skippedCount > 0 ? (
          <div className="field-hint" style={{ marginBottom: "var(--gap)" }}>
            {skippedCount} earlier step(s) were passed before this bill was tracked (or while paused) — only the latest one due is ever sent, never a backlog.
          </div>
        ) : null}
        <ol className="pt-timeline">
          {visibleSteps.map((o) => {
            const key = stepKey(o);
            const hits = logs.filter((l) => l.step === key);
            const sent = hits.find((h) => h.state === "sent");
            const failed = hits.find((h) => h.state === "failed");
            const onDate = dueDateFor(bill.dueDate, o);
            const passed = onDate < today || (onDate === today && hits.length > 0);
            const isNext = next === today ? dueNow?.key === key : next === onDate;
            const cls = sent ? "is-sent" : failed ? "is-failed" : isNext ? "is-next" : passed ? "is-skipped" : "";
            return (
              <li key={key} className={"pt-step " + cls}>
                <span className="pt-dot" />
                <div className="pt-step-title">{stepLabel(o)} · {TONE_LABEL[toneFor(o, settings.schedule)]}</div>
                <div className="pt-step-meta">
                  {fmtDate(onDate)}
                  {hits.map((h) => (
                    <span key={h.id}> · {h.channel === "whatsapp" ? "WhatsApp" : "Email"} {h.state}{h.error ? ` — ${h.error}` : ""}</span>
                  ))}
                  {!hits.length && isNext ? (next === today ? " · goes out today at 9:30 am" : " · next") : ""}
                </div>
              </li>
            );
          })}
          {manual.map((h) => (
            <li key={h.id} className={"pt-step " + (h.state === "sent" ? "is-sent" : h.state === "failed" ? "is-failed" : "")}>
              <span className="pt-dot" />
              <div className="pt-step-title">Sent by hand · {h.channel === "whatsapp" ? "WhatsApp" : "Email"}</div>
              <div className="pt-step-meta">{fmtDate(h.sentOn)} · {h.state}{h.error ? ` — ${h.error}` : ""} · to {h.sendTo}</div>
            </li>
          ))}
        </ol>

        {!closed ? (
          <div className="row-tight wrap" style={{ gap: 8, marginTop: "var(--gap-wide)" }}>
            <Button size="sm" tone="quiet" onClick={() => void onSave({ ...bill, status: "paid" }, `${bill.invoiceNo} marked paid`)}>Mark as paid</Button>
            <Button size="sm" tone="quiet" onClick={() => void onSave({ ...bill, status: "written_off" }, `${bill.invoiceNo} written off — reminders stopped`)}>Write off</Button>
          </div>
        ) : (
          <Button size="sm" tone="quiet" onClick={() => void onSave({ ...bill, status: "open" }, `${bill.invoiceNo} reopened`)}>Reopen bill</Button>
        )}

        {/* The document the customer is holding. A bill raised outside the
            CRM has no PDF of its own to redraw, so this upload is the only
            copy there will ever be — and the person taking a call about a
            disputed reminder is looking at this panel. */}
        <BillInvoice billId={bill.id} ownerId={bill.ownerId} currentUser={currentUser} />

        {bill.notes ? (
          <>
            <div className="pt-section-title">Notes</div>
            <div style={{ whiteSpace: "pre-wrap" }}>{bill.notes}</div>
          </>
        ) : null}

      </div>
    </Modal>
  );
}


import { useEffect, useRef, useState } from "react";
import { Button, Field, Input, Select } from "../../components/primitives";
import { Modal } from "../../components/Modal";
import { useToast } from "../../components/Toast";
import {
  previewRenewalEmail, RenewalEmailError, sendRenewalEmail, STEP_LABELS, suggestedStep,
} from "../../data/renewalEmail";
import type { Subscription } from "../../domain/subscriptions/expiry";

/**
 * Sending a renewal reminder now, and seeing what it says first.
 *
 * ── WHAT THIS SCREEN IS ANSWERING ────────────────────────────────────
 *
 * "There is no option to send a renewal email." There was not: the row
 * offered a WhatsApp button and nothing for email, because email was
 * automatic — 60, 30 and 7 days out, from a job nobody can see.
 *
 * Then: having to choose "30 days before expiry" to send something today
 * is not sending on demand, it is picking which scheduled notice to fake.
 * So there is a fourth wording that claims no deadline, and it is the
 * default, because somebody who opened this dialog is sending now.
 *
 * ── WHY THE BODY IS SHOWN AND NOT JUST DESCRIBED ─────────────────────
 *
 * An on-demand send is usually the end of a conversation — a call, a
 * meeting, a reply that went astray — and the sentence that fits it is the
 * one the salesperson would have written. So the wording arrives from the
 * server, in full, and can be edited before it goes.
 *
 * IT IS THE REAL TEXT, from the same render that sends. A preview built
 * any other way is a preview of a different email, and the difference only
 * shows up in a customer's inbox.
 *
 * WHAT CANNOT BE EDITED is the rest: the licence details, the signature,
 * the company footer and the line saying the message was generated. Editing
 * the body is writing a covering note, not composing a different email, and
 * a reminder still has to say which licence it is about.
 */
export function SendRenewalEmailDialog({
  sub, daysLeft, customerEmail, ccOnFile, onClose,
}: {
  sub: Subscription;
  /** Days until it lapses, shown so the sender knows where they are. */
  daysLeft: number | null;
  customerEmail?: string;
  /** Their standing Cc list, exactly as typed on the customer record. */
  ccOnFile?: string;
  onClose: () => void;
}) {
  const toast = useToast();
  const [step, setStep] = useState<number>(suggestedStep(daysLeft));
  const [extra, setExtra] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);

  /* Whether the person has changed the wording. Once they have, switching
     step must NOT overwrite it — losing somebody's typing because they
     looked at another option is the sort of thing that stops them trusting
     the box at all. */
  const edited = useRef(false);

  const noAddress = !String(customerEmail ?? "").includes("@");

  useEffect(() => {
    if (noAddress) { setLoading(false); return; }
    let live = true;
    setLoading(true);
    previewRenewalEmail({ subscriptionId: sub.id, step })
      .then((p) => {
        if (!live || edited.current) return;
        setSubject(p.subject);
        setBody(p.body);
      })
      .catch((err) => {
        if (!live) return;
        toast(err instanceof RenewalEmailError ? err.message : "That reminder could not be read.", "bad");
      })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
    /* `toast` is stable and `sub.id` cannot change while this is open. */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, sub.id, noAddress]);

  const send = async () => {
    setSending(true);
    try {
      const out = await sendRenewalEmail({
        subscriptionId: sub.id,
        step,
        subject,
        body,
        cc: extra.split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean),
      });
      /* The addresses the SERVER accepted. It drops what it will not send
         to, and a confirmation that counted a typo is one somebody acts
         on. */
      toast(
        out.cc.length
          ? `Reminder sent to ${out.to}, copied to ${out.cc.length} other${out.cc.length === 1 ? "" : "s"}.`
          : `Reminder sent to ${out.to}.`,
        "good",
      );
      onClose();
    } catch (err) {
      toast(err instanceof RenewalEmailError ? err.message : "That reminder could not be sent.", "bad");
    } finally {
      setSending(false);
    }
  };

  const left = Number.isFinite(Number(daysLeft)) ? Number(daysLeft) : null;

  return (
    <Modal
      open
      onClose={onClose}
      title="Send a renewal reminder"
      footer={
        <>
          <Button tone="quiet" onClick={onClose}>Cancel</Button>
          <Button tone="primary" onClick={send} disabled={sending || loading || noAddress || !body.trim()}>
            {sending ? "Sending…" : "Send now"}
          </Button>
        </>
      }
    >
      <div className="stack">
        {noAddress ? (
          /* Said here rather than after pressing Send. The server refuses
             this too, but finding out at the end is how somebody presses
             the button four times. */
          <div className="notice notice-warn" role="status">
            <strong>This customer has no email address on file.</strong> Add one on their
            record and the reminder can go out.
          </div>
        ) : (
          <p className="muted" style={{ margin: 0 }}>
            Goes to <strong>{customerEmail}</strong>
            {left !== null ? <> · {left} day{left === 1 ? "" : "s"} left on this licence</> : null}.
            {String(ccOnFile ?? "").trim()
              ? <> Copied to <strong>{ccOnFile}</strong>, from their customer record.</>
              : <> Nobody is copied — their standing list is on the customer record, under “more contact details”.</>}
          </p>
        )}

        <Field
          label="Wording"
          hint="“Send now” claims no deadline. The other three are the scheduled reminders, worded for that point in the term."
        >
          <Select
            value={String(step)}
            disabled={sending}
            onChange={(e) => { edited.current = false; setStep(Number(e.target.value)); }}
          >
            {STEP_LABELS.map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </Select>
        </Field>

        <Field label="Subject">
          <Input
            value={loading ? "Loading…" : subject}
            disabled={loading || sending || noAddress}
            onChange={(e) => { edited.current = true; setSubject(e.target.value); }}
          />
        </Field>

        {/* THE REAL TEXT, not a description of it. Edit it and that is what
            leaves; the licence details, signature and footer are added
            around it either way. */}
        <Field
          label="Message"
          hint="Edit freely — a blank line starts a new paragraph. The licence details, your signature and the company footer are added automatically."
        >
          <textarea
            className="input"
            rows={10}
            style={{ resize: "vertical", fontFamily: "inherit", lineHeight: 1.5 }}
            value={loading ? "Loading the wording…" : body}
            disabled={loading || sending || noAddress}
            onChange={(e) => { edited.current = true; setBody(e.target.value); }}
          />
        </Field>

        <Field
          label="Copy anybody else, just this once"
          hint="Separate with commas. This does not change the customer's standing list."
        >
          <Input
            value={extra}
            disabled={sending}
            onChange={(e) => setExtra(e.target.value)}
            placeholder="procurement@theircompany.com"
          />
        </Field>
      </div>
    </Modal>
  );
}

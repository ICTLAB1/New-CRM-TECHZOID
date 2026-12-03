import { useState } from "react";
import { Button, Field, Input, Select } from "../../components/primitives";
import { Modal } from "../../components/Modal";
import { useToast } from "../../components/Toast";
import {
  RENEWAL_STEPS, RenewalEmailError, sendRenewalEmail, suggestedStep,
} from "../../data/renewalEmail";
import type { Subscription } from "../../domain/subscriptions/expiry";

/**
 * Sending a renewal reminder now, rather than waiting for the job.
 *
 * ── WHAT THIS SCREEN IS ANSWERING ────────────────────────────────────
 *
 * "There is no option to send a renewal email." There was not: the row
 * offered a WhatsApp button and nothing for email, because email was
 * automatic — 60, 30 and 7 days out, from a job nobody can see. Which is
 * right for the ninety per cent and useless for the renewal that is 34 days
 * away and being discussed today.
 *
 * ── AND WHO IS COPIED ────────────────────────────────────────────────
 *
 * The other half of the same complaint. The customer's standing Cc list
 * lives on their record, which is the right home for it — it is the same
 * people every time — and the wrong place to discover it from here. So this
 * says plainly that the stored list is used, and takes extra addresses for
 * this one send without touching what is stored.
 *
 * WHAT IT DOES NOT DO IS DECIDE ANY OF IT. The server renders the wording,
 * merges the lists, drops what is not an address and refuses a subscription
 * that is not the sender's. This dialog is a convenience; see
 * supabase/074_may_remind_renewal.sql for the rule.
 */
export function SendRenewalEmailDialog({
  sub, daysLeft, customerEmail, ccOnFile, onClose,
}: {
  sub: Subscription;
  /** Days until it lapses, to pick the reminder that fits. */
  daysLeft: number | null;
  /** What the customer record holds, so the dialog can say where it goes
   *  rather than make somebody open another screen to find out. */
  customerEmail?: string;
  /** Their standing Cc list, exactly as typed on the customer record. */
  ccOnFile?: string;
  onClose: () => void;
}) {
  const toast = useToast();
  const [step, setStep] = useState<number>(suggestedStep(daysLeft));
  const [extra, setExtra] = useState("");
  const [sending, setSending] = useState(false);

  const send = async () => {
    setSending(true);
    try {
      const out = await sendRenewalEmail({
        subscriptionId: sub.id,
        step,
        cc: extra.split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean),
      });
      /* The addresses the SERVER accepted, not the ones that were typed. It
         drops anything that is not an address, and a confirmation that
         counted the typo would be a lie the sender acts on. */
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

  const noAddress = !String(customerEmail ?? "").includes("@");

  return (
    <Modal
      open
      onClose={onClose}
      title="Send a renewal reminder"
      footer={
        <>
          <Button tone="quiet" onClick={onClose}>Cancel</Button>
          <Button tone="primary" onClick={send} disabled={sending || noAddress}>
            {sending ? "Sending…" : "Send now"}
          </Button>
        </>
      }
    >
      <div className="stack">
        {noAddress ? (
          /* Said here rather than after pressing Send. The server refuses
             this too, but finding out at the end of the job is how somebody
             presses the button four times. */
          <div className="notice notice-warn" role="status">
            <strong>This customer has no email address on file.</strong> Add one on their
            record and the reminder can go out.
          </div>
        ) : (
          <p className="muted" style={{ margin: 0 }}>
            Goes to <strong>{customerEmail}</strong>.
            {String(ccOnFile ?? "").trim()
              ? <> Copied to <strong>{ccOnFile}</strong>, from their customer record.</>
              : <> Nobody is copied — their standing list is on the customer record, under “more contact details”.</>}
          </p>
        )}

        {/* THE WORDING IS THE STEP. There is no text for "34 days", so
            this chooses which of the three written reminders to send
            rather than inventing a fourth. It opens on the one that fits:
            the nearest step not already behind the renewal. */}
        <Field
          label="Which reminder"
          hint="The same wording the automatic reminder uses at that point."
        >
          <Select value={String(step)} onChange={(e) => setStep(Number(e.target.value))}>
            {RENEWAL_STEPS.map((s) => (
              <option key={s} value={s}>{s} days before expiry</option>
            ))}
          </Select>
        </Field>

        <Field
          label="Copy anybody else, just this once"
          hint="Separate with commas. This does not change the customer's standing list."
        >
          <Input
            value={extra}
            onChange={(e) => setExtra(e.target.value)}
            placeholder="procurement@theircompany.com"
          />
        </Field>
      </div>
    </Modal>
  );
}

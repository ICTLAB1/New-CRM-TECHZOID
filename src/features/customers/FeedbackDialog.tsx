import { useEffect, useMemo, useState } from "react";
import { Modal } from "../../components/Modal";
import { Button, Field, Input } from "../../components/primitives";
import type { Customer } from "../../domain/customers/customer";
import {
  DEFAULT_PRODUCT, DEFAULT_TEMPLATE, productFor, renderFeedbackEmail,
  type FeedbackTemplate, type ProductSource,
} from "../../domain/feedback/template";
import {
  agoLabel, askedRecently, splitForBulk, type FeedbackRequest,
} from "../../domain/feedback/history";

/**
 * Asking a customer for a Google or Trustpilot review.
 *
 * NOTHING LEAVES WITHOUT SOMEBODY READING IT. The message is shown exactly
 * as it will arrive — same renderer, same inputs — and Send is the only
 * thing that sends. That is not politeness: this message goes out from a
 * salesperson's own mailbox, over their name, to a customer who already
 * paid them. A template with a placeholder left in it, or the wrong
 * product named, is theirs to answer for, so it is theirs to see first.
 *
 * ASKING TWICE IS THE FAILURE MODE, not failing to ask. A review request
 * is a favour; the second one inside a quarter is a nuisance and loses the
 * review that the first might have earned. So the ninety-day history is in
 * front of the sender before they click, a bulk send drops those customers
 * unless somebody deliberately puts them back, and every attempt is
 * written down whether it succeeds or not.
 */

export interface FeedbackDialogProps {
  open: boolean;
  /** One customer, or several for a bulk send. */
  customers: Customer[];
  /** Everything already asked, for the ninety-day guard and the warning. */
  requests: readonly FeedbackRequest[];
  /** Won quotations and orders, for guessing what they bought. */
  documents?: readonly ProductSource[];
  template?: FeedbackTemplate;
  /** Null when this person has not connected a mailbox. */
  mailbox: { email: string } | null | undefined;
  /** True until the mailbox has been looked up. */
  checkingMailbox?: boolean;
  sending?: boolean;
  /** How far through a bulk send, for the progress line. */
  progress?: { done: number; total: number } | null;
  onSend: (recipients: { customerId: string; to: string; cc?: string; product: string }[]) => void;
  onConnectMailbox?: () => void;
  onClose: () => void;
}

export function FeedbackDialog({
  open, customers, requests, documents = [], template = DEFAULT_TEMPLATE,
  mailbox, checkingMailbox, sending, progress, onSend, onConnectMailbox, onClose,
}: FeedbackDialogProps) {
  const many = customers.length > 1;
  const one = customers[0];

  const [to, setTo] = useState("");
  const [cc, setCc] = useState("");
  const [product, setProduct] = useState("");
  /* The second confirm for a customer asked recently, and the deliberate
     choice to include them in a bulk send. Both reset per opening. */
  const [acknowledged, setAcknowledged] = useState(false);
  const [includeRecent, setIncludeRecent] = useState(false);

  useEffect(() => {
    if (!open) return;
    setAcknowledged(false);
    setIncludeRecent(false);
    setCc("");
    setTo(String(one?.email ?? "").trim());
    setProduct(one ? productFor(one.id, documents) || DEFAULT_PRODUCT : DEFAULT_PRODUCT);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, one?.id]);

  const recent = one && !many ? askedRecently(requests, one.id) : null;

  const bulk = useMemo(
    () => splitForBulk(customers.map((c) => c.id), requests, { includeRecent }),
    [customers, requests, includeRecent],
  );

  /* Who would actually be written to, with an address. A customer with no
     email cannot be asked, and saying so here beats a failure per row. */
  const bulkRecipients = useMemo(
    () => bulk.send
      .map((id) => customers.find((c) => c.id === id))
      .filter((c): c is Customer => !!c)
      .map((c) => ({ customer: c, to: String(c.email ?? "").trim() })),
    [bulk.send, customers],
  );
  const bulkSendable = bulkRecipients.filter((r) => r.to);
  const bulkNoEmail = bulkRecipients.filter((r) => !r.to);

  /* The preview. Built by the renderer that builds the message, from the
     same inputs, so the two cannot drift. For a bulk send it is the first
     recipient — one sample, named as a sample. */
  const sampleFor = many ? bulkSendable[0]?.customer : one;
  const preview = useMemo(
    () => renderFeedbackEmail(template, {
      contact: sampleFor?.contact,
      company: sampleFor?.company,
      product: many
        ? (sampleFor ? productFor(sampleFor.id, documents) || DEFAULT_PRODUCT : DEFAULT_PRODUCT)
        : product,
    }),
    [template, sampleFor, product, many, documents],
  );

  if (!open || !one) return null;

  const noMailbox = !checkingMailbox && !mailbox;
  const blockedByRecent = !!recent && !acknowledged;
  const nothingToSend = many ? bulkSendable.length === 0 : !to.trim();
  const canSend = !noMailbox && !sending && !blockedByRecent && !nothingToSend;

  const send = () => {
    if (!canSend) return;
    if (many) {
      onSend(bulkSendable.map((r) => ({
        customerId: r.customer.id,
        to: r.to,
        cc: cc.trim() || undefined,
        product: productFor(r.customer.id, documents) || DEFAULT_PRODUCT,
      })));
    } else {
      onSend([{ customerId: one.id, to: to.trim(), cc: cc.trim() || undefined, product: product.trim() || DEFAULT_PRODUCT }]);
    }
  };

  const sendLabel = sending
    ? (progress ? `Sending ${progress.done} of ${progress.total}…` : "Sending…")
    : many
    ? `Send to ${bulkSendable.length} customer${bulkSendable.length === 1 ? "" : "s"}`
    : "Send";

  return (
    <Modal
      open={open}
      title={many ? "Request feedback from several customers" : "Request feedback"}
      description={many ? `${customers.length} selected` : (one.company || one.contact || "")}
      onClose={onClose}
      onSubmit={canSend ? send : undefined}
      canSubmit={canSend}
      footer={
        <>
          <Button tone="quiet" onClick={onClose} disabled={sending}>Cancel</Button>
          <Button tone="primary" onClick={send} disabled={!canSend}>{sendLabel}</Button>
        </>
      }
    >
      <div className="stack">
        {/* NO MAILBOX IS A DEAD END UNLESS IT SAYS WHERE TO GO. Failing at
            the moment of sending, with "could not send", teaches somebody
            that the button is broken. */}
        {noMailbox ? (
          <div className="notice notice-warn" role="status">
            <strong>No mailbox connected.</strong> This message would be sent from your own
            Microsoft 365 account, and yours is not connected yet.
            {onConnectMailbox ? (
              <> <Button size="sm" tone="quiet" onClick={onConnectMailbox}>Connect a mailbox</Button></>
            ) : null}
          </div>
        ) : null}

        {/* THE WARNING COMES BEFORE THE BUTTON, not after the send. */}
        {recent ? (
          <div className="notice notice-warn" role="status">
            <strong>Last requested {agoLabel(recent.sentAt)}.</strong>{" "}
            A second request inside three months reads as pestering rather than as a reminder.
            <div style={{ marginTop: 8 }}>
              <label className="check">
                <input
                  type="checkbox"
                  checked={acknowledged}
                  onChange={(e) => setAcknowledged(e.target.checked)}
                />{" "}
                Ask them again anyway
              </label>
            </div>
          </div>
        ) : null}

        {many ? (
          <>
            {bulk.skipped.length > 0 ? (
              <div className="notice" role="status">
                <strong>{bulk.skipped.length} skipped</strong> — asked within the last 90 days.
                <div style={{ marginTop: 8 }}>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={includeRecent}
                      onChange={(e) => setIncludeRecent(e.target.checked)}
                    />{" "}
                    Include them anyway
                  </label>
                </div>
              </div>
            ) : null}

            {bulkNoEmail.length > 0 ? (
              <div className="notice notice-warn" role="status">
                <strong>{bulkNoEmail.length} have no email address</strong> and cannot be asked:{" "}
                {bulkNoEmail.map((r) => r.customer.company).filter(Boolean).join(", ")}
              </div>
            ) : null}

            <Field label={`Recipients (${bulkSendable.length})`} hint="One separate email each — nobody is put in the same To or Cc as another customer.">
              <div className="scroll" style={{ maxHeight: 150 }}>
                <ul className="plain-list">
                  {bulkSendable.map((r) => (
                    <li key={r.customer.id} className="row" style={{ justifyContent: "space-between", gap: 8 }}>
                      <span>{r.customer.company || r.customer.contact}</span>
                      <span className="muted mono">{r.to}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </Field>
          </>
        ) : (
          <>
            <Field label="To" hint="The contact on this customer's record. Change it to write to somebody else there.">
              <Input type="email" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To" />
            </Field>
            <Field label="Product" hint="Taken from their most recent won quotation or order. Edit it if that is not what they would call it.">
              <Input value={product} onChange={(e) => setProduct(e.target.value)} aria-label="Product" />
            </Field>
          </>
        )}

        <Field label="Cc" hint="Optional. Added to every message in this send.">
          <Input type="email" value={cc} onChange={(e) => setCc(e.target.value)} aria-label="Cc" />
        </Field>

        <Field label={many ? "Sample — this is what the first recipient receives" : "This is the email that will be sent"}>
          <div className="mail-preview">
            <div className="mail-preview-subject"><strong>Subject:</strong> {preview.subject}</div>
            <div className="mail-preview-body">{preview.text}</div>
          </div>
        </Field>
      </div>
    </Modal>
  );
}

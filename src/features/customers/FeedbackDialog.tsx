import { useCallback, useEffect, useMemo, useState } from "react";
import { Modal } from "../../components/Modal";
import { Button, Field, Input, Tabs } from "../../components/primitives";
import type { WhatsAppPreview } from "../../data/whatsapp";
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
  onSend: (
    recipients: { customerId: string; to: string; cc?: string; product: string }[],
    channel: "email" | "whatsapp",
  ) => void;
  /** Ask the server what the WhatsApp message would say, and whether it
   *  may be sent at all. Absent where WhatsApp is not configured. */
  previewWhatsApp?: (customerId: string) => Promise<WhatsAppPreview>;
  onConnectMailbox?: () => void;
  onClose: () => void;
}

export function FeedbackDialog({
  open, customers, requests, documents = [], template = DEFAULT_TEMPLATE,
  mailbox, checkingMailbox, sending, progress, onSend, onConnectMailbox, onClose, previewWhatsApp,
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
  const [channel, setChannel] = useState<"email" | "whatsapp">("email");
  /* What the server says the WhatsApp message would be, for the sample
     recipient. undefined while it is being asked. */
  const [waPreview, setWaPreview] = useState<WhatsAppPreview | null | undefined>(undefined);

  useEffect(() => {
    if (!open) return;
    setAcknowledged(false);
    setIncludeRecent(false);
    setCc("");
    setChannel("email");
    setTo(String(one?.email ?? "").trim());
    setProduct(one ? productFor(one.id, documents) || DEFAULT_PRODUCT : DEFAULT_PRODUCT);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, one?.id]);

  const recent = one && !many ? askedRecently(requests, one.id) : null;

  const bulk = useMemo(
    () => splitForBulk(customers.map((c) => c.id), requests, { includeRecent }),
    [customers, requests, includeRecent],
  );

  /* Who could actually be reached, WHICH DEPENDS ON THE CHANNEL. An email
     needs an email address; a WhatsApp message needs a number, and the
     number is `whatsappPhone` or, when that is empty, `phone` — the same
     two fields in the same order that the server reads (whatsappNumberOf
     in netlify/lib/whatsappConsent.mjs).

     Filtering a WhatsApp send by email address — which this did, because
     email was the only channel when it was written — dropped every
     customer who is on WhatsApp but has no email on file, and then told
     the sender those customers "have no email address and cannot be
     asked". For a reseller whose smaller trade customers are reachable on
     WhatsApp and nowhere else, that is most of the reason to have the
     channel at all.

     CONSENT IS STILL NOT JUDGED HERE, and must not be. Having a number is
     not permission to use it — the tick is, and only the server reads it.
     This answers the narrower question of whether there is anywhere to
     send, so the sender is not handed a list that is wrong on its face.
     Refusals come back per row from the server, which is the only side
     that can give them. */
  const addressOf = useCallback(
    (c: Customer) => (channel === "whatsapp"
      ? (String(c.whatsappPhone ?? "").trim() || String(c.phone ?? "").trim())
      : String(c.email ?? "").trim()),
    [channel],
  );

  const bulkRecipients = useMemo(
    () => bulk.send
      .map((id) => customers.find((c) => c.id === id))
      .filter((c): c is Customer => !!c)
      .map((c) => ({ customer: c, to: addressOf(c) })),
    [bulk.send, customers, addressOf],
  );
  const bulkSendable = bulkRecipients.filter((r) => r.to);
  const bulkUnreachable = bulkRecipients.filter((r) => !r.to);

  /* THE WORDING COMES FROM META, NOT FROM HERE. A WhatsApp template is
     approved text with numbered blanks; this side knows its name and
     nothing else. Asking the server means the preview shows the sentence
     the customer will actually read, and shows the refusal — no consent,
     no number, blanks that do not match the approved count — in the same
     place and before anybody presses Send. */
  const sampleId = many ? customers.find((c) => bulk.send.includes(c.id))?.id : one?.id;
  useEffect(() => {
    if (!open || channel !== "whatsapp" || !previewWhatsApp || !sampleId) { setWaPreview(undefined); return; }
    let live = true;
    setWaPreview(undefined);
    previewWhatsApp(sampleId)
      .then((result) => { if (live) setWaPreview(result); })
      .catch(() => { if (live) setWaPreview(null); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, channel, sampleId]);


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

  const onWhatsApp = channel === "whatsapp";
  /* Only the email path needs a mailbox; WhatsApp goes from the company's
     own number on the server. */
  const noMailbox = !onWhatsApp && !checkingMailbox && !mailbox;
  /* The server's own reason, shown verbatim rather than guessed at. */
  const waBlocked = onWhatsApp
    ? (waPreview === null
        ? "WhatsApp could not be reached to check this message."
        : waPreview?.blocked || waPreview?.wordingProblem || "")
    : "";
  const blockedByRecent = !!recent && !acknowledged;

  const canSend = !noMailbox && !waBlocked && !sending && !blockedByRecent
    && !(onWhatsApp && waPreview === undefined)
    && !(many ? bulkSendable.length === 0 : (onWhatsApp ? !sampleId : !to.trim()));

  const send = () => {
    if (!canSend) return;
    if (many) {
      onSend(bulkSendable.map((r) => ({
        customerId: r.customer.id,
        to: r.to,
        cc: cc.trim() || undefined,
        product: productFor(r.customer.id, documents) || DEFAULT_PRODUCT,
      })), channel);
    } else {
      onSend(
        [{
          customerId: one.id,
          /* On WhatsApp the number is the server's to know; what is
             recorded is what it reports back. */
          to: onWhatsApp ? String(waPreview?.to ?? "") : to.trim(),
          cc: onWhatsApp ? undefined : (cc.trim() || undefined),
          product: product.trim() || DEFAULT_PRODUCT,
        }],
        channel,
      );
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

        {/* THE CHOICE, AND IT IS NOT A PREFERENCE. Email goes from this
            person's own Microsoft mailbox and says whatever the template
            in Settings says; WhatsApp goes from the company's number and
            says only what Meta has approved. They are different messages
            with different rules, so the dialog shows which one is being
            sent rather than hiding it behind a setting. */}
        {previewWhatsApp ? (
          <Tabs
            tabs={[{ id: "email", label: "Email" }, { id: "whatsapp", label: "WhatsApp" }]}
            active={channel}
            onChange={(id) => setChannel(id)}
          />
        ) : null}

        {onWhatsApp ? (
          <>
            {waBlocked ? (
              <div className="notice notice-warn" role="status">
                <strong>This cannot be sent on WhatsApp.</strong> {waBlocked}
              </div>
            ) : null}
            <Field
              label={many ? "Sample — the approved wording, as the first recipient receives it" : "The approved wording, as WhatsApp will send it"}
              hint="Set by the template Meta approved. The CRM fills the name and the company; it cannot change the words."
            >
              <div className="mail-preview">
                <div className="mail-preview-body">
                  {waPreview === undefined
                    ? "Asking WhatsApp what this message says…"
                    : (waPreview?.body || waPreview?.values?.join(" · ") || "The wording could not be read from WhatsApp.")}
                </div>
              </div>
            </Field>
            {waPreview?.to ? (
              <p className="field-hint" style={{ marginTop: 0 }}>Sending to {waPreview.to}.</p>
            ) : null}
          </>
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

            {/* NAMES THE THING THAT IS ACTUALLY MISSING. On the WhatsApp
                tab these customers have no number, not no email address,
                and telling a sender to go and find an email for somebody
                they are about to message on WhatsApp sends them to fix the
                wrong field. */}
            {bulkUnreachable.length > 0 ? (
              <div className="notice notice-warn" role="status">
                <strong>
                  {bulkUnreachable.length} have no {onWhatsApp ? "phone number" : "email address"}
                </strong>{" "}
                and cannot be asked:{" "}
                {bulkUnreachable.map((r) => r.customer.company).filter(Boolean).join(", ")}
              </div>
            ) : null}

            <Field
              label={`Recipients (${bulkSendable.length})`}
              hint={onWhatsApp
                ? "One message each, from the company's WhatsApp number. Anyone who has not agreed to WhatsApp updates is refused by WhatsApp itself and reported back."
                : "One separate email each — nobody is put in the same To or Cc as another customer."}
            >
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
        ) : onWhatsApp ? null : (
          <>
            <Field label="To" hint="The contact on this customer's record. Change it to write to somebody else there.">
              <Input type="email" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To" />
            </Field>
            <Field label="Product" hint="Taken from their most recent won quotation or order. Edit it if that is not what they would call it.">
              <Input value={product} onChange={(e) => setProduct(e.target.value)} aria-label="Product" />
            </Field>
          </>
        )}

        {onWhatsApp ? null : (
          <>
            <Field label="Cc" hint="Optional. Added to every message in this send.">
              <Input type="email" value={cc} onChange={(e) => setCc(e.target.value)} aria-label="Cc" />
            </Field>

            <Field label={many ? "Sample — this is what the first recipient receives" : "This is the email that will be sent"}>
              <div className="mail-preview">
                <div className="mail-preview-subject"><strong>Subject:</strong> {preview.subject}</div>
                <div className="mail-preview-body">{preview.text}</div>
              </div>
            </Field>
          </>
        )}
      </div>
    </Modal>
  );
}

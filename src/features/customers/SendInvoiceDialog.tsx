import { useMemo, useState } from "react";
import { Mail, MessageCircle } from "lucide-react";
import { Modal } from "../../components/Modal";
import { Button, Field, Input, Textarea } from "../../components/primitives";
import { useToast } from "../../components/Toast";
import { ccList, invoiceWhatsApp, planInvoiceDelivery } from "../../domain/customers/invoiceDelivery";
import { sendInvoiceToCustomer } from "../../data/invoiceSend";
import {
  composeInvoiceMessage, fileAsBase64, invoiceEmailBodies, type InvoiceBillFacts,
} from "./invoiceMessage";
import { moneyList } from "../../domain/currency/format";
import type { IntegrationsApi } from "../../integrations/api";
import { useInvoiceSender } from "./useInvoiceSender";

/**
 * Sending an invoice the accountant raised elsewhere — by hand.
 *
 * THE AUTOMATIC SEND HAPPENS WITHOUT THIS. An uploaded invoice goes to
 * the customer the moment its bill is saved; this dialog is what opens
 * when that could not happen — no address on the record, a mailbox that
 * refused — and what somebody opens deliberately to reword the letter or
 * add somebody to the Cc.
 *
 * So it is never the only way an invoice gets sent, and it is never
 * nothing: a failed automatic send lands here with the reason on it,
 * rather than in a toast that scrolls away.
 */

interface Props {
  open: boolean;
  bill: InvoiceBillFacts;
  /** The uploaded invoice itself, attached to the email. */
  file: File;
  currentUser: { id: string; name: string; email?: string; phone?: string };
  settings: Record<string, unknown>;
  companyId: string | null;
  api?: IntegrationsApi;
  /** Why this opened, when it opened because a send failed. */
  reason?: string;
  onClose: () => void;
}

export function SendInvoiceDialog({
  open, bill, file, currentUser, settings, companyId, api, reason, onClose,
}: Props) {
  const toast = useToast();

  /* WHICH MAILBOX THIS LEAVES FROM, and whether it may. Reported: "why
     invoice is getting send from my email.. it must go through accounts
     email". Null while the answer is still being fetched — sending
     before it arrives is what sent them from the wrong address. */
  const sender = useInvoiceSender(settings);

  const composed = useMemo(
    () => composeInvoiceMessage({ bill, currentUser, settings }),
    [bill, currentUser, settings],
  );

  const [to, setTo] = useState(composed.to);
  const [cc, setCc] = useState(composed.cc.join(", "));
  const [phone, setPhone] = useState(composed.phone);
  const [subject, setSubject] = useState(composed.subject);
  const [body, setBody] = useState(composed.body);
  const [wantEmail, setWantEmail] = useState(true);
  const [wantWhatsApp, setWantWhatsApp] = useState(true);
  const [busy, setBusy] = useState(false);

  const plan = planInvoiceDelivery({ email: to, phone, wantEmail, wantWhatsApp });
  const copies = ccList(cc, to);

  const whatsappPreview = invoiceWhatsApp({
    ...composed.facts,
    /* What WILL be said if the email goes — the plan on screen, not a
       guess about whether it will succeed. */
    emailedTo: plan.channels.includes("email") ? to.trim() : "",
  });

  const send = async () => {
    if (!api) { toast("Sending needs a deployed site.", "bad"); return; }
    if (!sender) { toast("Still checking which mailbox this goes from.", "warn"); return; }
    if (sender.from === "blocked" && wantEmail) { toast(sender.why, "bad"); return; }
    setBusy(true);
    try {
      const base64 = await fileAsBase64(file);
      const { message, html } = invoiceEmailBodies({
        body, sender: composed.sender, company: composed.company, attachmentName: file.name,
      });
      const result = await sendInvoiceToCustomer(api, {
        to, cc: copies, phone, subject,
        body: message, html,
        attachment: { base64, filename: file.name },
        companyId,
        fromAccountId: sender.from === "mailbox" ? sender.accountId : null,
        facts: composed.facts,
        wantEmail, wantWhatsApp,
      });

      toast(result.message, result.ok ? "good" : result.emailed || result.whatsapped ? "warn" : "bad");
      /* CLOSED ONLY WHEN SOMETHING WENT. A dialog that shuts on a total
         failure takes the typed message with it, and the invoice still
         has to reach the customer. */
      if (result.emailed || result.whatsapped) onClose();
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "bad");
    } finally {
      setBusy(false);
    }
  };

  if (!open) return null;

  return (
    <Modal
      open
      title="Send this invoice to the customer"
      description={`${bill.invoiceNo || file.name} · ${moneyList(bill.amount, bill.currency)}`}
      onClose={onClose}
      footer={
        <>
          <Button tone="quiet" onClick={onClose} disabled={busy}>Not now</Button>
          <Button
            tone="primary"
            loading={busy}
            /* NOT UNTIL THE FROM ADDRESS IS KNOWN. Sending first and
               finding out afterwards is what sent invoices from a
               salesperson's own mailbox. */
            disabled={plan.channels.length === 0 || !sender}
            onClick={() => void send()}
          >
            {plan.channels.length === 0 ? "Nowhere to send it"
              : !sender ? "Checking the sender…"
              : "Send it"}
          </Button>
        </>
      }
    >
      <div className="stack-wide">
        {/* Why this opened at all, when it opened by itself. */}
        {reason ? <div className="notice notice-bad"><span>{reason}</span></div> : null}

        {/* WHOSE ADDRESS THE CUSTOMER WILL SEE. Said before it goes, not
            discovered in their reply. */}
        {sender?.from === "mailbox" ? (
          <p className="muted" style={{ margin: 0 }}>
            Sending from <strong>{sender.email}</strong>. Replies go there, not to you.
          </p>
        ) : sender?.from === "blocked" ? (
          <div className="notice notice-bad"><span>{sender.why}</span></div>
        ) : sender ? (
          <p className="muted" style={{ margin: 0 }}>{sender.why}</p>
        ) : null}

        <div className="stack">
          <label className="check">
            <input type="checkbox" checked={wantEmail} onChange={(e) => setWantEmail(e.target.checked)} />
            <span><Mail size={14} /> Email it, with {file.name} attached</span>
          </label>
          <label className="check">
            <input type="checkbox" checked={wantWhatsApp} onChange={(e) => setWantWhatsApp(e.target.checked)} />
            <span><MessageCircle size={14} /> Message it on WhatsApp</span>
          </label>
          {plan.blocked.map((whyNot) => <p key={whyNot} className="field-msg">{whyNot}</p>)}
        </div>

        {wantEmail ? (
          <div className="stack">
            <Field label="To">
              <Input value={to} onChange={(e) => setTo(e.target.value)} placeholder="accounts@customer.example" />
            </Field>
            <Field
              label="Cc"
              hint={copies.length
                ? `Copying ${copies.join(", ")} — they can see each other and reply to all.`
                : "Their purchase manager, whoever approves the spend. Separate them with commas."}
            >
              <Input
                value={cc}
                onChange={(e) => setCc(e.target.value)}
                placeholder="purchase@customer.example, finance@customer.example"
              />
            </Field>
            <Field label="Subject">
              <Input value={subject} onChange={(e) => setSubject(e.target.value)} />
            </Field>
            <Field label="Message" hint="The wording comes from Settings. Edit it here for this one invoice.">
              <Textarea rows={12} value={body} onChange={(e) => setBody(e.target.value)} />
            </Field>
          </div>
        ) : null}

        {wantWhatsApp ? (
          <div className="stack">
            <Field label="Mobile" hint="With the country code.">
              <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91 98100 12345" />
            </Field>
            <Field label="WhatsApp message" hint="WhatsApp carries the facts; the file goes by email.">
              <p className="mail-preview-body">{whatsappPreview}</p>
            </Field>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}

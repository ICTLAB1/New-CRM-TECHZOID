import { useMemo, useState } from "react";
import { Mail, MessageCircle } from "lucide-react";
import { Modal } from "../../components/Modal";
import { Button, Field, Input, Textarea } from "../../components/primitives";
import { useToast } from "../../components/Toast";
import { senderNumber } from "../../domain/outreach/profileMail";
import {
  buildEmailHtml, buildEmailText,
  type EmailCompany, type EmailSender,
} from "../../domain/integrations/emailTemplate";
import { emailCompanyFrom } from "../../domain/integrations/emailIdentity";
import { readInvoiceEmail, renderInvoiceEmail } from "../../domain/documents/invoiceEmail";
import {
  cleanPhone, deliveryReport, invoiceWhatsApp, planInvoiceDelivery,
} from "../../domain/customers/invoiceDelivery";
import { moneyList } from "../../domain/currency/format";
import { fmtDate } from "../../domain/dates";
import { IntegrationError, type IntegrationsApi } from "../../integrations/api";

/**
 * Sending an invoice the accountant raised elsewhere.
 *
 * The file has already been read, checked and saved against a bill by the
 * time this opens. All that is left is the covering message, and the
 * decision this dialog exists to make explicit: WHO it goes to, on WHICH
 * channels, and with WHAT words — before it goes, not after.
 *
 * THE EMAIL CARRIES THE FILE. The upload is attached, so the customer gets
 * the document the accountant actually raised.
 *
 * WHATSAPP CARRIES THE FACTS. See domain/customers/invoiceDelivery for why
 * it cannot carry the file, and for the rule that the message never claims
 * otherwise.
 *
 * THE EMAIL IS SENT FIRST, DELIBERATELY. The WhatsApp message tells the
 * customer which inbox the copy went to, and it can only say that once the
 * email has actually gone — naming an address the message never reached is
 * how somebody spends an afternoon searching for an invoice that is not
 * there.
 */

interface Props {
  open: boolean;
  /** The bill just created from the upload. */
  bill: {
    invoiceNo: string;
    invoiceDate: string;
    dueDate: string;
    amount: number;
    currency: string;
    contactName: string;
    email: string;
    phone: string;
    customerName: string;
  };
  /** The uploaded invoice itself, attached to the email. */
  file: File;
  currentUser: { id: string; name: string; email?: string; phone?: string };
  settings: Record<string, unknown>;
  companyId: string | null;
  api?: IntegrationsApi;
  onClose: () => void;
}

/** The upload, as a mail API wants it. */
async function asBase64(file: File): Promise<string> {
  const reader = new FileReader();
  const dataUri: string = await new Promise((resolve, reject) => {
    reader.onerror = () => reject(new Error("That file could not be read for sending."));
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.readAsDataURL(file);
  });
  const comma = dataUri.indexOf(",");
  if (comma < 0) throw new Error("That file could not be read for sending.");
  return dataUri.slice(comma + 1);
}

export function SendInvoiceDialog({
  open, bill, file, currentUser, settings, companyId, api, onClose,
}: Props) {
  const toast = useToast();

  const company: EmailCompany = useMemo(() => emailCompanyFrom(settings), [settings]);
  const sender: EmailSender = useMemo(() => ({
    name: currentUser.name,
    email: currentUser.email ?? "",
    phone: senderNumber(currentUser.phone, settings["phone"]).number,
  }), [currentUser, settings]);

  const amount = moneyList(bill.amount, bill.currency);
  const invoiceDate = bill.invoiceDate ? fmtDate(bill.invoiceDate) : "";
  const dueDate = bill.dueDate ? fmtDate(bill.dueDate) : "";

  /* The same template the CRM's own invoices send themselves with, so a
     customer billed from Tally this month and from the CRM next month gets
     one voice rather than two. */
  const drafted = useMemo(() => renderInvoiceEmail(readInvoiceEmail(settings).template, {
    contact: bill.contactName,
    company: bill.customerName,
    invoiceNo: bill.invoiceNo,
    amount,
    date: invoiceDate,
    dueDate,
    us: company.name ?? "",
  }), [settings, bill, amount, invoiceDate, dueDate, company.name]);

  const [to, setTo] = useState(bill.email);
  const [phone, setPhone] = useState(bill.phone);
  const [subject, setSubject] = useState(drafted.subject);
  const [body, setBody] = useState(drafted.body);
  const [wantEmail, setWantEmail] = useState(true);
  const [wantWhatsApp, setWantWhatsApp] = useState(true);
  const [busy, setBusy] = useState(false);

  const plan = planInvoiceDelivery({ email: to, phone, wantEmail, wantWhatsApp });

  const whatsappPreview = invoiceWhatsApp({
    invoiceNo: bill.invoiceNo,
    amount, date: invoiceDate, dueDate,
    us: company.name ?? "",
    contact: bill.contactName,
    /* The preview shows what WILL be said if the email goes, which is the
       plan on screen — not a guess about whether it will succeed. */
    emailedTo: plan.channels.includes("email") ? to.trim() : "",
  });

  const send = async () => {
    if (!api) { toast("Sending needs a deployed site.", "bad"); return; }
    setBusy(true);
    let emailed = "";
    let whatsapped = "";
    const failed: { channel: string; error: string }[] = [];

    try {
      if (plan.channels.includes("email")) {
        try {
          const base64 = await asBase64(file);
          const content = { body, sender, company, quotation: null, attachmentName: file.name };
          await api.sendEmail({
            to: to.trim(),
            subject,
            message: buildEmailText(content),
            html: buildEmailHtml(content),
            attachment: { base64, filename: file.name },
            companyId,
          });
          emailed = to.trim();
        } catch (err) {
          failed.push({
            channel: "Email",
            error: err instanceof IntegrationError || err instanceof Error ? err.message : String(err),
          });
        }
      }

      if (plan.channels.includes("whatsapp")) {
        try {
          /* Rebuilt from what actually happened, not from the preview: if
             the email failed, the message must not say a copy was sent. */
          await api.sendWhatsApp(cleanPhone(phone), invoiceWhatsApp({
            invoiceNo: bill.invoiceNo,
            amount, date: invoiceDate, dueDate,
            us: company.name ?? "",
            contact: bill.contactName,
            emailedTo: emailed,
          }));
          whatsapped = cleanPhone(phone);
        } catch (err) {
          failed.push({
            channel: "WhatsApp",
            error: err instanceof IntegrationError || err instanceof Error ? err.message : String(err),
          });
        }
      }

      const report = deliveryReport({ emailed, whatsapped, failed, blocked: plan.blocked });
      toast(report.message, report.ok ? "good" : emailed || whatsapped ? "warn" : "bad");
      /* CLOSED ONLY WHEN SOMETHING WENT. A dialog that shuts on a total
         failure takes the typed message with it, and the invoice still has
         to reach the customer. */
      if (emailed || whatsapped) onClose();
    } finally {
      setBusy(false);
    }
  };

  if (!open) return null;

  return (
    <Modal
      open
      title="Send this invoice to the customer"
      description={`${bill.invoiceNo || file.name} · ${amount}`}
      onClose={onClose}
      footer={
        <>
          <Button tone="quiet" onClick={onClose} disabled={busy}>Not now</Button>
          <Button
            tone="primary"
            loading={busy}
            disabled={plan.channels.length === 0}
            onClick={() => void send()}
          >
            {plan.channels.length === 0 ? "Nowhere to send it" : "Send it"}
          </Button>
        </>
      }
    >
      <div className="stack-wide">
        <div className="stack">
          <label className="check">
            <input type="checkbox" checked={wantEmail} onChange={(e) => setWantEmail(e.target.checked)} />
            <span><Mail size={14} /> Email it, with {file.name} attached</span>
          </label>
          <label className="check">
            <input type="checkbox" checked={wantWhatsApp} onChange={(e) => setWantWhatsApp(e.target.checked)} />
            <span><MessageCircle size={14} /> Message it on WhatsApp</span>
          </label>
          {plan.blocked.map((why) => <p key={why} className="field-msg">{why}</p>)}
        </div>

        {wantEmail ? (
          <div className="stack">
            <Field label="To">
              <Input value={to} onChange={(e) => setTo(e.target.value)} placeholder="accounts@customer.example" />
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

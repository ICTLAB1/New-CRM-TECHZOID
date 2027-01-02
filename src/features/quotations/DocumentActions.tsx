import { useEffect, useMemo, useRef, useState } from "react";
import { mySendingAccounts, type SendingAccount } from "../../data/outreach";
import { Button } from "../../components/primitives";
import { senderNumber } from "../../domain/outreach/profileMail";
import { useToast } from "../../components/Toast";
import { branchSend } from "../../domain/customers/branchSender";
import { armFor } from "../../domain/company/arms";
import { Confirm, Modal } from "../../components/Modal";
import { Field, Input, Select, Textarea } from "../../components/primitives";
import { WhatsAppDialog } from "../integrations/WhatsAppDialog";
import { SendWhatsAppDialog } from "../whatsapp/SendWhatsAppDialog";
import { notifyWhatsApp } from "../../data/whatsapp";
import { approvedMessagesFor, sentMessageFor } from "../../domain/integrations/documentWhatsApp";
import { SendForInvoicing } from "../integrations/SendForInvoicing";
import { downloadPdf, pdfAttachment, previewPdf } from "../../documents/pdf/deliver";
import { useArabic } from "../../documents/pdf/useArabic";
import { canIssuePurchaseOrder, type ApprovalFacts } from "../../domain/purchasing/poApproval";
import { fmtCurrency } from "../../domain/currency/format";
import { amountInWordsForCurrency } from "../../domain/words/amountInWords";
import { fmtDate } from "../../domain/dates";
import type { DocImages } from "../../documents/pdf/render";
import type { DocType, DocumentModel } from "../../domain/documents/model";
import type { ComputedRow, DocumentTotals } from "../../domain/tax/types";
import type { SalesDocument } from "../../domain/documents/create";
import type { Customer } from "../../domain/customers/customer";
import { standingCc } from "../../domain/customers/invoiceDelivery";
import { IntegrationError, type IntegrationsApi } from "../../integrations/api";
import { emailCompanyFrom } from "../../domain/integrations/emailIdentity";
import {
  canBeFinal, finalOfferMessage, finalOfferSubject, isFinalOffer,
} from "../../domain/documents/finalOffer";
import {
  buildEmailHtml, buildEmailText,
  type EmailCompany, type EmailQuotation, type EmailSender,
} from "../../domain/integrations/emailTemplate";
import {
  bannerAllowed, bannerUrlFor, greetingFor, type FestiveGreeting,
} from "../../domain/greetings/festive";
import { TONE_LABELS, autoFollowUpsOn, followUpBody, followUpSubject, planFollowUps, stepsFor, stopReason, type FollowUpFacts, type FollowUpTone } from "../../domain/followups/followups";
import { armFollowUps, followUpsAvailable } from "../../data/followups";
import { buildArmedSteps, type Armable } from "./armedSteps";
import { formatNumber, mayWhatsApp, splitNumber, TEMPLATE_SETTING } from "../../domain/integrations/interakt";
import { TODAY } from "../../domain/dates";

/* NO DEFAULT CC ADDRESS HERE. A real address baked into a template is one
   nobody remembers to change when the person leaves, and it goes on every
   quotation this company sends. It is configured in Settings → Integrations
   and read from there; empty means nobody is copied, which is honest. */

/**
 * Everything you can do with a finished document: keep it, send it, or hand
 * it to accounts.
 *
 * All four routes render the PDF through the same function, so what the
 * customer receives is what was downloaded and what accounts were sent.
 */

export interface DocumentActionsProps {
  api: IntegrationsApi;
  doc: SalesDocument;
  docType: DocType;
  model: DocumentModel;
  rows: ComputedRow[];
  totals: DocumentTotals;
  settings: Record<string, unknown>;
  images?: DocImages;
  /** Whose name, role and address the email carries. */
  currentUser?: { id: string; name: string; email?: string; designation?: string; phone?: string; role?: string };
  /** The customer this document is for, where there is one. Read only for
   *  whether they have agreed to be messaged on WhatsApp. */
  customer?: Customer | null;
  /** Which company's WhatsApp account the approved message goes out on. */
  companyId?: string | null;
  /** Called once the customer actually has the document. The editor uses it
   *  to record that it was sent — until now nothing did, so a quotation
   *  emailed on Monday still read "Draft" on Friday, and the deal sat in
   *  Lead on the pipeline board. */
  onSent?: () => void;
  /** Mark this quotation as our best and final price — the "no regret
   *  price" — which also moves the revision on. Absent where the caller
   *  cannot save a change to the document, and the button is then not
   *  offered rather than offered and silently doing nothing. */
  onFinalOffer?: () => void;
  /** Take that mark off again. */
  onClearFinalOffer?: () => void;
}

/**
 * What this document calls itself, everywhere it is named to a customer:
 * the email subject, the sentence naming the attachment, and the facts a
 * follow-up is built from.
 *
 * EVERY TYPE HAS A BRANCH. A tax invoice had none and fell through to
 * "Quotation", so a customer emailed an invoice received a subject line
 * reading "Quotation TZ/INV/2026-27/0001" and a body asking them to find
 * the attached quotation. An invoice that calls itself a quotation is not
 * a wording slip — it is a demand for payment that says it is an offer.
 */
const label = (docType: DocType): string =>
  docType === "purchase_order" ? "Purchase Order"
    : docType === "proforma" ? "Proforma Invoice"
    : docType === "invoice" ? "Tax Invoice"
    : "Quotation";

/** The send button. Says what is being sent and to whom — a supplier for a
 *  purchase order, the customer for everything else. */
const sendLabel = (docType: DocType): string =>
  docType === "purchase_order" ? "Send purchase order to supplier"
    : docType === "invoice" ? "Send invoice to customer"
    : docType === "proforma" ? "Send proforma to customer"
    : "Send quote to customer";

/** What we say when sending a document out. Kept short: it is read on a
 *  phone, usually while the sender is on a call. */
function defaultMessage(doc: SalesDocument, docType: DocType, signedBy = ""): string {
  /* The contact's name where we have one, and NO GREETING LINE AT ALL where
     we do not. "Dear Sir/Madam" and "Dear Customer" both announce that the
     sender did not know who they were writing to, which is a poor first line
     on a document asking for money. */
  const person = docType === "purchase_order"
    ? doc.vendorContact
    : doc.billContact;

  return [
    person ? `Dear ${person},` : "",
    person ? "" : "",
    /* The number and what is attached, in one line. The summary block below
       repeats the figures in a form that is easier to scan; this paragraph
       exists so the message reads as a message. */
    `Please find attached ${label(docType)} ${doc.number}, dated ${fmtDate(doc.date)}.`,
    "",
    "The headline figures are below and the attached document carries the full specification and terms.",
    "",
    "Best regards,",
    /* ── ONE NAME ON ONE EMAIL ────────────────────────────────────
       REPORTED: "when it is going from vikas then why my name is
       appearing in bottom". The sign-off here was the document's
       preparer while the signature block underneath is the person
       sending — so a quotation one person prepared and another sent
       carried both names, one above the other, and the customer was
       left to guess who they were dealing with.

       The person SENDING signs it: they wrote the covering note and
       they are who a reply reaches. Who prepared the document is a
       fact about the document, and the document still says so. */
    signedBy || doc.preparedBy || "",
  ].filter((l, i, all) => !(l === "" && (i === 0 || all[i - 1] === ""))).join("\n");
}

export function DocumentActions({
  api, doc, docType, model, rows, totals, settings, images, currentUser, customer, companyId, onSent,
  onFinalOffer, onClearFinalOffer,
}: DocumentActionsProps) {
  const toast = useToast();
  const [emailOpen, setEmailOpen] = useState(false);
  const [followUpOpen, setFollowUpOpen] = useState(false);
  const [whatsAppOpen, setWhatsAppOpen] = useState(false);
  const [approvedOpen, setApprovedOpen] = useState(false);
  /* Waiting for the document to come back marked final before the email is
     opened on it — see openFinal below. */
  const [awaitingFinal, setAwaitingFinal] = useState(false);

  /* THE ARABIC TYPEFACE, FETCHED WHEN THE DOCUMENT OPENS. Not at the
     click: awaiting a font inside a handler is what gets "Open PDF"
     blocked as a popup, and a click landing in the gap before it arrives
     would otherwise produce an ordinary English PDF with no sign that
     the Arabic had been dropped. The buttons wait instead. */
  const { font: arabicFont, ready: arabicReady } = useArabic(doc.arabic === true);
  const renderOpts = { model, rows, images, arabicFont };

  /*
   * MAY THIS ONE GO OUT AT ALL.
   *
   * A purchase order is the company promising to pay somebody, and only
   * an Admin may authorise one — asked for in these words: "if someone
   * is making PO on behalf of company, then it must be approved by the
   * admin/director, then only it can proceed further."
   *
   * The buttons below are the courtesy. The enforcement is in the
   * database, which grants a browser no privilege to write the approval
   * columns at all, and in the PDF, which prints NOT APPROVED across the
   * face of anything that has not been — so even a copy taken out of
   * this screen by other means cannot be mistaken for an order. See
   * domain/purchasing/poApproval.ts and supabase/077.
   */
  const issue = canIssuePurchaseOrder(doc as ApprovalFacts, docType);
  const refuse = () => toast(issue.reason, "warn");

  /* Which approved messages this document may send, which table the server
     reads it out of, and whether the wording names a figure this screen has
     to supply — see domain/integrations/documentWhatsApp.ts, where the rule
     lives so that a test can hold it down. */
  const {
    templates: approvedTemplates,
    recordType: approvedRecordType,
    needsAmount,
  } = approvedMessagesFor(docType, doc.currency);

  /* THE FIGURE, taken from what this screen has just drawn on the document
     rather than recomputed anywhere else — which is what stops the message
     and the PDF attached to it disagreeing in a customer's hand. */
  const approvedExtra = needsAmount ? { amount: totals.grand } : undefined;

  /* The quotation as a PDF, or nothing if it cannot be drawn. NEVER THROWS:
     a quotation that will not render is a message without an attachment,
     not a button that does nothing. */
  const quotationPdf = (): { base64: string } | null => {
    try {
      const { base64 } = pdfAttachment(renderOpts);
      return base64 ? { base64 } : null;
    } catch {
      return null;
    }
  };
  /* ONE SOURCE FOR WHAT THIS SEND IS. Once a quotation carries the final
     price, EVERY way of emailing it says so — not only the button that
     marked it. A document whose own title reads FINAL QUOTATION, emailed
     under a subject that does not, is the same drift in wording that the
     invoice-calling-itself-a-quotation branch above exists to prevent. */
  const sendingFinal = isFinalOffer(doc, docType);
  /* SIGNED BY WHOEVER IS SENDING, so the covering note and the
     signature block beneath it cannot name two different people. */
  const message = sendingFinal
    ? finalOfferMessage(doc)
    : defaultMessage(doc, docType, currentUser?.name || "");

  /* Marking it final is a change to the DOCUMENT, so it has to be saved and
     come back down before the email is opened: the attachment, the subject
     and the body all read the revision and the title, and opening the
     dialog in the same click would build them from the document as it was
     a moment ago. */
  const openFinal = () => {
    if (!onFinalOffer) return;
    onFinalOffer();
    setAwaitingFinal(true);
  };
  useEffect(() => {
    if (!awaitingFinal || !doc.finalOffer) return;
    setAwaitingFinal(false);
    setEmailOpen(true);
  }, [awaitingFinal, doc.finalOffer]);

  const company = (settings["company"] ?? {}) as Record<string, unknown>;

  /* Everyone who sends a quotation copies the same address, so it is filled
     in rather than remembered — but left editable, because "always" is not
     the same as "without exception". Configurable so this does not need a
     code change the day it moves.
     THE CUSTOMER'S OWN PEOPLE GO IN TOO. REPORTED: "this must be sent
     always cc to and for renewals too." Their purchase manager wants the
     quotation and the invoice as much as the renewal notice, and a list
     honoured by one email in four is a list nobody can rely on. */

  /* ONE COMPANY BLOCK, shared with every other screen that sends mail —
     see domain/integrations/emailIdentity.ts. The address and the
     certification names come from the document model so the email and the
     printed copy cannot disagree about either. */
  const emailBrand: EmailCompany = emailCompanyFrom(settings, {
    addressLines: model.header.addressLines,
    certifications: model.strips.certifications.map((c) => c.text).filter(Boolean),
    /* WHICH COMPANY THE MESSAGE IS FROM. The same rule that chose the
       letterhead on the PDF — worked out once, from the customer's
       country — so the message and the document it carries cannot name
       two different companies. A correct F.Z.E quotation inside a
       message headed "TechZoid Technologies Private Limited" is what a
       UAE customer actually received. */
    arm: armFor(doc.billCountry || customer?.country || "",
      (settings as Record<string, any>).uaeArm ?? null),
  });

  /* The person actually sending, falling back to whoever prepared the
     document — never to the company's own generic details, which would put
     an anonymous signature on a personal message. */
  const emailSender: EmailSender = {
    name: currentUser?.name || doc.preparedBy || "",
    email: currentUser?.email || "",
    /* THEIR OWN MOBILE, not the switchboard.
       This was `company["phone"]` outright, so the company's main number
       printed under every individual's name as though it were theirs —
       a customer ringing "Abhinav's number" got reception. Their own
       number first, the company's only as a fallback, which is the rule
       the profile mailshot already uses: see domain/outreach/profileMail.
       Blank where neither exists, rather than a number that misleads. */
    phone: senderNumber(currentUser?.phone, company["phone"]).number,
  };

  /* A purchase order is addressed to the supplier, and its counterparty
     fields are the vendor's rather than the bill-to party's. */
  const isPo = docType === "purchase_order";
  const toAddress = isPo ? doc.vendorEmail : doc.billEmail;

  /* A PURCHASE ORDER GOES TO A VENDOR, and the customer's people have no
     business on it: copying a customer's purchase manager on what we pay
     our distributor shows them our buying side. Their list applies only
     to what is sent to them. */
  const autoCc = standingCc({
    ours: String(settings["quoteCcEmail"] ?? ""),
    customer: isPo ? "" : customer?.ccEmails,
    to: toAddress || "",
  }).join(", ");
  const toPhone = isPo ? doc.vendorPhone : doc.billPhone;
  const counterparty = isPo ? doc.vendorName : doc.billName;

  /* The document's own facts, formatted ONCE here and passed as strings, so
     the email cannot round or localise differently from the PDF built from
     the same totals.

     Nothing about cost, margin or commission is included — and there is
     nothing to exclude: no such field exists on a line item in this product
     (see LineItem in domain/tax/types.ts). The shape is the guard if one is
     ever added. */
  const money = (n: number) => fmtCurrency(n, doc.currency);
  const moneyRows: Array<[string, string]> = [
    ["Subtotal", money(totals.gross)],
    ...(totals.discount > 0 ? [["Discount", "- " + money(totals.discount)] as [string, string]] : []),
    ["Taxable value", money(totals.taxable)],
    /* Tax is ALWAYS split out. A single tax-inclusive figure tells a finance
       team nothing and invites a phone call. */
    ...(totals.intra
      ? ([["CGST", money(totals.cgst)], ["SGST", money(totals.sgst)]] as Array<[string, string]>)
      : totals.igst > 0
        ? ([["IGST", money(totals.igst)]] as Array<[string, string]>)
        : []),
    ...(totals.roundDiff ? [["Rounding", money(totals.roundDiff)] as [string, string]] : []),
  ];

  const emailQuotation: EmailQuotation = {
    /* The summary block names the document, and it must agree with the
       title printed on the attachment beside it. */
    label: sendingFinal ? "Final Quotation" : label(docType),
    number: doc.number,
    date: fmtDate(doc.date),
    validLabel: isPo ? "Required by" : docType === "invoice" ? "Payment due" : "Valid until",
    validUntil: doc.validUntil ? fmtDate(doc.validUntil) : null,
    items: totals.rows.map((r) => ({
      desc: String(r.desc ?? ""),
      qty: `${r.qty ?? ""}${r.unit ? " " + r.unit : ""}`.trim(),
      rate: money(Number(r.rate) || 0),
      total: money(r.total),
    })),
    moneyRows,
    grand: money(totals.grand),
    grandWords: amountInWordsForCurrency(totals.grand, doc.currency),
    /* Only a real quotation is an offer. Saying "not an invoice" on a tax
       invoice would be a lie. */
    isOffer: docType === "quotation",
    /* THE EMAIL FOLLOWS THE DOCUMENT. The same per-document switch that
       makes the PDF bilingual makes its covering email bilingual, so the
       two can never disagree — a two-language email carrying a
       one-language PDF reads as a mistake in whichever language the
       customer trusted. */
    arabic: doc.arabic === true,
    confirmTo: currentUser?.email || undefined,
  };

  /* A FESTIVAL GREETING, WHEN THERE IS ONE TODAY.
     Country off the document rather than the customer record, because the
     document is what is actually being sent and its billing country is what
     was checked when it was raised — a customer record edited since then
     should not change what this email says.
     Offers only: a quotation or a proforma opens a conversation, and that is
     where a greeting belongs. Not on a purchase order, which goes to a
     supplier and not a customer; not on a tax invoice, which asks for money.
     Say the word and either is one entry in this list. */
  const greeting = (docType === "quotation" || docType === "proforma")
    ? greetingFor({ today: TODAY(), country: doc.billCountry || customer?.country || "" })
    : null;

  /* A follow-up chases a document the customer already has, so it is offered
     on the two that ask them for a decision. A purchase order chases a
     supplier and an invoice chases money — both are different conversations
     with their own screens. */
  const canFollowUp = docType === "quotation" || docType === "proforma";

  const followUpFacts: FollowUpFacts = {
    label: label(docType),
    number: doc.number,
    date: fmtDate(doc.date),
    validUntil: doc.validUntil ? fmtDate(doc.validUntil) : null,
    contact: doc.billContact || undefined,
    senderName: currentUser?.name || doc.preparedBy || "",
  };

  /* What arming would schedule, worked out here so the send dialog can show
     the actual dates rather than "we'll follow up" — the person pressing
     Send is the last human who sees these emails before a customer does. */
  const plannedFollowUps = canFollowUp
    ? planFollowUps(TODAY(), stepsFor(settings["followUpSteps"], TODAY(), doc.validUntil || null), doc.validUntil || null)
    : [];

  /* WHY IT CANNOT ARM, IN THE PLACE SOMEBODY WOULD LOOK FOR IT. The first
     version simply hid the tick box whenever a sequence was impossible, so a
     quotation whose validity had run out showed nothing at all — and "the
     feature is missing" is the only conclusion available from that. */
  const cannotArm = !canFollowUp ? null
    : !followUpsAvailable() ? "Automatic follow-ups need a signed-in workspace."
    : !autoFollowUpsOn(settings) ? "Switched off in Settings → Follow-ups."
    : stopReason({ status: doc.status, validUntil: doc.validUntil })
      ? `Nothing to chase — ${stopReason({ status: doc.status, validUntil: doc.validUntil })}.`
    : plannedFollowUps.length === 0
      ? `Every step in the sequence would land after ${doc.validUntil ? fmtDate(doc.validUntil) : "this document lapses"}. Move Valid until further out, or shorten the sequence in Settings → Follow-ups.`
    : null;

  /* WhatsApp is only offered where Meta's rules allow it: the customer has
     ticked the box, and there is a number that splits cleanly into a country
     code and a national number. Both are hard gates — writing first without
     consent is a policy breach, and a mis-split number delivers somebody's
     quotation reminder to a stranger. */
  const waNumber = splitNumber(doc.billPhone);
  const waCustomer = customer ?? null;
  const waAllowed = !!waNumber && !!waCustomer && mayWhatsApp(waCustomer);

  /* All three, or none: a blank one falls back to a suggested default that
     is almost certainly not registered with Meta, and the row it queues
     fails a day later. */
  const templateNames = {
    nudge: String(settings[TEMPLATE_SETTING.nudge] ?? "").trim(),
    check: String(settings[TEMPLATE_SETTING.check] ?? "").trim(),
    final: String(settings[TEMPLATE_SETTING.final] ?? "").trim(),
  };
  const templatesNamed = !!(templateNames.nudge && templateNames.check && templateNames.final);

  const armable = canFollowUp && !cannotArm && plannedFollowUps.length > 0
    ? {
        ownerId: doc.ownerId,
        docType: docType as "quotation" | "proforma",
        docId: doc.id,
        docNumber: doc.number,
        customerId: doc.customerId || undefined,
        customerName: doc.billName || "",
        facts: followUpFacts,
        plan: plannedFollowUps,
        whatsapp: waAllowed && templatesNamed
          ? { to: formatNumber(waNumber), why: "" }
          : { to: "", why: whyNoWhatsApp(waNumber, waCustomer, templateNames) },
        templateNames,
        company: doc.billName || "",
      }
    : null;

  /* ── recording that the customer has it ───────────────────────────── */

  /* WHY THIS EXISTS. Until now the ONLY route that recorded a send was the
     email dialog. A salesperson who downloaded the PDF and sent it from
     Outlook, or sent it on WhatsApp — which is most of them — left the
     quotation reading "Draft" and the deal sitting in Lead, and then set
     both by hand afterwards. That hand-work is the thing being removed.

     THREE ROUTES, TWO POSTURES. Where the CRM itself delivered the message
     (email, or WhatsApp through the connected provider) it records the send
     without asking anybody, because it knows. Where the message left by
     somebody's own hand (the downloaded PDF, or wa.me opened in a browser)
     it asks once, with one button — because marking a quotation Sent also
     ARMS THE CHASERS, and chasing a customer about a document nobody
     actually sent them is a worse failure than a status left on Draft. */
  const [confirmSent, setConfirmSent] = useState<"pdf" | "whatsapp" | null>(null);

  /* Status first, then the sequence. The status is what the rest of the CRM
     reads — the pipeline board moves off it — so it is never left waiting on
     a follow-up write that might fail. */
  const recordSent = async () => {
    onSent?.();

    /* AND TELL THE CUSTOMER ON WHATSAPP, if they have agreed and the company
       has switched that message on — which it has not, until somebody does.

       FIRE AND FORGET, ON PURPOSE. This runs the moment a quotation reaches
       a customer, by whatever route; `notifyWhatsApp` never throws, and
       nothing below waits for it. A quotation that has been emailed has been
       emailed whether or not Meta accepted a message about it.

       Sending it by hand first does not send it twice: the server refuses a
       second copy of the same message about the same record on the same day. */
    const sentTemplate = sentMessageFor(docType);
    if (companyId && approvedTemplates.includes(sentTemplate)) {
      void notifyWhatsApp({
        companyId,
        template: sentTemplate,
        recordType: approvedRecordType,
        recordId: doc.id,
        customerId: doc.customerId || undefined,
        trigger: `${docType === "proforma" ? "proforma" : "quotation"} shared`,
        /* The same PDF the customer has just been emailed. */
        pdf: quotationPdf(),
        /* And the same figure that is printed on it — see approvedExtra. */
        extra: approvedExtra,
      });
    }
    if (!armable) return;
    const channels = { email: !!toAddress, whatsapp: !!armable.whatsapp.to };
    if (!channels.email && !channels.whatsapp) return;
    try {
      const steps = buildArmedSteps({
        armable, sender: emailSender, company: emailBrand, quotation: emailQuotation, channels,
      });
      if (!steps.length) return;
      await armFollowUps({
        ownerId: armable.ownerId,
        docType: armable.docType,
        docId: armable.docId,
        docNumber: armable.docNumber,
        customerId: armable.customerId,
        customerName: armable.customerName,
        to: toAddress || "",
        cc: autoCc,
        replyTo: emailSender.email || undefined,
        steps,
      });
      toast(`${steps.length} follow-up${steps.length === 1 ? "" : "s"} scheduled.`, "good");
    } catch {
      toast("Marked as sent — but the follow-ups could not be scheduled. Arm them from the Send dialog.", "warn");
    }
  };

  const download = () => {
    /* The PDF still renders — the Admin being asked has to read what
       they are approving — but it is watermarked, and saving one under
       a name that looks like an issued order is the mistake worth
       stopping. */
    if (!issue.ok) { refuse(); return; }
    try {
      toast("Saved " + downloadPdf(renderOpts), "good");
      /* Only on a draft. Downloading a copy of something already sent is
         filing, not sending, and must not ask. */
      if (doc.status === "Draft") setConfirmSent("pdf");
    } catch {
      toast("Couldn't build that PDF. Check the document for anything unusual in the item descriptions.", "bad");
    }
  };

  return (
    <>
      <Button tone="primary" onClick={() => (issue.ok ? setEmailOpen(true) : refuse())}>
        {sendingFinal ? "Send final price" : sendLabel(docType)}
      </Button>
      {/* THE NO-REGRET PRICE. One button, because that is what sending one
          is: mark the quotation as our best and final, which moves the
          revision on, and write to the customer saying so. It is offered
          only on a quotation still under negotiation — see finalOffer.ts
          for why a proforma and an invoice cannot carry one. */}
      {canBeFinal(docType) && onFinalOffer && !sendingFinal ? (
        <Button tone="default" onClick={openFinal}>Send final price</Button>
      ) : null}
      {sendingFinal && onClearFinalOffer ? (
        /* The revision stays where it is: the customer may already hold
           the document that carries it. */
        <Button tone="quiet" onClick={onClearFinalOffer}>Not final after all</Button>
      ) : null}
      <Button tone="default" onClick={download}>Download PDF</Button>
      <Button tone="quiet" disabled={!arabicReady} onClick={() => previewPdf(renderOpts)}>
        {arabicReady ? "Open PDF" : "Preparing Arabic\u2026"}
      </Button>
      {canFollowUp ? (
        <Button tone="default" onClick={() => setFollowUpOpen(true)}>Follow up</Button>
      ) : null}
      {/* TWO DIFFERENT THINGS, SO TWO BUTTONS.

          "Send on WhatsApp" sends one of the approved messages from the
          business's own WhatsApp number, by itself, and logs it. It needs
          the customer's permission, and it appears on a quotation and on a
          proforma — the two documents on this screen that approved wording
          exists for. An invoice's reminders are sent from the Payment
          tracker instead, where the CRM knows what is still owed, and a
          purchase order goes to a vendor rather than a customer.

          "Open in WhatsApp" opens WhatsApp on this computer with the words
          typed in, for somebody to send themselves. It works for anybody,
          needs no approved wording, and sends nothing on its own. */}
      {approvedTemplates.length ? (
        <Button tone="default" onClick={() => setApprovedOpen(true)}>Send on WhatsApp</Button>
      ) : null}
      <Button tone="quiet" onClick={() => (issue.ok ? setWhatsAppOpen(true) : refuse())}>Open in WhatsApp</Button>
      {/* "Send for invoicing" asks accounts to raise a tax invoice against a
          sale. A purchase order is a purchase — there is nothing to invoice. */}
      {docType === "purchase_order" || docType === "invoice" ? null : (
        <SendForInvoicing
          api={api}
          doc={doc}
          docType={docType}
          totals={totals}
          settings={settings}
          getAttachment={async () => pdfAttachment(renderOpts)}
        />
      )}

      <EmailDialog
        recordType={docType}
        recordId={doc.id}
        open={emailOpen}
        companyId={companyId ?? null}
        customerId={doc.customerId ?? null}
        api={api}
        onClose={() => setEmailOpen(false)}
        defaultTo={toAddress}
        defaultCc={autoCc}
        defaultSubject={sendingFinal
          ? finalOfferSubject(doc, counterparty || "")
          : `${label(docType)} ${doc.number} — ${counterparty || ""}`}
        defaultMessage={message}
        sender={emailSender}
        company={emailBrand}
        quotation={emailQuotation}
        greeting={greeting}
        armable={armable}
        cannotArm={cannotArm}
        onSent={onSent}
        /* WHICH ARM OF THE COMPANY SELLS TO THEM. Never on a purchase
           order: that goes to a supplier, and which of our companies is
           buying is not decided by where the customer is. */
        branchCountry={isPo ? "" : (doc.billCountry || customer?.country || "")}
        settings={settings}
        getAttachment={async () => pdfAttachment(renderOpts)}
      />

      {canFollowUp ? (
        <EmailDialog
          recordType={docType}
          recordId={doc.id}
          open={followUpOpen}
          companyId={companyId ?? null}
          customerId={doc.customerId ?? null}
          api={api}
          onClose={() => setFollowUpOpen(false)}
          defaultTo={toAddress}
          defaultCc={autoCc}
          defaultSubject={followUpSubject("nudge", followUpFacts)}
          defaultMessage={followUpBody("nudge", followUpFacts)}
          sender={emailSender}
          company={emailBrand}
          quotation={emailQuotation}
          /* A follow-up typed here goes out now, so today's greeting applies
             to it exactly as it does to the quotation itself. The ARMED
             ones below are the opposite case — see the note there. */
          greeting={greeting}
          /* A follow-up carries the figures but not the file by default: the
             customer already has the PDF, and a second copy of a 300 KB
             attachment is how a chaser lands in a spam folder. The tick box
             is still there for the case where they say they never got it. */
          attachByDefault={false}
          followUp={followUpFacts}
          title="Follow up"
          description="Pick how this should read, then edit it. It goes out now, from your mailbox."
          branchCountry={isPo ? "" : (doc.billCountry || customer?.country || "")}
          settings={settings}
          getAttachment={async () => pdfAttachment(renderOpts)}
        />
      ) : null}

      {approvedTemplates.length ? (
        <SendWhatsAppDialog
          open={approvedOpen}
          onClose={() => setApprovedOpen(false)}
          companyId={companyId ?? null}
          templates={approvedTemplates}
          recordType={approvedRecordType}
          recordId={doc.id}
          customerId={doc.customerId || undefined}
          extra={approvedExtra}
          /* THE DOCUMENT ITSELF, drawn from what is on screen — the same
             PDF the email carries. Only this app can build one, so it is
             rendered here and handed over with the send. */
          getPdf={() => quotationPdf()}
          /* A message the customer has read is a quotation that was sent.
             Same as the email: the status follows what happened, rather
             than waiting for somebody to change a dropdown. */
          onSent={() => void recordSent()}
        />
      ) : null}

      <WhatsAppDialog
        open={whatsAppOpen}
        api={api}
        /* A message the provider accepted is a message the customer has. */
        onSent={() => void recordSent()}
        /* wa.me only OPENS WhatsApp with the words written; the person still
           has to press send there, so this asks rather than assumes. */
        onHandedOff={doc.status === "Draft" ? () => setConfirmSent("whatsapp") : undefined}
        defaultPhone={toPhone}
        /* WhatsApp carries no attachment: the PDF has to be added by hand in
           WhatsApp itself. Saying so here beats a customer being promised an
           attachment that never arrives. */
        defaultMessage={message + "\n\n(Attach the PDF before sending.)"}
        onClose={() => setWhatsAppOpen(false)}
      />

      <Confirm
        open={!!confirmSent}
        title={`Mark this ${label(docType).toLowerCase()} as sent?`}
        confirmLabel="Yes, the customer has it"
        body={
          <div className="stack">
            <p>
              {confirmSent === "whatsapp"
                ? "WhatsApp is open with the message already written. Once you have pressed send there, say so here and the CRM will do the rest."
                : "The PDF is saved on your computer. If you are sending it from your own mail, say so here and the CRM will do the rest."}
            </p>
            <div className="notice notice-flat">
              <span>
                It moves to <span className="strong">Sent</span>, and the deal moves to <span className="strong">Quotation Sent</span> on the pipeline board
                {armable && plannedFollowUps.length
                  ? `, and ${plannedFollowUps.length} automatic follow-up${plannedFollowUps.length === 1 ? "" : "s"} ${plannedFollowUps.length === 1 ? "is" : "are"} scheduled for ${plannedFollowUps.map((p) => fmtDate(p.dueOn)).join(", ")}`
                  : ""}
                .
              </span>
            </div>
            <p className="muted">Not yet? Leave it — nothing is recorded and you can come back to this at any time.</p>
          </div>
        }
        onConfirm={() => { setConfirmSent(null); void recordSent(); }}
        onCancel={() => setConfirmSent(null)}
      />
    </>
  );
}

/* ── email ─────────────────────────────────────────────────────────── */

interface EmailDialogProps {
  open: boolean;
  api: IntegrationsApi;
  defaultTo?: string;
  defaultCc?: string;
  defaultSubject: string;
  defaultMessage: string;
  sender: EmailSender;
  company: EmailCompany;
  /** The document's facts, so the email carries a summary and the lines
   *  rather than only whatever the sender typed. */
  quotation?: EmailQuotation | null;
  /** A festival greeting that applies to this customer today, or null.
   *  Present turns on the tick box; the sender decides whether it goes. */
  greeting?: FestiveGreeting | null;
  /** Present on a follow-up: turns on the tone picker, which rewrites the
   *  subject and message from the document's own facts. */
  followUp?: FollowUpFacts;
  /** False where the customer already has the file. */
  attachByDefault?: boolean;
  /**
   * Where this customer is, and the workspace's settings — so a
   * document to a country the company has its own arm in opens on that
   * arm's mailbox, with that arm's people copied. See
   * domain/customers/branchSender.
   */
  branchCountry?: string;
  settings?: Record<string, unknown>;
  /** Which company is sending, so the server can attach its profile PDF
   *  beside the document. Checked there against the sender's memberships. */
  companyId?: string | null;
  /** Who it is going to, so the server can tell a first email from a
   *  later one. The profile rides on the first only. */
  customerId?: string | null;
  /**
   * Which document this email carries, so the server can attach the files
   * filed against it on the Files tab.
   *
   * THE RECORD TYPE AS THE ATTACHMENTS PANEL STORES IT — "quotation", not
   * the shorter "quote" that `armable` uses for follow-ups. Two
   * vocabularies for the same idea live in this file; the wrong one
   * matches no rows and is indistinguishable from a document nobody
   * attached anything to.
   */
  recordType?: string | null;
  recordId?: string | null;
  /** Fired after a successful send, so the document can be marked as one. */
  onSent?: () => void;
  /** Present when this send can also arm an automatic sequence. Null when
   *  the workspace has it switched off, when there is nowhere to store one,
   *  or when the quotation's validity leaves no room for a chaser. */
  armable?: Armable | null;
  /** Why no sequence can be armed, when none can. Shown instead of the tick
   *  box, because a control that silently is not there reads as a feature
   *  that was never built. */
  cannotArm?: string | null;
  title?: string;
  description?: string;
  getAttachment: () => Promise<{ base64: string; filename: string }>;
  onClose: () => void;
}

function EmailDialog({
  open, api, defaultTo = "", defaultCc = "", defaultSubject, defaultMessage,
  sender, company, quotation, greeting = null, followUp, attachByDefault = true, armable = null,
  cannotArm = null, onSent, title, description, getAttachment, onClose, companyId = null,
  customerId = null, recordType = null, recordId = null,
  branchCountry = "", settings: workspaceSettings,
}: EmailDialogProps) {
  const toast = useToast();
  const [to, setTo] = useState(defaultTo);
  const [cc, setCc] = useState(defaultCc);
  const [subject, setSubject] = useState(defaultSubject);
  const [message, setMessage] = useState(defaultMessage);
  const [tone, setTone] = useState<FollowUpTone>("nudge");
  const [attach, setAttach] = useState(attachByDefault);
  const [arm, setArm] = useState(true);
  /* Email unless WhatsApp is actually available. Defaulting to a channel
     that cannot send would arm a sequence that fails three times quietly. */
  const [channels, setChannels] = useState<{ email: boolean; whatsapp: boolean }>({ email: true, whatsapp: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showPreview, setShowPreview] = useState(false);

  /* ── THE SENTENCE THAT SAYS WHY WE ARE WRITING ──────────────────────
     Asked for: "Add a personalized sentence explaining the prior
     conversation or request that led to this quotation."

     Empty by default and never pre-filled. The CRM knows this
     customer's history and could assemble something plausible from it;
     a sentence about a conversation that did not happen is worse than
     no sentence, because the customer notices and what they learn is
     that we send machine mail signed by a person. */
  const [context, setContext] = useState("");

  /* The customer's account link, fetched when the dialog opens. "" means
     no link — see below; the message simply goes without one. */
  const [accountUrl, setAccountUrl] = useState("");
  /* ── WHICH MAILBOX THIS GOES OUT FROM ─────────────────────────────
     Empty means the sender's own, which is what every quotation did
     before and is still the default: changing where a customer sees a
     quotation come from should be a decision, not what happens when
     nobody looks. The list is `my_sending_accounts`, which is built from
     the same rule the server checks (may_send_from, supabase/073), so a
     mailbox offered here is one the send will accept. */
  const [mailboxes, setMailboxes] = useState<SendingAccount[]>([]);
  /* WHETHER THE ANSWER HAS COME BACK, which an empty list cannot say:
     "none yet" and "none at all" look identical in it, and acting on the
     first as though it were the second is how the branch below decided
     there was no .ae mailbox a moment before one arrived. */
  const [mailboxesLoaded, setMailboxesLoaded] = useState(false);
  const [fromAccountId, setFromAccountId] = useState("");
  /* Where a reply lands, as a CHOICE and not an address: "me" is the
     salesperson, "mailbox" is whatever is selected above. Sending an
     address from the browser would let this dialog point replies anywhere,
     and the server refuses that anyway. */
  const [replyChoice, setReplyChoice] = useState<"me" | "mailbox">("me");

  /**
   * SEED THE FIELDS EACH TIME IT OPENS, not once when it is built.
   *
   * This dialog is mounted all the time and shown by a prop, so useState
   * took the subject and the body from the document AS IT WAS WHEN THE
   * EDITOR OPENED, and never looked again. Anything changed afterwards —
   * the customer, the number, or a quotation marked as the final price —
   * reached the attachment and the preview but not the words beside them.
   * A document titled FINAL QUOTATION went out under a subject line that
   * did not say so.
   *
   * Only on the closed-to-open edge. The document keeps changing while the
   * dialog is open, because it sits over a live editor, and re-seeding on
   * every one of those would wipe whatever the sender was in the middle of
   * typing — which is why the defaults are deliberately not dependencies.
   */
  useEffect(() => {
    if (!open) return;
    setTo(defaultTo);
    setCc(defaultCc);
    setSubject(defaultSubject);
    setMessage(defaultMessage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setMailboxesLoaded(false);
    mySendingAccounts()
      .then((rows) => { if (live) { setMailboxes(rows); setMailboxesLoaded(true); } })
      /* A picker that cannot be filled is not an error on a quotation
         somebody is trying to send: it simply does not appear, and the
         mail goes from their own mailbox as it always did. */
      .catch(() => { if (live) { setMailboxes([]); setMailboxesLoaded(true); } });
    return () => { live = false; };
  }, [open]);

  /**
   * The arm of the company this customer belongs to.
   *
   * Computed here rather than by the caller because it needs the list of
   * mailboxes THIS person may send from, which only this dialog loads.
   */
  const branch = useMemo(() => branchSend({
    country: branchCountry,
    settings: workspaceSettings,
    mailboxes,
    meEmail: sender.email,
  }), [branchCountry, workspaceSettings, mailboxes, sender.email]);

  /**
   * Open on the branch's mailbox, with the branch's people copied.
   *
   * ONCE PER OPENING, AND NEVER OVER A CHOICE. The mailboxes arrive a
   * moment after the dialog opens, so this cannot run with the other
   * seeding above; and re-running it would undo a From somebody had
   * deliberately changed back, which is the one thing a pre-fill must
   * never do.
   */
  const branchApplied = useRef(false);
  /* Whether the From in the box was chosen by the branch rule rather
     than by the person. It changes what a refusal means: a mailbox they
     never picked cannot be left to them to puzzle out. */
  const [branchChose, setBranchChose] = useState(false);
  /* ── THE ACCOUNT LINK, FETCHED WHEN THE DIALOG OPENS ────────────────
     Not at send time: the preview shows exactly what leaves, so the
     link has to be in the content the preview is built from.

     ONLY FOR A DOCUMENT GOING TO A CUSTOMER WE KNOW. A follow-up with
     no customer id has no account to link to, and minting a token for
     nobody would be a credential issued into the void. */
  useEffect(() => {
    if (!open || !quotation || !customerId) { setAccountUrl(""); return; }
    let live = true;
    void api.accountLink(customerId, `Sent with ${quotation.number || "a document"} by email`)
      .then((url) => { if (live) setAccountUrl(url); })
      /* api.accountLink already swallows; this is belt and braces so a
         rejected promise can never leave the dialog in a broken state. */
      .catch(() => { if (live) setAccountUrl(""); });
    return () => { live = false; };
  }, [open, api, quotation, customerId]);

  /* Nothing typed on the last document should appear on the next one. */
  useEffect(() => { if (!open) setContext(""); }, [open]);

  useEffect(() => { if (!open) branchApplied.current = false; }, [open]);
  useEffect(() => {
    if (!open || branchApplied.current || !branch.branch) return;
    /* NOT BEFORE THE ANSWER IS IN. An empty list means "not yet" as
       often as it means "none", and acting on it put the Indian address
       in the From and both colleagues in the Cc a moment before the .ae
       mailbox arrived — then never looked again. */
    if (!mailboxesLoaded) return;
    branchApplied.current = true;
    if (branch.from) { setFromAccountId(branch.from.id); setBranchChose(true); }
    if (branch.cc.length) {
      setCc((cur) => {
        const have = new Set(cur.split(/[;,]/).map((x) => x.trim().toLowerCase()).filter(Boolean));
        const add = branch.cc.filter((x) => !have.has(x.toLowerCase()));
        return add.length ? [cur.trim(), ...add].filter(Boolean).join(", ") : cur;
      });
    }
  }, [open, branch, mailboxesLoaded]);

  /* The mailbox actually chosen, if it is still on offer. */
  const chosenMailbox = mailboxes.find((m) => m.id === fromAccountId) ?? null;
  /* FALLS BACK WHEN THE MAILBOX IS DESELECTED. "Replies go to the mailbox"
     has no referent once From is back to your own, and a choice that
     silently means nothing is worse than one that was never offered. */
  const effectiveReply = replyChoice === "mailbox" && chosenMailbox ? chosenMailbox.email : (sender.email || "");
  /* ON BY DEFAULT, which is what "automatically" means — but a tick box and
     not a rule, because the one case no table can encode is the customer
     who has just had bad news. Untick it and this email goes out plain. */
  const [withGreeting, setWithGreeting] = useState(true);

  /* What actually reaches the template: nothing at all once it is unticked,
     so the preview below and the send cannot disagree about it.

     WHETHER THE ARTWORK MAY GO is a rule about the artwork, not about this
     screen — see bannerAllowed in domain/greetings/festive.ts. The current
     strip may go on anything; one that asserts an attachment may not go on
     an email without one. */
  const bannerOk = bannerAllowed(greeting, { hasAttachment: attach });
  const greetingToSend = greeting && withGreeting
    ? {
        headline: greeting.headline,
        line: greeting.line,
        banner: bannerOk && greeting.banner
          ? {
              src: bannerUrlFor(greeting, typeof window === "undefined" ? "" : window.location.origin) ?? "",
              width: greeting.banner.width,
              height: greeting.banner.height,
              alt: greeting.banner.alt,
            }
          : null,
      }
    : null;

  /* What the current tone would have written. Kept so switching tone can
     tell "untouched" from "typed into" without asking every time. */
  const written = followUp ? followUpBody(tone, followUp) : defaultMessage;

  const [pendingTone, setPendingTone] = useState<FollowUpTone | null>(null);

  const applyTone = (next: FollowUpTone) => {
    if (!followUp) return;
    setTone(next);
    setSubject(followUpSubject(next, followUp));
    setMessage(followUpBody(next, followUp));
    setPendingTone(null);
  };

  /* Switching tone rewrites the message, so anything typed would go with it.
     Asked rather than assumed — the same rule as closing a form with unsaved
     edits, and for the same reason. */
  const pickTone = (next: FollowUpTone) => {
    if (!followUp || next === tone) return;
    if (message !== written) { setPendingTone(next); return; }
    applyTone(next);
  };

  const send = async () => {
    setError(""); setBusy(true);
    try {
      const attachment = attach ? await getAttachment() : null;
      const content = {
        body: message,
        sender,
        company,
        quotation,
        greeting: greetingToSend,
        attachmentName: attachment?.filename ?? null,
        /* The sentence the salesperson wrote about what led to this,
           and the link to the customer's account. Both absent is the
           ordinary case and changes nothing. */
        context: context.trim() || null,
        accountUrl: accountUrl || null,
      };
      const result = await api.sendEmail({
        to, cc, subject,
        /* Both versions, built from the same content so they cannot say
           different things. */
        message: buildEmailText(content),
        html: buildEmailHtml(content),
        replyTo: effectiveReply || undefined,
        fromAccountId: fromAccountId || null,
        attachment,
        /* So the server can put the company profile in beside the
           document. It decides whether to; this only says which company
           to look one up for. */
        companyId: companyId ?? null,
        /* And who it is going to, so the server can tell this customer's
           first email from their fifth. The profile rides on the first
           one only — see companyProfileAttachment. */
        customerId,
        /* So the server can send the files somebody clipped to this
           document on its Files tab. It reads what is filed against this
           record; no path or link crosses the wire.

           `docType`, THE PROP — the same value AttachmentsPanel is given
           as its recordType and therefore the same value stored on every
           row. The editor also derives a SECOND, shorter vocabulary from
           it a few lines away ("quote" for "quotation", for follow-ups),
           and reaching for that one here would match nothing at all and
           look exactly like a customer who had attached nothing. */
        docType: recordType,
        docId: recordId,
        /* WHICH COMPANY'S INTRODUCTION RIDES ALONG. The same rule that
           chose the letterhead chooses the profile, from the same
           country, so the attachment and the document it arrives with
           can never name two different companies — which is exactly
           what went out to Elmar Marine: a UAE letterhead was never the
           problem on its own, the Indian company's profile clipped to
           it was. */
        arm: armFor(branchCountry)?.id ?? "default",
      });
      toast(result.via === "microsoft" && result.from ? "Sent from " + result.from : "Email sent", "good");

      /* SAID OUT LOUD, ON A SEND THAT WORKED. The quotation went, so this
         is not an error — but a file somebody attached on purpose did not
         go with it, and they are the only person who can decide whether
         that matters. Naming the file and the reason is the difference
         between "send it another way" and never knowing. */
      const missed = result.skippedAttachments ?? [];
      if (missed.length) {
        toast(
          missed.length === 1 && missed[0]?.name
            ? `Sent — but ${missed[0]?.name} was not attached: ${missed[0]?.reason}.`
            : `Sent — but ${missed.length} attached file${missed.length === 1 ? "" : "s"} did not go with it. `
              + missed.map((f) => f.name || "a file").join(", ") + ".",
          "warn",
        );
      }

      /* After the send, never instead of it, and never allowed to fail it.
         The customer has the quotation either way; a sequence that could not
         be stored is worth a warning, not an error on a message that went. */
      if (armable && arm && (channels.email || channels.whatsapp)) {
        try {
          const steps = buildArmedSteps({ armable, sender, company, quotation, channels });
          await armFollowUps({
            ownerId: armable.ownerId,
            docType: armable.docType,
            docId: armable.docId,
            docNumber: armable.docNumber,
            customerId: armable.customerId,
            customerName: armable.customerName,
            /* THE SAME REPLY ADDRESS THE QUOTATION WENT WITH. A chaser
               that invites replies somewhere else than the message it is
               chasing splits one conversation across two inboxes. */
            to, cc, replyTo: effectiveReply || undefined,
            steps,
          });
          toast(`${steps.length} follow-up${steps.length === 1 ? "" : "s"} scheduled.`, "good");
        } catch {
          toast("Sent — but the follow-ups could not be scheduled. Send them by hand, or try arming again.", "warn");
        }
      }

      /* After the send and after arming, so a failure in either is never
         recorded as a document the customer has. */
      onSent?.();
      onClose();
    } catch (err) {
      const said = err instanceof IntegrationError ? err.message : "Couldn't send that email.";
      /* A MAILBOX NOBODY CHOSE MUST NOT BE A DEAD END. The branch rule
         picked this From because the customer is abroad; if the server
         will not let it be used, the person reading the refusal never
         asked for it and has no reason to connect the two. Say what to
         do, rather than leaving a red box they can only press again.
         Never switched automatically: which address a customer sees a
         quotation come from is not something to change behind
         somebody's back. */
      setError(branchChose && fromAccountId
        ? `${said} This was set to go from ${chosenMailbox?.email ?? "the branch mailbox"} because the customer is in ${branch.branch?.country ?? "another country"}. Change “Send from” to your own mailbox to send it now, or ask an admin to grant you that mailbox.`
        : said);
    }
    setBusy(false);
  };

  const edited = message !== written || subject !== defaultSubject || to !== defaultTo;

  return (
    <Modal
      open={open}
      title={title ?? "Send to customer"}
      description={
        description ?? (sender.email
          ? `Goes out as ${sender.email}, with your signature. Replies come back to you.`
          : "Sent from your own mailbox when one is connected, otherwise from the company address.")
      }
      unsavedChanges={edited && !busy}
      onClose={onClose}
      footer={
        <>
          <Button tone="quiet" onClick={onClose}>Cancel</Button>
          <Button loading={busy} loadingLabel="Sending…" tone="primary" disabled={busy || !to.trim() || !subject.trim()} onClick={() => void send()}>
            Send
          </Button>
        </>
      }
    >
      <div className="stack">
        {followUp ? (
          <Field label="How this should read" hint={TONE_LABELS[tone].what}>
            <div className="row-tight" role="group">
              {(Object.keys(TONE_LABELS) as FollowUpTone[]).map((t) => (
                <Button
                  key={t}
                  size="sm"
                  tone={t === tone ? "default" : "quiet"}
                  aria-pressed={t === tone}
                  onClick={() => pickTone(t)}
                >
                  {TONE_LABELS[t].name}
                </Button>
              ))}
            </div>
          </Field>
        ) : null}

        <Confirm
          open={!!pendingTone}
          title="Replace what you have written?"
          body="Switching how this reads rewrites the subject and the message. What you have typed is lost."
          confirmLabel="Replace"
          tone="danger"
          onConfirm={() => { if (pendingTone) applyTone(pendingTone); }}
          onCancel={() => setPendingTone(null)}
        />

        <div className="grid grid-2">
          <Field label="To"><Input type="email" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
          <Field label="Copy to" hint="Filled in automatically. Comma-separate more than one, or clear it.">
            <Input value={cc} onChange={(e) => setCc(e.target.value)} />
          </Field>
        </div>

        {/* THE WRONG COMPANY, SAID OUT LOUD. The branch applies and no
            mailbox on its domain is connected, so this is going out from
            the other arm of the business. It is not blocked — a quotation
            nobody can send helps nobody — but it is not quiet either. */}
        {branch.warning ? (
          <div className="notice notice-warn"><span>{branch.warning}</span></div>
        ) : null}

        {/* ── WHO IT COMES FROM ────────────────────────────────────────
            SHOWN ONLY WHEN THERE IS A CHOICE. Most people have one
            mailbox, and a select with a single option spends the reader's
            attention on a question that has one answer. The same rule the
            company-profile mailer follows. */}
        {mailboxes.length > 0 ? (
          <div className="grid grid-2">
            <Field
              label="Send from"
              hint={branch.branch && chosenMailbox && chosenMailbox.id === branch.from?.id
                ? `${branch.branch.country}, so this goes from ${chosenMailbox.email}. A copy lands in that mailbox's Sent Items, not yours.`
                : chosenMailbox
                  ? `The customer sees ${chosenMailbox.email}. A copy lands in that mailbox's Sent Items, not yours.`
                  : "The customer sees your own address, and the copy lands in your Sent Items."}
            >
              <Select
                value={fromAccountId}
                onChange={(e) => { setFromAccountId(e.target.value); setBranchChose(false); }}
              >
                <option value="">My own mailbox</option>
                {mailboxes.map((m) => <option key={m.id} value={m.id}>{m.email}</option>)}
              </Select>
            </Field>
            <Field
              label="Replies go to"
              hint={`A reply reaches ${effectiveReply || "you"}.`}
            >
              <Select
                value={chosenMailbox ? replyChoice : "me"}
                disabled={!chosenMailbox}
                onChange={(e) => setReplyChoice(e.target.value === "mailbox" ? "mailbox" : "me")}
              >
                <option value="me">{sender.email ? `${sender.email} — the person sending` : "The person sending"}</option>
                {/* OFFERED ONLY ONCE A MAILBOX IS CHOSEN, because until
                    then it has no referent and would silently do nothing. */}
                {chosenMailbox ? <option value="mailbox">{chosenMailbox.email}</option> : null}
              </Select>
            </Field>
          </div>
        ) : null}
        <Field label="Subject"><Input value={subject} onChange={(e) => setSubject(e.target.value)} /></Field>
        {/* ── WHAT LED TO THIS ───────────────────────────────────────
            Asked for: "Add a personalized sentence explaining the prior
            conversation or request that led to this quotation."

            ABOVE the message and not inside it, so it cannot be lost
            when a follow-up tone rewrites the body, and so it is
            obviously a different kind of thing: one sentence the
            salesperson knows and the CRM does not.

            Only on a document going to a customer — a follow-up has
            already said why we are writing. */}
        {quotation ? (
          <Field
            label="What led to this"
            hint={'Optional, and it is the line that makes this read as a letter rather than a mailshot. "Following your call on Tuesday about the 30 Business Premium seats."'}
          >
            <Input
              value={context}
              maxLength={200}
              placeholder="Following your enquiry of 28 December…"
              onChange={(e) => setContext(e.target.value)}
            />
          </Field>
        ) : null}

        <Field label="Message" hint="Your signature and the company details are added automatically underneath.">
          <Textarea rows={9} value={message} onChange={(e) => setMessage(e.target.value)} />
        </Field>
        <label className="row-tight" style={{ cursor: "pointer" }}>
          <input type="checkbox" checked={attach} onChange={(e) => setAttach(e.target.checked)} />
          <span>Attach the PDF</span>
        </label>

        {/* Only when there is one to send. A tick box reading "Include
            Diwali greetings" in February is clutter, and one that is there
            but does nothing is worse. */}
        {greeting ? (
          <label className="row-tight" style={{ cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={withGreeting}
              onChange={(e) => setWithGreeting(e.target.checked)}
            />
            <span>
              Include {greeting.name}
              <span className="field-hint" style={{ marginLeft: 6 }}>
                {bannerOk
                  ? "The festive strip, at the top. Preview shows exactly what goes."
                  : greeting.banner?.claimsAttachment
                    /* Said, not silently done: the strip reads "Festive
                       Quotation Attached", so it cannot go on a mail
                       without the file. */
                    ? "Sent as words — the strip says a quotation is attached, and this one has none."
                    : "Added at the top. Preview shows exactly what goes."}
              </span>
            </span>
          </label>
        ) : null}

        {/* The dates, not a promise. These emails leave with nobody
            watching, so the last person who can stop them is looking at
            exactly when they will go. */}
        {!armable && cannotArm ? (
          <div>
            <label className="row-tight" style={{ opacity: .55 }}>
              <input type="checkbox" checked={false} disabled readOnly />
              <span>Follow up automatically</span>
            </label>
            <p className="field-hint" style={{ margin: "4px 0 0 24px" }}>{cannotArm}</p>
          </div>
        ) : null}

        {armable ? (
          <div>
            <label className="row-tight" style={{ cursor: "pointer" }}>
              <input type="checkbox" checked={arm} onChange={(e) => setArm(e.target.checked)} />
              <span>Follow up automatically</span>
            </label>
            <p className="field-hint" style={{ margin: "4px 0 0 24px" }}>
              {arm
                ? `${armable.plan.length} follow-up${armable.plan.length === 1 ? "" : "s"} on ${armable.plan.map((p) => fmtDate(p.dueOn)).join(", ")}. They stop by themselves the moment this ${armable.docType === "proforma" ? "proforma" : "quotation"} is accepted, turned down or expires — and you can stop them from this document at any time.`
                : "Nothing will be sent on its own. You can still follow up by hand from this document."}
            </p>

            {arm ? (
              <div style={{ margin: "8px 0 0 24px" }}>
                <label className="row-tight" style={{ cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={channels.email}
                    onChange={(e) => setChannels((c) => ({ ...c, email: e.target.checked }))}
                  />
                  <span>By email, to {to || "this customer"}</span>
                </label>

                <label className="row-tight" style={{ cursor: armable.whatsapp.to ? "pointer" : "default", opacity: armable.whatsapp.to ? 1 : .55 }}>
                  <input
                    type="checkbox"
                    checked={channels.whatsapp}
                    disabled={!armable.whatsapp.to}
                    onChange={(e) => setChannels((c) => ({ ...c, whatsapp: e.target.checked }))}
                  />
                  <span>By WhatsApp{armable.whatsapp.to ? `, to ${armable.whatsapp.to}` : ""}</span>
                </label>
                <p className="field-hint" style={{ margin: "2px 0 0 24px" }}>
                  {armable.whatsapp.why
                    ? armable.whatsapp.why
                    : "Sent as the WhatsApp template approved for this, not as free text — Meta allows nothing else this long after the last message."}
                </p>
              </div>
            ) : null}
          </div>
        ) : null}

        <div>
          <Button size="sm" tone="quiet" onClick={() => setShowPreview((v) => !v)}>
            {showPreview ? "Hide preview" : "Preview what the customer sees"}
          </Button>
          {showPreview ? (
            /* Rendered in a sandboxed frame: this is the real markup that
               will be sent, and it must not be able to touch the app around
               it or load anything from outside. */
            <iframe
              title="Email preview"
              sandbox=""
              /* THE SAME CONTENT THE SEND BUILDS. A preview that leaves
                 out the context line or the account link is a preview of
                 a different email. */
              srcDoc={buildEmailHtml({
                body: message, sender, company, quotation, greeting: greetingToSend,
                attachmentName: attach ? "quotation.pdf" : null,
                context: context.trim() || null,
                accountUrl: accountUrl || null,
              })}
              style={{ width: "100%", height: 380, border: "1px solid var(--rule)", borderRadius: 8, marginTop: 10, background: "#fff" }}
            />
          ) : null}
        </div>

        {error ? <div className="notice notice-bad"><span>{error}</span></div> : null}
      </div>
    </Modal>
  );
}

/** Why WhatsApp is not on offer, in the words that say what to do about it. */
export function whyNoWhatsApp(
  number: { countryCode: string; phoneNumber: string } | null,
  customer: Customer | null,
  templateNames: Record<FollowUpTone, string>,
): string {
  if (!customer) return "This document is not linked to a customer record.";
  if (customer.whatsappOptIn !== true) {
    /* Meta requires opt-in before a business writes first. Said plainly,
       because the fix is a conversation with the customer, not a setting. */
    return "This customer hasn't agreed to WhatsApp. Tick it on their record once they have.";
  }
  if (!number) return "There's no usable phone number with a country code on this document.";
  /* CHECKED HERE, NOT AT SEND TIME, and that is the whole point. With no
     names configured, templateFor() falls back to a suggested default — a
     name almost certainly not registered in the account — so the row queues
     happily and Meta refuses it at 09:30 the next morning. The failure is a
     day away from the action that caused it, and lands on a row nobody is
     looking at. Refusing to queue it says so now.

     WHICH ONES ARE MISSING, by the names they have on the Follow-ups
     screen. This read "No approved WhatsApp templates are named yet …
     Without all three, Meta refuses the message", which was wrong twice
     over: "all three" never said three of WHAT, having been cut down from
     a sentence that once listed them; and the message claimed none were
     named when the check fails on any ONE of the three being blank. Two
     set and one missing sent somebody looking for a problem they had
     almost finished fixing. The Follow-up doctor in Settings has named
     them all along — see FollowUpDoctor.tsx. */
  const missing = (Object.keys(TONE_LABELS) as FollowUpTone[]).filter((t) => !templateNames[t]);
  if (missing.length === 3) {
    return "No WhatsApp template names are set yet — Settings → Follow-ups. "
      + "Each of the three follow-ups needs the exact name Meta approved for it, or Meta refuses the message.";
  }
  if (missing.length) {
    const named = missing.map((t) => `"${TONE_LABELS[t].name}"`);
    const list = named.length === 1
      ? named[0]
      : `${named.slice(0, -1).join(", ")} and ${named[named.length - 1]}`;
    return `${list} ${missing.length === 1 ? "has" : "have"} no approved template name yet — `
      + "Settings → Follow-ups. All three need one, or Meta refuses the message.";
  }
  return "";
}

import { senderNumber } from "../../domain/outreach/profileMail";
import {
  buildEmailHtml, buildEmailText,
  type EmailCompany, type EmailSender,
} from "../../domain/integrations/emailTemplate";
import { emailCompanyFrom } from "../../domain/integrations/emailIdentity";
import { readInvoiceEmail, renderInvoiceEmail, settlementOf } from "../../domain/documents/invoiceEmail";
import { ccList } from "../../domain/customers/invoiceDelivery";
import { moneyList } from "../../domain/currency/format";
import { fmtDate } from "../../domain/dates";

/**
 * The invoice message, composed once.
 *
 * It is sent twice over: by itself the moment an uploaded invoice is
 * saved, and again from the Send dialog when somebody reworded it or
 * corrected an address. Both start here, so the automatic copy and the
 * hand-sent one cannot drift into two different letters under one
 * company's name.
 *
 * THE WORDING IS THE SAME ONE THE CRM'S OWN INVOICES USE — the template
 * in Settings. A customer billed from Tally this month and from the CRM
 * next month gets one voice, not two.
 */

export interface InvoiceBillFacts {
  invoiceNo: string;
  invoiceDate: string;
  dueDate: string;
  amount: number;
  /**
   * What has already been received against it — an advance set against
   * the bill, or a payment recorded when it was uploaded.
   *
   * REPORTED: an invoice settled by an advance was emailed saying
   * "Payment is due by 16 Jan 2027". The letter never asked what had
   * been paid, so it could only ever ask for the money again.
   */
  paid?: number;
  currency: string;
  contactName: string;
  email: string;
  /** The Cc field as somebody typed it. Parsed here, never sent raw. */
  cc?: string;
  phone: string;
  customerName: string;
}

export interface ComposedInvoice {
  subject: string;
  /** The plain body, editable in the dialog. */
  body: string;
  to: string;
  cc: string[];
  phone: string;
  /** Formatted once, for the email and the WhatsApp message alike. */
  facts: {
    invoiceNo: string;
    amount: string;
    date: string;
    dueDate: string;
    us: string;
    contact: string;
  };
  sender: EmailSender;
  company: EmailCompany;
  /** Whether invoice mail is switched on for this workspace at all. */
  on: boolean;
}

export function composeInvoiceMessage(opts: {
  bill: InvoiceBillFacts;
  currentUser: { name: string; email?: string; phone?: string };
  settings: Record<string, unknown>;
}): ComposedInvoice {
  const { bill, currentUser, settings } = opts;

  const company = emailCompanyFrom(settings);
  const sender: EmailSender = {
    name: currentUser.name,
    email: currentUser.email ?? "",
    phone: senderNumber(currentUser.phone, settings["phone"]).number,
  };

  const amount = moneyList(bill.amount, bill.currency);
  const date = bill.invoiceDate ? fmtDate(bill.invoiceDate) : "";
  const dueDate = bill.dueDate ? fmtDate(bill.dueDate) : "";

  /* WHERE THIS INVOICE STANDS, which decides which letter goes out. */
  const paidSoFar = Number(bill.paid) || 0;
  const settlement = settlementOf({ amount: bill.amount, paid: paidSoFar });
  const owed = Math.max(0, Math.round((bill.amount - paidSoFar) * 100) / 100);

  const stored = readInvoiceEmail(settings);
  const drafted = renderInvoiceEmail(stored.template, {
    contact: bill.contactName,
    company: bill.customerName,
    invoiceNo: bill.invoiceNo,
    amount,
    date,
    dueDate,
    settlement,
    paid: paidSoFar > 0 ? moneyList(paidSoFar, bill.currency) : "",
    balance: owed > 0 ? moneyList(owed, bill.currency) : "",
    us: company.name ?? "",
  });

  const to = String(bill.email ?? "").trim();
  return {
    subject: drafted.subject,
    body: drafted.body,
    to,
    cc: ccList(bill.cc, to),
    phone: String(bill.phone ?? "").trim(),
    facts: {
      invoiceNo: bill.invoiceNo,
      amount, date, dueDate,
      us: company.name ?? "",
      contact: bill.contactName,
    },
    sender,
    company,
    on: stored.on,
  };
}

/** Both versions of the letter, built from the same words so they cannot
 *  say different things. */
export function invoiceEmailBodies(opts: {
  body: string;
  sender: EmailSender;
  company: EmailCompany;
  attachmentName: string;
}): { message: string; html: string } {
  const content = {
    body: opts.body,
    sender: opts.sender,
    company: opts.company,
    quotation: null,
    attachmentName: opts.attachmentName,
  };
  return { message: buildEmailText(content), html: buildEmailHtml(content) };
}

/** The upload, as a mail API wants it. */
export async function fileAsBase64(file: File): Promise<string> {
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

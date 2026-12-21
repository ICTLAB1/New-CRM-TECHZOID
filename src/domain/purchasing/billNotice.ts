import { moneyList } from "../currency/format";
import { taxShape, computedTotal, type PurchaseBill } from "./purchaseBill";

/**
 * Telling the accountant a vendor invoice has been filed.
 *
 * ── ASKED FOR ────────────────────────────────────────────────────────
 *
 * "when purchase invoice is added here, it must automatically go to
 * kuldeep.k@techzoidtechnologies.com"
 *
 * Until now the bill sat in the CRM and somebody had to remember to
 * mention it. The accountant works from the figures and the file, so the
 * message carries both: the heads they key into Tally, in the order the
 * entry screen asks for them, and the invoice itself as an attachment.
 *
 * ── THE ADDRESS IS A SETTING, WITH THAT ONE AS THE DEFAULT ───────────
 *
 * Named in the request, so it is what the CRM does out of the box. It is
 * still read from settings, because an accountant leaving should not
 * need a deploy — and because the day there are two of them, the second
 * address belongs beside the first and not in the source.
 *
 * ── IT SAYS WHAT IS MISSING ──────────────────────────────────────────
 *
 * A bill can be filed before its PDF arrives, and the accountant cannot
 * make the entry without it. A notice that quietly left the attachment
 * off would have them hunting for a file nobody has. So it says that in
 * the body, in words, rather than leaving a blank where the file should
 * be.
 *
 * ── AND IT NEVER DRESSES UP A FIGURE ─────────────────────────────────
 *
 * Where the heads do not foot to the total, the bill is still filed —
 * vendors do print invoices that do not add up — and the notice repeats
 * both numbers rather than picking one. The accountant is the person who
 * decides which is right.
 */

/** Where these go when nobody has said otherwise. From the request. */
export const DEFAULT_ACCOUNTANT_EMAIL = "kuldeep.k@techzoidtechnologies.com";

/**
 * Who a filed bill is sent to.
 *
 * A setting that is missing, blank or not a string falls back to the
 * default rather than to nothing: an empty address here means the
 * accountant silently stops being told, which is the one failure nobody
 * would notice.
 */
export function accountantEmail(settings: Record<string, unknown> | null | undefined): string {
  const set = settings?.["accountantEmail"];
  const typed = typeof set === "string" ? set.trim() : "";
  return typed || DEFAULT_ACCOUNTANT_EMAIL;
}

const esc = (s: string): string =>
  String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** "15 Dec 2026", or the raw value when it is not a date we can read. */
const readable = (iso: string): string => {
  const d = new Date(`${String(iso ?? "").slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return String(iso ?? "");
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
};

export interface BillNotice {
  subject: string;
  /** The plain-text body. The HTML below says the same words. */
  body: string;
  html: string;
}

export function billNotice(bill: PurchaseBill, opts: { attachmentName?: string; filedBy?: string } = {}): BillNotice {
  const vendor = String(bill.vendorName ?? "").trim() || "A vendor";
  const no = String(bill.invoiceNo ?? "").trim() || "(no number on it)";
  const po = String(bill.poNumber ?? "").trim();
  const cur = bill.currency;

  const subject = `Purchase invoice ${no} — ${vendor}${po ? ` (against ${po})` : ""}`;

  const worked = computedTotal(bill);
  /* Both numbers, when they differ. Rounded to the paisa on both sides
     before comparing, because 118000 and 117999.999 are the same
     invoice and a notice that says they are not wastes somebody's
     afternoon. */
  const foots = Math.round(worked * 100) === Math.round(Number(bill.total ?? 0) * 100);

  const lines: string[] = [];
  lines.push(`${vendor} has invoiced us${po ? ` against ${po}` : ""}.`);
  lines.push("");
  lines.push(`Invoice number: ${no}`);
  lines.push(`Invoice date: ${readable(bill.invoiceDate)}`);
  if (String(bill.vendorGstin ?? "").trim()) lines.push(`Vendor GSTIN: ${String(bill.vendorGstin).trim()}`);
  lines.push("");
  lines.push(`Taxable value: ${moneyList(bill.taxableValue, cur)}`);
  if (Number(bill.cgst) > 0) lines.push(`CGST: ${moneyList(bill.cgst, cur)}`);
  if (Number(bill.sgst) > 0) lines.push(`SGST: ${moneyList(bill.sgst, cur)}`);
  if (Number(bill.igst) > 0) lines.push(`IGST: ${moneyList(bill.igst, cur)}`);
  lines.push(`Invoice total: ${moneyList(bill.total, cur)}`);
  /* Which way the supply is taxed, named rather than left to be inferred
     from which heads happen to be filled: it is the first thing the
     purchase entry asks and the thing a 2B mismatch turns on. */
  lines.push(`Tax: ${taxShape(bill)}`);
  if (!foots) {
    /* NOT CORRECTED HERE. The invoice says one thing and its own heads
       say another; both are reported and the accountant decides. */
    lines.push(`Taxable plus tax comes to ${moneyList(worked, cur)}, which is not what the invoice totals. Worth checking before the entry.`);
  }
  lines.push("");
  lines.push(
    opts.attachmentName
      ? `The invoice is attached as ${opts.attachmentName}.`
      : "The invoice itself has not been uploaded yet, so there is nothing attached to this. It will follow.",
  );
  if (String(bill.notes ?? "").trim()) {
    lines.push("");
    lines.push(`Note from the team: ${String(bill.notes).trim()}`);
  }
  if (opts.filedBy) {
    lines.push("");
    lines.push(`Filed in the CRM by ${opts.filedBy}.`);
  }

  const body = lines.join("\n");
  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;line-height:1.55;color:#1f2937">${
    lines
      .map((l) => (l === "" ? "<div style=\"height:10px\"></div>" : `<div>${esc(l)}</div>`))
      .join("")
  }</div>`;

  return { subject, body, html };
}

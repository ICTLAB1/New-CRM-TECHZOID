/**
 * What a vendor is sent — the SERVER's copy.
 *
 * ── WHY THERE ARE TWO COPIES ─────────────────────────────────────────
 *
 * The screen composes this text to show the buyer a preview before
 * anything goes out. The endpoint composes it again to actually send,
 * and it has to: the link carries a secret that is minted server-side
 * and must never be handed to a browser to post back. So the words are
 * built twice from the same facts.
 *
 * Two copies of a rule is a liability, not a design. It is paid off in
 * requisitionNotice.test.mjs, which runs both against the same inputs
 * and compares them character for character. If you change one, change
 * the other. Do not "fix" a difference by editing the test.
 *
 * The reasoning behind the wording itself lives in the TypeScript copy,
 * src/domain/purchasing/requisitionNotice.ts — including the one rule
 * worth repeating here: THIS MESSAGE NEVER SAYS "ORDER". A vendor who
 * reads it as an instruction to ship has been misled by us.
 */

/** How many lines the WhatsApp spells out before it stops. */
export const WHATSAPP_LINES = 6;

/** "10 x HP EliteBook 840 G11 (9G0K8PT)" */
export function lineLabel(line) {
  const qty = Number(line?.qty) > 0 ? Number(line.qty) : 1;
  const unit = String(line?.unit ?? "").trim();
  const sku = String(line?.sku ?? "").trim();
  const desc = String(line?.desc ?? "").trim() || "Item";
  return `${qty}${unit ? " " + unit : ""} x ${desc}${sku ? ` (${sku})` : ""}`;
}

function dateLabel(iso) {
  const s = String(iso ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return "";
  const d = new Date(`${s}T00:00:00`);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

/** The customer comes off before a word is composed — see the TS copy. */
function forVendor(req) {
  const { customerId: _c, customerName: _n, privateNotes: _p, ...rest } = req ?? {};
  return rest;
}

export function requisitionNotice(input) {
  const req = forVendor(input.req);
  const number = String(req.number ?? "").trim();
  const by = dateLabel(req.closesAt);
  const lines = req.lines ?? [];

  const subject = `${input.companyName}: price request${number ? ` ${number}` : ""}`
    + (lines.length === 1 ? ` — ${lineLabel(lines[0])}` : ` — ${lines.length} item${lines.length === 1 ? "" : "s"}`);

  const greeting = input.vendorName ? `Dear ${input.vendorName},` : "Dear Sir / Madam,";

  const body = [
    greeting,
    "",
    `We are looking to buy the following and would like your best price.`,
    "",
    ...lines.map((l, i) => `${i + 1}. ${lineLabel(l)}`),
    "",
    ...(req.notes ? [req.notes, ""] : []),
    by ? `Please send your prices by ${by}.` : "Please send your prices at your earliest.",
    "",
    "You can enter them here, which is the quickest way for us to compare:",
    input.link,
    "",
    "Please include the GST rate, the delivery time in working days, and anything you charge for freight.",
    "",
    "This is a request for prices only. It is not an order.",
    "",
    `${input.buyerName ? input.buyerName + "\n" : ""}${input.companyName}`,
    ...(input.buyerPhone ? [input.buyerPhone] : []),
  ].join("\n");

  const shown = lines.slice(0, WHATSAPP_LINES);
  const more = lines.length - shown.length;

  const whatsapp = [
    `*${input.companyName}* — price request${number ? ` ${number}` : ""}`,
    "",
    ...shown.map((l, i) => `${i + 1}. ${lineLabel(l)}`),
    ...(more > 0 ? [`...and ${more} more item${more === 1 ? "" : "s"}`] : []),
    "",
    by ? `Best price by ${by} please.` : "Best price please.",
    "Enter it here:",
    input.link,
    "",
    "Request for prices only — not an order.",
  ].join("\n");

  return { subject, body, whatsapp };
}

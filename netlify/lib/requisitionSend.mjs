import { randomBytes, createHash } from "node:crypto";

/**
 * Sending one requisition to every vendor on it, by email and WhatsApp.
 *
 * ── WHAT IS DECIDED HERE AND WHAT IS NOT ─────────────────────────────
 *
 * The WORDS are not here — they are composed in
 * domain/purchasing/requisitionNotice and tested there, the same text in
 * both channels so that a vendor who gets both sees one enquiry. WHO is
 * reachable is not here either; planSend decides that.
 *
 * What is here is the sending itself, and the one rule that matters
 * while doing it: ONE VENDOR, ONE LINK, AND NO VENDOR LEARNS OF
 * ANOTHER. Each gets its own token, its own row, its own message. There
 * is no loop anywhere below that puts two vendors in the same To, the
 * same Cc, or the same WhatsApp group.
 *
 * ── PARTIAL FAILURE IS NORMAL AND IS NOT AN ERROR ────────────────────
 *
 * Six vendors, and the email works for all six while WhatsApp is not
 * connected; or one address bounces. The send does not stop and does not
 * roll back: five prices are better than none, and a requisition that
 * refused to go out because one vendor's number was wrong would be
 * worse than useless. Every outcome is recorded per vendor and handed
 * back, so the screen can say exactly who was reached and how.
 */

/** A link's secret: generated once, shown once, stored only as a hash. */
export function newToken() {
  const secret = randomBytes(24).toString("base64url");
  return { secret, hash: createHash("sha256").update(secret).digest("hex") };
}

/**
 * Deliver to one vendor: email to every address, WhatsApp to every
 * number. Returns what happened, never throws — one vendor's bad address
 * must not stop the other five.
 */
export async function sendToVendor({
  vendor, notice, sendEmail, sendWhatsApp,
}) {
  const emailed = [];
  const whatsapped = [];
  const problems = [];

  for (const address of vendor.emails ?? []) {
    try {
      const r = await sendEmail({ to: address, subject: notice.subject, message: notice.body });
      if (r?.ok) emailed.push(address);
      else problems.push(`email to ${address}: ${r?.error ?? "refused"}`);
    } catch (err) {
      problems.push(`email to ${address}: ${err?.message ?? "failed"}`);
    }
  }

  for (const phone of vendor.phones ?? []) {
    try {
      const r = await sendWhatsApp({ to: phone, message: notice.whatsapp });
      if (r?.ok) whatsapped.push(phone);
      else problems.push(`WhatsApp to ${phone}: ${r?.error ?? "refused"}`);
    } catch (err) {
      problems.push(`WhatsApp to ${phone}: ${err?.message ?? "failed"}`);
    }
  }

  return {
    vendorId: vendor.vendorId,
    vendorName: vendor.vendorName,
    emailed,
    whatsapped,
    problems,
    /* REACHED AT ALL is the question the buyer is asking. One channel is
       enough to have asked somebody for a price. */
    reached: emailed.length > 0 || whatsapped.length > 0,
  };
}

/**
 * One line a person can read, from a set of outcomes.
 *
 * SAYS WHAT DID NOT HAPPEN, not only what did. "Sent to 6 vendors" when
 * two of them silently failed is the sentence that makes somebody wait a
 * week for a price that was never asked for.
 */
export function sendSummary(results, unreachable = []) {
  const reached = results.filter((r) => r.reached);
  const failed = results.filter((r) => !r.reached);
  const byEmail = results.filter((r) => r.emailed.length).length;
  const byWhatsApp = results.filter((r) => r.whatsapped.length).length;

  const parts = [];
  parts.push(
    reached.length === 1
      ? "Sent to 1 vendor"
      : `Sent to ${reached.length} vendors`,
  );
  const how = [];
  if (byEmail) how.push(`${byEmail} by email`);
  if (byWhatsApp) how.push(`${byWhatsApp} on WhatsApp`);
  if (how.length) parts.push(`(${how.join(", ")})`);

  const trouble = [];
  if (failed.length) trouble.push(`${failed.length} could not be reached`);
  if (unreachable.length) {
    trouble.push(
      `${unreachable.length} ${unreachable.length === 1 ? "has" : "have"} no email or phone on file: ${unreachable.join(", ")}`,
    );
  }

  return trouble.length ? `${parts.join(" ")}. ${trouble.join("; ")}.` : `${parts.join(" ")}.`;
}

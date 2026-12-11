/**
 * WHO MAY COMMIT THE COMPANY'S MONEY.
 *
 * A purchase order is the company promising to pay somebody. A quotation
 * is an offer the customer may ignore; a purchase order, once a supplier
 * acts on it, is a bill. So anybody may PREPARE one and nobody may ISSUE
 * one until an Admin has said yes, in their own hand, on the record.
 *
 * ── WHAT IS ACTUALLY ENFORCED, AND WHERE ─────────────────────────────
 *
 * This file holds the rules. It decides nothing on its own: it is read by
 * the editor, by the send dialog and by the PDF renderer so all three say
 * the same thing. The enforcement that matters is not here and cannot be,
 * because a browser is the one place a determined person can change what
 * the code does. It is in the database:
 *
 *   - `approval_state` and the columns beside it are NOT granted to
 *     `authenticated`. A salesperson's own UPDATE cannot write them,
 *     whatever their browser sends. They move only through the two
 *     security-definer functions, and those check the role themselves.
 *   - Editing the money or the supplier on an approved order revokes the
 *     approval, in a trigger, before the row is written. Approve, then
 *     add a zero, and it is back to a draft.
 *
 * So what the record says is true. What the UI does with it is courtesy.
 * The one thing that follows a document out of the building is the stamp
 * at the foot of the PDF, and it is printed from these same facts.
 *
 * ── WHY ADMIN ONLY ───────────────────────────────────────────────────
 *
 * Asked for in these words: "it must be approved by the admin/director".
 * Manager is privileged elsewhere in this CRM — it can read other
 * people's records and edit them — but spending is not reading. A Manager
 * raises a purchase order like anyone else and waits.
 */

import type { Role } from "../analytics/scope";

/**
 * draft     — being prepared, or amended after a decision. Nobody has been asked.
 * pending   — sent for approval and sitting in an Admin's queue.
 * approved  — an Admin said yes. This, and only this, may be issued.
 * rejected  — an Admin said no, with a reason. It may be amended and asked again.
 */
export type PoApprovalState = "draft" | "pending" | "approved" | "rejected";

const STATES: readonly PoApprovalState[] = ["draft", "pending", "approved", "rejected"];

/** What a purchase order carries about its own approval. */
export interface ApprovalFacts {
  approvalState?: string | null;
  /** Who approved it, as a name to print. */
  approvedByName?: string | null;
  /** ISO timestamp of the decision. */
  approvedAt?: string | null;
  /** The short human reference for the decision, printed on the PDF. */
  approvalRef?: string | null;
}

/**
 * The state, from whatever the row happened to carry.
 *
 * ANYTHING UNRECOGNISED IS A DRAFT, including null, "", and a value from
 * a newer version of this CRM than the one running. Every purchase order
 * raised before this feature existed has no state at all, and the safe
 * reading of "I do not know whether this was approved" is "it was not".
 * The opposite default would quietly issue every historic order.
 */
export function poApprovalState(facts: ApprovalFacts | null | undefined): PoApprovalState {
  const raw = String(facts?.approvalState ?? "").trim().toLowerCase();
  return (STATES as readonly string[]).includes(raw) ? (raw as PoApprovalState) : "draft";
}

/** Only an Admin decides. See the note at the top of this file. */
export function mayDecidePoApproval(role: Role | string | null | undefined): boolean {
  return String(role ?? "") === "Admin";
}

/**
 * May this person ask for approval on this order?
 *
 * Anyone may: it is their own work they are submitting. The only states
 * that refuse are the ones where there is nothing to ask — it is already
 * approved, or an Admin is already looking at it.
 */
export function mayRequestPoApproval(state: PoApprovalState): boolean {
  return state === "draft" || state === "rejected";
}

/** The requester may take it back off an Admin's desk while it is pending. */
export function mayWithdrawPoApproval(state: PoApprovalState): boolean {
  return state === "pending";
}

export interface Gate {
  ok: boolean;
  /** Said to the person who tried, in the sentence they should read. */
  reason: string;
  state: PoApprovalState;
}

/**
 * May this document go out — emailed, sent on WhatsApp, or downloaded as
 * a PDF to send by hand?
 *
 * EVERY OTHER KIND OF DOCUMENT PASSES. A quotation, a proforma, an
 * invoice: none of them commits the company to pay anybody, and none of
 * them has ever needed a second signature. Guard the one that does.
 */
export function canIssuePurchaseOrder(
  facts: ApprovalFacts | null | undefined,
  docType: string,
): Gate {
  if (docType !== "purchase_order") return { ok: true, reason: "", state: "approved" };

  const state = poApprovalState(facts);
  if (state === "approved") return { ok: true, reason: "", state };

  const reason =
    state === "pending"
      ? "This purchase order is with an Admin for approval. It can go to the supplier once they approve it."
      : state === "rejected"
        ? "This purchase order was rejected. Amend it and send it for approval again before issuing it."
        : "This purchase order hasn't been approved yet. Send it for approval first — an Admin has to authorise it before it goes to the supplier.";

  return { ok: false, reason, state };
}

/** The word on the chip beside the document's number. */
export function approvalLabel(state: PoApprovalState): string {
  return state === "approved" ? "Approved"
    : state === "pending" ? "Awaiting approval"
      : state === "rejected" ? "Rejected"
        : "Not approved";
}

/** Which of the four tones the chip takes. */
export function approvalTone(state: PoApprovalState): "good" | "warn" | "bad" | "neutral" {
  return state === "approved" ? "good"
    : state === "pending" ? "warn"
      : state === "rejected" ? "bad"
        : "neutral";
}

export interface ApprovalStamp {
  /** "Approved by Abhinav Jain" */
  by: string;
  /** "11 Dec 2026 · Ref 7F3C-9A21" */
  when: string;
}

/**
 * The block printed at the foot of an approved purchase order.
 *
 * WHY IT IS ON THE PAPER. A supplier holding a purchase order has no way
 * to see this CRM. The stamp is what tells them the order was authorised
 * and by whom, and the reference is what they quote when they ring to
 * check. Without it "approved" is a colour on a screen inside this
 * office, which is not a control anybody outside it can rely on.
 *
 * NULL UNLESS APPROVED, and null if the record cannot say who approved it
 * — a stamp reading "Approved by" with nothing after it is worse than no
 * stamp, because it looks like the system lost the name rather than like
 * the order was never approved.
 */
export function approvalStamp(facts: ApprovalFacts | null | undefined): ApprovalStamp | null {
  if (poApprovalState(facts) !== "approved") return null;
  const name = String(facts?.approvedByName ?? "").trim();
  if (!name) return null;

  const when = String(facts?.approvedAt ?? "").trim();
  const ref = String(facts?.approvalRef ?? "").trim();
  const parts = [when ? formatStampDate(when) : "", ref ? `Ref ${ref}` : ""].filter(Boolean);

  return { by: `Approved by ${name}`, when: parts.join("  -  ") };
}

/**
 * The watermark across an unapproved purchase order.
 *
 * A PDF of an unapproved order still has to be viewable — the Admin being
 * asked to approve it has to read the thing they are approving, and the
 * person preparing it has to check their own work. What must never happen
 * is one reaching a supplier looking like an order. So it is readable and
 * unmistakable at the same time.
 *
 * Null once approved, and on every other kind of document.
 */
export function approvalWatermark(
  facts: ApprovalFacts | null | undefined,
  docType: string,
): string | null {
  if (docType !== "purchase_order") return null;
  const state = poApprovalState(facts);
  if (state === "approved") return null;
  return state === "pending" ? "AWAITING APPROVAL" : state === "rejected" ? "REJECTED" : "NOT APPROVED";
}

/**
 * A date a person reads, from an ISO timestamp.
 *
 * Deliberately not the shared date helpers: this one prints on a document
 * that goes outside the company, where "11 Dec 2026" is unambiguous and
 * 11/12/2026 is a different day in half the world.
 */
function formatStampDate(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${String(at.getDate()).padStart(2, "0")} ${MONTHS[at.getMonth()]} ${at.getFullYear()}`;
}

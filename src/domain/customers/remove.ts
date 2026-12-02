import type { Customer } from "./customer";

/**
 * Deleting a customer, and the far more common answer: not deleting them.
 *
 * ── WHY THIS REFUSES MORE OFTEN THAN IT AGREES ───────────────────────
 *
 * `customer_id` is a plain text column on every document table, with no
 * foreign key behind it. So the database will happily delete a customer who
 * has fourteen tax invoices against them, and nothing will complain — until
 * somebody opens one of those invoices and finds a Bill To that no longer
 * exists. A quotation, a proforma and above all a tax invoice are documents
 * that were SENT; under GST an invoice has to remain accounted for. Losing
 * the party they were addressed to is not a tidy-up, it is a hole in the
 * records that only shows up at assessment.
 *
 * So: a customer with ANY document against them cannot be deleted from
 * here, and the reason names what is in the way. The real answer for a
 * customer who has gone quiet is to mark them Lost, which keeps the history
 * and takes them off the active list.
 *
 * WHAT DELETE IS ACTUALLY FOR is the other case entirely — the test
 * enquiry, the duplicate created by a website form, the row somebody typed
 * into the wrong field. Those have nothing attached, and leaving them
 * cluttering a list of a hundred and eighty accounts is its own small cost.
 *
 * ── WHAT THIS CANNOT SEE ─────────────────────────────────────────────
 *
 * The Payment Tracker's bills live in their own table and are not part of
 * the workspace this reads. A bill is normally raised from an invoice, so a
 * customer with no invoices almost never has one — but "almost never" is
 * not "never", because a bill can also be created by uploading an invoice
 * by hand. Stated rather than hidden: this checks the eight document types
 * the workspace carries, and a bill that exists without any of them would
 * not be caught.
 */

/** What the workspace holds that can point at a customer. */
export interface Attachable {
  id: string;
  customerId?: string | null;
  orderId?: string | null;
}

export interface RemoveWorkspace {
  quotations: Attachable[];
  proformas: Attachable[];
  invoices: Attachable[];
  purchaseOrders: Attachable[];
  orders: Attachable[];
  challans: Attachable[];
  subscriptions: Attachable[];
}

export interface Attachment {
  /** Plural noun for a person: "3 quotations". */
  label: string;
  count: number;
}

/**
 * Everything in the workspace pointing at this customer, by type.
 *
 * INVOICES ARE COUNTED HERE AND ARE NOT COUNTED BY `countRelated` in
 * cascade.ts. That function answers a different question — what a
 * REASSIGNMENT moves — and invoices are missing from it, which is a
 * separate gap in handovers. Reusing it here would have let a customer with
 * nothing but tax invoices be deleted, which is the single worst case this
 * guard exists to stop.
 *
 * Challans are matched through their order, not the customer, because that
 * is how they are linked — exactly as cascadeReassign does it.
 */
export function attachedRecords(ws: RemoveWorkspace, customerId: string): Attachment[] {
  const id = String(customerId ?? "");
  if (!id) return [];

  const mine = (list: Attachable[]): Attachable[] =>
    (list ?? []).filter((x) => String(x.customerId ?? "") === id);

  const orders = mine(ws.orders);
  const orderIds = new Set(orders.map((o) => o.id));
  const challans = (ws.challans ?? []).filter((c) => c.orderId && orderIds.has(c.orderId));

  const counts: Array<[string, string, number]> = [
    ["quotation", "quotations", mine(ws.quotations).length],
    ["proforma", "proformas", mine(ws.proformas).length],
    ["tax invoice", "tax invoices", mine(ws.invoices).length],
    ["purchase order", "purchase orders", mine(ws.purchaseOrders).length],
    ["order", "orders", orders.length],
    ["delivery challan", "delivery challans", challans.length],
    ["subscription", "subscriptions", mine(ws.subscriptions).length],
  ];

  return counts
    .filter(([, , n]) => n > 0)
    .map(([one, many, n]) => ({ label: `${n} ${n === 1 ? one : many}`, count: n }));
}

/** How many records in all, for a sentence that needs one number. */
export const attachedCount = (ws: RemoveWorkspace, customerId: string): number =>
  attachedRecords(ws, customerId).reduce((a, x) => a + x.count, 0);

/**
 * Why this customer cannot be deleted, in words for a person.
 *
 * Returns every reason rather than the first, so somebody is told once what
 * stands in the way instead of clearing one thing and meeting the next.
 */
export function deleteBlockers(ws: RemoveWorkspace, customer: Customer | null): string[] {
  if (!customer) return ["No customer selected."];
  const attached = attachedRecords(ws, customer.id);
  if (!attached.length) return [];

  const list = attached.map((a) => a.label);
  const joined = list.length === 1
    ? list[0]
    : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;

  return [
    `This customer has ${joined} against them. Deleting the customer would leave those documents `
    + `addressed to nobody, so it is not allowed from here.`,
    /* THE ANSWER THEY ACTUALLY WANT. A refusal with no way forward reads as
       a broken button; nine times in ten the thing meant by "delete this
       customer" is "take them off my list", and Lost does that without
       losing what was sent. */
    `To take them off the active list without losing the history, set their stage to Lost instead.`,
  ];
}

export const canDelete = (ws: RemoveWorkspace, customer: Customer | null): boolean =>
  deleteBlockers(ws, customer).length === 0;

/**
 * What the confirmation asks, naming the customer.
 *
 * NAMES THEM, because "Delete this customer?" on a list of a hundred and
 * eighty rows is how the wrong row gets deleted — the mouse has moved since
 * the click and the dialog is the last chance to notice.
 */
export const confirmDeleteMessage = (name: string): string =>
  `Delete ${name || "this customer"}? This cannot be undone.`;

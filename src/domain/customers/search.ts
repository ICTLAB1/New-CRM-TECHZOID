import type { Customer } from "./customer";

/**
 * How a customer is looked up, in one place.
 *
 * WHY IT IS A DEFINITION AND NOT A FILTER TYPED INTO EACH SCREEN. There are
 * several places where somebody has to find a customer — the Customers list,
 * the picker on a quotation, the picker on a renewal — and the question is
 * the same question every time. Written separately they drift, and the one
 * that matters most is always the one that was written in a hurry: the
 * picker, where somebody is halfway through a document.
 *
 * WHAT IT SEARCHES, and why each of them:
 *
 *  - company, contact, email, phone — what a person types from memory.
 *  - city and state — "that lot in Bhiwadi", when the name has gone.
 *  - gstin — pasted off a purchase order, which is the whole reason it is
 *    on the record.
 *  - code — the customer ID A PERSON CAN SEE, CUST-000124, printed on every
 *    document raised for them. The Customers list searched `id`, the
 *    database key the customer record itself says "nobody should ever be
 *    shown", and not `code`. So reading an ID off a quotation and pasting
 *    it into the search found nothing. Both are searched now; `id` stays
 *    because the website files a lead under it.
 *  - websiteReference — the reference the website admin shows.
 *
 * Matching is case-insensitive, on a substring, and a query of several words
 * matches a record that contains all of them anywhere — "acme delhi" finds
 * Acme Industries in New Delhi, which a single substring never would.
 */
const FIELDS = (c: Customer): readonly (string | undefined)[] => [
  c.company, c.contact, c.email, c.phone, c.altPhone,
  c.city, c.state, c.gstin, c.pan,
  c.code, c.id, c.websiteReference,
];

/** Whether this customer answers to this query. An empty query matches all. */
export function customerMatches(customer: Customer, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = FIELDS(customer).filter(Boolean).join(" ").toLowerCase();
  return words.every((w) => hay.includes(w));
}

/** The customers answering to this query, in the order they were given. */
export function searchCustomers(
  customers: readonly Customer[],
  query: string,
): Customer[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...customers];
  return customers.filter((c) => customerMatches(c, query));
}

/**
 * The line under a customer's name in a picker.
 *
 * Two customers called "Sapphire" is the ordinary case, and a list of names
 * alone cannot tell them apart. The city and the customer ID are what a
 * person actually uses to decide, so they are what is shown.
 */
export interface SubtitleFields {
  code?: string;
  contact?: string;
  city?: string;
  state?: string;
}

export function customerSubtitle(customer: SubtitleFields): string {
  return [customer.code, customer.contact, customer.city || customer.state]
    .map((v) => (v ?? "").trim())
    .filter(Boolean)
    .join(" · ");
}

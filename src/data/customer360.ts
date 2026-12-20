import { getDb, hasBackend } from "./backend";
import type { ProfileActivity, ProfileAdvance, ProfileBill, ProfileContact, ProfileDeal } from "../domain/customers/profile";

/**
 * The parts of a customer's record that live outside the workspace.
 *
 * Contacts, activities, deals and bills are not in WorkspaceData, and adding
 * them would load every one of them on every screen to serve a panel that
 * opens for one customer at a time. Fetched here instead, for the customer
 * being looked at, when they are looked at.
 *
 * NOTHING HERE THROWS. A customer's record is still worth showing when one
 * of five queries fails — a missing deals list is a missing section, not a
 * blank screen, and the alternative is that one unavailable table takes the
 * whole record down with it.
 */

const rows = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v : []);
const str = (v: unknown) => String(v ?? "");
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);

export interface Customer360 {
  contacts: ProfileContact[];
  activities: ProfileActivity[];
  deals: ProfileDeal[];
  bills: ProfileBill[];
  /** Money received against no invoice — see domain/receipts. */
  advances: ProfileAdvance[];
  /** Which sections could not be read, so the panel can say so rather than
   *  showing an empty one that looks like "nothing here". */
  unavailable: string[];
}

const EMPTY: Customer360 = { contacts: [], activities: [], deals: [], bills: [], advances: [], unavailable: [] };

async function safely<T>(label: string, run: () => Promise<T>, fallback: T, failed: string[]): Promise<T> {
  try {
    return await run();
  } catch {
    failed.push(label);
    return fallback;
  }
}

export async function loadCustomer360(customerId: string): Promise<Customer360> {
  if (!customerId || !hasBackend()) return EMPTY;
  const db = getDb();
  const unavailable: string[] = [];

  const [contacts, activities, deals, bills, advances] = await Promise.all([
    safely("contacts", async () => {
      const { data } = await db.from("contacts").select("id, name, email, phone, is_primary, data")
        .eq("customer_id", customerId);
      return rows(data).map((r): ProfileContact => ({
        id: str(r.id),
        name: str(r.name),
        email: str(r.email),
        phone: str(r.phone),
        role: str((r.data as { designation?: string } | null)?.designation ?? ""),
        isPrimary: !!r.is_primary,
      }));
    }, [] as ProfileContact[], unavailable),

    safely("activities", async () => {
      const { data } = await db.from("activities")
        .select("id, kind, occurred_at, data, owner_id")
        .eq("subject_type", "customer").eq("subject_id", customerId)
        .order("occurred_at", { ascending: false }).limit(50);
      return rows(data).map((r): ProfileActivity => ({
        id: str(r.id),
        kind: str(r.kind) || "note",
        at: str(r.occurred_at).slice(0, 10),
        summary: str((r.data as { summary?: string; subject?: string } | null)?.summary
          ?? (r.data as { subject?: string } | null)?.subject ?? ""),
        by: str(r.owner_id),
      }));
    }, [] as ProfileActivity[], unavailable),

    safely("deals", async () => {
      const { data } = await db.from("deals")
        .select("id, stage, value, currency, expected_close, data")
        .eq("customer_id", customerId);
      return rows(data).map((r): ProfileDeal => ({
        id: str(r.id),
        stage: str(r.stage),
        value: num(r.value),
        currency: str(r.currency) || "INR",
        expectedClose: str(r.expected_close).slice(0, 10),
        title: str((r.data as { title?: string } | null)?.title ?? ""),
      }));
    }, [] as ProfileDeal[], unavailable),

    safely("bills", async () => {
      /* `invoice_date` and the payments inside `data` are read for the
         statement of account, which is the ledger rather than the balance:
         what is owed can be worked out from two numbers, but what happened
         cannot. */
      const { data } = await db.from("payment_bills")
        .select("id, invoice_no, invoice_date, due_date, amount, amount_paid, currency, status, data")
        .eq("customer_id", customerId);
      const today = new Date().toISOString().slice(0, 10);
      return rows(data).map((r): ProfileBill => {
        const due = str(r.due_date).slice(0, 10);
        const days = due && due < today
          ? Math.round((Date.parse(today) - Date.parse(due)) / 86_400_000)
          : 0;
        const blob = (r.data ?? {}) as { payments?: unknown; against?: unknown };
        return {
          id: str(r.id),
          invoiceNo: str(r.invoice_no),
          invoiceDate: str(r.invoice_date).slice(0, 10),
          dueOn: due,
          amount: num(r.amount),
          balance: num(r.amount) - num(r.amount_paid),
          currency: str(r.currency) || "INR",
          status: str(r.status) || "open",
          daysOverdue: days,
          /* WHAT THIS INVOICE BILLS, so the statement can say so. Read
             defensively: the blob is untyped JSON and older bills carry
             no link at all. */
          against: (() => {
            const a = (blob.against ?? null) as { source?: string; id?: string; number?: string } | null;
            if (!a || !a.id || !a.number) return null;
            const source = a.source === "proforma" ? "proforma" : a.source === "invoice" ? "invoice" : "quotation";
            return { source, id: str(a.id), number: str(a.number) };
          })(),
          payments: rows(blob.payments).map((p) => ({
            id: str(p.id),
            date: str(p.date).slice(0, 10),
            amount: num(p.amount),
            method: str(p.method),
            reference: str(p.reference),
          })),
        };
      });
    }, [] as ProfileBill[], unavailable),

    safely("advances", async () => {
      /* RECEIPTS ONLY. A refund is stored in the same table — see
         supabase/082 — but on the statement it is a consequence of its
         receipt, drawn from the receipt's own row, not a second advance. */
      const { data } = await db.from("receipt_vouchers")
        .select("id, number, received_on, amount, currency, state, adjusted, data")
        .eq("customer_id", customerId)
        .eq("kind", "receipt");
      return rows(data).map((r): ProfileAdvance => {
        const blob = (r.data ?? {}) as {
          method?: unknown; reference?: unknown;
          refunded?: unknown; refundNumber?: unknown; refundedOn?: unknown;
        };
        return {
          id: str(r.id),
          number: str(r.number),
          receivedOn: str(r.received_on).slice(0, 10),
          amount: num(r.amount),
          currency: str(r.currency) || "INR",
          state: str(r.state) || "issued",
          adjusted: num(r.adjusted),
          method: str(blob.method),
          reference: str(blob.reference),
          refunded: num(blob.refunded),
          refundNumber: str(blob.refundNumber),
          refundedOn: str(blob.refundedOn).slice(0, 10),
        };
      });
    }, [] as ProfileAdvance[], unavailable),
  ]);

  return { contacts, activities, deals, bills, advances, unavailable };
}

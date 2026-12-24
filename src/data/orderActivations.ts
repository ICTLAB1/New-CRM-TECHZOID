import { getDb, hasBackend } from "./backend";

/**
 * Reading and writing the activation keys we have handed over.
 *
 * THE ASYMMETRY IS THE POINT. Writing goes to the table; reading comes
 * back through activation_summary(), which returns the last four
 * characters and nothing else. There is deliberately no function here
 * that reads the key column, because this module is loaded in the
 * browser and a browser has no business holding a licence it did not
 * just have typed into it.
 *
 * An Admin who genuinely needs the whole key reads it from the table
 * directly — RLS lets them and lets nobody else — rather than through a
 * convenience added here that the next screen would quietly start using.
 */

export interface ActivationRow {
  customerId: string;
  orderRef: string;
  product: string;
  activationKey: string;
  sentTo: string;
}

/** What a panel may show: enough to identify, not enough to use. */
export interface ActivationSummary {
  id: string;
  orderRef: string;
  product: string;
  /** "••••QRJW". Masked in Postgres, so the key never crosses the wire. */
  keyTail: string;
  sentTo: string;
  sentAt: string;
}

const newId = () =>
  `act-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/**
 * Write the keys that are about to be emailed.
 *
 * THROWS RATHER THAN RETURNING A FLAG. sendOrderStatus calls this before
 * it sends and aborts the whole send if it raises — see the long note
 * there. A silent failure would be the one outcome that design exists to
 * prevent, so the failure has to be loud enough to stop the caller.
 */
export async function recordActivationKeys(rows: readonly ActivationRow[]): Promise<void> {
  if (!rows.length) return;
  if (!hasBackend()) {
    throw new Error("Not connected to the database, so the keys cannot be recorded.");
  }

  const { error } = await getDb().from("order_activations").insert(
    rows.map((r) => ({
      id: newId(),
      customer_id: r.customerId,
      order_ref: r.orderRef,
      product: r.product,
      activation_key: r.activationKey,
      sent_to: r.sentTo,
    })),
  );

  /* The message is passed up as the database gave it, so a refusal that
     is really "you are not a member of this company" does not reach the
     sender as a generic failure they cannot act on. */
  if (error) throw new Error(error.message || "The activation keys could not be saved.");
}

/** The masked history for one customer. Safe for any member to see. */
export async function activationHistory(customerId: string): Promise<ActivationSummary[]> {
  if (!hasBackend()) return [];
  const { data, error } = await getDb().rpc("activation_summary", { p_customer: customerId });
  if (error) return [];
  return (Array.isArray(data) ? data : []).map((r: Record<string, unknown>) => ({
    id: String(r.id ?? ""),
    orderRef: String(r.order_ref ?? ""),
    product: String(r.product ?? ""),
    keyTail: String(r.key_tail ?? ""),
    sentTo: String(r.sent_to ?? ""),
    sentAt: String(r.sent_at ?? "").slice(0, 10),
  }));
}

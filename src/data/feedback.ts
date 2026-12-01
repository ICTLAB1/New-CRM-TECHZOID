import { getDb } from "./backend";
import type { FeedbackChannel, FeedbackRequest, FeedbackStatus } from "../domain/feedback/history";

/**
 * Reading and writing the record of who has been asked for a review.
 *
 * THE ROW IS CLAIMED BEFORE THE MESSAGE GOES. `claim` inserts it as
 * `sending`; `settle` moves it to `sent` or `failed` once the mailbox has
 * answered. A send that dies in between — the tab closed, the token
 * expired mid-flight — leaves a row saying "we tried and do not know",
 * which the ninety-day rule counts against asking again. For a feature
 * whose entire job is to avoid asking a customer twice, an attempt that
 * leaves no trace is the one failure that matters.
 *
 * NOTHING HERE DECIDES WHO MAY DO IT. Row-level security does: see
 * supabase/066_feedback_requests.sql, where the insert policy pins
 * `sent_by` to the caller so nobody can file a request under a
 * colleague's name, reads are open to the whole company so the second
 * salesperson sees the warning the first one created, and there is no
 * delete at all.
 */

const TABLE = "feedback_requests";

interface Row {
  id: string;
  customer_id: string;
  sent_to: string;
  channel: string;
  sent_by: string;
  sent_at: string;
  product: string | null;
  status: string;
  error: string | null;
}

const toRequest = (r: Row): FeedbackRequest => ({
  id: String(r.id),
  customerId: String(r.customer_id),
  sentTo: String(r.sent_to ?? ""),
  channel: (r.channel === "whatsapp" ? "whatsapp" : "email") as FeedbackChannel,
  sentBy: String(r.sent_by ?? ""),
  sentAt: String(r.sent_at ?? ""),
  product: String(r.product ?? ""),
  status: (["sending", "sent", "failed"].includes(String(r.status))
    ? String(r.status)
    : "sent") as FeedbackStatus,
  error: r.error,
});

/**
 * Every request this company has sent.
 *
 * RETURNS AN EMPTY LIST RATHER THAN THROWING when the table cannot be
 * read — a workspace that has not had migration 066 yet, most obviously.
 * The badge and the warning then simply do not appear, which is how the
 * Customers list behaved the day before this feature existed. Taking the
 * whole screen down because a nicety is unavailable would be a poor trade.
 *
 * The cost of that choice, stated rather than hidden: with no history the
 * ninety-day guard cannot fire, so a send goes ahead. The alternative —
 * refusing to send when we cannot check — would make an unmigrated
 * database look like a broken feature instead of an absent one.
 */
export async function loadFeedbackRequests(companyId?: string | null): Promise<FeedbackRequest[]> {
  try {
    const q = getDb().from(TABLE).select("id, customer_id, sent_to, channel, sent_by, sent_at, product, status, error");
    const { data, error } = await (companyId ? q.eq("company_id", companyId) : q);
    if (error) throw error;
    return ((data as Row[] | null) ?? []).map(toRequest);
  } catch (err) {
    console.error("feedback history could not be read:", err);
    return [];
  }
}

/** Write the row before sending. Throws, because a send must not proceed
 *  if we could not record that it was about to happen. */
export async function claimFeedbackRequest(input: {
  id: string;
  companyId: string;
  customerId: string;
  sentTo: string;
  channel: FeedbackChannel;
  sentBy: string;
  product: string;
}): Promise<void> {
  const { error } = await getDb().from(TABLE).insert({
    id: input.id,
    company_id: input.companyId,
    customer_id: input.customerId,
    sent_to: input.sentTo,
    channel: input.channel,
    sent_by: input.sentBy,
    product: input.product,
    status: "sending",
  });
  if (error) throw new Error(String((error as { message?: string }).message ?? "Could not record the request."));
}

/**
 * Record how it went.
 *
 * SWALLOWS ITS OWN FAILURE, unlike the claim. By the time this runs the
 * message has already gone or already failed; throwing here would turn a
 * successful send into an error on screen and invite somebody to send it
 * a second time. The row stays `sending`, which the ninety-day rule
 * counts — the cautious side of the only decision it affects.
 */
export async function settleFeedbackRequest(
  id: string,
  status: Extract<FeedbackStatus, "sent" | "failed">,
  error?: string,
): Promise<void> {
  try {
    const { error: err } = await getDb()
      .from(TABLE)
      .update({ status, error: error ? String(error).slice(0, 500) : null })
      .eq("id", id);
    if (err) throw err;
  } catch (err) {
    console.error("feedback request status could not be updated:", err);
  }
}

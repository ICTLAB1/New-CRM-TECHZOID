/**
 * Claiming a renewal reminder before sending it.
 *
 * ── WHY A CLAIM AND NOT A CHECK ──────────────────────────────────────
 *
 * The obvious shape is "have we sent this today? no? then send". Two runs a
 * millisecond apart both read "no" and the customer gets two emails. So the
 * row is INSERTED FIRST and the send only happens if the database accepted
 * it: renewal_reminders_once_idx makes the second insert fail, and the
 * second run sends nothing. The database is the lock, not the job.
 *
 * THE COST OF THAT ORDER, STATED PLAINLY. If the claim succeeds and the
 * send then fails, the row is marked `failed` — and because the unique
 * index ignores failed rows, the next run may try again. If the process
 * dies between the claim and the mark, the claim is left reading `sent`
 * and that reminder is lost for the day. That is the right way round: the
 * same crash in the other order sends the email twice, and a reminder sent
 * twice cannot be taken back while a reminder missed is one the owner is
 * told about in the morning digest.
 *
 * NOTHING HERE DECIDES WHETHER TO SEND. It records.
 */

/** Was this refused because the row already existed? */
const isDuplicate = (error) =>
  String(error?.code ?? "") === "23505"
  || /duplicate key|unique constraint/i.test(String(error?.message ?? ""));

/**
 * Take the day's slot for one reminder, or report that it is taken.
 *
 * @returns {Promise<{claimed: boolean, id?: string, reason?: string}>}
 *   claimed false with reason "already" means somebody already sent it
 *   today — ordinary, and not a failure.
 */
export async function claimRenewal(admin, { companyId, kind = "customer", subjectId, step, channel, sentOn, address = "" }) {
  if (!companyId || !subjectId || !channel || !sentOn) {
    return { claimed: false, reason: "incomplete claim" };
  }
  try {
    const { data, error } = await admin
      .from("renewal_reminders")
      .insert({
        company_id: companyId,
        kind,
        subject_id: String(subjectId),
        step: Number(step) || 0,
        channel,
        sent_on: sentOn,
        status: "sent",
        address: String(address ?? "").slice(0, 200),
      })
      .select("id")
      .maybeSingle();

    if (error) return { claimed: false, reason: isDuplicate(error) ? "already" : error.message };
    return { claimed: true, id: data?.id };
  } catch (err) {
    /* A thrown duplicate is still a duplicate: some clients raise rather
       than return. Treating it as a real error would make the job log an
       alarm every morning for the ordinary case of a second run. */
    if (isDuplicate(err)) return { claimed: false, reason: "already" };
    return { claimed: false, reason: String(err?.message ?? err) };
  }
}

/**
 * The send failed after the claim: say so on the row.
 *
 * Marking it `failed` is what lets a later run try again — the unique index
 * skips failed rows — and it is what puts the reason in front of the
 * account owner instead of in a console nobody reads at ten in the morning.
 */
export async function markFailed(admin, id, reason) {
  if (!id) return;
  try {
    await admin
      .from("renewal_reminders")
      .update({ status: "failed", error: String(reason ?? "").slice(0, 500) })
      .eq("id", id);
  } catch (err) {
    /* The send still failed and the owner is still told, from the digest
       this run builds in memory. Only the record of it failed. */
    console.error("renewal reminders: could not mark a failure —", err?.message ?? err);
  }
}

/**
 * A reminder that never got as far as a claim — no email address on the
 * customer, no consent for WhatsApp.
 *
 * WRITTEN DOWN ANYWAY, as a failed row. A renewal that reached nobody is
 * otherwise invisible: the job's log is not read, the customer says nothing
 * because they were told nothing, and the first anybody hears of it is the
 * licence lapsing. The row is what the Subscriptions screen will read to
 * show "could not remind — no email address".
 */
export async function recordBlocked(admin, { companyId, subjectId, step, channel, sentOn, reason }) {
  if (!companyId || !subjectId) return;
  try {
    await admin.from("renewal_reminders").insert({
      company_id: companyId,
      kind: "customer",
      subject_id: String(subjectId),
      step: Number(step) || 0,
      channel,
      sent_on: sentOn,
      status: "failed",
      error: String(reason ?? "").slice(0, 500),
    });
  } catch (err) {
    console.error("renewal reminders: could not record a blocked reminder —", err?.message ?? err);
  }
}

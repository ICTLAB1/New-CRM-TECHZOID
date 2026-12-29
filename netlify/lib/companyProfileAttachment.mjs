/**
 * The company profile PDF, to go out beside a quotation.
 *
 * ── WHY THIS IS DECIDED ON THE SERVER ────────────────────────────────
 *
 * "Every quotation carries the profile" is a rule, and a rule the browser
 * opts into is a rule that is off for whoever forgets. The browser already
 * ships the quotation's own PDF; it does not ship this one. The server
 * fetches it from `company_profiles` and adds it, so the only way a
 * quotation goes out without it is if there is none on file.
 *
 * It also keeps a two-megabyte marketing PDF off the wire twice — once up
 * from the browser and once out to the customer — for every send.
 *
 * ── THE COMPANY IS CHECKED, NOT TAKEN ON TRUST ───────────────────────
 *
 * The browser names the company and a browser can name any company.
 * Without the membership check, somebody signed in to one business could
 * attach another business's profile to their own mail. Same check
 * profile-send.mjs makes, for the same reason.
 *
 * ── ONCE PER CUSTOMER, NOT ONCE PER MESSAGE ──────────────────────────
 *
 * The profile is an introduction. It earns its place on the first email a
 * customer gets from us and is dead weight on the fourth revision of the
 * same quotation — a megabyte of marketing re-sent to somebody who has
 * already read it, on every message, which is both rude and a thing bulk
 * filters notice.
 *
 * So it goes out once per customer. `profile_sends` already exists to
 * answer exactly this question — "have we sent this customer the profile?"
 * — and already backs the screen that asks it before offering to send one
 * again. Recording the quotation's copy there too means the two routes
 * stop being blind to each other, which they were.
 *
 * A message with no customer against it — a pasted address, somebody not
 * in the CRM yet — cannot be checked, and is treated as an introduction.
 * Getting the profile twice is a smaller harm than a first contact that
 * never gets it at all.
 *
 * ── AND IT NEVER STOPS THE QUOTATION ─────────────────────────────────
 *
 * Every failure here returns "no attachment" rather than an error. A
 * quotation is the message the customer is waiting for; a marketing PDF
 * that is missing, oversized, or momentarily unreadable must not be what
 * stops it leaving. The reason is logged, not raised.
 */

import { checkAttachment } from "./validate.mjs";

/**
 * How much room the profile may take.
 *
 * Microsoft rejects a message whose parts total more than about 4 MB on
 * this API, and the quotation itself is already on it. 3 MB for the pair
 * leaves the headers and the HTML body their share — and a profile too
 * large to send beside a quotation is a profile that needs compressing,
 * not a quotation that needs to fail.
 */
export const MAX_TOTAL_BYTES = 3 * 1024 * 1024;

/**
 * @param admin      service-role client
 * @param companyId  the company the quotation belongs to
 * @param userId     who is sending, for the membership check
 * @param usedBytes  what the quotation's own attachment already takes
 * @param customerId who it is going to, when it is one of ours
 * @returns the attachment to add, or null
 */
export async function companyProfileAttachment(
  admin, { companyId, userId, usedBytes = 0, customerId = null, arm = "default" } = {},
) {
  const id = String(companyId ?? "").trim();
  if (!id || !userId) return null;
  const customer = String(customerId ?? "").trim();

  try {
    /* Asked before the profile is even read: a customer who already has it
       needs neither the row fetched nor the megabyte encoded. A failure to
       ANSWER is not a yes — see the catch, which attaches nothing. */
    if (customer) {
      const { data: already, error: sentErr } = await admin
        .from("profile_sends")
        .select("id")
        .eq("company_id", id)
        .eq("customer_id", customer)
        .eq("status", "sent")
        .limit(1)
        .maybeSingle();
      if (sentErr) throw new Error(sentErr.message);
      if (already) return null;
    }

    const { data: member, error: memberErr } = await admin
      .from("company_members")
      .select("user_id")
      .eq("company_id", id)
      .eq("user_id", userId)
      .maybeSingle();
    if (memberErr) throw new Error(memberErr.message);
    if (!member) {
      console.warn("company profile: not a member of", id, "— nothing attached");
      return null;
    }

    /* ── THE ARM'S OWN PROFILE, AND NEVER ANOTHER ARM'S ───────────
    
       A quotation to a Dubai customer went out with the Indian
       company's profile attached. The two arms are different legal
       persons: the Indian profile names a different registration, a
       different address and a different company, so to a UAE customer
       it is not an introduction, it is a contradiction of the
       letterhead on the quotation it arrived with.
    
       SO THERE IS NO FALLBACK. If the UAE arm has no profile uploaded,
       nothing is attached and the sender is told why. That is the whole
       point: attaching the wrong company's introduction is the fault
       being fixed, and quietly reaching for it when the right one is
       missing would reinstate it under a different name. */
    const wanted = String(arm ?? "default").trim() || "default";
    const { data: profile, error } = await admin
      .from("company_profiles")
      .select("file_name, mime, content")
      .eq("company_id", id)
      .eq("arm", wanted)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!profile?.content) {
      if (wanted !== "default") {
        console.warn("company profile: none uploaded for arm", wanted, "— nothing attached");
      }
      return null;
    }

    /* Re-checked here even though the upload checked it: this row can have
       been written by another route since, or predate a tightened limit. */
    const att = checkAttachment(profile.content, profile.file_name, MAX_TOTAL_BYTES);
    if (!att.ok) {
      console.warn("company profile: not attached —", att.error);
      return null;
    }

    if (usedBytes + att.attachment.bytes > MAX_TOTAL_BYTES) {
      console.warn(
        "company profile: not attached — the quotation and the profile come to",
        Math.round((usedBytes + att.attachment.bytes) / 1048576 * 10) / 10,
        "MB, over the limit",
      );
      return null;
    }

    return { ...att.attachment, mime: profile.mime || "application/pdf" };
  } catch (err) {
    console.error("company profile: could not be read —", err?.message ?? err);
    return null;
  }
}

/**
 * May this person send from that mailbox?
 *
 * ── WHY THIS IS NOT JUST THE RPC ─────────────────────────────────────
 *
 * supabase/073 put the rule in one place — `may_send_from(account,
 * profile)` — and rewrote the picker's list to use it, so the two could
 * not drift apart. The endpoints then call that function and fail
 * CLOSED when it cannot be asked, which is right: a question that could
 * not be answered is not a yes.
 *
 * REPORTED FROM THE LIVE CRM: every send that named a mailbox came back
 * "Could not check that you may send from that mailbox. Try again." —
 * while the picker beside it listed mailboxes perfectly. That pair of
 * symptoms has one shape: `my_sending_accounts` exists (024 created it
 * with the rule written inline) and `may_send_from` does not, because
 * 073 never reached that database. Nobody noticed for as long as nobody
 * chose a mailbox by hand.
 *
 * ── SO A MISSING FUNCTION IS ANSWERED, NOT SHRUGGED AT ───────────────
 *
 * When the database says that function does not exist, the same rule is
 * applied here instead — the identical three conditions 073 wrote,
 * against the same tables. It is not a weaker check and it is not a
 * default of yes: it is the rule, asked a different way.
 *
 * ── EVERYTHING ELSE STILL FAILS CLOSED ───────────────────────────────
 *
 * A timeout, a permission error, a connection that dropped: those are
 * questions that could not be answered, and they are refused exactly as
 * before. Only "there is no such function" is handled, because only that
 * one has an answer this file can work out for itself.
 */

/** Postgres and PostgREST's ways of saying the function is not there. */
const MISSING = /PGRST202|42883|could not find the function|does not exist/i;

export const looksMissing = (err) =>
  MISSING.test(String(err?.code ?? "") + " " + String(err?.message ?? ""));

/**
 * The rule of supabase/073, applied directly.
 *
 * Mirrors may_send_from(): the mailbox exists and is not disabled, AND
 * the person connected it, or is an Admin or Manager, or has been
 * granted it.
 */
export async function maySendFromInline(admin, accountId, profileId) {
  const { data: account, error } = await admin
    .from("email_accounts")
    .select("id, connected_by, disabled_at")
    .eq("id", accountId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!account || account.disabled_at) return false;

  if (account.connected_by && account.connected_by === profileId) return true;

  const { data: who, error: whoError } = await admin
    .from("profiles")
    .select("role")
    .eq("id", profileId)
    .maybeSingle();
  if (whoError) throw new Error(whoError.message);
  if (who?.role === "Admin" || who?.role === "Manager") return true;

  const { data: grant, error: grantError } = await admin
    .from("email_account_grants")
    .select("account_id")
    .eq("account_id", accountId)
    .eq("profile_id", profileId)
    .maybeSingle();
  if (grantError) throw new Error(grantError.message);
  return !!grant;
}

/**
 * The answer, however the database is able to give it.
 *
 * Throws when it could not be worked out at all — the caller refuses the
 * send on that, and must go on doing so.
 */
export async function maySendFrom(admin, accountId, profileId) {
  try {
    const { data, error } = await admin.rpc("may_send_from", {
      p_account: accountId, p_profile: profileId,
    });
    if (error) throw Object.assign(new Error(error.message), { code: error.code });
    return data === true;
  } catch (err) {
    if (!looksMissing(err)) throw err;
    console.warn("may_send_from is not in this database — applying the same rule here. Run supabase/073.");
    return maySendFromInline(admin, accountId, profileId);
  }
}

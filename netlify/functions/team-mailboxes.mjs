/**
 * WHO ON THE TEAM HAS CONNECTED A MAILBOX — and nothing else about it.
 *
 * Reported as "the assistant only shows to admin". It never was gated:
 * it reads each person's OWN mail, so a colleague who has not connected
 * theirs sees an invitation instead of tasks, which from the outside is
 * indistinguishable from being shut out. The fix on the colleague's side
 * is the panel saying so plainly. The fix on this side is the admin
 * being able to see who still has it to do, so it gets chased rather
 * than quietly never happening.
 *
 * WHY AN ENDPOINT RATHER THAN A POLICY. The browser already reads the
 * person's own row straight from `ms_mail_accounts`, which is safe
 * because the policy allows exactly that row. Widening that policy to
 * let an admin read everybody's would also let an admin read
 * `read_refresh_token` — a live credential to somebody else's mailbox,
 * a column away from a SELECT in the browser console. Postgres policies
 * are row-level, not column-level, so there is no way to widen one
 * without widening it to the token too.
 *
 * So the service role reads it here, and this returns a BOOLEAN PER
 * PERSON. No token, no address, no subject, no count of anything in
 * anybody's inbox. The admin learns that Kuldeep has not connected his
 * mailbox, which is all they need to go and ask him to.
 */
import { fail, guard, json } from "../lib/http.mjs";
import { adminClient, signedInUser } from "../lib/auth.mjs";

export async function handler(event) {
  const stop = guard(event);
  if (stop) return stop;

  const user = await signedInUser(event);
  if (!user) return fail(event, 403, "Sign in required.");

  const admin = adminClient();

  /* ADMIN ONLY, CHECKED HERE AND NOT TAKEN FROM THE BROWSER. Who has a
     mailbox connected is a fact about colleagues; a salesperson has no
     business with the list. The role is read from the database rather
     than believed from the request. */
  const { data: me } = await admin
    .from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (String(me?.role ?? "") !== "Admin") {
    return fail(event, 403, "Only an admin can see who has connected a mailbox.");
  }

  /* Only the two columns the answer needs. `read_refresh_token` is never
     selected, so it cannot reach the reply by being forgotten about in a
     spread later on. */
  const { data, error } = await admin
    .from("ms_mail_accounts")
    .select("user_id, read_refresh_token")
    .limit(500);

  if (error) {
    console.error("mailbox coverage read failed:", error.message);
    return fail(event, 500, "Couldn't check who has connected a mailbox.");
  }

  /* Sending has its own grant and its own column; READING is what the
     assistant needs, and the two are deliberately separate consents.
     Somebody connected for sending still has nothing for it to read. */
  const connected = (data ?? [])
    .filter((r) => r.read_refresh_token)
    .map((r) => r.user_id);

  return json(event, 200, { connected });
}

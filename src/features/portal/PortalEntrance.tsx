import { useCallback, useState } from "react";

import { CustomerLogin } from "./CustomerLogin";
import { CustomerPortal } from "./CustomerPortal";
import { clearSession, readSession } from "../../domain/portal/session";

/**
 * What /login actually renders.
 *
 * ── WHY THIS SITS BETWEEN THE TWO ────────────────────────────────────
 *
 * /login is not really "the sign-in page", it is "the way in". Somebody
 * who signed in yesterday and typed the address again should land in
 * their account, not be asked for a password they already gave; and
 * somebody whose session ended halfway through reading an invoice
 * should get the password box back without losing the tab.
 *
 * So the decision — form or account — is made here, once, and either
 * side can hand back to the other: CustomerLogin calls onSignedIn, and
 * CustomerPortal calls onSignedOut when the server says the session is
 * no longer good.
 *
 * ── SIGNING OUT IS LOCAL AND REMOTE ──────────────────────────────────
 *
 * Dropping the token from storage is what the customer sees. Telling
 * the server to revoke it is what actually ends it — otherwise a copy
 * taken from storage beforehand would keep working for a fortnight.
 * Both happen; the local part is not made to wait on the network, so
 * signing out works with no connection.
 */
export function PortalEntrance() {
  const [session, setSession] = useState(() => readSession()?.token ?? "");

  const signedOut = useCallback(() => {
    clearSession();
    setSession("");
  }, []);

  if (!session) {
    return <CustomerLogin onSignedIn={() => setSession(readSession()?.token ?? "")} />;
  }

  /* token="" on purpose: somebody at /login has no link to fall back
     on, and passing the page's own URL as one would be nonsense. */
  return <CustomerPortal token="" session={session} onSignedOut={signedOut} />;
}

import { useState } from "react";

import { Button, Field, Input } from "../../components/primitives";
import { fnPath } from "../../data/functions";
import { saveSession } from "../../domain/portal/session";

/**
 * The customer's sign-in page, at /login.
 *
 * ── WHAT IT DELIBERATELY DOES NOT DO ─────────────────────────────────
 *
 * No "forgot password" link. There is no self-service reset: an admin
 * sets the password and tells the customer. A link that went nowhere,
 * or to a form that emailed a reset to an address the customer may no
 * longer control, would be worse than saying plainly who to ask.
 *
 * No hint about which half was wrong. The server answers the same
 * sentence for an unknown user ID, a wrong password and a disabled
 * account, and this page prints what it is given rather than trying to
 * be more helpful than the server was willing to be.
 *
 * No client-side validation beyond "both boxes have something in them".
 * A rule here that the server does not share would lock somebody out of
 * a password that actually works.
 */
export function CustomerLogin({ onSignedIn }: { onSignedIn: () => void }) {
  const [userId, setUserId] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;

    setBusy(true);
    setError("");
    try {
      const res = await fetch(fnPath("customer-login"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId, password }),
      });
      const body = await res.json() as { ok?: boolean; error?: string; session?: string; expiresAt?: string; company?: string };

      if (!res.ok || !body.ok || !body.session) {
        setError(body.error || "That didn't work. Try again in a moment.");
        return;
      }

      saveSession({
        token: body.session,
        expiresAt: body.expiresAt ?? "",
        company: body.company ?? "",
      });
      /* THE PASSWORD IS DROPPED THE MOMENT IT IS SPENT. It is of no
         further use to this page, and a React state holding it would
         sit in memory and in any crash report for as long as the tab is
         open. */
      setPassword("");
      onSignedIn();
    } catch {
      setError("We couldn't reach our system. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="portal-login">
      <form className="portal-login-card" onSubmit={(e) => void submit(e)}>
        <div className="portal-login-head">
          <div className="portal-login-name">TechZoid Technologies</div>
          <div className="portal-login-tag">Connect, Communicate &amp; Collaborate</div>
        </div>

        <h1 className="portal-login-title">Sign in to your account</h1>
        <p className="portal-login-sub">
          Your quotations, invoices, subscriptions and support tickets, in one place.
        </p>

        <Field label="User ID">
          <Input
            value={userId}
            onChange={(e) => setUserId(e.target.value)}
            /* username, not email: the ID may be an email address but it
               may equally be "meridian", and telling a password manager
               it is an email makes it offer the wrong thing. */
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            placeholder="meridian"
          />
        </Field>

        <Field label="Password">
          <Input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
          />
        </Field>

        {error ? <div className="notice notice-bad"><span>{error}</span></div> : null}

        <Button
          type="submit"
          tone="primary"
          size="lg"
          loading={busy}
          loadingLabel="Signing in…"
          disabled={busy || !userId.trim() || !password}
        >
          Sign in
        </Button>

        <p className="portal-login-help">
          Don&apos;t have a user ID, or forgotten your password? Email{" "}
          <a href="mailto:sales@techzoidtechnologies.com">sales@techzoidtechnologies.com</a>{" "}
          and we will set one up for you.
        </p>
        <p className="portal-login-help muted">
          A link we sent you on a quotation still works on its own — you do not
          need to sign in to open one.
        </p>
      </form>
    </div>
  );
}

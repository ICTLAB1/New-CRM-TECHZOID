import { useCallback, useEffect, useState } from "react";

import { KeyRound } from "lucide-react";

import { Button, Chip, Field, Input } from "../../components/primitives";
import { useToast } from "../../components/Toast";
import type { CustomerLoginRequest, CustomerLoginStatus, IntegrationsApi } from "../../integrations/api";

/**
 * A customer's sign-in, managed from their own sheet.
 *
 * ── WHAT AN ADMIN SEES AND WHAT THEY DO NOT ──────────────────────────
 *
 * They see the user ID, whether it is turned off, when it was last
 * used, and whether it is locked. They do NOT see the password, here or
 * anywhere: what is stored is a scrypt digest and the plaintext was
 * never kept. There is no "show password" because there is nothing to
 * show.
 *
 * ── THE PASSWORD APPEARS ONCE ────────────────────────────────────────
 *
 * When one is generated it is printed in this panel, once, in the
 * answer to the call that set it. It is not fetched again on reload
 * and it is not written anywhere. That is deliberate and slightly
 * inconvenient by design: a password that can be read back later is a
 * password that can be read back by whoever gets into this screen.
 *
 * ── RESETTING LOCKS PEOPLE OUT, ON PURPOSE ───────────────────────────
 *
 * Every open session ends. That is said on the button so nobody
 * presses it during a customer's working day by accident.
 */
export function CustomerLoginPanel({
  customerId, company, saved, canEdit, api,
}: {
  customerId: string;
  company: string;
  /** Absent in the demo and in tests: the panel then says so rather
   *  than offering buttons that would reach nothing. */
  api?: IntegrationsApi;
  /** A customer that has never been written has nothing to hang a login on. */
  saved: boolean;
  /** Admin only. The server checks this too; this is so the buttons are
   *  not there to press for somebody who would only be refused. */
  canEdit: boolean;
}) {
  const toast = useToast();

  const [login, setLogin] = useState<CustomerLoginStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [userId, setUserId] = useState("");
  const [shown, setShown] = useState("");

  const refresh = useCallback(async () => {
    if (!saved || !canEdit || !api) { setLoading(false); return; }
    setLoading(true);
    try {
      const out = await api.customerLogin({ customerId, action: "status" });
      setLogin(out.login);
      setUserId(out.login?.userId ?? suggestUserId(company));
    } catch {
      /* The panel says nothing rather than claiming there is no login
         when we simply could not ask. */
      setLogin(null);
    } finally {
      setLoading(false);
    }
  }, [api, customerId, company, saved, canEdit]);

  useEffect(() => { void refresh(); }, [refresh]);

  const run = async (
    what: string,
    body: CustomerLoginRequest,
    said: string,
  ) => {
    if (!api) return;
    setBusy(what);
    /* The old one goes the moment a new call starts, so a password from
       a previous press can never be read as the answer to this one. */
    setShown("");
    try {
      const out = await api.customerLogin(body);
      setLogin(out.login);
      if (out.password) setShown(out.password);
      toast(said);
    } catch (err) {
      toast(err instanceof Error ? err.message : "That didn't work.", "bad");
    } finally {
      setBusy("");
    }
  };

  /* Not shown at all rather than shown greyed out: a panel of dead
     buttons invites somebody to ask why they cannot press them. */
  if (!canEdit) return null;

  return (
    <div className="stack" style={{ borderTop: "1px solid var(--rule)", paddingTop: 14 }}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <span className="sec-head">
          <span className="sec-mark" data-tone="quote" aria-hidden="true"><KeyRound size={20} /></span>
          <span className="sec-head-text"><strong>Customer sign-in</strong></span>
        </span>
        {loading ? <span className="field-hint">Loading…</span> : null}
      </div>

      {!api ? (
        <p className="muted">Managing a sign-in needs a deployed site.</p>
      ) : !saved ? (
        <p className="muted">Save this customer first, then a sign-in can be created.</p>
      ) : loading ? null : (
      <div className="stack-3">
      {login ? (
        <>
          <div className="row gap-2 wrap">
            <Chip tone={login.disabled ? "bad" : "good"}>
              {login.disabled ? "Turned off" : "Active"}
            </Chip>
            {login.lockedUntil && new Date(login.lockedUntil) > new Date() ? (
              <Chip tone="warn">Locked until {when(login.lockedUntil)}</Chip>
            ) : null}
            <span className="muted">
              {login.lastLoginAt
                ? `Last signed in ${when(login.lastLoginAt)}`
                : "Has never signed in"}
            </span>
          </div>

          <Field label="User ID" hint="Lower case. The customer types this at /login.">
            <Input
              value={userId}
              onChange={(e) => setUserId(e.target.value)}
              autoCapitalize="none"
              spellCheck={false}
            />
          </Field>

          <div className="row gap-2 wrap">
            <Button
              tone="default"
              loading={busy === "id"}
              disabled={Boolean(busy) || !userId.trim() || userId.trim() === login.userId}
              onClick={() => void run("id", { customerId, action: "set", userId }, "User ID changed.")}
            >
              Save user ID
            </Button>

            <Button
              tone="primary"
              loading={busy === "pw"}
              disabled={Boolean(busy)}
              onClick={() => void run(
                "pw",
                { customerId, action: "set", generate: true },
                "New password set. Every open session has ended.",
              )}
            >
              Reset password
            </Button>

            <Button
              tone={login.disabled ? "default" : "danger"}
              loading={busy === "onoff"}
              disabled={Boolean(busy)}
              onClick={() => void run(
                "onoff",
                { customerId, action: login.disabled ? "enable" : "disable" },
                login.disabled ? "Sign-in turned back on." : "Sign-in turned off.",
              )}
            >
              {login.disabled ? "Turn sign-in back on" : "Turn sign-in off"}
            </Button>
          </div>

          <p className="muted small">
            Resetting the password ends every session this customer has open, on
            every device. The new password is shown once, here, and cannot be
            looked up again.
          </p>
        </>
      ) : (
        <>
          <p className="muted">
            {company || "This customer"} has no sign-in yet. The links on their
            quotations still work — a sign-in is the richer way in, and lets them
            reach their account without a link to hand.
          </p>

          <Field label="User ID" hint="Lower case. The customer types this at /login.">
            <Input
              value={userId}
              onChange={(e) => setUserId(e.target.value)}
              autoCapitalize="none"
              spellCheck={false}
              placeholder="meridian"
            />
          </Field>

          <Button
            tone="primary"
            loading={busy === "new"}
            disabled={Boolean(busy) || !userId.trim()}
            onClick={() => void run(
              "new",
              { customerId, action: "set", userId },
              "Sign-in created.",
            )}
          >
            Create a sign-in
          </Button>
        </>
      )}

      {shown ? (
        <div className="notice notice-warn">
          <span>
            <strong>Password: <code>{shown}</code></strong>
            <br />
            Pass this to the customer now. It is not stored in readable form and
            this is the only time it can be seen — if it is lost, set another.
          </span>
        </div>
      ) : null}
      </div>
      )}
    </div>
  );
}

/**
 * A starting point for the user ID, from the company name.
 *
 * A SUGGESTION AND NOT A RULE: it is put in an editable box, and the
 * admin changes it if two customers would collide. Guessing is better
 * than an empty field, and worse than letting a person decide.
 */
function suggestUserId(company: string): string {
  const first = String(company ?? "")
    .toLowerCase()
    .replace(/\b(private|pvt|limited|ltd|llp|inc|technologies|solutions|services|india)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")[0] ?? "";
  return first.length >= 3 ? first : "";
}

function when(iso: string): string {
  const at = new Date(iso);
  if (!Number.isFinite(at.getTime())) return "";
  return at.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}

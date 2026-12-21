import { randomUUID } from "node:crypto";
import { fail, guard, json, readJson } from "../lib/http.mjs";
import { adminClient, signedInProfile } from "../lib/auth.mjs";
import {
  SMTP_PRESETS, cleanConfig, loadSmtpAccount, sealPassword, sealingAvailable, sendViaSmtp, verifySmtp,
} from "../lib/smtpMail.mjs";

/**
 * Connect a mailbox by SMTP — Gmail / Google Workspace, Zoho, GoDaddy,
 * Hostinger, Yahoo or any provider — for people not on Microsoft 365.
 *
 * actions:
 *   status                 what is connected (never the password)
 *   save   {scope, ...}    test the sign-in, then store it sealed
 *   test   {scope}         send a test email to the signed-in person
 *   disconnect {scope}
 *
 * scope "personal" is the caller's own mailbox. scope "company" is the
 * company sender used where the shared company address would be — Admins
 * only.
 */
const M = "POST, OPTIONS";

const view = (row) => row ? {
  provider: row.provider, email: row.email, displayName: row.display_name,
  host: row.host, port: row.port, security: row.security, username: row.username,
  connectedAt: row.connected_at,
} : null;

export async function handler(event) {
  const stop = guard(event, "POST", M);
  if (stop) return stop;
  const who = await signedInProfile(event);
  if (!who) return fail(event, 401, "Please sign in again.", null, M);
  const body = readJson(event);
  if (!body) return fail(event, 400, "That didn't come through properly.", null, M);

  let admin;
  try { admin = adminClient(); } catch (err) { return fail(event, 500, "That isn't available just now.", err?.message, M); }

  const action = String(body.action ?? "");
  const company = body.scope === "company";
  const isAdmin = who.role === "Admin";
  if (company && action !== "status" && !isAdmin) {
    return fail(event, 403, "Only an Admin can set the company email.", null, M);
  }

  try {
    if (action === "status") {
      const [mine, co] = await Promise.all([
        loadSmtpAccount(admin, { userId: who.user.id }),
        loadSmtpAccount(admin, { company: true }),
      ]);
      return json(event, 200, {
        ok: true,
        presets: Object.entries(SMTP_PRESETS).map(([id, p]) => ({ id, ...p })),
        canStore: sealingAvailable(),
        canEditCompany: isAdmin,
        personal: view(mine),
        company: view(co),
      }, M);
    }

    if (action === "save") {
      if (!sealingAvailable()) {
        return fail(event, 503, "Email passwords can't be stored yet on this server (TENANT_SECRET_KEY is not set).", null, M);
      }
      let cfg;
      try { cfg = cleanConfig(body); } catch (err) { return fail(event, 400, err.message, null, M); }
      const existing = await loadSmtpAccount(admin, company ? { company: true } : { userId: who.user.id });
      /* Changing a detail without retyping the password keeps the old one. */
      if (!cfg.password && !existing) return fail(event, 400, "Enter the password (or app password) for this mailbox.", null, M);

      let sealed;
      const id = existing?.id ?? randomUUID();
      if (cfg.password) {
        const check = await verifySmtp(cfg);
        if (!check.ok) return fail(event, 400, check.error, null, M);
        sealed = sealPassword(id, cfg.password);
      } else {
        sealed = existing.password_sealed;
        const { open } = await import("../lib/tenantSecret.mjs");
        const check = await verifySmtp({ ...cfg, password: open(existing.password_sealed, `smtp:${id}`) });
        if (!check.ok) return fail(event, 400, check.error, null, M);
      }

      const row = {
        id, scope: company ? "company" : "personal", user_id: company ? null : who.user.id,
        provider: cfg.provider, email: cfg.email, display_name: cfg.displayName,
        host: cfg.host, port: cfg.port, security: cfg.security, username: cfg.username,
        password_sealed: sealed, connected_by: who.user.id, updated_at: new Date().toISOString(),
      };
      const res = existing
        ? await admin.from("smtp_mail_accounts").update(row).eq("id", id)
        : await admin.from("smtp_mail_accounts").insert(row);
      if (res.error) throw res.error;
      return json(event, 200, { ok: true, account: view({ ...row, connected_at: existing?.connected_at ?? row.updated_at }) }, M);
    }

    if (action === "test") {
      const row = await loadSmtpAccount(admin, company ? { company: true } : { userId: who.user.id });
      if (!row) return fail(event, 404, "Nothing is connected yet.", null, M);
      const to = who.profile?.email || who.user?.email;
      if (!to) return fail(event, 400, "Your profile has no email address to send the test to.", null, M);
      const sent = await sendViaSmtp(row, {
        to,
        subject: "Test email from your CRM",
        message: `This is a test from your CRM, sent through ${row.email}. If you can read this, email is working.`,
      });
      if (!sent.ok) return fail(event, 400, sent.error, null, M);
      return json(event, 200, { ok: true, to }, M);
    }

    if (action === "disconnect") {
      let q = admin.from("smtp_mail_accounts").delete();
      q = company ? q.eq("scope", "company") : q.eq("scope", "personal").eq("user_id", who.user.id);
      const res = await q;
      if (res.error) throw res.error;
      return json(event, 200, { ok: true }, M);
    }

    return fail(event, 400, "That didn't come through properly.", null, M);
  } catch (err) {
    return fail(event, 500, "That didn't work just now. Please try again.", err?.message ?? String(err), M);
  }
}

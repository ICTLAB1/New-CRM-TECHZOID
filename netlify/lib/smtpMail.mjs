/**
 * Sending through a mailbox connected by SMTP.
 *
 * For people whose email is not Microsoft 365: Gmail / Google Workspace,
 * Zoho, GoDaddy, Hostinger, Yahoo, or any host that gives SMTP details.
 * Microsoft 365 keeps its own connection (sign-in, no password); this is the
 * route for everyone else.
 *
 * Passwords are sealed with tenantSecret.mjs against the row id, so the
 * database alone never yields one. Most of these providers want an "app
 * password" rather than the account's normal one — the screen says so.
 */
import { open, seal, sealingAvailable } from "./tenantSecret.mjs";

/** Known providers. `ssl` = TLS from the start (465); `starttls` = 587. */
export const SMTP_PRESETS = {
  gmail: { label: "Gmail / Google Workspace", host: "smtp.gmail.com", port: 465, security: "ssl" },
  zoho_in: { label: "Zoho Mail (India)", host: "smtp.zoho.in", port: 465, security: "ssl" },
  zoho: { label: "Zoho Mail (outside India)", host: "smtp.zoho.com", port: 465, security: "ssl" },
  godaddy: { label: "GoDaddy Workspace Email", host: "smtpout.secureserver.net", port: 465, security: "ssl" },
  hostinger: { label: "Hostinger Email", host: "smtp.hostinger.com", port: 465, security: "ssl" },
  yahoo: { label: "Yahoo Mail", host: "smtp.mail.yahoo.com", port: 465, security: "ssl" },
  other: { label: "Other (enter SMTP details)", host: "", port: 465, security: "ssl" },
};

export { sealingAvailable };

const aadFor = (row) => `smtp:${row.id}`;
export const sealPassword = (id, password) => seal(password, aadFor({ id }));

/** Normalise and check what the screen sent. Throws a readable Error. */
export function cleanConfig(b = {}) {
  const provider = Object.prototype.hasOwnProperty.call(SMTP_PRESETS, b.provider) ? b.provider : "other";
  const preset = SMTP_PRESETS[provider];
  const email = String(b.email ?? "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("Enter the email address to send from.");
  const host = String(provider === "other" ? b.host ?? "" : preset.host).trim().toLowerCase();
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) throw new Error("Enter the SMTP server, like mail.yourdomain.com.");
  const port = Number(provider === "other" ? b.port ?? preset.port : preset.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("The SMTP port should be a number like 465 or 587.");
  const security = (provider === "other" ? b.security : preset.security) === "starttls" ? "starttls" : "ssl";
  const username = String(b.username ?? "").trim() || email;
  const password = String(b.password ?? "");
  const displayName = String(b.displayName ?? "").trim().slice(0, 120);
  return { provider, email, host, port, security, username, password, displayName };
}

let nodemailerMod = null;
async function transportFor(cfg, password) {
  nodemailerMod ??= (await import("nodemailer")).default;
  return nodemailerMod.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.security === "ssl",
    requireTLS: cfg.security === "starttls",
    /* "plain" exists only for the local test server; the screen never offers it. */
    ignoreTLS: cfg.security === "plain",
    auth: { user: cfg.username, pass: password },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
}

/** Plain words for what went wrong, rather than an SMTP code. */
export function explainSmtpError(err, cfg = {}) {
  const msg = String(err?.message ?? err ?? "");
  const code = String(err?.code ?? "");
  const resp = Number(err?.responseCode ?? 0);
  if (code === "EAUTH" || resp === 535 || resp === 534) {
    const hint = cfg.provider === "gmail"
      ? " Gmail needs an App Password (Google Account → Security → 2-Step Verification → App passwords), not your normal password."
      : cfg.provider === "yahoo"
        ? " Yahoo needs an app password from Account security."
        : cfg.provider?.startsWith("zoho")
          ? " If two-factor sign-in is on, Zoho needs an app-specific password."
          : "";
    return "The mail server did not accept that email and password." + hint;
  }
  if (["ENOTFOUND", "EDNS"].includes(code)) return `Couldn't find the mail server ${cfg.host ?? ""}. Check the SMTP server name.`;
  if (["ETIMEDOUT", "ECONNECTION", "ECONNREFUSED", "ESOCKET"].includes(code)) {
    return `Couldn't connect to ${cfg.host ?? "the mail server"} on port ${cfg.port ?? ""}. Check the port and security setting (465 with SSL, or 587 with STARTTLS).`;
  }
  return "The mail server refused: " + msg.slice(0, 200);
}

/** Connect and sign in, without sending anything. */
export async function verifySmtp(cfg) {
  const t = await transportFor(cfg, cfg.password);
  try { await t.verify(); return { ok: true }; }
  catch (err) { return { ok: false, error: explainSmtpError(err, cfg) }; }
  finally { t.close?.(); }
}

/** A stored row, by person or the company sender. */
export async function loadSmtpAccount(admin, { userId = null, company = false } = {}) {
  try {
    let q = admin.from("smtp_mail_accounts").select("*");
    q = company ? q.eq("scope", "company") : q.eq("scope", "personal").eq("user_id", userId);
    const { data } = await q.maybeSingle();
    /* Only a complete row counts as a connection. */
    return data?.password_sealed && data?.host && data?.email ? data : null;
  } catch (err) {
    console.warn("smtp mailbox lookup failed:", err?.message ?? err);
    return null;
  }
}

/** Send one message through a stored row. Never throws. */
export async function sendViaSmtp(row, { to, cc = [], subject, message, html, replyTo, attachment, extras = [] }) {
  let password;
  try { password = open(row.password_sealed, aadFor(row)); }
  catch {
    return { ok: false, error: `The saved password for ${row.email} can't be read any more. Reconnect it in Settings → Integrations.`, reconnect: true };
  }
  const cfg = { ...row, provider: row.provider };
  const t = await transportFor(cfg, password);
  try {
    const files = [attachment, ...extras].filter((a) => a?.base64 && a?.name);
    const info = await t.sendMail({
      from: row.display_name ? { name: row.display_name, address: row.email } : row.email,
      to,
      cc: cc.length ? cc : undefined,
      replyTo: replyTo && replyTo !== row.email ? replyTo : undefined,
      subject,
      text: message,
      html: html || undefined,
      attachments: files.map((a) => ({ filename: a.name, content: Buffer.from(a.base64, "base64"), contentType: a.mime || "application/pdf" })),
    });
    const rejected = info?.rejected ?? [];
    if (rejected.length) return { ok: false, error: `The mail server would not send to ${rejected.join(", ")}.` };
    return { ok: true, via: "smtp", from: row.email };
  } catch (err) {
    const auth = err?.code === "EAUTH" || [534, 535].includes(Number(err?.responseCode));
    const network = ["ETIMEDOUT", "ECONNECTION", "ECONNREFUSED", "ESOCKET", "ENOTFOUND"].includes(String(err?.code));
    return { ok: false, retryable: network, reconnect: auth, error: explainSmtpError(err, cfg) };
  } finally {
    t.close?.();
  }
}

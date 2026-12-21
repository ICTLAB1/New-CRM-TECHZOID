import { cq } from "./control.mjs";
import { currentTenant } from "./context.mjs";

/**
 * Support tickets.
 *
 *   Customer side  /api/support/<action>   inside their own workspace
 *                  (runs in that customer's context; a token from their
 *                  workspace is required, and they only ever see their own
 *                  company's tickets).
 *   Your side      /api/platform/tickets… (see platform.mjs) — every
 *                  customer's tickets in one inbox.
 *
 * Every new ticket and every customer reply emails SAAS_SUPPORT_EMAIL;
 * every reply from you emails the person who raised it. Email is a
 * notification, never the record: if sending fails, the ticket and the
 * message are still saved and still on both screens.
 */

const json = (status, body) => ({ status, jsonBody: body });
const str = (v, n) => String(v ?? "").trim().slice(0, n);

export const CATEGORIES = ["bug", "question", "feature", "billing", "data", "other"];
export const PRIORITIES = ["low", "normal", "high", "urgent"];
export const STATUSES = ["open", "in_progress", "waiting_customer", "resolved", "closed"];
const MAX_ATTACH = 2;
const MAX_ATTACH_BYTES = 1_500_000;   // per image, as a data URI

export const ticketRef = (n) => `TKT-${n}`;

/** Screenshots only: image data URIs, at most two, each capped. */
export function cleanAttachments(list) {
  return (Array.isArray(list) ? list : []).slice(0, MAX_ATTACH)
    .filter((a) => typeof a?.data === "string" && /^data:image\/(png|jpeg|webp);base64,/.test(a.data) && a.data.length <= MAX_ATTACH_BYTES)
    .map((a) => ({ name: str(a.name, 120) || "screenshot.png", data: a.data }));
}

/* ── email ───────────────────────────────────────────────────────────── */

const escapeHtml = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/**
 * Platform email through Azure Communication Services Email
 * (ACS_CONNECTION_STRING + SAAS_EMAIL_FROM, both set by
 * infra/saas/provision-azure.sh). SAAS_EMAIL_FROM may be a bare address or
 * "Display Name <address>"; the display name itself is configured on the
 * sender in Azure. Exported so tests can replace it. Never throws.
 */
export function parseFrom(from) {
  const m = String(from ?? "").match(/<\s*([^>\s]+@[^>\s]+)\s*>/);
  return (m ? m[1] : String(from ?? "").trim()) || "";
}

let emailClient = null;
async function acsClient(conn) {
  if (emailClient?.conn === conn) return emailClient.client;
  /* Imported here so the rest of the API runs where the package is absent. */
  const { EmailClient } = await import("@azure/communication-email");
  emailClient = { conn, client: new EmailClient(conn) };
  return emailClient.client;
}

/** The platform's emails: the ZoidFlow logo, then the message. */
export function platformHtml(text) {
  const base = String(process.env.SAAS_APP_URL ?? "").replace(/\/+$/, "");
  const logo = /^https:\/\//.test(base)
    ? `<img src="${base}/saas/zoidflow-logo-900.png" width="260" alt="ZoidFlow" style="display:block;width:260px;max-width:100%;height:auto;border:0;margin:0 0 18px" />`
    : "";
  return `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;line-height:1.5;color:#0e1726;max-width:620px">`
    + `${logo}<div style="white-space:pre-wrap">${escapeHtml(text)}</div></div>`;
}

export let sendPlatformMail = async ({ to, subject, text, replyTo }) => {
  const conn = process.env.ACS_CONNECTION_STRING;
  const sender = parseFrom(process.env.SAAS_EMAIL_FROM);
  if (!conn || !sender || !to) {
    console.warn(`support mail not sent (${!conn ? "no ACS_CONNECTION_STRING" : !sender ? "no SAAS_EMAIL_FROM" : "no recipient"}): ${subject}`);
    return { ok: false };
  }
  try {
    const client = await acsClient(conn);
    const poller = await client.beginSend({
      senderAddress: sender,
      content: {
        subject,
        plainText: text,
        html: platformHtml(text),
      },
      recipients: { to: [{ address: to }] },
      ...(replyTo ? { replyTo: [{ address: replyTo }] } : {}),
    });
    const result = await poller.pollUntilDone();
    const ok = String(result?.status ?? "").toLowerCase() === "succeeded";
    if (!ok) console.warn("support mail not delivered:", result?.status, result?.error?.message ?? "");
    return { ok };
  } catch (err) {
    console.warn("support mail failed:", err?.message ?? err);
    return { ok: false };
  }
};
export function setMailer(fn) { sendPlatformMail = fn; }

function consoleLink(ticketId) {
  const base = String(process.env.SAAS_APP_URL ?? "").replace(/\/+$/, "");
  return base ? `${base}/console/#ticket=${ticketId}` : "";
}
function crmLink(slug) {
  const base = String(process.env.SAAS_APP_URL ?? "").replace(/\/+$/, "");
  return base ? `${base}/?w=${slug}&support=1` : "";
}

export async function notifySupport(t, { company, isNew, body, from }) {
  const to = process.env.SAAS_SUPPORT_EMAIL;
  const subject = `[${ticketRef(t.number)}] ${isNew ? "New" : "Reply"} · ${company} · ${t.subject}`;
  const text = [
    `${isNew ? "New support ticket" : "Customer replied"} — ${ticketRef(t.number)}`,
    `Company: ${company}`,
    `From: ${from.name} <${from.email}>`,
    `Category: ${t.category} · Priority: ${t.priority}`,
    t.context?.screen ? `Screen: ${t.context.screen}` : "",
    "", body, "",
    consoleLink(t.id) ? `Open in the console: ${consoleLink(t.id)}` : "",
  ].filter((l) => l !== null).join("\n");
  return sendPlatformMail({ to, subject, text, replyTo: from.email });
}

export async function notifyCustomer(t, { slug, body, statusChanged }) {
  if (!t.raised_email) return { ok: false };
  const label = { open: "Open", in_progress: "In progress", waiting_customer: "Waiting for you", resolved: "Resolved", closed: "Closed" }[t.status];
  const subject = `[${ticketRef(t.number)}] ${t.subject} — ${body ? "reply from support" : label}`;
  const text = [
    `Hi ${t.raised_name || ""},`.trim(), "",
    body ? body : `Your ticket is now: ${label}.`,
    body && statusChanged ? `\nStatus: ${label}` : "",
    "",
    crmLink(slug) ? `View or reply in your CRM: ${crmLink(slug)}` : "You can reply from Help & support in your CRM.",
    "", `Ticket ${ticketRef(t.number)}`,
  ].join("\n");
  return sendPlatformMail({ to: t.raised_email, subject, text, replyTo: process.env.SAAS_SUPPORT_EMAIL });
}

/* ── the customer side ───────────────────────────────────────────────── */

/** Who is asking: verified token → their profile in their own database. */
async function customerCaller(request) {
  const raw = String(request.headers?.get?.("authorization") ?? "");
  const m = /^Bearer\s+(.+)$/i.exec(raw.trim());
  if (!m) return null;
  try {
    const { verifyToken } = await import("../identity.mjs");
    const v = await verifyToken(m[1].trim());
    const { asService } = await import("../db.mjs");
    const p = await asService((c) => c.query("select id, name, email, role from public.profiles where id = $1 and coalesce(email,'') <> ''", [v.subject]));
    return p.rows[0] ?? null;
  } catch { return null; }
}

const customerView = (t) => ({
  id: t.id, ref: ticketRef(t.number), subject: t.subject, category: t.category, priority: t.priority,
  status: t.status, raisedBy: t.raised_name || t.raised_email, createdAt: t.created_at, updatedAt: t.updated_at,
  unread: t.customer_unread,
});

async function readJson(request) {
  try { return JSON.parse(await request.text()) ?? {}; } catch { return {}; }
}

export async function handleSupport(request) {
  const tenant = currentTenant();
  if (!tenant) return json(404, { error: "Unknown workspace." });
  const action = String(request.params?.action ?? "");
  /* ZoidFlow Support opening this CRM from the owner's console: a one-time
     code, made there, traded here for a session that ends on time. */
  if (action === "exchange") {
    const b = await readJson(request);
    try {
      const { exchangeSupportCode } = await import("./consoleV2.mjs");
      const { asService } = await import("../db.mjs");
      const session = await exchangeSupportCode(tenant, String(b.code ?? "").slice(0, 200),
        request.headers?.get?.("user-agent"), asService);
      return json(200, session);
    } catch (err) {
      return json(err?.status && err.status < 500 ? err.status : 400, { error: err?.message || "That support link didn't work." });
    }
  }
  const me = await customerCaller(request);
  if (!me) return json(401, { error: "Please sign in." });
  const b = await readJson(request);
  /* Admins and managers see the whole company's tickets; everyone else
     sees the ones they raised. */
  const all = ["Admin", "Manager"].includes(me.role);

  try {
    if (action === "list") {
      const { rows } = await cq(
        `select * from support_tickets where tenant_id = $1 ${all ? "" : "and raised_by = $2"}
          order by (status in ('resolved','closed')), updated_at desc limit 200`,
        all ? [tenant.id] : [tenant.id, me.id]);
      return json(200, { tickets: rows.map(customerView), canSeeAll: all });
    }

    if (action === "create") {
      const subject = str(b.subject, 160);
      const body = str(b.body, 8000);
      if (!subject || !body) return json(400, { error: "Please give the ticket a subject and describe the problem." });
      const category = CATEGORIES.includes(b.category) ? b.category : "question";
      const priority = PRIORITIES.includes(b.priority) ? b.priority : "normal";
      const context = {
        screen: str(b.context?.screen, 200), url: str(b.context?.url, 400),
        browser: str(request.headers?.get?.("user-agent"), 300), role: me.role,
      };
      const t = (await cq(
        `insert into support_tickets (tenant_id, raised_by, raised_email, raised_name, subject, category, priority, context)
         values ($1,$2,$3,$4,$5,$6,$7,$8) returning *`,
        [tenant.id, me.id, me.email, me.name, subject, category, priority, context])).rows[0];
      await cq(`insert into support_messages (ticket_id, author_kind, author_email, author_name, body, attachments)
                values ($1,'customer',$2,$3,$4,$5)`, [t.id, me.email, me.name, body, JSON.stringify(cleanAttachments(b.attachments))]);
      await notifySupport(t, { company: tenant.companyName, isNew: true, body, from: me });
      return json(200, { ticket: customerView(t) });
    }

    /* Everything below acts on one ticket, which must be this company's
       and — for a non-admin — their own. */
    const t = (await cq(`select * from support_tickets where id = $1 and tenant_id = $2`, [str(b.id, 64), tenant.id])).rows[0];
    if (!t || (!all && t.raised_by !== me.id)) return json(404, { error: "No such ticket." });

    if (action === "get") {
      const msgs = await cq(
        `select author_kind, author_name, body, attachments, at from support_messages
          where ticket_id = $1 and not internal order by at`, [t.id]);
      if (t.customer_unread) await cq("update support_tickets set customer_unread = false where id = $1", [t.id]);
      return json(200, { ticket: customerView(t), messages: msgs.rows });
    }

    if (action === "reply") {
      const body = str(b.body, 8000);
      if (!body) return json(400, { error: "Write a message first." });
      await cq(`insert into support_messages (ticket_id, author_kind, author_email, author_name, body, attachments)
                values ($1,'customer',$2,$3,$4,$5)`, [t.id, me.email, me.name, body, JSON.stringify(cleanAttachments(b.attachments))]);
      /* A reply on a resolved or waiting ticket puts it back in your queue. */
      const status = ["resolved", "closed", "waiting_customer"].includes(t.status) ? "open" : t.status;
      const u = (await cq(`update support_tickets set status = $2, updated_at = now(), support_unread = true, resolved_at = null
                           where id = $1 returning *`, [t.id, status])).rows[0];
      await notifySupport(u, { company: tenant.companyName, isNew: false, body, from: me });
      return json(200, { ticket: customerView(u) });
    }

    if (action === "close") {
      const u = (await cq(`update support_tickets set status = 'closed', updated_at = now(), resolved_at = coalesce(resolved_at, now())
                           where id = $1 returning *`, [t.id])).rows[0];
      await cq(`insert into support_messages (ticket_id, author_kind, author_name, body) values ($1,'system',$2,'Closed by the customer.')`, [t.id, me.name]);
      return json(200, { ticket: customerView(u) });
    }

    return json(404, { error: "Unknown action." });
  } catch (err) {
    console.error(`support/${action} failed:`, err?.stack ?? err);
    return json(500, { error: "Something went wrong. Please try again." });
  }
}

/* ── your side, called from platform.mjs ─────────────────────────────── */

export const platformSupport = {
  async tickets(b) {
    const where = [];
    const params = [];
    if (b.status === "active") where.push("t.status in ('open','in_progress','waiting_customer')");
    else if (STATUSES.includes(b.status)) { params.push(b.status); where.push(`t.status = $${params.length}`); }
    if (b.tenantId) { params.push(b.tenantId); where.push(`t.tenant_id = $${params.length}`); }
    const { rows } = await cq(
      `select t.*, n.company_name, n.slug,
              (select count(*)::int from support_messages m where m.ticket_id = t.id and not m.internal) as messages
         from support_tickets t join tenants n on n.id = t.tenant_id
        ${where.length ? "where " + where.join(" and ") : ""}
        order by case t.priority when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end,
                 t.support_unread desc, t.updated_at desc
        limit 500`, params);
    const counts = (await cq(`select status, count(*)::int n from support_tickets group by status`)).rows;
    return { tickets: rows.map((t) => ({ ...t, ref: ticketRef(t.number) })), counts };
  },

  async ticket(b) {
    const t = (await cq(
      `select t.*, n.company_name, n.slug, n.contact_phone from support_tickets t join tenants n on n.id = t.tenant_id where t.id = $1`,
      [str(b.id, 64)])).rows[0];
    if (!t) throw Object.assign(new Error("No such ticket."), { status: 404 });
    const msgs = await cq(`select * from support_messages where ticket_id = $1 order by at`, [t.id]);
    if (t.support_unread) await cq("update support_tickets set support_unread = false where id = $1", [t.id]);
    return { ticket: { ...t, ref: ticketRef(t.number) }, messages: msgs.rows };
  },

  /** Reply, change status/priority, add an internal note — any combination, one call. */
  async ticketUpdate(b, admin) {
    const t = (await cq(`select t.*, n.slug from support_tickets t join tenants n on n.id = t.tenant_id where t.id = $1`, [str(b.id, 64)])).rows[0];
    if (!t) throw Object.assign(new Error("No such ticket."), { status: 404 });
    const body = str(b.body, 8000);
    const internal = !!b.internal;
    const status = STATUSES.includes(b.status) ? b.status : null;
    const priority = PRIORITIES.includes(b.priority) ? b.priority : null;
    if (!body && !status && !priority && b.assignToMe === undefined) throw Object.assign(new Error("Nothing to change."), { status: 400 });

    if (body) {
      await cq(`insert into support_messages (ticket_id, author_kind, author_email, author_name, body, internal, attachments)
                values ($1,'support',$2,$3,$4,$5,$6)`,
        [t.id, admin.email, admin.name || "Support", body, internal, JSON.stringify(cleanAttachments(b.attachments))]);
    }
    /* Answering without choosing a status moves an open ticket along. */
    const next = status ?? (body && !internal && t.status === "open" ? "in_progress" : t.status);
    const statusChanged = next !== t.status;
    if (statusChanged) {
      await cq(`insert into support_messages (ticket_id, author_kind, author_name, body) values ($1,'system',$2,$3)`,
        [t.id, admin.name || admin.email, `Status changed to ${next.replace("_", " ")}.`]);
    }
    const u = (await cq(
      `update support_tickets set status = $2, priority = coalesce($3, priority), updated_at = now(),
              assigned_to = case when $4::boolean then $5::uuid else assigned_to end,
              first_response_at = case when $6 and first_response_at is null then now() else first_response_at end,
              resolved_at = case when $2 in ('resolved','closed') then coalesce(resolved_at, now()) else null end,
              customer_unread = customer_unread or $6 or $7
        where id = $1 returning *`,
      [t.id, next, priority, b.assignToMe === true || (body && !t.assigned_to) ? true : false, admin.id,
       !!body && !internal, statusChanged])).rows[0];

    /* The customer hears about a public reply or a status change — never an internal note. */
    if ((body && !internal) || statusChanged) {
      await notifyCustomer(u, { slug: t.slug, body: body && !internal ? body : "", statusChanged });
    }
    return { ok: true, ticket: { ...u, ref: ticketRef(u.number) } };
  },
};

/* ── welcome / access emails to a customer's Admin ───────────────────── */

function signInLink(slug) {
  const base = String(process.env.SAAS_APP_URL ?? "").replace(/\/+$/, "");
  return base ? `${base}/?w=${encodeURIComponent(slug)}` : "";
}

/**
 * Tell a customer's Admin their CRM is ready — or that their password was
 * reset. Sent from the platform's no-reply sender; replies go to support.
 * Never throws: a mail that did not go is reported, not fatal.
 */
export async function sendAccessEmail({ kind = "welcome", companyName, slug, adminName, adminEmail, password, seats, endsOn }) {
  const product = process.env.SAAS_PRODUCT_NAME || "ZoidFlow";
  const link = signInLink(slug);
  const hello = adminName ? `Hello ${adminName},` : "Hello,";
  const lines = kind === "reset"
    ? [
      hello, "",
      `Your ${product} password for ${companyName} has been reset.`, "",
      `Sign in: ${link || "(your sign-in page)"}`,
      `Workspace code: ${slug}`,
      `Email: ${adminEmail}`,
      `New temporary password: ${password}`, "",
      "Please change it after you sign in.",
    ]
    : [
      hello, "",
      `${companyName}'s ${product} workspace is ready, and you are its Admin.`, "",
      `Sign in: ${link || "(your sign-in page)"}`,
      `Workspace code: ${slug}`,
      `Email: ${adminEmail}`,
      `Temporary password: ${password}`, "",
      "Please change the password after your first sign-in.",
      seats ? `Your subscription includes ${seats} user${seats === 1 ? "" : "s"}${endsOn ? ` and runs until ${endsOn}` : ""}.` : "",
      "As Admin you can add your team from Team, and set up email and WhatsApp from Settings → Integrations.", "",
      "Need help? Use the Help button inside the CRM to raise a ticket, or reply to this email.",
    ];
  const text = [...lines, "", `— ${product} Support`].filter((l, i, a) => !(l === "" && a[i - 1] === "")).join("\n");
  const subject = kind === "reset"
    ? `Your ${product} password was reset — ${companyName}`
    : `Welcome to ${product} — ${companyName}'s workspace is ready`;
  return sendPlatformMail({ to: adminEmail, subject, text, replyTo: process.env.SAAS_SUPPORT_EMAIL });
}

import { fail, guard, json, readJson } from "../lib/http.mjs";
import { adminClient, signedInProfile } from "../lib/auth.mjs";
import { emailList, str } from "../lib/validate.mjs";
import { sendMail } from "../lib/mailer.mjs";
import { open } from "../lib/tenantSecret.mjs";
import { welcomeHtml, welcomeText, welcomeWording } from "../lib/tenantWelcome.mjs";

/**
 * "Your Microsoft 365 tenant is ready", to the customer.
 *
 * ── PREVIEW AND SEND ARE THE SAME CALL ───────────────────────────────
 *
 * `preview: true` renders and returns without sending, exactly as the
 * renewal reminders do. The point is that the message somebody reads
 * before pressing send is the message that goes out — a preview built a
 * second time somewhere else is a preview of something else, and the
 * difference only ever shows up in a customer's inbox.
 *
 * ── THE PASSWORD GOES IN THE BODY ────────────────────────────────────
 *
 * That was asked for, with the alternatives offered: a one-time link
 * that reveals it once, or a separate channel. The body was chosen. So
 * the plaintext is unsealed HERE and dropped straight into the message —
 * it is never handed to the browser so the browser can post it back,
 * which would put it through a round trip it does not need and into
 * another place it could be logged.
 *
 * Unsealing is a read, and it is written to tenant_secret_reads with
 * reason 'welcome', the same as pressing reveal. A password that left
 * the building should leave a mark saying when.
 */

async function mayManage(admin, userId, role, customerId) {
  if (role === "Admin" || role === "Manager") return true;
  const { data } = await admin
    .from("customers").select("owner_id").eq("id", customerId).maybeSingle();
  return !!data && data.owner_id === userId;
}

export async function handler(event) {
  const stop = guard(event, "POST", "POST, OPTIONS");
  if (stop) return stop;

  const who = await signedInProfile(event);
  if (!who) return fail(event, 401, "Please sign in again.", null, "POST, OPTIONS");

  const body = readJson(event);
  if (!body) return fail(event, 400, "That didn't come through properly.", null, "POST, OPTIONS");

  const rowId = str(body.id, 64);
  if (!rowId) return fail(event, 400, "That didn't come through properly.", null, "POST, OPTIONS");
  const preview = body.preview === true;

  let admin;
  try {
    admin = adminClient();
  } catch (err) {
    return fail(event, 500, "That isn't available just now.", err?.message, "POST, OPTIONS");
  }

  try {
    const { data: row, error } = await admin
      .from("customer_tenants")
      .select("id, customer_id, tenant_id, tenant_domain, admin_user, order_ref, admin_secret")
      .eq("id", rowId)
      .maybeSingle();
    if (error) throw error;
    if (!row) return fail(event, 404, "That tenant record is no longer there.", null, "POST, OPTIONS");

    if (!await mayManage(admin, who.user.id, who.role, row.customer_id)) {
      return fail(event, 403, "That customer isn't yours to manage.", null, "POST, OPTIONS");
    }

    const [customerRes, settingsRes] = await Promise.all([
      admin.from("customers").select("id, data").eq("id", row.customer_id).maybeSingle(),
      admin.from("settings").select("data").eq("id", "main").maybeSingle(),
    ]);
    const customer = customerRes.data?.data ?? {};
    const settings = settingsRes.data?.data ?? {};

    /* To whoever was asked for, else the customer's own address. Said as a
       refusal rather than a silent no-op: "there is nobody to send this to"
       is a thing somebody can fix. */
    const asked = emailList(body.to);
    if (asked.invalid) {
      return fail(event, 400, `"${asked.invalid}" is not an email address.`, null, "POST, OPTIONS");
    }
    const to = (asked.list.length ? asked.list : emailList(customer.email).list).slice(0, 5);
    if (!to.length) {
      return fail(
        event, 400,
        "There's no email address to send this to — add one on the customer first.",
        null, "POST, OPTIONS",
      );
    }
    const ccAsked = emailList(body.cc);
    if (ccAsked.invalid) {
      return fail(event, 400, `"${ccAsked.invalid}" is not an email address.`, null, "POST, OPTIONS");
    }
    const cc = ccAsked.list.slice(0, 5);

    let password = "";
    if (row.admin_secret) {
      password = open(row.admin_secret, row.customer_id);
      /* Logged before it is used, and logged for a preview too: a preview
         puts the password on somebody's screen, which is the thing the log
         is about. */
      const logged = await admin.from("tenant_secret_reads")
        .insert({ tenant_row_id: row.id, read_by: who.user.id, reason: "welcome" });
      if (logged.error) throw logged.error;
    }

    const wording = welcomeWording({
      contactName: str(customer.contact, 200),
      companyName: str(customer.company, 200),
      tenant: {
        tenantId: row.tenant_id,
        tenantDomain: row.tenant_domain,
        adminUser: row.admin_user,
        orderRef: row.order_ref,
      },
      password: password || "(sent to you separately)",
      licences: Array.isArray(body.licences)
        ? body.licences.map((l) => str(l, 200)).filter(Boolean).slice(0, 20)
        : [],
    });

    const subject = str(body.subject, 300) || wording.subject;
    const senderName = str(who.profile?.name, 120);
    const html = welcomeHtml({ wording, settings, senderName });
    const text = welcomeText(wording, settings.company);

    if (preview) {
      return json(event, 200, {
        ok: true, preview: true, to, cc, subject, html, text,
        hasPassword: !!password,
      }, "POST, OPTIONS");
    }

    await sendMail({
      admin,
      userId: who.user.id,
      to,
      cc,
      subject,
      message: text,
      html,
      fallbackToMailbox: true,
    });

    const stamped = await admin.from("customer_tenants")
      .update({ welcome_sent_at: new Date().toISOString(), welcome_sent_to: to.join(", ") })
      .eq("id", row.id);
    if (stamped.error) throw stamped.error;

    return json(event, 200, { ok: true, to, cc, subject }, "POST, OPTIONS");
  } catch (err) {
    console.error("tenant-welcome-send:", err?.message ?? err);
    return fail(event, 500, "That didn't send. Please try again.", err?.message, "POST, OPTIONS");
  }
}

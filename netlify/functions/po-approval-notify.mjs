import { fail, guard, json, readJson } from "../lib/http.mjs";
import { automatedNotice } from "../lib/automatedNotice.mjs";
import { adminClient, signedInUser } from "../lib/auth.mjs";
import { consume, tooManyMessage } from "../lib/ratelimit.mjs";
import { sendMail } from "../lib/mailer.mjs";
import { approvalCopies } from "../lib/poApprovalCopies.mjs";

/**
 * Tell somebody a purchase order is waiting, or has been decided.
 *
 * WHY THE SERVER PICKS THE RECIPIENTS. A browser asking "email these
 * three addresses about approval X" is a browser that can email anybody
 * about anything, on the company's mailbox, with the company's name on
 * it. This takes the approval's id and works out for itself who should
 * hear: the company's Admins when an order is sent for approval, the
 * person who raised it when it is decided. The caller supplies no
 * addresses at all.
 *
 * WHAT IT WILL NOT PUT IN AN EMAIL: the value of the order. An email is
 * forwarded, printed and read on phones in meetings, and what the
 * company is about to spend with which distributor is not a thing to
 * scatter about — the same rule the discount notifier works to. The
 * message says which order, who raised it and why they say they need
 * it, and sends the Admin to the CRM, where the figures are behind a
 * sign-in and where the decision has to be made anyway.
 *
 * WHO IS COPIED. Asked for: "on approval email notification must be sent
 * to same agent who created the PO and cc to
 * kuldeep.k@techzoidtechnologies.com", and then "cc kuldeep on rejections
 * too". The agent who raised it is the recipient of every decision; the
 * copy goes on both of them.
 *
 * It is the DECISION that is copied, not the request. An order still
 * sitting on an Admin's desk is nobody else's business yet — purchasing
 * hears what was settled, approved or turned down, and is not drawn into
 * the deciding.
 *
 * The address is read from the company's settings (`poApprovalCc`) and
 * falls back to the one asked for, so it can be changed by whoever runs
 * the CRM without a deployment.
 *
 * SILENT WHEN THERE IS NO MAILBOX. A company that has not connected one
 * gets { sent: 0, reason: "no mailbox" } and the approval still stands —
 * the notification is a courtesy on top of the record, never the record.
 */

export async function handler(event) {
  const stop = guard(event);
  if (stop) return stop;

  const user = await signedInUser(event);
  if (!user) return fail(event, 403, "Sign in required.");

  const body = readJson(event);
  if (!body) return fail(event, 400, "That request wasn't valid.");

  const approvalId = String(body.approvalId ?? "").trim();
  if (!/^[0-9a-f-]{36}$/i.test(approvalId)) return fail(event, 400, "Which approval?");

  try {
    const rl = await consume(adminClient(), "email-send", user.id);
    if (!rl.allowed) return fail(event, 429, tooManyMessage(rl.retryAfterSeconds));
  } catch (err) {
    console.error("rate limit unavailable:", err?.message ?? err);
  }

  const admin = adminClient();

  const { data: approval } = await admin
    .from("purchase_order_approvals")
    .select("id, company_id, po_id, po_number, requested_by, request_note, state, decision_note")
    .eq("id", approvalId)
    .maybeSingle();
  if (!approval) return fail(event, 404, "No such approval request.");

  /* THE CALLER HAS TO BE IN THAT COMPANY. Read as the service role above,
     so this check is the one standing between a signed-in stranger and
     knowing that a company has an order out for approval. */
  const { data: membership } = await admin
    .from("company_members")
    .select("role")
    .eq("company_id", approval.company_id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!membership) return fail(event, 403, "Not your company.");

  const asking = approval.state === "pending";
  const recipients = asking
    ? await adminsOf(admin, approval.company_id)
    : await emailsOf(admin, [approval.requested_by]);

  /* Never tell somebody about their own action. An Admin raising an order
     approves it as they raise it, and this is what stops them being
     emailed about a decision they just made themselves. */
  const { data: me } = await admin.from("profiles").select("email, name").eq("id", user.id).maybeSingle();
  const list = recipients.filter(
    (r) => r.email && r.email.toLowerCase() !== String(me?.email ?? "").toLowerCase(),
  );
  /* The supplier is the one fact worth putting in the subject: an Admin
     with three orders waiting decides which to open by who it is to. */
  const { data: po } = await admin
    .from("purchase_orders")
    .select("data")
    .eq("id", approval.po_id)
    .maybeSingle();
  const supplier = String(po?.data?.vendorName ?? "").trim();
  const doc = approval.po_number || approval.po_id;
  const { data: raiser } = await admin
    .from("profiles").select("name").eq("id", approval.requested_by).maybeSingle();
  const who = String(raiser?.name ?? "").trim() || "A colleague";

  /* The standing copy on a decided order, approved or rejected. Blank in
     settings turns it off; anything else replaces it. */
  let copies = [];
  if (!asking) {
    const { data: conf } = await admin
      .from("settings").select("data").eq("company_id", approval.company_id).maybeSingle();
    copies = approvalCopies(
      conf?.data?.poApprovalCc,
      [...list.map((r) => r.email), String(me?.email ?? "")],
    );
  }

  /*
   * THE COPY STILL GOES WHEN THERE IS NOBODY TO TELL.
   *
   * An Admin raising an order approves it as they raise it, so the person
   * who would be told is the person who did it, and the To line comes out
   * empty. Returning here would mean that every order the director raises
   * themselves — most of them — tells purchasing nothing, which is the
   * opposite of what the copy is for. It is addressed to the copies
   * instead, with no CC line of its own.
   */
  const to = list.length ? list.map((r) => r.email) : copies;
  const cc = list.length ? copies : [];
  if (!to.length) return json(event, 200, { sent: 0, reason: "nobody to tell" });

  const subject = asking
    ? `Purchase order needs your approval — ${doc}${supplier ? ` (${supplier})` : ""}`
    : approval.state === "approved"
      ? `Purchase order approved — ${doc}`
      : `Purchase order not approved — ${doc}`;

  const message = asking
    ? [
        `${who} has sent purchase order ${doc} for your approval${supplier ? `, to ${supplier}` : ""}.`,
        approval.request_note ? `\n${approval.request_note}` : "",
        ``,
        `Nothing can go to the supplier until you approve it.`,
        ``,
        `Open the CRM and go to Approvals, or open the purchase order itself, to see the lines and the value and decide.`,
      ].filter((l) => l !== "").join("\n")
    : approval.state === "approved"
      ? [
          `Purchase order ${doc} was approved${supplier ? `, to ${supplier}` : ""}.`,
          approval.decision_note ? `\n${approval.decision_note}` : "",
          ``,
          `It can go to the supplier now. The PDF carries who approved it and when.`,
          ``,
          `Changing the supplier, the lines or the prices cancels the approval and it has to be sent again.`,
        ].filter((l) => l !== "").join("\n")
      : [
          `Purchase order ${doc} was not approved${supplier ? `, to ${supplier}` : ""}.`,
          approval.decision_note ? `\n${approval.decision_note}` : "",
          ``,
          `Open it in the CRM, put that right, and send it for approval again.`,
        ].filter((l) => l !== "").join("\n");

  /* The CRM wrote this, not the person it names. */
  const withNotice = `${message}\n\n${automatedNotice("internal")}`;

  let sent = 0;
  const failures = [];
  for (const address of to) {
    try {
      const out = await sendMail({
        admin, userId: user.id, to: address, cc, subject, message: withNotice,
      });
      if (out?.ok) sent += 1;
      else failures.push(out?.error ?? "unknown");
    } catch (err) {
      failures.push(err?.message ?? String(err));
    }
  }

  if (!sent && failures.length) {
    /* 200, not an error: the request or the decision is recorded and
       standing. Telling the caller the email did not go is useful;
       failing the whole action because of it would be wrong. */
    return json(event, 200, { sent: 0, reason: failures[0] });
  }
  return json(event, 200, { sent });
}

async function adminsOf(admin, companyId) {
  const { data } = await admin
    .from("company_members")
    .select("user_id")
    .eq("company_id", companyId)
    .eq("role", "Admin");
  return emailsOf(admin, (data ?? []).map((r) => r.user_id));
}

async function emailsOf(admin, ids) {
  const wanted = [...new Set((ids ?? []).filter(Boolean))];
  if (!wanted.length) return [];
  const { data } = await admin.from("profiles").select("id, name, email").in("id", wanted);
  return (data ?? []).filter((p) => p.email);
}

import { fail, guard, json } from "../lib/http.mjs";
import { adminClient, signedInUser } from "../lib/auth.mjs";
import { dueToday } from "../lib/whatsappDue.mjs";
import { todayInIndia } from "../lib/whatsappSchedule.mjs";
import { TEMPLATES } from "../lib/whatsappTemplates.mjs";

/**
 * What a WhatsApp follow-up is due on today, for the screen that lists them.
 *
 * THE SAME QUESTION THE 10AM JOB ASKS, from the same function — see
 * whatsappDue.mjs for why that matters. This endpoint adds only what a
 * person needs in order to recognise a row: the customer's name, and
 * whether there is a number to send to at all.
 *
 * IT SENDS NOTHING AND DECIDES NOTHING ABOUT CONSENT. A row here means
 * "this would be the right message today". Pressing the button goes through
 * whatsapp-notify like every other send, where consent, the switches and
 * the once-a-day rule are settled for every path at once. Deciding consent
 * here as well would be a second copy of the rule that the screen could
 * disagree with — and the wrong way round, because a list is read long
 * before a button is pressed.
 *
 * WHY IT STILL SAYS WHO HAS NO NUMBER rather than hiding them. A customer
 * with no mobile on file is exactly the row somebody needs to see: the
 * follow-up is due and cannot be made, and that is a thing to fix, not a
 * thing to omit. The button is disabled with the reason beside it.
 */

export async function handler(event) {
  const stop = guard(event);
  if (stop) return stop;

  if (event.httpMethod !== "GET") return fail(event, 405, "Method not allowed.");

  const user = await signedInUser(event);
  if (!user) return fail(event, 403, "Sign in required.");

  const companyId = user.company_id ?? user.companyId ?? "";
  if (!companyId) return fail(event, 400, "No company is attached to this sign-in.");

  let admin;
  try {
    admin = adminClient();
  } catch (err) {
    console.error("whatsapp-due not configured:", err?.message ?? err);
    return fail(event, 500, "The server is not configured to read follow-ups.");
  }

  const today = todayInIndia();
  const { items, problems } = await dueToday(admin, companyId, today);

  /* The customers named by those rows, in one read rather than one per
     row: a quiet morning is three rows and a busy one is sixty, and sixty
     round trips to render a list is how a screen comes to feel broken. */
  const wanted = [...new Set(items.map((i) => i.customerId).filter(Boolean))];
  const byId = new Map();
  if (wanted.length) {
    const { data } = await admin
      .from("customers").select("id, data, name").eq("company_id", companyId);
    for (const row of data ?? []) byId.set(row.id, row);
  }

  const rows = items.map((item) => {
    const customer = byId.get(item.customerId) ?? null;
    const d = customer?.data ?? {};
    const phone = String(d.phone ?? d.mobile ?? d.whatsapp ?? "").trim();
    const spec = TEMPLATES[item.template];
    return {
      template: item.template,
      label: spec?.label ?? item.template,
      recordType: item.recordType,
      recordId: item.recordId,
      customerId: item.customerId,
      customer: String(d.contact ?? customer?.name ?? d.billName ?? "").trim(),
      number: item.about?.number ?? "",
      why: item.about?.why ?? "",
      dueOn: item.about?.dueOn ?? item.about?.sentOn ?? "",
      /* Said plainly, because it is the reason the button is off. */
      blocked: phone ? "" : "No WhatsApp number on this customer",
    };
  });

  return json(event, 200, { date: today, rows, problems });
}

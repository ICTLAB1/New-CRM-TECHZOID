import { fail, guard, json } from "../lib/http.mjs";
import { adminClient, signedInUser } from "../lib/auth.mjs";
import { str } from "../lib/validate.mjs";

/**
 * The support queue, for the people working it.
 *
 * SIGNED IN ONLY. Everything here is staff-side: the customer's own view
 * of their tickets comes from portal.mjs, which is an allowlist and
 * shows them far less. This endpoint returns the priority we set, who it
 * is assigned to and the contact details — none of which the customer's
 * portal carries — so the first thing it does is establish there is a
 * person behind the request.
 *
 * GET  — the queue, newest 400, with customer and assignee names resolved.
 * POST — change one ticket's status, priority or assignee, OR, with
 *        `create: true`, raise a new one against a customer.
 *
 * WHAT CANNOT BE CHANGED HERE: the subject, the body, the category and
 * the customer. Those are the customer's account of their own problem,
 * and a support tool that lets staff rewrite what somebody reported is
 * a tool for losing arguments about what was reported.
 */

const STATUSES = new Set(["open", "in_progress", "resolved", "closed"]);
const PRIORITIES = new Set(["low", "normal", "high", "urgent"]);

/* Kept in step with the table's check constraint in
   supabase/092_support_tickets.sql and with src/domain/support/ticket.ts. */
const CATEGORIES = new Set(["licence", "tenant", "billing", "technical", "other"]);

export async function handler(event) {
  const stop = guard(event, ["GET", "POST"], "GET, POST, OPTIONS");
  if (stop) return stop;

  const user = await signedInUser(event);
  if (!user) return fail(event, 401, "Sign in required.", null, "GET, POST, OPTIONS");

  let admin;
  try {
    admin = adminClient();
  } catch (err) {
    return fail(event, 500, "Support is unavailable just now.", err?.message, "GET, POST, OPTIONS");
  }

  if (event.httpMethod === "GET") return list(event, admin);

  let body;
  try {
    body = JSON.parse(event.body || "{}");
  } catch {
    return fail(event, 400, "We couldn't read that.", null, "GET, POST, OPTIONS");
  }

  /* Raising one and working one are different enough to be different
     functions: a new ticket needs a customer and a subject and has no
     status to change, and folding the two into one branchy handler is
     how a create quietly starts accepting an id. */
  return body.create
    ? raise(event, admin, user, body)
    : change(event, admin, user, body);
}

async function list(event, admin) {
  try {
    const { data: rows, error } = await admin
      .from("support_tickets")
      .select("id, reference, subject, body, category, status, priority, customer_id, assigned_to, contact_name, contact_email, created_at, updated_at, resolved_at")
      .order("created_at", { ascending: false })
      .limit(400);

    if (error) {
      /* The table may not exist yet on a database a migration has not
         reached. An empty queue is a better answer than a broken screen,
         and the warning says which it was. */
      console.warn("support queue unreadable:", error.message);
      return json(event, 200, { tickets: [], people: [], note: "unavailable" },
        "GET, POST, OPTIONS");
    }

    const tickets = rows ?? [];

    /* Names, resolved in two queries rather than per row. Only the ids
       these tickets actually mention — reading every customer to label
       eleven tickets is how a support screen becomes the slowest page in
       the product. */
    const customerIds = [...new Set(tickets.map((t) => t.customer_id).filter(Boolean))];
    const assigneeIds = [...new Set(tickets.map((t) => t.assigned_to).filter(Boolean))];

    const [customerRes, profileRes, peopleRes] = await Promise.all([
      customerIds.length
        ? admin.from("customers").select("id, data").in("id", customerIds)
        : Promise.resolve({ data: [] }),
      assigneeIds.length
        ? admin.from("profiles").select("id, name").in("id", assigneeIds)
        : Promise.resolve({ data: [] }),
      /* Who a ticket can be assigned TO. Names only — this is a picker,
         not a directory, and it has no business carrying email addresses
         or roles. */
      admin.from("profiles").select("id, name").order("name").limit(200),
    ]);

    const customerName = new Map(
      (customerRes.data ?? []).map((c) => [c.id, str(c.data?.company ?? c.data?.name, 200) || ""]));
    const assigneeName = new Map(
      (profileRes.data ?? []).map((p) => [p.id, str(p.name, 120) || ""]));

    return json(event, 200, {
      tickets: tickets.map((t) => ({
        id: t.id,
        reference: t.reference ?? "",
        subject: t.subject ?? "",
        body: t.body ?? "",
        category: t.category ?? "other",
        status: t.status ?? "open",
        priority: t.priority ?? "normal",
        customerId: t.customer_id ?? "",
        customerName: customerName.get(t.customer_id) ?? "",
        contactName: t.contact_name ?? "",
        contactEmail: t.contact_email ?? "",
        assignedTo: t.assigned_to ?? null,
        assigneeName: assigneeName.get(t.assigned_to) ?? "",
        createdAt: t.created_at ?? "",
        updatedAt: t.updated_at ?? "",
        resolvedAt: t.resolved_at ?? null,
      })),
      people: (peopleRes.data ?? []).map((p) => ({
        id: p.id, name: str(p.name, 120) || "",
      })),
    }, "GET, POST, OPTIONS");
  } catch (err) {
    return fail(event, 500, "We couldn't read the support queue.", err?.message,
      "GET, POST, OPTIONS");
  }
}

/**
 * Raise a ticket on a customer's behalf.
 *
 * Somebody rings, and the person who answers needs it on the record
 * before they have put the phone down. Without this the only way a
 * ticket could exist was for the customer to open their portal and type
 * it themselves, which is not what happens when something is broken.
 *
 * The contact details are READ FROM THE CUSTOMER RECORD, never taken
 * from the request — the same rule the portal's own create follows, so
 * a ticket cannot carry a name and an email that belong to nobody.
 */
async function raise(event, admin, user, body) {
  const customerId = str(body.customerId, 80);
  if (!customerId) return fail(event, 400, "Which customer?", null, "GET, POST, OPTIONS");

  const subject = str(body.subject, 140).trim();
  if (!subject) {
    return fail(event, 400, "A ticket needs a subject.", null, "GET, POST, OPTIONS");
  }

  const category = CATEGORIES.has(body.category) ? body.category : "other";
  const priority = PRIORITIES.has(body.priority) ? body.priority : "normal";

  try {
    const { data: customer, error: customerError } = await admin
      .from("customers").select("id, data").eq("id", customerId).maybeSingle();
    if (customerError) {
      return fail(event, 500, "We couldn't read that customer.", customerError.message,
        "GET, POST, OPTIONS");
    }
    if (!customer) {
      return fail(event, 404, "That customer is gone.", null, "GET, POST, OPTIONS");
    }

    const d = customer.data ?? {};
    const { data: row, error } = await admin
      .from("support_tickets")
      .insert({
        customer_id: customerId,
        subject,
        body: str(body.body, 4000),
        category,
        priority,
        status: "open",
        /* RAISED BY US MEANS OWNED BY US. Somebody typing a customer's
           problem into the CRM has already picked it up, and a ticket
           that arrives unassigned from the person who took the call is
           a ticket the queue will flag as neglected within two days. */
        assigned_to: user.id,
        contact_name: str(d.contact, 120),
        contact_email: str(d.email, 320),
      })
      .select("id, reference, subject, body, category, status, priority, customer_id, assigned_to, contact_name, contact_email, created_at, updated_at, resolved_at")
      .maybeSingle();

    if (error) {
      console.error("support ticket create failed:", error.message);
      return fail(event, 500, "We couldn't raise that.", error.message, "GET, POST, OPTIONS");
    }
    return json(event, 201, { ticket: row }, "GET, POST, OPTIONS");
  } catch (err) {
    return fail(event, 500, "We couldn't raise that.", err?.message, "GET, POST, OPTIONS");
  }
}

async function change(event, admin, user, body) {
  const id = str(body.id, 80);
  if (!id) return fail(event, 400, "Which ticket?", null, "GET, POST, OPTIONS");

  /* Built field by field from what is allowed, never spread from the
     body. The subject, the description, the category and the customer
     are the customer's own account of their problem: a support tool that
     lets staff rewrite what was reported is a tool for losing arguments
     about what was reported. */
  const patch = {};

  if (body.status !== undefined) {
    if (!STATUSES.has(body.status)) {
      return fail(event, 400, "That is not a status this build knows.", null, "GET, POST, OPTIONS");
    }
    patch.status = body.status;
  }

  if (body.priority !== undefined) {
    if (!PRIORITIES.has(body.priority)) {
      return fail(event, 400, "That is not a priority this build knows.", null, "GET, POST, OPTIONS");
    }
    patch.priority = body.priority;
  }

  if (body.assignedTo !== undefined) {
    /* null clears it. "me" is resolved here rather than trusted from the
       browser, so a request cannot assign work to somebody else by
       sending their id in place of their own. */
    if (body.assignedTo === null || body.assignedTo === "") {
      patch.assigned_to = null;
    } else if (body.assignedTo === "me") {
      patch.assigned_to = user.id;
    } else {
      const who = str(body.assignedTo, 80);
      const { data: exists } = await admin
        .from("profiles").select("id").eq("id", who).maybeSingle();
      if (!exists) {
        return fail(event, 400, "That person isn't on the team.", null, "GET, POST, OPTIONS");
      }
      patch.assigned_to = who;
    }
  }

  if (Object.keys(patch).length === 0) {
    return fail(event, 400, "Nothing to change.", null, "GET, POST, OPTIONS");
  }

  /* updated_at and resolved_at are stamped by the table's own trigger,
     not set here: a caller that forgets them would quietly make a ticket
     look untouched, and the queue is ordered by exactly that. */

  try {
    const { data: row, error } = await admin
      .from("support_tickets")
      .update(patch)
      .eq("id", id)
      .select("id, reference, subject, body, category, status, priority, customer_id, assigned_to, contact_name, contact_email, created_at, updated_at, resolved_at")
      .maybeSingle();

    if (error) {
      console.error("support ticket update failed:", error.message);
      return fail(event, 500, "We couldn't save that.", error.message, "GET, POST, OPTIONS");
    }
    if (!row) return fail(event, 404, "That ticket is gone.", null, "GET, POST, OPTIONS");

    return json(event, 200, { ticket: row }, "GET, POST, OPTIONS");
  } catch (err) {
    return fail(event, 500, "We couldn't save that.", err?.message, "GET, POST, OPTIONS");
  }
}

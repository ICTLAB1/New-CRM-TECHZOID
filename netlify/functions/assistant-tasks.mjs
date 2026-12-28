import { fail, guard, json, readJson } from "../lib/http.mjs";
import { adminClient, signedInUser } from "../lib/auth.mjs";
import { consume, tooManyMessage } from "../lib/ratelimit.mjs";
import { listMessages, readToken } from "../lib/mailbox.mjs";
import { askForTasks } from "../lib/assistant.mjs";
import { SYSTEM_PROMPT, buildPrompt } from "../lib/assistantPrompt.mjs";
import { readTasks, unfinished } from "../lib/assistantTasks.mjs";

/**
 * The assistant that reads one person's mail and says what they still owe.
 *
 * ALWAYS THEIR OWN MAIL, ALWAYS THEIR OWN LIST. The user id comes from the
 * verified token and is never read from the request. Like mail-inbox.mjs,
 * there is no parameter here that could name somebody else — which is the
 * only reason one endpoint can safely do this much with somebody's
 * correspondence.
 *
 * WHAT "LIVE" MEANS HERE, AND WHY IT IS NOT A WEBHOOK. The ask was to
 * rebuild whenever new mail arrives. A Graph change-notification
 * subscription would do that literally, at the cost of a public endpoint
 * accepting pushes about a mailbox, a renewal job every three days, and a
 * model call on every single message including the newsletters. What this
 * does instead: the screen asks on open and every few minutes while it is
 * open, and the server compares the newest message against a stored
 * watermark. Nothing new means no model call and no cost — the stored list
 * is returned untouched. Something new means a rebuild. The person sees a
 * list that is current every time they look at it, which is the part they
 * actually asked for.
 */

/* "rescan" is "refresh" with the watermark stood down — see rebuild. It
   is a separate action rather than a flag on refresh so that the ordinary
   four-minute poll can never accidentally ask for it: re-reading a week
   of a 7,000-message mailbox is a real model call, and it happens only
   when somebody presses the button. */
const ACTIONS = new Set(["list", "refresh", "rescan", "done", "undo", "dismiss"]);

/** How far back a rebuild reads when it has never run before. */
const FIRST_RUN_DAYS = 7;
/** How many messages one rebuild considers. A prompt, not an archive. */
const WINDOW = 40;

const iso = (d) => new Date(d).toISOString();

/** Their open tasks, most pressing first. */
async function openTasks(admin, userId) {
  const { data } = await admin
    .from("assistant_tasks")
    .select("id, title, reason, urgency, customer_id, doc_type, doc_id, message_id, thread_id, created_at")
    .eq("user_id", userId)
    .is("done_at", null)
    .is("dismissed_at", null)
    .order("created_at", { ascending: false });

  const rank = { overdue: 0, today: 1, normal: 2, whenever: 3 };
  return (data ?? []).sort((a, b) => (rank[a.urgency] ?? 2) - (rank[b.urgency] ?? 2));
}

async function stateFor(admin, userId) {
  const { data } = await admin
    .from("assistant_state")
    .select("read_through, last_run_at, last_error")
    .eq("user_id", userId)
    .maybeSingle();
  return data ?? { read_through: null, last_run_at: null, last_error: "" };
}

async function saveState(admin, userId, patch) {
  await admin.from("assistant_state").upsert({
    user_id: userId, ...patch, updated_at: iso(Date.now()),
  }, { onConflict: "user_id" });
}

/**
 * Read the person's recent mail, both ways.
 *
 * SENT MAIL MATTERS AS MUCH AS RECEIVED. Half of "what do I still owe"
 * is answered by what they already sent: a model shown only the inbox
 * raises a task for the price it can see being asked for and cannot see
 * was sent on Thursday.
 */
async function recentMail(token, since) {
  const [inbox, sent] = await Promise.all([
    listMessages(token, { folder: "inbox", top: WINDOW }),
    listMessages(token, { folder: "sentitems", top: WINDOW }),
  ]);
  if (!inbox.ok && !sent.ok) return { ok: false, error: inbox.error ?? sent.error };

  const mapped = [
    ...(inbox.ok ? inbox.messages : []).map((m) => ({ ...m, direction: "in" })),
    ...(sent.ok ? sent.messages : []).map((m) => ({ ...m, direction: "out" })),
  ]
    .filter((m) => m.receivedAt && (!since || m.receivedAt > since))
    .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));

  return { ok: true, messages: mapped.slice(-WINDOW) };
}

/** The records a task is allowed to point at. Theirs, and open. */
async function ownRecords(admin, userId) {
  const [customers, quotes, proformas, orders] = await Promise.all([
    admin.from("customers").select("id, data").eq("owner_id", userId).limit(300),
    admin.from("quotes").select("id, customer_id, data").eq("owner_id", userId).limit(80),
    admin.from("proformas").select("id, customer_id, data").eq("owner_id", userId).limit(80),
    admin.from("orders").select("id, customer_id, data").eq("owner_id", userId).limit(80),
  ]);

  const custList = (customers.data ?? []).map((c) => ({
    id: c.id, name: String(c.data?.name ?? c.data?.company ?? "").slice(0, 160),
  }));
  const names = new Map(custList.map((c) => [c.id, c.name]));

  /* WHAT THE CUSTOMER PAYS, NEVER WHAT IT COST. `line_costs` is a separate
     admin-only table and nothing here reads it. See the note at the top of
     assistantPrompt.mjs. */
  const doc = (type) => (r) => ({
    docType: type,
    docId: r.id,
    number: String(r.data?.number ?? r.data?.docNo ?? r.id).slice(0, 60),
    customerId: r.customer_id ?? "",
    customerName: names.get(r.customer_id) ?? "",
    status: String(r.data?.status ?? "").slice(0, 40),
    date: String(r.data?.date ?? "").slice(0, 40),
    total: String(r.data?.totals?.grandTotal ?? r.data?.total ?? ""),
    currency: String(r.data?.currency ?? ""),
  });

  const documents = [
    ...(quotes.data ?? []).map(doc("quote")),
    ...(proformas.data ?? []).map(doc("proforma")),
    ...(orders.data ?? []).map(doc("order")),
  ];

  return {
    customers: custList,
    documents,
    customerIds: new Set(custList.map((c) => c.id)),
    docIds: new Set(documents.map((d) => d.docId)),
  };
}

/**
 * Everything the person has already settled, so a rebuild does not raise
 * it again. Done AND dismissed: a dismissal is them saying it was never a
 * task, and re-raising it is worse than re-raising a finished one.
 */
async function settledTitles(admin, userId) {
  const { data } = await admin
    .from("assistant_tasks")
    .select("title, done_at, dismissed_at")
    .eq("user_id", userId)
    .limit(500);
  return new Set(
    (data ?? [])
      .filter((r) => r.done_at || r.dismissed_at)
      .map((r) => String(r.title).toLowerCase().trim()),
  );
}

async function rebuild(admin, user, token, { ignoreWatermark = false } = {}) {
  const state = await stateFor(admin, user.id);
  /* ── THE WATERMARK IS A ONE-WAY DOOR, AND THAT IS THE TRAP ───────
  
     Each run moves `read_through` to the newest message it considered,
     so the next run reads only what is newer. That is what makes "live"
     cheap: an idle morning costs no model call.
  
     It also means that ONE BAD RUN HIDES THE BACKLOG FOREVER. If a run
     reads a mailbox and produces nothing — because the model was
     misconfigured, or the key was not there yet, or anything else — the
     watermark still moves, and every message it passed over is
     unreachable from then on. No button got you back to it. A mailbox
     with 7,683 messages in it, holding a bounced proforma and two live
     RFQs, could sit behind a panel saying there was nothing to do.
  
     So the watermark can be stood down deliberately. */
  const since = (!ignoreWatermark && state.read_through)
    || iso(Date.now() - FIRST_RUN_DAYS * 24 * 60 * 60 * 1000);

  const mail = await recentMail(token, since);
  if (!mail.ok) {
    await saveState(admin, user.id, { last_run_at: iso(Date.now()), last_error: mail.error });
    return { built: false, error: mail.error, read: 0, since };
  }

  /* NOTHING NEW, NOTHING SPENT. The cheap half of "live": the watermark
     means an idle morning costs two Graph calls and no model call at all. */
  if (!mail.messages.length) {
    await saveState(admin, user.id, { last_run_at: iso(Date.now()), last_error: "" });
    return { built: false, read: 0, since };
  }

  const records = await ownRecords(admin, user.id);
  const answer = await askForTasks({
    system: SYSTEM_PROMPT,
    apiKey: process.env.ANTHROPIC_API_KEY,
    prompt: buildPrompt({
      personName: user.name ?? user.email ?? "",
      today: new Date().toDateString(),
      messages: mail.messages.map((m) => ({
        direction: m.direction,
        from: m.from?.address ?? "",
        subject: m.subject,
        preview: m.preview,
        receivedAt: m.receivedAt,
        messageId: m.id,
        threadId: m.conversationId,
      })),
      documents: records.documents,
      customers: records.customers,
    }),
  });

  if (!answer.ok) {
    await saveState(admin, user.id, { last_run_at: iso(Date.now()), last_error: answer.message });
    return { built: false, error: answer.message, read: mail.messages.length, since };
  }

  const settled = await settledTitles(admin, user.id);
  const fresh = unfinished(readTasks(answer.raw, records), settled);

  if (fresh.length) {
    /* ON CONFLICT DO NOTHING, via the unique index on (user, title). The
       same ask quoted in a later reply is the same task, and the row that
       is already there carries the person's own state. */
    await admin.from("assistant_tasks").upsert(
      fresh.map((t) => ({
        user_id: user.id,
        title: t.title,
        reason: t.reason,
        urgency: t.urgency,
        customer_id: t.customerId,
        doc_type: t.docType,
        doc_id: t.docId,
        message_id: t.messageId,
        thread_id: t.threadId,
      })),
      { onConflict: "user_id, title_key", ignoreDuplicates: true },
    );
  }

  /* The watermark moves to the newest message CONSIDERED, not to now:
     anything that lands while the model is thinking is still unread next
     time rather than skipped. */
  const newest = mail.messages[mail.messages.length - 1]?.receivedAt;
  await saveState(admin, user.id, {
    read_through: newest || state.read_through,
    last_run_at: iso(Date.now()),
    last_error: "",
  });

  return { built: true, added: fresh.length, read: mail.messages.length, since };
}

export async function handler(event) {
  const stop = guard(event);
  if (stop) return stop;

  const user = await signedInUser(event);
  if (!user) return fail(event, 403, "Sign in required.");

  const body = readJson(event) ?? {};
  const action = String(body.action ?? "list");
  if (!ACTIONS.has(action)) return fail(event, 400, "That request wasn't valid.");

  const admin = adminClient();
  try {
    const rl = await consume(admin, "assistant-tasks", user.id);
    if (!rl.allowed) return fail(event, 429, tooManyMessage(rl.retryAfterSeconds));
  } catch (err) {
    console.error("rate limit unavailable:", err?.message ?? err);
  }

  /* TICKING OFF AND DISMISSING ARE ALWAYS AVAILABLE — they touch no
     mailbox and no model, so they keep working when the assistant itself
     is misconfigured, rate limited or switched off. A list somebody
     cannot clear is worse than no list. */
  if (action === "done" || action === "undo" || action === "dismiss") {
    const id = String(body.id ?? "");
    if (!id) return fail(event, 400, "That request wasn't valid.");
    const now = iso(Date.now());
    const patch = action === "done" ? { done_at: now }
      : action === "dismiss" ? { dismissed_at: now }
        : { done_at: null, dismissed_at: null };

    const { error } = await admin
      .from("assistant_tasks")
      .update({ ...patch, updated_at: now })
      /* The user id is in the filter as well as in the policy. The service
         role bypasses RLS, so this clause is the only thing standing
         between a guessed id and somebody else's row. */
      .eq("id", id)
      .eq("user_id", user.id);
    if (error) return fail(event, 500, "That couldn't be saved.");
    return json(event, 200, { tasks: await openTasks(admin, user.id) });
  }

  if (action === "list") {
    const state = await stateFor(admin, user.id);
    return json(event, 200, {
      tasks: await openTasks(admin, user.id),
      lastRunAt: state.last_run_at,
      error: state.last_error,
    });
  }

  /* refresh, or rescan — the same work, with or without the watermark */
  const access = await readToken(admin, user.id);
  if (!access.ok) {
    /* 200, not an error: the home page has to render, and "connect your
       mailbox" is a state to show rather than a failure to report. */
    return json(event, 200, {
      tasks: await openTasks(admin, user.id),
      needsMailbox: true,
      error: access.error,
    });
  }

  if (action === "rescan") {
    /* Cleared BEFORE the run, not after. A rescan that fails half way
       should leave the watermark down so the next attempt still looks at
       the whole window — the opposite of the trap this fixes. */
    await saveState(admin, user.id, { read_through: null, last_error: "" });
  }

  const result = await rebuild(admin, user, access.token, {
    ignoreWatermark: action === "rescan",
  });
  const state = await stateFor(admin, user.id);
  /* HOW MANY IT READ, not just whether it ran.
  
     "Nothing is waiting on you" was printed for three different
     outcomes: no mail read at all, mail read and nothing in it needed
     anything, and tasks found that had already been settled. Reported
     as "this is not working", and fairly — a reassuring sentence that
     covers "I checked and you are fine" AND "I checked nothing" is not
     reassuring, it is just quiet. */
  return json(event, 200, {
    tasks: await openTasks(admin, user.id),
    built: result.built,
    read: result.read ?? 0,
    since: result.since ?? "",
    lastRunAt: state.last_run_at,
    error: result.error ?? "",
  });
}

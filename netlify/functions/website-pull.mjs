import { adminClient } from "../lib/auth.mjs";
import { isValidEventKind, signBody } from "../lib/webhookSign.mjs";
import { ingestWebsiteEvent } from "../lib/websiteApply.mjs";

/**
 * Asks the website, once a minute, what has happened since last time.
 *
 * THE SAFETY NET UNDER THE PUSH. The website sends each enquiry the moment it
 * lands, and that is usually all that is needed. It is also the first thing to
 * fail: this site redeploying, a blip between the two, a secret rotated mid-day.
 * A lead lost that way is silent. So every minute the CRM asks for itself, and
 * the answer is the same events the push would have carried — applied through
 * the same exactly-once ledger, so one that arrived by both routes is one lead.
 *
 * THE SCHEDULE IS IN netlify.toml, not here (see followups-run.mjs for why).
 *
 * WHAT IT NEEDS: the website's address and the shared secret, both already
 * configured for sending. The feed lives next to the inbound endpoint on the
 * same origin; `webhook.pullUrl` overrides that if it ever has to.
 *
 * THE CURSOR MOVES ONLY PAST A PAGE THAT WAS FULLY DEALT WITH. If an event fails
 * to apply, the run stops there and the next minute replays the page — events
 * after the failure wait, because order matters (a stage change must not land
 * before the lead it belongs to).
 */

const PAGE = 50;
const MAX_PAGES = 6; // 300 events a minute is far beyond real traffic; the rest waits a minute.
const STATE_ID = "website";

export function feedUrlFrom(webhook) {
  const override = String(webhook?.pullUrl ?? "").trim();
  const base = override || String(webhook?.endpointUrl ?? "").trim();
  if (!base) return null;
  try {
    const url = new URL(base);
    if (url.protocol !== "https:") return null;
    return override ? url : new URL("/api/crm/feed", url.origin);
  } catch {
    return null;
  }
}

async function saveState(admin, patch) {
  try {
    await admin.from("website_sync_state").upsert({ id: STATE_ID, ...patch });
  } catch (err) {
    console.error("website-pull: could not save state —", err?.message ?? err);
  }
}

export async function handler() {
  let admin;
  try {
    admin = adminClient();
  } catch (err) {
    console.error("website-pull: no service credentials —", err?.message ?? err);
    return { statusCode: 500, body: "not configured" };
  }

  const [{ data: settingsRow }, { data: secretRow }, { data: state }] = await Promise.all([
    admin.from("settings").select("data").eq("id", "main").maybeSingle(),
    admin.from("webhook_secrets").select("secret").eq("id", "main").maybeSingle(),
    admin.from("website_sync_state").select("cursor").eq("id", STATE_ID).maybeSingle(),
  ]);

  const webhook = (settingsRow?.data ?? {}).webhook ?? {};
  const feed = feedUrlFrom(webhook);
  const secret = secretRow?.secret ?? "";
  if (!webhook.enabled || !feed || !secret) {
    return { statusCode: 200, body: "not connected" };
  }

  const startedAt = new Date().toISOString();
  let cursor = state?.cursor ?? null;
  let applied = 0;
  let error = null;

  try {
    for (let page = 0; page < MAX_PAGES; page++) {
      const query = new URLSearchParams({ limit: String(PAGE) });
      if (cursor) query.set("after", cursor);
      const queryString = query.toString();

      const response = await fetch(`${feed.origin}${feed.pathname}?${queryString}`, {
        headers: { "x-techzoid-signature": signBody(queryString, secret) },
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        error = `HTTP ${response.status}`;
        break;
      }
      const body = await response.json();
      const events = Array.isArray(body.events) ? body.events : [];

      let stalled = false;
      for (const envelope of events) {
        const eventId = String(envelope?.id ?? "").trim();
        if (!eventId) continue;
        const result = await ingestWebsiteEvent(admin, envelope, eventId, isValidEventKind);
        if (result.outcome === "failed" || result.outcome === "error") {
          error = "An event could not be applied; will retry.";
          stalled = true;
          break;
        }
        if (result.outcome === "applied") applied += 1;
      }
      /* The website gives one cursor per page. It moves only once the whole page
         was dealt with; after a stall the next run replays the page, and the
         ledger turns the events that did apply into free duplicates. */
      if (stalled) break;
      if (events.length) cursor = body.next ?? cursor;
      if (!body.more) break;
    }
  } catch (err) {
    error = err?.name === "TimeoutError" ? "The website did not answer in time." : String(err?.message ?? err).slice(0, 200);
  }

  await saveState(admin, {
    cursor,
    last_run_at: startedAt,
    ...(error ? {} : { last_ok_at: startedAt }),
    last_applied: applied,
    last_error: error,
  });

  if (error) console.warn("website-pull:", error);
  return { statusCode: 200, body: JSON.stringify({ applied, error }) };
}

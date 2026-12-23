import { describe, expect, it, vi } from "vitest";

import { looksMissing, maySendFrom, maySendFromInline } from "./maySendFrom.mjs";

/**
 * May this person send from that mailbox — however the database is able
 * to answer.
 *
 * ── THE BUG THIS EXISTS FOR, REPORTED FROM THE LIVE CRM ──────────────
 *
 * Every send that named a mailbox came back "Could not check that you
 * may send from that mailbox. Try again.", while the picker beside it
 * listed mailboxes perfectly. One shape fits both symptoms:
 * `my_sending_accounts` exists — 024 created it with the rule written
 * inline — and `may_send_from` does not, because 073 never reached that
 * database. It went unnoticed for as long as nobody chose a mailbox by
 * hand; the UAE branch rule started choosing one for them.
 *
 * WHAT MUST NOT CHANGE is that anything else still fails closed. A
 * timeout or a permission error is a question that could not be
 * answered, and must never be read as a yes.
 *
 * Every id below is invented.
 */

const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const ME = "22222222-2222-4222-8222-222222222222";

/** A Supabase-ish client, only as far as these two paths use it. */
const db = ({ rpc, account, profile, grant }) => ({
  rpc: rpc ?? (async () => ({ data: null, error: null })),
  from(table) {
    const answer = table === "email_accounts" ? account
      : table === "profiles" ? profile
      : grant;
    const chain = {
      select: () => chain,
      eq: () => chain,
      maybeSingle: async () => answer ?? { data: null, error: null },
    };
    return chain;
  },
});

describe("recognising a function that is not there", () => {
  it("knows PostgREST's way of saying it", () => {
    expect(looksMissing({ code: "PGRST202", message: "Could not find the function" })).toBe(true);
  });

  it("knows Postgres's way of saying it", () => {
    expect(looksMissing({ code: "42883", message: "function public.may_send_from(uuid, uuid) does not exist" })).toBe(true);
  });

  it("DOES NOT MISTAKE ANYTHING ELSE FOR IT", () => {
    /* The whole safety of the fallback rests on this line. */
    expect(looksMissing({ code: "57014", message: "canceling statement due to statement timeout" })).toBe(false);
    expect(looksMissing({ code: "42501", message: "permission denied for function may_send_from" })).toBe(false);
    expect(looksMissing({ message: "fetch failed" })).toBe(false);
    expect(looksMissing(null)).toBe(false);
  });
});

describe("when the function is there", () => {
  it("takes its answer, yes", async () => {
    const rpc = vi.fn(async () => ({ data: true, error: null }));
    expect(await maySendFrom(db({ rpc }), ACCOUNT, ME)).toBe(true);
    expect(rpc).toHaveBeenCalledWith("may_send_from", { p_account: ACCOUNT, p_profile: ME });
  });

  it("takes its answer, no", async () => {
    expect(await maySendFrom(db({ rpc: async () => ({ data: false, error: null }) }), ACCOUNT, ME)).toBe(false);
  });

  it("STILL FAILS CLOSED ON ANY OTHER ERROR", async () => {
    const rpc = async () => ({ data: null, error: { code: "57014", message: "statement timeout" } });
    await expect(maySendFrom(db({ rpc }), ACCOUNT, ME)).rejects.toThrow(/timeout/);
  });
});

describe("when the function is missing", () => {
  const gone = async () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function public.may_send_from" } });

  it("ANSWERS IT RATHER THAN REFUSING THE SEND", async () => {
    const out = await maySendFrom(db({
      rpc: gone,
      account: { data: { id: ACCOUNT, connected_by: ME, disabled_at: null }, error: null },
    }), ACCOUNT, ME);
    expect(out).toBe(true);
  });

  it("says no to a mailbox that is somebody else's", async () => {
    const out = await maySendFrom(db({
      rpc: gone,
      account: { data: { id: ACCOUNT, connected_by: "33333333-3333-4333-8333-333333333333", disabled_at: null }, error: null },
      profile: { data: { role: "Sales" }, error: null },
      grant: { data: null, error: null },
    }), ACCOUNT, ME);
    expect(out).toBe(false);
  });

  it("says yes to a mailbox they were granted", async () => {
    const out = await maySendFrom(db({
      rpc: gone,
      account: { data: { id: ACCOUNT, connected_by: "33333333-3333-4333-8333-333333333333", disabled_at: null }, error: null },
      profile: { data: { role: "Sales" }, error: null },
      grant: { data: { account_id: ACCOUNT }, error: null },
    }), ACCOUNT, ME);
    expect(out).toBe(true);
  });

  it("says yes to an Admin or a Manager, as the function does", async () => {
    for (const role of ["Admin", "Manager"]) {
      const out = await maySendFrom(db({
        rpc: gone,
        account: { data: { id: ACCOUNT, connected_by: "33333333-3333-4333-8333-333333333333", disabled_at: null }, error: null },
        profile: { data: { role }, error: null },
        grant: { data: null, error: null },
      }), ACCOUNT, ME);
      expect(out).toBe(true);
    }
  });

  it("REFUSES A DISABLED MAILBOX, whoever is asking", async () => {
    /* The function checks `disabled_at is null` before anything else; a
       fallback that forgot it would let a mailbox somebody deliberately
       switched off go on sending. */
    const out = await maySendFromInline(db({
      account: { data: { id: ACCOUNT, connected_by: ME, disabled_at: "2026-01-01T00:00:00Z" }, error: null },
    }), ACCOUNT, ME);
    expect(out).toBe(false);
  });

  it("refuses a mailbox that is not there at all", async () => {
    expect(await maySendFromInline(db({ account: { data: null, error: null } }), ACCOUNT, ME)).toBe(false);
  });

  it("STILL THROWS IF THE TABLES CANNOT BE READ EITHER", async () => {
    /* Falling back must not turn a broken database into a yes. */
    const out = maySendFromInline(db({ account: { data: null, error: { message: "permission denied" } } }), ACCOUNT, ME);
    await expect(out).rejects.toThrow(/permission denied/);
  });
});

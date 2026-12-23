import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { CALLABLE, SERVER_CALLABLE } from "./rpc.mjs";

/**
 * Every stored function the CRM calls has to be on one of these lists.
 *
 * ── THE BUG CLASS THIS EXISTS FOR, MET THREE TIMES ───────────────────
 *
 * On Azure there is no PostgREST. `.rpc(name, args)` goes through
 * api/lib/rpc.mjs, which answers "Unknown function." for anything not
 * whitelisted — so a function that exists perfectly well in the database
 * cannot be called, and the call site sees an error rather than an
 * answer.
 *
 * It has bitten three times now. The rate limiter failed OPEN, leaving
 * the public registration form with no limit at all. `may_send_from`
 * failed CLOSED: every send that named a mailbox refused, while the
 * picker beside it worked, because a list is a query and a permission
 * check is a function. `may_remind_renewal` was failing closed the same
 * way, found only by looking.
 *
 * None of them announced itself. Two of the three were discovered by a
 * person hitting the wall months later. So the list is checked against
 * the code rather than against somebody's memory.
 *
 * ── WHICH LIST IS A JUDGEMENT; BEING ON ONE IS NOT ───────────────────
 *
 * CALLABLE is reachable from a browser and SERVER_CALLABLE is not, and
 * choosing between them is a real decision — see the notes in rpc.mjs.
 * This test does not make that choice. It only refuses to let a call
 * exist that no list covers at all.
 */

const ROOT = new URL("../../", import.meta.url).pathname;
const LOOKED_IN = ["src", "netlify", "api"];

/** Every `.rpc("name"…)` in the shipped code, by file. */
function rpcCalls() {
  const found = new Map();
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) {
        if (!/node_modules|dist|\.git/.test(full)) walk(full);
        continue;
      }
      if (!/\.(mjs|ts|tsx|js)$/.test(entry)) continue;
      /* Tests name functions they are mocking, not functions the CRM
         calls, and a fixture is not a call site. */
      if (/\.test\./.test(entry)) continue;
      const source = readFileSync(full, "utf8");
      for (const m of source.matchAll(/\.rpc[<(][^"']*["']([a-z_0-9]+)["']/g)) {
        const name = m[1];
        if (!found.has(name)) found.set(name, new Set());
        found.get(name).add(full.slice(ROOT.length));
      }
    }
  };
  for (const dir of LOOKED_IN) walk(join(ROOT, dir));
  return found;
}

describe("the functions the CRM calls", () => {
  const calls = rpcCalls();

  it("finds the call sites at all", () => {
    /* A regex that quietly stopped matching would make every assertion
       below pass by finding nothing. */
    expect(calls.size).toBeGreaterThan(20);
    expect([...calls.keys()]).toContain("may_send_from");
  });

  it("ARE EVERY ONE OF THEM REACHABLE", () => {
    const orphans = [...calls]
      .filter(([name]) => !(name in CALLABLE) && !(name in SERVER_CALLABLE))
      .map(([name, where]) => `${name} (called from ${[...where].join(", ")})`);
    expect(orphans).toEqual([]);
  });

  it("names the two that were not, so this cannot quietly regress", () => {
    expect(SERVER_CALLABLE).toHaveProperty("may_send_from");
    expect(SERVER_CALLABLE).toHaveProperty("may_remind_renewal");
  });

  it("KEEPS A PERMISSION DECISION AWAY FROM THE BROWSER", () => {
    /* A client that can ask "may I?" is a client that intends to act on
       the answer itself. These belong on the server list and nowhere
       else. */
    for (const name of ["may_send_from", "may_remind_renewal", "may_manage_email_account", "consume_rate_limit"]) {
      expect(CALLABLE).not.toHaveProperty(name);
    }
  });

  it("asks for the arguments the call sites actually pass", () => {
    /* A signature that does not match is the same outcome as not being
       listed: "Wrong arguments for …" instead of an answer. */
    expect(SERVER_CALLABLE.may_send_from[0].args.sort())
      .toEqual(["p_account", "p_profile"]);
    expect(SERVER_CALLABLE.may_remind_renewal[0].args.sort())
      .toEqual(["p_profile", "p_subscription"]);
  });
});

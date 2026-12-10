import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * Nothing calls a function by spelling out the Netlify path.
 *
 * ── THE FAULT THIS IS FOR ────────────────────────────────────────────
 *
 * These functions are served from TWO places: /.netlify/functions/<name>
 * where the app is hosted on Netlify, and /api/<name> on Azure, which is
 * where it actually runs. `fnPath` is the one thing that knows which, and
 * a call that writes the Netlify path out by hand is a 404 in production.
 *
 * It is a silent 404, which is the worst part. The onboarding form caught
 * it and told the customer "this link isn't working" — so the fault
 * looked like an expired link rather than a wrong address, and the only
 * way to find it was for somebody to open a link they knew was good.
 *
 * Two files had it when this test was written: the onboarding form, which
 * was new, and sendTestEmail in data/outreach.ts, which had been wrong
 * for as long as it existed while the function four lines above it used
 * fnPath correctly. That is exactly the kind of thing a grep in a test
 * finds and a reviewer does not.
 */

const SRC = join(process.cwd(), "src");

/** The one file allowed to know what the path looks like. */
const DEFINITION = join(SRC, "data", "functions.ts");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return walk(full);
    return /\.tsx?$/.test(entry) ? [full] : [];
  });
}

/* Comments naming a handler — "see netlify/functions/portal.mjs" — are
   useful and are not what this is about, and neither is a comment
   explaining this very rule. So the comments come out first and only then
   is the code searched, rather than writing a cleverer regex that is
   really just hoping no comment ever quotes the path. */
const withoutComments = (src: string): string =>
  src.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:])\/\/[^\n]*/g, "$1");

/** Only something that could be a REQUEST: the path inside a string. */
const CALL = /["'`][^"'`]*\/\.netlify\/functions\//;

describe("how the app addresses its functions", () => {
  const offenders = walk(SRC)
    .filter((f) => f !== DEFINITION && !/\.test\.tsx?$/.test(f))
    .filter((f) => CALL.test(withoutComments(readFileSync(f, "utf8"))))
    .map((f) => f.replace(`${process.cwd()}/`, ""));

  it("goes through fnPath everywhere, so /api works too", () => {
    expect(offenders).toEqual([]);
  });

  it("still has the one definition that knows the two shapes", () => {
    const src = readFileSync(DEFINITION, "utf8");
    expect(src).toContain("/.netlify/functions/");
    expect(src).toContain("apiBase()");
  });
});

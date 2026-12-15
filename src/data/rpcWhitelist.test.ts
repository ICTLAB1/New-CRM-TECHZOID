import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * EVERY stored function the browser calls has to be on the whitelist.
 *
 * WHY THIS TEST EXISTS, AND WHY IT IS NOW WIDER THAN IT WAS.
 *
 * The first time: the Admin reports shipped calling four functions that
 * were not in CALLABLE, and nothing noticed. The SQL was right, its proof
 * passed, the data layer was right, the screen was right — and the screen
 * said "Unknown function." the first time anybody opened it, because
 * api/lib/rpc.mjs is a whitelist and nobody had added them to it.
 *
 * The second time, with this test already in the repo: purchase-order
 * approval shipped the same way. The test read ONE file, priceBook.ts, so
 * five new functions in poApproval.ts went straight past it. A guard that
 * covers the place the last bug happened and nowhere else is a guard
 * against that bug, not against the mistake — and the mistake is easy to
 * make, because nothing in the editor, the typechecker or the SQL proof
 * knows this whitelist exists.
 *
 * So it sweeps `src/` now, and anything calling .rpc() from a browser is
 * covered the day it is written.
 *
 * Read out of the source rather than by calling anything, so it costs
 * nothing and runs everywhere.
 */

const SRC = "src";

/** Every .ts/.tsx under src/, tests excluded — they mock the client. */
function sources(dir: string, into: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) sources(path, into);
    else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) into.push(path);
  }
  return into;
}

/** `name` -> the files that call it, so a failure says where to look. */
function callsInBrowserCode(): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const file of sources(SRC)) {
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/\brpc\(\s*"([a-z0-9_]+)"/g)) {
      const name = m[1];
      if (!name) continue;
      found.set(name, [...(found.get(name) ?? []), file]);
    }
  }
  return found;
}

/** The names in CALLABLE, which is the half a browser may reach. */
function browserCallable(): Set<string> {
  const whitelist = readFileSync("api/lib/rpc.mjs", "utf8");
  const start = whitelist.indexOf("export const CALLABLE = {");
  const end = whitelist.indexOf("export const SERVER_CALLABLE", start);
  const block = whitelist.slice(start, end);
  return new Set(
    [...block.matchAll(/^\s{2}([a-z0-9_]+):/gm)].map((m) => m[1]).filter((n): n is string => !!n),
  );
}

describe("every stored function the browser calls", () => {
  const calls = callsInBrowserCode();

  it("finds the calls at all", () => {
    /* A regex that silently stopped matching would make every assertion
       below pass by having nothing to check. */
    expect(calls.size).toBeGreaterThan(12);
    expect([...calls.keys()]).toContain("price_book_search");
    expect([...calls.keys()]).toContain("request_po_approval");
  });

  it("is on the whitelist a browser can reach", () => {
    const allowed = browserCallable();
    const missing = [...calls.entries()]
      .filter(([fn]) => !allowed.has(fn))
      .map(([fn, files]) => `${fn}  (called from ${[...new Set(files)].join(", ")})`)
      .sort();
    expect(
      missing,
      'add these to CALLABLE in api/lib/rpc.mjs, or the screen says "Unknown function."',
    ).toEqual([]);
  });
});

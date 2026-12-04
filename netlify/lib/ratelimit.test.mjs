import { describe, expect, it } from "vitest";


describe("every endpoint reads the answer the limiter actually gives", () => {
  /* ── THE BUG THIS EXISTS FOR ──────────────────────────────────────
     `consume` answers { allowed, remaining, retryAfterSeconds }. One
     endpoint read `rl.ok`, which is undefined, so `!rl.ok` was true on
     every request and every send came back 429 — a feature that had been
     deployed, demonstrated and reported as working, failing every time it
     was actually used.

     Its own tests passed throughout, because they mocked `consume` to
     return the invented shape. A mock that agrees with the code instead
     of with the module it stands in for proves only that the code agrees
     with itself.

     So this reads the source. There are two dozen callers and they are
     the kind of line nobody looks at twice. */
  const DIR = new URL("../functions/", import.meta.url);

  it("USES .allowed, AND NEVER AN INVENTED FIELD", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const bad = [];
    for (const file of readdirSync(DIR).filter((f) => f.endsWith(".mjs"))) {
      const src = readFileSync(new URL(file, DIR), "utf8");
      if (!/\bconsume\s*\(/.test(src)) continue;

      /* Whatever the result was called, and ONLY the guard that follows
         it. A name like `verdict` is reused later in the same file for an
         entirely different object, so scanning the whole source reports
         fields that have nothing to do with the limiter. The check is
         always the next statement; that is the window. */
      for (const m of src.matchAll(/const\s+(\w+)\s*=\s*await\s+consume\s*\(/g)) {
        const name = m[1];
        const guard = src.slice(m.index, m.index + 240);
        const reads = [...guard.matchAll(new RegExp(`\\b${name}\\.(\\w+)`, "g"))].map((x) => x[1]);
        if (!reads.includes("allowed")) {
          bad.push(`${file}: the guard after \`${name} = await consume(...)\` never reads ${name}.allowed`);
        }
        for (const r of reads) {
          if (!["allowed", "remaining", "retryAfterSeconds", "degraded"].includes(r)) {
            bad.push(`${file}: reads ${name}.${r}, which the limiter does not return`);
          }
        }
      }
    }
    expect(bad, bad.join("\n")).toEqual([]);
  });
});

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * NO COMPONENT DECLARED INSIDE ANOTHER COMPONENT.
 *
 * React tells components apart by the function itself, not by its name. A
 * component declared inside another is a new function on every render, so
 * React sees a different type each time and throws the whole subtree away
 * rather than updating it. Nothing warns. It looks like it works.
 *
 * It cost us a real bug: the attachments panel wrapped itself in a Card
 * declared inline, which replaced the hidden file input while the
 * operating system's file dialog was open. The dialog was left pointing at
 * an element no longer in the page, so choosing a file did nothing at all
 * — no error, no request, nothing in any log. Reported as "when attaching
 * a file here, it is not getting attached", which was the only thing
 * anybody could have said about it.
 *
 * The milder version loses focus and rebuilds lists for no reason, and it
 * makes `key` meaningless: a key only matches a row to what it was within
 * the same component type, and the type is never the same twice.
 *
 * This is a whole-tree rule rather than three fixed files because the
 * pattern is easy to write by accident and impossible to see in review.
 */

const SRC = new URL("..", import.meta.url).pathname;

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name);
    if (e.isDirectory()) return walk(full);
    return e.name.endsWith(".tsx") && !e.name.includes(".test.") ? [full] : [];
  });
}

/* Comments explaining the rule must not trip the rule — the same trap the
   stylesheet rules fell into. */
const stripComments = (s: string) =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/* Indented (so: inside something) assignment of a Capitalised name to an
   arrow function. At column 0 it is a module-scope component, which is the
   thing we want people to write. */
const NESTED = /^[ \t]+const ([A-Z]\w*)\s*=\s*(\([^)]*\)|[A-Za-z_$]\w*)\s*(:[^=]+)?=>/gm;

/* An opening JSX tag: a capitalised component, or one of the HTML names
   this codebase actually uses. Deliberately not a bare `<`, which would
   match a comparison or a generic type argument. */
const RENDERS = new RegExp(
  "<(?:[A-Z][\\w.]*|div|span|button|label|input|p|ul|ol|li|table|thead|tbody|tr|th|td"
  + "|a|section|header|footer|nav|strong|em|small|img|form|select|option|textarea|h[1-6])"
  + "[\\s/>]",
);

describe("components are declared at module scope", () => {
  const files = walk(SRC);

  it("finds the components to check", () => {
    expect(files.length).toBeGreaterThan(40);
  });

  it("declares none of them inside another component", () => {
    const offenders: string[] = [];

    for (const file of files) {
      const body = stripComments(readFileSync(file, "utf8"));
      for (const m of body.matchAll(NESTED)) {
        /* Only count it when it actually renders something. A capitalised
           arrow that returns a value is a helper, not a component, and
           React never sees it.

           LOOK FOR AN OPENING TAG ANYWHERE IN THE BODY, not just straight
           after the arrow. The first version of this test insisted the JSX
           came immediately, and so missed both of the real cases it was
           written for: one opened with a guard clause, the other had a
           block body that computed a line of text first. A rule that only
           catches the tidy shapes catches nothing worth catching. */
        const after = body.slice(m.index ?? 0, (m.index ?? 0) + 800);
        if (!RENDERS.test(after)) continue;
        offenders.push(`${file.replace(SRC, "src/")}: ${m[1]}`);
      }
    }

    expect(offenders).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * "Copy this document" has to land somewhere that copies it.
 *
 * A copy is asked for on one screen — the customer's own list of
 * documents — and carried out on another, the one that owns that
 * document type, because that is where a number is drawn from the series
 * on the server. There is no type that can hold those two ends together,
 * so this does: every screen a copy is sent to must be one that handles
 * a copy.
 *
 * The failure it exists for is quiet. A copy routed to a screen that
 * ignores the kind does nothing at all — no copy, no error, no toast —
 * and the person presses the button again.
 */

const read = (p: string): string => readFileSync(new URL(p, import.meta.url), "utf8");

const workbench = read("./Workbench.tsx");
const documentsScreen = read("../features/quotations/QuotationsScreen.tsx");

/** Which views the Workbench renders with the documents screen. */
const VIEWS_THAT_COPY = ["quotations", "proformas", "invoices", "purchase-orders"];

describe("where a copy is sent", () => {
  it("is only ever sent to a screen that copies", () => {
    const asked = [...workbench.matchAll(/request\(\s*([^)]*?),\s*"copy",/g)]
      .map((m) => m[1] ?? "");
    expect(asked.length).toBeGreaterThan(0);

    for (const target of asked) {
      /* The call picks a view by expression, so every view name it could
         produce has to be one that copies. The strings it TESTS against
         — `source === "quotation"` — are not views and are dropped
         first; what is left is what the expression can return. */
      const named = [...target.replace(/===\s*"[a-z_-]+"/g, "").matchAll(/"([a-z-]+)"/g)]
        .map((m) => m[1]!);
      expect(named.length).toBeGreaterThan(0);
      for (const view of named) expect(VIEWS_THAT_COPY).toContain(view);
    }
  });

  it("and that screen acts on it rather than falling through to open", () => {
    expect(documentsScreen).toMatch(/intent\.kind === "copy"/);
    /* It opens what it made. A copy filed into the list and not shown is
       the retyping somebody was trying to avoid, one step removed. */
    expect(documentsScreen).toMatch(/duplicate\(d\)[\s\S]{0,120}setEditing\(copy\)/);
  });

  it("is a kind the type actually allows", () => {
    expect(read("./intent.ts")).toMatch(/"open" \| "new" \| "copy"/);
  });
});

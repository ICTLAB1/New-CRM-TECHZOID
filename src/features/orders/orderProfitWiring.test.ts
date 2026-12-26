import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Profit on an order, read from the source.
 *
 * OrdersScreen is never mounted in a test — it pulls in the whole order
 * world — so this reads the file and checks the wiring, the way
 * leaveEditorWiring.test.ts does for the document editor. It is a weaker
 * test than a render, and it is here because the alternative is no test
 * at all on the one screen where the money actually landed.
 */

const SOURCE = readFileSync(
  new URL("./OrdersScreen.tsx", import.meta.url), "utf8");

describe("what an order made", () => {
  it("asks the cost panel for this order's costs", () => {
    expect(SOURCE).toContain('docType="order"');
    expect(SOURCE).toContain("docId={order.id}");
  });

  it("passes the order's own currency, not a rupee assumption", () => {
    // The UAE arm's orders are in AED, and a cost subtracted across
    // currencies reports a profit that was never made.
    expect(SOURCE).toContain("currency={order.currency}");
  });

  /* The panel refuses to render for a non-Admin on its own, and the
     database refuses to serve them a cost whatever the screen does. This
     third check is about the button: an Admin-only figure should not
     advertise itself to the people it is being kept from. */
  it("does not draw the button for anyone but an Admin", () => {
    expect(SOURCE).toContain('const isAdmin = currentUser.role === "Admin"');
    expect(SOURCE).toMatch(/isAdmin \? \(\s*<Button[^>]*onClick=\{\(\) => setProfitOf/);
  });

  it("hands the panel the role as well, so the screen is not the only gate", () => {
    expect(SOURCE).toContain("role={currentUser.role}");
  });

  it("opens the order it was asked for, not the last one looked at", () => {
    expect(SOURCE).toContain("onClick={() => setProfitOf(o)}");
    expect(SOURCE).toContain("onClose={() => setProfitOf(null)}");
  });
});

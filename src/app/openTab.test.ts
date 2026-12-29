import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { POPUP_BLOCKED, openPendingTab } from "./openTab";

/**
 * "The invoice won't open." "I can't click the button." Reported more
 * than once, and nothing was wrong with the code anybody looked at.
 *
 * A browser allows a new tab only while it can still see the click that
 * asked for it, and that permission does not survive an `await`. Every
 * one of these handlers fetched a signed URL first and called
 * `window.open` after — by which point the call was an unprompted
 * popup. It was refused SILENTLY: no throw, no log, `window.open`
 * simply answered null. The button did nothing and said nothing.
 *
 * These tests are in two halves because the bug has two halves. The
 * first is that the helper works. The second — the one that actually
 * matters — is that each caller claims its tab BEFORE its first await,
 * because a correct helper called in the wrong place is the same bug
 * again, and it looks just as fine on the page.
 */

const fakeTab = () => {
  const doc = { write: vi.fn(), close: vi.fn() };
  return {
    opener: {} as unknown,
    document: doc,
    location: { replace: vi.fn() },
    close: vi.fn(),
  };
};

describe("claiming the tab", () => {
  it("opens it immediately, not when the URL arrives", () => {
    const tab = fakeTab();
    const open = vi.fn(() => tab as unknown as Window);
    openPendingTab(open as unknown as typeof window.open);
    /* THE WHOLE POINT. Called during the click, before any caller has
       had the chance to await anything. */
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith("", "_blank");
  });

  /* `noopener` cannot be passed — with it the browser returns null by
     specification and there is no handle left to navigate. The
     protection it bought is taken by hand instead. */
  it("does not pass noopener, and clears opener itself", () => {
    const tab = fakeTab();
    const open = vi.fn(() => tab as unknown as Window);
    openPendingTab(open as unknown as typeof window.open);
    const args = open.mock.calls[0] as unknown as unknown[];
    expect(String(args?.[2] ?? "")).not.toContain("noopener");
    expect(tab.opener).toBeNull();
  });

  it("sends the tab to the URL once it arrives, without a history entry", () => {
    const tab = fakeTab();
    const pending = openPendingTab((() => tab) as unknown as typeof window.open);
    pending.go("https://files.example/signed");
    /* replace, not assign: Back must not land on the blank waiting page. */
    expect(tab.location.replace).toHaveBeenCalledWith("https://files.example/signed");
  });

  it("closes the blank tab when there is nothing to show", () => {
    const tab = fakeTab();
    const pending = openPendingTab((() => tab) as unknown as typeof window.open);
    pending.close();
    expect(tab.close).toHaveBeenCalled();
  });

  /* The old silence is the one outcome worth ruling out: somebody told
     their browser blocked it can fix it; somebody shown nothing files
     the same bug again. */
  it("reports a refusal instead of failing silently", () => {
    const blocked = openPendingTab((() => null) as unknown as typeof window.open);
    expect(blocked.opened).toBe(false);
    expect(POPUP_BLOCKED).toMatch(/pop-?ups/i);
  });

  it("treats a webview that throws as a refusal", () => {
    const throws = (() => { throw new Error("not allowed"); }) as unknown as typeof window.open;
    expect(() => openPendingTab(throws)).not.toThrow();
    expect(openPendingTab(throws).opened).toBe(false);
  });

  it("survives the person closing the tab before the URL lands", () => {
    const tab = fakeTab();
    tab.location.replace = vi.fn(() => { throw new Error("closed"); });
    const pending = openPendingTab((() => tab) as unknown as typeof window.open);
    expect(() => pending.go("https://files.example/x")).not.toThrow();
  });
});

/* ── AND THAT EVERY CALLER CLAIMS IT IN TIME ────────────────────────
   Read from source because these components are not mounted in tests
   (the house rule for DocumentEditor, QuotationsScreen and friends).
   What is checked is the ordering that the bug was: the claim has to
   come before the first await, in the handler's own body. */
const HANDLERS: readonly [string, string][] = [
  ["src/features/customers/CustomerSheet.tsx", "const openFiledInvoice = async"],
  ["src/features/paymentTracker/BillInvoice.tsx", "const open = async"],
  ["src/features/customers/BillFilesPanel.tsx", "const download = async"],
  ["src/features/attachments/AttachmentsPanel.tsx", "const download = async"],
  ["src/features/purchasing/PurchaseInvoicesScreen.tsx", "const openFile = async"],
  ["src/features/settings/IntegrationsScreen.tsx", "async function open()"],
];

/* COMMENTS STRIPPED FIRST, as the other source-reading tests here do.
   Without it the check reads the word "await" out of the very comments
   that explain the fix and concludes the fix is not there. */
const stripped = (file: string) =>
  readFileSync(file, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/[^\n]*/g, "");

describe("every handler that opens a fetched file", () => {
  for (const [file, anchor] of HANDLERS) {
    const src = stripped(file);

    it(`${file}: claims the tab before it goes to the network`, () => {
      const at = src.indexOf(anchor);
      expect(at, `anchor not found — handler renamed? ${anchor}`).toBeGreaterThan(-1);
      /* The handler's body, by the house formatting: up to the first
         closer at two-space indent. */
      const rest = src.slice(at);
      const body = rest.slice(0, rest.indexOf("\n  };") + 1) || rest.slice(0, 2000);
      const claim = body.indexOf("openPendingTab(");
      const firstAwait = body.indexOf("await ");
      expect(claim, "handler does not claim a tab at all").toBeGreaterThan(-1);
      expect(firstAwait).toBeGreaterThan(-1);
      expect(
        claim < firstAwait,
        "the tab is claimed after an await, which is the bug this fixes",
      ).toBe(true);
    });

    it(`${file}: no longer opens a tab the slow way`, () => {
      const at = src.indexOf(anchor);
      const rest = src.slice(at);
      const body = rest.slice(0, rest.indexOf("\n  };") + 1) || rest.slice(0, 2000);
      expect(body).not.toContain("window.open(");
    });
  }
});

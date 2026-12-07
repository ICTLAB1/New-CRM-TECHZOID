// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { useAutoUpdate } from "./useAutoUpdate";

/**
 * Picking up a new deploy without anybody pressing Ctrl+Shift+R.
 *
 * ── THE BUG THIS EXISTS FOR ──────────────────────────────────────────
 *
 * The hook worked and said nothing. It waits for a safe moment before
 * reloading — tab visible, no dialog open, no field focused, and a full
 * minute with nothing typed or clicked — which is right, because a reload
 * throws away whatever is on screen.
 *
 * But for somebody actually working, that minute may never arrive: a
 * dialog is open, or they are typing, or they click every few seconds. The
 * reload waited for ever, nothing on screen admitted an update was sitting
 * there, and the only symptom was still running last week's code. Which is
 * precisely what this exists to prevent.
 *
 * So the waiting is unchanged and it now REPORTS. The tests below are
 * about both halves: that it never reloads over somebody's work, and that
 * it always tells them when there is something to take.
 */

const CHECK_MS = 3 * 60_000;

/* Fake timers and testing-library's `waitFor` do not mix: waitFor polls on
   real timers, which never fire here. Advancing inside act() both moves the
   hook's own timers and flushes the state update it makes. */
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

function Probe() {
  const u = useAutoUpdate();
  return <div data-ready={u.ready ? "yes" : "no"} onClick={u.apply}>probe</div>;
}

const ready = () => screen.getByText("probe").getAttribute("data-ready");

let reload: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers();
  document.head.innerHTML = '<script type="module" src="/assets/index-OLD.js"></script>';
  reload = vi.fn();
  Object.defineProperty(window, "location", {
    configurable: true, value: { ...window.location, reload, href: "https://crm.example/" },
  });
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
});

afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

/** The server answers with whichever build name is given. */
const serving = (name: string) =>
  vi.stubGlobal("fetch", vi.fn(async () => ({
    ok: true,
    text: async () => `<script type="module" crossorigin src="/assets/${name}.js"></script>`,
  })));

describe("when the server has a newer build", () => {
  it("SAYS SO, rather than waiting silently", async () => {
    /* The whole bug. Somebody working through a dialog never gets the
       quiet minute, so the offer has to be visible. */
    serving("index-NEW");
    render(<Probe />);
    expect(ready()).toBe("no");

    await advance(CHECK_MS + 50);
    expect(ready()).toBe("yes");
  });

  it("KEEPS SAYING SO once it has, even if the server changes its mind", async () => {
    /* A build that appeared and then vanished is not a reason to take the
       offer away from somebody who was about to press it. Guaranteed by
       the hook not asking again once the answer is yes, rather than by
       anything in the setState — which is worth knowing, because a
       mutation of that setState alone cannot fail this. */
    serving("index-NEW");
    render(<Probe />);
    await advance(CHECK_MS + 50);
    expect(ready()).toBe("yes");

    serving("index-OLD");
    await advance(CHECK_MS * 2);
    expect(ready()).toBe("yes");
  });

  it("DOES NOT RELOAD WHILE A DIALOG IS OPEN", async () => {
    /* Every editor in this CRM is a dialog, so this is the case where a
       reload would throw away a half-written quotation. */
    serving("index-NEW");
    const dlg = document.createElement("div");
    dlg.setAttribute("role", "dialog");
    document.body.appendChild(dlg);
    render(<Probe />);

    await advance(CHECK_MS * 4);
    expect(reload, "reloaded over an open dialog").not.toHaveBeenCalled();
    /* ...but it still offers. */
    expect(ready()).toBe("yes");
    dlg.remove();
  });

  it("DOES NOT RELOAD WHILE A FIELD IS FOCUSED", async () => {
    serving("index-NEW");
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    render(<Probe />);

    await advance(CHECK_MS * 4);
    expect(reload, "reloaded while somebody was typing").not.toHaveBeenCalled();
    input.remove();
  });

  it("reloads on its own once the screen has been quiet", async () => {
    /* The original behaviour, which is still the best outcome: nobody is
       interrupted and nobody has to press anything. */
    serving("index-NEW");
    render(<Probe />);
    await advance(CHECK_MS * 3);
    expect(reload).toHaveBeenCalled();
  });
});

describe("when the server has the same build", () => {
  it("OFFERS NOTHING AND RELOADS NOTHING", async () => {
    /* Running for hours on a deployment nobody has touched must be
       completely silent. */
    serving("index-OLD");
    render(<Probe />);
    await advance(CHECK_MS * 5);
    expect(ready()).toBe("no");
    expect(reload).not.toHaveBeenCalled();
  });

  it("SURVIVES A SERVER THAT CANNOT BE REACHED", async () => {
    /* This runs for ever in a timer with nothing waiting to catch it. An
       offline laptop must not stop the checks, nor claim an update. */
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    render(<Probe />);
    await advance(CHECK_MS * 3);
    expect(ready()).toBe("no");
    expect(reload).not.toHaveBeenCalled();
  });

  it("says nothing when the page names no build at all", async () => {
    /* A dev server: there is no hashed asset to compare, so there is
       nothing this can honestly say. */
    document.head.innerHTML = "";
    serving("index-NEW");
    render(<Probe />);
    await advance(CHECK_MS * 3);
    expect(ready()).toBe("no");
    expect(reload).not.toHaveBeenCalled();
  });
});

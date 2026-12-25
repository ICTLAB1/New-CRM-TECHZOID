import { describe, expect, it } from "vitest";
import { makeScrollLock, type ScrollLockTarget } from "./scrollLock";

/** A stand-in for body.style.overflow. */
function page(initial = "") {
  let value = initial;
  const target: ScrollLockTarget = { get: () => value, set: (v) => { value = v; } };
  return { target, get value() { return value; } };
}

describe("locking the page behind a dialog", () => {
  it("hides while one dialog is open and puts it back after", () => {
    const p = page();
    const lock = makeScrollLock(p.target);
    const release = lock();
    expect(p.value).toBe("hidden");
    release();
    expect(p.value).toBe("");
  });

  it("stays hidden until the last dialog lets go, whichever closes first", () => {
    /* THE REPORTED BUG. Each dialog used to put back the value IT saw, so
       closing the outer one first left the inner one restoring "hidden" —
       an unscrollable page with nothing on screen to explain it. */
    for (const order of [["a", "b"], ["b", "a"]] as const) {
      const p = page();
      const lock = makeScrollLock(p.target);
      const release = { a: lock(), b: lock() };
      expect(p.value).toBe("hidden");

      release[order[0]]();
      expect(p.value, `after ${order[0]} closed, ${order[1]} is still open`).toBe("hidden");

      release[order[1]]();
      expect(p.value, `both closed (${order.join(" then ")})`).toBe("");
    }
  });

  it("restores what the page actually had, not an empty string", () => {
    /* A workspace that sets its own overflow must get its own value back,
       not a guess at what the default was. */
    const p = page("clip");
    const lock = makeScrollLock(p.target);
    const release = lock();
    release();
    expect(p.value).toBe("clip");
  });

  it("counts a release once however many times it is called", () => {
    const p = page();
    const lock = makeScrollLock(p.target);
    const first = lock();
    const second = lock();
    first(); first(); first();
    expect(p.value, "the second dialog is still open").toBe("hidden");
    second();
    expect(p.value).toBe("");
  });

  it("locks again cleanly after everything has closed", () => {
    const p = page();
    const lock = makeScrollLock(p.target);
    lock()();
    const again = lock();
    expect(p.value).toBe("hidden");
    again();
    expect(p.value).toBe("");
  });
});

/**
 * "Is anything open over me?"
 *
 * The document editor is drawn into the screen, not into a dialog, and it
 * answers Escape itself. Every dialog answers Escape too, and both see the
 * same keypress — so the editor has to stand aside while one is open, or a
 * single Escape closes the catalog AND sets the editor behind it asking
 * whether to discard the quotation.
 *
 * Asked from the lock's own count rather than a second register of open
 * dialogs, which would be a second truth to keep in step with this one.
 */
describe("whether anything is holding the page", () => {
  const target = () => {
    let v = "";
    return { get: () => v, set: (next: string) => { v = next; } };
  };

  it("is false with nothing open", () => {
    expect(makeScrollLock(target()).anyOpen()).toBe(false);
  });

  it("is true while a dialog holds it", () => {
    const lock = makeScrollLock(target());
    const release = lock();
    expect(lock.anyOpen()).toBe(true);
    release();
    expect(lock.anyOpen()).toBe(false);
  });

  /* The case the gate exists for: a dialog opened from inside a dialog.
     The editor must stay out of the way until BOTH have gone. */
  it("stays true until the last of several lets go", () => {
    const lock = makeScrollLock(target());
    const a = lock();
    const b = lock();
    /* Asserted WITH BOTH OPEN, which is the state a naive "exactly one is
       holding it" would get wrong while passing every other case here. */
    expect(lock.anyOpen(), "two dialogs are open").toBe(true);
    a();
    expect(lock.anyOpen(), "one dialog is still open").toBe(true);
    b();
    expect(lock.anyOpen()).toBe(false);
  });

  /* Releasing twice must not drive the count below what is open — a
     double-invoked effect in strict mode would otherwise let the editor
     start answering Escape while a dialog is still on screen. */
  it("is not fooled by a release called twice", () => {
    const lock = makeScrollLock(target());
    const a = lock();
    const b = lock();
    expect(lock.anyOpen()).toBe(true);
    a(); a();
    expect(lock.anyOpen()).toBe(true);
    b();
    expect(lock.anyOpen()).toBe(false);
  });
});

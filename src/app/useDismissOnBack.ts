import { useEffect, useRef } from "react";

/**
 * Which overlays are open, innermost last.
 *
 * ONE BACK CLOSES ONE THING. Every open overlay has a listener on the same
 * window event, so without this a dialog opened from inside the document
 * editor had both of them answer the same Back — the dialog closed, and the
 * editor underneath closed with it, losing the record somebody was reading.
 * Only the innermost answers; the rest wait their turn.
 */
const stack: symbol[] = [];

/**
 * How many popstates this hook has caused itself.
 *
 * THE BUG THIS EXISTS FOR. Closing a dialog any way other than Back — the
 * ✕, Escape, or the dialog doing its job and closing itself, which is what
 * "Add from catalog" does — leaves the entry it pushed in front of the real
 * history, so the tidy-up below walks it off with history.back(). That
 * fires a popstate, and by then the dialog has already taken itself off the
 * stack, so the overlay UNDERNEATH was the innermost and answered it:
 * picking a product from the catalog closed the quotation editor and lost
 * the draft.
 *
 * A popstate we caused is not somebody pressing Back, so it is swallowed
 * once and not offered to anyone. Counted rather than flagged because two
 * overlays can close in the same tick, and cleared on a timer in case a
 * back() produces no popstate at all — a flag left standing would eat the
 * next real Back.
 *
 * THE TIMER IS DELIBERATELY LONG, and it used to be 200ms. history.back()
 * does not answer synchronously: the browser queues the navigation and the
 * popstate lands on a later task. On a loaded machine that took longer than
 * 200ms, so the swallow had already expired when the pop arrived — and the
 * overlay that had opened in the meantime read somebody else's tidy-up as a
 * Back and closed itself. Caught in CI by the invoice send dialog, which
 * shut on its own with the accountant's typed message still in it.
 *
 * The two ways to be wrong are not equal. Expiring too early closes a
 * dialog nobody asked to close and loses what was typed into it. Expiring
 * too late can only swallow one Back press, in the rare case where a back()
 * produced no popstate at all, and the second press works. So this waits
 * far longer than any queued navigation plausibly takes.
 */
const SELF_POP_WINDOW_MS = 4000;

let selfPops = 0;
const swallowOne = (): void => {
  selfPops += 1;
  window.setTimeout(() => {
    selfPops = Math.max(0, selfPops - 1);
  }, SELF_POP_WINDOW_MS);
};

/**
 * Forget any swallow still waiting. FOR TESTS ONLY.
 *
 * The count is module state and outlives a test, so one test's tidy-up
 * could eat the next test's Back — the failure then lands in a test that
 * has nothing to do with the cause, which is how the bug above stayed
 * hidden. Tests call this between cases instead of waiting out the window.
 */
export const forgetPendingSelfPops = (): void => { selfPops = 0; };

/**
 * Back closes what is open, instead of leaving the screen behind it.
 *
 * A document editor or a customer sheet fills the screen, and on a phone
 * Back is a swipe — the gesture people use to close anything. Without this
 * it closed the CRM instead, losing the record underneath as well as the
 * one on top.
 *
 * THE ENTRY KEEPS THE SAME ADDRESS. What is open is not a place: the URL
 * stays on the screen the record belongs to, so Back from here lands on a
 * history entry for the same screen and the view never changes on the way.
 *
 * AND IT TIDIES UP AFTER ITSELF. Closing with the ✕ leaves the entry we
 * pushed sitting in front of the real history, where Forward would reopen
 * nothing and the next Back would be swallowed. So a close that did not
 * come from Back walks that entry off again.
 *
 * `onDismiss` is the SAME handler the close button uses, deliberately: a
 * sheet that asks about unsaved changes must ask about them whichever way
 * somebody leaves it. Returning false means "I did not close" — the entry
 * is then put back, because what is still open still needs one.
 */
export function useDismissOnBack(open: boolean, onDismiss: () => boolean | void): void {
  /* Held in a ref, not read from the closure: the effect below runs once
     per opening, and a handler captured then would close the record that
     was open at the time rather than the one open now. */
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;

  /* THE TIDY-UP IS DEFERRED, AND THAT IS LOAD-BEARING — twice over.
     React's development mode mounts every effect, tears it down and mounts
     it again, to catch exactly the kind of bug this hook could have. Popped
     synchronously, that teardown removed the entry and the remount's own
     listener then caught the resulting popstate and closed the dialog on
     the spot: every modal in the CRM opened and shut again in the same
     frame. Deferred by a tick, the remount cancels it instead. */
  const pending = useRef<number | null>(null);

  useEffect(() => {
    if (!open || typeof window === "undefined") return;

    if (pending.current !== null) {
      window.clearTimeout(pending.current);
      pending.current = null;
    } else {
      window.history.pushState({ ...(window.history.state ?? {}), crmOverlay: true }, "", window.location.href);
    }

    const token = Symbol("overlay");
    stack.push(token);

    let byBack = false;
    const onPop = () => {
      /* Our own tidy-up, not a Back. Swallowed whoever is listening, and
         before the innermost check, because the overlay that caused it has
         already gone. */
      if (selfPops > 0) {
        selfPops -= 1;
        return;
      }
      /* Not the innermost: somebody else's Back. */
      if (stack[stack.length - 1] !== token) return;
      byBack = true;
      /* A dismiss that REFUSED — a sheet with unsaved changes asking
         whether to discard them — keeps the thing open, so it has to keep
         an entry of its own too. Without this, answering "keep editing"
         left the sheet open with nothing in front of it, and the next Back
         walked off the screen underneath. */
      if (dismiss.current() === false) {
        byBack = false;
        window.history.pushState({ ...(window.history.state ?? {}), crmOverlay: true }, "", window.location.href);
      }
    };
    window.addEventListener("popstate", onPop);

    return () => {
      window.removeEventListener("popstate", onPop);
      const at = stack.lastIndexOf(token);
      if (at >= 0) stack.splice(at, 1);
      if (byBack) return;
      pending.current = window.setTimeout(() => {
        pending.current = null;
        /* Only if the entry on top is still ours. It will not be when the
           dialog closed because the whole SCREEN changed under it — and
           going back there would undo the navigation somebody just made. */
        const state = window.history.state as { crmOverlay?: boolean } | null;
        if (state?.crmOverlay) {
          swallowOne();
          window.history.back();
        }
      }, 0);
    };
  }, [open]);
}

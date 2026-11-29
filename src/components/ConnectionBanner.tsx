import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { getSync, subscribeSync } from "../data/offline";
import { useOnline } from "./useOnline";
import { usePresence } from "./usePresence";

/**
 * "No connection", and then — briefly — "Back online".
 *
 * IT USED TO PROMISE SOMETHING THAT IS NO LONGER TRUE. The words were
 * "anything you add or change is saved on this device and uploads by itself
 * when you're back online". That was accurate when the CRM kept a copy on
 * the device and queued changes; the CRM is online only now, and a banner
 * telling a salesperson their work is safe when it is not is worse than no
 * banner at all. They would carry on typing.
 *
 * So it says what is actually the case: the screen is showing what it last
 * loaded, and nothing can be saved until the connection is back.
 *
 * WHAT IT STILL DELIBERATELY DOES NOT SAY. Coming back online does not mean
 * anything was synchronised. A banner cannot know that has finished, and
 * "everything is up to date" is a claim a salesperson has no way to check
 * and every reason to trust. So it reports the CONNECTION, which is the only
 * thing it actually knows about.
 *
 * Not a toast, on purpose: being offline is a condition, not an event. It
 * lasts, and it should stay on screen for as long as it is true rather than
 * dismissing itself after four seconds while still being the case.
 */
export function ConnectionBanner() {
  const online = useOnline();
  const sync = useSyncExternalStore(subscribeSync, getSync, getSync);
  const since = sync.syncedAt
    ? new Date(sync.syncedAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
    : null;
  /* No queue to report any more: a change that cannot be saved is refused
     at the moment it is made, by the screen that made it. */
  const [restored, setRestored] = useState(false);
  /* Nothing on first paint: somebody who was online all along should never
     see "connection restored" for a connection that never dropped. */
  const wasOffline = useRef(false);

  useEffect(() => {
    if (!online) { wasOffline.current = true; setRestored(false); return; }
    if (!wasOffline.current) return;
    wasOffline.current = false;
    setRestored(true);
    const t = setTimeout(() => setRestored(false), 4000);
    return () => clearTimeout(t);
  }, [online]);

  const show = !online || restored;
  const { mounted, className } = usePresence(show);
  if (!mounted) return null;

  return (
    <div
      className={"page-banner notice " + (online ? "notice-good" : "notice-warn") + className}
      /* A condition, not an interruption: announced when the reader reaches
         a pause rather than cutting across what they are doing. */
      role="status"
      aria-live="polite"
    >
      <span>
        {online ? (
          <><strong>Back online.</strong></>
        ) : (
          <>
            <strong>No connection.</strong> Showing what was loaded{since ? ` at ${since}` : ""}.
            {" "}Nothing can be saved or sent until the connection is back.
          </>
        )}
      </span>
    </div>
  );
}

import { useEffect, useState } from "react";

/**
 * Is this a phone-width screen?
 *
 * 720px, the same number the stylesheets use for every other phone rule, so
 * a component and the CSS beside it can never disagree about what "narrow"
 * means — which is the usual way one of them adapts and the other does not.
 *
 * FOR THE THINGS CSS CANNOT REACH, and only those. Layout belongs in the
 * stylesheet; this is for text that has to be shorter because the space is
 * smaller, and placeholder text is the case in hand: no media query can
 * change a word, so a sentence written for a 400px search box arrives on a
 * 168px one as "Search custo".
 *
 * Starts false on the server and on the first paint, which is the desktop
 * answer, and corrects itself in the effect. A component that renders the
 * long string for one frame loses nothing; one that guessed "narrow" and
 * was wrong would flash a truncated label onto a desktop.
 */
const QUERY = "(max-width: 720px)";

export function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(false);

  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const mql = matchMedia(QUERY);
    const read = () => setNarrow(mql.matches);
    read();
    /* addEventListener on a MediaQueryList is the modern spelling; Safari
       carried only addListener until 14 and still answers to it. */
    if (typeof mql.addEventListener === "function") {
      mql.addEventListener("change", read);
      return () => mql.removeEventListener("change", read);
    }
    mql.addListener(read);
    return () => mql.removeListener(read);
  }, []);

  return narrow;
}

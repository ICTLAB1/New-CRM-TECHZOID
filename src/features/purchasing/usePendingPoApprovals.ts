import { useEffect, useState } from "react";
import { pendingPoApprovalCount } from "../../data/poApproval";

/**
 * How many purchase orders are waiting, for the badge beside "Approvals".
 *
 * ZERO FOR ANYBODY WHO MAY NOT SEE THEM, without asking who they are: the
 * count comes from a select the database refuses for a salesperson, so it
 * comes back empty and the badge does not appear. There is no role check
 * in this file and there does not need to be one.
 *
 * A badge is for work that is waiting, which this is: every pending
 * request is an order somebody cannot send to a supplier until a director
 * has authorised it.
 *
 * THIS COUNTED DISCOUNT REQUESTS until those were removed — the queue it
 * counted no longer exists, and a badge is only useful when the screen it
 * points at has something on it.
 *
 * Refetched when the person navigates, which in this CRM is how often
 * anything else refreshes too. No polling: a queue that moves three times
 * a day does not need a timer, and a timer on every open tab is a query
 * per user per interval for ever.
 */
export function usePendingPoApprovals(company: string | null | undefined, view: string): number {
  const [count, setCount] = useState(0);

  useEffect(() => {
    let alive = true;
    if (!company) {
      setCount(0);
      return;
    }
    void pendingPoApprovalCount(company).then(
      (n) => { if (alive) setCount(n); },
      /* A badge is a courtesy. A count that cannot be read must not put
         an error in front of somebody who was navigating somewhere else. */
      () => { if (alive) setCount(0); },
    );
    return () => {
      alive = false;
    };
  }, [company, view]);

  return count;
}

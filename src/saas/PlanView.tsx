import { useEffect, useState } from "react";
import { getToken } from "../data/backend";
import { PlanScreen } from "./PlanScreen";
import { fetchWorkspaceInfo, type WorkspaceInfo } from "./workspace";

/** "Your plan", with seat numbers (needs the signed-in token) and the
 *  feature somebody clicked on in the menu, if any. */
export function PlanView({ isAdmin, focus }: { isAdmin: boolean; focus?: string }) {
  const [info, setInfo] = useState<WorkspaceInfo | null>(null);
  const [want] = useState(() => {
    if (focus) return focus;
    try { const f = sessionStorage.getItem("plan.focus") ?? ""; sessionStorage.removeItem("plan.focus"); return f; } catch { return ""; }
  });
  useEffect(() => {
    let live = true;
    void (async () => {
      let token: string | null = null;
      try { token = (await getToken()()) ?? null; } catch { token = null; }
      const i = await fetchWorkspaceInfo(token, true);
      if (live) setInfo(i);
    })();
    return () => { live = false; };
  }, []);
  return <PlanScreen info={info} focus={want || undefined} isAdmin={isAdmin} />;
}

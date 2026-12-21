import { useCallback, useEffect, useState } from "react";
import { ToastProvider } from "../components/Toast";
import { Button } from "../components/primitives";
import { Workbench } from "./Workbench";
import { SignIn, NoProfile } from "./SignIn";
import { COMPANY_LOCKUP_PATH } from "./brand";
import { PRODUCT_NAME } from "../domain/edition";
import { useWorkspaceInfo } from "../saas/workspace";
import { LockedScreen } from "../saas/LicenceBanner";
import { WorkspaceNotices } from "../saas/WorkspaceNotices";
import { SupportCenter } from "../saas/SupportCenter";
import { PublicLeadForm } from "../features/leads/PublicLeadForm";
import { CustomerPortal } from "../features/portal/CustomerPortal";
import { TenantOnboarding } from "../features/portal/TenantOnboarding";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { readLeadRef } from "../domain/leads/link";
import { isOnboardingUrl, isPortalUrl } from "../domain/portal/token";
import { useWorkspace, type WorkspaceData } from "../data/useWorkspace";
import { isConfigured, lastAuthFailure, loadProfile, onSessionChange, signOut, type SignedInUser } from "../data/session";
import { CHALLANS, CUSTOMERS, ORDERS, INVOICES, PROFORMAS, PURCHASE_ORDERS, QUOTATIONS, SETTINGS, SUBSCRIPTIONS, USERS } from "./demoData";
import type { TeamMember } from "../features/team/TeamScreen";
import type { Session } from "@supabase/supabase-js";
import { useCompanies } from "../data/useCompanies";
import { CompanySwitcher } from "../features/companies/CompanySwitcher";
import { useAutoUpdate } from "./useAutoUpdate";
import { TopProgress, WorkspaceSkeleton } from "../components/Loading";

/**
 * Which mode the app is in.
 *
 * With Supabase configured it signs in and works on the real workspace. With
 * it unconfigured — a preview build, a screenshot run, someone opening the
 * repo to look — it runs the same screens on fixtures, and says so at the top
 * of every page. There is deliberately no middle state where it looks live
 * and isn't.
 */

export function App() {
  /* ?portal=<token> is the customer's own view of their documents. Checked
     first, and before the registration link, for the same reason that one is
     checked before the sign-in screen: somebody arriving with a link must
     never be asked to sign in to something they have no account for.

     Both public routes are decided here, in front of everything else, so
     there is exactly one place to look for "what can a stranger reach".

     Routed on the PRESENCE of ?portal=, not on the token being well-formed:
     a link a mail client wrapped and broke must reach a page that says "ask
     for a fresh one", not the sign-in screen. */
  /* /f/<token> is the form asking a customer for what Microsoft needs in
     order to create their tenant. Checked alongside the documents link and
     for the same reasons: a stranger with a link must never meet a sign-in
     screen, and both public routes are decided here so there is one place
     to look for "what can a stranger reach". */
  if (isOnboardingUrl(window.location)) {
    return (
      <ToastProvider>
        <ErrorBoundary where="this form">
          <TenantOnboarding />
        </ErrorBoundary>
      </ToastProvider>
    );
  }

  if (isPortalUrl(window.location)) {
    return (
      <ToastProvider>
        <ErrorBoundary where="your documents">
          <CustomerPortal />
        </ErrorBoundary>
      </ToastProvider>
    );
  }

  /* /r/<code> — and the ?lead=<uuid> links already shared — are the public
     registration form: no sign-in, no shell, nothing of the CRM around it.
     Checked before anything else so a customer with the link never sees a
     sign-in screen. */
  const leadRef = readLeadRef(window.location);
  if (leadRef) {
    return (
      <ToastProvider>
        <ErrorBoundary where="the registration form">
          <PublicLeadForm refId={leadRef} />
        </ErrorBoundary>
      </ToastProvider>
    );
  }

  return (
    <ToastProvider>
      {/* Inside the toast provider, so a screen that crashed can still say
          something, and so the boundary catches the app rather than the
          provider that reports on it. */}
      <ErrorBoundary where="the CRM">
        {isConfigured() ? <LiveApp /> : <DemoApp />}
      </ErrorBoundary>
    </ToastProvider>
  );
}

/* ── live ──────────────────────────────────────────────────────────── */

type AuthState =
  | { status: "checking" }
  | { status: "signed-out" }
  | { status: "no-profile"; email: string; reason: string }
  | { status: "signed-in"; user: SignedInUser };

function LiveApp() {
  const [auth, setAuth] = useState<AuthState>({ status: "checking" });

  const resolve = useCallback(async (session: Session | null) => {
    if (!session) {
      setAuth({ status: "signed-out" });
      return;
    }
    const user = await loadProfile(session);
    setAuth(user
      ? { status: "signed-in", user }
      : { status: "no-profile", email: session.user.email ?? "your account", reason: lastAuthFailure() });
  }, []);

  useEffect(() => {
    /* onAuthStateChange fires immediately with the stored session, so this
       one subscription covers both the first load and every change after. */
    const unsubscribe = onSessionChange((session) => void resolve(session));
    return unsubscribe;
  }, [resolve]);

  if (auth.status === "checking") return <Splash message="Signing you in…" />;
  if (auth.status === "signed-out") return <SignIn />;
  if (auth.status === "no-profile") {
    return <NoProfile email={auth.email} reason={auth.reason} onSignOut={() => void signOut()} />;
  }
  return <LicenceGate><LiveWorkbench user={auth.user} /></LicenceGate>;
}

/**
 * The subscription edition's gate: a workspace whose subscription has ended,
 * been paused or not yet started shows why, instead of a CRM that would
 * refuse every request. In TechZoid's own edition `info` is always null and
 * this renders its children untouched.
 */
function LicenceGate({ children }: { children: React.ReactNode }) {
  const info = useWorkspaceInfo();
  if (info && ["locked", "suspended", "pending"].includes(info.status)) {
    return (
      <>
        <LockedScreen
          info={info}
          action={<Button tone="quiet" onClick={() => void signOut()}>Sign out</Button>}
        />
        <SupportCenter screen="Subscription ended" />
      </>
    );
  }
  return <>{children}<SupportCenter /></>;
}

function LiveWorkbench({ user }: { user: SignedInUser }) {
  const update = useAutoUpdate();
  /* Which company, THEN the workspace. Every query the store makes is
     narrowed to the active company, so loading the other way round fetches
     one company's records only to discard them — and for somebody who
     belongs to two, briefly shows both mixed together. */
  const companies = useCompanies(true);
  const ws = useWorkspace(companies.ready, user.id);
  const licence = useWorkspaceInfo();

  /* Switching company changes what every screen behind it is showing, so the
     workspace is refetched rather than filtered in place: the records for
     the other company were never loaded. */
  const switchCompany = (id: string) => {
    if (id === companies.activeId) return;
    companies.switchTo(id);
    void ws.reload();
  };

  if (!companies.ready || ws.state === "loading") return <WorkspaceSkeleton />;
  if (ws.state === "failed") {
    return (
      <Splash
        message={ws.error ?? "Something went wrong."}
        action={<Button tone="primary" onClick={() => void ws.reload()}>Try again</Button>}
      />
    );
  }

  /* ZoidFlow Support's hidden account never appears in a customer's team. */
  const team: TeamMember[] = ws.profiles.filter((p) => (p.email ?? "").toLowerCase() !== "support@zoidflow.support").map((p) => ({
    id: p.id, name: p.name, email: p.email, role: p.role, designation: p.designation,
  }));

  return (
    <>
    <TopProgress active={ws.saving} />
    <Workbench
      data={ws.data}
      settings={ws.settings}
      team={team.length ? team : [{ id: user.id, name: user.name, email: user.email, role: user.role, designation: user.designation }]}
      user={user}
      onChange={ws.update}
      onSettingsChange={ws.updateSettings}
      onSettingsNote={ws.noteSettings}
      onTeamChange={(next) => ws.setProfiles(next.map((m) => ({ ...m, email: m.email ?? "" })))}
      onRestore={(backup) => restore(backup, ws.data, ws.update, ws.settings, ws.updateSettings)}
      onSignOut={() => void signOut()}
      events={ws.events}
      onEventsSeen={ws.clearEvents}
      companies={companies.companies}
      activeCompanyId={companies.activeId}
      onCompaniesChanged={() => void companies.refresh()}
      companyPicker={
        <CompanySwitcher
          companies={companies.companies}
          activeId={companies.activeId}
          onSwitch={switchCompany}
          onAdded={() => void companies.refresh()}
        />
      }
      banner={ws.saveError ? (
        <div className="page-banner notice notice-bad">
          <span>{ws.saveError}</span>
          <Button size="sm" tone="quiet" onClick={ws.dismissSaveError}>Dismiss</Button>
        </div>
      ) : update.ready ? (
        /* A FAILED SAVE COMES FIRST. Both can be true at once, and one of
           them is about work that has just been lost; a new version can
           wait the few seconds it takes to read the other.

           NO DISMISS. The CRM reloads itself at the next quiet moment
           anyway, so dismissing would hide the notice without stopping
           what it announces — which is worse than not offering it. */
        <div className="page-banner notice notice-good">
          <span>A new version of the CRM is ready. It will load itself when you pause, or take it now.</span>
          <Button size="sm" tone="primary" onClick={update.apply}>Reload now</Button>
        </div>
      ) : <WorkspaceNotices info={licence} />}
    />
    </>
  );
}

/* ── demo ──────────────────────────────────────────────────────────── */

function DemoApp() {
  const [data, setData] = useState<WorkspaceData>({
    customers: CUSTOMERS,
    quotations: QUOTATIONS,
    proformas: PROFORMAS,
    purchaseOrders: PURCHASE_ORDERS,
    invoices: INVOICES,
    orders: ORDERS,
    challans: CHALLANS,
    subscriptions: SUBSCRIPTIONS,
  });
  const [settings, setSettings] = useState<Record<string, unknown>>(SETTINGS);
  const [team, setTeam] = useState<TeamMember[]>(USERS);

  const update = <K extends keyof WorkspaceData>(key: K, next: WorkspaceData[K]) =>
    setData((cur) => ({ ...cur, [key]: next }));

  return (
    <Workbench
      data={data}
      settings={settings}
      team={team}
      user={team[0] ?? USERS[0]!}
      onChange={update}
      onSettingsChange={setSettings}
      onSettingsNote={setSettings}
      onTeamChange={setTeam}
      onRestore={(backup) => restore(backup, data, update, settings, setSettings)}
      banner={
        <div className="page-banner notice">
          <span>
            <strong>Preview.</strong> Sample records, and nothing behind them — no database, no email, no
            documents leaving this browser. Every screen is the real one.
          </span>
        </div>
      }
    />
  );
}

/* ── shared ────────────────────────────────────────────────────────── */

/**
 * Apply a backup file.
 *
 * One list at a time, each guarded: a backup written by an older version is
 * missing some of them, and a missing list must leave what is there alone
 * rather than emptying it.
 */
function restore(
  backup: Record<string, unknown>,
  data: WorkspaceData,
  update: <K extends keyof WorkspaceData>(key: K, next: WorkspaceData[K]) => void,
  settings: Record<string, unknown>,
  updateSettings: (next: Record<string, unknown>) => void,
): void {
  for (const key of Object.keys(data) as (keyof WorkspaceData)[]) {
    const list = backup[key];
    if (Array.isArray(list)) update(key, list as WorkspaceData[typeof key]);
  }
  if (backup["settings"] && typeof backup["settings"] === "object") {
    updateSettings({ ...settings, ...(backup["settings"] as Record<string, unknown>) });
  }
}

/**
 * Loading, and the screens that say why loading failed.
 *
 * IT WEARS THE SIGN-IN CARD, because it is the same moment: nothing has
 * loaded and the only thing on screen is one sentence about why. It used
 * to set its own lockup — an orange tile reading "TZ" beside the word
 * TechZoid, drawn in CSS. That was a letter mark this code invented, and
 * the company has one logo. It shows that instead.
 */
function Splash({ message, action }: { message: string; action?: React.ReactNode }) {
  return (
    <main className="splash">
      <div className="signin-card">
        <div className="signin-card-logo">
          <img src={COMPANY_LOCKUP_PATH} alt={PRODUCT_NAME} />
        </div>
        <div className="stack">
          <p style={{ margin: 0 }}>{message}</p>
          {/* An indeterminate bar while there is nothing to act on. Once
              there is an action the wait has ended — showing both would
              say "still working" over a button asking you to retry. */}
          {action ? action : <div className="loading-bar" aria-hidden />}
        </div>
      </div>
    </main>
  );
}

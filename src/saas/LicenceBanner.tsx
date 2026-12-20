import type { ReactNode } from "react";
import type { WorkspaceInfo } from "./workspace";

/**
 * The subscription, as the customer's staff see it.
 *
 * Quiet while all is well. Thirty days before the end: an amber note.
 * After the end: red, with how long until the CRM goes read-only, then
 * how long until it locks. Never a surprise.
 */

const fmt = (iso: string | null) =>
  iso ? new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "";

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function licenceMessage(info: WorkspaceInfo): { tone: "warn" | "bad"; text: string } | null {
  const contact = info.support ? ` Contact ${info.support} to renew.` : " Ask your admin to renew.";
  switch (info.status) {
    case "trial":
      return { tone: "warn", text: `Free trial — ${plural(info.daysLeft, "day")} left (until ${fmt(info.endsOn)}).${contact}` };
    case "active":
      return info.expiringSoon
        ? { tone: "warn", text: `Your CRM subscription renews on ${fmt(info.endsOn)} — ${plural(info.daysLeft, "day")} left.${contact}` }
        : null;
    case "grace":
      return { tone: "bad", text: `Your CRM subscription ended on ${fmt(info.endsOn)}. Everything still works for ${plural(info.graceDaysLeft ?? 0, "more day")}, then the CRM becomes read-only.${contact}` };
    case "readonly":
      return { tone: "bad", text: `Your CRM subscription has ended, so the CRM is read-only: you can view and export records but not save changes. It locks in ${plural(info.lockInDays ?? 0, "day")}.${contact}` };
    default:
      return null;
  }
}

export function LicenceBanner({ info }: { info: WorkspaceInfo | null }) {
  if (!info) return null;
  const m = licenceMessage(info);
  if (!m) return null;
  return (
    <div className={`page-banner notice notice-${m.tone}`} role="status">
      <span>{m.text}</span>
    </div>
  );
}

/** Shown instead of the CRM when the workspace is locked, suspended or not started. */
export function LockedScreen({ info, action }: { info: WorkspaceInfo; action?: ReactNode }) {
  const title = info.status === "suspended" ? "This workspace is paused"
    : info.status === "pending" ? "Your subscription starts soon"
    : "Your CRM subscription has ended";
  return (
    <main className="splash">
      <div className="signin-card">
        <div className="stack">
          <h2 className="signin-title" style={{ marginBottom: 0 }}>{title}</h2>
          <p style={{ margin: 0 }}>
            {info.status === "suspended"
              ? `${info.companyName}'s CRM has been paused by your provider.`
              : info.status === "pending"
                ? "Your CRM will open on the day your subscription begins."
                : `${info.companyName}'s subscription ended on ${fmt(info.endsOn)}. All of your records are kept safely — renewing opens the CRM exactly as you left it.`}
          </p>
          {info.support ? <p className="field-hint" style={{ margin: 0 }}>Contact {info.support}</p> : null}
          {action}
        </div>
      </div>
    </main>
  );
}

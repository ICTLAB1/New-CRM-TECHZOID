import { useMemo, useState } from "react";
import { PageHead } from "../app/AppShell";
import { Button } from "../components/primitives";
import { useToast } from "../components/Toast";
import { getToken } from "../data/backend";
import { PITCH, cheapestWith, includes, upgradesFrom } from "./plan";
import type { PlanOffer, WorkspaceInfo } from "./workspace";
import "./plan.css";

/**
 * "Your plan" — what the customer has, what they could have, and a button
 * to ask for it. Upgrade requests arrive in the Licence Console as a
 * support ticket (category billing), so they are answered by a person.
 */

const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
const date = (iso: string | null | undefined) =>
  iso ? new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—";

async function requestUpgrade(plan: PlanOffer, info: WorkspaceInfo, screen: string) {
  const token = await getToken()();
  const users = info.seats?.limit ?? 0;
  const r = await fetch("/api/support/create", {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({
      subject: `Upgrade request: ${plan.name} plan`,
      body: `We'd like to upgrade from ${info.planName ?? info.plan ?? "our current plan"} to ${plan.name}`
        + `${users ? ` for our ${users} users` : ""}. Please send us a quote.`,
      category: "billing",
      priority: "high",
      context: { screen: `Your plan${screen ? ` → ${screen}` : ""}`, upgradeTo: plan.code },
    }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j as { error?: string }).error || "Couldn't send the request just now.");
}

export function PlanScreen({ info, focus, isAdmin }: { info: WorkspaceInfo | null; focus?: string; isAdmin: boolean }) {
  const toast = useToast();
  const [sent, setSent] = useState<string>("");
  const [busy, setBusy] = useState<string>("");

  const data = useMemo(() => {
    if (!info?.catalog) return null;
    const modules = info.catalog.modules;
    const have = modules.filter((m) => includes(info.modules, m.key));
    const missing = modules.filter((m) => !includes(info.modules, m.key));
    const plans = [...(info.plans ?? [])].sort((a, b) => a.price - b.price);
    return { modules, have, missing, plans, ups: upgradesFrom(info) };
  }, [info]);

  if (!info || !data) {
    return <main className="page"><PageHead title="Your plan" sub="Loading…" /></main>;
  }
  const { have, missing, plans, ups } = data;
  const best = ups[ups.length - 1] ?? null;
  const next = ups[0] ?? null;
  const focused = focus ? missing.find((m) => m.key === focus || m.nav.includes(focus)) : undefined;

  const ask = async (plan: PlanOffer) => {
    setBusy(plan.code);
    try {
      await requestUpgrade(plan, info, focused?.label ?? "");
      setSent(plan.code);
      toast(`Upgrade request for ${plan.name} sent — our team will contact you shortly.`, "good");
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "bad");
    }
    setBusy("");
  };
  const askButton = (plan: PlanOffer, tone: "primary" | "default" = "primary") =>
    sent === plan.code ? (
      <span className="plan-sent">✓ Request sent</span>
    ) : isAdmin ? (
      <Button tone={tone} loading={busy === plan.code} onClick={() => void ask(plan)}>
        Upgrade to {plan.name}
      </Button>
    ) : (
      <span className="plan-hint">Ask your Admin to upgrade</span>
    );

  return (
    <main className="page plan-page">
      <PageHead title="Your plan" sub="What's included for your team, and what more you can unlock." />

      {focused ? (
        <section className="plan-focus">
          <div className="plan-lock" aria-hidden>🔒</div>
          <div>
            <h3>{focused.label} isn't in your plan yet</h3>
            <p>{PITCH[focused.key] ?? focused.description}</p>
            <p className="plan-muted">{focused.description}</p>
          </div>
          {(() => { const p = cheapestWith(plans, focused.key); return p ? askButton(p) : null; })()}
        </section>
      ) : null}

      <section className="plan-hero">
        <div>
          <div className="plan-eyebrow">Current plan</div>
          <h2>{info.planName ?? info.plan ?? "—"}</h2>
          <div className="plan-meta">
            {info.seats ? <span>{info.seats.used} of {info.seats.limit} users</span> : null}
            <span>{info.status === "trial" ? "Trial ends" : "Renews"} {date(info.endsOn)}</span>
            <span>{have.length + 1} of {data.modules.length + 1} feature groups</span>
          </div>
          <div className="plan-bar"><i style={{ width: `${Math.round(((have.length + 1) / (data.modules.length + 1)) * 100)}%` }} /></div>
        </div>
        {best ? (
          <div className="plan-hero-cta">
            <div className="plan-eyebrow">Get everything with {best.name}</div>
            <div className="plan-price">{inr(best.price)}<small>/user/month</small></div>
            {askButton(best)}
          </div>
        ) : (
          <div className="plan-hero-cta"><div className="plan-eyebrow">You have everything</div><div className="plan-price">🎉</div></div>
        )}
      </section>

      {missing.length ? (
        <>
          <h3 className="plan-h">Unlock more for your team</h3>
          <div className="plan-grid">
            {missing.map((m) => {
              const p = cheapestWith(plans, m.key);
              return (
                <article key={m.key} className={"plan-card locked" + (focused?.key === m.key ? " focus" : "")}>
                  <div className="plan-card-top"><span className="plan-lock-sm">🔒</span>{p ? <span className="plan-tag">{p.name}</span> : null}</div>
                  <h4>{m.label}</h4>
                  <p className="plan-pitch">{PITCH[m.key] ?? m.description}</p>
                  <p className="plan-muted">{m.description}</p>
                </article>
              );
            })}
          </div>
          {next ? (
            <div className="plan-strip">
              <span>Upgrade to <b>{next.name}</b> from {inr(next.price)}/user/month{next.threeYearDiscount ? ` — save ${next.threeYearDiscount}% on a 3-year plan` : ""}.</span>
              {askButton(next)}
            </div>
          ) : null}
        </>
      ) : null}

      <h3 className="plan-h">Included in your plan</h3>
      <div className="plan-grid">
        {info.catalog!.core.map((c) => (
          <article key={c.label} className="plan-card"><div className="plan-tick">✓</div><h4>{c.label}</h4><p className="plan-muted">{c.description}</p></article>
        ))}
        {have.map((m) => (
          <article key={m.key} className="plan-card"><div className="plan-tick">✓</div><h4>{m.label}</h4><p className="plan-muted">{m.description}</p></article>
        ))}
      </div>

      {plans.length ? (
        <>
          <h3 className="plan-h">Compare plans</h3>
          <div className="plan-compare">
            <table>
              <thead>
                <tr>
                  <th />
                  {plans.map((p) => (
                    <th key={p.code} className={p.code === info.plan ? "cur" : ""}>
                      <div className="plan-col-name">{p.name}{p.code === info.plan ? <em>Your plan</em> : null}</div>
                      <div className="plan-col-price">{inr(p.price)}<small>/user/mo</small></div>
                      <div className="plan-col-desc">{p.description}</div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr><td>Core CRM — customers, pipeline, quotations, invoices, tasks, catalog, team</td>{plans.map((p) => <td key={p.code} className="yes">✓</td>)}</tr>
                {data.modules.map((m) => (
                  <tr key={m.key}>
                    <td>{m.label}</td>
                    {plans.map((p) => <td key={p.code} className={includes(p.modules, m.key) ? "yes" : "no"}>{includes(p.modules, m.key) ? "✓" : "—"}</td>)}
                  </tr>
                ))}
                <tr><td>Support</td>{plans.map((p) => <td key={p.code} className="small">{p.features.join(" · ") || "Email support"}</td>)}</tr>
                <tr><td>Minimum users</td>{plans.map((p) => <td key={p.code}>{p.minUsers}</td>)}</tr>
                <tr>
                  <td />
                  {plans.map((p) => (
                    <td key={p.code}>
                      {p.code === info.plan ? <span className="plan-hint">Current plan</span>
                        : ups.some((u) => u.code === p.code) ? askButton(p, "default") : null}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </main>
  );
}

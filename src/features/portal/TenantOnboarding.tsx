import { useEffect, useMemo, useState } from "react";
import { Button, Field, Input, Select, Textarea } from "../../components/primitives";
import { readOnboardingToken } from "../../domain/portal/token";
import { fnPath } from "../../data/functions";
import { STATE_NAMES } from "../../domain/geo/states";
import { COUNTRIES } from "../../domain/geo/countries";
import {
  groupsFor, missingFields, type OnboardingAnswers, type OnboardingField,
} from "../../domain/onboarding/tenantFields";
import {
  ONMICROSOFT_SUFFIX, choicesProblem, normalisePrefix, prefixProblem, suggestPrefixes,
} from "../../domain/onboarding/domainName";

/**
 * The form a customer fills in so we can create their Microsoft tenant.
 *
 * ── WHO IS LOOKING AT THIS ───────────────────────────────────────────
 *
 * Somebody who does not work here, was not expecting it, and is being
 * asked by a link in an email for their GST number and a director's
 * name. Possibly a purchase clerk the link was forwarded to. They have
 * no account, no password and no reason to trust the page beyond the
 * letterhead at the top of it.
 *
 * Everything below follows from that:
 *
 *   · THE REASON IS SHOWN, not hidden behind a tooltip. Each group
 *     carries a sentence saying what it is for and what goes wrong
 *     without it; the sentences live with the field definitions so a
 *     redesign cannot quietly drop them. A form that asks for a tax
 *     registration number and explains nothing gets abandoned, or
 *     filled in with whatever makes it go away.
 *
 *   · WHAT WE ALREADY KNOW IS FILLED IN, so they are correcting rather
 *     than typing. Only what they themselves gave us.
 *
 *   · THE FIRST QUESTION IS WHICH CASE THIS IS. Asking a company that
 *     has run Microsoft 365 for years to choose a new domain name is how
 *     they end up with a second tenant and their licences on the wrong
 *     one.
 *
 *   · NOTHING IS LOST. Everything is one page, not a wizard across three
 *     screens with state in between; what is missing is listed at the
 *     bottom rather than blocking each step.
 */

interface Loaded {
  valid: boolean;
  known?: Record<string, string>;
  company?: { name?: string; email?: string; phone?: string };
  answeredAt?: string | null;
}

export function TenantOnboarding() {
  const token = readOnboardingToken(window.location);
  const [state, setState] = useState<"loading" | "ready" | "bad" | "sent">("loading");
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [hasTenant, setHasTenant] = useState<boolean | null>(null);
  /** They answered before and have asked to go through it again. */
  const [again, setAgain] = useState(false);
  const [answers, setAnswers] = useState<OnboardingAnswers>({});
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!token) { setState("bad"); return; }
    let live = true;
    (async () => {
      try {
        const resp = await fetch(`${fnPath("portal-onboarding")}?t=${encodeURIComponent(token)}`);
        const body = (await resp.json()) as Loaded;
        if (!live) return;
        if (!body?.valid) { setState("bad"); return; }
        setLoaded(body);
        setAnswers({ ...(body.known ?? {}) });
        setState("ready");
      } catch {
        if (live) setState("bad");
      }
    })();
    return () => { live = false; };
  }, [token]);

  const set = (name: string) => (value: string) =>
    setAnswers((cur) => ({ ...cur, [name]: value }));

  /* Offered, never filled in. This name is permanent and ends up in every
     one of their users' sign-in addresses; somebody who glanced at a
     pre-filled box and pressed Send has not chosen it. */
  const suggestions = useMemo(
    () => suggestPrefixes(String(answers.companyName ?? loaded?.known?.companyName ?? "")),
    [answers.companyName, loaded?.known?.companyName],
  );

  if (state === "loading") return <Shell><p className="muted">One moment…</p></Shell>;

  if (state === "bad") {
    return (
      <Shell>
        <h1>This link isn't working</h1>
        <p>
          It may have expired, or been withdrawn, or the email may have broken it
          across two lines. Please reply to the message it came in and ask for a
          fresh one — nothing you have done is wrong.
        </p>
      </Shell>
    );
  }

  if (state === "sent") {
    return (
      <Shell company={loaded?.company}>
        <h1>Thank you — that's everything we need</h1>
        <p>
          We will create your Microsoft tenant and email the sign-in details to
          the business address you gave us. If anything needs checking we will
          call you on the number you entered.
        </p>
        <p className="muted">
          Noticed a mistake? Open this link again and send it a second time —
          we will use the later one.
        </p>
      </Shell>
    );
  }

  if (loaded?.answeredAt && !again && hasTenant === null) {
    return (
      <Shell company={loaded?.company}>
        <h1>You have already filled this in</h1>
        <p>
          We received your details on{" "}
          {new Date(loaded.answeredAt).toLocaleDateString("en-IN", {
            day: "numeric", month: "long", year: "numeric",
          })}
          , and we are getting on with it.
        </p>
        <p>
          If something has changed, or you spotted a mistake, you can fill it in
          again and we will use the later one.
        </p>
        {/* BACK TO THE QUESTION, not into one of its two answers. Somebody
            correcting a mistake may be correcting THAT one — and forcing
            them down the "create a new tenant" path is how a company that
            already has Microsoft 365 ends up with a second tenant and
            their licences on the wrong one. */}
        <Button tone="default" onClick={() => setAgain(true)}>Fill it in again</Button>
      </Shell>
    );
  }

  /* The question that decides the rest of the form. */
  if (hasTenant === null) {
    return (
      <Shell company={loaded?.company}>
        <h1>Before we create your Microsoft 365 tenant</h1>
        <p>
          We need a few details that Microsoft asks for. It takes about three
          minutes, and we have filled in what we already have.
        </p>
        <p><strong>First — does your company already use Microsoft 365?</strong></p>
        <p className="muted">
          This matters more than it looks. If you already have a tenant, we add
          the licences you ordered to it so they sit alongside your existing
          users. Creating a second one by mistake is expensive to undo:
          licences bought against the wrong tenant cannot simply be moved.
        </p>
        <div className="row-tight" style={{ gap: 10, flexWrap: "wrap" }}>
          <Button tone="primary" onClick={() => setHasTenant(false)}>
            No — please create one for us
          </Button>
          <Button tone="default" onClick={() => setHasTenant(true)}>
            Yes — we already have one
          </Button>
        </div>
      </Shell>
    );
  }

  const groups = groupsFor(hasTenant);
  const missing = missingFields(answers, hasTenant);

  /* A BLANK CHOICE IS ALREADY IN `missing`, by the label the customer
     saw, so it is not repeated here — "First choice" followed by "First
     choice: Please enter a name" reads like two faults and makes the list
     look longer than the work actually left. Only what was typed and is
     wrong is reported here. */
  const typedDomains = (["domain1", "domain2", "domain3"] as const)
    .map((slot) => [slot, String(answers[slot] ?? "").trim()] as const)
    .filter(([, value]) => value);

  const LABELS: Record<string, string> = {
    domain1: "First choice", domain2: "Second choice", domain3: "Third choice",
  };

  const domainIssues = hasTenant ? [] : [
    ...typedDomains
      .map(([slot, value]) => {
        const problem = prefixProblem(value);
        return problem ? `${LABELS[slot]}: ${problem}` : "";
      }),
    /* Only once at least two have been offered — before that, "give at
       least two different names" is the same complaint as the blank
       field above it. */
    typedDomains.length >= 2
      ? choicesProblem(typedDomains.map(([, value]) => value)) ?? ""
      : "",
  ].filter(Boolean);

  const blocked = missing.length > 0 || domainIssues.length > 0;

  const submit = async () => {
    setSending(true);
    setError("");
    try {
      /* The domain choices are sent as the prefix we would actually ask
         Microsoft for, not as whatever was typed — somebody who pasted
         "acme.onmicrosoft.com" meant "acme". */
      const payload: OnboardingAnswers = { ...answers };
      for (const key of ["domain1", "domain2", "domain3"]) {
        if (payload[key]) payload[key] = normalisePrefix(String(payload[key]));
      }
      const resp = await fetch(fnPath("portal-onboarding"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          path: hasTenant ? "existing" : "new",
          answers: payload,
        }),
      });
      const result = await resp.json().catch(() => ({}));
      if (!resp.ok || !result?.ok) {
        throw new Error(String(result?.error ?? "That didn't send."));
      }
      setState("sent");
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't send. Please try again.");
    } finally {
      setSending(false);
    }
  };

  return (
    <Shell company={loaded?.company} wide>
      <h1>A few details for your Microsoft 365 tenant</h1>
      <p className="muted">
        Everything here is asked for by Microsoft when a tenant is created. We
        have filled in what we already have — please correct anything that is
        out of date.
      </p>

      {groups.map((group) => (
        <section key={group.id} className="onboarding-group">
          <h2>{group.title}</h2>
          {/* THE REASON, in plain sight. */}
          <p className="onboarding-why">{group.why}</p>

          <div className="grid grid-2">
            {group.fields.map((field) => (
              <FieldInput
                key={field.name}
                field={field}
                value={String(answers[field.name] ?? "")}
                onChange={set(field.name)}
              />
            ))}
          </div>

          {group.id === "domain" ? (
            <DomainHelp
              suggestions={suggestions}
              answers={answers}
              onPick={(slot, value) => set(slot)(value)}
            />
          ) : null}
        </section>
      ))}

      <section className="onboarding-group">
        <Field label="Anything else we should know" hint="Optional.">
          <Textarea
            rows={3}
            value={String(answers.notes ?? "")}
            onChange={(e) => set("notes")(e.target.value)}
          />
        </Field>
      </section>

      {blocked ? (
        <div className="onboarding-missing">
          <strong>Still needed before you can send this:</strong>
          <ul>
            {missing.map((m) => <li key={m}>{m}</li>)}
            {domainIssues.map((m) => <li key={m}>{m}</li>)}
          </ul>
        </div>
      ) : null}

      {error ? <p className="onboarding-error">{error}</p> : null}

      <div className="row-tight" style={{ gap: 10, marginTop: 16 }}>
        <Button tone="primary" size="lg" disabled={blocked} loading={sending} onClick={() => void submit()}>
          Send these details
        </Button>
        <span className="muted">
          {blocked ? "A few things are still missing." : "We will come back to you if anything needs checking."}
        </span>
      </div>
    </Shell>
  );
}

function FieldInput({ field, value, onChange }: {
  field: OnboardingField;
  value: string;
  onChange: (v: string) => void;
}) {
  const label = field.required ? `${field.label} *` : field.label;

  if (field.kind === "select") {
    const options: readonly string[] = field.name === "state" ? STATE_NAMES
      : field.name === "country" ? COUNTRIES
      : field.options ?? [];
    return (
      <Field label={label} hint={field.hint}>
        <Select value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">Please choose…</option>
          {options.map((o) => <option key={o}>{o}</option>)}
        </Select>
      </Field>
    );
  }

  /* FieldKind has always allowed "textarea" and nothing rendered one, so
     a long answer fell through to a single-line Input and the customer
     typed a paragraph into a box showing eight words of it. */
  if (field.kind === "textarea") {
    return (
      <Field label={label} hint={field.hint}>
        <Textarea
          rows={3}
          value={value}
          placeholder={field.placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
      </Field>
    );
  }

  return (
    <Field label={label} hint={field.hint}>
      <Input
        type={field.kind === "email" ? "email" : field.kind === "tel" ? "tel" : "text"}
        inputMode={field.kind === "tel" ? "tel" : undefined}
        value={value}
        placeholder={field.placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  );
}

/**
 * What the three names will actually look like, and three to start from.
 *
 * SHOWING THE FULL DOMAIN AS THEY TYPE is the whole of this component's
 * job. "acme" and "acme.onmicrosoft.com" are the same thing, but only one
 * of them reads like the address their staff will be signing in with, and
 * somebody who can see it is far likelier to think about it for the extra
 * ten seconds this choice deserves.
 */
function DomainHelp({ suggestions, answers, onPick }: {
  suggestions: string[];
  answers: OnboardingAnswers;
  onPick: (slot: string, value: string) => void;
}) {
  const slots = ["domain1", "domain2", "domain3"] as const;
  return (
    <div className="onboarding-domains">
      {slots.map((slot) => {
        const typed = String(answers[slot] ?? "").trim();
        if (!typed) return null;
        const prefix = normalisePrefix(typed);
        const problem = prefixProblem(typed);
        return (
          <p key={slot} className={problem ? "onboarding-error" : "onboarding-preview"}>
            {problem ?? <>You will sign in at <strong>{prefix}{ONMICROSOFT_SUFFIX}</strong></>}
          </p>
        );
      })}

      {suggestions.length ? (
        <div className="onboarding-suggest">
          <span className="muted">Starting points, if they help:</span>
          <div className="row-tight" style={{ gap: 6, flexWrap: "wrap", marginTop: 6 }}>
            {suggestions.map((s, i) => (
              <Button
                key={s}
                tone="quiet"
                size="sm"
                onClick={() => onPick(slots[Math.min(i, 2)]!, s)}
              >
                {s}{ONMICROSOFT_SUFFIX}
              </Button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Shell({ children, company, wide }: {
  children: React.ReactNode;
  company?: { name?: string; email?: string; phone?: string };
  wide?: boolean;
}) {
  return (
    <div className="onboarding-page">
      <div className={`onboarding-card${wide ? " is-wide" : ""}`}>
        {company?.name ? (
          <header className="onboarding-head">
            {/* WHO IS ASKING, on the left. The Microsoft lockup beside it
                says what the form is about; on its own it would read as
                Microsoft writing to the customer, which would not be
                true. Both stay. */}
            <span>
              <strong>{company.name}</strong>
              {company.email ? <span className="muted"> · {company.email}</span> : null}
            </span>
            {/* The artwork supplied by the business, placed as-is. Never
                redrawn or regenerated — public/brand/README.md. */}
            <img
              className="onboarding-product"
              src="/brand/microsoft-365-lockup.png"
              alt="Microsoft 365"
            />
          </header>
        ) : null}
        {children}
      </div>
    </div>
  );
}

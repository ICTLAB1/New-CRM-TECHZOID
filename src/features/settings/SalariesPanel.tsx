import { useState } from "react";
import { Button, Card, Input } from "../../components/primitives";
import { useToast } from "../../components/Toast";
import { inrList } from "../../domain/currency/format";
import { JUSTIFICATION_MULTIPLE, PLAN_FROM, PLAN_TO } from "../../domain/incentives/profitPlan";

/**
 * Each salesperson's monthly salary.
 *
 * WHY IT IS HERE AND NOT ON THE TEAM RECORD. The incentive plan of
 * 26/11/2026 is measured entirely in multiples of salary, so the CRM needs
 * the figure — but a salary is payroll, not a CRM field, and putting it on
 * the member record would put it in front of everybody who can open the
 * team list. It lives in settings, which only an Admin can read or write,
 * and the plan is the only thing that reads it.
 *
 * ADMIN ONLY, and read-only for everyone else — the same gate the other
 * panels on this screen use. A salesperson may see what THEIR OWN plan
 * works out to on the Incentives screen; nobody but an Admin sees the
 * salaries that drive it, and nobody sees anybody else's.
 */
export function SalariesPanel({
  settings, canEdit, users, onChange,
}: {
  settings: Record<string, unknown>;
  canEdit: boolean;
  users: { id: string; name: string; role: string }[];
  onChange: (next: Record<string, unknown>) => void;
}) {
  const toast = useToast();
  const stored = (settings["monthlySalaries"] ?? {}) as Record<string, unknown>;

  /* Held as text while it is being typed. A number input that reformats on
     every keystroke fights the person filling it in, and Number("") is 0 —
     which would read as "this person earns nothing" rather than "nobody
     has filled this in yet". */
  const [draft, setDraft] = useState<Record<string, string>>(() =>
    Object.fromEntries(users.map((u) => {
      const v = stored[u.id];
      return [u.id, v === undefined || v === null || v === "" ? "" : String(v)];
    })),
  );

  /* SALES AND MANAGERS. An Admin who also sells is on the plan too, so the
     list is everybody rather than a role filter that would quietly leave
     somebody off their own incentive. */
  const people = users;

  const save = () => {
    const next: Record<string, number> = {};
    const bad: string[] = [];
    for (const [id, text] of Object.entries(draft)) {
      const clean = text.replace(/[,\s₹]/g, "");
      if (!clean) continue;                       // left blank, on purpose
      const n = Number(clean);
      if (!Number.isFinite(n) || n < 0) { bad.push(users.find((u) => u.id === id)?.name ?? id); continue; }
      next[id] = n;
    }
    if (bad.length) { toast(`That is not a salary: ${bad.join(", ")}`, "warn"); return; }
    onChange({ ...settings, monthlySalaries: next });
    toast("Salaries saved.", "good");
  };

  return (
    <Card
      title="Monthly salaries"
      actions={canEdit ? <Button tone="primary" size="sm" onClick={save}>Save</Button> : null}
    >
      <p className="field-hint" style={{ marginTop: 0 }}>
        The incentive plan of 26 November 2026 ({PLAN_FROM} to {PLAN_TO}) is worked out in
        multiples of each salesperson's own monthly salary, and pays nothing until a month
        clears {JUSTIFICATION_MULTIPLE}× it. Left blank, that person's plan cannot be worked
        out at all and the Incentives screen says so rather than paying them on a guess.
      </p>

      <table className="table">
        <thead>
          <tr><th>Person</th><th>Role</th><th className="num">Monthly salary</th><th className="num">Pays from</th></tr>
        </thead>
        <tbody>
          {people.map((u) => {
            const typed = draft[u.id] ?? "";
            const n = Number(typed.replace(/[,\s₹]/g, ""));
            const known = typed.trim() !== "" && Number.isFinite(n) && n > 0;
            return (
              <tr key={u.id}>
                <td data-head className="strong">{u.name}</td>
                <td data-label="Role" className="muted">{u.role}</td>
                <td data-label="Monthly salary" className="num">
                  {canEdit ? (
                    <Input
                      style={{ maxWidth: 160, textAlign: "right" }}
                      inputMode="numeric"
                      aria-label={`Monthly salary for ${u.name}`}
                      placeholder="Not set"
                      value={typed}
                      onChange={(e) => setDraft((d) => ({ ...d, [u.id]: e.target.value }))}
                    />
                  ) : (
                    <span className="muted">Admins only</span>
                  )}
                </td>
                {/* What this salary means in plan terms, so the figure is
                    checked against the thing it drives rather than typed
                    and forgotten. */}
                <td data-label="Pays from" className="num muted">
                  {known ? inrList(n * JUSTIFICATION_MULTIPLE) : "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Card>
  );
}

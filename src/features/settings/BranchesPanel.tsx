import { useState } from "react";
import { Button, Card, Field, Input } from "../../components/primitives";
import { useToast } from "../../components/Toast";
import { readBranches, type Branch } from "../../domain/customers/branchSender";

/**
 * The company's other arms, and who signs for them.
 *
 * ── ASKED FOR ────────────────────────────────────────────────────────
 *
 * A quotation to a customer in the UAE must go from the salesperson's
 * own @techzoid.ae address, with the other UAE colleague copied — and
 * the same the other way round.
 *
 * It is stored as a PLACE rather than as two named people: a country,
 * the mail domain that trades there, and who works in it. Somebody's
 * branch address is then just their own mailbox on that domain, so
 * nobody keeps a second list of who-is-also-who, and the people to copy
 * are whoever else is in the branch. A third colleague, or a second
 * country, is this screen rather than a deploy.
 *
 * ── THE COUNTRY MUST MATCH THE CUSTOMER'S ────────────────────────────
 *
 * Spelled exactly as the customer record spells it, because that is what
 * it is compared against. "UAE" typed here matches nothing, and the hint
 * says so rather than leaving somebody to find out from a quotation that
 * went out from the wrong company.
 *
 * ── CLEARING IT MEANS CLEARING IT ────────────────────────────────────
 *
 * Removing every branch is a decision, and is kept. It is only when
 * nothing has ever been saved that the UAE branch is there by default.
 */

const blank = (): Branch => ({ id: `b${Date.now().toString(36)}`, country: "", domain: "", people: [] });

export function BranchesPanel({
  settings, canEdit, onChange,
}: {
  settings: Record<string, unknown>;
  canEdit: boolean;
  onChange: (next: Record<string, unknown>) => void;
}) {
  const toast = useToast();
  const [rows, setRows] = useState<Branch[]>(() => readBranches(settings));

  const set = (id: string, patch: Partial<Branch>) =>
    setRows((cur) => cur.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  const save = () => {
    const cleaned = rows
      .map((r) => ({
        ...r,
        country: r.country.trim(),
        domain: r.domain.trim().toLowerCase().replace(/^@/, ""),
        people: r.people.map((p) => p.trim()).filter(Boolean),
      }))
      .filter((r) => r.country || r.domain || r.people.length);

    const half = cleaned.find((r) => !r.country || !r.domain);
    if (half) {
      toast("A branch needs both a country and a mail domain.", "bad");
      return;
    }
    onChange({ ...settings, branches: cleaned });
    toast(cleaned.length ? "Saved." : "All branches removed.", "good");
  };

  return (
    <Card title="Other arms of the company">
      <div className="stack">
        <p className="field-hint" style={{ marginTop: 0 }}>
          Where the company trades under a second name. A quotation to a customer in one of these
          countries opens on the sender's own mailbox at that domain, with the rest of that branch
          copied in. It is a starting point — the sender can still change both before sending.
        </p>

        {rows.length === 0 ? <p className="muted">No branches. Every document goes from the usual mailbox.</p> : null}

        {rows.map((r) => (
          <div key={r.id} className="notice">
            <div className="stack" style={{ width: "100%" }}>
              <div className="grid grid-2">
                <Field
                  label="Country"
                  hint="Exactly as it is spelled on the customer — “United Arab Emirates”, not “UAE”."
                >
                  <Input
                    value={r.country}
                    disabled={!canEdit}
                    placeholder="United Arab Emirates"
                    onChange={(e) => set(r.id, { country: e.target.value })}
                  />
                </Field>
                <Field label="Mail domain" hint="The domain that trades there.">
                  <Input
                    value={r.domain}
                    disabled={!canEdit}
                    placeholder="techzoid.ae"
                    onChange={(e) => set(r.id, { domain: e.target.value })}
                  />
                </Field>
              </div>
              <Field
                label="People in this branch"
                hint="Comma separated. Whoever is sending is left out of their own Cc."
              >
                <Input
                  value={r.people.join(", ")}
                  disabled={!canEdit}
                  placeholder="someone@techzoid.ae, someone.else@techzoid.ae"
                  onChange={(e) => set(r.id, { people: e.target.value.split(",").map((p) => p.trim()) })}
                />
              </Field>
              {canEdit ? (
                <div className="row-tight">
                  <Button size="sm" tone="quiet" onClick={() => setRows((cur) => cur.filter((x) => x.id !== r.id))}>
                    Remove this branch
                  </Button>
                </div>
              ) : null}
            </div>
          </div>
        ))}

        {canEdit ? (
          <div className="row-tight">
            <Button tone="primary" onClick={save}>Save</Button>
            <Button tone="quiet" onClick={() => setRows((cur) => [...cur, blank()])}>Add a branch</Button>
          </div>
        ) : null}
      </div>
    </Card>
  );
}

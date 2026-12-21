import { useState } from "react";
import { Button, Card, Field, Input } from "../../components/primitives";
import { useToast } from "../../components/Toast";
import { DEFAULT_ACCOUNTANT_EMAIL, accountantEmail } from "../../domain/purchasing/billNotice";

/**
 * Where a filed purchase invoice is sent.
 *
 * ASKED FOR: "when purchase invoice is added here, it must automatically
 * go to kuldeep.k@techzoidtechnologies.com". That address is what the
 * CRM does with nothing set, so this screen is not something anybody has
 * to visit for the behaviour to work — it is here so that an accountant
 * leaving does not need a deploy.
 *
 * CLEARING IT DOES NOT TURN THE SENDING OFF. A blank field falls back to
 * the address above, because an empty address would mean the invoices
 * quietly stop reaching anybody — the one failure nobody would notice
 * until a GST return was already late. Turning it off is not a thing
 * this panel offers, and deliberately.
 */
export function AccountantPanel({
  settings, canEdit, onChange,
}: {
  settings: Record<string, unknown>;
  canEdit: boolean;
  onChange: (next: Record<string, unknown>) => void;
}) {
  const toast = useToast();
  const current = accountantEmail(settings);
  const [draft, setDraft] = useState(
    typeof settings["accountantEmail"] === "string" ? String(settings["accountantEmail"]) : "",
  );

  const save = () => {
    const typed = draft.trim();
    if (typed && !/^[^@\s]+@[^@\s.]+\.[^@\s]+$/.test(typed)) {
      toast("That does not look like an email address.", "bad");
      return;
    }
    onChange({ ...settings, accountantEmail: typed });
    toast(typed ? `Filed invoices will go to ${typed}.` : `Filed invoices will go to ${DEFAULT_ACCOUNTANT_EMAIL}.`, "good");
  };

  return (
    <Card title="The accountant">
      <div className="stack">
        <p className="field-hint">
          Every purchase invoice filed in the CRM is emailed here, with the file attached.
        </p>
        <Field
          label="Where filed purchase invoices go"
          hint={`Leave it blank to use ${DEFAULT_ACCOUNTANT_EMAIL}. It cannot be switched off — a bill nobody is told about is a purchase entry nobody makes.`}
        >
          <Input
            type="email"
            value={draft}
            disabled={!canEdit}
            placeholder={DEFAULT_ACCOUNTANT_EMAIL}
            onChange={(e) => setDraft(e.target.value)}
          />
        </Field>
        <p className="field-msg">Right now they go to {current}.</p>
        {canEdit ? (
          <div className="row-tight">
            <Button tone="primary" onClick={save}>Save</Button>
          </div>
        ) : null}
      </div>
    </Card>
  );
}

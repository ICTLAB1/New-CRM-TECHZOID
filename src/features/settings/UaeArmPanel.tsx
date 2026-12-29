import { useState } from "react";
import { Button, Card, Chip, Field, Input, Textarea } from "../../components/primitives";
import { useToast } from "../../components/Toast";
import { UAE_ARM, armFor, armProblems } from "../../domain/company/arms";

/**
 * The UAE company's own details, as they print on its documents.
 *
 * ── WHY THIS SCREEN EXISTS ───────────────────────────────────────────
 *
 * A quotation to a Dubai customer went out under the Indian company's
 * name, address, GSTIN and PAN. The mailbox routing had been right all
 * along; nothing had ever chosen the IDENTITY, because there was only
 * one company in Settings and every document used it.
 *
 * TechZoid Technologies - F.Z.E is a separate legal person, so its
 * documents replace the Indian company's details rather than adding to
 * them. What is typed here is what a UAE customer reads.
 *
 * ── THE BOXES START FILLED FROM THE CERTIFICATES ─────────────────────
 *
 * The name, address, phone, licence number and currency are transcribed
 * from the incorporation certificate, the commercial registry and the
 * corporate tax certificate. They are shown as the current values
 * rather than as grey placeholder text, because a placeholder that
 * looks like a saved value is a lie the screen tells — that exact
 * mistake was shipped on the email disclaimer and had to be undone.
 *
 * ── AND THE BANK IS NOT HERE, DELIBERATELY ───────────────────────────
 *
 * There is already a bank accounts screen, and a document already picks
 * the account whose currency matches it. A UAE document is in AED, so
 * an AED account added there is picked automatically. Repeating the
 * fields here would create a second place to change the account, and
 * two places to change a bank account is how a customer ends up paying
 * into a closed one.
 */

interface UaeArmDraft {
  legalName: string;
  address: string;
  phone: string;
  email: string;
  website: string;
  licence: string;
  vatRegistered: boolean;
  trn: string;
  vatRate: string;
}

const readDraft = (settings: Record<string, unknown>): UaeArmDraft => {
  const saved = (settings["uaeArm"] ?? {}) as Record<string, any>;
  const arm = armFor(UAE_ARM.country, saved) ?? UAE_ARM;
  const trnLine = arm.registration.find((r) => /TRN/i.test(r)) ?? "";
  return {
    legalName: arm.legalName,
    address: arm.addressLines.join("\n"),
    phone: arm.phone,
    email: arm.email,
    website: arm.website,
    licence: arm.registration.find((r) => /licence|license/i.test(r)) ?? "",
    vatRegistered: arm.tax.kind === "vat",
    trn: trnLine.replace(/^\s*TRN\s*/i, "").trim(),
    vatRate: String(arm.tax.rate || 5),
  };
};

export function UaeArmPanel({
  settings, canEdit, onChange,
}: {
  settings: Record<string, unknown>;
  canEdit: boolean;
  onChange: (next: Record<string, unknown>) => void;
}) {
  const toast = useToast();
  const [d, setD] = useState<UaeArmDraft>(() => readDraft(settings));
  const set = (k: keyof UaeArmDraft) => (v: string | boolean) => setD((c) => ({ ...c, [k]: v }));

  /* What the document would carry if it were saved as it stands — so the
     warnings below are about this screen's contents and not about what
     was saved an hour ago. */
  const preview = armFor(UAE_ARM.country, {
    legalName: d.legalName,
    addressLines: d.address.split("\n").map((l) => l.trim()).filter(Boolean),
    phone: d.phone, email: d.email, website: d.website,
    registration: [
      d.vatRegistered && d.trn.trim() ? `TRN ${d.trn.trim()}` : "",
      d.licence,
    ].filter(Boolean),
    tax: d.vatRegistered
      ? { kind: "vat" as const, label: "VAT", rate: Number(d.vatRate) || 0 }
      : { kind: "none" as const, label: "", rate: 0 },
  });
  const problems = armProblems(preview, "invoice");

  const save = () => {
    if (problems.some((p) => p.blocking)) {
      toast(problems.find((p) => p.blocking)!.message, "bad");
      return;
    }
    onChange({
      ...settings,
      uaeArm: {
        legalName: d.legalName.trim(),
        addressLines: d.address.split("\n").map((l) => l.trim()).filter(Boolean),
        phone: d.phone.trim(),
        email: d.email.trim(),
        website: d.website.trim(),
        registration: [
          d.vatRegistered && d.trn.trim() ? `TRN ${d.trn.trim()}` : "",
          d.licence.trim(),
        ].filter(Boolean),
        tax: d.vatRegistered
          ? { kind: "vat", label: "VAT", rate: Number(d.vatRate) || 0 }
          : { kind: "none", label: "", rate: 0 },
      },
    });
    toast("Saved. UAE customers' documents will carry these details.", "good");
  };

  return (
    <Card title="TechZoid Technologies - F.Z.E">
      <div className="stack">
        <p className="field-hint" style={{ marginTop: 0 }}>
          What a customer in the United Arab Emirates sees on their quotation, proforma and
          invoice. These replace the Indian company's details entirely — a UAE document carries
          no GSTIN, PAN or CIN, because this company holds none of them.
        </p>

        <Field label="Legal name" hint="Exactly as incorporated. It prints as the letterhead.">
          <Input value={d.legalName} disabled={!canEdit} onChange={(e) => set("legalName")(e.target.value)} />
        </Field>

        <Field label="Registered address" hint="One line per line, as it should print.">
          <Textarea rows={3} value={d.address} disabled={!canEdit} onChange={(e) => set("address")(e.target.value)} />
        </Field>

        <div className="grid-2">
          <Field label="Phone"><Input value={d.phone} disabled={!canEdit} onChange={(e) => set("phone")(e.target.value)} /></Field>
          <Field label="Licence" hint="Prints under the address.">
            <Input value={d.licence} disabled={!canEdit} onChange={(e) => set("licence")(e.target.value)} />
          </Field>
        </div>

        {/* THE REASON THIS SCREEN WAS ASKED FOR. With these empty a UAE
            document falls back to the group's address and site, which
            works but points a UAE customer at the Indian company. */}
        <div className="grid-2">
          <Field label="Email" hint="Where a UAE customer should reply. Blank uses the group address.">
            <Input
              value={d.email} disabled={!canEdit} placeholder="e.g. accounts@techzoid.ae"
              onChange={(e) => set("email")(e.target.value)}
            />
          </Field>
          <Field label="Website" hint="Blank uses the group website.">
            <Input
              value={d.website} disabled={!canEdit} placeholder="e.g. www.techzoid.ae"
              onChange={(e) => set("website")(e.target.value)}
            />
          </Field>
        </div>

        {/* ── VAT, WHICH IS THE ONE THAT COSTS MONEY TO GET WRONG ────

            The corporate tax certificate gives a Tax Registration
            Number, and it is not this one. That registration is under
            Federal Decree-Law 47 of 2022, a tax on profits. VAT is a
            separate registration under Decree-Law 8 of 2017 with its
            own number, and only that one may be shown on a tax invoice
            or used to charge 5%.

            So the switch is off until somebody who knows turns it on,
            and turning it on without a number is refused below. */}
        <div className="stack-tight">
          <label className="row-tight">
            <input
              type="checkbox" checked={d.vatRegistered} disabled={!canEdit}
              onChange={(e) => set("vatRegistered")(e.target.checked)}
            />
            <span>This company is registered for VAT</span>
          </label>
          <p className="field-hint" style={{ marginTop: 0 }}>
            Only tick this if you have the VAT registration certificate. A Corporate Tax
            registration is a different thing and does not allow charging VAT.
          </p>
        </div>

        {d.vatRegistered ? (
          <div className="grid-2">
            <Field label="VAT registration number (TRN)" hint="From the VAT certificate, not the corporate tax one.">
              <Input className="mono" value={d.trn} disabled={!canEdit} onChange={(e) => set("trn")(e.target.value)} />
            </Field>
            <Field label="Rate %"><Input className="mono" value={d.vatRate} disabled={!canEdit} onChange={(e) => set("vatRate")(e.target.value)} /></Field>
          </div>
        ) : null}

        {problems.map((p) => (
          <p key={p.message} className={p.blocking ? "assistant-error" : "field-hint"}>
            {p.blocking ? "" : "Note: "}{p.message}
          </p>
        ))}

        {/* Said here rather than left to be discovered on an invoice that
            shows the Delhi HDFC account. */}
        <p className="field-hint">
          <strong>Bank details</strong> are not set here. A document uses the account whose
          currency matches it, so add an <Chip tone="accent" dot={false}>AED</Chip> account under
          Bank accounts and UAE documents will use it automatically.
        </p>

        <div className="row-tight">
          <Button tone="primary" disabled={!canEdit} onClick={save}>Save</Button>
          <Button tone="quiet" disabled={!canEdit} onClick={() => setD(readDraft(settings))}>Reset</Button>
        </div>
      </div>
    </Card>
  );
}

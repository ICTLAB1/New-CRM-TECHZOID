import { useState } from "react";
import { Button, Chip, Field, Input, Select, Textarea } from "../../components/primitives";
import { Modal } from "../../components/Modal";
import { validateGSTIN } from "../../domain/gstin/validate";
import { canBeAsked, quoteRecipients, type Vendor, type VendorContact } from "../../domain/purchasing/vendor";
import { currencyOptions } from "../../domain/currency/currencies";

/**
 * One supplier's record.
 *
 * THE TICK THAT MATTERS IS "SEND REQUIREMENTS HERE". Everything else on
 * this sheet is reference; that one decides who actually receives a
 * request for a quote. The sheet says, in as many words, when nobody can
 * be reached — because a supplier who cannot be asked is a supplier who
 * silently never quotes, and nobody notices until the comparison has two
 * columns instead of three.
 */

const uid = (): string => `vc-${Math.random().toString(36).slice(2, 10)}`;

/* The currencies a distributor in this market actually quotes in. */


export function VendorSheet({
  open, vendor, isNew, onSave, onClose,
}: {
  open: boolean;
  vendor: Vendor;
  isNew: boolean;
  onSave: (next: Vendor) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<Vendor>(() => ({ ...vendor, contacts: [...(vendor.contacts ?? [])] }));
  const [touched, setTouched] = useState(false);

  const set = <K extends keyof Vendor>(key: K, value: Vendor[K]) => {
    setTouched(true);
    setDraft((d) => ({ ...d, [key]: value }));
  };

  const setContact = (id: string, patch: Partial<VendorContact>) => {
    setTouched(true);
    setDraft((d) => ({
      ...d,
      contacts: (d.contacts ?? []).map((c) => (c.id === id ? { ...c, ...patch } : c)),
    }));
  };

  const addContact = () => {
    setTouched(true);
    setDraft((d) => ({
      ...d,
      contacts: [...(d.contacts ?? []), { id: uid(), name: "", email: "", phone: "", forQuotes: true }],
    }));
  };

  const removeContact = (id: string) => {
    setTouched(true);
    setDraft((d) => ({ ...d, contacts: (d.contacts ?? []).filter((c) => c.id !== id) }));
  };

  const name = String(draft.name ?? "").trim();
  const gstin = String(draft.gstin ?? "").trim().toUpperCase();
  /* CHECKED, NOT INVENTED. An invalid GSTIN is reported and the record
     still saves — a supplier we are mid-way through entering must not be
     unsaveable because the number has not arrived yet. */
  const gstinProblem = (() => {
    if (!gstin) return "";
    const got = validateGSTIN(gstin);
    if (got.valid) return "";
    /* validateGSTIN answers in codes. A person needs the sentence. */
    return got.reason === "incomplete" ? "A GSTIN is 15 characters."
      : got.reason === "checksum" ? "That GSTIN's check digit does not match."
        : "That does not look like a GSTIN.";
  })();
  const reachable = canBeAsked(draft);
  const recipients = quoteRecipients(draft);

  const submit = () => {
    if (!name) { setTouched(true); return; }
    onSave({
      ...draft,
      name,
      gstin,
      brands: (draft.brands ?? []).map((b) => b.trim()).filter(Boolean),
      updatedAt: Date.now(),
    });
  };

  return (
    <Modal
      open={open}
      wide
      title={isNew ? "New supplier" : String(vendor.name || "Supplier")}
      description="Who they are, what they supply, and who to ask for a quote."
      unsavedChanges={touched}
      onClose={onClose}
      onSubmit={submit}
      canSubmit={!!name}
      footer={
        <>
          <Button tone="primary" onClick={submit} disabled={!name}>
            {isNew ? "Add this supplier" : "Save"}
          </Button>
          <Button tone="quiet" onClick={onClose}>Cancel</Button>
        </>
      }
    >
      <div className="grid grid-2">
        {/* SHOWN WITHOUT WAITING TO BE TOUCHED on a record that already
            exists: somebody who clears the name sees a greyed-out Save
            and no reason for it, which reads as the sheet being broken.
            A brand-new blank sheet is spared the red until they type. */}
        <Field label="Name" error={!name && (touched || !isNew) ? "A supplier needs a name." : undefined}>
          <Input
            autoFocus
            value={draft.name ?? ""}
            onChange={(e) => set("name", e.target.value)}
            placeholder="Ingram Micro India Pvt Ltd"
          />
        </Field>
        <Field label="GSTIN" error={gstinProblem || undefined} hint="Optional — it can be filled in later.">
          <Input
            value={draft.gstin ?? ""}
            onChange={(e) => set("gstin", e.target.value.toUpperCase())}
            placeholder="07AAACI0000A1Z5"
          />
        </Field>
        <Field label="City">
          <Input value={draft.city ?? ""} onChange={(e) => set("city", e.target.value)} />
        </Field>
        <Field label="State">
          <Input value={draft.state ?? ""} onChange={(e) => set("state", e.target.value)} />
        </Field>
        <Field label="What they supply" hint="Comma separated. Suggests who to ask; never restricts it.">
          <Input
            value={(draft.brands ?? []).join(", ")}
            onChange={(e) => set("brands", e.target.value.split(",").map((b) => b.trim()).filter(Boolean))}
            placeholder="Microsoft, HP, Networking"
          />
        </Field>
        <Field label="They quote in">
          <Select value={draft.currency ?? "INR"} onChange={(e) => set("currency", e.target.value)}>
            {currencyOptions(draft.currency ?? "INR").map((c) => <option key={c} value={c}>{c}</option>)}
          </Select>
        </Field>
        <Field label="Payment terms" hint="Printed on the request, so they quote against our terms.">
          <Input
            value={draft.paymentTerms ?? ""}
            onChange={(e) => set("paymentTerms", e.target.value)}
            placeholder="30 days"
          />
        </Field>
        <Field label="Usual lead time (working days)" hint="Experience, not a promise.">
          <Input
            inputMode="numeric"
            value={draft.leadTimeDays === undefined ? "" : String(draft.leadTimeDays)}
            onChange={(e) => {
              const n = Number(e.target.value.replace(/[^\d]/g, ""));
              set("leadTimeDays", e.target.value.trim() === "" || !Number.isFinite(n) ? undefined : n);
            }}
            placeholder="5"
          />
        </Field>
      </div>

      <Field label="Website">
        <Input value={draft.website ?? ""} onChange={(e) => set("website", e.target.value)} placeholder="https://" />
      </Field>
      <Field label="Address">
        <Textarea rows={2} value={draft.address ?? ""} onChange={(e) => set("address", e.target.value)} />
      </Field>

      {/* ── who we ask ───────────────────────────────────────────────── */}
      <div className="row" style={{ marginTop: 18, alignItems: "baseline" }}>
        <h3 style={{ margin: 0, fontSize: "var(--t-mid)" }}>People</h3>
        <span className="grow" />
        <Button size="sm" tone="default" onClick={addContact}>Add a person</Button>
      </div>

      {reachable ? (
        <p className="field-hint">
          Requirements go to {recipients.map((c) => c.email).filter(Boolean).join(", ")}.
        </p>
      ) : (
        /* SAID HERE, NOT AT SEND TIME. A supplier nobody can email is a
           supplier who silently never quotes, and the gap only shows up
           when the comparison has one column fewer than expected. */
        <p className="field-hint">
          <Chip tone="warn">Cannot be asked yet</Chip>{" "}
          Nobody here has an email address, so this supplier cannot be sent a requirement.
          The record still saves.
        </p>
      )}

      {(draft.contacts ?? []).length === 0 ? (
        <p className="muted">Nobody yet.</p>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr><th>Name</th><th>Email</th><th>Phone</th><th>Send requirements here</th><th /></tr>
            </thead>
            <tbody>
              {(draft.contacts ?? []).map((c) => (
                <tr key={c.id}>
                  <td data-head>
                    <Input
                      aria-label="Contact name"
                      value={c.name ?? ""}
                      onChange={(e) => setContact(c.id, { name: e.target.value })}
                    />
                  </td>
                  <td data-label="Email">
                    <Input
                      aria-label="Contact email"
                      value={c.email ?? ""}
                      onChange={(e) => setContact(c.id, { email: e.target.value })}
                      placeholder="name@supplier.com"
                    />
                  </td>
                  <td data-label="Phone">
                    <Input
                      aria-label="Contact phone"
                      value={c.phone ?? ""}
                      onChange={(e) => setContact(c.id, { phone: e.target.value })}
                    />
                  </td>
                  <td data-label="Send requirements here">
                    <input
                      type="checkbox"
                      aria-label={`Send requirements to ${c.name || "this person"}`}
                      checked={c.forQuotes !== false}
                      onChange={(e) => setContact(c.id, { forQuotes: e.target.checked })}
                    />
                  </td>
                  <td data-actions>
                    <Button size="sm" tone="quiet" onClick={() => removeContact(c.id)}>Remove</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Field label="Notes" hint="Anything worth knowing before buying from them again.">
        <Textarea rows={3} value={draft.notes ?? ""} onChange={(e) => set("notes", e.target.value)} />
      </Field>
    </Modal>
  );
}

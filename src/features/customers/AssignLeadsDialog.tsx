import { useEffect, useState } from "react";
import { Modal } from "../../components/Modal";
import { Button, Chip, Select } from "../../components/primitives";
import { assignTo, keepAsIs } from "../../domain/customers/assignment";
import { customerLabel, type Customer } from "../../domain/customers/customer";

/**
 * "A lead came in from the website. Whose is it?"
 *
 * ── WHY IT EXISTS ────────────────────────────────────────────────────
 *
 * ASKED FOR: a popup when a new lead arrives, asking whom to assign it
 * to. A website lead is written by a background job with nobody present,
 * so it cannot ask at the time — it lands on the inbound owner or an
 * Admin, and that is why one person's name is against every row on the
 * list while nobody else knows the lead is there.
 *
 * This is the question, asked at the first moment there is somebody to
 * ask: when a person who may answer it opens Customers.
 *
 * ── HOW IT BEHAVES ───────────────────────────────────────────────────
 *
 * ONE LEAD AT A TIME, oldest first, because the one that has waited
 * longest is the one going cold. A list of twelve with twelve dropdowns
 * is a form, and a form at the moment somebody sat down to do something
 * else gets closed.
 *
 * EVERY WAY OUT IS AN ANSWER except "Not now". Assigning it and keeping
 * it both clear the flag, because both are decisions; closing the dialog
 * leaves the question for next time, which is what somebody who is busy
 * actually means.
 *
 * IT NEVER BLOCKS. The leads are on the list underneath either way —
 * this decides who is working them, not whether they exist.
 */
export function AssignLeadsDialog({
  open, leads, users, defaultOwnerId, onAssign, onClose,
}: {
  open: boolean;
  /** Oldest first. The dialog walks them in that order. */
  leads: Customer[];
  users: { id: string; name: string }[];
  /** Whose name the picker opens on — the person answering. */
  defaultOwnerId: string;
  /** One decided lead, for the screen's own save. */
  onAssign: (next: Customer) => void;
  onClose: () => void;
}) {
  const [ownerId, setOwnerId] = useState(defaultOwnerId);
  const lead = leads[0] ?? null;

  /* Each lead gets the picker fresh. Without this the second lead
     arrives carrying the answer given for the first, which is how a
     whole morning's leads end up on one person by accident. */
  useEffect(() => {
    setOwnerId(defaultOwnerId);
  }, [lead?.id, defaultOwnerId]);

  if (!lead) return null;

  const waiting = leads.length;
  const where = [lead.city, lead.country].filter(Boolean).join(", ");
  const asked = (lead.notes ?? []).find((n) => n.id?.startsWith("web-asked-"))?.text ?? "";

  return (
    <Modal
      open={open}
      title={waiting > 1 ? `New lead from the website (1 of ${waiting})` : "New lead from the website"}
      description="Nobody has said whose this is. It is on the list either way."
      onClose={onClose}
      footer={
        <>
          <Button tone="quiet" onClick={onClose}>Not now</Button>
          <Button tone="default" onClick={() => onAssign(keepAsIs(lead))}>Keep it with me</Button>
          <Button tone="primary" disabled={!ownerId} onClick={() => onAssign(assignTo(lead, ownerId))}>
            Assign
          </Button>
        </>
      }
    >
      <div className="stack">
        <div className="card card-pad" style={{ background: "var(--surface-2)" }}>
          <div className="spread">
            {/* The same name the table shows it under — a website enquiry
                that announced itself as a person and then sat in the list
                as "Untitled customer" was once reported as a lead that
                could not be found. See customerLabel. */}
            <strong>{customerLabel(lead)}</strong>
            <Chip tone="warn">Waiting</Chip>
          </div>
          {lead.contact && lead.company ? <div>{lead.contact}</div> : null}
          <div className="muted">
            {[where, lead.email, lead.phone].filter(Boolean).join(" · ") || "No contact details came with it."}
          </div>
          {/* WHAT THEY ASKED FOR, which is the whole basis for deciding who
              should take it — websiteApply files it as the first note. */}
          {asked ? <p style={{ marginBottom: 0 }}>“{asked}”</p> : null}
        </div>

        <label className="label">
          Assign to
          <Select value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
            <option value="">Choose somebody…</option>
            {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </Select>
        </label>

        <p className="field-hint">
          {waiting > 1
            ? `${waiting - 1} more waiting. They come one at a time, oldest first.`
            : "This is the last one waiting."}
        </p>
      </div>
    </Modal>
  );
}

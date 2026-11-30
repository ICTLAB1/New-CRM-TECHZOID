import { useEffect, useState } from "react";
import { Modal } from "../../components/Modal";
import { Button, Field, Select } from "../../components/primitives";
import { countRelated, type Workspace } from "../../domain/customers/cascade";
import type { Customer } from "../../domain/customers/customer";

/**
 * Handing an account to somebody else.
 *
 * THE SETTING ALREADY EXISTED and almost nobody could find it: an Owner
 * dropdown near the bottom of the customer sheet, below the registration
 * details, the GSTIN and PAN checks and the full address. Reassigning meant
 * opening the record, scrolling past all of it, changing one select and
 * saving the whole customer. An admin moving a dozen accounts because
 * somebody left did that a dozen times, and mostly did not realise it was
 * possible at all.
 *
 * So it is also an action on the row, where the Owner column already is.
 * Same save underneath — this sets ownerId and hands the customer back to
 * the screen's own commit, so the cascade, the duplicate check and the
 * toast all behave exactly as they do from the sheet. Nothing here is a
 * second way of writing a customer.
 *
 * WHO SEES IT is decided by the caller, and the database decides again.
 * The live policy on customers — read off the running database, not off
 * schema.sql, which later migrations replaced — is the same expression for
 * both USING and WITH CHECK:
 *
 *   is_member(company_id)
 *   and (owner_id = auth.uid() or is_privileged_in(company_id))
 *
 * WITH CHECK is what governs the row being written, so a salesperson may
 * only leave a row owned by themselves: handing an account to a colleague
 * fails with "new row violates row-level security policy", whatever the
 * browser sends. Checked against a real PostgreSQL rather than read: a
 * Sales member editing their own record updates one row, and the same
 * member setting owner_id to a colleague is refused.
 *
 * And it is per company — `is_privileged_in(company_id)`, not a global
 * admin flag — so an Admin of one business cannot move another's accounts.
 * This dialog is the convenience; it is not the control.
 */
export function ReassignDialog({
  open, customer, users, workspace, onReassign, onClose,
}: {
  open: boolean;
  customer: Customer | null;
  users: { id: string; name: string }[];
  /** For counting what goes with the customer, before anything moves. */
  workspace: Workspace;
  onReassign: (next: Customer) => void;
  onClose: () => void;
}) {
  const [ownerId, setOwnerId] = useState("");

  /* Reset to the current owner whenever a different customer is opened, so
     the dialog never arrives carrying the last one's answer. */
  useEffect(() => {
    if (open && customer) setOwnerId(customer.ownerId ?? "");
  }, [open, customer]);

  if (!customer) return null;

  const current = customer.ownerId ?? "";
  const moving = countRelated(workspace, customer.id);
  const changed = !!ownerId && ownerId !== current;
  const toName = users.find((u) => u.id === ownerId)?.name ?? "";

  const confirm = () => {
    if (!changed) return;
    onReassign({ ...customer, ownerId });
    onClose();
  };

  return (
    <Modal
      open={open}
      title="Reassign this customer"
      description={customer.company || customer.contact || "This customer"}
      onClose={onClose}
      onSubmit={changed ? confirm : undefined}
      canSubmit={changed}
      footer={
        <>
          <Button tone="quiet" onClick={onClose}>Cancel</Button>
          <Button tone="primary" onClick={confirm} disabled={!changed}>
            {changed ? `Reassign to ${toName}` : "Reassign"}
          </Button>
        </>
      }
    >
      <div className="stack">
        <Field
          label="New owner"
          hint={
            /* SAID BEFORE IT HAPPENS, not after. The toast that follows a
               handover already reports how many records moved, which is the
               wrong moment to find out: by then they have moved, and the
               way back is to do it all again in reverse. */
            moving > 0
              ? `${moving} related record${moving === 1 ? "" : "s"} — quotations, proformas, orders, challans and subscriptions — will move with this customer.`
              : "This customer has no quotations, orders or subscriptions yet, so nothing else moves."
          }
        >
          <Select value={ownerId} onChange={(e) => setOwnerId(e.target.value)} aria-label="New owner">
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}{u.id === current ? " (current owner)" : ""}
              </option>
            ))}
          </Select>
        </Field>
      </div>
    </Modal>
  );
}

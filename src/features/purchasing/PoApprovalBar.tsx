import { useEffect, useState } from "react";
import { Button, Chip, Field, Textarea } from "../../components/primitives";
import { Modal } from "../../components/Modal";
import { useToast } from "../../components/Toast";
import {
  approvalErrorMessage, decidePoApproval, openRequestFor, poApprovalQueue,
  readPoApproval, requestPoApproval, withdrawPoApproval, type PoApprovalRow,
} from "../../data/poApproval";
import {
  approvalLabel, approvalTone, mayDecidePoApproval, mayRequestPoApproval,
  mayWithdrawPoApproval, poApprovalState, type ApprovalFacts,
} from "../../domain/purchasing/poApproval";

/**
 * The approval strip at the head of a purchase order.
 *
 * It is the one place in the app where the state of an order's
 * authorisation is shown and changed, so that the salesperson who
 * prepared it and the Admin who decides it are looking at the same
 * thing rather than at two screens that have to be kept in step.
 *
 * NOTHING HERE DECIDES ANYTHING. Every button calls a database function
 * that checks the role, the state and whether the order has changed
 * since it was read — see supabase/077_po_approval.sql. This file can
 * be wrong about who the user is and the worst that happens is a button
 * that gives an error when pressed.
 */

interface Props {
  /** The purchase order, carrying its approval columns. */
  doc: ApprovalFacts & { id: string; number?: string };
  companyId: string | null;
  role: string | null | undefined;
  /**
   * The row as the database now has it, after a decision.
   *
   * Read back rather than assumed: if the server refused for a reason
   * this screen did not anticipate, what appears is what is recorded,
   * not what the button hoped for.
   */
  onChanged: (facts: ApprovalFacts) => void;
}

export function PoApprovalBar({ doc, companyId, role, onChanged }: Props) {
  const toast = useToast();
  const state = poApprovalState(doc);
  const isAdmin = mayDecidePoApproval(role);

  const [queue, setQueue] = useState<PoApprovalRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [deciding, setDeciding] = useState<"approved" | "rejected" | null>(null);
  const [note, setNote] = useState("");

  /* The request against THIS order, which is what the Admin decides and
     what the requester withdraws. Read rather than passed in, because
     the state on the document says what happened and not which request
     it happened under. */
  useEffect(() => {
    let live = true;
    if (!companyId) return;
    poApprovalQueue(companyId, "all")
      .then((rows) => { if (live) setQueue(rows); })
      .catch(() => { /* The strip still works without it; the buttons will say so. */ });
    return () => { live = false; };
  }, [companyId, state, doc.id]);

  const open = openRequestFor(queue, doc.id);
  const last = queue.find((r) => r.poId === doc.id && r.state !== "pending") ?? null;

  const run = async (what: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await what();
      toast(done, "good");
      setNote("");
      setAsking(false);
      setDeciding(null);
      onChanged(await readPoApproval(doc.id));
    } catch (err) {
      toast(approvalErrorMessage(err), "bad");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="po-approval">
      <div className="po-approval-head">
        <Chip tone={approvalTone(state)} solid>{approvalLabel(state)}</Chip>
        <span className="po-approval-say">
          {state === "approved"
            ? `Authorised${doc.approvedByName ? ` by ${doc.approvedByName}` : ""}. It can go to the supplier.`
            : state === "pending"
              ? "With an Admin for approval. It can't go to the supplier until they approve it."
              : state === "rejected"
                ? "Rejected. Amend it and send it for approval again."
                : "A purchase order has to be approved by an Admin before it goes to the supplier."}
        </span>
      </div>

      {/* The reason, where there is one. A rejection the salesperson
          cannot read is a rejection they will ask about in person. */}
      {state === "rejected" && last?.decisionNote ? (
        <p className="po-approval-note">“{last.decisionNote}”</p>
      ) : null}

      <div className="po-approval-acts">
        {mayRequestPoApproval(state) ? (
          <Button tone="primary" disabled={busy} onClick={() => setAsking(true)}>
            {isAdmin ? "Authorise this order" : "Send for approval"}
          </Button>
        ) : null}

        {mayWithdrawPoApproval(state) && open ? (
          <Button tone="quiet" disabled={busy}
            onClick={() => run(() => withdrawPoApproval(open.id), "Taken back off the Admin's desk.")}>
            Withdraw request
          </Button>
        ) : null}

        {/* THE DECISION, on the document itself. An Admin reading the
            order they are being asked to approve should not have to
            find it again on another screen to say yes. */}
        {isAdmin && state === "pending" && open ? (
          <>
            <Button tone="primary" disabled={busy} onClick={() => setDeciding("approved")}>Approve</Button>
            <Button tone="danger" disabled={busy} onClick={() => setDeciding("rejected")}>Reject</Button>
          </>
        ) : null}
      </div>

      <Modal open={asking} onClose={() => setAsking(false)}
        title={isAdmin ? "Authorise this purchase order" : "Send for approval"}
        footer={
          <>
            <Button tone="quiet" onClick={() => setAsking(false)}>Cancel</Button>
            <Button tone="primary" disabled={busy}
              onClick={() => run(
                () => requestPoApproval(doc.id, note),
                isAdmin ? "Authorised. It can go to the supplier." : "Sent for approval.",
              )}>
              {isAdmin ? "Authorise" : "Send for approval"}
            </Button>
          </>
        }>
        <p className="muted">
          {isAdmin
            ? "You're an Admin, so this is approved as you raise it. Your name and the time go on the record and on the PDF."
            : "An Admin will see the order exactly as it stands now. If you change anything after sending it, the request lapses and you'll need to send it again."}
        </p>
        <Field label="Anything the Admin should know" hint="Optional.">
          <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)}
            placeholder="Stock for the Acme order — needed before the 20th." />
        </Field>
      </Modal>

      <Modal open={deciding !== null} onClose={() => setDeciding(null)}
        title={deciding === "rejected" ? "Reject this purchase order" : "Approve this purchase order"}
        footer={
          <>
            <Button tone="quiet" onClick={() => setDeciding(null)}>Cancel</Button>
            <Button tone={deciding === "rejected" ? "danger" : "primary"}
              disabled={busy || (deciding === "rejected" && !note.trim())}
              onClick={() => open && deciding && run(
                () => decidePoApproval(open.id, deciding, note),
                deciding === "rejected" ? "Rejected, and the reason has gone back." : "Approved.",
              )}>
              {deciding === "rejected" ? "Reject" : "Approve"}
            </Button>
          </>
        }>
        <p className="muted">
          {deciding === "rejected"
            ? "Say why. It goes back to whoever raised it, and it is kept on the record."
            : "Your name, the time and a reference go on the record and are printed on the purchase order. Check the supplier and the figures above before you approve."}
        </p>
        <Field label={deciding === "rejected" ? "Why it is rejected" : "Note"}
          hint={deciding === "rejected" ? "Required." : "Optional."}>
          <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)}
            placeholder={deciding === "rejected"
              ? "Get a second quote from Redington before we commit to this."
              : ""} />
        </Field>
      </Modal>
    </div>
  );
}

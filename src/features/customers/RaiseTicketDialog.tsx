import { useState } from "react";
import { Modal } from "../../components/Modal";
import { Button, Field, Input, Select, Textarea } from "../../components/primitives";
import { PRIORITIES } from "../../domain/support/queue";
import { TICKET_CATEGORIES, draftProblem } from "../../domain/support/ticket";
import { raiseTicket } from "../../data/tickets";

/**
 * Raising a ticket on the customer's behalf, from their account.
 *
 * WHY IT EXISTS. Until now a ticket could only begin in the customer's
 * own portal. That is not what happens: something breaks, they ring,
 * and the person who answers needs it on the record before they put the
 * phone down. Everything the CRM knew about a customer's problems
 * depended on the customer typing it up themselves afterwards, which
 * nobody does.
 *
 * WHAT IT DOES NOT ASK FOR. The contact name and email. They are on the
 * record already and the server reads them from there, so a ticket
 * cannot end up carrying a name and an address belonging to nobody.
 *
 * It opens assigned to whoever raised it — see the server. Somebody
 * typing a customer's problem into the CRM has already picked it up.
 */
export function RaiseTicketDialog({
  open, customerId, customerName, onClose, onRaised,
}: {
  open: boolean;
  customerId: string;
  customerName: string;
  onClose: () => void;
  onRaised?: (reference: string) => void;
}) {
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [category, setCategory] = useState("technical");
  const [priority, setPriority] = useState("normal");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const problem = draftProblem({ subject, body, category: category as never });

  const submit = async () => {
    if (problem) { setError(problem); return; }
    setBusy(true);
    setError(null);
    const out = await raiseTicket(customerId, { subject, body, category, priority });
    setBusy(false);
    if (out.state !== "ok") { setError(out.error); return; }
    /* Cleared on the way out, not on the way in: a dialog that reopens
       holding the last ticket's words is how the same problem gets
       raised twice. */
    setSubject(""); setBody(""); setCategory("technical"); setPriority("normal");
    onRaised?.(out.ticket.reference);
    onClose();
  };

  return (
    <Modal
      open={open}
      title="Raise a support ticket"
      description={`For ${customerName || "this customer"}. It opens assigned to you.`}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={
        <>
          <Button tone="quiet" onClick={onClose}>Cancel</Button>
          <Button tone="primary" loading={busy} onClick={() => void submit()}>
            Raise ticket
          </Button>
        </>
      }
    >
      <div className="stack">
        {error ? <p className="bad" style={{ margin: 0 }}>{error}</p> : null}

        <Field label="What is wrong?" hint="One line. It is what the queue shows.">
          <Input
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Three of fifty seats will not activate"
            autoFocus
          />
        </Field>

        <div className="grid grid-2">
          <Field label="About">
            <Select value={category} onChange={(e) => setCategory(e.target.value)}>
              {TICKET_CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>{c.label}</option>
              ))}
            </Select>
          </Field>
          <Field label="Priority" hint="Ours to set. The customer never sees it.">
            <Select value={priority} onChange={(e) => setPriority(e.target.value)}>
              {PRIORITIES.map((p) => (
                <option key={p.id} value={p.id}>{p.label}</option>
              ))}
            </Select>
          </Field>
        </div>

        <Field
          label="What did they say?"
          hint="Optional, and worth the thirty seconds — whoever picks this up next was not on the call."
        >
          <Textarea
            rows={5}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Rang at 11. Error on activation for three users added last week; the other forty-seven are fine."
          />
        </Field>
      </div>
    </Modal>
  );
}

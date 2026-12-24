import { useEffect, useMemo, useState } from "react";
import { Modal } from "../../components/Modal";
import { Button, Chip, Field, Input, Select, Textarea } from "../../components/primitives";
import {
  REDEMPTION_PLACEHOLDER,
  orderStatusBody,
  orderStatusSubject,
  problemWith,
  usableKeys,
  whatsAppNudge,
  type ActivationKey,
  type OrderStage,
  type OrderStatusFields,
} from "../../domain/orders/orderStatus";

/**
 * Telling a customer their order is moving, and handing over what they
 * bought when it has arrived.
 *
 * NOTHING GOES WITHOUT SOMEBODY READING IT, as everywhere else in this
 * CRM that writes to a customer. The letter is shown in the words it will
 * arrive in, and Send is the only thing that sends.
 *
 * THE KEYS ARE SHOWN IN FULL HERE, and only here. This is the one screen
 * where the person has the credential in their hand already — they are
 * pasting it from the distributor's mail — so hiding it would protect
 * nothing and stop them checking they pasted the right one. Everywhere
 * afterwards it is masked: the timeline, the account panel, this
 * customer's history. See domain/orders/orderStatus.
 *
 * WHY THE NUDGE IS WORDED BY THE DOMAIN AND NOT HERE. The WhatsApp line
 * must never carry a key or name what was bought, and the one reliable
 * way to keep that true is for this screen to have no say in it. It shows
 * what will be sent; it cannot edit it.
 */

export interface OrderStatusDialogProps {
  open: boolean;
  customer: {
    id: string;
    name: string;
    contactName?: string | null;
    email?: string | null;
    phone?: string | null;
  };
  /** The person sending, for the sign-off. */
  senderName: string;
  companyName?: string;
  /** Prefilled when opened from an order row; typed otherwise. */
  orderRef?: string;
  items?: readonly string[];
  sending?: boolean;
  /** Null until the mailbox lookup comes back; absent means not connected. */
  mailbox?: { email: string } | null;
  onClose: () => void;
  onSend: (req: {
    customerId: string;
    to: string;
    phone: string;
    fields: OrderStatusFields;
  }) => void;
}

const blankKey = (): ActivationKey => ({ product: "", key: "" });

export function OrderStatusDialog({
  open, customer, senderName, companyName = "", orderRef = "", items = [],
  sending = false, mailbox, onClose, onSend,
}: OrderStatusDialogProps) {
  const [stage, setStage] = useState<OrderStage>("processing");
  const [ref, setRef] = useState(orderRef);
  const [lines, setLines] = useState(items.join("\n"));
  const [keys, setKeys] = useState<ActivationKey[]>([blankKey()]);
  const [redemption, setRedemption] = useState("");
  const [to, setTo] = useState(customer.email ?? "");
  const [nudge, setNudge] = useState(true);

  /* Reopening for a different customer must not carry the last one's
     keys across. A credential left in a form is a credential sent to the
     wrong company. */
  /* DEPEND ON THE TEXT, NOT THE ARRAY. `items` is a prop whose identity
     changes on every render of the parent — a default `[]`, or a fresh
     `.map()` upstream — so listing it here re-runs this effect every
     render, which calls setState, which renders again. The first version
     of this file did exactly that and hung the dialog. The joined string
     compares by value, so the effect runs when the items really change
     and not otherwise. */
  const itemText = items.join("\n");
  useEffect(() => {
    if (!open) return;
    setStage("processing");
    setRef(orderRef);
    setLines(itemText);
    setKeys([blankKey()]);
    setRedemption("");
    setTo(customer.email ?? "");
    setNudge(true);
  }, [open, customer.id, customer.email, orderRef, itemText]);

  const fields: OrderStatusFields = useMemo(() => ({
    customerName: customer.name,
    contactName: customer.contactName ?? "",
    orderRef: ref,
    items: lines.split("\n").map((l) => l.trim()).filter(Boolean),
    stage,
    keys: stage === "completed" ? keys : [],
    redemption: stage === "completed" ? redemption : "",
    senderName,
  }), [customer.name, customer.contactName, ref, lines, stage, keys, redemption, senderName]);

  const problem = problemWith({ ...fields, keys });
  const live = usableKeys(keys);
  const phone = String(customer.phone ?? "").trim();
  const canSend = Boolean(to.trim()) && !problem && !sending;

  const setKeyAt = (i: number, patch: Partial<ActivationKey>) =>
    setKeys((prev) => prev.map((k, n) => (n === i ? { ...k, ...patch } : k)));

  const send = () => onSend({
    customerId: customer.id,
    to: to.trim(),
    phone: nudge ? phone : "",
    fields,
  });

  return (
    /* onSubmit so Ctrl/Cmd+Enter reaches Send from any field, gated by the
       same condition as the button — see ModalProps. */
    <Modal
      open={open}
      onClose={onClose}
      title="Tell the customer where their order is"
      onSubmit={send}
      canSubmit={canSend}
    >
      <div style={{ display: "grid", gap: 14 }}>
        <Field label="What has happened">
          <Select value={stage} onChange={(e) => setStage(e.target.value as OrderStage)}>
            <option value="processing">Order confirmed — it is with the vendor</option>
            <option value="completed">Order complete — it is theirs</option>
          </Select>
        </Field>

        <Field label="Our reference" hint="Printed in the subject, so their reply threads to the order.">
          <Input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="SO/26-27/0042" />
        </Field>

        <Field label="What they bought" hint="One per line. Leave empty to say nothing about the items.">
          <Textarea rows={3} value={lines} onChange={(e) => setLines(e.target.value)} />
        </Field>

        {/* ── the licences, on a completion only ───────────────────── */}
        {stage === "completed" ? (
          <div style={{ border: "1px solid #E6E8EC", borderRadius: 8, padding: 14, display: "grid", gap: 12 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <strong style={{ fontSize: 13 }}>Activation keys</strong>
              <Chip tone="neutral">optional</Chip>
            </div>
            <p className="field-hint" style={{ margin: 0 }}>
              Kept against this customer so you can look up later what went to whom. Only an
              Admin or Manager can read them back, and the timeline shows the last four
              characters only.
            </p>

            {keys.map((k, i) => (
              <div key={i} style={{ display: "flex", gap: 8 }}>
                <Input
                  placeholder="What it is for"
                  aria-label={`Product ${i + 1}`}
                  value={k.product}
                  onChange={(e) => setKeyAt(i, { product: e.target.value })}
                  style={{ flex: "1 1 40%", minWidth: 0 }}
                />
                <Input
                  placeholder="Activation key"
                  aria-label={`Activation key ${i + 1}`}
                  value={k.key}
                  onChange={(e) => setKeyAt(i, { key: e.target.value })}
                  style={{ flex: "1 1 60%", minWidth: 0, fontFamily: "Consolas, Menlo, monospace" }}
                />
                {keys.length > 1 ? (
                  <Button tone="quiet" onClick={() => setKeys((p) => p.filter((_, n) => n !== i))}>
                    Remove
                  </Button>
                ) : null}
              </div>
            ))}
            <div>
              <Button tone="quiet" onClick={() => setKeys((p) => [...p, blankKey()])}>
                Add another key
              </Button>
            </div>

            <Field
              label="How to redeem"
              hint="Your own words. Nothing is filled in for you, because vendor portals move and a dead link here is worse than none."
            >
              <Textarea
                rows={3}
                value={redemption}
                placeholder={REDEMPTION_PLACEHOLDER}
                onChange={(e) => setRedemption(e.target.value)}
              />
            </Field>
          </div>
        ) : null}

        <Field label="Send to" error={to.trim() ? undefined : "An email address is needed."}>
          <Input value={to} onChange={(e) => setTo(e.target.value)} placeholder="name@company.com" />
        </Field>

        {phone ? (
          <label style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 13 }}>
            <input type="checkbox" checked={nudge} onChange={(e) => setNudge(e.target.checked)} />
            <span>
              Also send a short WhatsApp note to {phone} saying the email has arrived.
              <span className="field-hint" style={{ display: "block" }}>
                It carries no key and does not name what was bought: “{whatsAppNudge(fields, companyName)}”
              </span>
            </span>
          </label>
        ) : null}

        {/* ── what will actually arrive ────────────────────────────── */}
        <Field label="The email, as it will read">
          <div style={{
            border: "1px solid #E6E8EC", borderRadius: 8, padding: 14,
            background: "#FAFBFC", fontSize: 13, whiteSpace: "pre-wrap",
          }}>
            <div style={{ fontWeight: 700, marginBottom: 8 }}>
              {orderStatusSubject(fields, companyName)}
            </div>
            {orderStatusBody(fields)}
            {live.length ? (
              <div style={{ marginTop: 12, paddingTop: 12, borderTop: "1px solid #E6E8EC" }}>
                <div style={{ fontWeight: 700, marginBottom: 6 }}>
                  Your activation {live.length === 1 ? "key" : "keys"}
                </div>
                {live.map((k, i) => (
                  <div key={i} style={{ fontFamily: "Consolas, Menlo, monospace" }}>
                    {k.product ? `${k.product}: ` : ""}{k.key}
                  </div>
                ))}
                {redemption.trim() ? (
                  <div style={{ marginTop: 10 }}>
                    <strong>How to redeem</strong>
                    {"\n"}{redemption.trim()}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </Field>

        {problem ? <div className="notice notice-warn"><span>{problem}</span></div> : null}
        {mailbox === null ? (
          <div className="notice notice-warn">
            <span>No mailbox is connected, so this cannot be sent yet.</span>
          </div>
        ) : null}

        <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}>
          <Button tone="quiet" onClick={onClose}>Cancel</Button>
          <Button tone="primary" disabled={!canSend} loading={sending} loadingLabel="Sending…" onClick={send}>
            Send
          </Button>
        </div>
      </div>
    </Modal>
  );
}

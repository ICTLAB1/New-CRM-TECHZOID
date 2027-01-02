import { useMemo, useState } from "react";
import { PageHead } from "../../app/AppShell";
import { Button, Card, Chip, Empty, Input, StatTile, SummaryBar, Tabs } from "../../components/primitives";
import { SearchSelect } from "../../components/SearchSelect";
import { customerSubtitle } from "../../domain/customers/search";

/** What this screen needs of a customer: enough to send to them, and enough
 *  to find them in the picker. */
export interface CustomerChoice {
  id: string;
  company?: string;
  email?: string;
  ccEmails?: string;
  code?: string;
  contact?: string;
  phone?: string;
  gstin?: string;
  city?: string;
  state?: string;
}
import { Confirm, Modal } from "../../components/Modal";
import { Field, Select } from "../../components/primitives";
import { useToast } from "../../components/Toast";
import {
  daysLeft, dueForRenewal, expiryLabel, expiryTone, isPerpetual, normalizeSubscription,
  RENEWAL_STAGES, setSubscriptionType, SUB_BILLING, SUB_STATUSES, SUB_TYPES, SUB_VENDORS,
  valueAtRisk, type Subscription,
} from "../../domain/subscriptions/expiry";
import { blankSubscription, saveSubscription } from "../../domain/subscriptions/save";
import { inrList, inrShort } from "../../domain/currency/format";
import { fmtDate } from "../../domain/dates";
import { SendWhatsAppDialog } from "../whatsapp/SendWhatsAppDialog";
import { SendRenewalEmailDialog } from "./SendRenewalEmailDialog";
import { WHATSAPP_FOR } from "../../data/whatsapp";

/**
 * Subscriptions and renewals on one screen.
 *
 * v1 had three: a dashboard, a pipeline and a calendar. They read the same
 * records and answered the same question — what is about to lapse and what
 * is it worth — so this is one screen with windows across the top. The
 * calendar earned its place least: a list sorted by days remaining says the
 * same thing in a tenth of the space.
 */
export function RenewalsScreen({
  subscriptions, customers, onChange, openId, companyId, currentUser,
}: {
  /** Open one subscription on arrival (from the header search). */
  openId?: string;
  subscriptions: Subscription[];
  /** `email` and `ccEmails` are read so the send dialog can say where
   *  the reminder goes and who is copied, rather than sending somebody
   *  to another screen to find out. */
  /* The fields the renewal screen reads, plus the ones its customer picker
     searches on — a renewal is looked up the same way a quotation's
     customer is, by whatever the person has to hand. */
  customers: CustomerChoice[];
  /** Which company's WhatsApp account a renewal notice goes out on. */
  companyId?: string | null;
  /**
   * Who a new subscription belongs to.
   *
   * NOT OPTIONAL, and not defaulted. `owner_id` on the table is a NOT NULL
   * uuid, so a record created without a real one does not fail a validation
   * somewhere polite — Postgres refuses the empty string with "invalid
   * input syntax for type uuid", which is a 22P02 and reaches the person as
   * the generic "that change couldn't be saved". It is also what row-level
   * security reads to decide who may ever see the row again.
   */
  currentUser: { id: string };
  onChange: (subs: Subscription[]) => void;
}) {
  const toast = useToast();
  const [window, setWindow] = useState("30");
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<Subscription | null>(() => subscriptions.find((s) => s.id === openId) ?? null);
  /* The subscription a renewal notice is being sent about. */
  const [waSub, setWaSub] = useState<Subscription | null>(null);
  /* The subscription a renewal reminder is being emailed about. */
  const [emailSub, setEmailSub] = useState<Subscription | null>(null);
  /* The subscription about to be marked Lost, held while the confirmation
     is up. Confirmed rather than one-click because the consequence is
     silence: nothing visibly happens, and three reminders that would have
     gone out simply never do. */
  const [stopping, setStopping] = useState<Subscription | null>(null);

  const windows = [7, 30, 90] as const;

  /* A licence bought outright is not a subscription and never lapses, so it
     has no business in a list whose whole job is what runs out and when. It
     is not hidden either — a record nobody can reach is a record nobody can
     correct — it gets its own tab, and the count in the tile points at it. */
  const perpetual = useMemo(() => subscriptions.filter(isPerpetual), [subscriptions]);
  const termed = useMemo(() => subscriptions.filter((s) => !isPerpetual(s)), [subscriptions]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const base = window === "perpetual"
      ? [...perpetual].sort((a, b) => (a.customerName ?? "").localeCompare(b.customerName ?? ""))
      : window === "all"
        ? [...termed].sort((a, b) => daysLeft(a) - daysLeft(b))
        : dueForRenewal(subscriptions, Number(window));
    if (!q) return base;
    return base.filter((s) => [s.customerName, s.product, s.vendor].some((v) => (v ?? "").toLowerCase().includes(q)));
  }, [subscriptions, perpetual, termed, window, query]);

  const save = (raw: Subscription) => {
    /* Normalising and placing the row is one rule, shared with the
       customer account's own Add subscription — see
       src/domain/subscriptions/save.ts for why it is not written twice. */
    onChange(saveSubscription(subscriptions, raw));
    setEditing(null);
    toast("Subscription saved.", "good");
  };

  /**
   * Move one subscription's renewal stage without opening the editor.
   *
   * "Lost" IS THE SWITCH THAT STOPS THE REMINDERS. It always has been —
   * `chasable()` in netlify/lib/renewalSchedule.mjs refuses to chase a
   * subscription marked Lost, and the owner's morning note says why. What
   * was missing is any way to reach it from here: the stage lived in a
   * dropdown four fields down inside Edit, so a deal lost to a competitor
   * went on being chased for another month because nobody knew where to
   * go and say so.
   */
  const setStage = (sub: Subscription, renewalStage: string, note: string) => {
    const next = normalizeSubscription({ ...sub, renewalStage });
    onChange(subscriptions.map((s) => (s.id === next.id ? next : s)));
    setStopping(null);
    toast(note, "good");
  };

  return (
    <main className="page">
      <PageHead
        title="Subscriptions & renewals"
        sub="What is about to lapse, and what it is worth."
        actions={
          <Button tone="primary" onClick={() => setEditing(blankSubscription(currentUser.id))}>
            New subscription
          </Button>
        }
      />

      <div style={{ marginBottom: "var(--gap-wide)" }}>
        <SummaryBar columns={4}>
          <StatTile label="Due in 7 days" value={String(dueForRenewal(subscriptions, 7).length)} meta={inrShort(valueAtRisk(subscriptions, 7))} tone="bad" />
          <StatTile label="Due in 30 days" value={String(dueForRenewal(subscriptions, 30).length)} meta={inrShort(valueAtRisk(subscriptions, 30))} tone="warn" />
          <StatTile label="Due in 90 days" value={String(dueForRenewal(subscriptions, 90).length)} meta={inrShort(valueAtRisk(subscriptions, 90))} />
          <StatTile label="Under management" value={String(subscriptions.length)} meta={`${termed.length} with a term · ${perpetual.length} perpetual`} />
        </SummaryBar>
      </div>

      <Card padded={false}>
        <div style={{ padding: "0 var(--gap-wide)" }}>
          <Tabs
            active={window}
            onChange={setWindow}
            tabs={[
              ...windows.map((w) => ({ id: String(w), label: `Next ${w} days`, count: dueForRenewal(subscriptions, w).length })),
              { id: "all", label: "All subscriptions", count: termed.length },
              { id: "perpetual", label: "Perpetual licences", count: perpetual.length },
            ]}
          />
        </div>

        <div className="row wrap" style={{ padding: "var(--gap) var(--gap-wide)" }}>
          <Input style={{ maxWidth: 280 }} placeholder="Search customer, product, vendor…" value={query} onChange={(e) => setQuery(e.target.value)} />
          <span className="grow" />
          <span className="field-hint">{shown.length} shown</span>
        </div>

        {shown.length === 0 ? (
          <Empty
            title={window === "perpetual" ? "No perpetual licences" : "Nothing due in this window"}
            body={
              window === "perpetual"
                ? "Licences bought outright appear here. Set a subscription's Type to Perpetual and it moves off the renewal windows."
                : "Widen the window, or add the subscriptions you manage so they start appearing here before they lapse."
            }
          />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th style={{ width: 4 }} />
                  <th>Customer</th><th>Product</th><th>Vendor</th><th>Expires</th>
                  <th>Countdown</th><th>Renewal stage</th><th className="num">Value</th><th />
                </tr>
              </thead>
              <tbody>
                {shown.map((s) => {
                  const tone = expiryTone(s);
                  return (
                    <tr key={s.id} className={tone === "bad" ? "needs-bad" : tone === "warn" ? "needs-warn" : undefined}>
                      <td className="edge-cell" />
                      <td data-head className="strong">{s.customerName || "—"}</td>
                      <td data-label="Product">{s.product || "—"}</td>
                      <td data-label="Vendor" className="muted">{s.vendor || "—"}</td>
                      <td data-label="Expires" className="muted">{isPerpetual(s) ? "—" : fmtDate(s.expiryDate)}</td>
                      <td data-label="Status"><Chip tone={tone}>{expiryLabel(s)}</Chip></td>
                      {/* A lost renewal is called out rather than printed
                          as one more word in grey, because it is the one
                          stage that changes what the CRM does on its own:
                          no reminder goes out for it again. */}
                      <td data-label="Stage" className="muted">
                        {isPerpetual(s)
                          ? "—"
                          : s.renewalStage === "Lost"
                            ? <Chip>Lost · not chased</Chip>
                            : s.renewalStage || "—"}
                      </td>
                      <td data-label="Value" className="num strong">{s.sellPrice ? inrList(s.sellPrice) : "—"}</td>
                      <td data-actions>
                        <span className="row-tight">
                          {/* The approved renewal notice, shown before it is
                              sent. The daily job sends this on its own 30
                              days out; this is for sending it again, or
                              earlier, after a conversation. */}
                          {/* NOT ON A PERPETUAL LICENCE. It does not
                              renew, so there is no reminder to send and
                              no step to send it at — the same rule the
                              job applies in chasable(). */}
                          {isPerpetual(s) ? null : (
                            <Button size="sm" tone="quiet" onClick={() => setEmailSub(s)}>Email</Button>
                          )}
                          <Button size="sm" tone="quiet" onClick={() => setWaSub(s)}>WhatsApp</Button>
                          {/* STOP CHASING THIS ONE — the renewal went
                              elsewhere, or the customer is not renewing.
                              Not offered on a perpetual licence, which is
                              never chased in the first place. Reversible
                              from the same spot, because a deal written
                              off and then recovered is ordinary. */}
                          {isPerpetual(s) ? null : (
                            s.renewalStage === "Lost"
                              ? (
                                <Button
                                  size="sm"
                                  tone="quiet"
                                  onClick={() => setStage(s, "Upcoming", "Reminders back on for this renewal.")}
                                >
                                  Resume
                                </Button>
                              )
                              : <Button size="sm" tone="quiet" onClick={() => setStopping(s)}>Stop</Button>
                          )}
                          <Button size="sm" tone="quiet" onClick={() => setEditing(s)}>Edit</Button>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {waSub ? (
        <SendWhatsAppDialog
          open
          onClose={() => setWaSub(null)}
          companyId={companyId ?? null}
          templates={WHATSAPP_FOR["subscription"] ?? []}
          recordType="subscription"
          recordId={waSub.id}
          customerId={waSub.customerId || undefined}
        />
      ) : null}

      {emailSub ? (() => {
        const c = customers.find((x) => x.id === emailSub.customerId);
        return (
          <SendRenewalEmailDialog
            sub={emailSub}
            daysLeft={daysLeft(emailSub)}
            customerEmail={c?.email}
            ccOnFile={c?.ccEmails}
            onClose={() => setEmailSub(null)}
          />
        );
      })() : null}

      <Confirm
        open={stopping !== null}
        title="Stop chasing this renewal?"
        tone="danger"
        confirmLabel="Stop reminders"
        body={
          <div className="stack">
            <p style={{ margin: 0 }}>
              <strong>{stopping?.product || "This subscription"}</strong>
              {stopping?.customerName ? <> &mdash; {stopping.customerName}</> : null}
            </p>
            <p style={{ margin: 0 }}>
              It will be marked <strong>Lost</strong>, and no renewal reminder will be sent for it
              again &mdash; not the 60, 30 or 7 day email, and not the WhatsApp. It stays on this
              screen and you can start again at any time with <strong>Resume</strong>.
            </p>
          </div>
        }
        onCancel={() => setStopping(null)}
        onConfirm={() => stopping && setStage(stopping, "Lost", "Marked Lost. No more reminders for this renewal.")}
      />

      {editing ? (
        <SubscriptionModal
          sub={editing}
          customers={customers}
          onSave={save}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </main>
  );
}

/**
 * The one subscription editor.
 *
 * EXPORTED so a customer's own account can raise a subscription through
 * the same form rather than growing a second one. A second form is a
 * second set of field rules, a second place the perpetual question gets
 * asked differently, and a second thing to keep in step with the vendor
 * and billing lists.
 */
export function SubscriptionModal({
  sub, customers, onSave, onClose, lockCustomer,
}: {
  sub: Subscription;
  /** Raised from that customer's own account, so the picker becomes a
   *  statement of fact. Asking which customer, on their account, is
   *  asking a question the screen can already see the answer to — and
   *  leaves room to file the record against the wrong one. */
  lockCustomer?: boolean;
  /** `email` and `ccEmails` are read so the send dialog can say where
   *  the reminder goes and who is copied, rather than sending somebody
   *  to another screen to find out. */
  /* The fields the renewal screen reads, plus the ones its customer picker
     searches on — a renewal is looked up the same way a quotation's
     customer is, by whatever the person has to hand. */
  customers: CustomerChoice[];
  onSave: (s: Subscription) => void;
  onClose: () => void;
}) {
  const [s, setS] = useState(sub);
  const set = <K extends keyof Subscription>(k: K) => (e: { target: { value: string } }) =>
    setS((cur) => ({ ...cur, [k]: e.target.value }));

  /* Either field can say "bought outright", so both are asked. Whichever one
     it was, the term fields below stop being answerable — and go with it. */
  const perpetual = isPerpetual(s);

  return (
    <Modal
      open
      side
      title={s.product || "New subscription"}
      description={
        perpetual
          ? "Bought outright. No expiry, no renewal."
          : s.expiryDate ? expiryLabel(s) : "No expiry date yet."
      }
      onClose={onClose}
      footer={<><Button tone="quiet" onClick={onClose}>Cancel</Button><Button tone="primary" onClick={() => onSave(s)}>Save</Button></>}
    >
      <div className="stack">
        <Field label="Customer">
          {lockCustomer ? (
            /* Ink, not muted: this is a statement of fact, and grey
               reads as a placeholder or a disabled field — as if the
               name had failed to load rather than been decided. */
            <p style={{ margin: 0, fontWeight: 620, fontSize: 15 }}>
              {s.customerName || "(this customer)"}
            </p>
          ) : (
          <SearchSelect
            value={s.customerId ?? ""}
            options={customers.map((c) => ({
              value: c.id,
              label: c.company || "(no name)",
              hint: customerSubtitle(c),
              keywords: [c.email, c.phone, c.gstin, c.state].filter(Boolean).join(" "),
            }))}
            title="Choose a customer"
            emptyLabel="Select a customer…"
            searchHint="Name, contact, city, GSTIN or customer ID"
            onChange={(id) => {
              const c = customers.find((x) => x.id === id);
              setS((cur) => ({ ...cur, customerId: id, customerName: c?.company ?? "" }));
            }}
          />
          )}
        </Field>
        <Field label="Product"><Input value={s.product ?? ""} onChange={set("product")} /></Field>
        <div className="grid grid-2">
          <Field label="Vendor">
            <Select value={s.vendor ?? ""} onChange={set("vendor")}>
              <option value="">—</option>
              {SUB_VENDORS.map((v) => <option key={v}>{v}</option>)}
            </Select>
          </Field>
          <Field label="Type">
            <Select
              value={s.type ?? ""}
              onChange={(e) => setS((cur) => setSubscriptionType(cur, e.target.value))}
            >
              <option value="">—</option>
              {SUB_TYPES.map((v) => <option key={v}>{v}</option>)}
            </Select>
          </Field>
          <Field label="Billing">
            <Select value={s.billing ?? ""} onChange={set("billing")}>
              <option value="">—</option>
              {SUB_BILLING.map((v) => <option key={v}>{v}</option>)}
            </Select>
          </Field>
          <Field label="Seats"><Input numeric value={String(s.seats ?? "")} onChange={set("seats")} /></Field>
          <Field label="Starts"><Input type="date" value={s.startDate ?? ""} onChange={set("startDate")} /></Field>
          <Field
            label="Expires"
            hint={
              perpetual
                ? "A perpetual licence does not expire. Change Type or Status to give it a term."
                : "Leave blank for a perpetual licence."
            }
          >
            <Input
              type="date"
              value={perpetual ? "" : s.expiryDate ?? ""}
              disabled={perpetual}
              onChange={set("expiryDate")}
            />
          </Field>
          <Field label="Selling price"><Input numeric value={String(s.sellPrice ?? "")} onChange={set("sellPrice")} /></Field>
          <Field label="Status">
            <Select
              value={s.status ?? "Active"}
              onChange={(e) => setS((cur) => normalizeSubscription({ ...cur, status: e.target.value }))}
            >
              {SUB_STATUSES.map((v) => <option key={v}>{v}</option>)}
            </Select>
          </Field>
          <Field label="Renewal stage" hint={perpetual ? "Nothing to renew." : undefined}>
            <Select value={s.renewalStage ?? "Upcoming"} disabled={perpetual} onChange={set("renewalStage")}>
              <option value="">—</option>
              {RENEWAL_STAGES.map((v) => <option key={v}>{v}</option>)}
            </Select>
          </Field>
        </div>
      </div>
    </Modal>
  );
}

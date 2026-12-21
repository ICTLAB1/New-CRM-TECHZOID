import { useEffect, useMemo, useState } from "react";

import { PageHead } from "../../app/AppShell";
import { Button, Card, Chip, Empty } from "../../components/primitives";
import { useToast } from "../../components/Toast";
import { fmtDate } from "../../domain/dates";
import { hasClosed, type Requisition } from "../../domain/purchasing/requisition";
import type { Vendor } from "../../domain/purchasing/vendor";
import {
  blankRequisition, invitesFor, listRequisitions, requisitionsAvailable,
  saveRequisition, sendRequisition, type Invite, type SendOutcome,
} from "../../data/requisitions";
import { listVendors } from "../../data/vendors";
import { markQuotesAwarded, quotesFor, type StoredQuote } from "../../data/requisitionQuotes";
import type { DraftOrder } from "../../domain/purchasing/award";
import { RequisitionEditor } from "./RequisitionEditor";
import { QuoteComparison } from "./QuoteComparison";

/**
 * Requirements: what we need to buy, and who was asked for a price.
 *
 * ── WHAT ASKED FOR ───────────────────────────────────────────────────
 *
 * "कुछ भी बाय करने के लिए परचेज ऑर्डर प्लेस करना होगा" — nothing is bought
 * without a purchase order. A requirement is the step before that: it
 * goes to several suppliers at once, they answer with prices, and the
 * best one becomes the order. It promises nobody anything, which is why
 * every word of what goes out says "request for prices" and never
 * "order".
 *
 * ── AFTER SENDING, THE SCREEN TELLS THE TRUTH ────────────────────────
 *
 * Who was reached, by which channel, and who was not. "Sent to 6
 * suppliers" when two of them silently failed is the sentence that makes
 * somebody wait a week for a price nobody ever asked for.
 */

const uid = (): string => `rq-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
const today = (): string => new Date().toISOString().slice(0, 10);

export interface RequisitionsScreenProps {
  companyId: string | null;
  currentUser: { id: string; name: string; role?: string; phone?: string };
  settings?: Record<string, unknown>;
  onOpenSuppliers?: () => void;
  /**
   * Turn the awarded lines into purchase orders.
   *
   * WRITTEN BY THE WORKBENCH, not here: a purchase order is a document
   * in the same list the Purchase orders screen edits and saves, and a
   * second path that wrote them would be a second place for the
   * numbering, the approval rule and the company's own details to drift
   * apart. This screen decides WHAT is ordered; the workbench raises it.
   *
   * Returns the orders it actually saved, so the award is only recorded
   * once they exist.
   */
  onRaiseOrders?: (orders: readonly DraftOrder[], req: Requisition, vendors: readonly Vendor[]) => Promise<number>;
}

export function RequisitionsScreen({ companyId, currentUser, settings = {}, onOpenSuppliers, onRaiseOrders }: RequisitionsScreenProps) {
  const toast = useToast();
  const [reqs, setReqs] = useState<Requisition[] | null>(null);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [problem, setProblem] = useState("");
  const [editing, setEditing] = useState<Requisition | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [outcome, setOutcome] = useState<SendOutcome | null>(null);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [reloads, setReloads] = useState(0);
  const [quotes, setQuotes] = useState<StoredQuote[] | null>(null);
  const [raising, setRaising] = useState(false);

  const companyName = String((settings["company"] as { name?: string } | undefined)?.name ?? "").trim()
    || "TechZoid Technologies";

  useEffect(() => {
    let live = true;
    setProblem("");
    void Promise.all([listRequisitions(companyId), listVendors(companyId)])
      .then(([r, v]) => { if (live) { setReqs(r); setVendors(v); } })
      .catch((e: unknown) => {
        if (!live) return;
        setReqs([]);
        setProblem(e instanceof Error ? e.message : "The requirements could not be read.");
      });
    return () => { live = false; };
  }, [companyId, reloads]);

  useEffect(() => {
    const id = editing?.id;
    if (!id || editing?.state === "draft") { setInvites([]); setQuotes(null); return; }
    let live = true;
    void invitesFor(id).then((rows) => { if (live) setInvites(rows); }).catch(() => {});
    /* The answers, for the comparison. A salesperson's read comes back
       empty by row-level security — these are costs — so an error here
       leaves the card saying nobody has answered rather than throwing
       the whole screen away. */
    setQuotes(null);
    void quotesFor(id).then((rows) => { if (live) setQuotes(rows); }).catch(() => { if (live) setQuotes([]); });
    return () => { live = false; };
  }, [editing?.id, editing?.state, outcome, reloads]);

  const start = () => {
    setOutcome(null);
    setChosen(new Set());
    setEditing(blankRequisition(currentUser.id, uid(), today()));
  };

  const save = async (req: Requisition): Promise<Requisition | null> => {
    setSaving(true);
    try {
      const saved = await saveRequisition(req, companyId);
      setEditing(saved);
      setReloads((n) => n + 1);
      return saved;
    } catch (e) {
      toast(e instanceof Error ? e.message : "That did not save.", "bad");
      return null;
    } finally {
      setSaving(false);
    }
  };

  /* SAVED BEFORE IT IS SENT, always. The endpoint reads the requirement
     from the database to compose the message, so sending an unsaved
     draft would send an empty one. */
  const send = async (req: Requisition) => {
    const saved = await save(req);
    if (!saved) return;
    setSaving(true);
    try {
      const got = await sendRequisition({
        requisitionId: saved.id,
        vendorIds: [...chosen],
        companyName,
        buyerName: currentUser.name,
        buyerPhone: currentUser.phone,
      });
      setOutcome(got);
      toast(got.summary, got.results.some((r) => r.reached) ? "good" : "warn");
      setReloads((n) => n + 1);
    } catch (e) {
      toast(e instanceof Error ? e.message : "It could not be sent.", "bad");
    } finally {
      setSaving(false);
    }
  };

  const answered = useMemo(() => invites.filter((i) => i.respondedAt).length, [invites]);

  /**
   * Raise the orders, then record the award.
   *
   * IN THAT ORDER, AND IT MATTERS. The purchase orders are what commit
   * this company to the money; the mark on the quotes is a record of
   * why they were raised. Marking first and then failing to raise would
   * leave a requirement that says it was awarded with nothing to show
   * for it — and the comparison would stop offering the award that was
   * never actually made.
   *
   * A mark that fails after the orders exist is REPORTED, not undone.
   * The orders are real by then and deleting them would be worse than a
   * requirement whose state is a step behind.
   */
  const raise = async (orders: readonly DraftOrder[], req: Requisition) => {
    if (!onRaiseOrders) return;
    setRaising(true);
    try {
      const made = await onRaiseOrders(orders, req, vendors);
      toast(
        made === 1 ? "One purchase order raised, as a draft." : `${made} purchase orders raised, as drafts.`,
        "good",
      );

      const quoteIds = orders.map((o) => o.quoteId).filter((id): id is string => Boolean(id));
      try {
        await markQuotesAwarded(quoteIds, currentUser.id);
        const awarded = { ...req, state: "awarded" as const };
        await saveRequisition(awarded, companyId);
        setEditing(awarded);
        setReloads((n) => n + 1);
      } catch (e) {
        toast(e instanceof Error ? e.message : "The orders were raised, but the requirement could not be marked awarded.", "warn");
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : "The purchase orders could not be raised.", "bad");
    } finally {
      setRaising(false);
    }
  };

  if (editing) {
    return (
      <main className="page">
        <PageHead
          title={editing.state === "draft" ? "New requirement" : `Requirement ${editing.number || ""}`.trim()}
          sub="Ask several suppliers for a price on the same thing, and compare what comes back."
          actions={<Button tone="default" onClick={() => { setEditing(null); setOutcome(null); }}>Back to the list</Button>}
        />

        {outcome ? (
          <Card title="What happened">
            <p style={{ marginTop: 0 }}><strong>{outcome.summary}</strong></p>

            {!outcome.linksWorked ? (
              <p className="field-hint">
                The suppliers were emailed, but <strong>without a link to answer on</strong>: the
                site address is not configured on the API, so no link could be built. Set
                CRM_PUBLIC_URL and send again.
              </p>
            ) : null}

            {outcome.results.length > 0 ? (
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>Supplier</th><th>Emailed</th><th>Trouble</th></tr></thead>
                  <tbody>
                    {outcome.results.map((r) => (
                      <tr key={r.vendorId}>
                        <td data-head className="strong">{r.vendorName}</td>
                        <td data-label="Emailed">
                          {r.emailed.length
                            ? <Chip tone="good">{r.emailed.join(", ")}</Chip>
                            : <Chip tone="bad">not reached</Chip>}
                        </td>
                        <td data-label="Trouble" className="muted">{r.problems.join("; ") || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}

            {/* WHATSAPP IS SENT BY THE BUYER, NOT BY US. Meta only
                delivers a business-initiated message from a template it
                has approved, and a requirement is free text that changes
                every time. These open WhatsApp with the message already
                written, so the buyer presses send. */}
            {outcome.whatsapp.length > 0 ? (
              <>
                <h3 style={{ fontSize: "var(--t-mid)", marginBottom: 6 }}>Send it on WhatsApp too</h3>
                <p className="field-hint" style={{ marginTop: 0 }}>
                  WhatsApp will not deliver a free-text message from a business automatically, so
                  these open it with the message already written — you press send. A distributor's
                  desk reads WhatsApp all day.
                </p>
                <div className="row-tight wrap">
                  {outcome.whatsapp.map((w) => (
                    <a
                      key={`${w.vendorId}-${w.phone}`}
                      className="btn btn-default btn-sm"
                      href={w.link}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {w.vendorName} · {w.phone}
                    </a>
                  ))}
                </div>
              </>
            ) : null}
          </Card>
        ) : null}

        {invites.length > 0 ? (
          <Card title="Who was asked" actions={<Chip tone={answered ? "good" : "neutral"}>{answered} of {invites.length} answered</Chip>}>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Supplier</th><th>Sent to</th><th>Sent</th><th>Opened</th><th>Answered</th></tr></thead>
                <tbody>
                  {invites.map((i) => {
                    const v = vendors.find((x) => x.id === i.vendorId);
                    return (
                      <tr key={i.vendorId}>
                        <td data-head className="strong">{v?.name || i.vendorId}</td>
                        <td data-label="Sent to" className="muted">{i.sentTo || "—"}</td>
                        <td data-label="Sent" className="muted">{fmtDate(i.sentAt?.slice(0, 10))}</td>
                        <td data-label="Opened" className="muted">{i.openedAt ? fmtDate(i.openedAt.slice(0, 10)) : "—"}</td>
                        <td data-label="Answered">
                          {i.respondedAt ? <Chip tone="good">{fmtDate(i.respondedAt.slice(0, 10))}</Chip> : <Chip tone="neutral">Waiting</Chip>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        ) : null}

        {/* THE COMPARISON SITS ABOVE THE EDITOR, because by the time
            answers are in, reading them is what somebody opened this
            requirement to do. A draft has nothing to compare. */}
        {editing.state !== "draft" ? (
          <QuoteComparison
            req={editing}
            quotes={quotes ?? []}
            loading={quotes === null}
            raising={raising}
            onRaise={(orders) => void raise(orders, editing)}
          />
        ) : null}

        <RequisitionEditor
          req={editing}
          vendors={vendors}
          companyName={companyName}
          buyer={{ name: currentUser.name, phone: currentUser.phone }}
          chosen={chosen}
          onChange={setEditing}
          onChoose={setChosen}
          saving={saving}
          onSave={() => { void save(editing).then((s) => { if (s) toast("Saved as a draft.", "good"); }); }}
          onSend={() => void send(editing)}
        />
      </main>
    );
  }

  return (
    <main className="page">
      <PageHead
        title="Requirements"
        sub="Ask several suppliers for a price on the same thing, and compare what comes back."
        actions={<Button tone="primary" onClick={start}>New requirement</Button>}
      />

      {!requisitionsAvailable() ? (
        <Card>
          <p className="muted" style={{ margin: 0 }}>
            Requirements need a deployed workspace — there is nowhere to keep them here, and
            nothing can actually be sent from a preview.
          </p>
        </Card>
      ) : null}

      {problem ? <Card><p className="muted" style={{ margin: 0 }}>{problem}</p></Card> : null}

      <Card title="Raised so far">
        {reqs === null ? (
          <p className="muted">Reading…</p>
        ) : reqs.length === 0 ? (
          <Empty
            title="Nothing asked for yet"
            body={vendors.length === 0
              ? "A requirement goes to suppliers, and there are none on file yet."
              : "Raise one, choose who to ask, and the prices come back here."}
            action={vendors.length === 0 && onOpenSuppliers
              ? <Button tone="primary" onClick={onOpenSuppliers}>Go to suppliers</Button>
              : <Button tone="primary" onClick={start}>New requirement</Button>}
          />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>Requirement</th><th>What</th><th>Reply by</th><th>State</th><th /></tr>
              </thead>
              <tbody>
                {reqs.map((r) => {
                  const closed = hasClosed(r, today());
                  return (
                    <tr key={r.id}>
                      <td data-head className="strong">
                        <button
                          type="button"
                          className="row-open"
                          onClick={() => { setOutcome(null); setChosen(new Set()); setEditing(r); }}
                        >
                          {r.number || "Draft"}
                        </button>
                      </td>
                      <td data-label="What" className="muted">
                        {(r.lines ?? []).length
                          ? `${(r.lines ?? []).length} line${(r.lines ?? []).length === 1 ? "" : "s"}`
                          : "—"}
                      </td>
                      <td data-label="Reply by" className={closed ? "" : "muted"} style={closed ? { color: "var(--warn)" } : undefined}>
                        {r.closesAt ? fmtDate(r.closesAt) : "—"}
                      </td>
                      <td data-label="State">
                        <Chip tone={r.state === "awarded" ? "good" : r.state === "cancelled" ? "bad" : r.state === "sent" ? "accent" : "neutral"}>
                          {closed && r.state === "sent" ? "closed" : (r.state ?? "draft")}
                        </Chip>
                      </td>
                      <td data-actions>
                        <Button size="sm" tone="quiet" onClick={() => { setOutcome(null); setChosen(new Set()); setEditing(r); }}>
                          Open
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </main>
  );
}

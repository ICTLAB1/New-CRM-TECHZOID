import { useCallback, useEffect, useMemo, useState } from "react";
import { PageHead } from "../../app/AppShell";
import { Button, Card, Chip, Empty, Field, Input, Select, Textarea } from "../../components/primitives";
import {
  EMPTY_FILTER, PRIORITIES, STATUSES, applyFilter, changeProblem, isStale,
  isUnassigned, queueCounts, resolveWarning, waitingHours, waitingWord,
  type QueueFilter, type QueueTicket, type TicketChange,
} from "../../domain/support/queue";
import {
  TICKET_CATEGORIES, categoryWord, priorityWord, statusTone, statusWord,
} from "../../domain/support/ticket";
import { changeTicket, loadTickets, type TicketPerson } from "../../data/tickets";

/**
 * The support queue.
 *
 * WHAT THIS SCREEN IS FOR: answering "what should I pick up next", which
 * is a different question from the one the customer's portal answers and
 * wants the opposite ordering. The queue is worked oldest-first; the
 * customer reads newest-first. Both orderings live in domain/support,
 * where they are tested, so neither screen can quietly invent its own.
 *
 * THE THREE FIGURES AT THE TOP are counted over the whole queue, never
 * the filtered view. A badge that changes when you filter is describing
 * your filter, not the queue — and "unassigned: 0" because somebody
 * happened to be looking at their own tickets is how a customer gets
 * ignored for a week.
 */

export function SupportTicketsScreen({ myId = "" }: { myId?: string }) {
  const [tickets, setTickets] = useState<QueueTicket[]>([]);
  const [people, setPeople] = useState<TicketPerson[]>([]);
  const [filter, setFilter] = useState<QueueFilter>(EMPTY_FILTER);
  const [openId, setOpenId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    const out = await loadTickets();
    if (out.state === "ok") {
      setTickets(out.tickets);
      setPeople(out.people);
      setNote(out.note === "unavailable"
        ? "The support table isn't on this database yet — the queue will fill once the migration has run."
        : null);
    } else {
      setError(out.error);
    }
    setLoading(false);
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  /* Counted over everything, deliberately before any filtering. */
  const counts = useMemo(() => queueCounts(tickets, myId), [tickets, myId]);
  const shown = useMemo(() => applyFilter(tickets, filter, myId), [tickets, filter, myId]);

  const apply = async (ticket: QueueTicket, change: TicketChange) => {
    const problem = changeProblem(change);
    if (problem) { setError(problem); return; }

    const warn = resolveWarning(ticket, change);
    if (warn && !window.confirm(warn)) return;

    setSaving(true);
    setError(null);
    const out = await changeTicket(ticket.id, change);
    if (out.state === "ok") {
      /* Replace the row from the server's answer rather than patching
         the local copy: updated_at is stamped by a database trigger, and
         the queue is ordered by exactly that. Guessing it here would put
         the ticket in the wrong place until the next reload. */
      setTickets((cur) => cur.map((t) => (t.id === out.ticket.id ? out.ticket : t)));
    } else {
      setError(out.error);
    }
    setSaving(false);
  };

  return (
    <>
      <PageHead
        title="Support"
        sub="Everything customers have raised, oldest first."
        actions={<Button tone="quiet" onClick={() => void refresh()} loading={loading}>Refresh</Button>}
      />

      {note ? <Card><p className="muted" style={{ margin: 0 }}>{note}</p></Card> : null}
      {error ? <Card><p className="bad" style={{ margin: 0 }}>{error}</p></Card> : null}

      <Card>
        <div className="row-tight" style={{ flexWrap: "wrap", gap: 10 }}>
          <Tally label="Open" value={counts.open} tone="neutral"
            on={filter.status === "open" && filter.assignee === "all"}
            onClick={() => setFilter({ ...EMPTY_FILTER, status: "open" })} />
          <Tally label="Nobody has taken" value={counts.unassigned} tone={counts.unassigned > 0 ? "warn" : "neutral"}
            on={filter.assignee === "nobody"}
            onClick={() => setFilter({ ...EMPTY_FILTER, status: "open", assignee: "nobody" })} />
          <Tally label="Waiting over 2 days" value={counts.stale} tone={counts.stale > 0 ? "bad" : "neutral"}
            on={false}
            onClick={() => setFilter({ ...EMPTY_FILTER, status: "open" })} />
          <Tally label="Mine" value={counts.mine} tone="accent"
            on={filter.assignee === "mine"}
            onClick={() => setFilter({ ...EMPTY_FILTER, status: "open", assignee: "mine" })} />
        </div>

        <div className="ca-pair" style={{ marginTop: 14, gridTemplateColumns: "2fr 1fr 1fr 1fr", gap: 10 }}>
          <Field label="Search">
            <Input
              value={filter.search}
              onChange={(e) => setFilter({ ...filter, search: e.target.value })}
              placeholder="Reference, subject, customer or contact"
            />
          </Field>
          <Field label="Status">
            <Select value={filter.status}
              onChange={(e) => setFilter({ ...filter, status: e.target.value as QueueFilter["status"] })}>
              <option value="open">Open (received + in progress)</option>
              {STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
              <option value="all">Everything</option>
            </Select>
          </Field>
          <Field label="About">
            <Select value={filter.category}
              onChange={(e) => setFilter({ ...filter, category: e.target.value as QueueFilter["category"] })}>
              <option value="all">Anything</option>
              {TICKET_CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </Select>
          </Field>
          <Field label="Assigned to">
            <Select value={filter.assignee}
              onChange={(e) => setFilter({ ...filter, assignee: e.target.value })}>
              <option value="all">Anybody</option>
              <option value="mine">Me</option>
              <option value="nobody">Nobody</option>
              {people.map((p) => <option key={p.id} value={p.id}>{p.name || "Unnamed"}</option>)}
            </Select>
          </Field>
        </div>
      </Card>

      <Card title={`${shown.length} ${shown.length === 1 ? "ticket" : "tickets"}`} padded={false}>
        {loading && tickets.length === 0 ? (
          <Empty title="Loading" body="Reading the support queue." />
        ) : shown.length === 0 ? (
          <Empty
            title={tickets.length === 0 ? "Nothing raised yet" : "Nothing matches"}
            body={tickets.length === 0
              ? "Tickets customers raise from their portal appear here."
              : "Try a wider filter."}
          />
        ) : (
          <div className="portal-list">
            {shown.map((t) => (
              <TicketRow
                key={t.id}
                ticket={t}
                expanded={openId === t.id}
                people={people}
                saving={saving}
                onToggle={() => setOpenId(openId === t.id ? null : t.id)}
                onChange={(c) => void apply(t, c)}
              />
            ))}
          </div>
        )}
      </Card>
    </>
  );
}

function Tally({
  label, value, tone, on, onClick,
}: {
  label: string; value: number;
  tone: "neutral" | "good" | "warn" | "bad" | "accent";
  on: boolean; onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      style={{
        border: on ? "1.5px solid #d97f1d" : "1px solid var(--line)",
        background: "var(--surface)", borderRadius: 11, padding: "10px 16px",
        cursor: "pointer", font: "inherit", textAlign: "left", minWidth: 132,
      }}
    >
      <span style={{ display: "block", fontSize: 12.5, color: "var(--muted)" }}>{label}</span>
      <span style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 3 }}>
        <strong style={{ fontSize: 22 }} className="num">{value}</strong>
        {value > 0 && (tone === "warn" || tone === "bad")
          ? <Chip tone={tone}>needs someone</Chip> : null}
      </span>
    </button>
  );
}

function TicketRow({
  ticket, expanded, people, saving, onToggle, onChange,
}: {
  ticket: QueueTicket;
  expanded: boolean;
  people: TicketPerson[];
  saving: boolean;
  onToggle: () => void;
  onChange: (c: TicketChange) => void;
}) {
  const waited = waitingHours(ticket);
  const stale = isStale(ticket);
  const orphan = isUnassigned(ticket);

  return (
    <div style={{ borderTop: "1px solid var(--line-soft)" }}>
      <button
        type="button"
        className="portal-row"
        onClick={onToggle}
        aria-expanded={expanded}
        style={{ width: "100%", border: 0, borderTop: 0, background: "none", textAlign: "left" }}
      >
        <span className="portal-row-main">
          <span className="portal-row-title">
            {ticket.reference ? `#${ticket.reference} · ` : ""}{ticket.subject}
          </span>
          <span className="muted">
            {ticket.customerName || "Unknown customer"}
            {ticket.contactName ? ` · ${ticket.contactName}` : ""}
            {" · "}{categoryWord(ticket.category)}
            {ticket.assigneeName
              ? ` · ${ticket.assigneeName}`
              : orphan ? " · nobody has taken it" : ""}
          </span>
        </span>
        <span className="portal-row-side">
          {/* The age, which is the whole reason this list is sorted the
              way it is. Red once it passes two days. */}
          {waited !== null
            ? <Chip tone={stale ? "bad" : "neutral"}>{waitingWord(waited)}</Chip>
            : null}
          {ticket.priority !== "normal"
            ? <Chip tone={ticket.priority === "urgent" || ticket.priority === "high" ? "warn" : "neutral"}>
                {priorityWord(ticket.priority)}
              </Chip>
            : null}
          <Chip tone={statusTone(ticket.status)}>{statusWord(ticket.status)}</Chip>
        </span>
      </button>

      {expanded ? (
        <div style={{ padding: "4px 16px 18px" }}>
          {ticket.body
            ? <Textarea value={ticket.body} readOnly rows={4} />
            : <p className="muted" style={{ marginTop: 0 }}>
                No detail was given — the subject is the whole report.
              </p>}

          {ticket.contactEmail
            ? <p className="muted" style={{ fontSize: 13 }}>
                Reply to <a href={`mailto:${ticket.contactEmail}`}>{ticket.contactEmail}</a>
              </p>
            : null}

          <div className="ca-pair" style={{ gridTemplateColumns: "1fr 1fr 1fr", gap: 10, marginTop: 10 }}>
            <Field label="Status">
              <Select
                value={ticket.status}
                disabled={saving}
                onChange={(e) => onChange({ status: e.target.value as never })}
              >
                {STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
              </Select>
            </Field>
            <Field label="Priority" hint="Ours to set — customers never see it.">
              <Select
                value={ticket.priority}
                disabled={saving}
                onChange={(e) => onChange({ priority: e.target.value as never })}
              >
                {PRIORITIES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              </Select>
            </Field>
            <Field label="Assigned to">
              <Select
                value={ticket.assignedTo ?? ""}
                disabled={saving}
                onChange={(e) => onChange({ assignedTo: e.target.value || null })}
              >
                <option value="">Nobody</option>
                {people.map((p) => <option key={p.id} value={p.id}>{p.name || "Unnamed"}</option>)}
              </Select>
            </Field>
          </div>

          <div className="row-tight" style={{ marginTop: 10 }}>
            {orphan ? (
              <Button size="sm" disabled={saving} onClick={() => onChange({ assignedTo: "me" as never })}>
                Take it
              </Button>
            ) : null}
            {ticket.status === "open" ? (
              <Button size="sm" tone="quiet" disabled={saving}
                onClick={() => onChange({ status: "in_progress" })}>
                Start work
              </Button>
            ) : null}
            {ticket.status !== "resolved" && ticket.status !== "closed" ? (
              <Button size="sm" tone="quiet" disabled={saving}
                onClick={() => onChange({ status: "resolved" })}>
                Mark resolved
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

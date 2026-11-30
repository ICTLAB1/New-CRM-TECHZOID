import { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import { layoutSpring } from "../../components/motion";
import type { Intent } from "../../app/intent";
import { Presence } from "../../components/Presence";
import { PageHead } from "../../app/AppShell";
import { ShareLinkDialog } from "../leads/ShareLinkDialog";
import { Button, Card, Chip, Empty, Input, Select, Tabs } from "../../components/primitives";
import { useToast } from "../../components/Toast";
import { blankCustomer, customerLabel, type Customer } from "../../domain/customers/customer";
import { buildCustomerProfile } from "../../domain/customers/profile";
import { SavedViews } from "../../components/SavedViews";
import { loadCustomer360, type Customer360 } from "../../data/customer360";
import type { SalesDocument } from "../../domain/documents/create";
import { findDuplicate } from "../../domain/customers/duplicates";
import { cascadeReassign, type Workspace } from "../../domain/customers/cascade";
import { ReassignDialog } from "./ReassignDialog";
import { STAGES, stageOf } from "../../domain/pipeline/stages";
import { moneyList } from "../../domain/currency/format";
import { fmtDate, isOverdue } from "../../domain/dates";
import { CustomerSheet } from "./CustomerSheet";
import { nextCustomerCode } from "../../data/customerCode";
import { DuplicateWarning } from "./DuplicateWarning";
import type { IntegrationsApi } from "../../integrations/api";

const uid = (): string => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

export interface CustomersScreenProps {
  /** Which company's WhatsApp log the customer record shows. */
  companyId?: string | null;
  customers: Customer[];
  workspace: Workspace;
  /** The three document tables, for showing one customer's history on their
   *  record. Separate from `workspace`, which is deliberately the narrow
   *  ownership projection the reassignment cascade needs. */
  documents?: { quotations?: SalesDocument[]; proformas?: SalesDocument[]; invoices?: SalesDocument[] };
  /** What this customer holds — products, seats and term end dates. */
  subscriptions?: unknown[];
  users: { id: string; name: string }[];
  customFields: { id: string; label: string }[];
  currentUser: { id: string; name: string; role: string; email?: string; designation?: string };
  /** Lets the registration link be emailed from here rather than handed to
   *  whatever mail client the machine happens to have. */
  api?: IntegrationsApi;
  /** Read for `confirmBeforeSave` and passed to the sheet. */
  settings?: Record<string, unknown>;
  onChange: (customers: Customer[], workspace: Workspace) => void;
  /** Open a customer, or start a new one, on arrival. */
  intent?: Intent | null;
  /**
   * Take these customers to the company-profile screen, chosen.
   *
   * Given the ids rather than doing the work here: the profile screen owns
   * the wording, the attachment and the preview, and two screens that can
   * both send mail to a list is how two slightly different emails start
   * going out under one company's name.
   */
  onSendProfile?: (customerIds: string[]) => void;
}

type Pending = { customer: Customer; duplicate: ReturnType<typeof findDuplicate<Customer>> };

export function CustomersScreen({
  documents = {}, subscriptions = [], customers, workspace, users, customFields, currentUser, settings = {}, api, onChange, intent,
  companyId, onSendProfile }: CustomersScreenProps) {
  const toast = useToast();
  const [query, setQuery] = useState("");
  const [stageFilter, setStageFilter] = useState<string>("all");
  const [owner, setOwner] = useState<string>("all");
  const [editing, setEditing] = useState<Customer | null>(null);
  /* Which part of the sheet the next open should land on. Cleared when the
     sheet closes, so opening a record normally afterwards shows the form. */
  const [focusFiles, setFocusFiles] = useState(false);
  /* Contacts, activities, deals and bills are not in the workspace — loading
     them globally would fetch every one of them on every screen to serve a
     panel that opens for one customer at a time. */
  const [extra, setExtra] = useState<Customer360>({
    contacts: [], activities: [], deals: [], bills: [], unavailable: [],
  });
  useEffect(() => {
    const id = editing?.id;
    if (!id) return;
    let live = true;
    setExtra({ contacts: [], activities: [], deals: [], bills: [], unavailable: [] });
    void loadCustomer360(id).then((got) => { if (live) setExtra(got); });
    return () => { live = false; };
  }, [editing?.id]);
  /* Whether the sheet is on a record that exists in the database yet. Held
     here rather than guessed inside the sheet: a blank customer already has
     an id, so there is nothing about the record itself that says. */
  const [isNew, setIsNew] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  useEffect(() => {
    if (!intent) return;
    if (intent.kind === "new") { setIsNew(true); setEditing(blankCustomer(currentUser.id, uid())); return; }
    const c = customers.find((x) => x.id === intent.id);
    if (c) { setIsNew(false); setEditing(c); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intent?.n]);

  const canReassign = currentUser.role === "Admin" || currentUser.role === "Manager";
  /* The customer whose owner is being changed from the list, as opposed
     to from the sheet. Both end up in `commit`. */
  const [reassigning, setReassigning] = useState<Customer | null>(null);
  const ownerName = (id: string): string => users.find((u) => u.id === id)?.name ?? "Unassigned";

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return customers.filter((c) => {
      if (stageFilter !== "all" && (c.stage ?? "lead") !== stageFilter) return false;
      if (owner !== "all" && c.ownerId !== owner) return false;
      if (!q) return true;
      return [c.company, c.contact, c.email, c.gstin, c.city].some((v) => (v ?? "").toLowerCase().includes(q));
    });
  }, [customers, query, stageFilter, owner]);

  /** Commit a save, cascading ownership if the owner changed. */
  const commit = async (raw: Customer) => {
    const previous = customers.find((c) => c.id === raw.id);
    const reassigned = !!previous && previous.ownerId !== raw.ownerId;

    /* The customer ID is taken here, at a save, rather than when the blank
       form opened — cancelling out of "New customer" must not burn a number
       and leave a hole in the sequence.

       ANY SAVE, not just the first. Allocation is deliberately allowed to
       fail quietly: a numbering hiccup must never be the reason somebody
       loses a customer they have just typed in. But when this only ran on
       the first save, a customer who lost that coin toss stayed without an
       ID for good — as did anyone arriving through the registration form
       while the counter was unreachable. One turned up in a workspace of
       48. Asking again whenever a record has no code makes the next save of
       that customer put it right, by itself. */
    const next = !raw.code
      ? { ...raw, code: await nextCustomerCode(customers.length + 1, String(settings["customerPrefix"] ?? "CUST-")) }
      : raw;

    const list = previous
      ? customers.map((c) => (c.id === next.id ? next : c))
      : [next, ...customers];

    if (reassigned) {
      const { workspace: ws, moved } = cascadeReassign(workspace, next.id, next.ownerId);
      onChange(list, ws);
      toast(
        moved > 0
          ? `Reassigned to ${ownerName(next.ownerId)} — ${moved} related record${moved === 1 ? "" : "s"} moved with it.`
          : `Reassigned to ${ownerName(next.ownerId)}.`,
        "good",
      );
    } else {
      onChange(list, workspace);
      toast(previous ? "Customer updated." : "Customer added.", "good");
    }
    setEditing(null);
    setPending(null);
  };

  /** Save, checking for a duplicate first — but only on genuinely new records. */
  const save = (next: Customer) => {
    const isNew = !customers.some((c) => c.id === next.id);
    if (isNew) {
      const duplicate = findDuplicate(next, customers, next.id);
      if (duplicate) { setPending({ customer: next, duplicate }); return; }
    }
    void commit(next);
  };

  return (
    <main className="page">
      <PageHead
        title="Customers"
        sub={`${customers.length} account${customers.length === 1 ? "" : "s"} in the CRM.`}
        actions={
          <>
            {/* Sharing a link beats typing a customer's GSTIN from a phone
                call, so it sits next to the manual route rather than being
                buried in a menu. */}
            <Button tone="default" onClick={() => setSharing(true)}>Share a registration link</Button>
            {/* THE LIST ON SCREEN, not every customer in the CRM. Filter to
                a stage, an owner or a search and this sends to exactly what
                is in front of you — and the profile screen then shows the
                list again, with a preview, before anything goes. */}
            {onSendProfile && shown.length ? (
              <Button
                tone="default"
                onClick={() => onSendProfile(shown.filter((c) => String(c.email ?? "").trim()).map((c) => c.id))}
              >
                Send company profile{shown.length === customers.length ? "" : ` to these ${shown.length}`}
              </Button>
            ) : null}
            <Button tone="primary" onClick={() => { setIsNew(true); setEditing(blankCustomer(currentUser.id, uid())); }}>
              New customer
            </Button>
          </>
        }
      />

      <Card padded={false}>
        <SavedViews
          screen="customers"
          current={{ stage: stageFilter, owner, query }}
          onApply={(f) => {
            setStageFilter(f.stage ?? "all");
            setOwner(f.owner ?? "all");
            setQuery(f.query ?? "");
          }}
        />
        <div style={{ padding: "0 var(--gap-wide)" }}>
          <Tabs
            active={stageFilter}
            onChange={setStageFilter}
            tabs={[
              { id: "all", label: "All", count: customers.length },
              ...STAGES.map((s) => ({
                id: s.id,
                label: s.label,
                count: customers.filter((c) => (c.stage ?? "lead") === s.id).length,
              })),
            ]}
          />
        </div>

        <div className="row wrap" style={{ padding: "var(--gap) var(--gap-wide)" }}>
          <Input
            style={{ maxWidth: 280 }}
            placeholder="Search name, contact, email, GSTIN…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <Select style={{ maxWidth: 180 }} value={owner} onChange={(e) => setOwner(e.target.value)}>
            <option value="all">Any owner</option>
            {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </Select>
          <span className="grow" />
          <span className="field-hint">{shown.length} shown</span>
        </div>

        {shown.length === 0 ? (
          <Empty
            title="Nothing matches"
            body={query ? `No customer matches “${query}”.` : "No customer sits in this stage yet."}
            action={query ? <Button tone="default" onClick={() => setQuery("")}>Clear the search</Button> : undefined}
          />
        ) : (
          <div className="table-wrap">
            {/* Motion owns the rows' transforms here, so the CSS entry
                animation must not also write one — see the note on
                .table.is-live in motion.css. */}
            <table className="table is-live">
              <thead>
                <tr>
                  <th style={{ width: 4 }} />
                  <th>Company</th>
                  <th>Contact</th>
                  <th>Location</th>
                  <th>Stage</th>
                  <th>Owner</th>
                  <th>Follow-up</th>
                  <th className="num">Value</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {shown.map((c) => {
                  const stage = stageOf(c.stage);
                  const overdue = isOverdue(c.nextFollowUp);
                  return (
                    /* FILTERING AND SEARCH. The rows that survive a filter
                       slide to where they now belong instead of the table
                       repainting in its new arrangement — which is the
                       difference between seeing a list narrow and being
                       handed a different list.
                       NO EXIT ANIMATION, deliberately: a leaving <tr> holds
                       its height until it has faded, so a search that drops
                       forty rows would stutter through forty fades. They go
                       at once and the survivors travel, which is both
                       faster to read and faster to run. */
                    <motion.tr
                      key={c.id}
                      layout="position"
                      transition={layoutSpring}
                      className={overdue ? "needs-warn" : undefined}
                      onClick={() => { setIsNew(false); setFocusFiles(false); setEditing(c); }}
                      style={{ cursor: "pointer" }}
                    >
                      <td className="edge-cell" />
                      <td data-head className="strong">
                        <button type="button" className="row-open" onClick={(e) => { e.stopPropagation(); setIsNew(false); setFocusFiles(false); setEditing(c); }}>
                          {customerLabel(c)}
                        </button>
                      </td>
                      <td data-label="Contact">{c.contact || "—"}</td>
                      <td data-label="Location" className="muted">{[c.city, c.country].filter(Boolean).join(", ") || "—"}</td>
                      <td data-label="Stage"><Chip tone={stage.tone}>{stage.label}</Chip></td>
                      <td data-label="Owner">{ownerName(c.ownerId)}</td>
                      <td data-label="Follow-up" className={overdue ? "" : "muted"} style={overdue ? { color: "var(--warn)" } : undefined}>
                        {fmtDate(c.nextFollowUp)}
                      </td>
                      <td data-label="Value" className="num strong">{Number(c.value) > 0 ? moneyList(c.value, c.currency) : "—"}</td>
                      {/* STRAIGHT TO THE PAPERWORK. Files have always been
                          attachable to a customer, at the bottom of a long
                          sheet nobody scrolled to — which is the same thing
                          as not having the feature. This opens the record
                          with the documents in view. */}
                      <td data-actions>
                        {/* ADMINS AND MANAGERS ONLY, and the database says so
                            too — see the note in ReassignDialog. Shown here
                            because the Owner column is here: changing it
                            meant opening the record and scrolling past the
                            GSTIN checks and the address to a select near the
                            bottom of the sheet. */}
                        {canReassign ? (
                          <Button
                            size="sm"
                            tone="quiet"
                            onClick={(e) => { e.stopPropagation(); setReassigning(c); }}
                          >
                            Reassign
                          </Button>
                        ) : null}
                        <Button
                          size="sm"
                          tone="quiet"
                          onClick={(e) => { e.stopPropagation(); setIsNew(false); setFocusFiles(true); setEditing(c); }}
                        >
                          Documents
                        </Button>
                        {onSendProfile && String(c.email ?? "").trim() ? (
                          <Button
                            size="sm"
                            tone="quiet"
                            onClick={(e) => { e.stopPropagation(); onSendProfile([c.id]); }}
                          >
                            Send profile
                          </Button>
                        ) : null}
                      </td>
                    </motion.tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Presence value={editing}>
        {(record, open) => (
        <CustomerSheet
          open={open}
          customer={record}
          focus={focusFiles ? "files" : undefined}
          /* The whole record: documents, people, licences, renewals, what
             is owed, open opportunities. Assembled in domain/customers
             /profile from what the workspace already holds plus the four
             tables loaded for this one customer. */
          profile={buildCustomerProfile(record, {
            documents,
            subscriptions: subscriptions as never,
            contacts: extra.contacts,
            activities: extra.activities,
            deals: extra.deals,
            bills: extra.bills,
            sellerState: String((settings?.["company"] as { state?: string } | undefined)?.state ?? "Delhi"),
          })}
          unavailable={extra.unavailable}
          companyId={companyId ?? null}
          isNew={isNew}
          users={users}
          customFields={customFields}
          canReassign={canReassign}
          currentUser={currentUser}
          settings={settings}
          /* So a won deal can be checked against its own paperwork. This
             screen's set carries no orders — invoices outrank them
             anyway, and a quotation is still better than nothing to
             compare against. */
          documents={documents}
          sellerState={String((settings?.["company"] as { state?: string } | undefined)?.state ?? "Delhi")}
          onSave={save}
          onClose={() => { setEditing(null); setFocusFiles(false); }}
        />
        )}
      </Presence>

      {pending?.duplicate ? (
        <DuplicateWarning
          company={customerLabel(pending.customer)}
          matchCompany={customerLabel(pending.duplicate.match)}
          matchOwner={ownerName(pending.duplicate.match.ownerId)}
          byGstin={pending.duplicate.byGstin}
          onEdit={() => setPending(null)}
          onContinue={() => void commit(pending.customer)}
        />
      ) : null}
      <ShareLinkDialog open={sharing} user={currentUser} api={api} settings={settings} onClose={() => setSharing(false)} />

      {/* Same `commit` the sheet saves through, so the ownership cascade,
          the toast that reports it and the customer-code allocation all
          behave identically whichever way the owner was changed. */}
      <ReassignDialog
        open={!!reassigning}
        customer={reassigning}
        users={users}
        workspace={workspace}
        onReassign={(next) => { void commit(next); }}
        onClose={() => setReassigning(null)}
      />
    </main>
  );
}

import { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import { layoutSpring } from "../../components/motion";
import type { Intent } from "../../app/intent";
import { Presence } from "../../components/Presence";
import { ShareLinkDialog } from "../leads/ShareLinkDialog";
import { Button, Card, Chip, Empty, Input, Select, Tabs } from "../../components/primitives";
import { useToast } from "../../components/Toast";
import { blankCustomer, customerLabel, type Customer } from "../../domain/customers/customer";
import { customerMatches } from "../../domain/customers/search";
import { buildCustomerProfile } from "../../domain/customers/profile";
import { SavedViews } from "../../components/SavedViews";
import { loadCustomer360, type Customer360 } from "../../data/customer360";
import type { SalesDocument } from "../../domain/documents/create";
import { findDuplicate } from "../../domain/customers/duplicates";
import { cascadeReassign, type Workspace } from "../../domain/customers/cascade";
import { canDelete as mayDelete, confirmDeleteMessage, deleteBlockers,
  type RemoveWorkspace } from "../../domain/customers/remove";
import { Confirm } from "../../components/Modal";
import { removeAttachmentsFor } from "../../data/attachments";
import { ReassignDialog } from "./ReassignDialog";
import { AssignLeadsDialog } from "./AssignLeadsDialog";
import { awaitingAssignment, mayAssign, mayReassign } from "../../domain/customers/assignment";
import { FeedbackDialog } from "./FeedbackDialog";
import { loadFeedbackRequests } from "../../data/feedback";
import { previewWhatsApp, sendWhatsApp } from "../../data/whatsapp";
import { sendFeedbackRequests } from "../../data/feedbackSend";
import { agoLabel, askedRecently, lastRequest, type FeedbackRequest } from "../../domain/feedback/history";
import { DEFAULT_TEMPLATE, type FeedbackTemplate } from "../../domain/feedback/template";
import { STAGES, stageOf } from "../../domain/pipeline/stages";
import { moneyList, moneyShort, formatTotals } from "../../domain/currency/format";
import { fmtDate, isOverdue } from "../../domain/dates";
import { customerBoard, dealValue } from "../../domain/customers/customerBoard";
import { initialsOf, toneOf } from "../../domain/customers/avatar";
import { PAGE_SIZES, pageNumbers, pageOf } from "../../domain/pagination";
import { csvFilename, downloadCsv, toCsv } from "../../domain/reports/csv";
import { StatTile, SummaryBar } from "../../components/primitives";
import { RowMenu } from "../../components/RowMenu";
import { CustomerSheet } from "./CustomerSheet";
import type { Subscription } from "../../domain/subscriptions/expiry";

/* The icons this screen draws. All on the same 24px grid and 1.8 stroke
   every other icon in this product uses, rather than pulled from a set
   whose weight would not match the row it sits in. */
const G = {
  width: 16, height: 16, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
  strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true,
};
const IconStar = () => (
  <svg {...G}><path d="m12 3.5 2.7 5.5 6 .9-4.35 4.25 1.03 6-5.38-2.83L6.62 20.2l1.03-6L3.3 9.9l6-.9Z" /></svg>
);
const IconPerson = () => (
  <svg {...G}><circle cx="12" cy="8" r="3.4" /><path d="M5 20c.6-3.6 3.5-5.4 7-5.4s6.4 1.8 7 5.4" /></svg>
);
const IconPhone = () => (
  <svg {...G}><path d="M6.5 3.5h3l1.5 4-2 1.4a12 12 0 0 0 6.1 6.1l1.4-2 4 1.5v3a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.5 5.7a2 2 0 0 1 2-2.2Z" /></svg>
);
const IconPin = () => (
  <svg {...G}><path d="M12 21s6.5-6 6.5-11a6.5 6.5 0 1 0-13 0C5.5 15 12 21 12 21Z" /><circle cx="12" cy="10" r="2.4" /></svg>
);
const IconCalendar = () => (
  <svg {...G}><rect x="3.5" y="5" width="17" height="15.5" rx="2.5" /><path d="M3.5 10h17M8 3v4M16 3v4" /></svg>
);
const IconMail = () => (
  <svg {...G}><rect x="3" y="5.5" width="18" height="13" rx="2.5" /><path d="m3.6 7 8.4 6 8.4-6" /></svg>
);
const IconDoc = () => (
  <svg {...G}><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" /><path d="M14 3v5h5M9 13h6M9 17h4" /></svg>
);
const IconUsers = () => (
  <svg {...G}><circle cx="9.5" cy="8" r="3.2" /><path d="M3 19c.5-3.2 3.2-4.8 6.5-4.8S15.5 15.8 16 19" /><path d="M16 5.2a3.2 3.2 0 0 1 0 6M18 19c-.2-1.6-.7-2.9-1.6-3.9" /></svg>
);
const IconHandshake = () => (
  <svg {...G}><path d="m3 11 3-3.5h5l2 1.8L11 11l2.5 2.5M21 11l-3-3.5h-4" /><path d="m12.5 12.5 4.5 4.5M10.5 14.5 14 18M8.5 16.5 11 19" /></svg>
);
const IconTrophy = () => (
  <svg {...G}><path d="M7 4h10v5a5 5 0 0 1-10 0Z" /><path d="M7 5.5H4.5a3 3 0 0 0 3 3M17 5.5h2.5a3 3 0 0 1-3 3M10 14h4l.6 3.5h-5.2Z" /><path d="M7.5 20.5h9" /></svg>
);
const IconCross = () => (
  <svg {...G}><circle cx="12" cy="12" r="8.5" /><path d="m9 9 6 6M15 9l-6 6" /></svg>
);
const IconRupee = () => (
  <svg {...G}><path d="M7 4.5h10M7 8.5h10M7 19.5 13 13a4.25 4.25 0 0 0-3-8.5H7" /></svg>
);
const IconList = () => (
  <svg {...G}><path d="M4 7h16M4 12h16M4 17h16" /></svg>
);
const IconGrid = () => (
  <svg {...G}><rect x="4" y="4" width="7" height="7" rx="1.6" /><rect x="13" y="4" width="7" height="7" rx="1.6" /><rect x="4" y="13" width="7" height="7" rx="1.6" /><rect x="13" y="13" width="7" height="7" rx="1.6" /></svg>
);
const IconDownload = () => (
  <svg {...G}><path d="M12 4v10m0 0 3.5-3.5M12 14l-3.5-3.5M5 17.5v1a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-1" /></svg>
);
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
  /** Open one of a customer's documents on its own screen. */
  onOpenDocument?: (source: "quotation" | "proforma" | "invoice", id: string) => void;
  /** Copy one of this customer's documents, as a fresh draft on its own screen. */
  onCopyDocument?: (source: "quotation" | "proforma" | "invoice", id: string) => void;
  /** Read for `confirmBeforeSave` and passed to the sheet. */
  settings?: Record<string, unknown>;
  onChange: (customers: Customer[], workspace: Workspace) => void;
  /**
   * Save a subscription raised from a customer's own account.
   *
   * OPTIONAL, and the Add subscription action is hidden without it — not
   * shown and then refused. A button that does nothing teaches people the
   * screen is broken, and they stop trying the ones that work.
   */
  onSaveSubscription?: (sub: Subscription) => void;
  /** Take them to the mailbox connection screen. Offered when a review
   *  request cannot be sent because this person has not connected theirs:
   *  "could not send", with nowhere to go, teaches somebody that the
   *  button is broken. */
  onConnectMailbox?: () => void;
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
  /**
   * Start a quotation for this customer, on the quotations screen, with
   * them already on it.
   *
   * WHY IT IS HERE. Quoting somebody you have open meant leaving the
   * customer, opening Quotations, pressing New and finding the same
   * company again in a picker of a few hundred — which is both work and a
   * chance to pick the wrong one. The document is still raised on the
   * screen that owns quotations; only the customer comes with it.
   */
  onNewQuotation?: (customerId: string) => void;
}

type Pending = { customer: Customer; duplicate: ReturnType<typeof findDuplicate<Customer>> };

export function CustomersScreen({
  documents = {}, subscriptions = [], customers, workspace, users, customFields, currentUser, settings = {}, api, onChange, onSaveSubscription, intent,
  companyId, onSendProfile, onConnectMailbox, onOpenDocument, onCopyDocument, onNewQuotation }: CustomersScreenProps) {
  const toast = useToast();
  const [query, setQuery] = useState("");
  const [stageFilter, setStageFilter] = useState<string>("all");
  const [owner, setOwner] = useState<string>("all");
  /* Two more filters the redesign asks for. Both are drawn from what the
     records actually hold rather than from a fixed list: a city nobody
     sells to has no business being in the box, and a city somebody typed
     last week must be in it. */
  const [place, setPlace] = useState<string>("all");
  const [segment, setSegment] = useState<string>("all");
  const [view, setView] = useState<"list" | "grid">("list");
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState<number>(25);
  const [editing, setEditing] = useState<Customer | null>(null);
  /* Which part of the sheet the next open should land on. Cleared when the
     sheet closes, so opening a record normally afterwards shows the form. */
  const [focusFiles, setFocusFiles] = useState(false);
  /* Contacts, activities, deals and bills are not in the workspace — loading
     them globally would fetch every one of them on every screen to serve a
     panel that opens for one customer at a time. */
  const [extra, setExtra] = useState<Customer360>({
    contacts: [], activities: [], deals: [], bills: [], advances: [], unavailable: [],
  });
  /* Bumped when something inside the sheet adds to the account — an
     uploaded invoice, most obviously. Without it the statement would show
     the bill only on the next open, which reads as the upload having
     failed. */
  const [reloads, setReloads] = useState(0);
  const reload360 = () => setReloads((n) => n + 1);
  useEffect(() => {
    const id = editing?.id;
    if (!id) return;
    let live = true;
    setExtra({ contacts: [], activities: [], deals: [], bills: [], advances: [], unavailable: [] });
    void loadCustomer360(id).then((got) => { if (live) setExtra(got); });
    return () => { live = false; };
  }, [editing?.id, reloads]);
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

  /* ADMINS ONLY. Asked for: "lead assign option also must be with
     admin" — the button on the row and the Owner box on the record, not
     just the prompt that opens by itself. The rule lives in
     domain/customers/assignment so the three places that ask cannot
     drift apart. */
  const canReassign = mayReassign(currentUser.role);
  /* NOT the same question, so not the same flag: correcting a wrong line
     on a statement stays with managers. */
  const canCorrectAccount = currentUser.role === "Admin" || currentUser.role === "Manager";

  /* ── the leads nobody has claimed ─────────────────────────────────────
     Website leads are written by a background job with nobody present, so
     they land on the inbound owner or an Admin and the question of whose
     they are waits until somebody who can answer it opens this screen.
     See domain/customers/assignment.

     "Not now" holds for this visit only. The question is worth asking
     again tomorrow — it is a lead going cold — but not worth asking twice
     in one sitting. */
  const [assignLater, setAssignLater] = useState(false);
  const waitingLeads = useMemo(
    () => (mayAssign(currentUser.role) ? awaitingAssignment(customers) : []),
    [customers, currentUser.role],
  );
  /* The customer whose owner is being changed from the list, as opposed
     to from the sheet. Both end up in `commit`. */
  const [reassigning, setReassigning] = useState<Customer | null>(null);

  /* ── deleting a customer ──────────────────────────────────────────────
     ADMINS AND MANAGERS ONLY, the same gate as Reassign. A salesperson
     deleting an account they happen to own takes shared history with it,
     and the database's own policy lets an owner do exactly that — so the
     narrower rule belongs here, where somebody can read it.

     ONLY WHEN THE INVOICES ARE KNOWN. `documents` is an optional prop, and
     a caller that omits it would make a customer with fourteen tax
     invoices look perfectly clean to the guard below. Rather than trust
     the caller, the button is simply not offered when there is nothing to
     check against — refusing to show a delete is recoverable, deleting a
     customer who has invoices is not. */
  const invoicesKnown = Array.isArray(documents.invoices);
  const canRemove = (currentUser.role === "Admin" || currentUser.role === "Manager") && invoicesKnown;
  const [confirmRemove, setConfirmRemove] = useState<Customer | null>(null);

  /* Built from both props: `workspace` is the narrow ownership projection
     and carries orders and challans; `documents` carries the invoices the
     projection leaves out. Purchase orders are on neither, and are left out
     knowingly — a purchase order faces a SUPPLIER, so its customerId is
     not this customer. */
  const removeWorkspace: RemoveWorkspace = {
    quotations: documents.quotations ?? workspace.quotes ?? [],
    proformas: documents.proformas ?? workspace.proformas ?? [],
    invoices: documents.invoices ?? [],
    purchaseOrders: [],
    orders: workspace.orders ?? [],
    challans: workspace.challans ?? [],
    subscriptions: workspace.subscriptions ?? [],
  };

  /* Checked on the click rather than in the dialog: a customer who cannot
     be deleted should never see a confirmation at all, because a dialog
     offering "Delete" next to a reason it cannot be deleted is a button
     that lies. */
  const askToRemove = (c: Customer) => {
    const why = deleteBlockers(removeWorkspace, c);
    if (why.length) { toast(why.join(" "), "warn"); return; }
    setConfirmRemove(c);
  };
  const [feedbackFilter, setFeedbackFilter] = useState<"all" | "never" | "recent">("all");

  /* ── asking for a review ──────────────────────────────────────────────
     The history is read once per visit rather than per row: the badge, the
     filter and the ninety-day guard are three questions about the same
     list, and asking the database three times per customer would be a
     query per row on a screen built to show a hundred and sixty. */
  const [requests, setRequests] = useState<FeedbackRequest[]>([]);
  const [asking, setAsking] = useState<Customer[]>([]);
  const [sendingFeedback, setSendingFeedback] = useState(false);
  const [feedbackProgress, setFeedbackProgress] = useState<{ done: number; total: number } | null>(null);
  const [mailbox, setMailbox] = useState<{ email: string } | null | undefined>(undefined);
  /* Which customers are ticked for a bulk send. */
  const [picked, setPicked] = useState<Set<string>>(new Set());

  useEffect(() => {
    let live = true;
    void loadFeedbackRequests(companyId).then((r) => { if (live) setRequests(r); });
    return () => { live = false; };
  }, [companyId]);

  /* Looked up when the dialog opens rather than on every visit to the
     screen: it is a network call, and nobody who never asks for a review
     should pay for it. */
  useEffect(() => {
    if (asking.length === 0 || !api) return;
    let live = true;
    setMailbox(undefined);
    void api.mailbox()
      .then((m) => { if (live) setMailbox(m); })
      .catch(() => { if (live) setMailbox(null); });
    return () => { live = false; };
  }, [asking.length, api]);

  const feedbackTemplate: FeedbackTemplate = useMemo(() => {
    const stored = settings?.["feedbackTemplate"] as Partial<FeedbackTemplate> | undefined;
    return {
      subject: String(stored?.subject ?? "").trim() || DEFAULT_TEMPLATE.subject,
      body: String(stored?.body ?? "").trim() || DEFAULT_TEMPLATE.body,
    };
  }, [settings]);

  /* Everything the customer has that could name a product. */
  const wonDocs = useMemo(
    () => [...(documents?.quotations ?? []), ...(documents?.invoices ?? [])],
    [documents],
  );

  const sendFeedback = async (
    recipients: { customerId: string; to: string; cc?: string; product: string }[],
    channel: "email" | "whatsapp" = "email",
  ) => {
    if (!api || !companyId) return;
    setSendingFeedback(true);
    setFeedbackProgress({ done: 0, total: recipients.length });
    try {
      const outcomes = await sendFeedbackRequests(
        recipients.map((r) => {
          const c = customers.find((x) => x.id === r.customerId);
          return { ...r, company: c?.company, contact: c?.contact };
        }),
        {
          api,
          companyId,
          sentBy: currentUser.id,
          replyTo: currentUser.email,
          template: feedbackTemplate,
          sendWhatsApp: (t) => sendWhatsApp(t),
        },
        (done, total) => setFeedbackProgress({ done, total }),
        channel,
      );

      const failed = outcomes.filter((o) => !o.ok);
      const ok = outcomes.length - failed.length;
      if (failed.length === 0) {
        toast(ok === 1 ? "Feedback requested." : `Feedback requested from ${ok} customers.`, "good");
      } else {
        /* THE REASON, NOT JUST THE COUNT. "2 failed" tells somebody to try
           again; "mailbox not connected" tells them what to do. */
        toast(
          `${ok} sent, ${failed.length} failed — ${failed[0]!.error ?? "unknown error"}`,
          "bad",
        );
      }
      setRequests(await loadFeedbackRequests(companyId));
      setPicked(new Set());
      setAsking([]);
    } finally {
      setSendingFeedback(false);
      setFeedbackProgress(null);
    }
  };
  const ownerName = (id: string): string => users.find((u) => u.id === id)?.name ?? "Unassigned";

  /* ── the figures above the table ──────────────────────────────────────
     Every one of them is counted from these records — see
     domain/customers/customerBoard, which is also where the rule lives
     that a trend with no history behind it shows nothing rather than an
     invented percentage.

     `now` is fixed for the visit rather than read on each render: a
     dashboard whose figures change while you look at them is one nobody
     trusts, and a Date.now() inside a useMemo is a dependency that lies. */
  const [now] = useState(() => Date.now());
  const board = useMemo(() => customerBoard(customers, now), [customers, now]);

  /* The places and segments actually on the books, for the two pickers. */
  const places = useMemo(() => {
    const seen = new Map<string, string>();
    for (const c of customers) {
      const city = String(c.city ?? "").trim();
      if (city) seen.set(city.toLowerCase(), city);
    }
    return [...seen.values()].sort((a, b) => a.localeCompare(b));
  }, [customers]);
  const segments = useMemo(() => {
    const seen = new Map<string, string>();
    for (const c of customers) {
      const s = String(c.segment ?? "").trim();
      if (s) seen.set(s.toLowerCase(), s);
    }
    return [...seen.values()].sort((a, b) => a.localeCompare(b));
  }, [customers]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matches = customers.filter((c) => {
      if (stageFilter !== "all" && (c.stage ?? "lead") !== stageFilter) return false;
      if (owner !== "all" && c.ownerId !== owner) return false;
      if (place !== "all" && String(c.city ?? "").trim().toLowerCase() !== place) return false;
      if (segment !== "all" && String(c.segment ?? "").trim().toLowerCase() !== segment) return false;
      if (feedbackFilter === "never" && lastRequest(requests, c.id)) return false;
      if (feedbackFilter === "recent" && !askedRecently(requests, c.id)) return false;
      if (!q) return true;
      /* THE SAME RULE THE PICKERS USE — see domain/customers/search.ts,
         which says what is searched and why. It was written out here, and
         the copy on the quotation picker then had no search at all. */
      return customerMatches(c, q);
    });

    /* NEWEST FIRST. This list had no order at all: rows appeared in
       whatever order the database returned them, so a record that had just
       arrived was somewhere in the middle of a few hundred. That is how a
       website lead can announce itself with a popup and then be impossible
       to find — it was never at the top, because there was no top.

       Sorted by when the record was created rather than when it last
       changed, so editing an old customer does not throw it to the front
       and push the new arrivals down. Anything without a timestamp sorts
       last rather than to an arbitrary place. */
    return matches
      .map((c, i) => ({ c, i }))
      .sort((a, b) => (Number(b.c.createdAt) || 0) - (Number(a.c.createdAt) || 0) || a.i - b.i)
      .map((x) => x.c);
  }, [customers, query, stageFilter, owner, place, segment, feedbackFilter, requests]);

  /* BACK TO PAGE ONE whenever the list underneath changes. Narrowing a
     276-row list to four while sitting on page 12 otherwise shows an empty
     table — pageOf clamps it, but the page number has to follow or the
     next filter change jumps about. */
  useEffect(() => { setPage(1); }, [query, stageFilter, owner, place, segment, feedbackFilter, perPage]);
  const paged = pageOf(shown, page, perPage);

  /* WHAT IS ON SCREEN, not every customer in the CRM — the same rule the
     profile send follows. A filtered export that quietly includes the rows
     you filtered out is how a price list reaches the wrong people. */
  const exportCsv = () => {
    const csv = toCsv(
      ["Customer ID", "Company", "Contact", "Designation", "Email", "Phone", "City", "State",
        "GSTIN", "Segment", "Stage", "Owner", "Next follow-up", "Deal value", "Currency"],
      shown.map((c) => [
        c.code ?? "", customerLabel(c), c.contact ?? "", c.designation ?? "", c.email ?? "", c.phone ?? "",
        c.city ?? "", c.state ?? "", c.gstin ?? "", c.segment ?? "", stageOf(c.stage).label,
        ownerName(c.ownerId), c.nextFollowUp ?? "",
        dealValue(c) > 0 ? dealValue(c) : "", c.currency ?? "INR",
      ]),
    );
    downloadCsv(csvFilename("customers", new Date().toISOString().slice(0, 10)), csv);
    toast(`${shown.length} customer${shown.length === 1 ? "" : "s"} exported.`, "good");
  };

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
      {/* ── the banner ───────────────────────────────────────────────────
          The company's own photograph, the one already on the quotation
          letterhead — see public/brand/README.md, which records that the
          building and the swoosh were supplied. Nothing here is generated
          or approximated. */}
      <section className="hero screen-hero" aria-labelledby="customers-title">
        <div className="hero-ink screen-hero-ink">
          <span className="hero-tile" aria-hidden><IconUsers /></span>
          <span>
            <h1 id="customers-title" className="hero-title">Customers</h1>
            <p className="hero-sub">Manage your customers, accounts and relationships</p>
          </span>
        </div>
        <span className="hero-swoosh" aria-hidden />
        <img className="hero-photo" src="/brand/hero-building.png" alt="" aria-hidden />
      </section>

      <div className="page-head">
        <div className="page-head-text">
          <span className="page-eyebrow">TechZoid CRM</span>
          <div className="page-sub">
            {customers.length} account{customers.length === 1 ? "" : "s"} on the books.
          </div>
        </div>
        <div className="row-tight wrap">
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
        </div>
      </div>

      {/* ── the six figures ──────────────────────────────────────────────
          Counted from the records on every render. A tile whose trend is
          null shows no chip at all, which is the honest reading of "these
          records carry no history to compare" — see customerBoard. */}
      <SummaryBar columns={6}>
        {board.figures.map((f) => (
          <StatTile
            key={f.key}
            label={f.label}
            value={f.count}
            tone={f.key === "won" ? "good" : f.key === "lost" ? "bad" : undefined}
            icon={
              f.key === "total" ? <IconUsers />
                : f.key === "quoted" ? <IconDoc />
                : f.key === "negotiation" ? <IconHandshake />
                : f.key === "won" ? <IconTrophy />
                : <IconCross />
            }
            trend={f.trend
              ? {
                text: `${f.trend.percent}%`,
                direction: f.trend.direction,
                /* Losing fewer deals is good news with a downward arrow
                   on it, which is exactly the case StatTile separates
                   colour from direction for. */
                good: f.key === "lost" ? f.trend.direction === "down" : f.trend.direction === "up",
              }
              : undefined}
            meta={f.trend ? `${f.trend.recent} in the last 30 days, ${f.trend.earlier} the 30 before` : undefined}
            onClick={f.key === "total" ? () => setStageFilter("all") : () => setStageFilter(f.key)}
          />
        ))}
        <StatTile
          label="Pipeline Value"
          icon={<IconRupee />}
          /* MIXED CURRENCIES ARE SHOWN APART, never added. A single figure
             here would be wrong by whatever the dollar deals come to, with
             nothing on screen to say so — so the largest currency is the
             headline and the others are spelled out underneath it, rather
             than three figures fighting for one line. */
          value={board.pipeline.length === 0 ? "—" : moneyShort(board.pipeline[0]!.total, board.pipeline[0]!.code)}
          meta={(() => {
            const deals = board.pipeline.reduce((n, t) => n + t.count, 0);
            const rest = board.pipeline.slice(1);
            const open = `${deals} open deal${deals === 1 ? "" : "s"}`;
            return rest.length ? `${open} · and ${formatTotals(rest, moneyShort)}` : open;
          })()}
        />
      </SummaryBar>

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
              { id: "all", label: "All Customers", count: board.total },
              /* The counts come off the same board the tiles do, so a tab
                 and the tile above it can never disagree. */
              ...STAGES.map((s) => ({ id: s.id, label: s.label, count: board.stages[s.id] })),
            ]}
          />
        </div>

        {/* THE BULK BAR APPEARS ONLY WHEN SOMETHING IS TICKED, so a screen
            nobody is selecting on looks exactly as it did before. */}
        {picked.size > 0 ? (
          <div className="row wrap bulk-bar" style={{ padding: "var(--gap) var(--gap-wide)" }}>
            <strong>{picked.size} selected</strong>
            <Button
              size="sm"
              tone="primary"
              onClick={() => setAsking(customers.filter((c) => picked.has(c.id)))}
            >
              <IconStar /> Request feedback
            </Button>
            <Button size="sm" tone="quiet" onClick={() => setPicked(new Set())}>Clear</Button>
          </div>
        ) : null}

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
          <Select style={{ maxWidth: 210 }} value={feedbackFilter} onChange={(e) => setFeedbackFilter(e.target.value as typeof feedbackFilter)} aria-label="Feedback">
            <option value="all">Any feedback status</option>
            <option value="never">Feedback not requested yet</option>
            <option value="recent">Requested in last 90 days</option>
          </Select>
          {/* OFFERED ONLY WHEN THERE IS SOMETHING TO CHOOSE. A "Location:
              Any" box on a CRM where nobody has filled in a city is a
              control that cannot do anything. */}
          {places.length > 1 ? (
            <Select style={{ maxWidth: 170 }} value={place} onChange={(e) => setPlace(e.target.value)} aria-label="Location">
              <option value="all">Any location</option>
              {places.map((p) => <option key={p} value={p.toLowerCase()}>{p}</option>)}
            </Select>
          ) : null}
          {segments.length > 1 ? (
            <Select style={{ maxWidth: 180 }} value={segment} onChange={(e) => setSegment(e.target.value)} aria-label="Segment">
              <option value="all">Any segment</option>
              {segments.map((s) => <option key={s} value={s.toLowerCase()}>{s}</option>)}
            </Select>
          ) : null}
          <span className="grow" />
          <span className="field-hint">{shown.length} shown</span>
          <div className="seg" role="group" aria-label="How the customers are laid out">
            <button
              type="button" className="seg-btn"
              aria-pressed={view === "list"} title="Table" onClick={() => setView("list")}
            >
              <IconList />
            </button>
            <button
              type="button" className="seg-btn"
              aria-pressed={view === "grid"} title="Cards" onClick={() => setView("grid")}
            >
              <IconGrid />
            </button>
          </div>
          <Button size="sm" tone="default" onClick={exportCsv} disabled={shown.length === 0} title="Download what is on screen as a spreadsheet">
            <IconDownload /> Export
          </Button>
        </div>

        {shown.length === 0 ? (
          <Empty
            title="Nothing matches"
            body={query ? `No customer matches “${query}”.` : "No customer sits in this stage yet."}
            action={query ? <Button tone="default" onClick={() => setQuery("")}>Clear the search</Button> : undefined}
          />
        ) : view === "grid" ? (
          /* THE SAME RECORDS, laid out as cards. Offered because the
             reference design offers it, and because a card is easier to
             read on a phone held in one hand than nine columns are. The
             row's actions are deliberately not repeated here — the card
             opens the record, which is where all of them live. */
          <div className="card-grid">
            {paged.rows.map((c) => {
              const stage = stageOf(c.stage);
              const overdue = isOverdue(c.nextFollowUp);
              return (
                <button
                  type="button"
                  key={c.id}
                  className={overdue ? "mini-card needs-warn" : "mini-card"}
                  onClick={() => { setIsNew(false); setFocusFiles(false); setEditing(c); }}
                >
                  <span className="cell-id">
                    <span className="obj-tile obj-tile-md" data-obj={toneOf(customerLabel(c))} aria-hidden>
                      {initialsOf(customerLabel(c))}
                    </span>
                    <span className="id-words">
                      <span className="mini-card-name">{customerLabel(c)}</span>
                      {c.code ? <span className="id-sub">{c.code}</span> : null}
                    </span>
                  </span>
                  <span className="mini-card-rows">
                    {c.contact ? <span className="cell-line muted"><IconPerson />{c.contact}</span> : null}
                    {c.phone ? <span className="cell-line muted"><IconPhone />{c.phone}</span> : null}
                    {c.city || c.state ? (
                      <span className="cell-line muted"><IconPin />{[c.city, c.state].filter(Boolean).join(", ")}</span>
                    ) : null}
                    {c.nextFollowUp ? (
                      <span className="cell-line muted" style={overdue ? { color: "var(--warn)" } : undefined}>
                        <IconCalendar />{fmtDate(c.nextFollowUp)}
                      </span>
                    ) : null}
                  </span>
                  <span className="mini-card-foot">
                    <Chip tone={stage.tone} solid>{stage.label}</Chip>
                    <span className="strong">{dealValue(c) > 0 ? moneyList(dealValue(c), c.currency) : ""}</span>
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="table-wrap">
            {/* Motion owns the rows' transforms here, so the CSS entry
                animation must not also write one — see the note on
                .table.is-live in motion.css. */}
            <table className="table is-live">
              <thead>
                <tr>
                  <th style={{ width: 4 }} />
                  {/* The tick column, for a bulk request. */}
                  <th style={{ width: 30 }}>
                    <input
                      type="checkbox"
                      aria-label="Select every customer shown"
                      /* THE PAGE, not the whole filtered list. A tick box
                         that silently selects 276 customers when ten are
                         on screen is how a feedback request goes to
                         everybody. */
                      checked={paged.rows.length > 0 && paged.rows.every((c) => picked.has(c.id))}
                      ref={(el) => {
                        if (el) el.indeterminate = paged.rows.some((c) => picked.has(c.id))
                          && !paged.rows.every((c) => picked.has(c.id));
                      }}
                      onChange={(e) => setPicked((cur) => {
                        const next = new Set(cur);
                        for (const c of paged.rows) { if (e.target.checked) next.add(c.id); else next.delete(c.id); }
                        return next;
                      })}
                    />
                  </th>
                  <th>Company</th>
                  <th>Contact person</th>
                  <th>Location</th>
                  <th>Stage</th>
                  <th>Owner</th>
                  <th>Follow-up</th>
                  <th className="num">Deal value</th>
                  <th>Feedback</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {paged.rows.map((c) => {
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
                      <td onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          aria-label={`Select ${customerLabel(c)}`}
                          checked={picked.has(c.id)}
                          onChange={(e) => setPicked((cur) => {
                            const next = new Set(cur);
                            if (e.target.checked) next.add(c.id); else next.delete(c.id);
                            return next;
                          })}
                        />
                      </td>
                      <td data-head className="strong">
                        {/* The square is decoration for a sighted reader
                            scanning a long list; the name is the control.
                            So the square is hidden from screen readers
                            rather than read out as two stray letters. */}
                        <span className="cell-id">
                          <span className="obj-tile obj-tile-md" data-obj={toneOf(customerLabel(c))} aria-hidden>
                            {initialsOf(customerLabel(c))}
                          </span>
                          <span className="id-words">
                            <button type="button" className="row-open" onClick={(e) => { e.stopPropagation(); setIsNew(false); setFocusFiles(false); setEditing(c); }}>
                              {customerLabel(c)}
                            </button>
                            {c.code ? <span className="id-sub">{c.code}</span> : null}
                          </span>
                        </span>
                      </td>
                      <td data-label="Contact person">
                        {c.contact || c.phone ? (
                          <span className="cell-stack">
                            {c.contact ? <span className="cell-line"><IconPerson />{c.contact}</span> : null}
                            {c.phone ? <span className="cell-line muted"><IconPhone />{c.phone}</span> : null}
                          </span>
                        ) : "—"}
                      </td>
                      <td data-label="Location" className="muted">
                        {[c.city, c.state || c.country].filter(Boolean).length
                          ? <span className="cell-line"><IconPin />{[c.city, c.state || c.country].filter(Boolean).join(", ")}</span>
                          : "—"}
                      </td>
                      <td data-label="Stage"><Chip tone={stage.tone} solid>{stage.label}</Chip></td>
                      <td data-label="Owner">
                        <span className="cell-line">
                          <span className="who-mark sm" data-obj={toneOf(ownerName(c.ownerId))} aria-hidden>
                            {initialsOf(ownerName(c.ownerId))}
                          </span>
                          {ownerName(c.ownerId)}
                        </span>
                      </td>
                      <td data-label="Follow-up" className={overdue ? "" : "muted"} style={overdue ? { color: "var(--warn)" } : undefined}>
                        {c.nextFollowUp
                          ? <span className="cell-line"><IconCalendar />{fmtDate(c.nextFollowUp)}</span>
                          : "—"}
                      </td>
                      {/* THE SAME FIGURE THE PIPELINE BOARD SHOWS. Read straight off
                          `value`, a won deal printed whatever it was last
                          re-quoted at while the Pipeline board printed the
                          snapshot it was won for — one deal, two sizes,
                          two screens. dealValue defers to wonAmount. */}
                      <td data-label="Deal value" className="num strong">{dealValue(c) > 0 ? moneyList(dealValue(c), c.currency) : "—"}</td>
                      {/* WHETHER ANYBODY HAS ASKED THEM, visible without
                          opening the record — which is the only way the
                          second salesperson finds out before asking too. */}
                      <td data-label="Feedback" className="muted">
                        {(() => {
                          const last = lastRequest(requests, c.id);
                          if (!last) return "—";
                          return <Chip tone={askedRecently(requests, c.id) ? "warn" : "neutral"}>{agoLabel(last.sentAt)}</Chip>;
                        })()}
                      </td>
                      {/* STRAIGHT TO THE PAPERWORK. Files have always been
                          attachable to a customer, at the bottom of a long
                          sheet nobody scrolled to — which is the same thing
                          as not having the feature. This opens the record
                          with the documents in view. */}
                      <td data-actions>
                        {/* CALL AND WRITE, as the reference design puts
                            them: the two things somebody does with a
                            customer row all day, as the phone and the
                            address already on the record rather than as
                            anything new to fill in. Offered only when the
                            record HAS the number or the address — an icon
                            that opens an empty mail window teaches people
                            to stop pressing the icons. */}
                        {String(c.phone ?? "").trim() ? (
                          <a
                            className="icon-btn"
                            href={`tel:${String(c.phone).replace(/[^\d+]/g, "")}`}
                            title={`Call ${c.contact || customerLabel(c)} on ${c.phone}`}
                            aria-label={`Call ${customerLabel(c)}`}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <IconPhone />
                          </a>
                        ) : null}
                        {String(c.email ?? "").trim() ? (
                          <a
                            className="icon-btn"
                            href={`mailto:${String(c.email).trim()}`}
                            title={`Write to ${String(c.email).trim()}`}
                            aria-label={`Write to ${customerLabel(c)}`}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <IconMail />
                          </a>
                        ) : null}
                        {/* THE PAPERWORK, which is the third thing people
                            do with a row all day — straight to the files on
                            the record rather than down a sheet nobody
                            scrolled to. */}
                        <button
                          type="button"
                          className="icon-btn"
                          title={`Documents filed for ${customerLabel(c)}`}
                          aria-label={`Documents for ${customerLabel(c)}`}
                          onClick={(e) => { e.stopPropagation(); setIsNew(false); setFocusFiles(true); setEditing(c); }}
                        >
                          <IconDoc />
                        </button>
                        {/* AND THE REST BEHIND ONE BUTTON. Six text buttons
                            on a row made the actions column wider than the
                            company name and wrapped every row to six lines
                            on a laptop. The roles each item needs have not
                            changed — see RowMenu. */}
                        <RowMenu
                          label={`More for ${customerLabel(c)}`}
                          items={[
                            /* ANYONE SIGNED IN MAY ASK — Sales and Admin
                               alike, which is what the business wanted. The
                               ninety-day guard, not a role, is what stops a
                               customer being asked twice. */
                            {
                              label: "Request feedback",
                              icon: <IconStar />,
                              title: (() => {
                                const last = lastRequest(requests, c.id);
                                return last
                                  ? `Ask for a Google or Trustpilot review — last requested ${agoLabel(last.sentAt)}`
                                  : "Ask for a Google or Trustpilot review";
                              })(),
                              onSelect: () => setAsking([c]),
                            },
                            ...(onNewQuotation ? [{
                              label: "New quotation",
                              icon: <IconDoc />,
                              title: `Raise a quotation for ${customerLabel(c)}`,
                              onSelect: () => onNewQuotation(c.id),
                            }] : []),
                            ...(onSendProfile && String(c.email ?? "").trim() ? [{
                              label: "Send company profile",
                              icon: <IconMail />,
                              onSelect: () => onSendProfile([c.id]),
                            }] : []),
                            /* ADMINS ONLY, and the database says so too —
                               see the note in ReassignDialog. */
                            ...(canReassign ? [{
                              label: "Reassign",
                              icon: <IconPerson />,
                              onSelect: () => setReassigning(c),
                            }] : []),
                            /* LAST, deliberately: furthest from the items
                               above it, which are the ones used all day. */
                            ...(canRemove ? [{
                              label: "Delete",
                              danger: true,
                              title: mayDelete(removeWorkspace, c)
                                ? "Delete this customer"
                                : "Cannot be deleted — this customer has documents against them",
                              onSelect: () => askToRemove(c),
                            }] : []),
                          ]}
                        />
                      </td>
                    </motion.tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* ── the footer ───────────────────────────────────────────────
            Shown whenever there is anything at all, not only when there
            is more than one page: "Showing 1 – 6 of 6" is the sentence
            that tells somebody the filter did what they asked. The page
            window itself comes from domain/pagination. */}
        {shown.length > 0 ? (
          <div className="row wrap pager">
            <span className="field-hint">
              Showing {paged.from} – {paged.to} of {paged.total} customer{paged.total === 1 ? "" : "s"}
            </span>
            <span className="grow" />
            <label className="field-hint pager-size">
              Rows per page
              <Select
                value={String(perPage)}
                aria-label="Rows per page"
                onChange={(e) => setPerPage(Number(e.target.value))}
              >
                {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
              </Select>
            </label>
            {paged.pages > 1 ? (
              <nav className="pages" aria-label="Pages of customers">
                <button
                  type="button" className="page-btn" disabled={paged.page === 1}
                  aria-label="Previous page" onClick={() => setPage(paged.page - 1)}
                >
                  ‹
                </button>
                {pageNumbers(paged.page, paged.pages).map((n, i) => (
                  n === "gap"
                    ? <span key={`gap${i}`} className="page-gap" aria-hidden>…</span>
                    : (
                      <button
                        key={n}
                        type="button"
                        className={n === paged.page ? "page-btn is-on" : "page-btn"}
                        aria-current={n === paged.page ? "page" : undefined}
                        aria-label={`Page ${n}`}
                        onClick={() => setPage(n)}
                      >
                        {n}
                      </button>
                    )
                ))}
                <button
                  type="button" className="page-btn" disabled={paged.page === paged.pages}
                  aria-label="Next page" onClick={() => setPage(paged.page + 1)}
                >
                  ›
                </button>
              </nav>
            ) : null}
          </div>
        ) : null}
      </Card>

      <Confirm
        open={!!confirmRemove}
        title={confirmRemove ? `Delete ${customerLabel(confirmRemove)}?` : "Delete customer?"}
        body={confirmDeleteMessage(confirmRemove ? customerLabel(confirmRemove) : "")}
        confirmLabel="Delete"
        tone="danger"
        onConfirm={() => {
          const gone = confirmRemove;
          if (!gone) return;
          /* THE GUARD IS ASKED AGAIN HERE. The list can change under an open
             dialog — a colleague raises a quotation against this customer
             while the confirmation sits on screen — and the click that
             opened it is not the moment that matters. */
          const why = deleteBlockers(removeWorkspace, gone);
          if (why.length) {
            toast(why.join(" "), "warn");
            setConfirmRemove(null);
            return;
          }
          /* The customer's own files go with them. Fire-and-forget, as the
             document delete does: failing to tidy up must never be why a
             delete the user asked for does not happen. */
          void removeAttachmentsFor("customer", gone.id).catch(() => {});
          onChange(customers.filter((x) => x.id !== gone.id), workspace);
          toast(`${customerLabel(gone)} deleted.`, "good");
          setConfirmRemove(null);
        }}
        onCancel={() => setConfirmRemove(null)}
      />

      <Presence value={editing}>
        {(record, open) => (
        <CustomerSheet
          open={open}
          customer={record}
          /* Undefined where the workbench did not supply a saver — the
             action hides rather than appearing and then failing. */
          onSaveSubscription={onSaveSubscription}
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
            advances: extra.advances,
            sellerState: String((settings?.["company"] as { state?: string } | undefined)?.state ?? "Delhi"),
          })}
          unavailable={extra.unavailable}
          companyId={companyId ?? null}
          isNew={isNew}
          users={users}
          customFields={customFields}
          canReassign={canReassign}
          canCorrectAccount={canCorrectAccount}
          feedbackRequests={requests}
          onRequestFeedback={() => { if (editing) setAsking([editing]); }}
          currentUser={currentUser}
          settings={settings}
          /* So a won deal can be checked against its own paperwork. This
             screen's set carries no orders — invoices outrank them
             anyway, and a quotation is still better than nothing to
             compare against. */
          documents={documents}
          sellerState={String((settings?.["company"] as { state?: string } | undefined)?.state ?? "Delhi")}
          /* So an invoice the accountant uploads here can be sent on to
             the customer from the same panel. */
          api={api}
          onBillAdded={reload360}
          onOpenDocument={onOpenDocument}
          /* The sheet closes on the way out, for the same reason as a
             new quotation: the copy opens in its own editor, and two
             records on the page at once is how somebody edits the wrong
             one. */
          onCopyDocument={onCopyDocument
            ? (source, id) => { setEditing(null); setFocusFiles(false); onCopyDocument(source, id); }
            : undefined}
          /* The sheet is closed on the way out. It is a modal over this
             screen, and leaving it open behind the quotation editor
             would put two records on the page at once — and ask about
             unsaved edits over a document being written. */
          onNewQuotation={onNewQuotation && !isNew
            ? (id) => { setEditing(null); setFocusFiles(false); onNewQuotation(id); }
            : undefined}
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
      <FeedbackDialog
        open={asking.length > 0}
        customers={asking}
        requests={requests}
        documents={wonDocs}
        template={feedbackTemplate}
        mailbox={mailbox}
        checkingMailbox={mailbox === undefined}
        sending={sendingFeedback}
        progress={feedbackProgress}
        onSend={(r, channel) => { void sendFeedback(r, channel); }}
        previewWhatsApp={companyId ? (customerId) => previewWhatsApp({ companyId, template: "customer_review_request", customerId }) : undefined}
        onConnectMailbox={onConnectMailbox}
        onClose={() => { if (!sendingFeedback) setAsking([]); }}
      />

      <AssignLeadsDialog
        open={!assignLater && waitingLeads.length > 0 && !editing}
        leads={waitingLeads}
        users={users}
        defaultOwnerId={currentUser.id}
        onAssign={(next) => { void commit(next); }}
        onClose={() => setAssignLater(true)}
      />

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

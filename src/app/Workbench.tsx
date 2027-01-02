import { useState } from "react";
import { useViewHistory } from "./useViewHistory";
import { useCatalogCosts } from "./useCatalogCosts";
import { useAutomations } from "./useAutomations";
import { GlobalSearch, type SearchHit } from "./GlobalSearch";
import { ScanScreen } from "../features/scan/ScanScreen";
import type { NewKind } from "./AppShell";
import type { Intent } from "./intent";
import { TasksScreen } from "../features/tasks/TasksScreen";
import { TODAY } from "../domain/dates";
import { dueForRenewal } from "../domain/subscriptions/expiry";
import { saveSubscription } from "../domain/subscriptions/save";
import { computePaymentInfo } from "../domain/payments/ledger";
import { computeDocument } from "../domain/tax/compute";

const sellerStateOf = (settings: Record<string, unknown>): string =>
  ((settings["company"] as { state?: string })?.state) ?? "Delhi";
import { useToast } from "../components/Toast";
import { applyStage, type LostDetail, type StageId } from "../domain/pipeline/stages";
import { AppShell, PageHead } from "./AppShell";
import { BroadcastPopup } from "../features/broadcasts/BroadcastPopup";
import { Card } from "../components/primitives";
import { CustomersScreen } from "../features/customers/CustomersScreen";
import { mayReassign } from "../domain/customers/assignment";
import { PipelineBoard } from "../features/pipeline/PipelineBoard";
import { CustomerSheet } from "../features/customers/CustomerSheet";
import { Presence } from "../components/Presence";
import { NotificationBell } from "../components/NotificationBell";
import type { CrmEvent } from "../domain/notifications/events";
import { Showcase } from "./Showcase";
import { QuotationsScreen } from "../features/quotations/QuotationsScreen";
import { PurchaseInvoicesScreen } from "../features/purchasing/PurchaseInvoicesScreen";
import { VendorsScreen } from "../features/purchasing/VendorsScreen";
import { RequisitionsScreen } from "../features/purchasing/RequisitionsScreen";
import { purchaseOrderFromAward } from "../domain/purchasing/orderFromAward";
import type { DocSettings } from "../domain/documents/create";
import { OrdersScreen } from "../features/orders/OrdersScreen";
import { DispatchScreen } from "../features/orders/DispatchScreen";
import { RenewalsScreen } from "../features/subscriptions/RenewalsScreen";
import { SupportTicketsScreen } from "../features/support/SupportTicketsScreen";
import { ReceivablesScreen } from "../features/payments/ReceivablesScreen";
import { DashboardScreen } from "../features/dashboard/DashboardScreen";
import { ReportsScreen } from "../features/dashboard/ReportsScreen";
import { IntegrationsScreen } from "../features/settings/IntegrationsScreen";
import { SettingsScreen } from "../features/settings/SettingsScreen";
import { CatalogScreen } from "../features/catalog/CatalogScreen";
import { TeamScreen, type TeamMember } from "../features/team/TeamScreen";
import { IncentivesScreen } from "../features/incentives/IncentivesScreen";
import { ActivityScreen } from "../features/activity/ActivityScreen";
import { AssistantScreen } from "../features/assistant/AssistantScreen";
import { ProspectsScreen } from "../features/outreach/ProspectsScreen";
import { CampaignScreen } from "../features/outreach/CampaignScreen";
import { PaymentTrackerScreen } from "../features/paymentTracker/PaymentTrackerScreen";
import { PriceBookScreen } from "../features/priceBook/PriceBookScreen";
import { ApprovalsScreen } from "../features/purchasing/ApprovalsScreen";
import { usePendingPoApprovals } from "../features/purchasing/usePendingPoApprovals";
import { addAccount, readAccounts, type BankAccount } from "../domain/banking/accounts";
import { integrations } from "../integrations";
import { DOC_IMAGES } from "./demoData";
import type { CatalogProduct } from "../domain/catalog/types";
import { MailScreen } from "../features/mail/MailScreen";
import { InboxScreen } from "../features/whatsapp/InboxScreen";
import { ProfileMailerScreen } from "../features/profile/ProfileMailerScreen";
import type { WorkspaceData } from "../data/useWorkspace";
import { upsertCustomer } from "../domain/customers/customer";
import type { Customer } from "../domain/customers/customer";
import type { Workspace as OwnershipWorkspace } from "../domain/customers/cascade";
import { detectCustomerEvents } from "../domain/integrations/webhooks";
import { CompaniesPanel } from "../features/companies/CompaniesPanel";
import { roleIn, type Company } from "../data/companies";
import type { Role } from "../domain/analytics/scope";

/**
 * Every screen, and the routing between them.
 *
 * It owns no data. Whatever holds the records — the demo fixtures or a live
 * Supabase workspace — passes them in and takes the changes back, so both
 * modes run exactly the same screens. Anything that behaves differently
 * between a preview and the real thing is a bug waiting for the worst
 * possible moment.
 */

export interface WorkbenchProps {
  data: WorkspaceData;
  settings: Record<string, unknown>;
  team: TeamMember[];
  /** `email` is what a quotation is sent as and replied to, and
   *  `designation` is what prints under the sender's name in that email —
   *  both already arrive here from the profile. */
  user: { id: string; name: string; email?: string; designation?: string; phone?: string; role: string };
  onChange: <K extends keyof WorkspaceData>(key: K, next: WorkspaceData[K]) => void;
  onSettingsChange: (next: Record<string, unknown>) => void;
  /** Settings the database changed by itself — a document counter the
   *  allocation RPC advanced. Adopted locally, never written back. */
  onSettingsNote?: (next: Record<string, unknown>) => void;
  onTeamChange: (next: TeamMember[]) => void;
  onRestore: (backup: Record<string, unknown>) => void;
  onSignOut?: () => void;
  /** Shown across the top when it is worth interrupting for. */
  banner?: React.ReactNode;
  /** The company picker for the top bar, when this CRM holds more than one
   *  business. Built by the app root, which is what knows the list. */
  companyPicker?: React.ReactNode;
  /** Every company this person belongs to, and which is on screen — for the
   *  Companies panel. Read by the app root, passed down rather than fetched
   *  twice. */
  companies?: Company[];
  activeCompanyId?: string | null;
  /** Membership or a name changed; the root refetches the list so the picker
   *  and this panel agree. */
  onCompaniesChanged?: () => void;
  /** What has changed in the workspace since this screen last looked. */
  events?: CrmEvent[];
  onEventsSeen?: () => void;
}

/** The lighter shape the reassignment cascade works on: who owns what. */
const ownershipOf = (data: WorkspaceData): OwnershipWorkspace => ({
  quotes: data.quotations.map((q) => ({ id: q.id, ownerId: q.ownerId, customerId: q.customerId })),
  proformas: data.proformas.map((p) => ({ id: p.id, ownerId: p.ownerId, customerId: p.customerId })),
  invoices: data.invoices.map((i) => ({ id: i.id, ownerId: i.ownerId, customerId: i.customerId })),
  orders: data.orders.map((o) => ({ id: o.id, ownerId: o.ownerId, customerId: o.customerId })),
  challans: data.challans.map((c) => ({ id: c.id, ownerId: c.ownerId, orderId: c.orderId })),
  subscriptions: data.subscriptions.map((s) => ({ id: s.id, ownerId: s.ownerId, customerId: s.customerId })),
});

export function Workbench({
  data, settings, team, user, onChange, onSettingsChange, onSettingsNote, onTeamChange, onRestore, onSignOut, banner,
  events = [], onEventsSeen, companyPicker, companies = [], activeCompanyId = null, onCompaniesChanged,
}: WorkbenchProps) {
  /* The Back button walks these, and every screen has an address — see
     useViewHistory. `setView` keeps its name everywhere else because every
     call site means the same thing it always did: go to that screen. */
  const [view, setView] = useViewHistory();
  /* Customers handed from the Customers screen to the company-profile
     screen. Cleared once that screen has adopted them. */
  const [profileFor, setProfileFor] = useState<string[] | undefined>(undefined);
  /* Prospects handed from the Prospects screen to the composer. */
  const [composeFor, setComposeFor] = useState<string[] | undefined>(undefined);
  const [editing, setEditing] = useState<Customer | null>(null);
  /* What the header search or "+ New" asked the next screen to open. */
  const [intent, setIntent] = useState<(Intent & { view: string }) | null>(null);
  const intentFor = (v: string): Intent | null => (intent && intent.view === v ? intent : null);
  const request = (v: string, kind: Intent["kind"], id?: string) => {
    setView(v);
    setIntent({ view: v, kind, id, n: Date.now() });
  };
  const openHit = (h: SearchHit) => request(h.view, "open", h.id);
  const startNew = (kind: NewKind) => {
    const v = kind === "customer" ? "customers" : kind === "quotation" ? "quotations" : kind === "proforma" ? "proformas"
      : kind === "invoice" ? "invoices" : kind === "purchase-order" ? "purchase-orders" : "tasks";
    request(v, "new");
  };

  const { customers, quotations, proformas, purchaseOrders, invoices, orders, challans, subscriptions } = data;
  const isAdmin = user.role === "Admin";
  const canEditSettings = isAdmin || user.role === "Manager";

  /**
   * A bank account added from inside a document editor.
   *
   * WRITTEN HERE RATHER THAN IN THE EDITOR because the accounts list lives
   * in settings, which is one record for the whole company — the editor
   * holds a document. Offered only to someone who may change settings:
   * row-level security refuses a salesperson's write anyway, and a button
   * that fails silently is worse than one that is not there.
   */
  const addBankAccount = canEditSettings
    ? (account: BankAccount) =>
        onSettingsChange({ ...settings, bankAccounts: addAccount(readAccounts(settings), account) })
    : undefined;

  /* Both of these live in the settings row, exactly as they did in v1 —
     the catalog and the customer form's extra fields are configuration, not
     records, and the schema is not being changed to move them.

     THE BUYING PRICE NO LONGER DOES. Every member of the company may read
     the settings row, so a cost kept in it was a cost handed to every
     salesperson's browser on every page load. It lives in `catalog_costs`
     now and is merged back in below for whoever row-level security gives it
     to — see src/domain/catalog/costs.ts. */
  const catalogBase = (settings["productCatalog"] as CatalogProduct[] | undefined) ?? [];
  const customFields = (settings["customFields"] as { id: string; label: string }[] | undefined) ?? [];

  /** Reassigning a customer moves their documents too. The cascade returns
   *  the new ownership; this writes it back onto the full records, touching
   *  only the tables that actually changed. */
  const applyOwnership = (next: OwnershipWorkspace) => {
    const owners = (rows: { id: string; ownerId?: string }[]) =>
      new Map(rows.map((r) => [r.id, r.ownerId]));

    const move = <T extends { id: string; ownerId: string }>(
      key: keyof WorkspaceData,
      rows: T[],
      lookup: Map<string, string | undefined>,
    ) => {
      let changed = false;
      const updated = rows.map((row) => {
        const owner = lookup.get(row.id);
        if (!owner || owner === row.ownerId) return row;
        changed = true;
        return { ...row, ownerId: owner };
      });
      if (changed) onChange(key, updated as WorkspaceData[typeof key]);
    };

    move("quotations", quotations, owners(next.quotes));
    move("proformas", proformas, owners(next.proformas));
    move("invoices", invoices, owners(next.invoices));
    move("orders", orders, owners(next.orders));
    move("challans", challans, owners(next.challans));
    move("subscriptions", subscriptions, owners(next.subscriptions));
  };

  /* One place a document can move a customer along the board. It only ever
     moves them forward — see src/domain/pipeline/advance.ts, which decides
     whether there is a move at all. */
  const advanceCustomer = (customerId: string, stage: string, requote = false) => {
    handleCustomersChange(
      /* applyStage, not a bare field write: it is the one place that knows
         what else a stage carries — when a deal was won, what it was worth
         at the time, when it was last lost.

         `requote` matters here: a document moving a WON customer back onto
         the board is the one case where the win survives the move. A person
         dragging the same card by hand is correcting a mistake, and there
         the win must not survive. */
      customers.map((c) => (
        c.id === customerId
          ? { ...applyStage(c, stage as StageId, Date.now(), { requote }), updatedAt: Date.now() }
          : c
      )),
    );
  };

  /* WHAT BECAME OF A DEAL, as recorded from a document's own row.
     Different from advanceCustomer above in two ways that matter: it is a
     decision rather than a nudge, so it lands on a concluded deal too, and
     it carries what the deal was worth and why it was lost.

     THE FIGURE GOES TO `wonValue`, VIA applyStage, AND IT OVERWRITES.
     This used to only ever fill `value` in, and only where the customer
     had none, on the reasoning that a figure somebody typed about the
     customer beat one quotation's total. Both halves of that were wrong
     and were reported as wrong — total sales not matching the order won.
     The typed figure is a rough estimate from the day the lead was
     created; `detail.value` is the total of the document somebody has
     just pressed "Order won" on. The precedence now lives in applyStage
     (StageChange.wonValue), which is where it can be tested.

     `value` is still filled in where it is empty, so the customer's own
     card is not blank, but a typed estimate is never overwritten: it is
     what somebody expected, kept beside what actually happened. */
  const recordDealOutcome = (
    customerId: string,
    stage: StageId,
    detail?: { value?: number; lost?: LostDetail },
  ) => {
    handleCustomersChange(
      customers.map((c) => {
        if (c.id !== customerId) return c;
        const estimated = detail?.value && !(Number(c.value) > 0) ? { ...c, value: detail.value } : c;
        return {
          ...applyStage(estimated, stage, Date.now(), { wonValue: detail?.value }),
          ...(detail?.lost ?? {}),
          updatedAt: Date.now(),
        };
      }),
    );
  };

  /* Invoices are in here because the incentive calculation is measured on
     them. Leaving them out is why a raised, accepted invoice counted for
     nothing on that screen. */
  const analytics = { customers, quotations, proformas, invoices, orders, challans, subscriptions };

  /**
   * Every place a customer record is saved funnels through here — the
   * pipeline board drag, the customer sheet, and the customers list's inline
   * edits. Wrapping the one choke point catches deal-created, stage-changed
   * (including won/lost) and activity-logged for all three without any of
   * those screens needing to know webhooks exist.
   *
   * Dispatch is fire-and-forget: the real write happens either way, and a
   * webhook failing to send must never be why a salesperson's edit didn't
   * save. `sendWebhookEvent` decides server-side whether anything is even
   * configured — this always fires, cheaply, and the server no-ops when
   * webhooks are off.
   */
  const handleCustomersChange = (next: Customer[]) => {
    for (const { kind, payload } of detectCustomerEvents(customers, next)) {
      integrations.sendWebhookEvent(kind, payload).catch(() => {});
    }
    onChange("customers", next);
  };

  /* The CRM running its own process: stages, the document chain and
     follow-up tasks. See src/domain/automation/flow.ts. */
  const toast = useToast();

  /* The catalog every screen below is handed: the products from settings,
     the costs from the table that refuses them to Sales. */
  const { catalog, split: splitCatalog } = useCatalogCosts(activeCompanyId, catalogBase);

  /**
   * Saving the catalog, in two writes.
   *
   * The cost write is reported when it fails and the product write is not
   * rolled back, deliberately: the products are the catalog, and losing
   * somebody's import because a cost row would not go in would be the worse
   * half to lose. The message says which half is missing so it can be done
   * again.
   */
  const saveCatalog = (next: CatalogProduct[]) => {
    const { products, write } = splitCatalog(next);
    onSettingsChange({ ...settings, productCatalog: products });
    void write().catch((err: unknown) => {
      toast(
        err instanceof Error && err.message
          ? `The catalog was saved but the buying prices were not: ${err.message}`
          : "The catalog was saved but the buying prices were not.",
        "bad",
      );
    });
  };
  useAutomations({
    data, settings, user, onChange, onSettingsNote,
    onCustomersChange: handleCustomersChange,
    notify: (text) => toast(text, "info"),
  });

  /* Live counts for the nav: what is due for this person (or everyone, for
     an admin), not totals. */
  const todayIso = TODAY();
  const mine = <T extends { ownerId?: string }>(r: T) => isAdmin || r.ownerId === user.id;
  /* Asked again on every navigation. The count is a select the database
     refuses for a salesperson, so it is zero for them without this file
     knowing anything about roles. */
  const waitingApprovals = usePendingPoApprovals(activeCompanyId, view);
  const badges: Record<string, number> = {
    "discount-approvals": waitingApprovals,
    tasks: customers.filter((c) => mine(c) && c.nextFollowUp && c.nextFollowUp <= todayIso).length,
    renewals: dueForRenewal(subscriptions.filter(mine), 30).filter((s) => (s.expiryDate ?? "") >= todayIso).length,
    receivables: invoices.filter((i) => mine(i) && i.status === "Issued" && i.validUntil && i.validUntil < todayIso
      && computePaymentInfo(i, computeDocument(i, sellerStateOf(settings)).grand, todayIso).overdue).length,
  };

  return (
    <AppShell
      view={view}
      onNavigate={setView}
      user={user}
      brand={settings["company"] as { name?: string; logo?: string } | undefined}
      onSignOut={onSignOut}
      banner={banner}
      bell={<NotificationBell events={events} onOpen={() => onEventsSeen?.()} />}
      companyPicker={companyPicker}
      search={<GlobalSearch data={data} onOpen={openHit} />}
      onNew={startNew}
      badges={badges}
    >
      {/* At the shell, not on a screen: a message from an admin has to reach
          somebody wherever they happen to be looking. */}
      <BroadcastPopup names={new Map(team.map((m) => [m.id, m.name]))} />

      {view === "dashboard" ? (
        <DashboardScreen
          workspace={analytics}
          users={team}
          currentUser={user}
          settings={settings}
          onNavigate={setView}
          companyId={activeCompanyId}
        />
      ) : view === "reports" ? (
        <ReportsScreen workspace={analytics} users={team} currentUser={user} settings={settings} />
      ) : view === "tasks" ? (
          <TasksScreen
            customers={customers}
            users={team}
            currentUser={user}
            onChange={handleCustomersChange}
            onOpenCustomer={(c) => request("customers", "open", c.id)}
            startNew={intentFor("tasks")?.kind === "new" ? intentFor("tasks")!.n : undefined}
          />
      ) : view === "mail" ? (
        <MailScreen api={integrations} />
      ) : view === "whatsapp" ? (
        <InboxScreen
          companyId={activeCompanyId}
          customers={customers}
          /* Straight to the customer the message came from, because the
             next question after reading a reply is always "who is this and
             what have we quoted them?". */
          onOpenCustomer={(id) => request("customers", "open", id)}
        />
      ) : view === "customers" ? (
        <CustomersScreen
          intent={intentFor("customers")}
          customers={customers}
          workspace={ownershipOf(data)}
          documents={{ quotations, proformas, invoices }}
          subscriptions={subscriptions}
          users={team}
          customFields={customFields}
          currentUser={user}
          settings={settings}
          api={integrations}
          companyId={activeCompanyId}
          onChange={(next, ownership) => { handleCustomersChange(next); applyOwnership(ownership); }}
          /* A subscription raised from a customer's account goes into the
             same list the renewals screen reads, through the same rule —
             it is one record store, not a copy kept beside it. */
          onSaveSubscription={(sub) => onChange("subscriptions", saveSubscription(subscriptions, sub))}
          /* Straight to the company-profile screen with these customers
             already chosen, rather than a second mail composer here. */
          onSendProfile={(ids) => { setProfileFor(ids); setView("company-profile"); }}
          /* The quotation is still raised on the screen that owns
             quotations — the same editor, the same numbering, the same
             approval rules. Only the customer travels with the request. */
          onNewQuotation={(id) => request("quotations", "new", id)}
          onConnectMailbox={() => setView("integrations")}
          /* A document row on the customer opens the real record, on the
             screen that owns it. The same route the header search uses,
             so there is one way in and not two. */
          onOpenDocument={(source, id) => request(
            source === "quotation" ? "quotations" : source === "proforma" ? "proformas" : "invoices",
            "open",
            id,
          )}
          /* ASKED FOR: several quotations for one customer, option A and
             option B, without retyping the lines. The copy is made by
             the screen that owns the document, which is where the number
             is drawn from the series on the server — so there is still
             exactly one place that can hand out a document number. */
          onCopyDocument={(source, id) => request(
            source === "quotation" ? "quotations" : source === "proforma" ? "proformas" : "invoices",
            "copy",
            id,
          )}
        />
      ) : view === "pipeline" ? (
        <main className="page">
          <PageHead
            title="Pipeline"
            sub="Drag a deal to move it. Moving to Lost asks why — you can always skip."
          />
          <PipelineBoard customers={customers} documents={analytics} sellerState={sellerStateOf(settings)} users={team} onChange={handleCustomersChange} onOpen={setEditing} />
          <Presence value={editing}>
            {(record, open) => (
            <CustomerSheet
              open={open}
              customer={record}
              users={team}
              customFields={customFields}
              canReassign={mayReassign(user.role)}
              currentUser={user}
              settings={settings}
              /* So a won deal can be checked against its own paperwork —
                 the figure the reports count, beside the invoice. */
              documents={analytics}
              sellerState={sellerStateOf(settings)}
              onSave={(next) => {
                handleCustomersChange(customers.map((c) => (c.id === next.id ? next : c)));
                setEditing(null);
              }}
              onClose={() => setEditing(null)}
            />
            )}
          </Presence>
        </main>
      ) : view === "quotations" ? (
        <QuotationsScreen
          companyId={activeCompanyId}
          related={{ proformas, invoices, orders }}
          docType="quotation"
          intent={intentFor("quotations")}
          documents={quotations}
          customers={customers}
          catalog={catalog}
          settings={settings}
          docImages={DOC_IMAGES}
          api={integrations}
          currentUser={user}
          onChange={(docs, s) => { onChange("quotations", docs); onSettingsChange(s); }}
          onSettingsNote={onSettingsNote}
          team={team}
          customFields={customFields}
          onCreateCustomer={(c: Customer) => handleCustomersChange([c, ...customers])}
          onUpdateCustomer={(c: Customer) => handleCustomersChange(upsertCustomer(customers, c))}
          onOpenCustomerRecord={(id: string) => request("customers", "open", id)}
          onCreateBankAccount={addBankAccount}
          onCustomerStage={advanceCustomer}
          onDealOutcome={recordDealOutcome}
          onCreateProforma={(pf) => { onChange("proformas", [pf, ...proformas]); setView("proformas"); }}
          onCreateInvoice={(inv) => { onChange("invoices", [inv, ...invoices]); setView("invoices"); }}
        />
      ) : view === "proformas" ? (
        <QuotationsScreen
          companyId={activeCompanyId}
          related={{ proformas, invoices, orders }}
          docType="proforma"
          intent={intentFor("proformas")}
          documents={proformas}
          customers={customers}
          catalog={catalog}
          settings={settings}
          docImages={DOC_IMAGES}
          api={integrations}
          currentUser={user}
          onChange={(docs, s) => { onChange("proformas", docs); onSettingsChange(s); }}
          onSettingsNote={onSettingsNote}
          team={team}
          customFields={customFields}
          onCreateCustomer={(c: Customer) => handleCustomersChange([c, ...customers])}
          onUpdateCustomer={(c: Customer) => handleCustomersChange(upsertCustomer(customers, c))}
          onOpenCustomerRecord={(id: string) => request("customers", "open", id)}
          onCreateBankAccount={addBankAccount}
          onCreateOrder={(order) => { onChange("orders", [order, ...orders]); setView("orders"); }}
          onCustomerStage={advanceCustomer}
          onCreateInvoice={(inv) => { onChange("invoices", [inv, ...invoices]); setView("invoices"); }}
        />
      ) : view === "invoices" ? (
        <QuotationsScreen
          companyId={activeCompanyId}
          related={{ proformas, invoices, orders }}
          docType="invoice"
          intent={intentFor("invoices")}
          documents={invoices}
          customers={customers}
          catalog={catalog}
          settings={settings}
          docImages={DOC_IMAGES}
          api={integrations}
          currentUser={user}
          onChange={(docs, s) => { onChange("invoices", docs); onSettingsChange(s); }}
          onSettingsNote={onSettingsNote}
          team={team}
          customFields={customFields}
          onCreateCustomer={(c: Customer) => handleCustomersChange([c, ...customers])}
          onUpdateCustomer={(c: Customer) => handleCustomersChange(upsertCustomer(customers, c))}
          onOpenCustomerRecord={(id: string) => request("customers", "open", id)}
          onCreateBankAccount={addBankAccount}
        />
      ) : view === "scan" ? (
        <ScanScreen data={data} onOpen={openHit} />
      ) : view === "receivables" ? (
        <ReceivablesScreen
          invoices={invoices}
          users={team}
          currentUser={user}
          settings={settings}
          onChange={(next) => onChange("invoices", next)}
        />
      ) : view === "requirements" ? (
        <RequisitionsScreen
          companyId={activeCompanyId}
          currentUser={user}
          settings={settings}
          onOpenSuppliers={() => setView("suppliers")}
          /* The awarded lines become purchase orders HERE, in the list
             the Purchase orders screen already edits and saves — so the
             numbering, the approval rule and the company's own details
             have exactly one implementation. The requirements screen
             decides what is ordered; this raises it and takes the buyer
             to it. */
          onRaiseOrders={async (drafts, req, vendorList) => {
            const customer = req.customerId
              ? customers.find((c) => c.id === req.customerId) ?? null
              : null;
            const made = drafts.map((d) => purchaseOrderFromAward(d, {
              req,
              settings: settings as unknown as DocSettings,
              user,
              customer,
              vendor: vendorList.find((v) => v.id === d.vendorId) ?? null,
            }));
            onChange("purchaseOrders", [...made, ...purchaseOrders]);
            /* Straight to the first one: a draft order nobody opens is
               a draft order nobody sends. */
            if (made[0]) request("purchase-orders", "open", made[0].id);
            return made.length;
          }}
        />
      ) : view === "suppliers" ? (
        <VendorsScreen
          companyId={activeCompanyId}
          currentUser={user}
          /* The names already on file, so day one is not an empty list. */
          products={catalog}
          purchaseOrders={purchaseOrders}
        />
      ) : view === "purchase-bills" ? (
        /* Every vendor invoice, against the order it answers. The
           accountant's screen: it is where the PDFs are downloaded
           from and where what is owed to each vendor is read. */
        <PurchaseInvoicesScreen
          companyId={activeCompanyId}
          currentUser={user}
          settings={settings}
          /* So a bill can be filed from this screen too — against an
             order, never from nowhere. See ChooseOrderDialog. */
          purchaseOrders={purchaseOrders}
          onOpenOrders={() => setView("purchase-orders")}
        />
      ) : view === "purchase-orders" ? (
        <QuotationsScreen
          companyId={activeCompanyId}
          related={{ proformas, invoices, orders }}
          docType="purchase_order"
          intent={intentFor("purchase-orders")}
          documents={purchaseOrders}
          customers={customers}
          catalog={catalog}
          settings={settings}
          docImages={DOC_IMAGES}
          api={integrations}
          currentUser={user}
          onChange={(docs, s) => { onChange("purchaseOrders", docs); onSettingsChange(s); }}
          onSettingsNote={onSettingsNote}
          team={team}
          customFields={customFields}
          onCreateCustomer={(c: Customer) => handleCustomersChange([c, ...customers])}
          onUpdateCustomer={(c: Customer) => handleCustomersChange(upsertCustomer(customers, c))}
          onOpenCustomerRecord={(id: string) => request("customers", "open", id)}
          onCreateBankAccount={addBankAccount}
        />
      ) : view === "orders" ? (
        <OrdersScreen
          focusNumber={intentFor("orders") ? orders.find((o) => o.id === intentFor("orders")!.id)?.number : undefined}
          orders={orders}
          challans={challans}
          settings={settings}
          currentUser={user}
          onChange={(o, c, s) => { onChange("orders", o); onChange("challans", c); onSettingsChange(s); }}
          onSettingsNote={onSettingsNote}
          companyId={activeCompanyId}
        />
      ) : view === "dispatch" ? (
        <DispatchScreen challans={challans} onChange={(next) => onChange("challans", next)} />
      ) : view === "subscriptions" || view === "renewals" ? (
        <RenewalsScreen
          openId={intentFor(view)?.id}
          subscriptions={subscriptions}
          customers={customers}
          companyId={activeCompanyId}
          currentUser={user}
          onChange={(next) => onChange("subscriptions", next)}
        />
      ) : view === "support" ? (
        <SupportTicketsScreen myId={user?.id ?? ""} />
      ) : view === "integrations" ? (
        <IntegrationsScreen api={integrations} user={user} users={team} settings={settings} onSettingsChange={onSettingsChange} />
      ) : view === "payment-tracker" ? (
        <PaymentTrackerScreen currentUser={user} users={team} customers={customers} companyId={activeCompanyId} />
      ) : view === "price-book" ? (
        /* THE ROLE HERE IS THE ONE IN THIS COMPANY, not the one on the
           profile. They differ: profiles.role is a single value for the
           person, and company_members.role is their authority in the
           business on screen — somebody can be Sales in one and Admin in
           another, and profiles.role has no 'Accounts' value at all. The
           price book's own checks are all against company_members, so the
           tabs have to be too, or a company's Admin would be shown a
           salesperson's screen. Which tabs appear is a courtesy either
           way: the data behind them is refused by the database, not by
           this line. */
        <PriceBookScreen
          company={activeCompanyId ?? ""}
          role={(roleIn(companies, activeCompanyId) as Role) || "Sales"}
        />
      ) : view === "discount-approvals" ? (
        <ApprovalsScreen
          company={activeCompanyId ?? ""}
          role={(roleIn(companies, activeCompanyId) as Role) || "Sales"}
          /* Which state the company issues from, so a purchase order in
             the approvals queue is totalled with the same CGST/SGST or
             IGST split the document itself shows. */
          sellerState={String((settings as Record<string, unknown>)?.["state"] ?? "")}
        />
      ) : view === "prospects" ? (
        <ProspectsScreen
          currentUser={user}
          onCompose={(ids) => { setComposeFor(ids); setView("campaigns"); }}
        />
      ) : view === "campaigns" ? (
        <CampaignScreen
          currentUser={user}
          settings={settings}
          preselected={composeFor}
          /* Cleared once the composer has taken them, so navigating back to
             Campaigns later does not silently re-select a list somebody
             chose days ago. */
          onDoneWithPreselection={() => setComposeFor(undefined)}
        />
      ) : view === "assistant" ? (
        <AssistantScreen api={integrations} workspace={analytics} users={team} currentUser={user} settings={settings} />
      ) : view === "activity" ? (
        <ActivityScreen workspace={analytics} users={team} currentUser={user} settings={settings} />
      ) : view === "catalog" ? (
        <CatalogScreen
          catalog={catalog}
          canEdit={canEditSettings}
          onChange={saveCatalog}
        />
      ) : view === "company-profile" ? (
        <ProfileMailerScreen
          api={integrations}
          customers={customers}
          settings={settings}
          user={user}
          companyId={activeCompanyId}
          /* The same test the rest of this file uses for a settings write:
             the PDF everybody sends is company configuration. */
          canManageProfile={canEditSettings}
          preselected={profileFor}
          onDoneWithPreselection={() => setProfileFor(undefined)}
        />
      ) : view === "team" ? (
        <TeamScreen
          api={integrations}
          members={team}
          currentUser={user}
          companyId={activeCompanyId}
          companyName={companies.find((c) => c.id === activeCompanyId)?.name}
          onChange={onTeamChange}
        />
      ) : view === "companies" ? (
        <main className="page">
          <PageHead
            title="Companies"
            sub="Which business each person works in, and what they may do there."
          />
          <CompaniesPanel
            companies={companies}
            activeId={activeCompanyId}
            everybody={team}
            onChanged={() => onCompaniesChanged?.()}
          />
        </main>
      ) : view === "incentives" ? (
        <IncentivesScreen workspace={analytics} settings={settings} users={team} currentUser={user} />
      ) : view === "settings" ? (
        <SettingsScreen
          currentUser={user}
          companyId={activeCompanyId}
          users={team}
          settings={settings}
          canEdit={canEditSettings}
          onChange={onSettingsChange}
          api={integrations}
          workspaceForBackup={() => ({ ...analytics, settings })}
          onRestore={onRestore}
        />
      ) : view === "components" ? (
        <Showcase />
      ) : (
        <main className="page">
          <PageHead title="Nothing here" sub="That screen doesn't exist." />
          <Card>
            <p style={{ margin: 0 }}>Pick something from the sidebar.</p>
          </Card>
        </main>
      )}
    </AppShell>
  );
}

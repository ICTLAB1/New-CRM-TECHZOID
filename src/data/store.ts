import type { Db, DbRealtime } from "./db";
import { getDb, getRealtime } from "./backend";
import { ENTITY_EXTRA_COLS, ENTITY_READ_COLS, ENTITY_TABLES, dataToSave, rowToItem, selectFor, type EntityBase, type EntityRow, type EntityTable } from "./entities";
import { normalizeCustomer, normalizeDocument } from "./normalize";
import { OBJ_TYPE, type ObjType } from "../domain/documents/objType";
import type { Customer } from "../domain/customers/customer";
import type { SalesDocument } from "../domain/documents/create";
import type { SalesOrder, DeliveryChallan } from "../domain/orders/create";
import type { Subscription } from "../domain/subscriptions/expiry";

/**
 * Everything that reads or writes the database.
 *
 * Built around a client rather than reaching for one, so the write path — the
 * code that changes a customer's records — can be tested without a database
 * behind it. `store` is the instance the app uses; `createStore` is what the
 * tests drive.
 */

export interface Profile {
  id: string;
  name: string;
  email: string;
  role: string;
  /** Their own job title, printed under their name on email they send.
   *  Not the company's authorised signatory — that stays in settings. */
  designation?: string;
  /** Their own mobile, printed the same way. The company number in Settings
   *  is the fallback for anyone who has not set one. */
  phone?: string;
}

export interface WorkspaceData {
  customers: Customer[];
  quotations: SalesDocument[];
  proformas: SalesDocument[];
  /** What the company BUYS, from suppliers. Its own table, not a flag on
   *  quotations: the two face opposite directions, and mixing them would
   *  count money owed as money owed to us on every report. */
  purchaseOrders: SalesDocument[];
  /** Tax invoices. What is PAID is never a field here — it is derived from
   *  each invoice's payment ledger, so a status cannot disagree with the
   *  money. */
  invoices: SalesDocument[];
  orders: SalesOrder[];
  challans: DeliveryChallan[];
  subscriptions: Subscription[];
}

/** App-side name to database table. The table is called `quotes`; every
 *  screen calls them quotations. */
export const TABLE_OF: Record<keyof WorkspaceData, EntityTable> = {
  customers: "customers",
  quotations: "quotes",
  proformas: "proformas",
  purchaseOrders: "purchase_orders",
  invoices: "invoices",
  orders: "orders",
  challans: "challans",
  subscriptions: "subscriptions",
};

export interface LoadedWorkspace {
  data: WorkspaceData;
  settings: Record<string, unknown>;
  profiles: Profile[];
}

/**
 * @param companyId Which company's records this store reads and writes.
 *
 * WHY THE CLIENT FILTERS AS WELL AS THE DATABASE. Row-level security already
 * limits every read to companies this person belongs to — but somebody who
 * belongs to TWO would then get both companies' customers in one list, which
 * is not a security failure, it is a nonsense screen. RLS decides what may
 * be seen; this decides what is being looked at. Both are needed, and the
 * one that must never be relied on alone is this one.
 */
export function createStore(
  client: Db,
  companyId: () => string | null = () => null,
  /* Absent until Web PubSub is wired up. See `subscribeAll`. */
  live?: DbRealtime,
) {

  async function fetchEntity<T extends EntityBase>(table: EntityTable): Promise<T[]> {
    /* Narrowed to the company on screen when there is one. A workspace that
       has not run migration 033 has no company column, so no filter is
       applied and everything behaves exactly as it did before. */
    const id = companyId();
    const read = async (columns: string): Promise<EntityRow[]> => {
      const query = client.from(table).select(columns);
      const { data, error } = await (id ? query.eq("company_id", id) : query);
      if (error) throw error;
      return (data as EntityRow[] | null) || [];
    };

    try {
      return (await read(selectFor(table))).map((r) => rowToItem<T>(r));
    } catch (err) {
      /*
       * FALL BACK TO THE THREE COLUMNS EVERY WORKSPACE HAS.
       *
       * Only purchase_orders asks for more, and only since migration 077
       * — which a workspace may not have run. Without this, selecting a
       * column that does not exist fails the whole query, and because
       * loadAll waits on every table at once, one missing column takes
       * the entire CRM down rather than one feature. The same care is
       * taken over the company filter a few lines up, for the same
       * reason.
       *
       * What is lost is the approval state, and rowToItem reads a row
       * without those columns as unapproved — which is the safe way for
       * it to be wrong. Anything else that failed throws on the retry.
       */
      if (!ENTITY_READ_COLS[table]?.length) throw err;
      return (await read("id, owner_id, data")).map((r) => rowToItem<T>(r));
    }
  }

  /**
   * The settings of the company on screen.
   *
   * Each company has its own row: its own name, GSTIN, logo, bank details,
   * document prefixes and terms. Carrying one set across two businesses is
   * how a second company ends up invoicing under the first one's tax number.
   *
   * `maybeSingle`, not `single`: a company whose settings row has not been
   * created yet is an empty workspace to fill in, not an error that stops
   * the CRM loading.
   */
  async function fetchSettings(): Promise<Record<string, unknown>> {
    const id = companyId();
    const query = client.from("settings").select("data");
    const { data, error } = id
      ? await query.eq("company_id", id).maybeSingle()
      : await query.eq("id", "main").maybeSingle();
    if (error) throw error;
    return ((data as { data?: Record<string, unknown> } | null)?.data) ?? {};
  }

  async function fetchProfiles(): Promise<Profile[]> {
    const { data, error } = await client
      .from("profiles")
      .select("id, name, role, email, designation, phone")
      /* A removed account keeps its row — every quotation and customer it
         owned still points at it — but has its email blanked so it can
         never be signed in to again (admin-users delete_user). It is not on
         the team any more, so it is not listed here. Without this filter a
         removed person came straight back on the next refresh. */
      .neq("email", "")
      .order("created_at", { ascending: true });
    if (error) throw error;
    /* ZoidFlow Support's own account is never part of the customer's team:
       it is kept out of the team screen, every assignee and owner picker,
       and every "created by / edited by" name the customer could see, so a
       support visit leaves no visible trace in their CRM. Our own record of
       what support did lives in the console's audit log, not here. */
    return ((data as Profile[] | null) || []).filter((p) => (p.email ?? "").toLowerCase() !== "support@zoidflow.support");
  }

  /**
   * Everything, in one round of parallel reads, normalised as it arrives.
   *
   * NORMALISATION HAPPENS HERE AND NOWHERE ELSE. The live database holds
   * documents written before `currency`, `taxType` and `billCountry` existed;
   * filling them in on the way in is what lets every screen read a field
   * without first asking whether it is there.
   */
  async function load(): Promise<LoadedWorkspace> {
    const [customers, quotations, proformas, purchaseOrders, invoices, orders, challans, subscriptions, settings, profiles] =
      await Promise.all([
        fetchEntity<Customer>("customers"),
        fetchEntity<SalesDocument>("quotes"),
        fetchEntity<SalesDocument>("proformas"),
        fetchEntity<SalesDocument>("purchase_orders"),
        fetchEntity<SalesDocument>("invoices"),
        fetchEntity<SalesOrder>("orders"),
        fetchEntity<DeliveryChallan>("challans"),
        fetchEntity<Subscription>("subscriptions"),
        fetchSettings(),
        fetchProfiles(),
      ]);

    const asCustomer = (c: Customer): Customer =>
      normalizeCustomer(c as unknown as Record<string, unknown>) as unknown as Customer;
    /* Curried by type, because the type is the one thing the record itself
       may not know — see the note on normalizeDocument. */
    const asDoc = (objType: ObjType) => <T,>(d: T): T =>
      normalizeDocument(d as unknown as Record<string, unknown>, objType) as unknown as T;

    return {
      data: {
        customers: customers.map(asCustomer),
        quotations: quotations.map(asDoc(OBJ_TYPE.quotation)),
        proformas: proformas.map(asDoc(OBJ_TYPE.proforma)),
        purchaseOrders: purchaseOrders.map(asDoc(OBJ_TYPE.purchase_order)),
        invoices: invoices.map(asDoc(OBJ_TYPE.invoice)),
        orders: orders.map(asDoc(OBJ_TYPE.order)),
        challans,
        subscriptions,
      },
      settings,
      profiles,
    };
  }

  /**
   * Diff `next` against `prev` by id and issue the minimum set of upserts and
   * deletes needed to bring the table in line.
   *
   * Authorisation is NOT decided here. RLS rejects anything a Sales user may
   * not touch — this must never be "helpfully" widened to pre-filter on the
   * client, because that turns a database guarantee into a UI convention.
   */
  async function syncEntity<T extends EntityBase>(
    table: EntityTable,
    prev: readonly T[],
    next: readonly T[],
    now: () => string = () => new Date().toISOString(),
  ): Promise<void> {
    const prevMap = new Map(prev.map((x) => [x.id, x]));
    const nextMap = new Map(next.map((x) => [x.id, x]));
    const ops: PromiseLike<{ error: unknown }>[] = [];

    for (const [id, item] of nextMap) {
      const prevItem = prevMap.get(id);
      /* An unchanged row is not rewritten. Saving a customer must not rewrite
         the whole table: every touched row bumps updated_at, and every bumped
         row wakes every other signed-in browser through realtime. */
      if (prevItem && JSON.stringify(prevItem) === JSON.stringify(item)) continue;
      const { ownerId, ...rest } = item;
      /* The approval columns ride along on the item so the screens can
         read them; they are not the browser's to write. See entities.ts. */
      const blob = dataToSave(rest as Record<string, unknown>);
      ops.push(
        client.from(table).upsert({
          id,
          owner_id: ownerId,
          data: blob,
          updated_at: now(),
          /* Stamped on every write. The column has a database default that
             resolves to the writer's own company, which keeps an older
             deployment working — but a browser that KNOWS which company it
             is in must say so, or somebody who belongs to two would file
             the second company's work under the first. */
          ...(companyId() ? { company_id: companyId() } : {}),
          ...ENTITY_EXTRA_COLS[table](item),
        }) as unknown as PromiseLike<{ error: unknown }>,
      );
    }
    for (const id of prevMap.keys()) {
      if (!nextMap.has(id)) {
        ops.push(client.from(table).delete().eq("id", id) as unknown as PromiseLike<{ error: unknown }>);
      }
    }

    const results = await Promise.all(ops);
    const failed = results.find((r) => r && r.error);
    if (failed) throw failed.error;
  }

  async function syncSettings(
    prev: Record<string, unknown>,
    next: Record<string, unknown>,
    now: () => string = () => new Date().toISOString(),
  ): Promise<void> {
    if (JSON.stringify(prev) === JSON.stringify(next)) return;
    const id = companyId();
    const write = client.from("settings").update({ data: next, updated_at: now() });
    const { error } = id ? await write.eq("company_id", id) : await write.eq("id", "main");
    if (error) throw error;
  }

  /**
   * Live sync: any row change in any of these tables fires `onChange(table)`
   * so every signed-in screen refetches. Respects RLS automatically.
   *
   * A client with no realtime — which is every client once this leaves
   * Supabase, until Web PubSub is wired up — gets a subscription that does
   * nothing. That is a slower refresh, not a stale screen: `useWorkspace`
   * polls on a timer underneath this and refetches whenever the tab comes
   * back into focus. Both of those are the floor, and the floor is what
   * carries the CRM if this returns nothing.
   */
  function subscribeAll(onChange: (table: string) => void): { unsubscribe: () => void } {
    if (!live) return { unsubscribe: () => {} };
    const channel = live.channel("crm-live-sync");
    [...ENTITY_TABLES, "settings"].forEach((table) => {
      channel.on(
        "postgres_changes",
        { event: "*", schema: "public", table } as never,
        () => onChange(table),
      );
    });
    channel.subscribe();
    return { unsubscribe: () => { void channel.unsubscribe(); } };
  }

  /**
   * Ask the database whether anything has changed, as cheaply as it can be
   * asked. The answer is deliberately untyped here — livePulse.readPulse
   * does the reading, defensively, because this runs every few seconds for
   * the life of a session and a surprising shape must not throw into a
   * timer.
   */
  async function pulse(): Promise<unknown> {
    const { data, error } = await client.rpc("workspace_pulse", {});
    if (error) throw new Error(String((error as { message?: string }).message ?? "pulse failed"));
    return data;
  }

  const api: Store = { fetchEntity, fetchSettings, fetchProfiles, load, syncEntity, syncSettings, subscribeAll, pulse };
  return api;
}

/**
 * Written out rather than inferred with `ReturnType<typeof createStore>`.
 *
 * Inferring it made the two refer to each other: the store's own `store()`
 * below is declared to return `Store`, `Store` came from whatever
 * `createStore` returned, and `createStore` could not be resolved until its
 * argument had been checked against a client type that the inference was
 * still in the middle of. The compiler's word for that is "type
 * instantiation is excessively deep". Stating the type ends it, and means
 * the shape of the store is something a reader can find in one place.
 */
export interface Store {
  fetchEntity<T extends EntityBase>(table: EntityTable): Promise<T[]>;
  fetchSettings(): Promise<Record<string, unknown>>;
  fetchProfiles(): Promise<Profile[]>;
  load(): Promise<LoadedWorkspace>;
  syncEntity<T extends EntityBase>(
    table: EntityTable,
    prev: readonly T[],
    next: readonly T[],
    now?: () => string,
  ): Promise<void>;
  syncSettings(
    prev: Record<string, unknown>,
    next: Record<string, unknown>,
    now?: () => string,
  ): Promise<void>;
  subscribeAll(onChange: (table: string) => void): { unsubscribe: () => void };
  /**
   * Two numbers that move whenever anything this caller can see moves, for
   * deciding whether a real refetch is worth doing. See livePulse.ts.
   *
   * OPTIONAL, because not every backend can answer it: the function arrives
   * with migration 065, and a store standing in for one in a test has no
   * reason to implement it. A store without it simply never reports a
   * change, and the slow refetch underneath carries the screen.
   */
  pulse?(): Promise<unknown>;
}

/** The app's store, bound to the live client on first use. */
/**
 * The company every screen is currently looking at.
 *
 * A module-level value rather than a parameter threaded through fifty call
 * sites: the store is a singleton and the company changes rarely. Set by the
 * app shell when somebody switches; read on every query.
 *
 * It is a VIEW, not a permission. Setting it to a company you do not belong
 * to gets you an empty workspace, because the database refuses the rows —
 * see the note in src/data/companies.ts.
 */
let activeCompanyId: string | null = null;

export function setActiveCompanyId(id: string | null): void {
  activeCompanyId = id;
}

export function getActiveCompanyId(): string | null {
  return activeCompanyId;
}

let liveStore: Store | null = null;
export function store(): Store {
  if (!liveStore) {
    /* Both come through `supabaseAsDb`, which is where the live client is
       narrowed to these two interfaces and where the proof that it may be
       narrowed to them is written down. */
    liveStore = createStore(getDb(), () => activeCompanyId, getRealtime());
  }
  return liveStore;
}

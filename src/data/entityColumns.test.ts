import { describe, expect, it } from "vitest";
import { createStore } from "./store";
import { selectFor } from "./entities";

/**
 * ONE MISSING COLUMN MUST NOT TAKE THE CRM DOWN.
 *
 * Purchase orders are read with four columns beyond the usual three,
 * and those exist only once migration 077 has run. loadAll waits on
 * every table at once, so a select naming a column that is not there
 * does not break purchase orders — it breaks the whole workspace,
 * including the customers and the quotations, with a database error on
 * a blank screen.
 *
 * The same care is already taken over the company filter: "a workspace
 * that has not run migration 033 has no company column, so no filter is
 * applied and everything behaves exactly as it did before". This is the
 * same claim for 077, and it is the kind of thing that is only ever
 * found in production unless something asks.
 */

type Row = Record<string, unknown>;

/** A client that refuses any select naming a column it does not have. */
function clientWithout(missing: readonly string[], rows: Row[]) {
  const asked: string[] = [];
  return {
    asked,
    from() {
      return {
        select(columns: string) {
          asked.push(columns);
          const bad = missing.find((c) => columns.includes(c));
          const answer = bad
            ? { data: null, error: { message: `column "${bad}" does not exist` } }
            : { data: rows, error: null };
          const result = {
            eq: () => Promise.resolve(answer),
            then: (resolve: (v: unknown) => unknown) => Promise.resolve(answer).then(resolve),
          };
          return result;
        },
      };
    },
  };
}

const PO: Row = {
  id: "po-1", owner_id: "u1",
  data: { number: "TZ/PO/2026-27/0001", vendorName: "Redington" },
  approval_state: "approved", approved_at: "2026-12-11T06:42:00.000Z",
  approval_ref: "7F3C-9A21", approved_by_name: "Abhinav Jain",
};

describe("reading purchase orders", () => {
  it("asks for the approval columns when they are there", async () => {
    const client = clientWithout([], [PO]);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const store = createStore(client as any, () => "");
    const got = await store.fetchEntity<{ id: string; ownerId: string } & Record<string, unknown>>("purchase_orders");
    expect(client.asked[0]).toBe(selectFor("purchase_orders"));
    expect(got[0]?.approvalState).toBe("approved");
    expect(got[0]?.approvedByName).toBe("Abhinav Jain");
  });

  it("falls back to the three every workspace has when they are not", async () => {
    const client = clientWithout(["approval_state"], [
      { id: "po-1", owner_id: "u1", data: { number: "TZ/PO/2026-27/0001" } },
    ]);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const store = createStore(client as any, () => "");
    const got = await store.fetchEntity<{ id: string; ownerId: string } & Record<string, unknown>>("purchase_orders");

    expect(client.asked).toEqual([selectFor("purchase_orders"), "id, owner_id, data"]);
    expect(got).toHaveLength(1);
    expect(got[0]?.id).toBe("po-1");
  });

  it("reads an order without those columns as unapproved", async () => {
    /* The safe way for it to be wrong. A workspace mid-migration must
       not issue purchase orders on the strength of a column the
       database does not have yet. */
    const client = clientWithout(["approval_state"], [
      { id: "po-1", owner_id: "u1", data: { number: "TZ/PO/2026-27/0001" } },
    ]);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const store = createStore(client as any, () => "");
    const got = await store.fetchEntity<{ id: string; ownerId: string } & Record<string, unknown>>("purchase_orders");
    expect(got[0]?.approvalState).toBeUndefined();
  });

  it("still throws on a failure that is not a missing column", async () => {
    /* A permission error, a dropped connection, a typo in a filter: the
       retry fails too and the error reaches the caller, rather than
       being swallowed into an empty list that looks like no data. */
    const client = clientWithout(["owner_id"], []);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const store = createStore(client as any, () => "");
    await expect(store.fetchEntity("purchase_orders")).rejects.toBeTruthy();
  });

  it("does not retry a table that asks for nothing extra", async () => {
    /* Only purchase_orders reads more than the three. Retrying anything
       else would turn a real error into two queries and the same error. */
    const client = clientWithout(["data"], []);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const store = createStore(client as any, () => "");
    await expect(store.fetchEntity("customers")).rejects.toBeTruthy();
    expect(client.asked).toHaveLength(1);
  });
});

// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useWorkspace } from "./useWorkspace";
import type { Store, WorkspaceData } from "./store";

/**
 * THE CRM IS ONLINE ONLY, AND THIS FILE IS WHERE THAT IS DECIDED.
 *
 * It used to assert the opposite: that a change made with no signal was
 * kept on the device, survived the app closing, and uploaded later. That
 * was a deliberate feature and these tests were its specification. It is
 * now deliberately gone, so the tests say what replaced it rather than
 * being deleted — a removed test proves nothing, and the next person to
 * read this needs to know the behaviour changed on purpose and why.
 *
 * WHY IT CHANGED. A queued change is a second copy of the truth. It uploads
 * whenever the signal returns, which may be an hour later, and it overwrites
 * whatever a colleague did in between — silently, because by then nobody is
 * looking. On a shared pipeline that is how one salesperson's edit quietly
 * undoes another's. Refusing the save while the person is still looking at
 * the screen, and still remembers what they typed, costs them a retry and
 * costs nobody else their work.
 *
 * Nothing of the workspace is written to the device either: no customer
 * list, no pipeline, no prices left on a handset that can be lost.
 */

const EMPTY: WorkspaceData = {
  customers: [], quotations: [], proformas: [], purchaseOrders: [], invoices: [],
  orders: [], challans: [], subscriptions: [],
};

function setOnline(v: boolean) {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => v });
  window.dispatchEvent(new Event(v ? "online" : "offline"));
}

function fakeStore(server: { data: WorkspaceData; down: boolean }) {
  const uploads: unknown[] = [];
  const store: Store = {
    fetchEntity: vi.fn(), fetchSettings: vi.fn(), fetchProfiles: vi.fn(),
    async load() {
      if (server.down) throw new TypeError("Failed to fetch");
      return { data: server.data, settings: {}, profiles: [] };
    },
    async syncEntity(table: string, _prev: unknown, next: unknown) {
      if (server.down) throw new TypeError("Failed to fetch");
      uploads.push({ table, next });
      server.data = { ...server.data, customers: next as WorkspaceData["customers"] };
    },
    async syncSettings() { /* not used */ },
    subscribeAll: () => ({ unsubscribe: async () => {} }),
  } as unknown as Store;
  return { store, uploads };
}

beforeEach(() => setOnline(true));

describe("with no connection", () => {
  it("REFUSES THE SAVE AND SAYS SO, RATHER THAN QUEUING IT", async () => {
    const server = { data: { ...EMPTY, customers: [{ id: "c1", ownerId: "u", company: "Acme" }] } as WorkspaceData, down: false };
    const { store, uploads } = fakeStore(server);
    const { result } = renderHook(() => useWorkspace(true, "u", store));
    await waitFor(() => expect(result.current.state).toBe("ready"));

    server.down = true;
    act(() => setOnline(false));
    act(() => result.current.update("customers", [{ id: "c1", ownerId: "u", company: "Acme Renamed" }] as never));

    /* Told at once, while they are still looking at what they typed. */
    await waitFor(() => expect(result.current.saveError).toMatch(/no connection/i));
    /* And nothing is being held to upload later. */
    await waitFor(() => expect(result.current.pending).toBe(0));
    expect(uploads).toHaveLength(0);
  });

  it("DOES NOT UPLOAD A HELD-BACK CHANGE WHEN THE CONNECTION RETURNS", async () => {
    /* The heart of it. The old behaviour uploaded here, an unknown time
       later, over the top of whatever anyone else had done since. */
    const server = { data: { ...EMPTY, customers: [{ id: "c1", ownerId: "u", company: "Acme" }] } as WorkspaceData, down: false };
    const { store, uploads } = fakeStore(server);
    const { result } = renderHook(() => useWorkspace(true, "u", store));
    await waitFor(() => expect(result.current.state).toBe("ready"));

    server.down = true;
    act(() => setOnline(false));
    act(() => result.current.update("customers", [{ id: "c1", ownerId: "u", company: "Acme Renamed" }] as never));
    await waitFor(() => expect(result.current.saveError).toBeTruthy());

    server.down = false;
    await act(async () => { setOnline(true); });

    /* A moment for any flush that might have been scheduled to run. */
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(uploads).toHaveLength(0);
    expect(server.data.customers[0]?.company).toBe("Acme");
  });

  it("KEEPS NOTHING ON THE DEVICE TO OPEN FROM", async () => {
    /* A first load with no connection fails and says so. It must not open
       on a copy of somebody's pipeline left in the browser's storage,
       because there is no longer such a copy to open on. */
    const server = { data: { ...EMPTY, customers: [{ id: "c9", ownerId: "u2", company: "Kept" }] } as WorkspaceData, down: false };
    const first = fakeStore(server);
    const a = renderHook(() => useWorkspace(true, "u2", first.store));
    await waitFor(() => expect(a.result.current.state).toBe("ready"));
    expect(a.result.current.data.customers[0]?.company).toBe("Kept");
    a.unmount();

    server.down = true;
    setOnline(false);
    const second = fakeStore(server).store;
    const b = renderHook(() => useWorkspace(true, "u2", second));

    await waitFor(() => expect(b.result.current.state).toBe("failed"));
    expect(b.result.current.data.customers).toHaveLength(0);
    expect(b.result.current.error).toMatch(/connection/i);
  });

  it("a save that loses the connection mid-flight is reported, not kept", async () => {
    /* The browser still believes it is online; only the request fails.
       Same answer: say so, keep nothing. */
    const server = { data: { ...EMPTY, customers: [{ id: "c1", ownerId: "u3", company: "A" }] } as WorkspaceData, down: false };
    const { store, uploads } = fakeStore(server);
    const { result } = renderHook(() => useWorkspace(true, "u3", store));
    await waitFor(() => expect(result.current.state).toBe("ready"));

    server.down = true;
    act(() => result.current.update("customers", [{ id: "c1", ownerId: "u3", company: "B" }] as never));

    await waitFor(() => expect(result.current.saveError).toMatch(/no connection/i));
    expect(result.current.pending).toBe(0);
    expect(uploads).toHaveLength(0);
  });
});

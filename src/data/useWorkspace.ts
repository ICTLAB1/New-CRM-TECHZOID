import { useCallback, useEffect, useRef, useState } from "react";

/** How often the workspace refetches when nothing else has told it to.
 *  A backstop, not the mechanism — realtime is normally seconds. */
const POLL_MS = 45_000;
import { store, TABLE_OF, type Profile, type Store, type WorkspaceData } from "./store";
import { detectEvents, summarize, type CrmEvent } from "../domain/notifications/events";
import { isNetworkError, isOffline, publishSync } from "./offline";
import { intervalFor, pulseChanged, readPulse, type Pulse } from "./livePulse";
import { saveRefusal } from "./refusal";

/**
 * The workspace, loaded once and kept in step.
 *
 * Three things happen here and nowhere else:
 *
 *   1. **Normalisation on load.** Records written before `currency`,
 *      `taxType` or `billCountry` existed are filled in as they arrive, so no
 *      screen ever has to ask whether a field is there.
 *   2. **Writes are diffed, not replayed.** `syncEntity` sends only the rows
 *      that actually changed, so saving a customer does not rewrite the
 *      table — and RLS rejects anything this user may not touch.
 *   3. **Realtime refetches, but never over an in-flight save.** A change
 *      broadcast while we are mid-write would otherwise pull the pre-write
 *      rows back over what was just typed.
 */

export type { Profile, WorkspaceData } from "./store";

export type LoadState = "loading" | "ready" | "failed";

const EMPTY: WorkspaceData = {
  customers: [], quotations: [], proformas: [], purchaseOrders: [], invoices: [],
  orders: [], challans: [], subscriptions: [],
};

export interface Workspace {
  state: LoadState;
  error: string | null;
  data: WorkspaceData;
  settings: Record<string, unknown>;
  profiles: Profile[];
  /** Saving right now. Screens use it to disable a second submit. */
  saving: boolean;
  /** The last write that failed, kept until it succeeds or is dismissed. */
  saveError: string | null;
  reload: () => Promise<void>;
  /** What changed in the workspace since this screen last looked, derived
   *  from the refetch a realtime event triggered. Empty on a first load. */
  events: CrmEvent[];
  clearEvents: () => void;
  update: <K extends keyof WorkspaceData>(key: K, next: WorkspaceData[K]) => void;
  updateSettings: (next: Record<string, unknown>) => void;
  /** Adopt a settings change the database made on its own — see the
   *  implementation for why this must not write back. */
  noteSettings: (next: Record<string, unknown>) => void;
  setProfiles: (next: Profile[]) => void;
  dismissSaveError: () => void;
  /** No connection: showing the copy on this device. */
  offline: boolean;
  /** Collections changed here and not yet uploaded. */
  pending: number;
  /** When the copy on screen was last loaded from the server. */
  syncedAt: number | null;
}

export function useWorkspace(enabled: boolean, meId = "", db: Store = store()): Workspace {
  const [state, setState] = useState<LoadState>(enabled ? "loading" : "ready");
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<WorkspaceData>(EMPTY);
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [events, setEvents] = useState<CrmEvent[]>([]);
  const [offline, setOffline] = useState(false);
  const stateRef = useRef(state);
  stateRef.current = state;
  const [pending, setPending] = useState(0);
  const [syncedAt, setSyncedAt] = useState<number | null>(null);
  /* The current data, readable from callbacks without re-creating them. */
  const dataRef = useRef<WorkspaceData>(EMPTY);
  dataRef.current = data;
  const settingsRef = useRef<Record<string, unknown>>({});
  settingsRef.current = settings;
  const profilesRef = useRef<Profile[]>([]);
  profilesRef.current = profiles;
  const dirty = useRef<Set<keyof WorkspaceData>>(new Set());
  /**
   * THE WORKSPACE IS NO LONGER KEPT ON THE DEVICE.
   *
   * This used to write the whole workspace to IndexedDB on every change so
   * the CRM opened with no signal. It does not any more: the CRM is online
   * only, by decision. Nothing of the customer list, the pipeline or the
   * price book is left on a handset that might be lost, and there is no
   * second copy that can disagree with the server about what a customer
   * was quoted.
   *
   * `dirty` survives for the one job that was never about being offline:
   * coalescing a second edit to a collection whose save is still in the
   * air. That is concurrency, not storage.
   */
  const persist = useCallback(() => {
    setPending(dirty.current.size);
  }, []);
  /* In a ref so `reload` does not have to be rebuilt — and therefore the
     realtime subscription torn down and remade — every time the signed-in
     user's object identity changes. */
  const meRef = useRef(meId);
  meRef.current = meId;
  const clearEvents = useCallback(() => setEvents([]), []);

  /* The last state the server is known to hold, so a write can be diffed
     against it rather than against whatever the screen happens to show. */
  const committed = useRef<WorkspaceData>(EMPTY);
  const committedSettings = useRef<Record<string, unknown>>({});
  const inFlight = useRef(0);

  const reload = useCallback(async (announce = false) => {
    /* Never overwrite work that has not been uploaded yet: upload first. */
    if (dirty.current.size > 0) { void flushRef.current(); return; }
    try {
      const loaded = await db.load();
      /* Diffed BEFORE the new data is committed, against what this screen
         already held. A change this user made themselves is already in
         there — their optimistic update put it there — so it diffs to
         nothing and nobody is told about their own click. */
      if (announce) {
        const found = detectEvents(committed.current, loaded.data, meRef.current);
        if (found.length) setEvents((cur) => [...summarize(found), ...cur].slice(0, 50));
      }
      committed.current = loaded.data;
      committedSettings.current = loaded.settings;
      setData(loaded.data);
      setSettings(loaded.settings);
      setProfiles(loaded.profiles);
      setState("ready");
      setError(null);
      setOffline(false);
      setSyncedAt(Date.now());
    } catch (err) {
      console.error("workspace load failed:", err);
      /* NO CONNECTION, AND NOTHING KEPT TO FALL BACK ON. There is no copy
         on the device by design, so this cannot open on stale data — and
         must not pretend to. A first load with no connection fails and says
         so; a session that loses the connection keeps showing what it has
         in memory, marked offline, and refuses to save until it is back. */
      if (stateRef.current !== "ready") {
        setState("failed");
        setError("Couldn't load your workspace. Check your connection and try again.");
      } else if (isNetworkError(err)) {
        setOffline(true);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db]);

  /**
   * Drain the edits that arrived while a save was already in the air, one
   * collection at a time, each as a diff against what the server last
   * confirmed.
   *
   * THIS IS NOT AN OFFLINE QUEUE any more. It holds at most the edits made
   * in the second or so a save takes, and it empties as soon as that save
   * returns. If the connection has gone, it stops and says so rather than
   * keeping the work to upload later — see the note in `update`.
   */
  const flushing = useRef(false);
  const flush = useCallback(async () => {
    if (flushing.current || dirty.current.size === 0) return;
    flushing.current = true;
    setSaving(true);
    try {
      for (const key of [...dirty.current]) {
        const next = dataRef.current[key];
        try {
          await db.syncEntity(TABLE_OF[key], committed.current[key] as never, next as never);
          committed.current = { ...committed.current, [key]: next };
          dirty.current.delete(key);
          persist();
        } catch (err) {
          if (isNetworkError(err)) {
            dirty.current.delete(key);
            persist();
            setOffline(true);
            setSaveError("No connection — that change was not saved. It will come back when the connection does.");
            return;
          }
          /* The server refused it (a permission, a rule): say so and take
             the server's copy, as any save would. */
          console.error("change refused:", err);
          dirty.current.delete(key);
          persist();
          setSaveError(saveRefusal(err));
        }
      }
      setOffline(false);
    } finally {
      flushing.current = false;
      setSaving(false);
    }
    if (dirty.current.size === 0) void reload(true);
  }, [db, persist, reload]);
  const flushRef = useRef(flush);
  flushRef.current = flush;

  /* The connection is back: upload, then refresh. */
  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;
    const online = () => { setOffline(false); if (dirty.current.size) void flushRef.current(); else void reload(true); };
    const gone = () => setOffline(true);
    window.addEventListener("online", online);
    window.addEventListener("offline", gone);
    if (isOffline()) setOffline(true);
    return () => { window.removeEventListener("online", online); window.removeEventListener("offline", gone); };
  }, [enabled, reload]);

  useEffect(() => {
    if (!enabled) return;
    void reload();
  }, [enabled, reload]);

  /**
   * Live sync, by three routes that back each other up.
   *
   * THE PULSE IS THE LIVE ONE. `workspace_pulse()` returns two numbers —
   * the newest updated_at this person can see and how many rows they can
   * see — and they move whenever anything they can see moves. Asked every
   * four seconds while somebody is actually looking, it costs a few indexed
   * lookups; the expensive refetch happens only when the pair changes, so
   * it happens exactly when there is something to fetch. The phone and the
   * desktop therefore agree within about four seconds instead of
   * forty-five, which is the difference between two people working one deal
   * and two people overwriting one deal.
   *
   * The comparison is inequality, not "newer than", and that is not a
   * detail: deleting the most recently touched row makes the timestamp fall
   * BACKWARDS. See livePulse.ts, and 065's proof, which demonstrates it.
   *
   * THE OTHER TWO ARE THE FLOOR, kept because the pulse can be absent
   * rather than quiet. If migration 065 has not reached a database yet the
   * call fails every four seconds and tells us nothing — and a pulse that
   * never answers looks exactly like a workspace where nothing is
   * happening. So coming back to the tab still refetches at once, and a
   * slow full refetch still runs underneath, which is what carries a screen
   * left open on a wall display.
   *
   * (The realtime subscription is the fourth and is a no-op on Azure, which
   * has no change feed. It stays wired for the Supabase path and costs
   * nothing when there is nothing behind it.)
   *
   * Every route goes through the same guard: never pull the server's rows
   * over a save that is still in flight.
   */
  useEffect(() => {
    if (!enabled || state !== "ready") return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    const refresh = (delay: number) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (inFlight.current > 0) return;
        /* Nothing to refresh into while the tab is hidden, and a background
           tab polling all day is somebody's battery. */
        if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
        void reload(true);
      }, delay);
    };

    const channel = db.subscribeAll(() => refresh(700));

    /* Back at the tab: refetch at once rather than waiting for the poll. */
    const onVisible = () => {
      if (typeof document === "undefined" || document.visibilityState === "visible") refresh(150);
    };
    if (typeof window !== "undefined") {
      window.addEventListener("focus", onVisible);
      document.addEventListener("visibilitychange", onVisible);
    }

    /* The floor. Slow enough to be invisible on the bill, quick enough that
       nobody is looking at yesterday's pipeline. */
    const poll = setInterval(() => refresh(0), POLL_MS);

    /* THE PULSE LOOP. Reschedules itself rather than running on an
       interval, so a slow answer cannot stack a queue of requests behind
       it, and so it can simply stop when the screen is not being looked
       at: `intervalFor(false)` is 0, meaning do not come back — the
       visibility listener above restarts it. */
    let stopped = false;
    let held: Pulse | null = null;
    let beat: ReturnType<typeof setTimeout> | null = null;

    const tick = async () => {
      if (stopped) return;
      const visible = typeof document === "undefined" || document.visibilityState === "visible";
      /* Never ask over a save that is still in flight: the answer would
         describe a workspace that is mid-write, and the refetch it
         triggered would pull the server's rows over the user's own. */
      if (visible && inFlight.current === 0 && dirty.current.size === 0) {
        try {
          const next = db.pulse ? readPulse(await db.pulse()) : null;
          if (pulseChanged(held, next)) refresh(0);
          if (next) held = next;
        } catch {
          /* A pulse that cannot be read is no information. It must not
             shout, must not refetch, and must not stop the loop — the slow
             poll below is what covers a database without 065. */
        }
      }
      if (stopped) return;
      const wait = intervalFor(visible);
      beat = wait > 0 ? setTimeout(() => void tick(), wait) : null;
    };
    void tick();

    /* Restart the pulse when the screen comes back, since it stops itself
       when hidden. */
    const wake = () => {
      if (stopped || beat) return;
      if (typeof document === "undefined" || document.visibilityState === "visible") void tick();
    };
    if (typeof window !== "undefined") {
      window.addEventListener("focus", wake);
      document.addEventListener("visibilitychange", wake);
    }

    return () => {
      stopped = true;
      if (beat) clearTimeout(beat);
      if (timer) clearTimeout(timer);
      clearInterval(poll);
      if (typeof window !== "undefined") {
        window.removeEventListener("focus", onVisible);
        document.removeEventListener("visibilitychange", onVisible);
        window.removeEventListener("focus", wake);
        document.removeEventListener("visibilitychange", wake);
      }
      void channel.unsubscribe();
    };
  }, [enabled, state, reload, db]);

  const update = useCallback(<K extends keyof WorkspaceData>(key: K, next: WorkspaceData[K]) => {
    /* Optimistic: the screen updates now, the write follows. If it fails the
       error says so and `reload` puts the truth back — silently keeping a
       change the database rejected is the worst of both. */
    setData((cur) => ({ ...cur, [key]: next }));
    dataRef.current = { ...dataRef.current, [key]: next };
    if (!enabled) return;

    /* A save for this collection is already in the air: fold this edit in
       behind it rather than racing it. Not an offline queue — it is emptied
       by the save that is already running, within the second. */
    if (dirty.current.has(key)) {
      dirty.current.add(key);
      persist();
      void flushRef.current();
      return;
    }

    inFlight.current += 1;
    setSaving(true);
    const previous = committed.current[key];
    void db.syncEntity(TABLE_OF[key], previous as never, next as never)
      .then(() => {
        committed.current = { ...committed.current, [key]: next };
        setSaveError(null);
        persist();
      })
      .catch((err: unknown) => {
        if (isNetworkError(err)) {
          /* THE CONNECTION DROPPED MID-SAVE, AND THE CHANGE IS NOT KEPT.
             It used to be queued on the device and uploaded later. It is
             not any more: queued work is a second copy of the truth, and
             the later upload is what overwrites whatever a colleague did
             in between. Saying so at once — while the person still has the
             screen in front of them and remembers what they typed — is
             worth more than a save that lands silently an hour later. */
          setOffline(true);
          setSaveError("No connection — that change was not saved. It will come back when the connection does.");
          void reload();
          return;
        }
        console.error("save failed:", err);
        /* A rule the database states in words reaches the person who hit
           it; anything else gets the plain sentence. See data/refusal.ts. */
        setSaveError(saveRefusal(err));
        void reload();
      })
      .finally(() => {
        inFlight.current -= 1;
        if (inFlight.current === 0) setSaving(false);
      });
  }, [enabled, reload, db, persist]);

  const updateSettings = useCallback((next: Record<string, unknown>) => {
    setSettings(next);
    if (!enabled) return;

    inFlight.current += 1;
    setSaving(true);
    void db.syncSettings(committedSettings.current, next)
      .then(() => {
        committedSettings.current = next;
        setSaveError(null);
      })
      .catch((err: unknown) => {
        console.error("settings save failed:", err);
        setSaveError("Those settings couldn't be saved — only an admin or manager may change them.");
        void reload();
      })
      .finally(() => {
        inFlight.current -= 1;
        if (inFlight.current === 0) setSaving(false);
      });
  }, [enabled, reload, db]);

  /**
   * Take on a settings change the DATABASE has already made.
   *
   * Allocating a document number advances a counter inside `settings` in a
   * single statement in Postgres (next_doc_seq). The row is already written
   * by the time we hear about it, so writing it back would be a second,
   * pointless update — and one that row-level security would reject for a
   * salesperson, who may allocate numbers but not edit settings. Moving the
   * committed baseline along with the state is what says "this is not a
   * pending edit; the database and this browser now agree".
   */
  const noteSettings = useCallback((next: Record<string, unknown>) => {
    committedSettings.current = next;
    setSettings(next);
  }, []);

  useEffect(() => { publishSync({ pending, syncedAt, uploading: saving && pending > 0 }); }, [pending, syncedAt, saving]);

  return {
    state, error, data, settings, profiles, saving, saveError, offline, pending, syncedAt,
    reload: () => reload(),
    events, clearEvents,
    update, updateSettings, noteSettings, setProfiles,
    dismissSaveError: () => setSaveError(null),
  };
}

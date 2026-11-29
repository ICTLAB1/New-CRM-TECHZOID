import { describe, expect, it } from "vitest";
import { intervalFor, PULSE_MS, pulseChanged, readPulse } from "./livePulse";

describe("deciding whether to refetch", () => {
  const held = { latest: "2026-11-29T10:00:00Z", rows: 120 };

  it("refetches when a row was edited", () => {
    expect(pulseChanged(held, { latest: "2026-11-29T10:00:05Z", rows: 120 })).toBe(true);
  });

  it("refetches when a row was added", () => {
    expect(pulseChanged(held, { latest: held.latest, rows: 121 })).toBe(true);
  });

  /**
   * THE ONE A "NEWER THAN" COMPARISON GETS WRONG.
   *
   * Deleting the most recently touched row makes max(updated_at) fall back
   * to the next newest — the pulse goes BACKWARDS. This is not a guess:
   * supabase/proofs/065_live_sync_pulse_proof.sql demonstrates it against a
   * real PostgreSQL and fails if it ever stops being true.
   *
   * A client asking "is this later than what I hold?" sees a smaller number,
   * decides nothing has happened, and leaves a deleted quotation sitting on
   * the other person's screen.
   */
  it("REFETCHES WHEN THE TIMESTAMP GOES BACKWARDS, WHICH A DELETE CAUSES", () => {
    expect(pulseChanged(held, { latest: "2026-11-29T09:59:00Z", rows: 119 })).toBe(true);
  });

  it("refetches when the last row is deleted and there is no timestamp left", () => {
    expect(pulseChanged(held, { latest: null, rows: 0 })).toBe(true);
  });

  it("does nothing when nothing moved", () => {
    expect(pulseChanged(held, { ...held })).toBe(false);
  });

  it("DOES NOT REFETCH ON THE FIRST PULSE OF A SESSION", () => {
    /* There is nothing yet to differ from, and calling it a change would
       refetch the entire workspace immediately after the load that just
       fetched the entire workspace. */
    expect(pulseChanged(null, { latest: "2026-11-29T10:00:00Z", rows: 1 })).toBe(false);
  });

  it("treats an unreadable pulse as no information, not as a change", () => {
    expect(pulseChanged(held, null)).toBe(false);
  });
});

describe("how often to ask", () => {
  it("is quick enough that two people on one deal see each other", () => {
    expect(intervalFor(true)).toBe(PULSE_MS);
    expect(PULSE_MS).toBeLessThanOrEqual(5_000);
  });

  it("STOPS ENTIRELY WHEN NOBODY IS LOOKING", () => {
    /* A phone in a pocket has no screen to update. Polling there is
       somebody's battery and somebody's data allowance, every four seconds,
       all day. */
    expect(intervalFor(false)).toBe(0);
  });
});

describe("reading what the API returned", () => {
  it("reads the single row the function returns", () => {
    expect(readPulse([{ latest: "2026-11-29T10:00:00Z", rows: 42 }]))
      .toEqual({ latest: "2026-11-29T10:00:00Z", rows: 42 });
  });

  it("accepts a bare object as well as a one-row array", () => {
    expect(readPulse({ latest: null, rows: 0 })).toEqual({ latest: null, rows: 0 });
  });

  it("reads a count that arrived as a string, as bigint columns do", () => {
    /* Postgres bigint comes back as a string through more than one driver,
       and `"42" !== 42` would then look like a change on every single poll
       — a full workspace refetch every four seconds, for ever. */
    expect(readPulse([{ latest: null, rows: "42" }])).toEqual({ latest: null, rows: 42 });
  });

  it("NEVER THROWS INTO THE TIMER", () => {
    /* This runs every few seconds for the life of the session, where
       nothing is waiting to catch anything. An unreadable answer is "no
       information", which means "do not refetch". */
    for (const junk of [null, undefined, [], "", 0, { nope: 1 }, [{ rows: "abc" }]]) {
      expect(readPulse(junk)).toBeNull();
    }
  });
});

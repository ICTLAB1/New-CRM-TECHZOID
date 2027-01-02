import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  RESOLUTION_CODES, SLA_HOURS, TICKET_PRODUCTS, TICKET_SOURCES, TICKET_TYPES,
  dueState, dueTone, dueWord, nextStatuses, productWord, slaFor, slaWord,
  statusChangeProblem, typeWord,
} from "./ticketPro";

/**
 * The vocabularies, the clocks, and the one thing that would quietly
 * break: the browser's lists drifting away from the database's.
 *
 * A list is written twice — in TypeScript for labels, in a check
 * constraint for correctness. Nothing stops them diverging except a
 * test that reads both, so that is the first thing here.
 */

const SQL = readFileSync(new URL("../../../supabase/095_tickets_pro.sql", import.meta.url), "utf8");

/** The ids inside a `check (x in ('a','b'))` clause, by constraint name. */
function constraintIds(name: string): string[] {
  const block = new RegExp(`add constraint ${name}[\\s\\S]*?;`).exec(SQL)?.[0] ?? "";
  return [...block.matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1] ?? "");
}

describe("the browser's lists match what the database will accept", () => {
  it("has the same ticket types", () => {
    const sql = constraintIds("support_tickets_type_ck");
    expect(sql.length).toBeGreaterThan(0);
    expect(TICKET_TYPES.map((t) => t.id).sort()).toEqual(sql.sort());
  });

  it("has the same products", () => {
    const sql = constraintIds("support_tickets_product_ck");
    expect(TICKET_PRODUCTS.map((p) => p.id).sort()).toEqual(sql.sort());
  });

  it("has the same resolution codes", () => {
    const sql = constraintIds("support_tickets_resolution_ck");
    expect(RESOLUTION_CODES.map((c) => c.id).sort()).toEqual(sql.sort());
  });

  it("has the same sources", () => {
    const sql = constraintIds("support_tickets_source_ck");
    expect(TICKET_SOURCES.map((s) => s.id).sort()).toEqual(sql.sort());
  });

  it("promises the same hours the database will fill in", () => {
    /* The screen says "within 4 hours" before the row exists; the
       database fills respond_by after it does. If these disagree the
       customer is told one thing and measured against another. */
    const fn = /create or replace function public\.ticket_sla_hours[\s\S]*?\$\$;/.exec(SQL)?.[0] ?? "";
    expect(fn).toBeTruthy();

    for (const [priority, { respond, resolve }] of Object.entries(SLA_HOURS)) {
      const arm = new RegExp(`when '${priority}'\\s+then (\\d+)`, "g");
      const found = [...fn.matchAll(arm)].map((m) => Number(m[1]));
      if (priority === "low") continue; // the `else` arm, checked below
      expect(found, priority).toEqual([respond, resolve]);
    }

    /* 'low' is the else arm in SQL, so it is matched by position. */
    const elses = [...fn.matchAll(/else (\d+)/g)].map((m) => Number(m[1]));
    expect(elses).toEqual([SLA_HOURS.low.respond, SLA_HOURS.low.resolve]);
  });

  it("keeps the migration re-runnable", () => {
    /* infra/migrate.sh applies every file on every deploy. A bare
       `create function` or `create table` without a guard fails the
       second time and takes the release down with it. */
    expect(SQL).not.toMatch(/^create function /m);
    expect(SQL).not.toMatch(/^create table (?!if not exists)/m);
    expect(SQL).not.toMatch(/^create index (?!if not exists)/m);
    for (const add of SQL.match(/^alter table .*add constraint (\w+)/gm) ?? []) {
      const name = /add constraint (\w+)/.exec(add)?.[1] ?? "";
      expect(SQL, `${name} must be dropped before it is added`)
        .toContain(`drop constraint if exists ${name}`);
    }
  });

  it("backfills before it constrains", () => {
    /* A constraint that existing rows violate fails outright. The
       update must come FIRST in the file, not merely exist. */
    const backfill = SQL.indexOf("set resolution_code = 'fixed'");
    const constraint = SQL.indexOf("add constraint support_tickets_resolved_needs_code_ck");
    expect(backfill).toBeGreaterThan(-1);
    expect(backfill).toBeLessThan(constraint);
  });
});

describe("what a clock says", () => {
  const now = Date.parse("2027-01-02T12:00:00Z");
  const at = (h: number) => new Date(now + h * 3_600_000).toISOString();

  it("is met once it was answered, whatever the time says now", () => {
    /* THE ONE THAT MATTERS. A ticket answered inside its window is not
       late a week later; the promise was about the reply. */
    expect(dueState(at(-100), at(-99), now)).toBe("met");
    expect(dueTone("met")).toBe("good");
  });

  it("is late past the hour, and warns just before it", () => {
    expect(dueState(at(-1), null, now)).toBe("late");
    expect(dueState(at(1), null, now)).toBe("soon");
    expect(dueState(at(9), null, now)).toBe("due");
  });

  it("says nothing at all when there is no clock", () => {
    expect(dueState(null, null, now)).toBe("none");
    expect(dueState("", null, now)).toBe("none");
    expect(dueState("not a date", null, now)).toBe("none");
    expect(dueWord(null, now)).toBe("");
  });

  it("never prints a negative number at a person", () => {
    expect(dueWord(at(-3), now)).toBe("3 hours late");
    expect(dueWord(at(3), now)).toBe("3 hours left");
    expect(dueWord(at(-0.5), now)).toBe("30 minutes late");
    expect(dueWord(at(72), now)).toBe("3 days left");
    for (const h of [-100, -3, -0.2, 0.2, 3, 100]) {
      expect(dueWord(at(h), now), String(h)).not.toContain("-");
    }
  });
});

describe("the promise each priority makes", () => {
  it("gets shorter as it gets more urgent", () => {
    const order = ["low", "normal", "high", "urgent"] as const;
    for (let i = 1; i < order.length; i++) {
      expect(slaFor(order[i]!).resolve).toBeLessThan(slaFor(order[i - 1]!).resolve);
      expect(slaFor(order[i]!).respond).toBeLessThan(slaFor(order[i - 1]!).respond);
    }
  });

  it("always promises a reply sooner than a fix", () => {
    for (const p of Object.keys(SLA_HOURS)) {
      expect(slaFor(p).respond, p).toBeLessThan(slaFor(p).resolve);
    }
  });

  it("falls back to normal rather than crashing on a value from elsewhere", () => {
    expect(slaFor("nonsense")).toEqual(SLA_HOURS.normal);
    expect(slaFor("")).toEqual(SLA_HOURS.normal);
  });

  it("says it in words a customer reads", () => {
    expect(slaWord(1)).toBe("within 1 hour");
    expect(slaWord(4)).toBe("within 4 hours");
    expect(slaWord(24)).toBe("within 1 day");
    expect(slaWord(72)).toBe("within 3 days");
  });
});

describe("where a ticket may go next", () => {
  it("offers reopen rather than a silent jump back to in progress", () => {
    /* The reopen is counted by the database. A path that skipped it
       would hide the fact that a fix did not hold. */
    expect(nextStatuses("closed").map((s) => s.id)).toEqual(["open"]);
    expect(nextStatuses("resolved").map((s) => s.id)).not.toContain("in_progress");
  });

  it("never offers the status it is already in", () => {
    for (const s of ["open", "in_progress", "resolved", "closed"]) {
      expect(nextStatuses(s).map((x) => x.id), s).not.toContain(s);
    }
  });

  it("offers nothing for a status that is not one of ours", () => {
    expect(nextStatuses("banana")).toEqual([]);
  });
});

describe("refusing a change in words rather than in Postgres", () => {
  it("will not resolve or close without saying what came of it", () => {
    expect(statusChangeProblem("resolved", "")).toMatch(/what came of it/);
    expect(statusChangeProblem("closed", "")).toMatch(/what came of it/);
    expect(statusChangeProblem("resolved", "fixed")).toBe("");
  });

  it("lets a ticket move back to open with no code", () => {
    expect(statusChangeProblem("open", "")).toBe("");
    expect(statusChangeProblem("in_progress", "")).toBe("");
  });

  it("refuses a code that is not one of ours", () => {
    expect(statusChangeProblem("resolved", "invented")).toMatch(/not one of/);
  });
});

describe("labels", () => {
  it("names every id in its own list", () => {
    for (const t of TICKET_TYPES) expect(typeWord(t.id)).toBe(t.label);
    for (const p of TICKET_PRODUCTS) expect(productWord(p.id)).toBe(p.label);
  });

  it("says 'not stated' for a ticket with no product, not an empty gap", () => {
    expect(productWord("")).toBe("Not stated");
  });

  it("falls back rather than showing a raw id from a newer deploy", () => {
    expect(typeWord("something_new")).toBe("Question");
    expect(productWord("something_new")).toBe("Something else");
  });
});

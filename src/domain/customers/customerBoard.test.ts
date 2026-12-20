import { describe, it, expect } from "vitest";
import {
  TREND_WINDOW_MS,
  customerBoard,
  dealValue,
  pipelineValue,
  stageCounts,
  trendOf,
  type BoardCustomer,
} from "./customerBoard";
import { countsAsWon, wonAmount } from "../pipeline/stages";

/** A fixed "now", so none of these figures depend on the day they run. */
const NOW = Date.parse("2026-12-20T10:00:00Z");
const daysAgo = (d: number) => NOW - d * 24 * 60 * 60 * 1000;

describe("the figures above the customers table", () => {
  it("counts every stage, including the ones nobody is in", () => {
    const counts = stageCounts([
      { stage: "lead" }, { stage: "lead" }, { stage: "quoted" }, { stage: "won" },
    ]);
    expect(counts.lead).toBe(2);
    expect(counts.quoted).toBe(1);
    expect(counts.won).toBe(1);
    expect(counts.negotiation).toBe(0);
    expect(counts.lost).toBe(0);
  });

  it("files a record with no stage at all under Lead, rather than losing it", () => {
    const counts = stageCounts([{}, { stage: undefined }]);
    expect(counts.lead).toBe(2);
    // The tabs must still add up to the customer count, or the table shows
    // rows that no tab contains.
    const sum = Object.values(counts).reduce((a, b) => a + b, 0);
    expect(sum).toBe(2);
  });

  it("the stage tabs always add up to the total", () => {
    const customers: BoardCustomer[] = [
      { stage: "lead" }, { stage: "contacted" }, { stage: "qualified" },
      { stage: "quoted" }, { stage: "negotiation" }, { stage: "won" }, { stage: "lost" },
      {},
    ];
    const board = customerBoard(customers, NOW);
    const sum = Object.values(board.stages).reduce((a, b) => a + b, 0);
    expect(sum).toBe(board.total);
    expect(board.total).toBe(8);
  });
});

describe("the deal value behind the pipeline figure", () => {
  it("reads a figure that was typed with commas and a rupee sign", () => {
    expect(dealValue({ value: "₹12,50,000" })).toBe(1250000);
  });

  it("treats an empty box as nothing, not as zero-that-counts", () => {
    expect(dealValue({ value: "" })).toBe(0);
    expect(dealValue({})).toBe(0);
    expect(dealValue({ value: null as unknown as string })).toBe(0);
  });

  it("ignores a figure that is not a number", () => {
    expect(dealValue({ value: "to be confirmed" })).toBe(0);
    expect(dealValue({ value: -5000 })).toBe(0);
  });

  it("prefers what a won deal was actually worth over what it was requoted at", () => {
    expect(dealValue({ stage: "won", value: 90000, wonValue: 250000 })).toBe(250000);
  });

  it("ANSWERS THE SAME AS THE PIPELINE BOARD, because it asks the same rule", () => {
    /* The Pipeline board's amount column is
         countsAsWon(c) ? wonAmount(c) : Number(c.value) || 0
       and this file used to write that preference out again, keyed on
       `stage === "won"` alone. An account won in March and re-quoted in
       August keeps its wonAt, so the two disagreed on exactly the record
       where it is most expensive: one deal shown at two sizes on two
       screens. dealValue defers to countsAsWon/wonAmount now. */
    const requoted = { stage: "quoted" as const, wonAt: 1, value: 90000, wonValue: 250000 };
    expect(dealValue(requoted)).toBe(wonAmount(requoted));
    expect(dealValue(requoted)).toBe(250000);

    // A record that was never won still reads its own figure.
    expect(dealValue({ stage: "quoted", value: 90000 })).toBe(90000);
    // Lost is lost, whatever stamps it carries.
    expect(countsAsWon({ stage: "lost", wonAt: 1 })).toBe(false);
    expect(dealValue({ stage: "lost", wonAt: 1, value: 90000, wonValue: 250000 })).toBe(90000);
  });
});

describe("the pipeline figure", () => {
  it("counts only what is still in play", () => {
    const totals = pipelineValue([
      { stage: "quoted", value: 100000 },
      { stage: "negotiation", value: 200000 },
      { stage: "won", value: 500000 },
      { stage: "lost", value: 900000 },
    ]);
    expect(totals).toEqual([{ code: "INR", total: 300000, count: 2 }]);
  });

  it("never adds a dollar to a rupee", () => {
    const totals = pipelineValue([
      { stage: "quoted", value: 100000, currency: "INR" },
      { stage: "quoted", value: 2000, currency: "USD" },
    ]);
    expect(totals).toHaveLength(2);
    expect(totals.find((t) => t.code === "INR")?.total).toBe(100000);
    expect(totals.find((t) => t.code === "USD")?.total).toBe(2000);
  });

  it("COUNTS A RE-QUOTED ACCOUNT AS PIPELINE, which countsAsWon does not", () => {
    /* DELIBERATE, AND NOT A BUG TO RECONCILE. An account won in March and
       quoted again in August carries wonAt for ever, so countsAsWon calls
       it won — rightly, for "did this account ever convert", which is what
       the incentive and revenue figures ask. This figure asks "what might
       still close", and the August quotation is exactly that. Pinned so
       the next person to notice the difference reads this instead of
       "fixing" it. */
    const requoted = { stage: "quoted" as const, wonAt: 1, value: 90000, wonValue: 250000 };
    expect(countsAsWon(requoted)).toBe(true);
    // The open figure is the NEW quotation, not the old win's snapshot.
    expect(pipelineValue([requoted])).toEqual([{ code: "INR", total: 90000, count: 1 }]);
  });

  it("is empty when nobody has put a figure on anything", () => {
    expect(pipelineValue([{ stage: "quoted" }, { stage: "lead", value: "" }])).toEqual([]);
  });
});

describe("the trend chip", () => {
  it("compares the last 30 days with the 30 before that", () => {
    const trend = trendOf([daysAgo(5), daysAgo(10), daysAgo(40), daysAgo(50)], NOW);
    expect(trend).toEqual({ direction: "flat", percent: 0, recent: 2, earlier: 2 });
  });

  it("reads a rise and a fall the right way round", () => {
    expect(trendOf([daysAgo(1), daysAgo(2), daysAgo(3), daysAgo(40)], NOW))
      .toMatchObject({ direction: "up", percent: 200 });
    expect(trendOf([daysAgo(1), daysAgo(40), daysAgo(41), daysAgo(42), daysAgo(43)], NOW))
      .toMatchObject({ direction: "down", percent: 75 });
  });

  it("SHOWS NOTHING WHEN THERE IS NO HISTORY TO COMPARE", () => {
    // No timestamps at all: legacy records predate createdAt entirely.
    expect(trendOf([undefined, undefined], NOW)).toBeNull();
    // Growth from nothing is not a percentage.
    expect(trendOf([daysAgo(2), daysAgo(3)], NOW)).toBeNull();
  });

  it("ignores anything older than the two windows, and anything in the future", () => {
    const trend = trendOf([daysAgo(5), daysAgo(40), daysAgo(400), NOW + TREND_WINDOW_MS], NOW);
    expect(trend).toMatchObject({ recent: 1, earlier: 1 });
  });

  it("does not count a bad timestamp as a record", () => {
    expect(trendOf([0, Number.NaN, -1], NOW)).toBeNull();
  });
});

describe("the board as a whole", () => {
  const customers: BoardCustomer[] = [
    { stage: "quoted", value: 500000, createdAt: daysAgo(3) },
    { stage: "quoted", value: 250000, createdAt: daysAgo(4) },
    { stage: "negotiation", value: 1000000, createdAt: daysAgo(40) },
    { stage: "won", wonValue: 800000, wonAt: daysAgo(2), createdAt: daysAgo(45) },
    { stage: "won", wonValue: 400000, wonAt: daysAgo(38), createdAt: daysAgo(50) },
    { stage: "lost", value: 300000, lostAt: daysAgo(41), createdAt: daysAgo(60) },
  ];

  it("gives each tile its own count", () => {
    const { figures } = customerBoard(customers, NOW);
    const by = Object.fromEntries(figures.map((f) => [f.key, f.count]));
    expect(by).toEqual({ total: 6, quoted: 2, negotiation: 1, won: 2, lost: 1 });
  });

  it("leaves the two state tiles without a trend, because a state has no date", () => {
    const { figures } = customerBoard(customers, NOW);
    expect(figures.find((f) => f.key === "quoted")?.trend).toBeNull();
    expect(figures.find((f) => f.key === "negotiation")?.trend).toBeNull();
  });

  it("trends the tiles that do have dates behind them", () => {
    const { figures } = customerBoard(customers, NOW);
    expect(figures.find((f) => f.key === "won")?.trend)
      .toMatchObject({ direction: "flat", recent: 1, earlier: 1 });
    expect(figures.find((f) => f.key === "total")?.trend)
      .toMatchObject({ direction: "down", recent: 2, earlier: 4 });
  });

  it("counts the open deals only into the pipeline figure", () => {
    const { pipeline } = customerBoard(customers, NOW);
    expect(pipeline).toEqual([{ code: "INR", total: 1750000, count: 3 }]);
  });

  it("has an answer for an empty CRM", () => {
    const board = customerBoard([], NOW);
    expect(board.total).toBe(0);
    expect(board.pipeline).toEqual([]);
    expect(board.figures.every((f) => f.count === 0 && f.trend === null)).toBe(true);
  });
});

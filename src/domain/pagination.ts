/**
 * Paging a long table.
 *
 * Here rather than in a component because a wrong page window is a bug
 * nobody sees until the list is long: a 28-page list rendered as 28
 * buttons, or a "Showing 251–260 of 276" that is off by one, both look
 * fine on the ten records anyone tests with.
 */

export const PAGE_SIZES = [10, 25, 50, 100] as const;
export type PageSize = (typeof PAGE_SIZES)[number];

export interface Page<T> {
  rows: readonly T[];
  /** The page actually shown — clamped, so deleting the last row of the
   *  last page does not leave somebody staring at an empty table. */
  page: number;
  pages: number;
  /** 1-based, for "Showing 11 – 20 of 276". Both are 0 when nothing matches. */
  from: number;
  to: number;
  total: number;
}

export function pageOf<T>(rows: readonly T[], page: number, size: number): Page<T> {
  const perPage = Math.max(1, Math.floor(size) || 1);
  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / perPage));
  const current = Math.min(Math.max(1, Math.floor(page) || 1), pages);
  const start = (current - 1) * perPage;
  const slice = rows.slice(start, start + perPage);
  return {
    rows: slice,
    page: current,
    pages,
    from: total === 0 ? 0 : start + 1,
    to: total === 0 ? 0 : start + slice.length,
    total,
  };
}

/**
 * The page buttons: first, last, the current page and its neighbours, with
 * a gap where pages were left out.
 *
 * "gap" rather than a literal "…" so the view decides how to draw it, and
 * so a gap can never be clicked.
 */
export function pageNumbers(page: number, pages: number, around = 1): readonly (number | "gap")[] {
  if (pages <= 1) return [1];
  const want = new Set<number>([1, pages, page]);
  for (let i = 1; i <= around; i += 1) {
    want.add(page - i);
    want.add(page + i);
  }
  const shown = [...want].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b);
  const out: (number | "gap")[] = [];
  let last = 0;
  for (const n of shown) {
    // A single skipped page is drawn, not hidden: "1 … 3" is longer to
    // read than "1 2 3" and tells you less.
    if (last && n - last === 2) out.push(last + 1);
    else if (last && n - last > 2) out.push("gap");
    out.push(n);
    last = n;
  }
  return out;
}

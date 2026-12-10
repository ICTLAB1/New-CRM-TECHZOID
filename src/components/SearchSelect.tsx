import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { Input } from "./primitives";
import { Modal } from "./Modal";

/**
 * A picker you can search.
 *
 * ── WHY THIS EXISTS ──────────────────────────────────────────────────
 *
 * REPORTED, from a phone: "there is no customer search column here." The
 * customer picker was a native <select> holding every customer on file. A
 * native select has no search box anywhere — on iOS it is a scrolling wheel
 * of names, and on Android a plain list — so once the list ran past a
 * couple of dozen, finding anybody meant scrolling through all of them with
 * a half-written quotation underneath. Desktop browsers give you type-ahead
 * on the first letters of the label and nothing else, which does not help
 * when what you remember is the city or the GSTIN.
 *
 * ── WHY A SHEET AND NOT A DROPDOWN UNDER THE FIELD ───────────────────
 *
 * A dropdown panel anchored to a field has to be positioned, kept on
 * screen, and kept above everything else — and on a phone the on-screen
 * keyboard then covers the list it just opened. Modal is already a centred
 * dialog on a desktop and a bottom sheet on a phone, with the scroll lock,
 * the Escape handling and the focus trap solved once. The search box sits
 * at the top of it, where the keyboard pushes the list up rather than over.
 *
 * ── KEYBOARD ─────────────────────────────────────────────────────────
 *
 * The search box takes focus when the sheet opens, so a desktop user types
 * straight away. Up and Down move through the matches, Enter takes the one
 * highlighted, Escape closes — which is what a native select does, and the
 * point is that nobody has to learn this control.
 */

export interface PickerOption {
  value: string;
  /** What is shown, and what is chosen. */
  label: string;
  /** A second line: whatever tells two similar labels apart. */
  hint?: string;
  /** Matched by the search but never shown — a GSTIN, an email. */
  keywords?: string;
}

export interface SearchSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: readonly PickerOption[];
  /** The title of the sheet. "Choose a customer". */
  title: string;
  /** What the closed control reads when nothing is chosen. Also offered as
   *  the first row, so a choice can be undone. Omit to require a choice. */
  emptyLabel?: string;
  /** Placeholder for the search box: say what can be searched. */
  searchHint?: string;
  id?: string;
  className?: string;
  disabled?: boolean;
}

/** How many rows the sheet draws before it asks for a narrower search. */
const MAX_ROWS = 100;

const matches = (option: PickerOption, query: string): boolean => {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = `${option.label} ${option.hint ?? ""} ${option.keywords ?? ""}`.toLowerCase();
  return words.every((w) => hay.includes(w));
};

export function SearchSelect({
  value, onChange, options, title, emptyLabel, searchHint,
  id, className, disabled,
}: SearchSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  const chosen = options.find((o) => o.value === value) ?? null;
  const shown = useMemo(() => options.filter((o) => matches(o, query)), [options, query]);
  const rows = shown.slice(0, MAX_ROWS);
  /* The "nothing chosen" row is offered only when there is something to
     undo, and only when the search is empty — it answers no query. */
  const showEmptyRow = !!emptyLabel && !query.trim() && !!value;

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActive(0);
    /* Modal focuses its own panel in its effect, and a parent's effect runs
       after its children's, so focusing the box here directly would be
       undone a moment later. */
    const frame = requestAnimationFrame(() => search.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open]);

  /* Keep the highlighted row in view when the arrows walk past the fold.
     Called through an optional guard: scrolling is a convenience, and a
     host without it must not take the whole picker down with it. */
  useEffect(() => {
    const row = list.current?.querySelector<HTMLElement>("[data-active='true']");
    row?.scrollIntoView?.({ block: "nearest" });
  }, [active]);

  const choose = (next: string) => {
    onChange(next);
    setOpen(false);
  };

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const last = rows.length - 1;
      if (last < 0) return;
      setActive((cur) => {
        const next = e.key === "ArrowDown" ? cur + 1 : cur - 1;
        return next < 0 ? last : next > last ? 0 : next;
      });
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const pick = rows[active];
      if (pick) choose(pick.value);
    }
  };

  return (
    <>
      <button
        id={id}
        type="button"
        disabled={disabled}
        className={`select select-search ${className ?? ""}`.trim()}
        /* Announced as what it is: a control that opens a list to choose
           from, not an unlabelled button. */
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <span className={chosen ? "" : "muted"}>
          {chosen ? chosen.label : emptyLabel ?? "Choose…"}
        </span>
      </button>

      <Modal
        open={open}
        title={title}
        description={
          shown.length === options.length
            ? `${options.length} to choose from.`
            : `${shown.length} of ${options.length} match.`
        }
        onClose={() => setOpen(false)}
      >
        <div className="stack">
          <Input
            ref={search}
            value={query}
            onChange={(e) => { setQuery(e.target.value); setActive(0); }}
            onKeyDown={onKeyDown}
            placeholder={searchHint ?? "Search…"}
            aria-label={searchHint ?? "Search"}
            /* A phone keyboard that offers to autocapitalise or autocorrect
               a company name turns "NSIC" into "Nsic" and finds nothing. */
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />

          <div ref={list} className="picker-list" role="listbox">
            {showEmptyRow ? (
              <button type="button" className="picker-row" onClick={() => choose("")}>
                <span className="muted">{emptyLabel}</span>
              </button>
            ) : null}

            {rows.map((o, i) => (
              <button
                key={o.value}
                type="button"
                role="option"
                aria-selected={o.value === value}
                data-active={i === active}
                className={`picker-row${o.value === value ? " is-chosen" : ""}${i === active ? " is-active" : ""}`}
                onMouseEnter={() => setActive(i)}
                onClick={() => choose(o.value)}
              >
                <span className="picker-name">{o.label}</span>
                {o.hint ? <span className="picker-sub">{o.hint}</span> : null}
              </button>
            ))}

            {!rows.length ? (
              <p className="muted" style={{ padding: "12px 4px" }}>
                Nothing matches “{query.trim()}”.
              </p>
            ) : null}

            {shown.length > rows.length ? (
              <p className="picker-sub" style={{ padding: "8px 4px" }}>
                {shown.length - rows.length} more — keep typing to narrow it down.
              </p>
            ) : null}
          </div>
        </div>
      </Modal>
    </>
  );
}

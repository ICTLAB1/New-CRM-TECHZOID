import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { Input } from "../../components/primitives";
import { moneyList } from "../../domain/currency/format";
import type { ProductSuggestion } from "../../domain/catalog/suggest";

/**
 * The description field, with the product lists behind it.
 *
 * Type, and what matches drops down under the field; take one, and the
 * line fills itself in — part number, brand, HSN/SAC, unit and the opening
 * rate. REPORTED: "here product automatically must come when we start
 * typing, and its part number must automatically updated from pricelist."
 *
 * ── WHY A DROPDOWN AND NOT A SHEET ───────────────────────────────────
 *
 * SearchSelect, the customer picker, is deliberately a sheet: you open it,
 * search it, and come back with one answer. This is the opposite shape.
 * Here the field IS the search box — what is typed stays on the line
 * whether or not anything matches, because half the lines on these
 * documents are services nobody keeps a SKU for. A sheet would mean
 * opening a dialog to type a description.
 *
 * On a phone the dropdown opens under the field, where the keyboard can
 * reach it; it is capped at a few rows so it never fills the screen, and
 * the field scrolls itself into view when the list opens.
 *
 * ── WHAT IT NEVER DOES ───────────────────────────────────────────────
 *
 * It never changes the line on its own. Nothing is filled in until a row
 * is clicked or chosen with the keyboard, and Enter does nothing at all
 * until the arrows have put the highlight on a row — somebody typing a
 * description and pressing Enter out of habit must not find a product they
 * never chose sitting on their quotation.
 */

export interface ProductSuggestProps {
  value: string;
  onChange: (value: string) => void;
  onPick: (suggestion: ProductSuggestion) => void;
  /** Looks the query up. Async: half of it is on the server. */
  suggest: (query: string) => Promise<ProductSuggestion[]>;
  /** The currency of the document, for rows whose list does not say. */
  currency: string;
  placeholder?: string;
}

/** Shorter than this is every product on the list, which is not a
 *  suggestion. Two characters is where a part number starts to narrow. */
const MIN_CHARS = 2;
/** Long enough that a fast typist makes one request, not eight. */
const DEBOUNCE_MS = 180;

export function ProductSuggest({ value, onChange, onPick, suggest, currency, placeholder }: ProductSuggestProps) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<ProductSuggestion[]>([]);
  const [active, setActive] = useState(-1);
  const listId = useId();
  const box = useRef<HTMLInputElement>(null);
  /* Answers arrive out of order — the catalog is local and the price book
     is a round trip. Only the newest query's answer may paint. */
  const seq = useRef(0);
  /* The text this field is NOT to search for: whatever was taken from the
     list, so the search the new text would otherwise fire does not reopen
     the list over the next field — and, from the start, whatever the line
     already said.
     CAUGHT IN A BROWSER: without that second part, opening a document
     with six filled-in lines ran six searches on mount and dropped a list
     over every one of them. Suggestions answer typing. A description
     that was already there was not typed just now. */
  const picked = useRef(value.trim());

  useEffect(() => {
    const query = value.trim();
    if (picked.current && picked.current === query) return;
    picked.current = "";
    if (query.length < MIN_CHARS) {
      setRows([]);
      setOpen(false);
      return;
    }
    const mine = ++seq.current;
    const timer = setTimeout(() => {
      void suggest(query).then(
        (hits) => {
          if (seq.current !== mine) return;
          setRows(hits);
          setActive(-1);
          setOpen(hits.length > 0);
        },
        () => {
          /* A list that cannot be searched is not an error the person
             typing a line needs to read. They carry on typing. */
          if (seq.current !== mine) return;
          setRows([]);
          setOpen(false);
        },
      );
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [value, suggest]);

  /* On a phone the field can sit just above the keyboard with the list
     opening into it. Called through an optional guard: a host without
     scrollIntoView must not take the field down with it. */
  useEffect(() => {
    if (open) box.current?.scrollIntoView?.({ block: "nearest" });
  }, [open]);

  const take = (s: ProductSuggestion) => {
    picked.current = s.desc.trim();
    setOpen(false);
    setActive(-1);
    onPick(s);
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape" && open) {
      e.preventDefault();
      setOpen(false);
      return;
    }
    if (!open || !rows.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const last = rows.length - 1;
      setActive((cur) => {
        const next = e.key === "ArrowDown" ? cur + 1 : cur - 1;
        return next < 0 ? last : next > last ? 0 : next;
      });
      return;
    }
    if (e.key === "Enter" && active >= 0) {
      e.preventDefault();
      const row = rows[active];
      if (row) take(row);
    }
  };

  return (
    <div className="suggest">
      <Input
        ref={box}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        onFocus={() => { if (rows.length) setOpen(true); }}
        /* The list closes on the way out of the field. The rows cancel the
           blur themselves (onMouseDown), so clicking one still counts. */
        onBlur={() => setOpen(false)}
        placeholder={placeholder}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        autoComplete="off"
      />

      {open && rows.length ? (
        <div className="suggest-pop" id={listId} role="listbox" aria-label="Matching products">
          {rows.map((s, i) => (
            <button
              key={s.key}
              type="button"
              role="option"
              aria-selected={i === active}
              data-active={i === active}
              className={`picker-row suggest-row${i === active ? " is-active" : ""}`}
              /* Without this the field blurs first, the list closes, and
                 the click lands on nothing. */
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => take(s)}
            >
              {/* THE PRICE IS NOT PART OF THE SECOND LINE. It was, and on a
                  narrow column the ellipsis ate it — a list of five
                  variants of one product with no price on any of them. It
                  sits on the name's line now, pinned right, where nothing
                  can push it off. */}
              <span className="suggest-line">
                <span className="picker-name">{s.desc}</span>
                {s.rate === "" ? null : (
                  <span className="suggest-price">
                    {s.source === "priceBook" ? "from " : ""}
                    {moneyList(s.rate, s.currency || currency)}
                  </span>
                )}
              </span>
              <span className="picker-sub">{s.hint}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

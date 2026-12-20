import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * The ⋮ at the end of a table row.
 *
 * WHY A MENU AND NOT SIX BUTTONS. Reassign, Feedback, Documents, Quotation,
 * Send profile and Delete all laid out across a row made the actions column
 * wider than the customer's name, and on anything narrower than a desktop
 * they wrapped — one row became six lines tall, so eight customers filled
 * the screen. The two used all day stay on the row as icons; the rest live
 * behind this.
 *
 * KEYBOARD AND POINTER BOTH CLOSE IT: Escape, a click anywhere outside, and
 * choosing an item. A menu that only a mouse can dismiss is a menu that
 * traps a keyboard.
 */
export interface RowMenuItem {
  label: string;
  onSelect: () => void;
  icon?: ReactNode;
  title?: string;
  /** Draws it in the danger colour. Delete, and nothing else so far. */
  danger?: boolean;
}

export function RowMenu({ label, items }: { label: string; items: readonly RowMenuItem[] }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    /* Capture, so a row's own onClick cannot swallow the close first and
       leave the menu hanging over a record that has just been opened. */
    document.addEventListener("mousedown", away, true);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", away, true);
      document.removeEventListener("keydown", key);
    };
  }, [open]);

  if (items.length === 0) return null;

  return (
    <div className="row-menu" ref={box} onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        className="icon-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={label}
        onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
          <circle cx="12" cy="5" r="1.7" /><circle cx="12" cy="12" r="1.7" /><circle cx="12" cy="19" r="1.7" />
        </svg>
      </button>
      {open ? (
        <div className="row-menu-list" role="menu">
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              className={item.danger ? "row-menu-item is-danger" : "row-menu-item"}
              title={item.title}
              onClick={(e) => { e.stopPropagation(); setOpen(false); item.onSelect(); }}
            >
              {item.icon ? <span className="row-menu-icon" aria-hidden>{item.icon}</span> : null}
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useDismissOnBack } from "../app/useDismissOnBack";
import { createPortal } from "react-dom";
import { lockBodyScroll } from "./scrollLock";
import { isMod } from "./hotkeys";
import { usePresence } from "./usePresence";
import { Button } from "./primitives";

/**
 * A dialog on a desktop, a bottom sheet on a phone — the switch is in CSS
 * (`.scrim` / `.modal` under 720px), so there is one component and one set
 * of behaviours regardless of where it renders.
 *
 * A centred dialog on a phone fights the keyboard and puts its actions where
 * the thumb is not; the sheet puts them at the bottom where they belong.
 */
export interface ModalProps {
  open: boolean;
  title: ReactNode;
  /** The primary action, so Ctrl/Cmd+S and Ctrl/Cmd+Enter can reach it from
   *  anywhere inside the panel. Without it those keys do nothing here —
   *  which is worse than not offering them, so a panel with a Save button
   *  should always pass one. */
  onSubmit?: () => void;
  /** Blocks the shortcut while a save is in flight or the form is invalid,
   *  exactly as the button's own `disabled` does. */
  canSubmit?: boolean;
  /** Shown under the title. Say what this will do, especially if it is
   *  irreversible — a sent email cannot be unsent. */
  description?: ReactNode;
  onClose: () => void;
  footer?: ReactNode;
  /** A full-height panel down the right edge instead of a centred dialog.
   *  For long records: a centred dialog that scrolls internally hides how
   *  much is left, and a customer form is thirty fields. Still becomes a
   *  bottom sheet on a phone. */
  side?: boolean;
  /** Centred, and wide enough for two columns — a record somebody READS
   *  as well as edits. See .modal.wide. */
  wide?: boolean;
  /**
   * There are edits in here that closing would throw away.
   *
   * Escape and a click on the backdrop are both easy to hit by accident —
   * Escape especially, since it is also how you dismiss a browser autofill
   * menu or an IME candidate list. With this set, either one asks first
   * instead of silently discarding a half-filled form. The X button asks
   * too: it is deliberate, but "close" and "discard everything I typed"
   * should not be the same click without a word.
   */
  unsavedChanges?: boolean;
  children: ReactNode;
}

export function Modal({ open, title, description, onClose, footer, side, wide, unsavedChanges, onSubmit, canSubmit = true, children }: ModalProps) {
  const panel = useRef<HTMLDivElement>(null);
  const [confirming, setConfirming] = useState(false);
  /* Held in the tree through its own exit, so closing fades rather than
     teleports. Everything below reads `mounted`, not `open`. */
  const { mounted, className: leaving } = usePresence(open);

  /* Read through a ref inside the key handler so the listener does not have
     to be town down and re-added on every keystroke that changes it. */
  const dirty = useRef(unsavedChanges);
  dirty.current = unsavedChanges;
  const submit = useRef(onSubmit);
  submit.current = onSubmit;
  const allowed = useRef(canSubmit);
  allowed.current = canSubmit;
  /* onClose THROUGH A REF TOO, and it is the one that was missed.
     It was in the effect's dependency list, so the effect re-ran whenever
     the caller passed a new arrow — which is every render, since
     `onClose={() => setThing(null)}` is how every dialog in this app is
     written. Re-running the effect calls panel.focus() again, and that
     TAKES THE CURSOR OUT OF WHATEVER IS BEING TYPED INTO.
     It only bites where the parent re-renders on each keystroke, which is
     any dialog whose form state lives above it: the tenant dialog does,
     and a GUID had to be typed thirty-six times with a click between each
     letter. The same reason the three above are refs. */
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      /* Ctrl/Cmd+S and Ctrl/Cmd+Enter save from anywhere in the panel,
         including mid-field: interrupting a form is exactly when Ctrl+S is
         pressed, and the browser's own "save page" is never what was meant
         here. */
      if (isMod(e) && (e.key.toLowerCase() === "s" || e.key === "Enter")) {
        if (!submit.current || !allowed.current) return;
        e.preventDefault();
        submit.current();
        return;
      }
      if (e.key !== "Escape") return;
      if (dirty.current) setConfirming(true);
      else close.current();
    };
    document.addEventListener("keydown", onKey);
    /* Counted, not saved-and-restored per dialog: two open at once and the
       one that closed first used to hand the page back to the other's idea
       of what it had been, leaving it unscrollable. See ./scrollLock. */
    const unlock = lockBodyScroll();
    panel.current?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      unlock();
    };
  }, [open]);

  /* A dialog reopened after being dismissed must not still be asking. */
  useEffect(() => { if (!open) setConfirming(false); }, [open]);

  /* Back closes the dialog rather than the screen behind it — the same
     gate Escape and the ✕ go through, so unsaved changes are still asked
     about whichever way somebody leaves. Declared here, above the early
     return below, because it is a hook. */
  useDismissOnBack(open, () => {
    if (dirty.current) { setConfirming(true); return false; }
    onClose();
    return true;
  });

  if (!mounted) return null;

  const attemptClose = () => {
    if (unsavedChanges) setConfirming(true);
    else onClose();
  };

  /**
   * PORTALLED TO THE BODY, AND THAT IS LOAD-BEARING.
   *
   * `.scrim` is `position: fixed`, which normally means "against the
   * viewport". It does not, if any ancestor carries a transform, filter or
   * perspective — such an element becomes the containing block for every
   * fixed descendant beneath it, and CSS gives no way to opt out.
   *
   * That is not hypothetical here. `.page` animates in with a 6px rise, and
   * an element with a running or filled transform animation keeps a
   * transform as its used value forever after. So on the document editor —
   * a page nearly 1900px tall — the send dialog was laid out against the
   * PAGE and opened 640px above the top of the screen. It looked like the
   * app had hung.
   *
   * Rendering here also matches what a dialog is: it belongs to the screen,
   * not to the button that opened it.
   */
  return createPortal((
    <div
      className={"scrim" + (side ? " scrim-side" : "") + leaving}
      onMouseDown={(e) => { if (e.target === e.currentTarget) attemptClose(); }}
    >
      <div className={"modal" + (side ? " side" : "") + (wide ? " wide" : "") + leaving} role="dialog" aria-modal="true" tabIndex={-1} ref={panel}>
        <header className="modal-head">
          <div>
            <div className="card-title">{title}</div>
            {description ? <div className="field-hint" style={{ marginTop: 4 }}>{description}</div> : null}
          </div>
          <Button tone="quiet" size="sm" iconOnly aria-label="Close" onClick={attemptClose}>✕</Button>
        </header>
        <div className="modal-body">{children}</div>
        {footer ? <footer className="modal-foot">{footer}</footer> : null}

        {/* Drawn INSIDE the panel rather than as a second Modal: a nested
            scrim over the first one dims the very thing being asked about,
            and stacks two Escape handlers that would both fire. */}
        {confirming ? (
          <div className="modal-guard" role="alertdialog" aria-modal="true" aria-label="Discard changes?">
            <div className="modal-guard-box">
              <div className="card-title">Discard your changes?</div>
              <p className="field-hint" style={{ marginTop: 6 }}>
                What you have typed here hasn't been saved yet. Closing now loses it.
              </p>
              <div className="row-tight" style={{ marginTop: 14, justifyContent: "flex-end" }}>
                <Button tone="quiet" onClick={() => setConfirming(false)}>Keep editing</Button>
                <Button tone="danger" onClick={() => { setConfirming(false); onClose(); }}>Discard</Button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  ), document.body);
}

/**
 * Confirmation for an action that reaches outside the app.
 *
 * "Send for invoicing" mails a real person and cannot be unsent, so it sits
 * behind one of these. The body should name what will happen and to whom.
 */
export interface ConfirmProps {
  open: boolean;
  title: string;
  body: ReactNode;
  confirmLabel?: string;
  tone?: "primary" | "danger";
  onConfirm: () => void;
  onCancel: () => void;
}

export function Confirm({ open, title, body, confirmLabel = "Confirm", tone = "primary", onConfirm, onCancel }: ConfirmProps) {
  return (
    <Modal
      open={open}
      title={title}
      onClose={onCancel}
      footer={
        <>
          <Button tone="quiet" onClick={onCancel}>Cancel</Button>
          <Button tone={tone} onClick={onConfirm}>{confirmLabel}</Button>
        </>
      }
    >
      {body}
    </Modal>
  );
}

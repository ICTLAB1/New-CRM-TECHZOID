import { Children, cloneElement, forwardRef, isValidElement, useId } from "react";
import { motion } from "motion/react";
import { AnimatedNumber } from "./AnimatedNumber";
import type { ButtonHTMLAttributes, CSSProperties, InputHTMLAttributes, ReactElement, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";

/* The shared component library. Presentational only — nothing here reaches
   for domain logic or data. Every visual decision resolves to a token. */

const cx = (...parts: (string | false | null | undefined)[]): string => parts.filter(Boolean).join(" ");

/* ── button ────────────────────────────────────────────────────────── */
export type ButtonTone = "primary" | "default" | "quiet" | "danger";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  tone?: ButtonTone;
  size?: "sm" | "md" | "lg";
  iconOnly?: boolean;
  /**
   * The action is in flight.
   *
   * DISABLES THE BUTTON, which is the point. Every duplicate customer, every
   * double-sent email and every twice-raised invoice starts with somebody
   * pressing Save again because nothing appeared to happen. The label
   * changes too, so the answer to "did that work?" is on the control that
   * was pressed rather than somewhere else on the screen.
   */
  loading?: boolean;
  /** What to say while it runs — "Saving…", "Sending…". Falls back to the
   *  button's own label, which is better than a spinner with no words. */
  loadingLabel?: ReactNode;
}

export function Button({
  tone = "default", size = "md", iconOnly, loading = false, loadingLabel,
  className, type = "button", disabled, children, ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      /* aria-busy rather than only a visual change: a screen reader user
         gets told the control is working, not left with a button that has
         silently stopped responding. */
      aria-busy={loading || undefined}
      disabled={disabled || loading}
      className={cx("btn", `btn-${tone}`, size === "sm" && "btn-sm", size === "lg" && "btn-lg", iconOnly && "btn-icon", loading && "is-loading", className)}
      {...rest}
    >
      {loading ? <span className="btn-spinner" aria-hidden="true" /> : null}
      {loading ? (loadingLabel ?? children) : children}
    </button>
  );
}

/* ── field ─────────────────────────────────────────────────────────────
   Label, control, and — when something is wrong — a message that says what
   to do about it rather than restating the failure. */
export interface FieldProps {
  label?: ReactNode;
  hint?: ReactNode;
  /** Shown in place of the hint. Phrase as an instruction. */
  error?: ReactNode;
  htmlFor?: string;
  children: ReactNode;
}

export function Field({ label, hint, error, htmlFor, children }: FieldProps) {
  /* The label is bound to the control automatically.
   *
   * Every form in this app used to render a label with no `for`, so clicking
   * a label focused nothing and a screen reader announced an unnamed box.
   * Rather than ask forty call sites to invent ids, Field generates one and
   * hands it to the first child that hasn't got one. Pass `htmlFor` to
   * override — a Field wrapping something that isn't a single control still
   * needs to say what it is labelling. */
  const generated = useId();
  const id = htmlFor ?? generated;

  let control: ReactNode = children;
  /* Whatever the label ends up pointing at: the child's own id if it has
     one, otherwise the id we gave it. */
  let target = id;
  if (!htmlFor) {
    let claimed = false;
    control = Children.map(children, (child) => {
      if (claimed || !isValidElement(child)) return child;
      claimed = true;
      const existing = (child.props as { id?: string }).id;
      if (existing) { target = existing; return child; }
      return cloneElement(child as ReactElement<{ id?: string }>, { id });
    });
  }

  return (
    <div>
      {label ? <label className="label" htmlFor={target}>{label}</label> : null}
      {control}
      {error ? <div className="field-msg">{error}</div> : hint ? <div className="field-hint">{hint}</div> : null}
    </div>
  );
}

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  invalid?: boolean;
  /** Right-aligned, monospaced, tabular — for money and quantities. */
  numeric?: boolean;
}
/* Takes a ref, because a control that something else has to focus is
   ordinary: the search box in a picker takes focus when its sheet opens.
   Without forwarding, a ref passed to a function component is dropped and
   React warns, so every caller that needed one had to drop to a bare
   <input> and lose the styling. */
export const Input = forwardRef<HTMLInputElement, InputProps>(
  function Input({ invalid, numeric, className, ...rest }, ref) {
    return (
      <input
        ref={ref}
        className={cx("input", numeric && "input-num", invalid && "field-error", className)}
        {...rest}
      />
    );
  },
);

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> { invalid?: boolean }
export function Select({ invalid, className, ...rest }: SelectProps) {
  return <select className={cx("select", invalid && "field-error", className)} {...rest} />;
}

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> { invalid?: boolean }
export function Textarea({ invalid, className, ...rest }: TextareaProps) {
  return <textarea className={cx("textarea", invalid && "field-error", className)} {...rest} />;
}

/* ── card ──────────────────────────────────────────────────────────────
   `edge` marks a card that needs action, with a coloured left rule. It is
   structural: it reads down a column of cards at a glance, and it does not
   spend colour on anything that is merely fine. */
export type Tone = "neutral" | "good" | "warn" | "bad" | "accent";

export interface CardProps {
  title?: ReactNode;
  actions?: ReactNode;
  edge?: Exclude<Tone, "neutral">;
  padded?: boolean;
  className?: string;
  children?: ReactNode;
}

export function Card({ title, actions, edge, padded = true, className, children }: CardProps) {
  return (
    <section className={cx("card", edge && "edge", edge && `edge-${edge}`, className)}>
      {title || actions ? (
        <header className="card-head">
          <span className="card-title">{title}</span>
          {actions ? <span className="row-tight">{actions}</span> : null}
        </header>
      ) : null}
      <div className={padded ? "card-pad" : undefined}>{children}</div>
    </section>
  );
}

/* ── stat tile ─────────────────────────────────────────────────────────
   THE TONE COLOURS THE WHOLE TILE, not just the figure. A tile is washed
   in the colour of what it measures — green for won, red for money that
   is late — so the wash, the border and the icon are all driven by this
   one prop and cannot drift apart. A tile with no tone takes the brand
   wash, which claims nothing about its number. */
export interface StatTileProps {
  label: string;
  value: ReactNode;
  meta?: ReactNode;
  tone?: Exclude<Tone, "accent" | "neutral">;
  /** The glyph in the rounded square. */
  icon?: ReactNode;
  /**
   * The change against the period before.
   *
   * DIRECTION AND COLOUR ARE GIVEN SEPARATELY because up is not always
   * good: receivables rising is bad news with an upward arrow on it.
   * The caller decides, since only the caller knows what the figure is.
   */
  trend?: { text: string; direction: "up" | "down" | "flat"; good?: boolean };
  /** Six or so points, oldest first. Drawn as shape alone — no axis, no
   *  figures, hidden from screen readers, which get the value instead. */
  spark?: readonly number[];
  onClick?: () => void;
}

/** The sparkline: a filled area and its line, normalised to its own
 *  range. A flat series would divide by zero, so it draws level. */
function Spark({ points, tone }: { points: readonly number[]; tone?: string }) {
  if (points.length < 2) return null;
  const w = 96, h = 38;
  const max = Math.max(...points), min = Math.min(...points);
  const span = max - min || 1;
  const xs = (i: number) => (i / (points.length - 1)) * w;
  const ys = (v: number) => h - 4 - ((v - min) / span) * (h - 10);
  const line = points.map((v, i) => `${i ? "L" : "M"}${xs(i).toFixed(1)},${ys(v).toFixed(1)}`).join(" ");
  const stroke = tone === "good" ? "var(--good)" : tone === "warn" ? "var(--warn)" : tone === "bad" ? "var(--bad)" : "var(--brand)";
  return (
    <svg className="tile-spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden focusable="false">
      <path d={`${line} L${w},${h} L0,${h} Z`} fill={stroke} opacity=".16" />
      <path d={line} fill="none" stroke={stroke} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const ARROW = { up: "▲", down: "▼", flat: "—" } as const;

export function StatTile({ label, value, meta, tone, icon, trend, spark, onClick }: StatTileProps) {
  const body = (
    <>
      {icon || trend ? (
        <div className="tile-top">
          {icon ? <span className="tile-icon" aria-hidden>{icon}</span> : <span />}
          {trend ? (
            <span
              className={cx("tile-trend", trend.direction === "flat"
                ? "is-flat"
                : (trend.good ?? trend.direction === "up") ? "is-up" : "is-down")}
            >
              <span aria-hidden>{ARROW[trend.direction]}</span>{trend.text}
            </span>
          ) : null}
        </div>
      ) : null}
      <div className="tile-label">{label}</div>
      <div className="tile-value"><AnimatedNumber value={value} /></div>
      {meta ? <div className="tile-meta">{meta}</div> : null}
      {spark ? <Spark points={spark} tone={tone} /> : null}
    </>
  );
  const cls = cx("tile", tone && `is-${tone}`);
  if (!onClick) return <div className={cls}>{body}</div>;
  return <button type="button" className={cls} onClick={onClick}>{body}</button>;
}

/**
 * The headline figures, read as one instrument divided by hairlines rather
 * than as a row of floating cards. Columns are set here so the dividing
 * rules land correctly when it wraps.
 */
export function SummaryBar({ children, columns }: { children: ReactNode; columns: number }) {
  /* The count travels as a custom property, not as an inline
     grid-template-columns. An inline declaration wins over every media
     query, which pinned five columns onto a 390px phone and wrapped every
     figure mid-value. */
  return (
    <div className="summary" style={{ "--summary-cols": columns } as CSSProperties}>
      {children}
    </div>
  );
}

/* ── chip ──────────────────────────────────────────────────────────────
   State only. A chip that means nothing is noise, and it dilutes the ones
   that do. The dot carries the state for anyone who cannot separate hues. */
export interface ChipProps {
  tone?: Tone;
  dot?: boolean;
  /** Tinted background. Reserve it for where a state is the subject of the
   *  screen — down a status column, forty tinted lozenges are the loudest
   *  thing on the page and none of them means more than the others. */
  solid?: boolean;
  children: ReactNode;
}
export function Chip({ tone = "neutral", dot = true, solid = false, children }: ChipProps) {
  return (
    <span className={cx("chip", `chip-${tone}`, solid && "chip-solid")}>
      {dot ? <span className="chip-dot" /> : null}
      {children}
    </span>
  );
}

/* ── tabs ──────────────────────────────────────────────────────────── */
export interface TabsProps<T extends string> {
  tabs: { id: T; label: string; count?: number }[];
  active: T;
  onChange: (id: T) => void;
}
export function Tabs<T extends string>({ tabs, active, onChange }: TabsProps<T>) {
  /* Unique per tab strip, so two strips on one screen do not trade
     underlines with each other. */
  const strip = useId();
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          type="button"
          aria-selected={t.id === active}
          className="tab"
          onClick={() => onChange(t.id)}
        >
          {t.label}
          {t.count !== undefined ? <span className="tab-count">{t.count}</span> : null}
          {t.id === active ? (
            <motion.span
              layoutId={"tab-ink-" + strip}
              className="tab-indicator"
              transition={{ type: "spring", stiffness: 520, damping: 42, mass: 0.8 }}
            />
          ) : null}
        </button>
      ))}
    </div>
  );
}

/* ── empty state ───────────────────────────────────────────────────── */
export interface EmptyProps { title: string; body?: ReactNode; action?: ReactNode }
export function Empty({ title, body, action }: EmptyProps) {
  return (
    <div className="empty">
      <div className="empty-title">{title}</div>
      {body ? <div className="empty-body">{body}</div> : null}
      {action ? <div className="empty-action">{action}</div> : null}
    </div>
  );
}

/* ── meter ─────────────────────────────────────────────────────────── */
export function Meter({ pct, tone }: { pct: number; tone?: Exclude<Tone, "neutral" | "accent"> }) {
  const clamped = Math.max(0, Math.min(100, pct));
  return (
    <div className="meter" role="progressbar" aria-valuenow={clamped} aria-valuemin={0} aria-valuemax={100}>
      <div className={cx("meter-fill", tone && `is-${tone}`)} style={{ width: clamped + "%" }} />
    </div>
  );
}

export { cx };

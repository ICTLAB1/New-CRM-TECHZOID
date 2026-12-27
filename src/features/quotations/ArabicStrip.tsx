/**
 * Print this document in Arabic as well as English.
 *
 * OFF UNTIL SOMEBODY SAYS OTHERWISE. The first version of the Arabic work
 * decided for itself, printing Arabic on anything billed to the UAE. That
 * is wrong twice: plenty of UAE customers correspond entirely in English
 * and would wonder why their quotation had changed, and a document that
 * picks its own language from an address is not something a salesperson
 * can promise a customer. The switch is here, per document, and the
 * answer is no until a person makes it yes.
 *
 * WHY IT SAYS "AS WELL AS" AND NOT "INSTEAD OF". Nothing is replaced.
 * The English stays exactly where it was and the Arabic is added beside
 * it — headings, the address boxes, the table head and the totals. A
 * customer who reads only English loses nothing.
 */
export function ArabicStrip({
  arabic, preparing = false, onChange,
}: {
  arabic: boolean;
  /** The typeface is still being fetched; see useArabic. */
  preparing?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <div className="arabic-strip">
      <label className="row-tight" style={{ gap: 7, cursor: "pointer" }}>
        <input
          type="checkbox"
          checked={arabic}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span className="field-hint" style={{ margin: 0 }}>
          Print this one in Arabic as well as English
        </span>
      </label>
      {arabic && (
        <p className="field-hint arabic-note">
          {preparing
            ? "Fetching the Arabic typeface\u2026"
            : "Headings, addresses and totals are printed in both. The prices, product names and your terms stay as you typed them."}
        </p>
      )}
    </div>
  );
}

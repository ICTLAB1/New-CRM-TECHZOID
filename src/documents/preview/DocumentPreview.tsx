import type { CSSProperties } from "react";
import type { DocumentModel, LogoSlot, Pair } from "../../domain/documents/model";
import { STRIP_TITLES } from "../../domain/documents/model";
import type { ComputedRow } from "../../domain/tax/types";
import { CONTENT_WIDTH_MM, splitDescription } from "../../domain/documents/columns";
import { splitClause } from "../../domain/documents/clauses";
import { scanMatrix } from "../../domain/documents/scanCode";
import { brandLogoFor } from "../../domain/documents/brandLogo";

/**
 * The on-screen document.
 *
 * THE SECOND RENDERER. It reads the same DocumentModel the PDF does, and the
 * same column definitions — widths, alignment, type weight and the cell
 * getters that format every figure. Neither renderer decides what the
 * document says; both are handed it.
 *
 * That is the whole point. In v1 the preview and the PDF were built from
 * different code, drifted apart, and it took a byte-level comparison of a
 * generated file to notice. A test in this folder asserts every value the
 * model exposes actually appears in this markup.
 *
 * Only geometry differs, and even that is expressed in millimetres here so a
 * 22mm column is 22mm in both.
 */

export interface DocumentPreviewProps {
  model: DocumentModel;
  rows: ComputedRow[];
  /** Logo assets keyed by lower-cased brand name, for the items table. */
  brandLogos?: Record<string, { src: string }>;
  /** 1 = actual size. The editor scales to fit its pane. */
  scale?: number;
}

/** A term with its run-in heading in bold, as the PDF sets it. Both read
 *  from the same splitter, so the two cannot drift apart. */
function Clause({ text }: { text: string }) {
  const { label, body } = splitClause(text);
  return <>{label ? <b className="doc-clause-label">{label}:</b> : null}{label ? " " : ""}{body}</>;
}

/**
 * The same square the PDF prints, built from the same matrix.
 *
 * Drawn as one path of merged runs rather than 625 elements: a div per
 * module is 625 nodes re-laid-out on every keystroke in the editor beside
 * it, and the merged runs are also what the PDF draws, so the two cannot
 * disagree about a seam.
 */
function ScanCode({ scan, inHead = false }: { scan: NonNullable<DocumentModel["scan"]>; inHead?: boolean }) {
  const grid = scanMatrix(scan.payload);
  const n = grid.length;
  const runs: string[] = [];
  for (let r = 0; r < n; r++) {
    const row = grid[r]!;
    let c = 0;
    while (c < n) {
      if (!row[c]) { c += 1; continue; }
      let run = 1;
      while (c + run < n && row[c + run]) run += 1;
      runs.push(`M${c} ${r}h${run}v1h-${run}z`);
      c += run;
    }
  }
  const square = (
    <div className="doc-scan-quiet">
      <svg className="doc-scan-img" viewBox={`0 0 ${n} ${n}`} role="img" aria-label={`Scan code for ${scan.payload}`}>
        <path d={runs.join("")} fill="#181818" />
      </svg>
    </div>
  );
  /* In the header it stands alone: the number plaque is beside it, and
     the words would not fit the height the header already has. */
  if (inHead) return <div className="doc-scan doc-scan-head">{square}</div>;
  return (
    <div className="doc-scan">
      {square}
      <div>
        <div className="doc-scan-caption">{scan.caption}</div>
        <div className="doc-scan-number">{scan.payload}</div>
      </div>
    </div>
  );
}

function Rows({ pairs }: { pairs: readonly Pair[] }) {
  const shown = pairs.filter(([, v]) => v !== undefined && v !== null && v !== "");
  if (!shown.length) return null;
  return (
    <dl className="doc-rows">
      {shown.map(([k, v]) => (
        <div key={k} style={{ display: "contents" }}>
          <dt>{k}</dt>
          <span className="sep">:</span>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Slot({ slot, isCert }: { slot: LogoSlot; isCert?: boolean }) {
  if (slot.src) {
    /* A near-square mark gets the full band; a wide one stays capped. The
       SAME rule the PDF renderer applies, for the same reason: capped by
       height, a circular certification mark is also capped in width and
       renders at a third the optical size of the wide logos beside it, with
       its ring text unreadable. The two renderers must agree — see
       DocumentPreview.test.tsx, the drift guard. */
    const ratio = slot.w && slot.h ? slot.w / slot.h : 3;
    return (
      <div className={"doc-slot" + (ratio < 1.4 ? " doc-slot-mark" : "")}>
        <img src={slot.src} alt={slot.text} />
      </div>
    );
  }
  if (isCert) {
    /* Plain, text-only presentation — the standard's name and its
       licence/certificate number beneath, centred. No ring: the approved
       reference shows certifications this way, not as a medallion. */
    return (
      <div className="doc-slot doc-cert">
        <span className="doc-cert-title">{slot.text}</span>
        {slot.certNo ? <span className="doc-cert-no">{slot.certNo}</span> : null}
      </div>
    );
  }
  return (
    <div className="doc-slot">
      <span className="doc-slot-text">{slot.text}</span>
    </div>
  );
}

export function DocumentPreview({ model: m, rows, brandLogos = {}, scale = 1 }: DocumentPreviewProps) {
  const cols = m.items.columns;
  const strips = [
    { key: "designations" as const, title: STRIP_TITLES.designations, slots: m.strips.designations },
    { key: "partners" as const, title: STRIP_TITLES.partners, slots: m.strips.partners },
    { key: "certifications" as const, title: STRIP_TITLES.certifications, slots: m.strips.certifications },
  ].filter((s) => s.slots.length);

  return (
    <div className="doc-scale" style={{ transform: `scale(${scale})` } as CSSProperties}>
      <article className="doc-page">
        <header className="doc-head">
          <div>
            {/* The uploaded logo when there is one. With none, the legal
                name below carries the header on its own, set larger — the
                same choice the PDF makes. A fixed "TECHZOID" wordmark used
                to sit here, printing the company's name twice and printing
                the wrong name for anyone who changes it in Settings. */}
            {m.header.logo ? (
              <img className="doc-logo" src={m.header.logo.src} alt={m.header.companyName} />
            ) : null}
            <div className={m.header.logo ? "doc-legal" : "doc-legal doc-legal-lead"}>
              {m.header.companyName.toUpperCase()}
            </div>
            <div className="doc-tagline">{m.header.tagline}</div>
            {m.header.addressLines.map((line, i) => (
              <div className="doc-head-line" key={i}>{line}</div>
            ))}
            {m.header.contactLine ? <div className="doc-head-line">{m.header.contactLine}</div> : null}
            {m.header.registration.length ? (
              <div className="doc-head-reg">{m.header.registration.join("     ")}</div>
            ) : null}
          </div>
          {/* Beside the number it carries, which is where somebody looks
              first and where a phone can reach it without turning the
              page over. The PDF puts it here too; where the header has no
              room for it there — a company whose address runs under the
              square — the PDF drops it to the signature block instead,
              and this preview lets the flexbox give way rather than
              moving it. One code either way. */}
          {m.scan ? <ScanCode scan={m.scan} inHead /> : null}
          <div style={{ width: "74mm", flex: "none" }}>
            <div className="doc-title">{m.title}</div>
            <div className="doc-plaque">{m.number}</div>
            <div className="doc-headmeta"><Rows pairs={m.header.meta} /></div>
          </div>
        </header>

        <hr className="doc-rule-navy" />

        {m.header.uaeOffice ? (
          <div className="doc-uae">
            <span className="doc-uae-label">UAE OFFICE</span>
            <span className="doc-uae-body">
              <span className="doc-uae-address">{m.header.uaeOffice.addressLine}</span>
              {m.header.uaeOffice.regParts.length ? (
                <span className="doc-uae-reg">{m.header.uaeOffice.regParts.join("     ")}</span>
              ) : null}
            </span>
          </div>
        ) : null}

        {/* One column for the details, then one per party — two on a
            quotation, three on a purchase order. Sized from the count, the
            same way the PDF does it. */}
        <section
          className="doc-parties"
          style={{
            /* The details column takes a larger share once there are three
               party boxes, so the document number stops wrapping mid-token —
               the same 1.15 ratio and tighter gap the PDF uses. */
            gridTemplateColumns:
              m.parties.length > 2
                ? `1.15fr ${m.parties.map(() => "1fr").join(" ")}`
                : `repeat(${1 + m.parties.length}, 1fr)`,
            gap: m.parties.length > 2 ? "4mm" : undefined,
          }}
        >
          <div>
            <div className="doc-block-title">{m.detailsHeading}</div>
            <Rows pairs={m.details} />
          </div>
          {m.parties.map((party) => (
            <div className="doc-party" key={party.heading}>
              <div className="doc-party-head">{party.heading}</div>
              <div className="doc-party-body">
                <div className="doc-party-name">{party.name}</div>
                {party.lines.map((line, i) => (
                  <div className="doc-party-line" key={i}>{line}</div>
                ))}
                <Rows pairs={party.rows} />
              </div>
            </div>
          ))}
        </section>

        {m.references.length ? (
          <section className="doc-refs" style={{ gridTemplateColumns: `repeat(${m.references.length}, 1fr)` }}>
            {m.references.map((cell) => (
              <div className="doc-ref" key={cell.label}>
                <div className="doc-ref-label">{cell.label.toUpperCase()}</div>
                <div className="doc-ref-value">{cell.value}</div>
              </div>
            ))}
          </section>
        ) : null}

        <table className="doc-items">
          <colgroup>
            {cols.map((c) => (
              <col key={c.key} style={{ width: `${(c.w / CONTENT_WIDTH_MM) * 100}%` }} />
            ))}
          </colgroup>
          <thead>
            <tr>{cols.map((c) => <th key={c.key}>{c.head}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={row.id ?? i}>
                {cols.map((c) => {
                  const value = c.get(row, i);
                  const cls = [
                    `a-${c.align}`,
                    c.mono ? "mono" : "",
                    c.bold ? "bold" : "",
                    c.muted ? "muted" : "",
                    c.key === "desc" ? "desc" : "",
                  ].filter(Boolean).join(" ");
                  if (c.key === "desc") {
                    /* Product name bold, specification beneath it lighter —
                       the same hierarchy the PDF draws. */
                    const { title, rest } = splitDescription(value);
                    return (
                      <td key={c.key} className={cls}>
                        <span style={{ fontWeight: 700, color: "#18202A" }}>{title}</span>
                        {rest ? (
                          <span style={{ display: "block", fontWeight: 400, color: "#64748B" }}>{rest}</span>
                        ) : null}
                      </td>
                    );
                  }
                  if (c.key === "brand") {
                    /* Resolved, not looked up: "Microsoft 365 E3" has to
                       find Microsoft, and "HPE" must not find HP. See
                       domain/documents/brandLogo.ts. */
                    const logo = brandLogoFor(value, brandLogos);
                    return (
                      <td key={c.key} className={cls}>
                        {logo ? <img className="doc-brand-logo" src={logo.src} alt={value} /> : value}
                      </td>
                    );
                  }
                  return <td key={c.key} className={cls}>{value}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>

        <section className="doc-money">
          <div className="doc-terms">
            {m.money.terms.length ? (
              <>
                <div className="doc-block-title">TERMS &amp; CONDITIONS</div>
                <ol>{m.money.terms.map((t, i) => <li key={i}>{t}</li>)}</ol>
              </>
            ) : m.money.bank && !m.money.bankBelow ? (
              <>
                <div className="doc-block-title">{m.money.bank.heading}</div>
                <Rows pairs={m.money.bank.rows} />
              </>
            ) : null}
          </div>

          <div className="doc-summary">
            <div className="doc-summary-head">SUMMARY</div>
            {m.money.rows.map((r) => (
              <div className="doc-sum-row" key={r.label}>
                <span>{r.label}</span>
                <span>{r.value}</span>
              </div>
            ))}
            {m.money.advance ? (
              <div className="doc-sum-row">
                <span>{m.money.advance.label}</span>
                <span>{m.money.advance.value}</span>
              </div>
            ) : null}
            <div className="doc-grand">
              <span>{m.money.grandLabel.toUpperCase()}</span>
              <span>{m.money.grandValue}</span>
            </div>
            {m.money.amountInWords ? (
              <div className="doc-words">
                <div className="doc-words-label">Amount in Words:</div>
                <div className="doc-words-value">{m.money.amountInWords}</div>
              </div>
            ) : null}
          </div>
        </section>

        {m.hsnSummary ? (
          <section className="doc-hsn">
            <div className="doc-block-title">HSN / SAC SUMMARY</div>
            <table className="doc-hsn-table">
              <thead>
                <tr>
                  {m.hsnSummary.columns.map((c, i) => (
                    <th key={c} className={i === 0 ? "a-left" : i === 2 ? "a-center" : "a-right"}>{c}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {m.hsnSummary.rows.map((row, ri) => (
                  <tr key={ri}>
                    {row.map((cell, ci) => (
                      <td key={ci} className={ci === 0 ? "a-left" : ci === 2 ? "a-center" : "a-right"}>{cell}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  {m.hsnSummary.totalRow.map((cell, ci) => (
                    <td key={ci} className={ci === 0 ? "a-left" : ci === 2 ? "a-center" : "a-right"}>{cell}</td>
                  ))}
                </tr>
              </tfoot>
            </table>
          </section>
        ) : null}

        {/* Below the totals only when the column is taken by the terms —
            the same one field the PDF reads, so the two cannot disagree
            about it again. */}
        {m.money.bankBelow && m.money.bank ? (
          <section className="doc-bank">
            <div className="doc-block-title">{m.money.bank.heading}</div>
            <Rows pairs={m.money.bank.rows} />
          </section>
        ) : null}

        {/* A proforma's terms and payment instructions. The PDF draws these
            in drawNoteBlocks; both read the same model.notes, so the
            preview cannot promise something the file does not carry. */}
        {m.notes.map((block, bi) => (
          <section className="doc-notes" key={block.heading || `note-${bi}`}>
            {block.heading ? <div className="doc-block-title">{block.heading}</div> : null}
            {block.numbered === false
              ? block.lines.map((line, i) => (
                <p className="doc-notes-aside" key={i}><Clause text={line} /></p>
              ))
              : <ol>{block.lines.map((line, i) => <li key={i}><Clause text={line} /></li>)}</ol>}
          </section>
        ))}

        {strips.length ? (
          <section className="doc-strips" style={{ gridTemplateColumns: `repeat(${strips.length}, 1fr)` }}>
            {strips.map((strip) => (
              <div className="doc-strip" key={strip.title}>
                <div className="doc-strip-title">{strip.title}</div>
                <div className="doc-slots">
                  {strip.slots.map((slot, i) => (
                    <Slot slot={slot} isCert={strip.key === "certifications"} key={slot.text || i} />
                  ))}
                </div>
              </div>
            ))}
          </section>
        ) : null}

        <section className="doc-signature">
          {m.signature.acceptance ? (
            <div className="doc-acceptance">
              <div className="doc-block-title">{m.signature.acceptance.heading.toUpperCase()}</div>
              {m.signature.acceptance.fields.map((f) => (
                <div className="doc-acceptance-field" key={f}>
                  <span>{f}:</span>
                  <span className="doc-acceptance-line" />
                </div>
              ))}
              <div className="doc-acceptance-seal">{m.signature.acceptance.sealLabel}</div>
            </div>
          ) : <div />}
          <div className="doc-for-company">
            <div className="doc-for-line">{m.signature.forLine}</div>
            {/* IN THE BAND, OVER THE RULE. A seal that floats clear of the
                signature looks pasted on; a real one is pressed over it. */}
            {m.signature.stamp ? (
              <img className="doc-stamp" src={m.signature.stamp.src} alt="" />
            ) : null}
            <div className="doc-sig-line" />
            <div className="doc-sig-name">{m.signature.signatoryName || "Authorised Signatory"}</div>
            {m.signature.signatoryName && m.signature.signatoryDesignation ? (
              <div className="doc-sig-designation">{m.signature.signatoryDesignation}</div>
            ) : null}
          </div>
        </section>

        {/* THE SAME ANNEXURE THE PDF PRINTS, from the same model. Shown
            here under a divider rather than as a true second sheet — the
            preview is one scrolling page — but with the same content and in
            the same order, so what is checked on screen is what the
            customer receives. */}
        {m.termsPage ? (
          <section className="doc-terms-page">
            <div className="doc-page-break" aria-hidden />
            <h2 className="doc-terms-title">{m.termsPage.title}</h2>
            {m.termsPage.issuer ? (
              <div className="doc-terms-issuer">{m.termsPage.issuer.toUpperCase()}</div>
            ) : null}
            <div className="doc-terms-sub">{m.termsPage.subtitle}</div>
            <ol className="doc-terms-clauses">
              {m.termsPage.clauses.map((clause, i) => <li key={i}><Clause text={clause} /></li>)}
            </ol>
            {m.termsPage.notes.map((note, i) => (
              <p className="doc-terms-note" key={i}><Clause text={note} /></p>
            ))}

            <div className="doc-accept">
              <div className="doc-block-title">{m.termsPage.acceptance.heading}</div>
              <p className="doc-accept-statement">{m.termsPage.acceptance.statement}</p>
              <div className="doc-accept-cols">
                {[m.termsPage.acceptance.customerName, m.termsPage.acceptance.companyName].map((party, i) => (
                  <div className="doc-accept-col" key={party + i}>
                    <div className="doc-accept-for">For and on behalf of</div>
                    <div className="doc-accept-party">{party}</div>
                    {/* OURS IS ALREADY STAMPED, theirs is not: this sheet
                        goes to the customer to sign and return, and the
                        "Company Seal" label under their column is asking
                        for their seal, not ours. */}
                    <div className="doc-accept-sign">
                      {i === 1 && m.signature.stamp
                        ? <img className="doc-stamp doc-stamp-accept" src={m.signature.stamp.src} alt="" />
                        : null}
                    </div>
                    <div className="doc-accept-role">Authorised Signatory</div>
                    {m.termsPage!.acceptance.fields.map((f) => (
                      <div className="doc-accept-field" key={f}><span>{f}:</span><i /></div>
                    ))}
                    {i === 0 ? <div className="doc-accept-seal">{m.termsPage!.acceptance.sealLabel}</div> : null}
                  </div>
                ))}
              </div>
              <p className="doc-accept-note">{m.termsPage.footNote}</p>
            </div>
          </section>
        ) : null}

        <hr className="doc-foot-rule" />
        <div className="doc-closing">
          <span>{m.footer.closing}</span>
          <span>Page 1</span>
        </div>
      </article>
    </div>
  );
}

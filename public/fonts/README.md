# noto-naskh-arabic.ttf

Noto Naskh Arabic, Regular — the Arabic on the quotation and invoice PDFs.

**Licence:** SIL Open Font License 1.1. Embedding it in a PDF is expressly
permitted, and the OFL requires no notice on the documents themselves.

**Why it is here and not in the bundle.** It is loaded only when a document
is actually set to print in Arabic, which is a small minority of them. As a
file in `public/` the browser fetches it on demand; as a base64 module it
would be parsed on every page load by everyone, for a feature most of them
never use.

**How it was made.** Built from the `@fontsource/noto-naskh-arabic` package
(v6.0.0), by subsetting its `arabic` and `latin` web fonts and merging them
into one TTF:

    arabic: U+0600–06FF, U+FB50–FDC7, U+FE70–FEFF
    latin:  U+0020–007E, plus the few typographic marks the documents use

**The Latin half is not decoration.** An Arabic line on these documents
regularly carries a number or a Latin word in it — an amount, a document
number, a brand. A font with only the Arabic glyphs draws those as nothing
at all: the line renders, the amount silently disappears, and the document
looks complete. That was observed, not guessed at.

Do not regenerate this by hand-picking glyphs from a different face. If it
needs rebuilding, rebuild it from the same package so the two halves still
share metrics.

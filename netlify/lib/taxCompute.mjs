/**
 * The document totals, server side.
 *
 * ── THIS FILE IS TWO THINGS ──────────────────────────────────────────
 *
 * In the repo it is a shim: it re-exports the real implementation in
 * src/domain/tax/compute.ts, which is what the tests and the browser run.
 *
 * In the deployed package it is REPLACED by that same module compiled to
 * JavaScript — infra/package-api.sh runs esbuild over it on the way into
 * the zip. So production runs the same arithmetic, built, rather than a
 * second hand-written copy of it.
 *
 * ── WHY NOT JUST IMPORT THE TYPESCRIPT ───────────────────────────────
 *
 * netlify/lib/websiteQuotes.mjs did exactly that, and it could not work:
 * the API package does not ship src/ at all, and Node cannot import a .ts
 * file at runtime even if it did. website-quotes-push failed on every run
 * for that reason — 179 out of 179 in three hours — and said so nowhere,
 * because the bridge's own error logging was broken too.
 *
 * ── AND WHY NOT HAND-PORT IT ─────────────────────────────────────────
 *
 * Because it is money. The apportionment of a document-wide discount, the
 * clamping, the remainder on the last line and the rounding are all load
 * bearing, and a second copy of them would disagree with the invoice
 * eventually. Compiling the one implementation cannot disagree with
 * itself.
 */
export * from "../../src/domain/tax/compute";

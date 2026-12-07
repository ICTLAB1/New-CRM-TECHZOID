/**
 * Draw the pictograms the quotation email's layout needs, as PNGs.
 *
 * ── WHY PNG AND NOT SVG ──────────────────────────────────────────────
 *
 * Outlook on Windows renders mail through Word, which does not draw SVG at
 * all, and Gmail strips inline SVG. An icon set that only works in Apple
 * Mail is not an icon set. So these are drawn as SVG here, rasterised once,
 * and committed as PNGs that every client can show.
 *
 * At twice their drawn size, so they stay sharp on a phone.
 *
 * ── WHAT MAY AND MAY NOT BE DRAWN HERE ───────────────────────────────
 *
 * GENERIC PICTOGRAMS ONLY — a cloud, a shield, a laptop, a tick. None of
 * these is anybody's trademark and none of them stands in for one.
 *
 * The partner and certification marks are NOT here and never will be: see
 * public/brand/README.md. Those are supplied by the companies that own
 * them, and a redrawn partner badge is a misrepresentation on every email
 * the company sends.
 *
 * Usage: node scripts/build-email-icons.mjs
 */

import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const OUT = join(import.meta.dirname, "..", "public", "brand", "icons");

const NAVY = "#17386f";
const ORANGE = "#f58220";

/* Each icon is drawn on a 48x48 grid with a 2px stroke, so the set looks
   like one family rather than twenty separate decisions. */
const S = (body, stroke = NAVY) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="48" height="48" fill="none"
        stroke="${stroke}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

const ICONS = {
  /* The masthead mark beside "Your Quotation is Ready". */
  "quote-ready": S(
    `<path d="M28 5H12a3 3 0 0 0-3 3v32a3 3 0 0 0 3 3h14"/>
     <path d="M28 5l9 9v9"/><path d="M28 5v9h9"/>
     <path d="M16 20h12M16 27h9"/>
     <circle cx="34" cy="34" r="9" fill="${ORANGE}" stroke="${ORANGE}"/>
     <path d="M30 34l3 3 5-6" stroke="#fff" stroke-width="2.6"/>`,
  ),

  /* The summary card's rows. */
  "row-doc": S(`<path d="M29 5H13a3 3 0 0 0-3 3v32a3 3 0 0 0 3 3h22a3 3 0 0 0 3-3V14z"/>
                <path d="M29 5v9h9"/><path d="M17 23h14M17 30h14M17 37h8"/>`),
  "row-date": S(`<rect x="7" y="10" width="34" height="31" rx="3"/>
                 <path d="M7 19h34M16 5v9M32 5v9"/>
                 <path d="M15 27h4M22 27h4M29 27h4M15 34h4M22 34h4"/>`),
  "row-valid": S(`<rect x="7" y="10" width="34" height="31" rx="3"/>
                  <path d="M7 19h34M16 5v9M32 5v9"/>
                  <path d="M17 29l5 5 10-10" stroke="${ORANGE}" stroke-width="3"/>`),
  "row-total": S(`<ellipse cx="24" cy="13" rx="15" ry="6" fill="${ORANGE}" stroke="${ORANGE}"/>
                  <path d="M9 13v10c0 3.3 6.7 6 15 6s15-2.7 15-6V13" fill="${ORANGE}" stroke="${ORANGE}"/>
                  <path d="M9 23v10c0 3.3 6.7 6 15 6s15-2.7 15-6V23" fill="${ORANGE}" stroke="${ORANGE}"/>
                  <path d="M9 13c0 3.3 6.7 6 15 6s15-2.7 15-6" stroke="#fff" stroke-width="1.6"/>
                  <path d="M9 23c0 3.3 6.7 6 15 6s15-2.7 15-6" stroke="#fff" stroke-width="1.6"/>`),

  /* "About TechZoid" — what the company does. */
  "about-licensing": S(`<circle cx="24" cy="24" r="17"/><circle cx="24" cy="24" r="10"/>
                        <circle cx="24" cy="24" r="3.5" fill="${ORANGE}" stroke="${ORANGE}"/>
                        <path d="M24 7V2M24 46v-5M7 24H2M46 24h-5"/>`),
  "about-cloud": S(`<path d="M34 38H14a9 9 0 0 1-1-17.9A13 13 0 0 1 37 22a8 8 0 0 1-3 16z"/>`),
  "about-security": S(`<path d="M24 5l15 6v12c0 10-6.4 17.6-15 20-8.6-2.4-15-10-15-20V11z"/>
                       <path d="M17 24l5 5 10-10" stroke="${ORANGE}" stroke-width="3"/>`),
  "about-managed": S(`<circle cx="17" cy="17" r="6"/><circle cx="33" cy="20" r="5"/>
                      <path d="M6 40c0-6 5-10 11-10s11 4 11 10"/>
                      <path d="M30 40c0-5 3.5-8 8-8s8 3 8 8" transform="translate(-4,0)"/>`),

  /* "Why work with us" — one orange tick, repeated. */
  "tick": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="48" height="48">
             <circle cx="24" cy="24" r="22" fill="${ORANGE}"/>
             <path d="M15 24.5l6.5 6.5L34 18" fill="none" stroke="#fff" stroke-width="4"
                   stroke-linecap="round" stroke-linejoin="round"/>
           </svg>`,

  /* "Our solutions portfolio". */
  "sol-workplace": S(`<rect x="6" y="9" width="36" height="24" rx="3"/><path d="M2 40h44"/>`),
  "sol-cloud": S(`<path d="M34 36H14a9 9 0 0 1-1-17.9A13 13 0 0 1 37 20a8 8 0 0 1-3 16z"/>
                  <path d="M24 28v12M19 35l5 5 5-5" stroke="${ORANGE}"/>`),
  "sol-security": S(`<path d="M24 5l15 6v12c0 10-6.4 17.6-15 20-8.6-2.4-15-10-15-20V11z"/>
                     <path d="M24 20v9" /><circle cx="24" cy="33" r="1.6" fill="${NAVY}"/>`),
  "sol-design": S(`<path d="M24 4l17 10v20L24 44 7 34V14z"/><path d="M7 14l17 10 17-10M24 24v20"/>`),
  "sol-creative": S(`<path d="M8 40l4-11L33 8a4.2 4.2 0 0 1 6 6L18 35z" stroke="${ORANGE}"/>
                     <path d="M30 11l7 7"/>`),
  "sol-network": S(`<rect x="6" y="8" width="36" height="12" rx="2.5"/>
                    <rect x="6" y="28" width="36" height="12" rx="2.5"/>
                    <path d="M13 14h.1M13 34h.1" stroke="${ORANGE}" stroke-width="4"/>
                    <path d="M22 14h13M22 34h13"/>`),
  "sol-managed": S(`<circle cx="24" cy="24" r="7"/>
                    <path d="M24 3v7M24 38v7M45 24h-7M10 24H3M38.8 9.2l-5 5M14.2 33.8l-5 5M38.8 38.8l-5-5M14.2 14.2l-5-5"/>`),

  /* The signature's contact line, and the footer band. */
  "c-phone": S(`<path d="M15 6l6 10-5 4a24 24 0 0 0 12 12l4-5 10 6-3 7c-1 2-3 3-5 2C21 39 9 27 4 14c-1-2 0-4 2-5z"/>`, ORANGE),
  "c-mail": S(`<rect x="4" y="10" width="40" height="28" rx="3"/><path d="M4 14l20 13 20-13"/>`, ORANGE),
  "c-web": S(`<circle cx="24" cy="24" r="19"/><path d="M5 24h38M24 5c5 6 7.5 12 7.5 19S29 37 24 43c-5-6-7.5-12-7.5-19S19 11 24 5z"/>`, ORANGE),
  "c-office": S(`<path d="M8 43V9a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v34M28 43V19h10a2 2 0 0 1 2 2v22M4 43h40"/>
                 <path d="M15 15h5M15 23h5M15 31h5M34 27h2M34 35h2"/>`, "#ffffff"),
  "c-pin": S(`<path d="M24 44s14-13 14-23A14 14 0 0 0 10 21c0 10 14 23 14 23z"/><circle cx="24" cy="21" r="5"/>`, "#ffffff"),
  "c-mail-white": S(`<rect x="4" y="10" width="40" height="28" rx="3"/><path d="M4 14l20 13 20-13"/>`, "#ffffff"),

  /* ── the second design ───────────────────────────────────────────── */

  /* "About TechZoid" — the mark beside the paragraph. */
  "about-building": S(`<path d="M9 43V8a2 2 0 0 1 2-2h15a2 2 0 0 1 2 2v35M28 43V20h9a2 2 0 0 1 2 2v21M5 43h38"/>
                       <path d="M15 14h6M15 22h6M15 30h6M33 27h2M33 35h2"/>`),

  /* The four tiles. */
  "tile-rocket": S(`<path d="M24 5c7 5 11 13 11 22l-4 7H17l-4-7c0-9 4-17 11-22z" stroke="${ORANGE}"/>
                    <circle cx="24" cy="20" r="4.5" stroke="${ORANGE}"/>
                    <path d="M17 34l-5 5 2 5 5-3M31 34l5 5-2 5-5-3" stroke="${ORANGE}"/>`),
  "tile-cloud": S(`<path d="M34 36H14a9 9 0 0 1-1-17.9A13 13 0 0 1 37 20a8 8 0 0 1-3 16z"/>`),
  "tile-shield": S(`<path d="M24 5l15 6v12c0 10-6.4 17.6-15 20-8.6-2.4-15-10-15-20V11z" stroke="${ORANGE}"/>
                    <path d="M17 24l5 5 10-10" stroke="${ORANGE}" stroke-width="3"/>`),
  "tile-gear": S(`<circle cx="24" cy="24" r="7"/>
                  <path d="M24 3v7M24 38v7M45 24h-7M10 24H3M38.8 9.2l-5 5M14.2 33.8l-5 5M38.8 38.8l-5-5M14.2 14.2l-5-5"/>`),

  /* "A Certified Company" — the medal sits on the navy chevron. */
  "cert-medal": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="48" height="48">
                   <circle cx="24" cy="24" r="21" fill="none" stroke="#fff" stroke-width="2.4"/>
                   <circle cx="24" cy="24" r="15" fill="none" stroke="#fff" stroke-width="1.6"/>
                   <path d="M16 24.5l5.5 5.5L33 18" fill="none" stroke="#fff" stroke-width="3.4"
                         stroke-linecap="round" stroke-linejoin="round"/>
                 </svg>`,
  /* One globe, used for each standard. The ISO name itself is set as text
     beside it: a standards body's own mark is not ours to draw. */
  "cert-globe": S(`<circle cx="24" cy="24" r="19"/><path d="M5 24h38"/>
                   <path d="M24 5c5 6 7.5 12 7.5 19S29 37 24 43c-5-6-7.5-12-7.5-19S19 11 24 5z"/>
                   <path d="M10 13c4 2.6 8.8 4 14 4s10-1.4 14-4M10 35c4-2.6 8.8-4 14-4s10 1.4 14 4"/>`),

  /* "Why choose TechZoid" — five, all in the accent. */
  "why-badge": S(`<circle cx="24" cy="18" r="12"/><path d="M17 28l-3 15 10-5 10 5-3-15"/>
                  <path d="M24 12l2.2 4.4 4.8.7-3.5 3.4.8 4.8-4.3-2.3-4.3 2.3.8-4.8-3.5-3.4 4.8-.7z"/>`, ORANGE),
  "why-shield": S(`<path d="M24 5l15 6v12c0 10-6.4 17.6-15 20-8.6-2.4-15-10-15-20V11z"/>
                   <path d="M17 24l5 5 10-10" stroke-width="3"/>`, ORANGE),
  "why-team": S(`<circle cx="17" cy="16" r="6"/><circle cx="33" cy="19" r="5"/>
                 <path d="M5 40c0-6.6 5.4-11 12-11s12 4.4 12 11M29 40c0-5 3.5-9 8.5-9s7.5 3.3 7.5 8"/>`, ORANGE),
  "why-handshake": S(`<path d="M4 20l8-6 8 5 8-5 8 6v10l-9 9-7-6-7 6-9-9z"/><path d="M20 19l8 5"/>`, ORANGE),
  "why-chart": S(`<path d="M6 42h36M12 42V28M22 42V20M32 42V26M42 42V12"/>
                  <path d="M10 22l10-10 9 7 11-13" stroke-width="2.6"/>`, ORANGE),

  /* The footer's offices. National flags, drawn to their published
     proportions — not anybody's trademark. */
  "flag-in": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 32" width="48" height="32">
                <rect width="48" height="10.67" fill="#ff9933"/>
                <rect y="10.67" width="48" height="10.67" fill="#ffffff"/>
                <rect y="21.33" width="48" height="10.67" fill="#138808"/>
                <circle cx="24" cy="16" r="4.2" fill="none" stroke="#000080" stroke-width="1.1"/>
                <circle cx="24" cy="16" r="1" fill="#000080"/>
                <rect x="0.5" y="0.5" width="47" height="31" fill="none" stroke="#d8dde6"/>
              </svg>`,
  "flag-ae": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 32" width="48" height="32">
                <rect x="12" width="36" height="10.67" fill="#00732f"/>
                <rect x="12" y="10.67" width="36" height="10.67" fill="#ffffff"/>
                <rect x="12" y="21.33" width="36" height="10.67" fill="#000000"/>
                <rect width="12" height="32" fill="#ff0000"/>
                <rect x="0.5" y="0.5" width="47" height="31" fill="none" stroke="#d8dde6"/>
              </svg>`,

  /* The angled tail on a section label. A triangle rather than a CSS
     transform, because Word draws neither a skew nor a clip-path — the
     ribbons would come out as plain rectangles in Outlook, which is most
     of the readers. */
  "tail-navy": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 48" width="16" height="48">
                  <path d="M0 0h2l14 24-14 24H0z" fill="${NAVY}"/></svg>`,
  "tail-orange": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 48" width="16" height="48">
                    <path d="M0 0h2l14 24-14 24H0z" fill="${ORANGE}"/></svg>`,
};

/* The tails are not square, so they get their own box. */
const SIZES = { "tail-navy": [16, 48], "tail-orange": [16, 48], "flag-in": [48, 32], "flag-ae": [48, 32] };

mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", args: ["--no-sandbox"] });
/* Twice the drawn size. Transparent, because these sit on four different
   backgrounds — white cards, the tinted panel and the navy footer band. */
const page = await browser.newPage({ viewport: { width: 96, height: 96 }, deviceScaleFactor: 2 });

for (const [name, svg] of Object.entries(ICONS)) {
  const file = join(OUT, `${name}.png`);
  const [w, h] = SIZES[name] ?? [48, 48];
  await page.setContent(
    `<body style="margin:0;background:transparent">
       <div style="width:${w}px;height:${h}px">${svg}</div>
     </body>`,
  );
  const shot = await page.locator("div").first().screenshot({ omitBackground: true });
  writeFileSync(file, shot);
  console.log(`${name}.png  ${(shot.length / 1024).toFixed(1)} KB`);
}

await browser.close();

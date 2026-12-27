/**
 * Cut the company's own logo into the sizes the app, the emails and the
 * documents ask for.
 *
 *   node scripts/build-company-logo.mjs
 *
 * Sources are the two files the company supplied, kept whole in
 * brand-assets/. Nothing here draws, traces or recolours any part of the
 * mark: it crops in empty space and it scales. If a variant is wanted
 * that cannot be had that way, it has to come from the company.
 *
 * THE CUT AT 478. The supplied artwork is a lockup — the wordmark, a band
 * of empty pixels, then the strapline between two rules. 478 is inside
 * that empty band, so the wordmark versions are the mark exactly as
 * drawn. See public/brand/README.md for why the strapline is dropped for
 * screen and email.
 *
 * TRIMMING NEEDS A THRESHOLD, and this is the part that already went
 * wrong once. The supplied PNGs carry a haze of alpha-1 and alpha-2 noise
 * right out to all four edges — invisible, but enough that any trim
 * looking for "not fully transparent" finds nothing to remove and returns
 * the frame whole. The first build of these assets did exactly that: every
 * file shipped with the full transparent margin baked in, so the mark
 * rendered smaller than its box and sat inset from the text beneath it.
 * It looked misaligned on the sign-in page because it was. A threshold of
 * 10 clears the haze and keeps the glow that belongs to the artwork.
 *
 * FULL COLOUR, NOT A PALETTE. The mark is a metallic bevel over
 * transparency. Quantising to 255 colours takes these files from 55 KB to
 * 13 KB and mottles the dark letters where the bevel should be smooth —
 * tried, rendered, rejected. Width is the lever for file size instead.
 */
import sharp from "sharp";
import { statSync } from "node:fs";

const LIGHT = "brand-assets/TechZoid_Logo_Light.png";
const DARK = "brand-assets/TechZoid_Logo_Dark.png";

/** Inside the empty band between the wordmark and the strapline. */
const WORDMARK_CUT = 478;

/** Clears the invisible alpha haze without eating the artwork's glow. */
const TRIM = 10;

/* The widest slot that shows the mark is the sign-in panel's 248px, so
   500 is twice it and sharp on a retina screen. It also leaves company-
   lockup.png at about 54 KB, inside the 60 KB the shell allows —
   brand.test.ts holds that line because this loads on every page, often
   on a phone on mobile data. Trimming the margin made these files BIGGER,
   not smaller: what came off was empty space, which costs almost nothing,
   and what is left is all detail. */
const SCREEN_W = 500;

/* Two passes through a buffer rather than one chain: sharp applies
   extract and trim in its own order within a single pipeline, which makes
   the second operate on coordinates the first has already moved. */
async function cut(src, { wordmarkOnly }) {
  const { width, height } = await sharp(src).metadata();
  const cropped = await sharp(src)
    .extract({ left: 0, top: 0, width, height: wordmarkOnly ? WORDMARK_CUT : height })
    .png()
    .toBuffer();
  return sharp(cropped).trim({ threshold: TRIM });
}

async function write(src, out, { wordmarkOnly = true, width = SCREEN_W } = {}) {
  const piece = await cut(src, { wordmarkOnly });
  const trimmed = await piece.png().toBuffer();
  await sharp(trimmed).resize({ width, fit: "inside" }).png({ compressionLevel: 9 }).toFile(out);
  const meta = await sharp(out).metadata();
  const kb = statSync(out).size / 1024;
  console.log(
    `${out.split("/").pop().padEnd(26)} ${String(meta.width).padStart(4)}x${String(meta.height).padEnd(4)} ${kb.toFixed(1).padStart(6)} KB`,
  );
  if (kb > 60) console.warn(`  ^ over 60 KB — the shell guard in brand.test.ts will refuse this`);
}

await write(DARK, "public/brand/company-lockup.png");  // the interface
await write(DARK, "public/brand/company-logo.png");    // the emails
await write(DARK, "public/brand/logo-dark.png");       // light grounds
await write(LIGHT, "public/brand/logo-white.png");     // dark grounds

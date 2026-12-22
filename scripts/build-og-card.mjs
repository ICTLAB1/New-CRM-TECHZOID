/**
 * The card a shared CRM link shows in WhatsApp, Outlook and LinkedIn.
 *
 *   node scripts/build-og-card.mjs
 *
 * NOTHING IS DRAWN HERE. The company's own lockup is placed on a plain
 * card at the size the scrapers want (1200x630). No logo is redrawn,
 * recoloured or approximated — see public/brand/README.md.
 */
import sharp from "sharp";

const W = 1200, H = 630;
const ACCENT = "#B4440D";

const lockup = await sharp("public/brand/company-lockup.png")
  .resize({ width: 760, withoutEnlargement: false })
  .toBuffer();
const { height: lh } = await sharp(lockup).metadata();

await sharp({
  create: { width: W, height: H, channels: 4, background: "#FFFFFF" },
})
  .composite([
    { input: lockup, left: Math.round((W - 760) / 2), top: Math.round((H - (lh ?? 0)) / 2) - 10 },
    /* A plain strip in the brand orange along the foot. Styling, not
       artwork: it carries no mark and says nothing. */
    {
      input: { create: { width: W, height: 12, channels: 4, background: ACCENT } },
      left: 0, top: H - 12,
    },
  ])
  .png()
  .toFile("public/brand/link-card.png");

console.log("public/brand/link-card.png written at 1200x630");

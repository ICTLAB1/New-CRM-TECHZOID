# Brand artwork for emails

Everything in this folder is served over https from the CRM's own site and
referenced by absolute URL from the emails it sends. Nothing here is ever
embedded as a `data:` URI: Gmail strips those outright, which is how an
uploaded logo can look fine in Settings and arrive as an empty box.

## The email signature strip

The band of partner and certification badges that sits at the foot of every
email the CRM sends.

### email-signature.png

Two rows. Top: Microsoft Solutions Partner, Adobe Certified Reseller,
Autodesk Authorized Reseller, Cisco Partner. Bottom: Sophos, SonicWall,
Hewlett Packard Enterprise, Corel, Seqrite.

1200x400, no transparency, about 53 KB. Shown at 600px, so it stays sharp on
a retina screen.

**Supplied whole, as one finished piece of artwork.** There was briefly a
script here that composed the strip out of separate logo files. It is gone,
and nothing should replace it: a layout assembled in this repository is a
layout nobody designed, and the company's designer produces this file.

### If you replace it

1. Put the new artwork here under the same name.
2. 1200px wide, **no transparency**, under about 200 KB — every email
   carries it. A supplied file is usually neither; this does all three:

   ```
   convert in.png -background white -alpha remove -alpha off \
           -resize 1200x -colors 256 -strip email-signature.png
   ```

   `-colors 256` is what brings it under the limit. Straight from the
   designer this file was 350 KB, which is most of the weight of an email;
   quantised it is 53 KB and the difference is not visible.
3. Nothing else to change.

## company-stamp.png

The company's round seal, over the signature band of every document that
carries one — and on our column of the acceptance annexure, never on the
customer's, whose "Company Seal" label is asking for theirs.

Supplied artwork. Its white ground was made transparent so it overprints
the signature rule as a real seal does, and it was quantised from 230 KB to
30 KB because it rides on every signed page.

**The copy the app actually draws is `src/assets/companyStamp.ts`**, as a
data URI with its pixel size. jsPDF builds the PDF in the browser and
cannot take a URL — it needs the bytes — and without the natural size a
square seal is drawn as an oval. This file is the source the bundled one is
made from. A company that uploads its own stamp in Settings overrides both.

## The quotation letterhead

`header-photo.png`, `logo-dark.png`, `logo-white.png`, `footer-curve.png`
and everything in `icons/`.

**The photographs and wordmarks were supplied; the words were not.** The
letterhead was briefly one flat image cropped out of the design, which
looked right and could not be edited — changing a line meant retouching
pixels and matching a font. Only the building, the two wordmarks and the
curve above the footer are pictures now. Every word in it is live text, so
it can be changed in `emailTemplate.ts`, and it is still there for the many
readers whose client blocks images.

`logo-white.png` has a genuinely transparent background. It has to: the
footer band is a gradient, so a logo cropped with its own navy behind it
shows as a lighter rectangle wherever the gradient has moved on.

`footer-curve.png` is cropped deep enough that the curve has resolved to
flat navy across its whole width, and that navy is forced to exactly the
band colour underneath it. Both matter: a shallower crop left the curve
still white at mid-width where the flat band began, which is a hard
horizontal line across the middle of the footer.

### icons/

Generic pictograms — a cloud, a shield, a laptop, a tick — drawn by
`scripts/build-email-icons.mjs` and rasterised, because Word draws no SVG
and Gmail strips it.

```
node scripts/build-email-icons.mjs
```

**No partner or certification mark is in here and none ever may be.** Those
are supplied by the companies that own them; see the rule at the end of
this file.

## google-review.png

The "Leave us a Google review" badge, at the top of the review invitation
at the foot of customer emails. 279x128, no transparency, about 6 KB, shown
at 170px.

**Trimmed, and not enlarged.** As supplied it was a 300x300 square with the
artwork floating in the middle of it, which at any sensible width made the
badge itself tiny. Trimmed to its own edges it fills the space. Resizing it
*up* to look sharper only blurred it and took the file from 6 KB to 50 KB.

**Its alt text is the stars — `★★★★★`.** Outlook blocks pictures by
default. The stars in this strip were text for exactly that reason, so
replacing them with a picture without carrying them into `alt` would have
handed a large share of readers an empty box where the eye-catching part of
the invitation used to be.

The strip falls back to text stars whenever there is no absolute https
address to serve this from. A relative `src` in an email resolves against
nothing.

## To turn it off

Set `signatureImage` to an empty string on the company settings row, or
`SIGNATURE_IMAGE_PATH = ""` in `src/domain/integrations/emailIdentity.ts`.
A company can also point at its own image there instead.

`emailIdentity.test.ts` refuses to let that constant name a file that is not
in `public/`. That guard exists because the opposite once shipped: the code
named this file before anybody had put it here, and every email went out
with a broken-image icon and its alt text spilling out underneath.

## The artwork is supplied, never drawn here

The strip carries other companies' trademarks — Microsoft, Adobe, Autodesk,
Zoho, HP, Dell, Lenovo, Cisco — and the marks of certification bodies. Those
are reproduced from the files those companies supply to their partners.

**Never generate, redraw or approximate them.** A redrawn partner badge is a
misrepresentation on every email the company sends, and a company that has
not been granted a partnership must not appear to claim one.

### When a supplied mark is itself wrong

`doc-partners.png` shipped spelling HPE's own name "Hewlett Packard
**Enterpriss**", on every quotation PDF and every automatic email. The
misspelling sat inside HPE's logo lockup, not in a caption this strip adds,
so setting it right by hand would have meant typesetting a trademark
wordmark — the thing the rule above forbids.

It was fixed without drawing a glyph: `email-signature.png` carries the same
supplied lockup spelled correctly, so that lockup was cut out of it and
composited into the same cell of `doc-partners.png`, scaled to the height the
old mark had. `src/assets/docBands.ts` was then recut from the PNG.

**If a supplied mark is wrong and no other file here holds a good copy of
it, do not repair it.** Ask for replacement artwork from that company's
partner portal, or drop the tile until it arrives.

### `doc-partners-row.png` is a CUT of `doc-partners.png`

One row of marks, for the foot of a quotation's first page. The full card
is 38mm and the GeM banner another 13mm, and a normal quotation has about
19mm left under its grand total — so the whole wall could only reach the
first page by pushing the total onto the second, which is not a trade
worth making. This is 13mm.

Every mark in it is the supplied artwork at its supplied size, pixel for
pixel: the card's top edge, its first row, and its own bottom edge, with
the two lower rows and the navy tab left out. Nothing is typeset, scaled
or redrawn, so the rule above is kept.

If the partner card is ever replaced, **recut this file from it** rather
than editing it — and mind where the cut lands. The first attempt sliced
the foot at y=174 and dragged the tail of Dell's "Partner" caption into
it, which showed up as a grey smudge under Microsoft. The card's own
bottom border is at y=184–186; y=176–183 is the side edges and nothing
else.

### `doc-footer-contact.png` is a CUT of `doc-footer.png`

The supplied footer opens with the wordmark and the company name. On page
one that printed them a second time a few centimetres under the masthead
that already carries them, and it was asked for in these words:
"repeating company logo here is not looking good". The letterhead says
whose document this is; the foot says how to reach them.

Three groups — India Office, UAE Office, and the web/mail/phone column —
are lifted whole from the supplied band, below the arc along its top
edge, and spread across the width the wordmark used to take. The two gold
rules between them are one divider slice from the same band, reused. The
arc itself is copied across untouched. Every glyph, flag and icon is the
supplied artwork at its supplied size, pixel for pixel: nothing is
typeset, scaled or redrawn, so the rule above is kept.

`doc-footer.png` stays here as supplied. If the band is ever replaced,
**recut this file from the new one** rather than editing it, and recut
`src/assets/docBands.ts` from the result. Mind where the cut lands: the
arc occupies y=0–11 across the full width, and the vertical gold rules
are at x=277, 538 and 760. A cut that starts below y=12 keeps the arc
whole; one that starts above it leaves a stub of white in the navy.

## The alt text

`SIGNATURE_IMAGE_ALT` is what a reader sees when their mail client blocks
images, which in Outlook is the default. It is short on purpose — "TechZoid
Technologies — partner and certification badges". It used to be the whole
list of partnerships and certifications, which read as a run-on sentence
under a broken image.

It also claims nothing specific, which is the right shape for text the CRM
generates rather than text a person wrote and checked.


## company-logo.png

The TechZoid wordmark, for the top of every email. 500x72, transparent,
about 54 KB. Drawn at 150-178px, so it is about three times the size it is
shown at and stays sharp on a phone.

**The wordmark alone, not the full lockup.** The artwork as supplied has
"Connect, Communicate & Collaborate" set under the mark. The email header
already prints that strapline as text — and text is what a reader sees when
their client blocks pictures, which Outlook does by default. Printed whole,
the lockup would say it twice to everyone with pictures on and nobody with
them off. So the strapline was cropped away and the mark kept.

**Its alt text is empty on purpose.** The company's name is set in bold
directly beneath it, so an alt carrying the name printed it twice — once
wrapped over three lines inside the logo's own box, then again underneath.
An image whose content is already in the text next to it is decorative.

This is NOT `settings.company.logo`. That one is stored as a `data:` URI
for the PDF renderer, which embeds its own images, and must never be put in
an `<img src>` in an email.

## company-lockup.png

The wordmark, for the screen. 500x72, transparent, about 54 KB. Shown at
150-250px, so it is twice its drawn size and stays sharp on a retina
display.

**It was the full lockup until December 2026, and is now the wordmark.**
Not a change of mind — a change of artwork. In the logo supplied that
month the strapline is set very small against the mark, about a fifteenth
of the lockup's height. At the 150-250px these slots give it, that line
lands at three to five pixels: it does not read as words, it reads as a
smudge under the logo. It was rendered on the sign-in page and looked at
before this was decided.

**This one is for the SCREEN, company-logo.png is for the email.** They
are cut from the same artwork today and are still two files on purpose.
They have diverged before — the email crop existed because the letterhead
prints the strapline as text and the lockup would have said it twice —
and nothing says they will not again. brand.test.ts refuses to let one
point at the other.

**It sits on a white panel in the navigation rail.** The rail is
near-black and the mark is dark artwork with a blue-and-orange pinwheel, so
the rail gives it the ground it was drawn for. Inverting or recolouring it
to sit on the dark was the alternative and is not ours to do — a
recoloured mark is a company's identity redrawn by its own software.

**It is not `settings.company.logo`.** A company that uploads its own logo
overrides this everywhere; this is what shows when that has never been
filled in.

### If you replace it

1. Put the new artwork here under the same name.
   - PNG, about 640px wide, white ground, no transparency.
   - Under 60 KB — `src/app/brand.test.ts` fails above that, because this
     loads on first paint before anything else on the screen.
   - `convert in.png -fuzz 4% -trim +repage -background white -alpha remove
     -alpha off -resize 640x -strip -colors 64 out.png`
2. Nothing else to change. `.rail-logo` is height-led, so a mark of any
   proportion lands correctly without stretching.

`src/app/brand.test.ts` refuses to let `COMPANY_LOCKUP_PATH` name a file
that is not in `public/` — the same guard, and the same reason, as the
signature image above.

### The "TZ" monogram is not this company's mark

A set of design renders came in during the November 2026 redesign showing
a *different* lockup on the dark panels: a blue-and-orange **TZ**
monogram beside a white TECHZOID wordmark. Nothing here was changed to
match it, and it should not be reintroduced.

TechZoid has one logo — the wordmark with the pinwheel through the O and
"Connect, Communicate & Collaborate" under it — and that is what
`company-lockup.png` holds.

The app also used to draw its own: an orange tile reading "TZ" beside the
word TechZoid, in CSS, on the loading and session-error screens. That was
a letter mark this code invented. It is gone; those screens show the
lockup.

If a genuine reversed version of the real lockup is ever supplied, it
drops in beside this one and the white panel comes off
`.signin-aside-logo` and `.rail-brand`. Until then the white panel stays,
and nothing in this repository recolours the mark to produce one.

## microsoft-mark.png

Microsoft's four-square mark alone, for the "Sign in with Microsoft"
button on the front door. 96x96, white ground, about 3 KB.

**It is a crop of `vendor-microsoft.png`, not a drawing.** That file is
the mark and the word "Microsoft" together, as Microsoft supplies it: the
squares occupy the left 84px, the gap after them is white, and the
wordmark starts at 104px. Cropping in the gap takes the mark and nothing
else.

```
convert vendor-microsoft.png -crop 86x84+0+0 +repage -fuzz 4% -trim \
  +repage -resize 96x -strip microsoft-mark.png
```

**The wordmark is cut away on purpose.** The button sets "Sign in with
Microsoft" as its own label, so the whole file would print the word twice
— the same decision, for the same reason, as `company-logo.png` dropping
the strapline for the email header.

**It keeps its white ground, and the button gives it a white tile.** The
mark was drawn for white. Four flat colours straight onto burnt orange is
a recolouring of somebody else's mark, which is the thing this folder
exists to prevent.

The standing rule below applies to it in full: **never generate, redraw
or approximate it.** If Microsoft's artwork changes, replace
`vendor-microsoft.png` with the file they supply and re-run the crop.
`src/app/brand.test.ts` fails if `MICROSOFT_MARK_PATH` names a file that
is not here, and fails again if it is pointed back at the wordmark.

## signin-backdrop.jpg

The photograph behind the sign-in panel: a glass elevation at sunset.
320x992, about 50 KB. The only photograph in this folder, and the only
file here that is deliberately NOT a PNG — the same picture as a PNG is
roughly eight times the bytes for nothing visible.

**Cut from the company's own reference design**, the left-hand panel of
the second login concept. That is the only region of those renders wide
enough to take cleanly: everything else has the headline, the feature
tiles or the wave set over it.

**It is 320px wide and is scaled well past that**, which is why
`.signin-photo` carries `filter: blur(1.5px)` and a 1.05 scale, and why
`.signin-scrim` sits over it at 86% opacity on the left and 24% on the
right. Softness under a heavy scrim reads as depth of field; the same
picture sharp and unscrimmed reads as a low-resolution JPEG.

**If a full-size original arrives**, drop it in under the same name —
roughly 1600px wide, JPEG, under 120 KB (`src/app/brand.test.ts` fails
above that, and fails if the file is not a `.jpg`/`.jpeg`) — and the
blur can come off `.signin-photo`. Nothing else changes.

```
convert original.jpg -resize 1600x -strip -interlace Plane -quality 80 \
  signin-backdrop.jpg
```

**It is decorative**, rendered with an empty `alt` and `aria-hidden`. A
screen reader gains nothing from "photograph of a building", and the
panel's actual content is the words beside it.

## vendor-microsoft.png, vendor-autodesk.png, vendor-adobe.png

The three vendors' own marks, for the "What we supply" block in the company
profile email. Each 84px tall, white ground, drawn at 100-104px wide.

**Supplied by the company that holds those relationships.** Nothing here is
drawn, traced or reconstructed. If one of these files is removed, the block
prints its words without a logo rather than a broken image — and
`src/domain/integrations/productLines.test.ts` fails if the code names a
file that is not here.

**Flattened onto white**, for the same reason the signature strip was: the
Microsoft and Adobe files came with transparent backgrounds, and the
Autodesk one on a light grey card, which was lifted to white so it does not
print as a grey patch on a white email.

**They are also the brand logos on quotation lines.** Copies live in
`brand-assets/` as `Microsoft_Logo.png`, `Adobe_Logo.png` and
`Autodesk_Logo.png`, from where `scripts/build-brand-assets.mjs` embeds
them for the PDF. The copies are byte-identical; if one of these files is
replaced, copy it across and re-run that script, or the email and the
quotation show different artwork for the same company.

A line carries the MAKER'S OWN MARK, never a partner badge. "Microsoft
Solutions Partner" says what TechZoid is, which belongs on the letterhead;
beside a product row it makes a claim about a relationship in the one place
nobody is making one. Cisco is the exception and not by choice — the only
Cisco artwork supplied is the partner badge, so that is what its lines
draw. A plain Cisco mark, if one is ever supplied, replaces it.

A plain Cisco mark can also be installed WITHOUT replacing that file, by
uploading it under Settings -> Document -> "Brands supplied" with the label
`Cisco`. An upload whose label is exactly a brand we know replaces that
brand's artwork, so it wins over the badge on every Cisco line, in the
preview and in the PDF alike. That is the route to prefer: it needs no
commit and no deploy, and it is per company rather than for everyone.

## Corel resolves, but no Corel artwork is here

Do not go looking for `Corel_Logo.png`. There is none, and `corel` is
deliberately NOT in `BRAND_ALIASES` -- the test on that list insists every
brand in it has artwork committed for both the screen and the PDF, and
that guard is worth more than the convenience of one more row.

Corel's SPELLINGS live in `UPLOAD_ONLY_ALIASES` in
`src/domain/documents/brandLogo.ts` instead, and they draw nothing at all
until somebody uploads a Corel logo in Settings. The list is there because
"CorelDRAW" is one word: matching is whole words, so without it an
uploaded Corel logo would miss "CorelDRAW Graphics Suite" and most of the
other lines it was uploaded for. Either label works -- `Corel` or
`CorelDRAW` -- and both land on the same brand.

WinZip, WordPerfect, PaintShop Pro and Painter are Corel's to sell but
carry their own marks, so they are left out on purpose. Owned by is not
branded as.

## No ISO badge files

The three ISO certification marks were committed here and drawn at the foot
of the signature. They have been removed at the company's request: three
seals of different internal proportions under a 600px partner strip never
looked like part of the signature, and a certification is a claim that
reads better stated than drawn.

The signature now carries one line — "An ISO 9001:2015, ISO 27001 and
ISO/IEC 20000-1:2018 certified company" — built from CERTIFICATIONS in
`src/domain/integrations/emailIdentity.ts`. Text is searchable, selectable,
survives a client with pictures off, and needs no file kept in step with
anything.

The PDF still prints its own ISO marks from `src/assets/brandAssets.ts`.
That is unchanged.

## The logo itself

`brand-assets/TechZoid_Logo_Dark.png` and `TechZoid_Logo_Light.png` are the
artwork as the company supplied it in December 2026: 2000x669, transparent,
the wordmark over a strapline set between two rules. Dark is for light
grounds, light for dark ones.

Everything above is cut and scaled from those two files and nothing else.
The cut is at y=478, inside a band of empty pixels the artwork already has
between the wordmark and the strapline — so the wordmark versions are the
supplied mark with nothing added, removed or redrawn.

### If the logo changes again

Replace the two files in `brand-assets/` and run:

    node scripts/build-company-logo.mjs

Three things have already caught a mistake here and will again:

- **Full colour, not a palette.** The artwork is a metallic bevel over
  transparency. Quantising it to 255 colours mottles the dark letters
  visibly. Width is the lever for file size, not colour depth.
- **Trim with a threshold.** These PNGs carry alpha-1 noise out to every
  edge, so a trim looking for "not fully transparent" finds nothing to
  remove and hands back the whole frame. That shipped once: every file
  kept its transparent margin, the mark rendered smaller than its box and
  sat inset from the text beside it. It looked misaligned because it was.
- **Under 60 KB** for `company-lockup.png` — the shell loads it on every
  page, often on a phone on mobile data. `brand.test.ts` enforces it.
- **Look at it rendered**, at the size it is actually shown. The strapline
  problem above is invisible in the source file and obvious on the page.

Do not redraw, retrace or recolour any part of it. If a variant is needed
that cannot be cut from the supplied artwork, ask the company for it.

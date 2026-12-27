/**
 * The company's own logo, as the INTERFACE shows it.
 *
 * THE WORDMARK — and it used to be the full lockup, strapline and all,
 * because on screen nothing sets that text beside it and there was no
 * second copy to collide with. That reasoning still holds; the artwork
 * changed under it.
 *
 * In the logo supplied in December 2026 the strapline is set very small
 * against the wordmark, about a fifteenth of the lockup's height. The
 * places this appears are 150px to 250px wide, which puts that line at
 * three to five pixels: not words, a smudge. It was rendered on the
 * sign-in page and looked at before this was decided.
 *
 * It stays a SEPARATE FILE from public/brand/company-logo.png, which the
 * emails use, even though both are cut from the same artwork today. The
 * two have diverged before — the email one was cropped to keep the
 * strapline from printing twice beside the text copy in the letterhead —
 * and they are free to diverge again. brand.test.ts holds them apart.
 *
 * A COMPANY THAT UPLOADS ITS OWN STILL WINS. settings.company.logo
 * overrides this everywhere it is used; this is what shows when that has
 * never been filled in, which is the state every new workspace starts in
 * and the state this one was in.
 *
 * The guard in brand.test.ts refuses to let this name a file that is not
 * in public/ — the same guard SIGNATURE_IMAGE_PATH has, and for the same
 * reason: the code once named a file before anybody had put it there,
 * and every email went out with a broken-image icon.
 */
export const COMPANY_LOCKUP_PATH = "/brand/company-lockup.png";

/**
 * The same mark drawn light, for the dark surfaces.
 *
 * The navigation rail and the sign-in panel are near-black, and until now
 * they sat the dark mark on a white tile to give it the ground it was
 * drawn for. That tile reads as a sticker pasted onto the page rather
 * than as the company's own letterhead, which is what was reported.
 *
 * The supplied artwork comes in both weights, so the tile is no longer
 * the only option: on a dark surface the app now shows the light mark
 * directly, with nothing behind it. Nothing is inverted or recoloured
 * here — this is the company's own light artwork, used as drawn.
 *
 * A COMPANY THAT UPLOADED ITS OWN STILL GETS THE TILE. We have one file
 * from them and no way to know whether it is light or dark; dropping the
 * tile under a dark logo would hide it completely on the rail.
 */
export const COMPANY_LOGO_LIGHT_PATH = "/brand/logo-white.png";

/**
 * Microsoft's four-square mark, for the "Sign in with Microsoft" button.
 *
 * CROPPED FROM THE ARTWORK MICROSOFT SUPPLIES, not drawn here. It is the
 * left half of public/brand/vendor-microsoft.png — the same file the
 * company profile email prints — with the "Microsoft" wordmark cut away,
 * because the button sets that word in its own label and would otherwise
 * say it twice. public/brand/README.md carries the standing rule: another
 * company's mark is reproduced from the file they supply and is never
 * generated, redrawn or approximated.
 *
 * IT KEEPS ITS WHITE GROUND, which is why the button puts it in a white
 * tile rather than straight onto the orange. The mark was drawn for white
 * and four flat colours on burnt orange is not a thing to improvise.
 */
export const MICROSOFT_MARK_PATH = "/brand/microsoft-mark.png";

/**
 * The photograph behind the sign-in panel.
 *
 * CUT FROM THE COMPANY'S OWN REFERENCE DESIGN — the glass elevation at
 * sunset on the left-hand panel of the second login concept. It is the
 * only part of those renders wide enough to take cleanly: the rest of
 * that panel has the headline and the feature tiles set over it.
 *
 * IT IS 320px WIDE AND IS SCALED UP, which is why `.signin-photo` carries
 * a blur and why `.signin-scrim` sits over it at 86% opacity on the left.
 * Softness under a heavy scrim reads as depth of field; the same picture
 * sharp and unscrimmed would read as a low-resolution JPEG. If a
 * full-size original ever arrives it drops in here under the same name
 * and the blur can come off.
 *
 * DECORATIVE, so it is rendered with an empty alt and aria-hidden. A
 * screen reader has nothing to gain from "stock photograph of a
 * building", and the panel's actual content is the words beside it.
 */
export const SIGNIN_BACKDROP_PATH = "/brand/signin-backdrop.jpg";

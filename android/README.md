# The CRM as an Android app

The same application as the website. Not a port, not a cut-down version: one
React build, one offline store, one API. `src/data/offline.ts` already keeps
the last workspace on the device and already uploads what changed as a diff
when the signal comes back, so a quotation written on a phone in a customer's
car park is on the desktop by the time you are back at it — and the other way
round. That behaviour was not added for the app; the app inherited it.

## Getting a copy onto a phone

Every push to `claude/crm-redesign-preview` builds one, and you can also build
on demand: **Actions → build the Android app → Run workflow**. When it
finishes, the APK is at the bottom of the run page under **Artifacts**,
named after the commit it was built from.

On the handset, allow the app you are opening it with (Chrome, Files, Drive)
to install unknown apps — Android asks the first time — and open the file.

## Before sign-in will work: one setting in Entra

**The app cannot sign anybody in until this is done.** It fails at Microsoft
with `AADSTS50011: The redirect URI specified in the request does not match`.

In the Azure portal, in the `TechZoid CRM` app registration (client id
`10c2125e-5080-4019-be51-108b85a3a3bf`, in the techzoidtechnologies.com
directory):

1. **Authentication → Add a platform → Mobile and desktop applications**
2. Add this custom redirect URI, exactly:

   ```
   com.techzoidtechnologies.crm://auth
   ```

It must go under *Mobile and desktop applications*, not *Single-page
application*. The two are different kinds of client to Entra, and a custom
scheme registered in the wrong one is rejected.

Nothing else changes. The website's existing redirect stays exactly as it is,
and the two sign-ins live side by side.

### Why the app signs in differently from the website

Microsoft refuses to authenticate inside an embedded WebView — it shows "this
browser or app may not be secure" and stops — because an app that hosts the
login page can read the password out of it. So the app opens the real Chrome
instead, and Chrome comes back to the app through the link above.

What travels over that link is a one-time code, not a token, and the code is
useless on its own: the app proves it is the same client that started the
sign-in by producing a secret (the PKCE verifier) that Microsoft only ever saw
the SHA-256 of. The app ships no client secret, because an APK can be unzipped
by anyone.

The flow is in `src/data/nativeAuth.ts`, which is pure and tested — including
against RFC 7636's own published test vector, so the hashing is checked against
the standard rather than against itself.

## The application id is permanent

```
com.techzoidtechnologies.crm
```

Google Play identifies an app by this string for the rest of its life. After
the first upload it cannot be changed — a different id is a different app that
no existing installation will ever update to. It is also half of the redirect
URI above. **If it should be something else, now is the only cheap time to say
so.**

## Going to the Play Store later

The build here is a *debug* build: installable, but marked debuggable and
signed with the standard debug key that every machine in the world shares.
Play refuses debuggable uploads, and rightly — anyone with the handset and a
cable could attach a debugger to an app holding customer and pricing data.

A release build is the same workflow with `assembleRelease` and a signing key.
The key is the part nobody can do for you:

- Generate it once (`keytool -genkeypair -v -keystore techzoid.jks -keyalg RSA
  -keysize 4096 -validity 10000 -alias techzoid`).
- Put it in the company password manager. **Whoever holds this key can publish
  an update that every installed copy accepts, and it can never be rotated or
  revoked.** Losing it means the app can never be updated again.
- Add it to this repository as encrypted Actions secrets (the keystore
  base64-encoded, plus the two passwords and the alias).

`.gitignore` in this folder refuses `*.jks`, `*.keystore` and
`keystore.properties` so a key cannot be committed by accident. The Capacitor
template shipped those lines commented out; they were uncommented
deliberately.

## Working on it

```sh
npm run build:android     # web build with .env.android, copied into android/
cd android && ./gradlew assembleDebug
```

You need the Android SDK for the second command — Android Studio installs it.
Opening the `android/` folder in Android Studio and pressing Run does both.

Native configuration lives in `android/` and is committed. What is not
committed, and does not need to be: `android/app/src/main/assets/public`,
which is just a copy of `dist/` that `cap sync` refreshes on every build.

## Known, and not yet proven on a device

Everything above the native boundary is tested in CI. These are the parts that
only a real handset can settle, and they are listed rather than assumed:

- **Attachment upload.** Requests go through native Android HTTP rather than
  the WebView (see `capacitor.config.ts` — it keeps the API's same-origin-only
  posture instead of making it accept `https://localhost`). The native layer is
  particular about `Blob` request bodies, and `src/data/blobStore.ts` is the
  most likely thing to need adjusting.
- **The sign-in round trip.** The arithmetic is tested; Chrome handing the
  redirect back to the app is not something a unit test can show.
- **Token storage** is Android `SharedPreferences`: private to the app, but not
  encrypted. On a rooted handset it is readable. `EncryptedSharedPreferences`
  behind the hardware keystore is the upgrade if these phones start leaving the
  office.

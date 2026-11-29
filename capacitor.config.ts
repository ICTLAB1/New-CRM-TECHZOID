import type { CapacitorConfig } from "@capacitor/cli";

/**
 * The CRM as an Android application.
 *
 * WHAT THIS IS AND IS NOT. It is the same web application — the same React
 * components, the same offline store, the same sync — running inside a
 * native shell that Android installs, lists in the launcher and can be
 * given the camera and a notification tray. It is NOT a second
 * implementation: there is one codebase, so the phone cannot drift from the
 * desktop by being written twice. `src/data/offline.ts` already keeps the
 * last workspace in IndexedDB and already uploads what changed as a diff on
 * reconnect, so "both sync together" is inherited rather than built.
 *
 * THE APPLICATION ID IS PERMANENT. Google Play identifies an application by
 * this string for the rest of its life: it cannot be changed after the
 * first upload without publishing a different, unrelated app that no
 * existing installation will update to. It is also half of the Microsoft
 * sign-in redirect (see android/app/src/main/AndroidManifest.xml), so
 * changing it means re-registering the redirect in Entra. Chosen to match
 * the company's own Microsoft directory, techzoidtechnologies.com.
 */
const config: CapacitorConfig = {
  appId: "com.techzoidtechnologies.crm",
  appName: "TechZoid CRM",

  /* The built web app, exactly as the website ships it. `npm run build`
     writes here; `npx cap sync android` copies it into the APK. Nothing is
     built twice and nothing is built differently. */
  webDir: "dist",

  android: {
    /* Plain http:// to anywhere is refused. The app talks to one host over
       TLS and has no reason to accept anything less, and leaving this on is
       how a WebView quietly loads a tampered script on a café network. */
    allowMixedContent: false,
  },

  plugins: {
    /**
     * EVERY REQUEST GOES THROUGH ANDROID, NOT THROUGH THE WEBVIEW.
     *
     * This is a security decision before it is a convenience one. The app's
     * pages are served from https://localhost inside the WebView, so a
     * normal browser fetch to crm.ttpldelhi.com is cross-origin and the API
     * would have to start sending Access-Control-Allow-Origin for it. The
     * API has never had CORS at all — it has only ever been same-origin —
     * and the origin it would have to trust, https://localhost, is one that
     * ANY application on the phone can present. Widening a production API
     * that serves customer and pricing data to that is the wrong trade for
     * saving a configuration flag.
     *
     * With this on, fetch is handled by native Android HTTP instead: there
     * is no browser origin, no preflight, and nothing to allow. The API
     * stays exactly as locked down as it is today.
     *
     * KNOWN COST, NOT YET MEASURED ON A DEVICE: the native layer does not
     * stream responses and is particular about Blob request bodies, so the
     * attachment upload path (src/data/blobStore.ts) is the one thing most
     * likely to need adjusting once this runs on real hardware. Flagged
     * rather than assumed working.
     */
    CapacitorHttp: { enabled: true },
  },
};

export default config;

import { Capacitor } from "@capacitor/core";

/**
 * Which of the two the code is running in.
 *
 * There is ONE application. The website and the Android app are the same
 * React build, the same offline store and the same API client; this tells
 * them apart only where the phone genuinely cannot do what a browser tab
 * does — signing in, principally, because Microsoft will not authenticate
 * inside an embedded WebView.
 *
 * Kept in a module of its own, importing nothing but Capacitor, so that
 * asking the question costs nothing and cannot drag the native plugins
 * into a branch that does not need them.
 */
export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    /* Capacitor missing or half-initialised: this is a browser. */
    return false;
  }
}

/** The platform name, for the rare message that should say which. */
export function platformName(): string {
  try {
    return Capacitor.getPlatform();
  } catch {
    return "web";
  }
}

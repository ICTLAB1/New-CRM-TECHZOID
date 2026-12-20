import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { IS_SAAS } from "../domain/edition";
import { getWorkspace } from "../saas/workspace";

/**
 * The Supabase client, created on first use rather than on import.
 *
 * Creating it at module scope meant that merely importing anything in this
 * folder threw when the environment wasn't configured — which took the whole
 * preview build down, including the screens that never touch a database.
 * Nothing here connects until something actually asks for the client.
 *
 * The anon key is safe to ship: it has no power on its own. Every access
 * decision is made by the Row Level Security policies in supabase/.
 */

let client: SupabaseClient | null = null;

export const isSupabaseConfigured = (): boolean =>
  !!import.meta.env.VITE_SUPABASE_URL && !!import.meta.env.VITE_SUPABASE_ANON_KEY;

export function getSupabase(): SupabaseClient {
  if (client) return client;
  const url = import.meta.env.VITE_SUPABASE_URL;
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    throw new Error(
      "Supabase is not configured. Copy .env.example to .env and fill in " +
        "VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY from " +
        "Supabase Dashboard -> Project Settings -> API.",
    );
  }
  /* THE SUBSCRIPTION EDITION signs in against this app's own /api, which
     speaks the same protocol — so the URL may be given as a path ("/api")
     and is resolved against wherever the CRM is being served from. Each
     workspace keeps its session under its own key, so two companies used
     in one browser never hand each other a token. */
  const resolved = url.startsWith("/") && typeof window !== "undefined" ? `${window.location.origin}${url}` : url;
  client = IS_SAAS
    ? createClient(resolved, anonKey, { auth: { storageKey: `crm-auth-${getWorkspace() || "none"}` } })
    : createClient(resolved, anonKey);
  return client;
}

/** Drop the client so the next call builds one for the current workspace. */
export function forgetSupabase(): void {
  client = null;
}

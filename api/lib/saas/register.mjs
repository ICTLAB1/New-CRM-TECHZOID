import { isSaas } from "./context.mjs";
import { installEnvOverlay } from "./envOverlay.mjs";
import { tenantApp } from "./tenantApp.mjs";
import { handlePlatform, handleWorkspace } from "./platform.mjs";
import { handleSupport } from "./support.mjs";
import { handleSignup } from "./signup.mjs";

/**
 * The one decision the entry point makes: which `app` the CRM's own routes
 * are registered on.
 *
 * Single-company (TechZoid's own CRM): the real app, exactly as before —
 * SAAS_MODE unset changes nothing at all.
 *
 * Multi-customer: every CRM route and timer is wrapped so it runs for one
 * customer, and two routes are added: /api/platform/* for your console and
 * /api/workspace for the customer's subscription banner.
 */
export function appFor(app) {
  if (!isSaas()) return app;
  installEnvOverlay();
  const wrapped = tenantApp(app);

  app.http("platform", {
    methods: ["POST"], authLevel: "anonymous", route: "platform/{action}",
    handler: (request, context) => handlePlatform(request, context),
  });
  /* Public self-service trial sign-up (no workspace yet), like the console. */
  app.http("signup", {
    methods: ["POST"], authLevel: "anonymous", route: "signup/{action}",
    handler: (request) => handleSignup(request),
  });
  wrapped.http("workspace", {
    methods: ["GET"], authLevel: "anonymous", route: "workspace",
    handler: (request) => handleWorkspace(request),
  });
  /* Help & support, from inside the customer's CRM. Allowed whatever the
     licence says — a customer whose CRM is locked most needs to ask. */
  wrapped.http("support", {
    methods: ["POST"], authLevel: "anonymous", route: "support/{action}",
    handler: (request) => handleSupport(request),
  });
  return wrapped;
}

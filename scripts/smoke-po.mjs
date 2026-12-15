/**
 * Open the demo build in a browser and walk the screens, watching the
 * console.
 *
 * A component that throws on mount shows up here and nowhere else: the
 * unit tests mock the data layer, so a wrong import, a hook called out
 * of order or a null that only appears in the real composition passes
 * every one of them and then breaks the page.
 *
 *   npx vite build --mode demo --outDir dist-demo && node scripts/smoke-po.mjs
 *
 * Exits non-zero if a step fails or the console carries an error, so it
 * can be run from CI as it stands.
 */
import { chromium } from "playwright";
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { join, extname } from "node:path";

const ROOT = new URL("../dist-demo/", import.meta.url).pathname;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".png": "image/png", ".svg": "image/svg+xml", ".json": "application/json", ".woff2": "font/woff2" };

const server = createServer((req, res) => {
  const path = (req.url || "/").split("?")[0];
  let file = join(ROOT, path === "/" ? "index.html" : path.slice(1));
  if (!existsSync(file) || !extname(file)) file = join(ROOT, "index.html");
  res.writeHead(200, { "Content-Type": TYPES[extname(file)] || "application/octet-stream" });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(4178, r));

/* The preinstalled browser where there is one, Playwright's own otherwise:
   this has to run on a laptop as well as in CI. */
const PREINSTALLED = "/opt/pw-browsers/chromium";
const browser = await chromium.launch({
  headless: true,
  args: ["--no-sandbox"],
  ...(existsSync(PREINSTALLED) ? { executablePath: PREINSTALLED } : {}),
});
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });

const problems = [];
page.on("console", (m) => { if (m.type() === "error") problems.push(`console: ${m.text()}`); });
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));

await page.goto("http://localhost:4178/", { waitUntil: "networkidle" });
await page.waitForTimeout(1500);

let failed = 0;
const step = async (what, fn) => {
  try { await fn(); console.log(`ok   ${what}`); }
  catch (e) { failed += 1; console.log(`FAIL ${what}: ${String(e).split("\n")[0]}`); }
};

await step("purchase orders screen", async () => {
  await page.getByRole("button", { name: /purchase order/i }).first().click({ timeout: 8000 });
  await page.waitForTimeout(900);
});
await step("open an existing purchase order", async () => {
  await page.getByText(/TZ\/PO\//).first().click({ timeout: 8000 });
  await page.waitForTimeout(2000);
});
await step("the approval strip is on it", async () => {
  await page.getByText(/approved by an Admin before it goes to the supplier|Authorised|Awaiting approval/i)
    .first().waitFor({ timeout: 6000 });
});
await page.screenshot({ path: "tmp/smoke-po-editor.png" });

await step("open a quotation", async () => {
  await page.keyboard.press("Escape");
  await page.waitForTimeout(600);
  await page.getByRole("button", { name: /^quotations?$/i }).first().click({ timeout: 8000 });
  await page.waitForTimeout(900);
  await page.getByText(/TZ\/QT\//).first().click({ timeout: 8000 });
  await page.waitForTimeout(2000);
});

await page.screenshot({ path: "tmp/smoke-po.png", fullPage: false });
console.log(problems.length ? `\n${problems.length} console problem(s):` : "\nno console errors");
for (const p of [...new Set(problems)].slice(0, 12)) console.log("  " + p);

await browser.close();
server.close();
process.exit(failed || problems.length ? 1 : 0);

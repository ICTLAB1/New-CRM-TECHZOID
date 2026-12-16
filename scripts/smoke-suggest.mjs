/**
 * Type a product name into a line and take the suggestion, in a browser.
 *
 * The unit tests mock the lookup. This drives the real composition: the
 * editor's own suggest function, the catalog as the demo build carries
 * it, and the line being filled in by the editor's state.
 *
 *   npx vite build --mode demo --outDir dist-demo && node scripts/smoke-suggest.mjs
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
await new Promise((r) => server.listen(4179, r));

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

await page.goto("http://localhost:4179/", { waitUntil: "networkidle" });
await page.waitForTimeout(1500);

let failed = 0;
const step = async (what, fn) => {
  try { await fn(); console.log(`ok   ${what}`); }
  catch (e) { failed += 1; console.log(`FAIL ${what}: ${String(e).split("\n")[0]}`); }
};

await step("open a quotation", async () => {
  await page.getByRole("button", { name: /^quotations?$/i }).first().click({ timeout: 8000 });
  await page.waitForTimeout(900);
  await page.getByText(/TZ\/QT\//).first().click({ timeout: 8000 });
  await page.waitForTimeout(2000);
});

await step("go to the items", async () => {
  await page.getByRole("tab", { name: /items/i }).first().click({ timeout: 8000 });
  await page.waitForTimeout(600);
});

/* Scoped to the first line, so that a list opened under some OTHER line
   cannot stand in for the one being typed into — which is exactly the
   mistake this script caught the first time it ran. */
const row = page.locator(".card", { hasText: "Item 1" }).first();
const desc = row.getByPlaceholder(/product or service description/i).first();

await step("a document's existing lines open no lists of their own", async () => {
  await page.waitForTimeout(1200);
  /* .suggest-pop, not role=option: every native <select> on the screen
     carries options of its own. */
  const open = await page.locator(".suggest-pop").count();
  if (open) throw new Error(`${open} suggestion list(s) showing before anything was typed`);
});

await step("typing offers matching products", async () => {
  /* The box is emptied first. A line that already carries a typed
     specification keeps it — that is the rule — so leaving the demo
     document's own text there would prove nothing about the filling. */
  await row.locator("textarea").first().fill("");
  await desc.click();
  await desc.fill("");
  await desc.type("acrob", { delay: 60 });
  await row.locator(".suggest-pop [role=option]").first().waitFor({ timeout: 6000 });
});

await page.screenshot({ path: "tmp/smoke-suggest-open.png" });

await step("taking one fills in the part number, the features and the rest of the line", async () => {
  await row.locator(".suggest-pop [role=option]").first().click();
  await page.waitForTimeout(500);
  const value = async (label) => row.locator(`label:has-text("${label}") input`).first().inputValue();
  const specs = await row.locator("textarea").first().inputValue();
  console.log(`     specs=${JSON.stringify(specs)}`);
  if (specs !== "1 Year · Annual · Subscription") {
    throw new Error(`the specification box was not filled from the product: ${JSON.stringify(specs)}`);
  }
  const sku = await value("Part / SKU");
  const brand = await value("Brand");
  const hsn = await value("HSN / SAC");
  const typed = await desc.inputValue();
  console.log(`     desc=${typed} sku=${sku} brand=${brand} hsn=${hsn}`);
  if (sku !== "65302526BA01A12") throw new Error(`part number not filled in: ${sku}`);
  if (brand !== "Adobe") throw new Error(`brand not filled in: ${brand}`);
  if (!/Acrobat/.test(typed)) throw new Error(`description not taken: ${typed}`);
});

await page.screenshot({ path: "tmp/smoke-suggest-filled.png" });

console.log(problems.length ? `\n${problems.length} console problem(s):` : "\nno console errors");
for (const p of [...new Set(problems)].slice(0, 12)) console.log("  " + p);

await browser.close();
server.close();
process.exit(failed || problems.length ? 1 : 0);

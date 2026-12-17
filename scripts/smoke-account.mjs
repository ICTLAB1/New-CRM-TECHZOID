/**
 * Open a customer's account in a browser and check the two halves that were
 * asked for: the statement of account, and the accountant's upload.
 *
 * The demo build has no server behind it, so there are no bills to list —
 * what this proves is that the panel renders in the real app, says the
 * honest thing when there is nothing to show, and that the upload opens.
 *
 *   npx vite build --mode demo --outDir dist-demo && node scripts/smoke-account.mjs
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
await new Promise((r) => server.listen(4181, r));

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

await page.goto("http://localhost:4181/", { waitUntil: "networkidle" });
await page.waitForTimeout(1500);

let failed = 0;
const step = async (what, fn) => {
  try { await fn(); console.log(`ok   ${what}`); }
  catch (e) { failed += 1; console.log(`FAIL ${what}: ${String(e).split("\n")[0]}`); }
};

await step("open a customer's account", async () => {
  await page.getByRole("button", { name: /^customers$/i }).first().click({ timeout: 8000 });
  await page.waitForTimeout(900);
  await page.locator("table tbody tr").first().click({ timeout: 8000 });
  await page.waitForTimeout(1200);
  await page.locator(".modal.wide .account-grid").first().waitFor({ timeout: 8000 });
});

await step("the panel is centred and wide", async () => {
  const box = await page.locator(".modal.wide").first().boundingBox();
  console.log(`     panel=${Math.round(box.width)}x${Math.round(box.height)} at x=${Math.round(box.x)}`);
  if (box.width < 900) throw new Error(`the panel is only ${Math.round(box.width)}px wide`);
  const gapLeft = box.x;
  const gapRight = 1440 - (box.x + box.width);
  if (Math.abs(gapLeft - gapRight) > 24) {
    throw new Error(`not centred: ${Math.round(gapLeft)}px left, ${Math.round(gapRight)}px right`);
  }
});

await step("the statement of account is on it", async () => {
  const heading = page.locator(".modal.wide").getByText("Statement of account", { exact: false }).first();
  await heading.waitFor({ timeout: 8000 });
  await heading.scrollIntoViewIfNeeded();
  /* No server behind the demo, so there are no bills — and the panel must
     say that rather than show an empty table. */
  const said = await page.locator(".modal.wide").getByText(/No invoice has been raised/i).count();
  const table = await page.locator(".modal.wide").getByText(/Particulars/).count();
  console.log(`     emptyMessage=${said} table=${table}`);
  if (!said && !table) throw new Error("the statement shows neither a table nor a reason it is empty");
});

await page.screenshot({ path: "tmp/smoke-account-statement.png", fullPage: false });

await step("the accountant can upload an invoice from here", async () => {
  const button = page.getByRole("button", { name: /upload an invoice/i }).first();
  await button.waitFor({ timeout: 8000 });
  await button.scrollIntoViewIfNeeded();
  await button.click();
  await page.waitForTimeout(700);
  await page.getByText(/Choose the invoice you have already raised/i).first().waitFor({ timeout: 8000 });
});

await page.screenshot({ path: "tmp/smoke-account-upload.png", fullPage: false });

console.log(problems.length ? `\n${problems.length} console problem(s):` : "\nno console errors");
for (const p of [...new Set(problems)].slice(0, 12)) console.log("  " + p);

await browser.close();
server.close();
process.exit(failed ? 1 : 0);

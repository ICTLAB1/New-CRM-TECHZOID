/**
 * Raise a quotation for the customer you have open, in the real app.
 *
 * What this proves: the button is offered on the customer row AND on the
 * open account, pressing it lands on the quotation editor, and the
 * quotation that opens is already addressed to that same company — which
 * is the whole point of the request.
 *
 *   npx vite build --mode demo --outDir dist-demo && node scripts/smoke-quote-from-customer.mjs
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
await new Promise((r) => server.listen(4183, r));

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

await page.goto("http://localhost:4183/", { waitUntil: "networkidle" });
await page.waitForTimeout(1500);

let failed = 0;
const step = async (what, fn) => {
  try { await fn(); console.log(`ok   ${what}`); }
  catch (e) { failed += 1; console.log(`FAIL ${what}: ${String(e).split("\n")[0]}`); }
};

let company = "";

await step("the customer row offers a quotation", async () => {
  await page.getByRole("button", { name: /^customers$/i }).first().click({ timeout: 8000 });
  await page.waitForTimeout(900);
  const row = page.locator("table tbody tr").first();
  /* The company name is the row's own open button, not the first cell —
     that one holds the tick box. */
  company = (await row.locator("button.row-open").first().innerText()).trim();
  if (!company) throw new Error("could not read the first customer's name");
  console.log(`     first customer = ${company}`);
  await row.getByRole("button", { name: /^quotation$/i }).waitFor({ timeout: 8000 });
});

await step("pressing it opens a quotation addressed to that customer", async () => {
  await page.locator("table tbody tr").first()
    .getByRole("button", { name: /^quotation$/i }).click({ timeout: 8000 });
  await page.waitForTimeout(1800);
  const body = await page.locator("body").innerText();
  const head = company.split(/\s+/).slice(0, 2).join(" ");
  if (!head.trim()) throw new Error("no company name to look for");
  if (!body.includes(head)) throw new Error(`the draft does not name ${head}`);
  console.log(`     the open draft names ${head}`);
});

await step("the open account offers one too", async () => {
  await page.getByRole("button", { name: /^customers$/i }).first().click({ timeout: 8000 });
  await page.waitForTimeout(900);
  await page.locator("table tbody tr").first().click({ timeout: 8000 });
  await page.waitForTimeout(1200);
  await page.locator(".modal.wide").first().waitFor({ timeout: 8000 });
  await page.getByRole("button", { name: /new quotation/i }).first().waitFor({ timeout: 8000 });
});

await step("and it closes the account on the way out", async () => {
  await page.getByRole("button", { name: /new quotation/i }).first().click({ timeout: 8000 });
  await page.waitForTimeout(1800);
  const open = await page.locator(".modal.wide .account-grid").count();
  if (open > 0) throw new Error("the customer sheet is still open behind the draft");
});

console.log(problems.length ? `\nconsole problems:\n  ${problems.join("\n  ")}` : "\nno console errors");
await browser.close();
server.close();
process.exit(failed ? 1 : 0);

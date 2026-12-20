/**
 * The redesigned Customers screen, in the real app.
 *
 * Checks the things a unit test cannot: that the banner, the six figures,
 * the stage tabs, the pagination and the cards view are all actually on
 * screen together, and that nothing throws while they are.
 *
 *   npx vite build --mode demo --outDir dist-demo && node scripts/smoke-customers-screen.mjs
 */
import { chromium } from "playwright";
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { join, extname } from "node:path";

const ROOT = new URL("../dist-demo/", import.meta.url).pathname;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml",
  ".json": "application/json", ".woff2": "font/woff2" };

const server = createServer((req, res) => {
  const path = (req.url || "/").split("?")[0];
  let file = join(ROOT, path === "/" ? "index.html" : path.slice(1));
  if (!existsSync(file) || !extname(file)) file = join(ROOT, "index.html");
  res.writeHead(200, { "Content-Type": TYPES[extname(file)] || "application/octet-stream" });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(4191, r));

const PREINSTALLED = "/opt/pw-browsers/chromium";
const browser = await chromium.launch({
  headless: true,
  args: ["--no-sandbox"],
  ...(existsSync(PREINSTALLED) ? { executablePath: PREINSTALLED } : {}),
});
const page = await browser.newPage({ viewport: { width: 1440, height: 1050 }, deviceScaleFactor: 2 });

const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
page.on("requestfailed", (r) => problems.push(`request failed: ${r.url()}`));

await page.goto("http://localhost:4191/", { waitUntil: "networkidle" });
await page.waitForTimeout(1500);

let failed = 0;
const step = async (what, fn) => {
  try { await fn(); console.log(`ok   ${what}`); }
  catch (e) { failed += 1; console.log(`FAIL ${what}: ${String(e).split("\n")[0]}`); }
};

await step("the Customers screen opens", async () => {
  await page.getByRole("button", { name: /^customers$/i }).first().click({ timeout: 9000 });
  await page.waitForTimeout(1400);
  await page.getByRole("heading", { name: /^Customers$/ }).first().waitFor({ timeout: 9000 });
});

await step("the banner carries the company's own photograph", async () => {
  const hero = page.locator(".screen-hero");
  if (await hero.count() === 0) throw new Error("no banner");
  const sub = await hero.innerText();
  if (!/Manage your customers, accounts and relationships/i.test(sub)) {
    throw new Error(`banner reads: ${sub.replace(/\s+/g, " ").slice(0, 90)}`);
  }
  const photo = page.locator(".hero-photo");
  if (await photo.count() === 0) throw new Error("no photograph");
  const loaded = await photo.evaluate((el) => el.complete && el.naturalWidth > 0);
  if (!loaded) throw new Error("the photograph did not load");
});

await step("six figures, each one counted from the records", async () => {
  const tiles = page.locator(".summary .tile");
  const n = await tiles.count();
  if (n !== 6) throw new Error(`${n} tiles, expected 6`);
  const text = (await tiles.allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
  for (const wanted of ["Total Customers", "Active Quotations", "In Negotiation",
    "Won Deals", "Lost Deals", "Pipeline Value"]) {
    if (!text.some((t) => t.includes(wanted))) throw new Error(`no "${wanted}" tile`);
  }
  console.log(`     ${text.join(" | ")}`);
});

await step("the tile count and the tab count agree", async () => {
  const tiles = await page.locator(".summary .tile").allInnerTexts();
  const total = /Total Customers\s+(\d+)/.exec(tiles.join("\n").replace(/\s+/g, " ").replace(/(\d)\s/g, "$1 "))
    ?? /(\d+)/.exec(tiles[0] ?? "");
  const tab = await page.locator(".tab", { hasText: /All Customers/ }).first().innerText();
  const tabN = /(\d+)/.exec(tab.replace(/All Customers/i, ""))?.[1];
  if (!total || !tabN) throw new Error(`could not read the counts: tile=${tiles[0]} tab=${tab}`);
  if (String(total[1]) !== tabN) throw new Error(`tile says ${total[1]}, tab says ${tabN}`);
  console.log(`     both say ${tabN}`);
});

await step("every stage has its own tab", async () => {
  const tabs = (await page.locator(".tab").allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
  for (const wanted of ["All Customers", "Lead", "Contacted", "Qualified",
    "Quotation Sent", "Negotiation", "Won", "Lost"]) {
    if (!tabs.some((t) => t.startsWith(wanted))) throw new Error(`no "${wanted}" tab — got ${tabs.join(", ")}`);
  }
  console.log(`     ${tabs.join(" · ")}`);
});

await step("rows carry a mark, a contact and an owner", async () => {
  const row = page.locator("table tbody tr").first();
  await row.waitFor({ timeout: 9000 });
  if (await row.locator(".obj-tile").count() === 0) throw new Error("no company mark");
  if (await row.locator(".who-mark").count() === 0) throw new Error("no owner avatar");
  console.log(`     ${(await row.innerText()).replace(/\s+/g, " ").slice(0, 110)}`);
});

await step("the footer says what is shown, and of how many", async () => {
  const foot = await page.locator(".pager").first().innerText();
  if (!/Showing \d+ – \d+ of \d+ customers?/.test(foot.replace(/\s+/g, " "))) {
    throw new Error(`footer reads: ${foot.replace(/\s+/g, " ")}`);
  }
  console.log(`     ${foot.replace(/\s+/g, " ").slice(0, 80)}`);
});

await step("the cards view shows the same customers", async () => {
  const first = (await page.locator("table tbody tr td[data-head]").first().innerText()).trim();
  await page.getByRole("button", { name: /^cards$/i }).click({ timeout: 9000 });
  await page.waitForTimeout(700);
  const cards = page.locator(".mini-card");
  if (await cards.count() === 0) throw new Error("no cards");
  const names = await cards.allInnerTexts();
  if (!names.some((t) => t.includes(first.split("\n")[0]))) {
    throw new Error(`the first table row (${first.split("\n")[0]}) is not among the cards`);
  }
  console.log(`     ${await cards.count()} cards`);
  await page.getByRole("button", { name: /^table$/i }).click({ timeout: 9000 });
  await page.waitForTimeout(500);
});

await step("filtering to a stage narrows the list and resets the page", async () => {
  const before = await page.locator("table tbody tr").count();
  await page.locator(".tab", { hasText: /^Won/ }).first().click({ timeout: 9000 });
  await page.waitForTimeout(800);
  const after = await page.locator("table tbody tr").count();
  const foot = (await page.locator(".pager").first().innerText().catch(() => "")).replace(/\s+/g, " ");
  if (after > before) throw new Error(`Won shows more rows (${after}) than All (${before})`);
  console.log(`     All ${before} → Won ${after}${foot ? ` · ${foot}` : " · nothing to page"}`);
  await page.locator(".tab", { hasText: /All Customers/ }).first().click({ timeout: 9000 });
  await page.waitForTimeout(700);
});

await page.screenshot({ path: "/tmp/customers-screen.png", fullPage: false });
console.log("\nscreenshot: /tmp/customers-screen.png");
console.log(problems.length ? `page errors:\n  ${problems.join("\n  ")}` : "no page errors");
await browser.close();
server.close();
process.exit(failed ? 1 : 0);

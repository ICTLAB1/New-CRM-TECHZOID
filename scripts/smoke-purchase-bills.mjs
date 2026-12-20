/**
 * Nothing is bought without a purchase order, and the vendor's invoice is
 * filed against it — in the real app.
 *
 *   npx vite build --mode demo --outDir dist-demo && node scripts/smoke-purchase-bills.mjs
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
await new Promise((r) => server.listen(4187, r));

const PREINSTALLED = "/opt/pw-browsers/chromium";
const browser = await chromium.launch({
  headless: true,
  args: ["--no-sandbox"],
  ...(existsSync(PREINSTALLED) ? { executablePath: PREINSTALLED } : {}),
});
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });

const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));

await page.goto("http://localhost:4187/", { waitUntil: "networkidle" });
await page.waitForTimeout(1500);

let failed = 0;
const step = async (what, fn) => {
  try { await fn(); console.log(`ok   ${what}`); }
  catch (e) { failed += 1; console.log(`FAIL ${what}: ${String(e).split("\n")[0]}`); }
};

await step("Vendor invoices is a screen you can reach", async () => {
  await page.getByRole("button", { name: /^vendor invoices$/i }).first().click({ timeout: 9000 });
  await page.waitForTimeout(1200);
  const heading = await page.getByText(/Every bill received, against the purchase order/i).count();
  if (heading === 0) throw new Error("the screen did not open");
});

await step("it says where a bill comes from, rather than offering to add one here", async () => {
  /* The rule made physical: there is no path on this screen that files a
     bill answering no order. */
  const body = await page.locator("main").innerText();
  if (!/uploaded from the purchase order they answer|deployed workspace/i.test(body)) {
    throw new Error(`unexpected empty state: ${body.slice(0, 160)}`);
  }
  const addHere = await page.getByRole("button", { name: /add (a )?(vendor )?invoice/i }).count();
  if (addHere > 0) throw new Error("the screen offers to add a bill with no purchase order");
});

await step("a purchase order offers to file the vendor's invoice", async () => {
  await page.getByRole("button", { name: /^purchase orders$/i }).first().click({ timeout: 9000 });
  await page.waitForTimeout(1300);
  const rows = await page.locator("table tbody tr").count();
  if (rows === 0) throw new Error("no purchase orders in the demo workspace");
  const button = page.getByRole("button", { name: /^vendor invoice$/i }).first();
  await button.waitFor({ timeout: 9000 });
  console.log(`     ${rows} order(s), the first offers Vendor invoice`);
});

await step("that dialog asks for the figures AND the file", async () => {
  await page.getByRole("button", { name: /^vendor invoice$/i }).first().click({ timeout: 9000 });
  await page.waitForTimeout(1100);
  const body = await page.locator(".modal, [role=dialog]").first().innerText();
  for (const wanted of ["Taxable value", "CGST", "SGST", "IGST", "Invoice total", "The invoice itself"]) {
    if (!body.includes(wanted)) throw new Error(`the dialog has no "${wanted}"`);
  }
  if (!/Against TZ\/PO|Against .*PO/i.test(body)) throw new Error("the dialog does not name the order");
  console.log("     figures, file and the order it is against");
});

console.log(problems.length ? `\npage errors:\n  ${problems.join("\n  ")}` : "\nno page errors");
await browser.close();
server.close();
process.exit(failed ? 1 : 0);

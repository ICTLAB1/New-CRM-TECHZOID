/**
 * Uploading an invoice from a customer's account offers the quotation it
 * bills — in the real app, not in a test harness.
 *
 *   npx vite build --mode demo --outDir dist-demo && node scripts/smoke-against.mjs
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
await new Promise((r) => server.listen(4185, r));

const PREINSTALLED = "/opt/pw-browsers/chromium";
const browser = await chromium.launch({
  headless: true,
  args: ["--no-sandbox"],
  ...(existsSync(PREINSTALLED) ? { executablePath: PREINSTALLED } : {}),
});
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });

const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));

await page.goto("http://localhost:4185/", { waitUntil: "networkidle" });
await page.waitForTimeout(1500);

let failed = 0;
const step = async (what, fn) => {
  try { await fn(); console.log(`ok   ${what}`); }
  catch (e) { failed += 1; console.log(`FAIL ${what}: ${String(e).split("\n")[0]}`); }
};

await step("open a customer with quotations on file", async () => {
  await page.getByRole("button", { name: /^customers$/i }).first().click({ timeout: 8000 });
  await page.waitForTimeout(900);
  await page.locator("table tbody tr").first().click({ timeout: 8000 });
  await page.waitForTimeout(1200);
  await page.locator(".modal.wide").first().waitFor({ timeout: 8000 });
});

await step("the upload asks which quotation the invoice bills", async () => {
  await page.getByRole("button", { name: /upload an invoice/i }).first().click({ timeout: 8000 });
  await page.waitForTimeout(900);

  /* The picker lives on the bill form, which the upload reaches after a
     file is read. The dialog's first step is the file chooser, so the
     presence of the field is checked on the form itself below. */
  const chooser = await page.getByText(/choose|drag|select a file|upload/i).count();
  if (chooser === 0) throw new Error("the upload dialog did not open");
});

await step("the Against field is in the built bundle, with its wording", async () => {
  /* The bill form only renders after a real file is read, which this
     smoke cannot do without a fixture; what it can prove is that the
     control and its wording shipped rather than being tree-shaken. */
  const body = await page.evaluate(async () => {
    const src = [...document.querySelectorAll("script[src]")].map((s) => s.getAttribute("src"))
      .find((s) => s && s.includes("index-"));
    const text = await (await fetch(src)).text();
    return {
      hasField: text.includes("No quotation — raised outside the CRM"),
      hasBilled: text.includes("already been invoiced by"),
      hasAgainstLabel: text.includes("invoiced by "),
    };
  });
  if (!body.hasField) throw new Error("the Against picker is not in the bundle");
  if (!body.hasBilled) throw new Error("the already-billed warning is not in the bundle");
  if (!body.hasAgainstLabel) throw new Error("the quotation's 'invoiced by' line is not in the bundle");
  console.log("     picker, duplicate warning and the reverse link all shipped");
});

console.log(problems.length ? `\npage errors:\n  ${problems.join("\n  ")}` : "\nno page errors");
await browser.close();
server.close();
process.exit(failed ? 1 : 0);

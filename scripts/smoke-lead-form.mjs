/**
 * The public registration form, as a customer sees it.
 *
 * It is the first page anybody sees of this company, and the only way to
 * judge it is to look at it. The demo build has no functions behind it, so
 * this server answers the one call the form makes — with the branding a
 * real workspace would return, including a rep name typed in capitals,
 * which is what the screenshot showed.
 *
 *   npx vite build --mode demo --outDir dist-demo && node scripts/smoke-lead-form.mjs
 */
import { chromium } from "playwright";
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { join, extname } from "node:path";

const ROOT = new URL("../dist-demo/", import.meta.url).pathname;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".png": "image/png", ".svg": "image/svg+xml", ".json": "application/json", ".woff2": "font/woff2" };

const BRANDING = {
  valid: true,
  repName: "ABHINAV",
  company: {
    name: "TechZoid Technologies Private Limited",
    logo: null,
    tagline: "Connect, Communicate & Collaborate",
    website: "www.techzoidtechnologies.com",
  },
  accentColor: "#EE6A24",
  customFields: [],
};

const server = createServer((req, res) => {
  const path = (req.url || "/").split("?")[0];
  if (path.endsWith("/submit-lead")) {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  if (path.endsWith("/public-lead-info")) {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(BRANDING));
    return;
  }
  let file = join(ROOT, path === "/" ? "index.html" : path.slice(1));
  if (!existsSync(file) || !extname(file)) file = join(ROOT, "index.html");
  res.writeHead(200, { "Content-Type": TYPES[extname(file)] || "application/octet-stream" });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(4182, r));

const PREINSTALLED = "/opt/pw-browsers/chromium";
const browser = await chromium.launch({
  headless: true,
  args: ["--no-sandbox"],
  ...(existsSync(PREINSTALLED) ? { executablePath: PREINSTALLED } : {}),
});

const problems = [];
let failed = 0;
const step = async (what, fn) => {
  try { await fn(); console.log(`ok   ${what}`); }
  catch (e) { failed += 1; console.log(`FAIL ${what}: ${String(e).split("\n")[0]}`); }
};

for (const [label, viewport] of [["desktop", { width: 1280, height: 1400 }], ["phone", { width: 390, height: 1600 }]]) {
  const page = await browser.newPage({ viewport });
  page.on("console", (m) => { if (m.type() === "error") problems.push(`console: ${m.text()}`); });
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));

  await page.goto("http://localhost:4182/r/K7QM2P", { waitUntil: "networkidle" });
  await page.waitForTimeout(1200);

  await step(`${label}: the form opens by saying who is asking and why`, async () => {
    await page.getByRole("heading", { name: /get your quotation right first time/i }).waitFor({ timeout: 8000 });
    const line = await page.locator(".lead-hero-line").first().textContent();
    console.log(`     ${line}`);
    if (/ABHINAV/.test(line)) throw new Error("the salesperson's name is still shouting");
    if (!/Abhinav/.test(line)) throw new Error(`the salesperson is not named: ${line}`);
  });

  await step(`${label}: the fields are numbered steps, not one wall`, async () => {
    const steps = await page.locator(".lead-step").count();
    const numbers = await page.locator(".lead-step-no").allTextContents();
    console.log(`     steps=${steps} numbered=${numbers.join(",")}`);
    if (steps < 4) throw new Error(`only ${steps} step(s)`);
    if (numbers.join(",") !== "1,2,3,4") throw new Error(`numbered ${numbers.join(",")}`);
  });

  await step(`${label}: nothing overflows the page sideways`, async () => {
    const over = await page.evaluate(() =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (over > 1) throw new Error(`${over}px of horizontal scroll`);
  });

  await page.screenshot({ path: `tmp/smoke-lead-${label}.png`, fullPage: true });

  await step(`${label}: filling the required fields and sending reaches a proper thank-you`, async () => {
    /* By the label, which is how a person finds the box — and which only
       works because every Field binds its label to its control. */
    const type = async (label, value) => {
      await page.getByLabel(new RegExp("^" + label)).first().fill(value);
    };
    await type("Company or organisation", "Trident Realty Pvt Ltd");
    await type("Your name", "Rajesh Kumar");
    await type("Email", "rajesh@trident.example");
    await type("Phone", "+91 98100 12345");
    await type("Billing address", "4th Floor, Tower B, Sector 44");
    await type("City", "Gurugram");
    await type("PIN code", "122003");

    const send = page.getByRole("button", { name: /Send my details/i });
    if (await send.isDisabled()) throw new Error("still disabled with every required field filled in");
    await send.click();
    await page.getByRole("heading", { name: /Thank you/i }).waitFor({ timeout: 8000 });
    const said = await page.locator(".lead-done p").first().textContent();
    console.log(`     ${said}`);
    if (!/Abhinav will prepare your quotation/.test(said)) {
      throw new Error(`the thank-you does not name the salesperson: ${said}`);
    }
  });

  await page.screenshot({ path: `tmp/smoke-lead-${label}-sent.png`, fullPage: true });
  await page.close();
}

console.log(problems.length ? `\n${problems.length} console problem(s):` : "\nno console errors");
for (const p of [...new Set(problems)].slice(0, 12)) console.log("  " + p);

await browser.close();
server.close();
process.exit(failed ? 1 : 0);

/**
 * The Requirements screen still opens, with the comparison wired in.
 *
 *   npx vite build --mode demo --outDir dist-demo && node scripts/smoke-requirements.mjs
 *
 * WHAT THIS CAN AND CANNOT SHOW. The demo workspace has no backend, so
 * it has no requirements and no supplier answers — the matrix itself is
 * covered by the render tests, not here. What this catches is the thing
 * those cannot: the real screen, mounted inside the real workbench,
 * with the comparison and the raise handler wired to it, loading
 * without throwing.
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
await new Promise((r) => server.listen(4191, r));

const PREINSTALLED = "/opt/pw-browsers/chromium";
const browser = await chromium.launch({
  headless: true,
  args: ["--no-sandbox"],
  ...(existsSync(PREINSTALLED) ? { executablePath: PREINSTALLED } : {}),
});
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });

const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));

await page.goto("http://localhost:4191/", { waitUntil: "networkidle" });
await page.waitForTimeout(1500);

let failed = 0;
const step = async (what, fn) => {
  try {
    const out = await fn();
    console.log(`ok   ${what}${out ? ` — ${out}` : ""}`);
  } catch (e) {
    failed += 1;
    console.log(`FAIL ${what} — ${e.message}`);
  }
};

await step("Requirements opens", async () => {
  await page.getByRole("button", { name: /^Requirements$/ }).click();
  await page.waitForTimeout(800);
  const head = await page.locator("h1, .page-title").first().innerText();
  return head.trim();
});

await step("it offers a new requirement", async () => {
  const btn = page.getByRole("button", { name: /New requirement/ }).first();
  if (!(await btn.count())) throw new Error("no way to raise one");
  await btn.click();
  await page.waitForTimeout(600);
  return "editor opened";
});

await step("a draft shows no comparison, because there is nothing to compare", async () => {
  const body = await page.locator("body").innerText();
  if (body.includes("What the suppliers said")) throw new Error("the comparison showed on a draft");
  return "correctly absent";
});

await page.screenshot({ path: "/tmp/previews/15-requirements.png", fullPage: true });

console.log(problems.length ? problems.join("\n") : "no page errors");
await browser.close();
server.close();
process.exit(failed || problems.length ? 1 : 0);

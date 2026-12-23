import { chromium } from "playwright";
import { createServer } from "node:http";
import { readFile, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
const ROOT = new URL("../dist-demo/", import.meta.url).pathname;
const MIME={".html":"text/html",".js":"text/javascript",".css":"text/css",".png":"image/png",".svg":"image/svg+xml",".json":"application/json",".webmanifest":"application/manifest+json",".woff2":"font/woff2"};
const server=createServer(async(req,res)=>{const p0=(req.url??"/").split("?")[0];
 for(const p of [p0,join(p0,"index.html"),"/index.html"]){try{const b=await readFile(join(ROOT,p));
 res.writeHead(200,{"content-type":MIME[extname(p)]??"application/octet-stream"});res.end(b);return;}catch{}}
 res.writeHead(404).end();});
await new Promise(r=>server.listen(4400,r));

const browser=await chromium.launch({headless:true,args:["--no-sandbox"],executablePath:"/opt/pw-browsers/chromium"});
const page=await browser.newPage({viewport:{width:1600,height:1100}});

let bucket = [];
page.on("pageerror", e => bucket.push("PAGEERROR: " + String(e).slice(0,200)));
page.on("console", m => { if (m.type()==="error") bucket.push("CONSOLE: " + m.text().slice(0,200)); });

await page.goto("http://localhost:4400/",{waitUntil:"networkidle"});
await page.waitForTimeout(1500);

// Every item in the left nav.
const navNames = await page.locator("nav button, aside button").evaluateAll(
  els => els.map(e => (e.textContent||"").trim()).filter(t => t && t.length < 30)
);
const seen = new Set();
const names = navNames.filter(n => { if (seen.has(n)) return false; seen.add(n); return true; });

// Tells that mean something rendered wrong.
const TELLS = [
  [/\bNaN\b/, "NaN"],
  [/\bundefined\b/, "undefined"],
  [/\[object Object\]/, "[object Object]"],
  [/Invalid Date/, "Invalid Date"],
  [/\bnull\b/, "null"],
  [/₹\s*$/m, "empty currency"],
];

const report = [];
for (const name of names) {
  bucket = [];
  try {
    const btn = page.locator("nav button, aside button").filter({ hasText: new RegExp("^"+name.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")+"\\b") }).first();
    await btn.click({ timeout: 6000 });
  } catch (e) { report.push({ name, errors: ["COULD NOT CLICK"], tells: [], len: 0 }); continue; }
  await page.waitForTimeout(1400);
  const txt = await page.locator("main, body").first().innerText().catch(()=> "");
  const tells = TELLS.filter(([re]) => re.test(txt)).map(([,label]) => label);
  report.push({ name, errors: [...new Set(bucket)], tells, len: txt.length });
}
await writeFile("audit/report.json", JSON.stringify(report, null, 1));
for (const r of report) {
  const flag = r.errors.length || r.tells.length || r.len < 200 ? "**" : "  ";
  console.log(`${flag} ${r.name.padEnd(22)} len=${String(r.len).padStart(6)} tells=${r.tells.join(",")||"-"} ${r.errors.join(" | ")||""}`);
}
await browser.close(); server.close();

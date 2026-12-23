import { chromium } from "playwright";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
const ROOT = new URL("../dist-demo/", import.meta.url).pathname;
const MIME={".html":"text/html",".js":"text/javascript",".css":"text/css",".png":"image/png",".svg":"image/svg+xml",".json":"application/json",".webmanifest":"application/manifest+json",".map":"application/json"};
const server=createServer(async(req,res)=>{const p0=(req.url??"/").split("?")[0];
 for(const p of [p0,join(p0,"index.html"),"/index.html"]){try{const b=await readFile(join(ROOT,p));
 res.writeHead(200,{"content-type":MIME[extname(p)]??"application/octet-stream"});res.end(b);return;}catch{}}
 res.writeHead(404).end();});
await new Promise(r=>server.listen(4401,r));
const browser=await chromium.launch({headless:true,args:["--no-sandbox"],executablePath:"/opt/pw-browsers/chromium"});
const page=await browser.newPage({viewport:{width:1600,height:1100}});
page.on("pageerror", e => console.log("PAGEERROR:\n" + (e.stack||String(e)).slice(0,1500)));
page.on("console", async (m) => {
  if (m.type() !== "error") return;
  console.log("CONSOLE:", m.text().slice(0, 900));
  console.log("  AT:", JSON.stringify(m.location()));
});
await page.goto("http://localhost:4401/",{waitUntil:"networkidle"});
await page.waitForTimeout(1500);
await page.getByRole("button",{name:/^Mail$/}).first().click();
await page.waitForTimeout(2500);
console.log("SCREEN TEXT:", JSON.stringify((await page.locator("body").innerText()).slice(0,400)));
await page.screenshot({ path:"audit/mail-crash.png" });
await browser.close(); server.close();

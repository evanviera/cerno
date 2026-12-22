// The hardware check (src/selftest/hardware.ts) without the app's window, for
// a Mac whose screen is locked: the app gets no animation frames there, a
// headless browser does. Same player, same review copies, the same engine.
//   VITE_CERNO_SELFTEST=hardware-<name> npx vite build --outDir <dist>
//   node scripts/hardware-in-browser.mjs <folder the app has prepared> <dist> [webkit|chromium]

import { createReadStream, existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import * as playwright from "@playwright/test";

const [folder, dist, browser = "webkit"] = process.argv.slice(2);
const media = join(folder ?? "", "cerno-data/media");
if (!dist || !existsSync(media)) throw new Error("Usage: node scripts/hardware-in-browser.mjs <prepared folder> <dist> [webkit|chromium]");

const metas = readdirSync(media)
  .filter((id) => existsSync(join(media, id, "meta.json")))
  .map((id) => ({ id, ...JSON.parse(readFileSync(join(media, id, "meta.json"), "utf8")) }))
  .filter((m) => m.kind === "video");
const manifest = JSON.stringify({
  name: "Hardware",
  files: metas.map((m) => ({ path: m.source.path, size: m.source.size, mtime: m.source.mtime, local: true })),
  ids: Object.fromEntries(metas.map((m) => [m.source.path, m.id]))
});

const TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".mp4": "video/mp4",
  ".m4a": "audio/mp4",
  ".jpg": "image/jpeg"
};
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (path === "/demo/manifest.json") return res.writeHead(200, { "content-type": "application/json" }).end(manifest);
  const file = path.startsWith("/demo/media/") ? join(media, path.slice(12)) : join(dist, path === "/" ? "index.html" : path);
  if (!existsSync(file) || !statSync(file).isFile()) return res.writeHead(404).end();
  const size = statSync(file).size;
  const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? "");
  const from = range ? Number(range[1]) : 0;
  const to = Math.min(range?.[2] ? Number(range[2]) : size - 1, size - 1);
  const headers = { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "accept-ranges": "bytes", "content-length": to - from + 1 };
  if (range) headers["content-range"] = `bytes ${from}-${to}/${size}`;
  res.writeHead(range ? 206 : 200, headers);
  createReadStream(file, { start: from, end: to }).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));

const b = await playwright[browser].launch({ executablePath: (browser === "chromium" && process.env.PW_CHROMIUM) || undefined });
const page = await b.newPage({ viewport: { width: 1440, height: 868 } });
page.on("pageerror", (e) => console.error(e.message));
// Sound only starts on a real click; the app's own window has no such rule.
await page.exposeFunction("cernoPress", () => page.getByTestId("play").click());
await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.getByTestId("your-name").fill("Test");
await page.getByTestId("your-name").press("Enter");
await page.getByTestId("open-folder").click();
await page.waitForFunction(() => window.cernoSelftest, null, { timeout: 600_000 });
console.log(JSON.stringify(await page.evaluate(() => window.cernoSelftest)));
await b.close();
server.close();

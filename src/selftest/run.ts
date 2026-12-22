// A scrub benchmark in the real app, on a real folder: build with
// VITE_CERNO_SELFTEST=<label> (and VITE_CERNO_SELFTEST_LABELS=v69,v70 to pick
// versions). The app opens its last folder as usual; this goes through every
// shot and version, measures each cold (just opened) and warm (8 s later),
// and writes cerno-bench-<label>-<time>.json into the Forme pairing folder's
// files/. A label starting with "versions" checks how files are grouped instead
// (versions.ts), one starting with "hardware" playback, color and sound
// (hardware.ts). Never in a release build: main.tsx loads it only when the label is set.

import { getBackend } from "../ipc.js";
import { scrubBench } from "./bench.js";
import { listen, runHardware } from "./hardware.js";
import { runVersions } from "./versions.js";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function until(test: () => boolean, ms = 180_000) {
  const end = performance.now() + ms;
  while (!test()) {
    if (performance.now() > end) throw new Error("Timed out waiting for the app");
    await sleep(200);
  }
}

const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const ready = () => document.querySelector<HTMLElement>("[data-testid=frame-canvas]")?.dataset.ready === "yes";

export async function run(label: string) {
  const want = String(import.meta.env.VITE_CERNO_SELFTEST_LABELS ?? "")
    .split(",")
    .filter(Boolean);
  const out: Record<string, unknown> & { items: unknown[] } = { label, app: __APP_VERSION__, agent: navigator.userAgent, started: new Date().toISOString(), items: [] };
  if (label.startsWith("hardware")) listen();
  try {
    if (label.startsWith("versions")) {
      await runVersions(out);
      out.done = true;
      return;
    }
    await until(() => all("[data-testid=shot-list] .shot").length > 0);
    await sleep(3000);
    if (label.startsWith("hardware")) {
      await runHardware(out, until);
      out.done = true;
      return;
    }
    const shots = all("[data-testid=shot-list] .shot").length;
    for (let s = 0; s < shots; s += 1) {
      all("[data-testid=shot-list] .shot")[s]?.click();
      await sleep(800);
      const tabs = all("[data-testid=version]").length;
      for (let v = 0; v < tabs; v += 1) {
        const tab = all("[data-testid=version]")[v];
        const name = tab?.textContent?.trim() ?? "";
        if (!tab || (want.length && !want.includes(name))) continue;
        const t0 = performance.now();
        tab.click();
        await sleep(50);
        await until(ready, 120_000);
        const open = Math.round(performance.now() - t0);
        await sleep(300);
        const cold = await scrubBench();
        await sleep(8000);
        const warm = await scrubBench();
        out.items.push({ name, file: tab.title, open, cold, warm });
      }
    }
    out.done = true;
  } catch (e) {
    out.error = String(e);
  } finally {
    out.finished = new Date().toISOString();
    (window as unknown as { cernoSelftest?: unknown }).cernoSelftest = out;
    const backend = await getBackend();
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    await backend.writeInto("forme:files", `cerno-bench-${label}-${stamp}.json`, new TextEncoder().encode(JSON.stringify(out, null, 2)));
  }
}

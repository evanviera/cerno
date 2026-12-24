import { rangeSource } from "../player/bytes.js";
import type { Backend } from "../ipc";
import type { AppConfig, FileEntry } from "../types";
import { extraFiles, extraIds, mockPicked, mockChecks, mockCloud, mockMaker, tellApart } from "./mockScenario.js";

// The browser build's stand-in for the native side: the demo project in
// public/demo/ (made by scripts/make-demo-media.mjs) is the review folder,
// and everything the app writes goes to localStorage.

export const DEMO_ROOT = "/demo/Lamplight shots";
const KEY = "cerno:mock:";

interface Manifest {
  name: string;
  files: FileEntry[];
  ids: Record<string, string>;
  project?: unknown;
}

let manifest: Promise<Manifest> | null = null;
function demo(): Promise<Manifest> {
  manifest ??= fetch("/demo/manifest.json").then((r) => (r.ok ? r.json() : { name: "Demo", files: [], ids: {} }));
  return manifest;
}

const get = (k: string) => localStorage.getItem(KEY + k);
const set = (k: string, v: string) => localStorage.setItem(KEY + k, v);

function randomHex(n: number) {
  return [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function mockBackend(): Backend {
  const listeners = new Map<string, Set<(p: unknown) => void>>();
  const emit = (event: string, payload: unknown) => listeners.get(event)?.forEach((h) => h(payload));
  const maker = mockMaker(emit);
  const cloud = mockCloud(emit);
  window.addEventListener("storage", (e) => {
    if (e.key?.startsWith(`${KEY}file:`)) emit("folder-changed", e.key.slice(KEY.length + 5));
  });
  return {
    native: false,
    async deviceSecret() {
      let s = get("secret");
      if (!s) {
        s = randomHex(32);
        set("secret", s);
      }
      return s;
    },
    async loadConfig(): Promise<AppConfig> {
      const raw = get("config");
      return raw ? JSON.parse(raw) : { name: "", recent: [] };
    },
    async saveConfig(config) {
      set("config", JSON.stringify(config));
    },
    async pickFolder() {
      return DEMO_ROOT;
    },
    async scan() {
      return [...(await demo()).files, ...extraFiles()];
    },
    async mediaIds(_root, items) {
      const m = await demo();
      const extra = extraIds(m.ids);
      return items.map((i) => m.ids[i.paths[0]] ?? extra[i.paths[0]] ?? "");
    },
    async confirmIds(_root, items) {
      if (tellApart(items.map((i) => i.paths[0]))) window.setTimeout(() => emit("ids", null), 1200);
    },
    async downloadFiles(_root, paths) {
      for (const pct of [0, 1]) for (const h of listeners.get("download") ?? []) h({ path: paths[0], pct });
    },
    async copiesHere(_root, ids) {
      return cloud.where(ids);
    },
    async fetchCopies(_root, id) {
      return cloud.fetch(id);
    },
    async stopFetching() {
      cloud.stop();
    },
    async readText(root, rel) {
      const saved = get(`file:${root}:${rel}`);
      if (saved === null && rel === "cerno-data/project.json" && root === DEMO_ROOT) {
        const p = (await demo()).project;
        return p ? JSON.stringify(p) : null;
      }
      return saved;
    },
    async writeText(root, rel, text) {
      set(`file:${root}:${rel}`, text);
    },
    async appendLines(root, rel, lines) {
      const k = `file:${root}:${rel}`;
      set(k, (get(k) ?? "") + lines.map((l) => `${l}\n`).join(""));
    },
    async readNotes(root) {
      const out: { path: string; text: string }[] = [];
      const prefix = `${KEY}file:${root}:cerno-data/notes/`;
      for (let i = 0; i < localStorage.length; i += 1) {
        const k = localStorage.key(i)!;
        if (k.startsWith(prefix)) out.push({ path: k.slice(`${KEY}file:${root}:`.length), text: localStorage.getItem(k) ?? "" });
      }
      return out;
    },
    async makeProxies(_root, jobs) {
      // The demo's proxies are already made; the "pending" scenario's go through a pretend maker.
      maker.add(jobs.filter((j) => j.kind !== "scrub" && j.kind !== "color"));
    },
    async prioritize(_root, id) {
      return maker.prioritize(id);
    },
    async proxyQueue() {
      return maker.order();
    },
    async checkMedia(_root, items) {
      return mockChecks(items);
    },
    async proxyMetas(_root, ids) {
      const out: Record<string, string> = {};
      await Promise.all(
        ids.map(async (id) => {
          const r = await fetch(`/demo/media/${id}/meta.json`);
          if (r.ok) out[id] = await r.text();
        })
      );
      return out;
    },
    async readMedia(_root, id, file) {
      const r = await fetch(`/demo/media/${id}/${file}`);
      return r.ok ? r.arrayBuffer() : null;
    },
    mediaSource: (_root, id, file) => rangeSource(`/demo/media/${id}/${file}`),
    mediaUrl: (_root, id, file) => `/demo/media/${id}/${file}`,
    async watch() {},
    on(event, handler) {
      const set = listeners.get(event) ?? new Set();
      set.add(handler);
      listeners.set(event, set);
      return () => set.delete(handler);
    },
    async openOriginal() {},
    async saveAs(name, bytes) {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([bytes as BlobPart]));
      a.download = name;
      a.click();
      return true;
    },
    async writeInto(dir, name) {
      return `${dir}/${name}`;
    },
    async pickFiles() {
      return mockPicked.files;
    },
    async pickFolders() {
      return [mockPicked.folder()];
    },
    async readPicked(id, offset, length) {
      return mockPicked.read(id, offset, length);
    },
    async forgetPicked() {},
    async pairingCard(app) {
      return get(`pairing:${app}`);
    },
    async writePairingCard(text) {
      set("pairing:cerno", text);
    },
    async leaveNote(app, text) {
      set(`note:${app}:${Date.now()}`, text);
    },
    async openLink(url) {
      window.open(url, "_blank");
    },
    async takeLink() {
      // `?link=cerno://open/…` stands in for the system handing the app a link.
      return new URLSearchParams(location.search).get("link");
    },
    async notify(title, body) {
      // Tests read these; the browser build shows nothing.
      const w = window as unknown as { cernoNotified?: { title: string; body: string }[] };
      (w.cernoNotified ??= []).push({ title, body });
    },
    async fullscreen(on) {
      try {
        if (on && !document.fullscreenElement) await document.documentElement.requestFullscreen();
        if (!on && document.fullscreenElement) await document.exitFullscreen();
      } catch {
        // the browser said no (tests, iframes): the app still hides its panels
      }
    },
    onFullscreen(handler) {
      const on = () => handler(!!document.fullscreenElement);
      document.addEventListener("fullscreenchange", on);
      return () => document.removeEventListener("fullscreenchange", on);
    }
  };
}

import { rangeSource, type ByteSource } from "./player/bytes.js";
import type { FolderCheck, FolderProject } from "./lib/folders";
import type { Upgrade } from "./lib/reviewable";
import type { AppConfig, FileEntry, MediaCheck, MediaKind, PickedFile, ProxyProgress, QueuedJob } from "./types";
import { mockBackend } from "./lib/mockBackend.js";

export interface ProxyJob {
  id: string;
  /** "scrub": add a scrub copy to copies made without one (from the review copy). "wave": add a waveform. "color": check older copies' color, and make them again if it could be off. */
  kind: MediaKind | Upgrade;
  paths: string[];
  /** Frame rate for an image sequence (asked once; movies carry their own). */
  fps?: [number, number];
}

/** Where an item's review copies are. */
export type CopyState = "here" | "cloud" | "none";

export type BackendEvent = "folder-changed" | "proxy" | "queue" | "menu" | "open-link" | "download" | "copies" | "ids";

/** Everything the UI needs from the native side. The browser build (dev and
 *  e2e tests) swaps in a mock that serves the demo project from public/demo/. */
export interface Backend {
  native: boolean;
  /** This computer's signing key, hex. Made on first launch, never leaves the device. */
  deviceSecret(): Promise<string>;
  loadConfig(): Promise<AppConfig>;
  saveConfig(config: AppConfig): Promise<void>;
  pickFolder(): Promise<string | null>;
  /** Is this folder a Cerno project, or is one right above or below it? Writes nothing. */
  checkFolder(path: string): Promise<FolderCheck>;
  /** The project at each path, null where the folder isn't here. */
  recentProjects(paths: string[]): Promise<(FolderProject | null)[]>;
  /** Rename a project for everyone who shares its folder. */
  renameProject(path: string, name: string): Promise<FolderProject>;
  /** Show a project's folder in Finder or Explorer. */
  revealFolder(path: string): Promise<void>;
  /** Media files under a review folder (skips cerno-data and dot-folders). */
  scan(root: string): Promise<FileEntry[]>;
  /** Content ids, one per item (a file, or a sequence's frames). Never reads online-only files: "" for those. */
  mediaIds(root: string, items: { paths: string[] }[]): Promise<string[]>;
  /** Read these through in the background and compare them with what their copies were made from; "ids" follows if one is another file. */
  confirmIds(root: string, items: { paths: string[]; id: string }[], name: string): Promise<void>;
  /** Bring online-only files down to this computer (the person asked), reporting "download" events. */
  downloadFiles(root: string, paths: string[]): Promise<void>;
  /** Are these items' review copies on this disk, only in the cloud, or not made yet? */
  copiesHere(root: string, ids: string[]): Promise<CopyState[]>;
  /** Download one item's review copies for a live session ("copies" events say how far). False if a newer ask or stopFetching ended it. */
  fetchCopies(root: string, id: string): Promise<boolean>;
  stopFetching(): Promise<void>;
  readText(root: string, rel: string): Promise<string | null>;
  /** Only cerno-data/project.json (when it doesn't exist yet) and cerno-data/AGENTS.md. */
  writeText(root: string, rel: string, text: string): Promise<void>;
  /** Only this computer's own notes file, or a client-notes file it owns. */
  appendLines(root: string, rel: string, lines: string[]): Promise<void>;
  /** Every notes file: path and text. */
  readNotes(root: string): Promise<{ path: string; text: string }[]>;
  /** Make proxies for these, in the background; "proxy" events report progress. */
  makeProxies(root: string, jobs: ProxyJob[], name: string): Promise<void>;
  /** Move an item to the front of the line for review copies. False if it isn't in line. */
  prioritize(root: string, id: string): Promise<boolean>;
  /** The line for review copies, first first ("queue" events report changes). */
  proxyQueue(): Promise<QueuedJob[]>;
  /** Which of these local movies have a picture. Reads only their headers; never online-only files. */
  checkMedia(root: string, items: { id: string; path: string }[]): Promise<MediaCheck[]>;
  /** Which of these ids have proxies (meta.json present), and their meta text. */
  proxyMetas(root: string, ids: string[]): Promise<Record<string, string>>;
  /** A proxy file's bytes, or null if it isn't here (yet). */
  readMedia(root: string, id: string, file: string): Promise<ArrayBuffer | null>;
  /** A proxy file read in pieces (review copies of long cuts are gigabytes). Null if it isn't there. */
  mediaSource(root: string, id: string, file: string): Promise<ByteSource | null>;
  /** URL for an <img> of a proxy file (poster, strip, still). */
  mediaUrl(root: string, id: string, file: string): string;
  watch(root: string | null): Promise<void>;
  on(event: BackendEvent, handler: (payload: unknown) => void): () => void;
  /** Open the original in the system player (QuickTime on a Mac) for a pixel check. */
  openOriginal(root: string, path: string): Promise<void>;
  /** Save bytes where the person picks (exports). False if they cancelled. */
  saveAs(name: string, bytes: Uint8Array): Promise<boolean>;
  /** Write a new file into a folder (a frame for Locus). Returns its path. Never overwrites. */
  writeInto(dir: string, name: string, bytes: Uint8Array): Promise<string>;
  /** Files to send to a client, picked by the person from anywhere on this computer. */
  pickFiles(root: string | null): Promise<PickedFile[]>;
  /** Folders to send. Each reads as one zip. */
  pickFolders(root: string | null): Promise<PickedFile[]>;
  /** Bytes of a picked file. Fails if it changed since it was picked (its size or date). */
  readPicked(id: string, offset: number, length: number): Promise<Uint8Array>;
  /** Done with these: they can't be read any more. */
  forgetPicked(ids: string[]): Promise<void>;
  /** Forme pairing: another app's card on this computer. */
  pairingCard(app: string): Promise<string | null>;
  writePairingCard(text: string): Promise<void>;
  /** Leave a note for another Forme app (docs/forme-pairing.md). */
  leaveNote(app: string, text: string): Promise<void>;
  openLink(url: string): Promise<void>;
  /** The window full screen, or not. */
  fullscreen(on: boolean): Promise<void>;
  /** Told when the window goes in or out of full screen (also by the system's own controls). */
  onFullscreen(handler: (on: boolean) => void): () => void;
  /** The cerno:// link the app was started with, once. */
  takeLink(): Promise<string | null>;
  /** A system notification (someone @mentioned you). Asks for permission the first time. */
  notify(title: string, body: string): Promise<void>;
}

export type { ProxyProgress };

const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

function b64url(s: string): string {
  return btoa(unescape(encodeURIComponent(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function tauriBackend(): Promise<Backend> {
  const { invoke, convertFileSrc } = await import("@tauri-apps/api/core");
  const { listen } = await import("@tauri-apps/api/event");
  const names: Record<BackendEvent, string> = { "folder-changed": "folder:changed", proxy: "proxy:progress", queue: "proxy:queue", menu: "menu", "open-link": "open-link", download: "download:progress", copies: "copies:progress", ids: "ids:changed" };
  const url = (root: string, id: string, file: string) => convertFileSrc(`${b64url(root)}/${id}/${file}`, "cmedia");
  let notifyReady: Promise<boolean> | null = null;
  return {
    native: true,
    deviceSecret: () => invoke("device_secret"),
    loadConfig: () => invoke("load_config"),
    saveConfig: (config) => invoke("save_config", { config }),
    pickFolder: () => invoke("pick_folder"),
    checkFolder: (path) => invoke("check_folder", { path }),
    recentProjects: (paths) => invoke("recent_projects", { paths }),
    renameProject: (path, name) => invoke("rename_project", { path, name }),
    revealFolder: (path) => invoke("reveal_folder", { path }),
    scan: (root) => invoke("scan_folder", { root }),
    mediaIds: (root, items) => invoke("media_ids", { root, items: items.map((i) => i.paths) }),
    confirmIds: (root, items, name) => invoke("confirm_ids", { root, items: items.map(({ paths, id }) => ({ paths, id })), name }),
    downloadFiles: (root, paths) => invoke("download_files", { root, paths }),
    copiesHere: (root, ids) => invoke("copies_here", { root, ids }),
    fetchCopies: (root, id) => invoke("fetch_copies", { root, id }),
    stopFetching: () => invoke("stop_fetching"),
    readText: (root, rel) => invoke("read_text", { root, rel }),
    writeText: (root, rel, text) => invoke("write_text", { root, rel, text }),
    appendLines: (root, rel, lines) => invoke("append_lines", { root, rel, lines }),
    readNotes: (root) => invoke("read_notes", { root }),
    makeProxies: (root, jobs, name) => invoke("make_proxies", { root, jobs, name }),
    prioritize: (root, id) => invoke("prioritize_proxy", { root, id }),
    proxyQueue: () => invoke("proxy_queue"),
    checkMedia: (root, items) => invoke("check_media", { root, items }),
    proxyMetas: (root, ids) => invoke("proxy_metas", { root, ids }),
    async readMedia(root, id, file) {
      const res = await fetch(url(root, id, file));
      return res.ok ? res.arrayBuffer() : null;
    },
    mediaSource: (root, id, file) => rangeSource(url(root, id, file)),
    mediaUrl: url,
    watch: (root) => invoke("watch_folder", { root }),
    openOriginal: (root, path) => invoke("open_original", { root, path }),
    saveAs: (name, bytes) => invoke("save_as", bytes, { headers: { "x-name": encodeURIComponent(name) } }),
    writeInto: (dir, name, bytes) => invoke("write_into", bytes, { headers: { "x-dir": encodeURIComponent(dir), "x-name": encodeURIComponent(name) } }),
    pickFiles: (root) => invoke("pick_files", { root }),
    pickFolders: (root) => invoke("pick_folders", { root }),
    readPicked: async (id, offset, length) => new Uint8Array(await invoke<ArrayBuffer>("read_picked", { id, offset, length })),
    forgetPicked: (ids) => invoke("forget_picked", { ids }),
    pairingCard: (app) => invoke("pairing_card", { app }),
    writePairingCard: (text) => invoke("write_pairing_card", { text }),
    leaveNote: (app, text) => invoke("leave_note", { app, text }),
    openLink: (link) => invoke("open_link", { url: link }),
    async notify(title, body) {
      const n = await import("@tauri-apps/plugin-notification");
      notifyReady ??= (async () => (await n.isPermissionGranted()) || (await n.requestPermission()) === "granted")();
      if (await notifyReady) n.sendNotification({ title, body });
    },
    async fullscreen(on) {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      await getCurrentWindow().setFullscreen(on);
    },
    onFullscreen(handler) {
      let stop: (() => void) | null = null;
      let dead = false;
      void import("@tauri-apps/api/window").then(async ({ getCurrentWindow }) => {
        const w = getCurrentWindow();
        const u = await w.onResized(() => void w.isFullscreen().then(handler, () => {}));
        if (dead) u();
        else stop = u;
      });
      return () => {
        dead = true;
        stop?.();
      };
    },
    takeLink: () => invoke("take_link"),
    on(event, handler) {
      let stop: (() => void) | null = null;
      let dead = false;
      void listen<unknown>(names[event], (e) => handler(e.payload)).then((u) => (dead ? u() : (stop = u)));
      return () => {
        dead = true;
        stop?.();
      };
    }
  };
}

let backend: Promise<Backend> | null = null;

export function getBackend(): Promise<Backend> {
  backend ??= isTauri ? tauriBackend() : Promise.resolve(mockBackend());
  return backend;
}

import type { MediaItem, MediaKind, Shot } from "../types";
import { folderWords, isCode, readName, saysWhich, takeDate, tells, type NameInfo } from "./names.js";

// Which files are versions of one shot, and which are different things? Names
// decide first (lib/names), then folders, then running times:
//
// - Same name, another version, date or format: the same shot. Also in another
//   folder, when the name says which shot it is and the folders don't disagree
//   (ep101/sh010 and ep102/sh010 are two shots; 2026-12-18/ and 2026-12-21/ aren't).
// - Unknown words after the version ("v56_Harbor", "v70_Reel_01") are a
//   scene or reel of their own when another file has the same version, when they
//   name a reel, or when the lengths differ. Otherwise ("v004_brighter", about as
//   long as v003) they're a remark on that version.
// - The same file in several folders is listed once.
// - Not sure (no length known yet): kept apart, and offered as a `Maybe`.
//
// What people correct (state.fixes) always wins. Pure.

/** A file or sequence, before it's put in a shot. */
export interface Draft {
  kind: MediaKind;
  paths: string[];
  name: string;
  dir: string;
  stem: string;
  size: number;
  mtime: number;
  local: boolean;
}

/** Where someone put a file, or every file with a name ("name:" + trail). */
export interface Fix {
  /** Shot key. */
  shot: string;
  name: string;
  /** Who said so. */
  by: string;
  at: number;
}

export interface Fixes {
  groups: Map<string, Fix>;
  /** Version numbers people typed, by media id: "12", "12.2". */
  numbers: Map<string, string>;
}

export const NO_FIXES: Fixes = { groups: new Map(), numbers: new Map() };

/** Two shots that may be one: `b` looks like a version of `a`. */
export interface Maybe {
  a: string;
  b: string;
}

export interface Grouped {
  shots: Shot[];
  maybe: Maybe[];
}

export const trailKey = (trail: string) => `name:${trail}`;

interface Item {
  d: Draft;
  id: string;
  info: NameInfo;
  /** What tells its folder apart from others: "ep101", or the folder itself for names like "comp". */
  scope: string;
  secs?: number;
  copies: string[];
  /** Files named like this one: where later versions go. */
  trail: string;
  auto: string;
  /** Name shown when it's the shot's only kind of file. */
  title: string;
  part: string;
}

// ---- folders ----

/** Folder words that don't say what's inside is a different shot. */
const NEUTRAL = new Set(
  "delivery deliveries delivered dailies daily batch round rnd pkg package submission submissions sent to from client review reviews approved final finals wip version versions old archive archived previous latest new current export exports render renders output outputs outbox inbox for upload uploads movs mov mp4 h264 prores proxy proxies quicktime quicktimes qt media ref refs reference shots shot individual playblasts am pm mon tue wed thu fri sat sun monday tuesday wednesday thursday friday saturday sunday".split(
    " "
  )
);
/** Department folders: sh010/anim and sh010/comp hold two things, if the file name doesn't say so itself. */
const DEPARTMENT = new Set("comp anim layout blocking light fx efx cfx lookdev previs postvis matte dmp roto paint model rig".split(" "));

const VERSION_WORD = /^v(?:er(?:sion)?)?\d{1,4}[a-z]?$/;
const digitsOf = (w: string) => w.replace(/\D+/g, " ").trim();

/** Does the name already say this folder word? "040" and "sh0070" are both in "seq310_040_s0070". */
const saidIn = (key: string[], w: string) => key.some((k) => k === w || k.includes(w) || (/\d{2}/.test(w) && digitsOf(k) === digitsOf(w)));

/** "2026-12-18", "v003" and "to client" say nothing about what's inside; "ep101" and "sh020" do. */
const saysSomething = (folder: string) => folderWords(folder).some((w) => !NEUTRAL.has(w) && !VERSION_WORD.test(w) && !/^\d{1,2}$/.test(w));

function scopeOf(dir: string, info: NameInfo): string {
  const segments = dir.split("/").filter(Boolean);
  if (!saysWhich(info)) {
    // "comp", "Cut": the folder says which one, leaving out dates, versions and delivery folders.
    const kept = segments.filter(saysSomething);
    return kept.join("/").toLowerCase();
  }
  const telling = new Set<string>();
  const saysTask = info.key.some((w) => DEPARTMENT.has(w));
  for (const s of segments) {
    const ws = folderWords(s);
    ws.forEach((w, i) => {
      if (NEUTRAL.has(w) || VERSION_WORD.test(w) || /^\d{6,8}[a-z]?$/.test(w)) return;
      if (/^\d+$/.test(w) && NEUTRAL.has(ws[i - 1] ?? "")) return; // "batch 012"
      if (DEPARTMENT.has(w) ? !saysTask : tells(w) && !saidIn([...info.key, ...info.part], w)) telling.add(w);
    });
  }
  return [...telling].sort().join("+");
}

// ---- reading one file ----

const flat = (s: string) => s.toLowerCase().replace(/[\s._-]+/g, "_");

function readDraft(d: Draft): { d: Draft; info: NameInfo; dir: string } {
  let info = readName(d.stem);
  let dir = d.dir;
  if (!info.version.length) {
    // A version folder: shot/v003/comp.####.png, v002/sh010.mov
    const at = dir.lastIndexOf("/");
    const folder = dir.slice(at + 1);
    const parent = at < 0 ? "" : dir.slice(0, at);
    const f = readName(folder);
    const only = VERSION_WORD.test(flat(takeDate(folder).rest).replace(/^_+|_+$/g, ""));
    if (f.version.length && (only || d.kind === "sequence")) {
      const shot = only ? (parent.split("/").pop() ?? "") : f.base;
      const own = readName(d.stem);
      // "comp" in sh020/v004 is sh020's comp; "sh020_comp" already says so.
      const base = !shot || saysWhich(own) || flat(own.base).includes(flat(shot)) ? own.base : `${shot}_${own.base}`;
      info = { ...readName(base), version: f.version, digits: f.digits, letter: f.letter, date: own.date || f.date, status: own.status };
      dir = parent;
    }
  }
  return { d, info, dir };
}

const codesOf = (it: Item) => new Set([...it.info.key, ...it.info.part, ...(saysWhich(it.info) ? it.scope.split("+") : [])].filter((w) => w && isCode(w)));

/** The same bytes under two names are one thing, unless the names are two shots' (a slate used twice). */
function sameThing(a: Item, b: Item): boolean {
  const ca = codesOf(a);
  const cb = codesOf(b);
  const [small, big] = ca.size <= cb.size ? [ca, cb] : [cb, ca];
  return [...small].every((w) => big.has(w));
}

function dropCopies(items: Item[]): Item[] {
  const rank = (it: Item) => (it.info.version.length ? 0 : 8) + (saysWhich(it.info) ? 0 : 4) + (it.d.local ? 0 : 2) + (it.info.part.length ? 0 : 1);
  const order = [...items].sort((a, b) => rank(a) - rank(b) || a.d.mtime - b.d.mtime || a.d.paths[0].length - b.d.paths[0].length || (a.d.paths[0] < b.d.paths[0] ? -1 : 1));
  const byId = new Map<string, Item[]>();
  const byName = new Map<string, Item[]>();
  const out = new Set<Item>();
  for (const it of order) {
    const nameKey = `${flat(it.d.stem)}|${it.d.kind}|${it.d.size}|${it.d.paths.length}`;
    const hit = (it.id && byId.get(it.id)?.find((x) => sameThing(x, it))) || byName.get(nameKey)?.find((x) => (!x.id || !it.id) && x.scope === it.scope);
    if (hit) {
      hit.copies.push(it.d.paths[0]);
      if (!hit.id) hit.id = it.id;
      continue;
    }
    out.add(it);
    if (it.id) byId.set(it.id, [...(byId.get(it.id) ?? []), it]);
    byName.set(nameKey, [...(byName.get(nameKey) ?? []), it]);
  }
  return items.filter((it) => out.has(it));
}

// ---- telling versions from different things ----

/** Close enough in length to be versions of one thing. Shots get retimed; long cuts change by less. */
function near(a: number, b: number): boolean {
  const hi = Math.max(a, b);
  const lo = Math.min(a, b);
  return hi < 60 ? hi <= lo * 1.4 || hi - lo <= 2 : hi <= lo * 1.1;
}
const same = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.15, Math.max(a, b) * 0.002);

type Verdict = "same" | "different" | "unsure";

/** Is this line of files (one part) a remark on the shot's versions, or something else? */
function judge(line: Item[], pool: Item[], family: Item[]): Verdict {
  if (
    line.some((it) => it.info.part.some((w) => /\d{3}/.test(w) || /^(reel|part|pt|act|ep|episode|scene|sc|scn|seq|sq|shot|sh|day|chapter|ch|spot|trailer|teaser|option|opt|alt|take|tk)\d+$/.test(w)))
  )
    return "different";
  const others = family.filter((it) => !line.includes(it));
  const clash = line.some((it) => it.info.version.length && others.some((o) => o.info.version[0] === it.info.version[0]));
  let unsure = false;
  for (const it of line) {
    const v = it.info.version[0] ?? 0;
    const by = [...pool].sort((a, b) => Math.abs((a.info.version[0] ?? 0) - v) - Math.abs((b.info.version[0] ?? 0) - v))[0];
    if (!by) continue;
    if (it.d.kind === "image" && by.d.kind === "image") {
      if (clash) return "different";
      continue;
    }
    if (it.secs === undefined || by.secs === undefined) unsure = true;
    else if (!(clash ? same(it.secs, by.secs) : near(it.secs, by.secs))) return "different";
  }
  return unsure ? (clash ? "different" : "unsure") : "same";
}

const minVersion = (line: Item[]) => Math.min(...line.map((it) => it.info.version[0] ?? 0));

/** One name in one place: its versions, scenes, excerpts and dated files. */
function sortFamily(root: string, family: Item[], maybe: { a: Item; b: Item }[]): void {
  const lines = new Map<string, Item[]>();
  for (const it of family) {
    const k = it.info.part.join("_");
    lines.set(k, [...(lines.get(k) ?? []), it]);
    it.trail = k ? `${root}|${k}` : root;
    it.auto = it.trail;
    it.part = it.info.partText;
  }
  // The pool is the plain name's files, or the earliest line when there are none.
  const order = [...lines.entries()].sort(([a, x], [b, y]) => (a === "" ? -1 : b === "" ? 1 : minVersion(x) - minVersion(y)));
  const [seedKey, pool] = [order[0][0], [...order[0][1]]];
  const seed = pool[0];
  let joined = false;
  for (const [, line] of order.slice(1)) {
    const v = judge(line, pool, family);
    if (v === "unsure") maybe.push({ a: seed, b: line[0] });
    if (v !== "same") continue;
    joined = true;
    pool.push(...line);
    for (const it of line) it.auto = seed.auto;
  }
  // Several remarks and no plain name: the shot is just the name.
  if (joined || seedKey === "") for (const it of pool) it.part = "";

  for (const group of new Set(family.map((it) => it.auto)))
    splitDated(
      family.filter((it) => it.auto === group),
      maybe
    );
  for (const group of new Set(family.map((it) => it.auto))) splitExcerpts(family.filter((it) => it.auto === group));
}

/** No version numbers, only dates: "Trailer_0624", "Trailer_0628" are versions; two screen recordings aren't. */
function splitDated(shot: Item[], maybe: { a: Item; b: Item }[]): void {
  const alone = (it: Item) => {
    it.trail = `${it.auto}|${flat(it.d.stem)}`;
    it.auto = it.trail;
    it.title = it.d.stem.trim();
    it.part = "";
  };
  for (const it of shot) if (it.info.recording) alone(it);
  const rest = shot.filter((it) => !it.info.recording);
  if (rest.some((it) => it.info.version.length)) return;
  if (new Set(rest.map((it) => it.info.date)).size < 2) return;
  const byDate = [...rest].sort((a, b) => a.info.date.localeCompare(b.info.date));
  let prev = byDate[0];
  for (const it of byDate.slice(1)) {
    if (it.info.date === prev.info.date) continue;
    if (it.d.kind === "image" && prev.d.kind === "image") prev = it;
    else if (it.secs === undefined || prev.secs === undefined) {
      const day = it.info.date;
      for (const x of byDate.filter((y) => y.info.date === day)) alone(x);
      maybe.push({ a: prev, b: it });
    } else if (near(it.secs, prev.secs)) prev = it;
    else for (const x of byDate.filter((y) => y.info.date === it.info.date && y.auto === prev.auto)) alone(x);
  }
}

/** A one-minute clip isn't a version of a 97-minute cut, whatever it's called. */
function splitExcerpts(shot: Item[]): void {
  const timed = shot.filter((it) => it.secs !== undefined && it.d.kind !== "image").sort((a, b) => a.secs! - b.secs!);
  if (timed.length < 2) return;
  const clusters: Item[][] = [[timed[0]]];
  for (let i = 1; i < timed.length; i += 1) {
    const jump = timed[i].secs! >= timed[i - 1].secs! * 4 && timed[i].secs! - timed[i - 1].secs! >= 60;
    if (jump) clusters.push([]);
    clusters[clusters.length - 1].push(timed[i]);
  }
  if (clusters.length < 2) return;
  const main = clusters.reduce((a, b) => (b.length >= a.length ? b : a));
  for (const c of clusters) {
    if (c === main) continue;
    let head = c[0];
    for (const it of c) {
      if (!near(it.secs!, head.secs!)) head = it;
      const key = `${shot[0].auto}|clip|${flat(head.d.stem)}`;
      it.title = it.info.base;
      it.part = [it.info.partText, it.secs! < main[0].secs! ? "clip" : "long"].filter(Boolean).join(" ");
      it.trail = key;
    }
  }
  for (const c of clusters) if (c !== main) for (const it of c) it.auto = it.trail;
}

/** Names that differ by a word in front ("LMP_seq312_035" and "seq312_035") may be one shot. */
function prefixMaybes(families: Map<string, Item[]>, maybe: { a: Item; b: Item }[]): void {
  const byCodes = new Map<string, Item[][]>();
  for (const f of families.values()) {
    const codes = f[0].info.key.filter(isCode);
    if (!codes.length) continue;
    const k = codes.join("_");
    byCodes.set(k, [...(byCodes.get(k) ?? []), f]);
  }
  for (const group of byCodes.values()) {
    if (group.length < 2 || group.length > 6) continue;
    for (const x of group)
      for (const y of group) {
        const [long, short] = [x[0].info.key, y[0].info.key];
        if (long.length !== short.length + 1 || x[0].scope !== y[0].scope) continue;
        if (long.slice(1).join("_") !== short.join("_")) continue;
        const taken = new Set(x.map((it) => it.info.version[0]));
        if (y.some((it) => taken.has(it.info.version[0]))) continue;
        maybe.push(minVersion(x) <= minVersion(y) ? { a: x[0], b: y[0] } : { a: y[0], b: x[0] });
      }
  }
}

// ---- order and labels ----

function compareVersions(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const d = (a[i] ?? -1) - (b[i] ?? -1);
    if (d) return d;
  }
  return 0;
}

/** A date says something only when the numbered files don't all carry the same one. */
const looseDate = (it: Item, all: Item[]) => !!it.info.date && all.some((o) => o !== it && o.info.date !== it.info.date);

/** Numbered versions in order; files without a number go where their date puts them. */
function inOrder(items: Item[], version: (it: Item) => number[]): Item[] {
  const when = (a: Item, b: Item) => a.info.date.localeCompare(b.info.date) || a.d.mtime - b.d.mtime || (a.d.paths[0] < b.d.paths[0] ? -1 : 1);
  const numbered = items.filter((it) => version(it).length).sort((a, b) => compareVersions(version(a), version(b)) || when(a, b));
  const loose = items.filter((it) => !version(it).length).sort(when);
  const hasOne = numbered.some((it) => version(it)[0] <= 1);
  const out = [...numbered];
  for (const it of loose) {
    const plain = !it.info.status && !looseDate(it, items);
    if (plain && !hasOne) {
      // "sh010_comp" next to v002 and v003: the first one.
      let at = 0;
      while (at < out.length && !version(out[at]).length) at += 1;
      out.splice(at, 0, it);
      continue;
    }
    let at = out.length;
    while (at > 0 && (it.info.date && out[at - 1].info.date ? out[at - 1].info.date > it.info.date : out[at - 1].d.mtime > it.d.mtime)) at -= 1;
    out.splice(at, 0, it);
  }
  return out;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (d: string, year: boolean) => `${MONTHS[Number(d.slice(4, 6)) - 1]} ${Number(d.slice(6, 8))}${year ? ` ${d.slice(0, 4)}` : ""}`;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();

function labels(items: Item[], version: (it: Item) => number[], typed: (it: Item) => boolean): string[] {
  const digits = Math.max(1, ...items.filter((it) => !typed(it)).map((it) => it.info.digits));
  const years = new Set(items.map((it) => it.info.date.slice(0, 4)).filter(Boolean)).size > 1;
  const hasOne = items.some((it) => version(it)[0] === 1);
  const date = (it: Item) => (it.info.date ? day(it.info.date, years) : "");
  const out = items.map((it) => {
    const v = version(it);
    let l: string;
    if (v.length) {
      const letter = typed(it) ? "" : it.info.letter;
      l = `v${String(v[0]).padStart(typed(it) ? digits : it.info.digits || 1, "0")}${letter}${v
        .slice(letter ? 2 : 1)
        .map((n) => `.${n}`)
        .join("")}`;
    } else if (it.info.status) l = cap(it.info.status === "fnl" ? "final" : /^app?rv?d$/.test(it.info.status) ? "approved" : it.info.status);
    else if (looseDate(it, items)) l = date(it);
    else l = hasOne ? "No number" : "v1";
    return it.info.variant ? `${l} ${it.info.variant}` : l;
  });
  // Two files with the same label: say what differs, then count.
  const type = (it: Item) => (it.d.kind === "sequence" ? "frames" : (it.d.paths[0].split(".").pop() ?? "").toUpperCase());
  for (const differ of [(it: Item) => it.info.partText, type, date])
    for (const l of new Set(out)) {
      const at = out.flatMap((x, i) => (x === l ? [i] : []));
      if (at.length > 1 && new Set(at.map((i) => differ(items[i]))).size > 1) for (const i of at) out[i] = [l, differ(items[i])].filter(Boolean).join(" ");
    }
  const used = new Map<string, number>();
  return out.map((l) => {
    const n = (used.get(l) ?? 0) + 1;
    used.set(l, n);
    return n > 1 ? `${l} (${n})` : l;
  });
}

export function parseNumber(text: string): number[] {
  const m = /^\s*v?\s*(\d{1,5}(?:\.\d{1,4})*)\s*$/i.exec(text);
  return m ? m[1].split(".").map(Number) : [];
}

/** Two shots called "sh020_comp" (ep101/ and ep102/) say which is which, wherever only the name shows. */
function tellApart(shots: Shot[]): void {
  const byName = new Map<string, Shot[]>();
  for (const s of shots) byName.set(s.name, [...(byName.get(s.name) ?? []), s]);
  for (const alike of byName.values()) {
    if (alike.length < 2) continue;
    const folders = alike.map((s) => s.dir.split("/").filter(Boolean));
    alike.forEach((s, i) => {
      const own = folders[i].filter((f) => folders.some((other) => !other.includes(f)));
      const folder = own.find(saysSomething) ?? own[own.length - 1];
      if (!folder) return;
      s.base ??= s.name;
      s.part = [s.part, folder].filter(Boolean).join(" · ");
      s.name = `${s.name} · ${folder}`;
    });
  }
}

// ---- all of it ----

export function groupVersions(drafts: Draft[], ids: Record<string, string> = {}, seconds: Record<string, number> = {}, fixes: Fixes = NO_FIXES): Grouped {
  const read = drafts.map((d): Item => {
    const { info, dir } = readDraft(d);
    const id = ids[d.paths[0]] ?? "";
    return { d, id, info, scope: scopeOf(dir, info), secs: undefined, copies: [], trail: "", auto: "", title: info.base, part: "" };
  });

  // The same name with and without a telling folder: one shot, if only one folder tells.
  const scopes = new Map<string, Set<string>>();
  for (const it of read)
    if (it.scope && saysWhich(it.info)) {
      const k = it.info.key.join("_");
      scopes.set(k, (scopes.get(k) ?? new Set()).add(it.scope));
    }
  for (const it of read) {
    const known = scopes.get(it.info.key.join("_"));
    if (!it.scope && known?.size === 1 && saysWhich(it.info)) it.scope = [...known][0];
  }

  const items = dropCopies(read);
  for (const it of items) it.secs = seconds[it.id] ?? (it.d.kind === "sequence" ? it.d.paths.length / 24 : undefined);

  const families = new Map<string, Item[]>();
  for (const it of items) {
    const root = `${it.scope}/${it.info.key.join("_")}`;
    families.set(root, [...(families.get(root) ?? []), it]);
  }
  const maybe: { a: Item; b: Item }[] = [];
  for (const [root, family] of families) sortFamily(root, family, maybe);
  prefixMaybes(families, maybe);

  // What people said wins: about the file first, then about its name.
  const fixOf = (it: Item) => (it.id ? fixes.groups.get(it.id) : undefined) ?? fixes.groups.get(trailKey(it.trail));
  const finalKey = (it: Item): string => {
    const own = fixOf(it);
    if (own) return own.shot;
    // A new remark on a shot someone moved goes along with it.
    return fixes.groups.get(trailKey(it.auto))?.shot ?? it.auto;
  };
  const byShot = new Map<string, Item[]>();
  for (const it of items) byShot.set(finalKey(it), [...(byShot.get(finalKey(it)) ?? []), it]);

  const shots: Shot[] = [];
  for (const [key, group] of byShot) {
    const typed = (it: Item) => !!it.id && parseNumber(fixes.numbers.get(it.id) ?? "").length > 0;
    const version = (it: Item) => (typed(it) ? parseNumber(fixes.numbers.get(it.id)!) : it.info.version);
    const sorted = inOrder(group, version);
    const label = labels(sorted, version, typed);
    // A shot made by hand has the name it was given; so does one whose own files are gone.
    const kept = group.some((it) => it.auto === key);
    const named = kept
      ? undefined
      : group
          .map(fixOf)
          .filter((f): f is Fix => !!f?.name && f.shot === key)
          .sort((a, b) => b.at - a.at)[0];
    // The file that gives the shot its name: one of its own, the latest.
    const lead = [...sorted].reverse().find((it) => it.auto === key) ?? sorted[sorted.length - 1];
    const part = named ? "" : lead.part;
    const versions = sorted.map((it, i): MediaItem => {
      const fix = fixOf(it);
      return {
        id: it.id,
        kind: it.d.kind,
        paths: it.d.paths,
        name: it.d.name,
        shot: key,
        version: version(it)[0] ?? 1,
        label: label[i],
        size: it.d.size,
        mtime: it.d.mtime,
        local: it.d.local,
        copies: it.copies,
        trail: it.trail,
        seconds: it.secs,
        number: version(it).join("."),
        numbered: typed(it),
        fixedBy: fix && fix.shot !== it.auto ? fix.by : undefined
      };
    });
    shots.push({
      key,
      name: named?.name ?? [lead.title, part].filter(Boolean).join(" · "),
      base: named ? undefined : part ? lead.title : undefined,
      part: part || undefined,
      dir: sorted[sorted.length - 1].d.dir,
      versions,
      fixed: group.some((it) => !!fixOf(it) || typed(it))
    });
  }
  tellApart(shots);
  shots.sort((a, b) => a.dir.localeCompare(b.dir, undefined, { numeric: true }) || a.name.localeCompare(b.name, undefined, { numeric: true }));

  const asked = new Set<string>();
  const pairs: Maybe[] = [];
  for (const { a, b } of maybe) {
    const pair = { a: finalKey(a), b: finalKey(b) };
    if (pair.a === pair.b || fixOf(b) || asked.has(`${pair.a}\n${pair.b}`)) continue;
    asked.add(`${pair.a}\n${pair.b}`);
    pairs.push(pair);
  }
  return { shots, maybe: pairs };
}

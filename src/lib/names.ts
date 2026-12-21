// Reads a media file's name: what it's of, which version, and the notes people
// leave around those (dates, sizes, codecs, "final", "NoMusic"). Pure.
//
//   LMP_seq310_040_s0070_comp.v002          -> lmp_seq310_040_s0070_comp, version 2
//   Cut_2026-12-15_v70_COMP_Reel_01_v09_h264 -> cut, part "Reel 01", version 70.9
//   sh010_comp_approved                      -> sh010_comp, no number, "approved"
//
// Words before the version say what the file is. Words after it say something
// about that version, unless they name a scene or a reel: those are the `part`,
// and lib/versions decides what a part means by looking at its neighbours.

export interface NameInfo {
  /** What it's of, as written, without dates and formats: "sh010_comp". */
  base: string;
  /** The same as lowercase words, for matching: ["sh010", "comp"]. */
  key: string[];
  /** Words after the version Cerno doesn't know: a scene, a reel, someone's remark. */
  part: string[];
  /** The part as written: "Reel 01". */
  partText: string;
  /** [70, 9] for v70 ... v09, [3, 1] for v003a; empty when the name has no version. */
  version: number[];
  /** Digits the first number was written with: 3 for v003. */
  digits: number;
  /** "a" in v003a. */
  letter: string;
  /** "No Music", "EN Sub": the same cut in another form. */
  variant: string;
  /** "final", "approved"... */
  status: string;
  /** "20261215", or "" */
  date: string;
  /** Named by a camera, a screen recorder or a call: the date is the only thing telling two apart, and they're different. */
  recording: boolean;
}

const SEP = /[\s._\-–—()[\]{},+&#]+/;

const words = (s: string) => new Set(s.trim().split(/\s+/));

const CODEC = words("h264 h265 x264 x265 hevc avc prores proreshq prores422 prores4444 dnxhd dnxhr mjpeg srgb rec709 acescg lowres lowq highres hires proxy");
/** Only a note once it's after the version: before it, "422" could be a shot. */
const FORMAT = words(
  "422 444 4444 422hq hq lt xq mov mp4 m4v mxf exr png jpg jpeg webm web log lut aces p3 quicktime qt compressed preview stereo mono 720 1080 1440 2160 uhd hd fhd dci hdr sdr rgb 8bit 10bit 16bit"
);
const SIZE = /^(?:\d{3,5}x\d{3,5}|(?:480|540|576|720|1080|1440|2160)[pi]\d{0,2}|[2468]k|\d{2,3}fps)$/;
const STATUS = words("final finals fnl approved apprvd aprvd wip latest copy new old draft");
/** After the version, more words only say what state it's in. */
const STATUS_AFTER = words(
  "ref review reviewed client submission export exported render rendered output delivery deliverable update updated revised revision retake finalrev internal sent for fix fixed fixes"
);
/** Departments and stages. Before the version they're part of what it is (sh010_anim and sh010_comp are two things); after it, a note. */
export const STAGE = words(
  "comp cmp comps slapcomp precomp anim ani animation animatic layout lay blocking blockout spline polish polished fx efx cfx vfx lgt light lights lighting lit rough rgh roughlighting roughlgt lookdev previs postvis techvis grade graded color colour di mix online offline conform temp sound sfx mx cg playblast wire wireframe beauty matte dmp roto paint cleanup model rig texture"
);
const CAMERA = words("gmt img vid mvi dsc dscf pxl gopr dji zoom screenshot screenrecording recording meeting call session standup dailies whatsapp");
/** "Reel 03", "seq_311", "take 2": the number names the thing. */
const UNIT = words("reel r part pt act ep episode seq sequence sq sc scn scene sh shot s take tk cam camera angle day chapter ch section side spot trailer teaser option opt alt");
const LANG = words("en eng zh cn zhcn jp ja jpn kr ko kor fr es de it pt br ru th vi id");

// What comes before the date is captured, not looked behind at: Safari before 16.4 can't read a lookbehind at all.
const DATE = [
  /(^|[^0-9A-Za-z])((?:19|20)\d{2})[-_.]?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12]\d|3[01])(?![0-9A-Za-z])/,
  /(^|[^0-9A-Za-z])(\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?![0-9A-Za-z])/,
  /^(GMT|gmt)((?:19|20)\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?![0-9A-Za-z])/
];

/** The first date in a name, as yyyymmdd, and the name without any. */
export function takeDate(s: string): { date: string; rest: string; timed: boolean } {
  let date = "";
  let rest = s;
  let timed = false;
  for (const re of DATE)
    for (;;) {
      const m = re.exec(rest);
      if (!m) break;
      const y = m[2].length === 2 ? `20${m[2]}` : m[2];
      const after = rest.slice(m.index + m[0].length);
      const time = /^[\sT_-]*(?:at\s*)?(\d{6}|\d{1,2}[.:]\d{2}[.:]\d{2})(?!\d)/i.exec(after);
      if (time) timed = true;
      date ||= `${y}${m[3]}${m[4]}`;
      rest = `${rest.slice(0, m.index)}${m[1]} ${time ? after.slice(time[0].length) : after}`;
    }
  return { date, rest, timed };
}

const VERSION = /^v(?:er(?:sion)?)?(\d{1,4})([a-z])?$/i;
const REV = /^rev(\d{1,3})$/i;
/** sh010v003: a version stuck to a number. */
const GLUED = /^(.*\d)v(\d{2,4})$/i;
const num = (s: string) => /^\d+$/.test(s);
/** Loose numbers after a version that count renders or copies: "_02", "_1", ".1". */
const counter = (s: string) => /^\d{1,3}$/.test(s);
/** Spelled differently, meaning the same: "sh010_ani" is "sh010_anim". */
const SPELLING: Record<string, string> = { ani: "anim", animation: "anim", cmp: "comp", comps: "comp", lgt: "light", lighting: "light", lights: "light", rgh: "rough", colour: "color" };

/** "s0070", "seq310", "LMP106", "0040": names one shot, not a kind of thing. */
export const isCode = (w: string) => /\d/.test(w) && !SIZE.test(w) && !/^\d{1,2}$/.test(w);

/** Does a folder word name one shot, reel or episode? "ep1", "sh010", "205"; not "Vendor2". */
export const tells = (w: string) => isCode(w) && (/\d{2}/.test(w) || UNIT.has(w.replace(/\d+$/, "")));

/** Join "seq 311" and "Reel 03" into one word; "seq_311" and "seq311" then match. */
function glue(tokens: string[]): { word: string; text: string }[] {
  const out: { word: string; text: string }[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const w = tokens[i].toLowerCase();
    if (UNIT.has(w) && tokens[i + 1] && num(tokens[i + 1])) {
      out.push({ word: `${w}${tokens[i + 1]}`, text: `${tokens[i]} ${tokens[i + 1]}` });
      i += 1;
    } else out.push({ word: w, text: tokens[i] });
  }
  return out;
}

/** Folder words, matched the same way as names. */
export function folderWords(segment: string): string[] {
  return glue(takeDate(segment).rest.split(SEP).filter(Boolean)).map((g) => SPELLING[g.word] ?? g.word);
}

const tidy = (s: string) => s.replace(/[\s._-]{2,}/g, (x) => x[0]).replace(/^[\s._-]+|[\s._-]+$/g, "");

/** Words after a version that say nothing about which thing it is. */
const isNote = (w: string) => CODEC.has(w) || FORMAT.has(w) || SIZE.test(w) || STATUS.has(w) || STATUS_AFTER.has(w) || STAGE.has(w) || VERSION.test(w) || num(w);

const WITHOUT = /^no(music|subs?|audio|sound|slate|burnins?|text|titles?|vo|sfx|mx)$/;
const FORM = /^(subs?|subtitle[sd]?|textless|clean|burnins?|slate|slated|mute|silent|watermark(ed)?|wm)$/;

/** "NoMusic", "No_Sub", "EN_SUB", "ZH-CN_SUB", "textless": the same cut in another form. */
function takeVariants(tokens: string[]): { variant: string[]; left: string[] } {
  const low = tokens.map((t) => t.toLowerCase());
  const variant: string[] = [];
  const left: string[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    if (WITHOUT.test(low[i])) variant.push(tokens[i].replace(/^(no)(?=\w)/i, "$1 "));
    else if (low[i] === "no" && WITHOUT.test(`no${low[i + 1] ?? ""}`)) {
      variant.push(`${tokens[i]} ${tokens[i + 1]}`);
      i += 1;
    } else if (LANG.has(low[i])) {
      let j = i + 1;
      while (LANG.has(low[j] ?? "")) j += 1;
      const lang = tokens.slice(i, j).join("-");
      if (FORM.test(low[j] ?? "")) {
        variant.push(`${lang} ${tokens[j]}`);
        i = j;
      } else if (/^[A-Z-]+$/.test(lang)) {
        variant.push(lang);
        i = j - 1;
      } else left.push(tokens[i]);
    } else if (FORM.test(low[i])) variant.push(tokens[i]);
    else left.push(tokens[i]);
  }
  return { variant, left };
}

export function readName(stem: string): NameInfo {
  const { date, rest, timed } = takeDate(stem.replace(/\b([hx])[._ ]?26([45])\b/gi, "$126$2"));
  const raw: { t: string; at: number; end: number }[] = [];
  const re = /[^\s._\-–—()[\]{},+&#]+/g;
  for (let m = re.exec(rest); m; m = re.exec(rest)) raw.push({ t: m[0], at: m.index, end: m.index + m[0].length });

  // Find the version: "v003", "v003a", "ver 3", "rev2", "sh010v003".
  let cut = -1;
  let next = -1;
  const version: number[] = [];
  let digits = 0;
  let letter = "";
  let baseEnd = rest.length;
  for (let i = 0; i < raw.length && cut < 0; i += 1) {
    const { t, at } = raw[i];
    const m = VERSION.exec(t);
    const two = !m && /^v(?:er(?:sion)?)?$/i.test(t) && raw[i + 1] && counter(raw[i + 1].t) ? raw[i + 1].t : null;
    const rev = !m && !two ? REV.exec(t) : null;
    const g = !m && !two && !rev ? GLUED.exec(t) : null;
    const n = m?.[1] ?? two ?? rev?.[1] ?? g?.[2];
    if (n === undefined || n === null) continue;
    cut = i;
    next = two ? i + 2 : i + 1;
    version.push(Number(n));
    digits = n.length;
    letter = m?.[2]?.toLowerCase() ?? "";
    if (letter) version.push(letter.charCodeAt(0) - 96); // v003a comes before v003b
    baseEnd = g ? at + g[1].length : at;
  }

  let baseText = tidy(rest.slice(0, baseEnd));
  let after = cut >= 0 ? raw.slice(next).map((x) => x.t) : [];
  // "v002_sh010": nothing before the version, so what's after it is the name.
  if (cut >= 0 && !baseText) {
    baseText = tidy(raw.slice(next).length ? rest.slice(raw[next].at) : "");
    after = [];
  }

  // The name itself: without sizes and codecs, and without "final" at the end.
  let baseTokens = baseText.split(SEP).filter(Boolean);
  const format = (t = "") => SIZE.test(t.toLowerCase()) || CODEC.has(t.toLowerCase());
  const chroma = (t: string, i: number) => /^(422|444|4444|422hq)$/i.test(t) && [baseTokens[i - 1], baseTokens[i + 1]].some((n) => format(n) || STATUS.has((n ?? "").toLowerCase()));
  const plain = baseTokens.filter((t, i) => !format(t) && !chroma(t, i));
  let trimmed = plain.length < baseTokens.length;
  if (plain.length) baseTokens = plain;
  let status = "";
  while (baseTokens.length > 1) {
    const last = baseTokens[baseTokens.length - 1].toLowerCase();
    const known = STATUS.has(last) ? last : /^final\d{1,2}$/.test(last) ? "final" : "";
    if (!known) break;
    if (/^final\d/.test(last) && !version.length) version.push(Number(last.slice(5)));
    status ||= known;
    baseTokens.pop();
    trimmed = true;
  }
  if (trimmed && baseTokens.length) {
    // Put it back together with the name's own separator.
    const sep = /[_]/.test(baseText) ? "_" : / /.test(baseText) ? " " : /-/.test(baseText) ? "-" : ".";
    baseText = baseTokens.join(sep);
  }
  const key = glue(baseTokens).map((g) => SPELLING[g.word] ?? g.word);

  // After the version: known words are notes, numbers count renders, the rest is the part.
  const { variant, left } = takeVariants(after);
  const tail = left.map((t) => t.toLowerCase());
  const part: { word: string; text: string }[] = [];
  for (let i = 0; i < tail.length; i += 1) {
    const w = tail[i];
    const v = VERSION.exec(w);
    if (v) version.push(Number(v[1]));
    else if (UNIT.has(w) && num(tail[i + 1] ?? "")) {
      part.push({ word: `${w}${tail[i + 1]}`, text: `${left[i]} ${left[i + 1]}` });
      i += 1;
      // "Reel_03_06": reel 3, its version 6.
      if (counter(tail[i + 1] ?? "")) version.push(Number(tail[(i += 1)]));
    } else if (counter(w) && tail.slice(i + 1).every(isNote)) version.push(Number(w));
    else if (/^\d{4,}$/.test(w) && i === tail.length - 1)
      continue; // a frame number
    else if (isNote(w) && !num(w)) {
      if (STATUS.has(w)) status ||= w;
    } else part.push({ word: w, text: left[i] });
  }

  const recording = timed || (!!date && key.some((w) => CAMERA.has(w))) || key.some((w) => w === "screenshot");
  return {
    base: baseText || stem.trim(),
    key: key.length ? key : [stem.trim().toLowerCase()],
    part: part.map((p) => p.word),
    partText: part.map((p) => p.text).join(" "),
    version,
    digits,
    letter,
    variant: variant.join(" "),
    status,
    date,
    recording
  };
}

/** Words that could be any shot's: a name made only of these needs its folder to say which. */
const GENERIC = words(
  "main master cut edit movie film video clip shot shots scene sequence frame frames image test tests reference ref a b c the of and to version preview playblast turntable tt output export left right l r cam camera"
);

/** Does the name say which shot it is, so it's the same shot in another folder? */
export function saysWhich(info: Pick<NameInfo, "key" | "part">): boolean {
  const all = [...info.key, ...info.part];
  return all.some(isCode) || all.filter((w) => !GENERIC.has(w) && !STAGE.has(w) && !/^\d+$/.test(w) && w.length > 1).length >= 3;
}

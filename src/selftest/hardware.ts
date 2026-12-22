// Playback on real hardware, in the real app: build with
// VITE_CERNO_SELFTEST=hardware-<name> and open a folder made by
// scripts/make-hardware-media.mjs. For every version it reads the color bars
// off the canvas, plays from the start and from the middle, and measures how
// evenly pictures arrive and how far the beeps land from the frames they
// belong to. Nothing is heard: sound is measured on its way out, then dropped.

/** Same as in scripts/make-hardware-media.mjs. */
const BARS = [
  [191, 0, 0],
  [0, 191, 0],
  [0, 0, 191],
  [191, 191, 0],
  [0, 191, 191],
  [191, 0, 191],
  [128, 128, 128],
  [235, 180, 140]
];
const LOOP = 24;
const WINDOW = 4096;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const canvas = () => document.querySelector<HTMLCanvasElement>("[data-testid=frame-canvas]");
const round = (n: number) => Math.round(n * 10) / 10;

interface Tap {
  ctx: BaseAudioContext;
  node: AnalyserNode;
}
const taps: Tap[] = [];
const sources: AudioNode[] = [];

/** From here on, whatever would reach the speakers goes to a meter instead. */
export function listen() {
  const connect = AudioNode.prototype.connect as (this: AudioNode, to: AudioNode | AudioParam, ...rest: number[]) => AudioNode;
  const meters = new WeakMap<BaseAudioContext, AnalyserNode>();
  const meter = (ctx: BaseAudioContext) => {
    const have = meters.get(ctx);
    if (have) return have;
    const node = ctx.createAnalyser();
    node.fftSize = WINDOW;
    const silent = ctx.createGain();
    silent.gain.value = 0;
    connect.call(node, silent);
    connect.call(silent, ctx.destination);
    meters.set(ctx, node);
    taps.push({ ctx, node });
    return node;
  };
  AudioNode.prototype.connect = function (this: AudioNode, to: AudioNode | AudioParam, ...rest: number[]) {
    return connect.call(this, to === this.context.destination ? meter(this.context) : to, ...rest);
  } as typeof AudioNode.prototype.connect;
  const Native = window.Audio;
  const ctx = new AudioContext();
  const wake = () => void ctx.resume();
  // On the click itself: a browser lets sound start there and nowhere else.
  window.addEventListener("click", wake, true);
  window.Audio = function () {
    const el = new Native();
    el.crossOrigin = "anonymous";
    const source = ctx.createMediaElementSource(el);
    source.connect(ctx.destination);
    // Held on to, or it's collected and the meter goes quiet.
    sources.push(source);
    el.addEventListener("play", wake);
    return el;
  } as unknown as typeof Audio;
}

/** A real click where there's someone to make one (scripts/hardware-in-browser.mjs). */
const press = async (button: HTMLElement) => {
  const real = (window as unknown as { cernoPress?: () => Promise<void> }).cernoPress;
  if (real) await real();
  else button.click();
};

/** Plays for `ms` and reports what reached the screen and the speakers. */
async function play(ms: number, fps: number) {
  const c = canvas()!;
  const button = document.querySelector<HTMLElement>("[data-testid=play]")!;
  const shown: { t: number; frame: number }[] = [];
  const beeps: number[][] = [];
  let longestRaf = 0;
  let lastRaf = performance.now();
  let on = true;
  const watch = new MutationObserver(() => shown.push({ t: performance.now(), frame: Number(c.dataset.frame) }));
  watch.observe(c, { attributes: true, attributeFilter: ["data-frame"] });
  const buf = new Float32Array(WINDOW);
  const hear = () => {
    for (const { ctx, node } of taps) {
      if (ctx.state !== "running") continue;
      node.getFloatTimeDomainData(buf);
      const now = performance.now();
      let quiet = 0;
      for (let i = 0; i < WINDOW; i += 1) {
        const loud = Math.abs(buf[i]!) > 0.1;
        if (loud && quiet > ctx.sampleRate * 0.015) {
          const t = now - ((WINDOW - i) / ctx.sampleRate) * 1000;
          const last = beeps[beeps.length - 1];
          if (last && Math.abs(last[last.length - 1]! - t) < 300) last.push(t);
          else beeps.push([t]);
          break;
        }
        quiet = loud ? 0 : quiet + 1;
      }
    }
  };
  const tick = () => {
    const now = performance.now();
    longestRaf = Math.max(longestRaf, now - lastRaf);
    lastRaf = now;
    hear();
    if (on) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  await press(button);
  await sleep(ms);
  await press(button);
  on = false;
  watch.disconnect();
  await sleep(400);

  const run = shown.filter((s, i) => !i || s.frame > shown[i - 1]!.frame);
  // The first 300 ms are getting going; everything after counts.
  const steady = run.filter((s) => s.t > (run[0]?.t ?? 0) + 300);
  const gaps = steady.slice(1).map((s, i) => s.t - steady[i]!.t);
  const first = steady[0];
  const last = steady[steady.length - 1];
  const middle = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1];
  // Each beep against the frame it belongs to (on screen within half a second of it).
  const sync = beeps.flatMap((b) => {
    const t = middle(b)!;
    const own = run.filter((s) => s.frame % LOOP === 0).sort((x, y) => Math.abs(x.t - t) - Math.abs(y.t - t))[0];
    return own && Math.abs(own.t - t) < 500 ? [round(t - own.t)] : [];
  });
  return {
    pictures: run.length,
    toFirst: run[0] ? round(run[0].t - (shown[0]?.t ?? run[0].t)) : null,
    skipped: first && last ? last.frame - first.frame + 1 - steady.length : null,
    speed: first && last ? Math.round(((last.frame - first.frame) / (((last.t - first.t) / 1000) * fps)) * 1000) / 1000 : null,
    longestGap: round(Math.max(0, ...gaps)),
    gapShouldBe: round(1000 / fps),
    longestRaf: round(longestRaf),
    /** Sound after picture, in ms, per beep (minus: sound first). */
    sync,
    beeps: beeps.length
  };
}

/** The bars on the canvas, and how far the worst channel is from the source. */
function bars() {
  const c = canvas()!;
  const got = BARS.map((_, i) => [...c.getContext("2d")!.getImageData(Math.round(((i + 0.5) * c.width) / 8), Math.round(c.height * 0.2), 1, 1).data].slice(0, 3));
  return { got, worst: Math.max(...got.flatMap((g, i) => g.map((v, k) => Math.abs(v - BARS[i]![k]!)))) };
}

export async function runHardware(out: Record<string, unknown> & { items: unknown[] }, until: (test: () => boolean, ms?: number) => Promise<void>) {
  const ready = () => canvas()?.dataset.ready === "yes" && canvas()?.dataset.frame !== undefined;
  const shots = () => all("[data-testid=shot-list] .shot");
  out.screen = { width: window.innerWidth, height: window.innerHeight, scale: window.devicePixelRatio, wide: matchMedia("(color-gamut: p3)").matches };
  const names = shots().map((el) => el.dataset.shot ?? "");
  const pick = (name: string) =>
    shots()
      .find((el) => el.dataset.shot === name)!
      .click();
  for (const [i, name] of names.entries()) {
    // Another one first, so this one is opened now, with the meter in place.
    pick(names[(i + 1) % names.length]!);
    await sleep(1000);
    pick(name);
    await sleep(500);
    // An image sequence asks how fast it plays.
    const asks = () => all("[data-testid=stage-wait] button").find((b) => b.textContent === "24");
    await until(() => ready() || !!asks(), 600_000);
    asks()?.click();
    await until(ready, 600_000);
    await sleep(3000);
    const c = canvas()!;
    const fps = /LMP0[45]0/.test(name) ? 24000 / 1001 : 24;
    const item: Record<string, unknown> = { name, canvas: [c.width, c.height], color: bars() };
    out.items.push(item);
    item.fromStart = await play(6500, fps);
    const line = document.querySelector<HTMLElement>("[data-testid=timeline]")!;
    const r = line.getBoundingClientRect();
    const at = { bubbles: true, cancelable: true, pointerId: 1, isPrimary: true, button: 0, clientX: r.x + r.width * 0.4, clientY: r.y + r.height / 2 };
    line.dispatchEvent(new PointerEvent("pointerdown", { ...at, buttons: 1 }));
    line.dispatchEvent(new PointerEvent("pointerup", at));
    await sleep(1500);
    item.fromMiddle = await play(6500, fps);
  }
}

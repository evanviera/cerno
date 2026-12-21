// How smooth scrubbing is, measured through the real UI: synthetic pointer
// events on the timeline and keys on the window, the way a person drags and
// steps, counting the pictures the frame canvas paints. One self-contained
// function (Playwright passes it to the page as text), so no imports and no
// helpers outside it. Used by the e2e tests and by `run.ts` in a selftest
// build on a real machine.

export interface DragResult {
  name: string;
  /** Pointer events sent, and how far the pointer went (frames). */
  events: number;
  span: number;
  ms: number;
  /** New pictures painted while dragging, and per second. */
  pictures: number;
  perSecond: number;
  /** Longest time with no new picture while the pointer moved (ms). */
  longestStill: number;
  /** How far behind the pointer the picture was, on average (frames). */
  meanBehind: number;
  /** How far behind the pointer the playhead (and frame number) was, on average (frames). */
  headBehind: number;
  /** Longest gap between animation frames (ms): main-thread stalls. */
  longestRaf: number;
  /** From letting go to the last picture (the exact frame), ms. */
  settle: number;
  /** Most the timeline bar moved or changed width during the drag (px); it should stay put. */
  barShift: number;
}

export interface BenchResult {
  frames: number;
  drags: DragResult[];
  /** Clicks on the timeline: time to the exact frame each (ms). */
  clicks: number[];
  /** 48 presses of → at 30 ms: pictures painted, and the settle after the last. */
  steps: { pictures: number; settle: number; landed: boolean };
}

export async function scrubBench(opts: { quick?: boolean } = {}): Promise<BenchResult> {
  const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  const bar = document.querySelector<HTMLElement>("[data-testid=timeline]");
  const canvas = document.querySelector<HTMLCanvasElement>("[data-testid=frame-canvas]");
  const counter = document.querySelector<HTMLElement>("[data-testid=frame-number]");
  if (!bar || !canvas || !counter) throw new Error("No timeline here");
  const total = Number((document.querySelector(".tc-sep")?.textContent ?? "").replace(/[^0-9]/g, "")) || 1;
  const shownFrame = () => Number(counter.textContent) - 1;
  // The frame the picture shows (builds before 0.1.3 have no stamp: there the number is the picture's).
  const pictureFrame = () => (canvas.dataset.frame !== undefined ? Number(canvas.dataset.frame) : shownFrame());

  // Count paints of the frame canvas (whatever context object draws them).
  const paints: number[] = [];
  const proto = CanvasRenderingContext2D.prototype;
  const draw = proto.drawImage;
  proto.drawImage = function (this: CanvasRenderingContext2D, ...args: unknown[]) {
    if (this.canvas === canvas) paints.push(performance.now());
    return (draw as (...a: unknown[]) => void).apply(this, args);
  } as typeof proto.drawImage;
  // Synthetic pointers have no real pointer to capture.
  const capture = Element.prototype.setPointerCapture;
  Element.prototype.setPointerCapture = function (id: number) {
    try {
      capture.call(this, id);
    } catch {
      // fine
    }
  };

  const box = () => bar.getBoundingClientRect();
  const xAt = (fraction: number) => box().left + box().width * fraction;
  const frameAtX = (x: number) => Math.round(Math.max(0, Math.min(1, (x - box().left) / box().width)) * Math.max(1, total - 1));
  const pointer = (type: string, x: number) => {
    const y = box().top + box().height / 2;
    bar.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: 7, pointerType: "mouse", isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1, clientX: x, clientY: y }));
  };
  /** Time from `since` until no new paint for `quiet` ms; the last paint's time after `since`. */
  const settled = async (since: number, quiet = 400, max = 6000) => {
    const end = since + max;
    for (;;) {
      await sleep(25);
      const last = paints.length ? paints[paints.length - 1] : 0;
      const now = performance.now();
      if (now > end || (now - Math.max(last, since) > quiet)) return Math.max(0, last - since);
    }
  };

  const drag = async (name: string, from: number, to: number, ms: number): Promise<DragResult> => {
    const rafs: number[] = [];
    let raf = 0;
    const loop = (t: number) => {
      rafs.push(t);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    const x0 = xAt(from);
    const x1 = xAt(to);
    const start = paints.length;
    const t0 = performance.now();
    pointer("pointerdown", x0);
    let sent = x0;
    let events = 1;
    let behind = 0;
    let headBehind = 0;
    const box0 = box();
    let barShift = 0;
    for (;;) {
      await sleep(8);
      const t = performance.now() - t0;
      if (t >= ms) break;
      const x = x0 + ((x1 - x0) * t) / ms;
      // Measured just before the next move: what the screen shows for the last one, 8 ms on.
      behind += Math.abs(frameAtX(sent) - pictureFrame());
      headBehind += Math.abs(frameAtX(sent) - shownFrame());
      const b = box();
      barShift = Math.max(barShift, Math.abs(b.left - box0.left) + Math.abs(b.width - box0.width));
      pointer("pointermove", x);
      sent = x;
      events += 1;
    }
    pointer("pointermove", x1);
    const release = performance.now();
    const during = paints.slice(start).filter((p) => p <= release);
    pointer("pointerup", x1);
    const settle = await settled(release);
    cancelAnimationFrame(raf);
    const marks = [t0, ...during, release];
    let longestStill = 0;
    for (let i = 1; i < marks.length; i += 1) longestStill = Math.max(longestStill, marks[i] - marks[i - 1]);
    let longestRaf = 0;
    for (let i = 1; i < rafs.length; i += 1) longestRaf = Math.max(longestRaf, rafs[i] - rafs[i - 1]);
    const secs = (release - t0) / 1000;
    return {
      name,
      events,
      span: Math.abs(frameAtX(x1) - frameAtX(x0)),
      ms: Math.round(release - t0),
      pictures: during.length,
      perSecond: Math.round(during.length / secs),
      longestStill: Math.round(longestStill),
      meanBehind: Math.round(behind / Math.max(1, events - 1)),
      headBehind: Math.round(headBehind / Math.max(1, events - 1)),
      longestRaf: Math.round(longestRaf),
      settle: Math.round(settle),
      barShift: Math.round(barShift * 10) / 10
    };
  };

  try {
    const drags: DragResult[] = [];
    // Slow (about 20 px a second), medium, and a fast sweep, each starting somewhere new.
    drags.push(await drag("slow", 0.3, 0.36, opts.quick ? 1500 : 3000));
    drags.push(await drag("medium", 0.55, 0.85, opts.quick ? 1000 : 2000));
    drags.push(await drag("fast", 0.05, 0.75, opts.quick ? 800 : 1500));

    const clicks: number[] = [];
    for (const at of opts.quick ? [0.12, 0.66] : [0.12, 0.93, 0.47, 0.21, 0.66, 0.38, 0.8, 0.02]) {
      const x = xAt(at);
      pointer("pointerdown", x);
      const t = performance.now();
      pointer("pointerup", x);
      clicks.push(Math.round(await settled(t)));
    }

    const before = pictureFrame();
    const start = paints.length;
    let t = performance.now();
    for (let i = 0; i < 48; i += 1) {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", code: "ArrowRight", bubbles: true, repeat: i > 0 }));
      window.dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowRight", code: "ArrowRight", bubbles: true }));
      t = performance.now();
      await sleep(30);
    }
    const settle = Math.round(await settled(t));
    const steps = { pictures: paints.length - start, settle, landed: pictureFrame() === Math.min(total - 1, before + 48) && shownFrame() === pictureFrame() };
    return { frames: total, drags, clicks, steps };
  } finally {
    proto.drawImage = draw;
    Element.prototype.setPointerCapture = capture;
  }
}

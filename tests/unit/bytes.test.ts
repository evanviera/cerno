import { describe, expect, it } from "vitest";
import { buffered, type ByteSource } from "../../src/player/bytes.js";

const MB = 1 << 20;

/** A file read slowly, like a cloud drive: counts reads in flight. */
function slowSource(size: number, ms = 5) {
  const stats = { reads: 0, inFlight: 0, most: 0 };
  const src: ByteSource = {
    size,
    async read(offset, length) {
      stats.reads += 1;
      stats.inFlight += 1;
      stats.most = Math.max(stats.most, stats.inFlight);
      await new Promise((r) => setTimeout(r, ms));
      stats.inFlight -= 1;
      const out = new Uint8Array(Math.min(size, offset + length) - offset);
      for (let k = 0; k < out.length; k += 1) out[k] = (offset + k) % 251;
      return out;
    }
  };
  return { src, stats };
}

const until = async (test: () => boolean, ms = 4000) => {
  const end = Date.now() + ms;
  while (!test()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 5));
  }
};

const heldBytes = (b: { held(): [number, number][] }) => b.held().reduce((n, [a, z]) => n + z - a, 0);

describe("buffered", () => {
  it("holds a whole file that fits the budget, reading two pieces at a time", async () => {
    const size = 20 * MB + 123;
    const { src, stats } = slowSource(size);
    const b = buffered(src, 64 * MB);
    await until(() => heldBytes(b) === size);
    expect(b.held()).toEqual([[0, size]]);
    expect(stats.most).toBe(2);
    // Reads come from memory now, byte for byte.
    const before = stats.reads;
    const got = await b.read(5 * MB - 3, 10);
    expect([...got]).toEqual(Array.from({ length: 10 }, (_, k) => (5 * MB - 3 + k) % 251));
    expect(stats.reads).toBe(before);
    b.close();
  });

  it("keeps to its budget around the focus when the file is bigger", async () => {
    const size = 40 * MB;
    const { src } = slowSource(size, 1);
    const b = buffered(src, 8 * MB);
    b.focusAt(30 * MB);
    await until(() => b.held().some(([a, z]) => a <= 30 * MB && z >= 34 * MB));
    await new Promise((r) => setTimeout(r, 50));
    expect(heldBytes(b)).toBeLessThanOrEqual(8 * MB);
    b.close();
  });

  it("reads ahead only within its reach, and keeps what it read up to the budget", async () => {
    const size = 64 * MB;
    const { src } = slowSource(size, 1);
    const b = buffered(src, 32 * MB, 6 * MB);
    // (The two readers have already started on the first pieces at 0.)
    const beyond = (from: number) => b.held().reduce((n, [a, z]) => n + Math.max(0, z - Math.max(a, from)), 0);
    b.focusAt(10 * MB);
    await until(() => beyond(4 * MB) >= 6 * MB);
    await new Promise((r) => setTimeout(r, 60));
    expect(beyond(4 * MB)).toBe(6 * MB);
    // Somewhere else: reads around there too, and keeps the first stretch.
    b.focusAt(40 * MB);
    await until(() => beyond(30 * MB) >= 6 * MB);
    await new Promise((r) => setTimeout(r, 60));
    expect(beyond(30 * MB)).toBe(6 * MB);
    expect(beyond(4 * MB)).toBe(12 * MB);
    // A wider reach fills further.
    b.setReach(16 * MB);
    await until(() => beyond(30 * MB) >= 16 * MB);
    expect(heldBytes(b)).toBeLessThanOrEqual(32 * MB);
    b.close();
  });
});

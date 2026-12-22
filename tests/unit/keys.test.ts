import { beforeEach, describe, expect, it } from "vitest";
import { COMMANDS, commandOf, comboOf, isChanged, keyLabel, keysFor, resetKeys, setKeys, takenBy } from "../../src/lib/keymap.js";

const press = (key: string, code: string, mods: Partial<Record<"metaKey" | "ctrlKey" | "altKey" | "shiftKey", boolean>> = {}) => ({
  key,
  code,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...mods
});

describe("keys", () => {
  beforeEach(() => resetKeys());

  it("gives no two commands the same default key, and none the app keeps", () => {
    const all = COMMANDS.flatMap((c) => c.keys);
    expect(new Set(all).size).toBe(all.length);
    expect(COMMANDS.filter((c) => !c.fixed && c.keys.some(takenBy))).toEqual([]);
  });

  it("reads key presses", () => {
    expect(comboOf(press("ArrowLeft", "ArrowLeft", { shiftKey: true }), true)).toBe("Shift+ArrowLeft");
    expect(comboOf(press(" ", "Space"), true)).toBe("Space");
    expect(comboOf(press("z", "KeyZ", { metaKey: true, shiftKey: true }), true)).toBe("Mod+Shift+Z");
    expect(comboOf(press("z", "KeyZ", { ctrlKey: true }), false)).toBe("Mod+Z");
    // Ctrl on a Mac is its own key, and ⌥X types "≈" but is still ⌥X.
    expect(comboOf(press("z", "KeyZ", { ctrlKey: true }), true)).toBe("Ctrl+Z");
    expect(comboOf(press("≈", "KeyX", { altKey: true }), true)).toBe("Alt+X");
    // Punctuation is what was typed; a number is its key; a Russian layout still has a D.
    expect(comboOf(press("?", "Slash", { shiftKey: true }), true)).toBe("?");
    expect(comboOf(press("$", "Digit4", { shiftKey: true }), true)).toBe("Shift+4");
    expect(comboOf(press("в", "KeyD"), true)).toBe("D");
    expect(comboOf(press("Shift", "ShiftLeft", { shiftKey: true }), true)).toBeNull();
  });

  it("moves a key from one command to another, and back", () => {
    expect(setKeys("draw", ["B"])).toEqual([]);
    expect(commandOf("B")).toBe("draw");
    expect(commandOf("D")).toBeNull();
    // J was Play backward's.
    expect(setKeys("draw", ["J"])).toEqual(["reverse"]);
    expect(commandOf("J")).toBe("draw");
    expect(keysFor("reverse")).toEqual([]);
    expect(isChanged("reverse")).toBe(true);
    // Resetting Draw gives J back.
    resetKeys("draw");
    expect(commandOf("D")).toBe("draw");
    expect(commandOf("J")).toBe("reverse");
    expect(isChanged("reverse")).toBe(false);
  });

  it("keeps a command's other keys when one is taken", () => {
    setKeys("jump", [","]);
    expect(keysFor("prevFrame")).toEqual(["ArrowLeft"]);
    resetKeys("jump");
    expect(keysFor("prevFrame")).toEqual(["ArrowLeft", ","]);
  });

  it("resetting a command takes its own key back from whoever has it", () => {
    setKeys("draw", ["B"]);
    setKeys("guides", ["D"]);
    resetKeys("draw");
    expect(commandOf("D")).toBe("draw");
    expect(keysFor("guides")).toEqual([]);
  });

  it("names keys for each system", () => {
    expect(keyLabel("Mod+Shift+Z", true)).toBe("⌘⇧Z");
    expect(keyLabel("Mod+Shift+Z", false)).toBe("Ctrl+Shift+Z");
  });
});

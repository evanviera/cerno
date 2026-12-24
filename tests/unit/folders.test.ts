import { describe, expect, it } from "vitest";
import { addRecent, hintFragment, lookFor, openedWhen, parseHint, placeOf } from "../../src/lib/folders.js";

const words = { app: "Cerno", noun: "project", adds: "" };

describe("where a folder is", () => {
  it("names the cloud drive, never the account or the home folder", () => {
    const cases: [string, string][] = [
      ["/Users/evan/Library/CloudStorage/GoogleDrive-evan@studio.com/Shared drives/Sky Series/Editorial", "Google Drive › Sky Series › Editorial"],
      ["/Users/evan/Library/CloudStorage/GoogleDrive-evan@studio.com/My Drive/Pitches", "Google Drive › Pitches"],
      ["/Users/evan/Library/CloudStorage/Dropbox/Two Embers/Trailer", "Dropbox › Two Embers › Trailer"],
      ["/Users/evan/Dropbox (Studio)/Refs", "Dropbox › Refs"],
      ["/Users/evan/Library/Mobile Documents/com~apple~CloudDocs/Boards", "iCloud Drive › Boards"],
      ["G:\\Shared drives\\Sky Series", "Google Drive › Sky Series"],
      ["C:\\Users\\Gabe\\Dropbox\\Refs", "Dropbox › Refs"],
      ["C:\\Users\\Gabe\\Documents\\Refs", "Documents › Refs"],
      ["/Users/evan/Documents/Refs", "Documents › Refs"],
      ["/Volumes/Drive/Refs", "Drive › Refs"],
      ["/Users/evan/Dropbox/A/B/C/D/E", "Dropbox › … › D › E"]
    ];
    for (const [path, place] of cases) expect(placeOf(path)).toBe(place);
  });
});

describe("the hint a link carries", () => {
  it("says the name and the place in the shared drive, and reads back the same", () => {
    const f = hintFragment("Sky Series & Co #2", "/Users/evan/Library/CloudStorage/GoogleDrive-evan@studio.com/Shared drives/Sky Series/Editorial");
    expect(f).not.toMatch(/evan|studio\.com|\s/);
    const hint = parseHint(f)!;
    expect(hint).toEqual({ name: "Sky Series & Co #2", place: "Google Drive › Shared drives › Sky Series › Editorial" });
    expect(lookFor(hint, words)).toContain("Look for its folder in Google Drive › Shared drives › Sky Series › Editorial.");
  });
  it("keeps a private folder's path out", () => {
    expect(hintFragment("Refs", "/Users/evan/Documents/Clients/Refs")).toBe("#name=Refs");
    expect(lookFor(parseHint("#name=Refs"), words)).toContain("Ask whoever sent the link");
  });
  it("copes with links that have none", () => {
    expect(parseHint(undefined)).toBeNull();
    expect(parseHint("#in=Dropbox")).toBeNull();
    expect(lookFor(null, words)).toContain("hasn't been opened on this computer");
  });
});

describe("recent projects", () => {
  it("puts the newest first, once, and follows a project that moved", () => {
    const list = [{ path: "/a", name: "A", id: "1", at: 1 }, { path: "/b", name: "B", id: "" }, { path: "/c", name: "C" }];
    expect(addRecent(list, { path: "/b", name: "B2", id: "", by: "" }, 5).map((r) => r.path)).toEqual(["/b", "/a", "/c"]);
    expect(addRecent(list, { path: "/moved", name: "A", id: "1", by: "" }, 5).map((r) => r.path)).toEqual(["/moved", "/b", "/c"]);
  });
  it("says when", () => {
    const now = new Date(2026, 11, 24, 9).getTime();
    expect(openedWhen(now - 60_000, now)).toBe("Today");
    expect(openedWhen(new Date(2026, 11, 23, 23).getTime(), now)).toBe("Yesterday");
    expect(openedWhen(new Date(2026, 11, 12).getTime(), now)).toMatch(/12/);
    expect(openedWhen(new Date(2025, 11, 12).getTime(), now)).toMatch(/2025/);
    expect(openedWhen(undefined, now)).toBe("");
  });
});

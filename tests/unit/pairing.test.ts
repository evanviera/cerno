import { describe, expect, it } from "vitest";
import { hintFragment } from "../../src/lib/folders.js";
import { cernoCard, cernoLink, limnNote, limnTargets, parseCernoLink, projectPaths, webLink } from "../../src/lib/pairing.js";

// Forme pairing (docs/forme-pairing.md): what Cerno reads from other apps' cards, and the notes it leaves.

const project = "project_3f9c0a7e12b45d68";
const media = "3f9c0a7e12b45d68";

describe("links to a frame", () => {
  it("reads back what it writes, and only that", () => {
    expect(parseCernoLink(cernoLink(project, media, 112))).toEqual({ project, media, frame: 112, hint: null });
    expect(parseCernoLink(cernoLink(project, media))).toEqual({ project, media, frame: 0, hint: null });
    expect(parseCernoLink(`cerno://open/${project}/../${media}`)).toBeNull();
    expect(webLink(project, media, 112)).toBe(`https://forme.md/open/cerno/${project}/${media}?frame=112`);
    expect(webLink(project, media, 0)).toBe(`https://forme.md/open/cerno/${project}/${media}`);
  });

  it("carries what the project is called and where it lives", () => {
    const hint = hintFragment("Sky Series", "/Users/evan/Dropbox/Sky Series");
    expect(webLink(project, media, 112, hint)).toBe(`https://forme.md/open/cerno/${project}/${media}?frame=112#name=Sky+Series&in=Dropbox%2FSky+Series`);
    expect(parseCernoLink(cernoLink(project, media, 112) + hint)).toEqual({ project, media, frame: 112, hint: { name: "Sky Series", place: "Dropbox › Sky Series" } });
  });

  it("finds a project's folder from Cerno's card", () => {
    const card = JSON.stringify(cernoCard(JSON.stringify(cernoCard(null, { id: "project_00000000000000aa", name: "Old", path: "/old" })), { id: project, name: "Shots", path: "/shots" }));
    expect(projectPaths(project, card)).toEqual(["/shots"]);
    expect(projectPaths("project_00000000000000bb", card)).toEqual([]);
    expect(projectPaths(project, null)).toEqual([]);
    expect(projectPaths(project, "{")).toEqual([]);
  });
});

describe("a Limn card from a note", () => {
  const vault = {
    id: "workspace_a",
    name: "Studio",
    path: "/vaults/studio",
    boards: [
      { id: "board_1", name: "Edit" },
      { id: "board_2", name: "Comp" }
    ]
  };

  it("offers every board, and a vault's first board when Limn hasn't listed them yet", () => {
    const card = JSON.stringify({ app: "limn", vaults: [vault, { id: "", name: "", path: "/vaults/home" }, { id: "", name: "Empty", path: "/vaults/empty", boards: [] }] });
    expect(limnTargets(card)).toEqual([
      { vault: "workspace_a", vaultName: "Studio", path: "/vaults/studio", board: "board_1", boardName: "Edit" },
      { vault: "workspace_a", vaultName: "Studio", path: "/vaults/studio", board: "board_2", boardName: "Comp" },
      { vault: "", vaultName: "home", path: "/vaults/home", board: "", boardName: "First board" }
    ]);
  });

  it("knows when Limn is too old to make cards, or isn't there", () => {
    expect(limnTargets(JSON.stringify({ app: "limn", vaults: [{ id: "workspace_a", name: "Studio", path: "/vaults/studio" }] }))).toBe("old");
    expect(limnTargets(null)).toEqual([]);
    expect(limnTargets("{")).toEqual([]);
  });

  it("names the shot, the version, the frame and the note", () => {
    const [to] = limnTargets(JSON.stringify({ vaults: [vault] })) as Exclude<ReturnType<typeof limnTargets>, "old">;
    const o = { shot: "sh010", label: "v003", text: "Lift the shadows\nhere", frame: 112, image: "1-a.png", link: cernoLink(project, media, 112), by: { name: "Evan" } };
    expect(limnNote(to, o)).toMatchObject({
      from: "cerno",
      event: "card",
      vault: "workspace_a",
      path: "/vaults/studio",
      board: "board_1",
      title: "sh010 v003, frame 113: Lift the shadows",
      text: "Lift the shadows\nhere",
      image: "1-a.png"
    });
    expect(limnNote({ ...to, board: "" }, { ...o, text: "" })).toMatchObject({ board: undefined, title: "sh010 v003, frame 113: drawing" });
  });
});

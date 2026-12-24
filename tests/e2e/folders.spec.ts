import { expect, test, type Page } from "@playwright/test";

// Which folder is a project: setting one up, finding the real one nearby,
// recent projects by name, and links to a project that isn't here. The mock
// (src/lib/mockBackend.ts) treats "/demo/Lamplight shots" as set up.

const DEMO = "/demo/Lamplight shots";

async function start(page: Page) {
  await page.goto("/");
  await page.getByTestId("your-name").fill("Evan");
  await page.getByTestId("your-name").press("Enter");
}

async function pick(page: Page, path: string) {
  await page.evaluate((p) => ((window as unknown as { cernoPick: string[] }).cernoPick = [p]), path);
  await page.getByTestId("open-folder").click();
}

const written = (page: Page) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("cerno:mock:file:")));

test("a new folder asks first, and is only written to once it's set up", async ({ page }) => {
  await start(page);
  await pick(page, "/work/Day 1 cuts");
  const sheet = page.getByTestId("setup-sheet");
  await expect(sheet).toContainText("This folder isn't a Cerno project yet");
  await expect(page.getByTestId("folder-name")).toHaveValue("Day 1 cuts");
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  expect(await written(page)).toEqual([]);

  await pick(page, "/work/Day 1 cuts");
  await page.getByTestId("folder-name").fill("Night Market");
  await page.getByTestId("folder-name").press("Enter");
  await expect(page.getByTestId("project-name")).toHaveText("Night Market");
  const file = await page.evaluate(() => JSON.parse(localStorage.getItem("cerno:mock:file:/work/Day 1 cuts:cerno-data/project.json")!));
  expect(file).toMatchObject({ name: "Night Market", createdBy: "Evan" });
});

test("the team's project is offered from the folder above it and from one inside it", async ({ page }) => {
  await start(page);
  await pick(page, "/demo");
  await expect(page.getByTestId("setup-sheet")).toContainText("Lamplight shots");
  await expect(page.getByTestId("setup-sheet")).toContainText("set up by Gabe");
  await page.keyboard.press("Escape");

  await pick(page, `${DEMO}/sh010`);
  await expect(page.getByTestId("setup-sheet")).toContainText("This folder is part of a Cerno project");
  await page.getByTestId("open-whole").click();
  await expect(page.getByTestId("project-name")).toHaveText("Lamplight shots");
  expect((await written(page)).filter((k) => k.includes("sh010"))).toEqual([]);
});

test("a folder that's still syncing isn't set up a second time", async ({ page }) => {
  await start(page);
  await pick(page, "/work/half here");
  await expect(page.getByTestId("setup-sheet")).toContainText("still syncing");
  await expect(page.getByRole("button", { name: "Check again" })).toBeFocused();
  expect(await written(page)).toEqual([]);
});

test("recent projects go by name, can be renamed, and say when a folder is gone", async ({ page }) => {
  await start(page);
  await pick(page, DEMO);
  await expect(page.getByTestId("shot").first()).toBeVisible();
  await page.evaluate(() => {
    const c = JSON.parse(localStorage.getItem("cerno:mock:config")!);
    c.recent.push({ path: "/work/gone", name: "Old Sizzle" });
    localStorage.setItem("cerno:mock:config", JSON.stringify(c));
  });
  await page.reload();
  await page.getByTestId("project-name").click();
  const rows = page.getByTestId("recent-project");
  await expect(rows.first()).toContainText("Lamplight shots");
  await expect(rows.first()).toContainText("Open now");
  await expect(rows.nth(1)).toContainText("Can't find this folder");

  await expect(page.getByTestId("recent-rename")).toHaveCount(1);
  await page.getByRole("button", { name: "Rename Lamplight shots" }).click();
  await page.keyboard.type("Lamplight");
  await page.keyboard.press("Enter");
  await expect(rows.first()).toContainText("Lamplight");
  await expect(page.getByTestId("project-name")).toHaveText("Lamplight");

  await rows.nth(1).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Remove from list" }).click();
  await expect(rows).toHaveCount(1);
});

test("a missing last project leads to the start screen, not a new project", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.setItem("cerno:mock:config", JSON.stringify({ name: "Evan", recent: [{ path: "/work/gone", name: "Old Sizzle" }] })));
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Can't find “Old Sizzle”");
  await expect(page.getByTestId("recent-project")).toContainText("Locate…");
  expect(await written(page)).toEqual([]);
});

test("a link to a project that isn't here says which folder to look for, then opens it", async ({ page }) => {
  await start(page);
  const media = Object.values((await (await page.request.get("/demo/manifest.json")).json()).ids as Record<string, string>)[0];
  const link = `cerno://open/project_00000000demo0001/${media}#name=Lamplight&in=Google+Drive%2FShared+drives%2FLamplight+shots`;
  // The demo id isn't hex, so give the project a real one.
  await page.evaluate((root) => {
    localStorage.setItem(`cerno:mock:file:${root}:cerno-data/project.json`, JSON.stringify({ format: 7, id: "project_0123456789abcdef", name: "Lamplight", live: "a".repeat(64), createdAt: 1 }));
  }, DEMO);
  await page.goto(`/?link=${encodeURIComponent(link.replace("project_00000000demo0001", "project_0123456789abcdef"))}`);
  const lost = page.getByTestId("lost-link");
  await expect(lost).toContainText("“Lamplight”");
  await expect(lost).toContainText("Google Drive › Shared drives › Lamplight shots");
  await page.evaluate(() => ((window as unknown as { cernoPick: string[] }).cernoPick = ["/work/other", "/demo/Lamplight shots/sh010"]));
  await lost.getByRole("button", { name: "Find the folder…" }).click();
  await expect(lost).toContainText("isn't the folder this link is for");
  await lost.getByRole("button", { name: "Find the folder…" }).click();
  await expect(page.getByTestId("project-name")).toHaveText("Lamplight");
});

import { expect, test, type Page } from "@playwright/test";

// Review lists, and finding files: an editorial folder in the cloud where
// nobody has prepared most of the cuts (?scenario=online).

async function open(page: Page, query = "?scenario=online") {
  await page.goto(`/${query}`);
  await page.getByTestId("your-name").fill("Evan");
  await page.getByTestId("your-name").press("Enter");
  await page.getByTestId("open-folder").click();
  await expect(page.getByTestId("shot").first()).toBeVisible();
}
const shot = (page: Page, name: string) => page.locator(`.shot[data-shot="${name}"]`);
const lists = (page: Page) => page.getByTestId("list-row");
const items = (page: Page) => page.getByTestId("list-item");
const undo = (page: Page) => page.getByTestId("list-undo").getByRole("button", { name: "Undo" });

async function newList(page: Page, name: string) {
  await page.getByTestId("new-list").click();
  await page.getByTestId("list-name").fill(name);
  await page.getByTestId("list-name").press("Enter");
  await expect(lists(page).filter({ hasText: name })).toBeVisible();
}

/** Make a list with these files, through "Add files". */
async function listOf(page: Page, name: string, files: string[]) {
  await newList(page, name);
  await page.getByTestId("list-add").click();
  for (const f of files) await page.getByTestId("add-row").filter({ hasText: f }).click();
  await page.getByTestId("add-ticked").click();
  await expect(items(page)).toHaveCount(files.length);
}

test("a list shows what was put in it, also files nobody has prepared", async ({ page }) => {
  await open(page);
  await newList(page, "Feature Cuts");
  await expect(page.getByTestId("list-empty")).toContainText("Feature Cuts is empty");
  await page.getByTestId("all-files").click();
  await shot(page, "Lamplight_SelectScenes").click({ button: "right" });
  await page.getByTestId("menu-list").filter({ hasText: "Feature Cuts" }).click();
  await lists(page).getByText("Feature Cuts").click();
  await expect(items(page)).toHaveCount(1);
  await expect(items(page)).toContainText("Lamplight_SelectScenes");
  await expect(page.getByTestId("file-name")).toHaveText("Lamplight_SelectScenes_v01.mp4");
  // Still there next time, and still only that one.
  await page.reload();
  await lists(page).getByText("Feature Cuts").click();
  await expect(items(page)).toHaveCount(1);
});

test("blank entries from 0.7 don't bring back every unprepared file", async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const { signEvent } = await import(/* @vite-ignore */ "/src/lib/events.ts" as string);
    const e = signEvent({ kind: "list", list: { id: "old", name: "Old list", items: [""] } }, "11".repeat(32), "Gabe");
    localStorage.setItem("cerno:mock:file:/demo/Lamplight shots:cerno-data/notes/1111111111111111.jsonl", `${JSON.stringify(e)}\n`);
  });
  await page.reload();
  await lists(page).getByText("Old list").click();
  await expect(page.getByTestId("list-empty")).toBeVisible();
});

test("rename, duplicate and delete a list, with undo", async ({ page }) => {
  await open(page);
  await listOf(page, "Dailies", ["sh010_anim"]);
  await page.getByTestId("rename-list").click();
  await page.getByTestId("list-name").fill("Friday dailies");
  await page.getByTestId("list-name").press("Enter");
  await expect(lists(page)).toContainText("Friday dailies");
  // Esc keeps the old name.
  await lists(page).getByText("Friday dailies").dblclick();
  await page.getByTestId("list-name").fill("Oops");
  await page.getByTestId("list-name").press("Escape");
  await expect(lists(page)).toContainText("Friday dailies");

  await lists(page).click({ button: "right" });
  await page.getByRole("button", { name: "Duplicate" }).click();
  await page.getByTestId("list-name").press("Enter");
  await expect(lists(page)).toHaveCount(2);
  await expect(lists(page).nth(1)).toContainText("Friday dailies copy");
  await expect(items(page)).toHaveCount(1);

  await lists(page).nth(1).click({ button: "right" });
  await page.getByRole("button", { name: "Delete list" }).click();
  await expect(lists(page)).toHaveCount(1);
  await expect(page.getByTestId("shot").first()).toBeVisible();
  await undo(page).click();
  await expect(lists(page)).toHaveCount(2);
  await expect(items(page)).toHaveCount(1);
});

test("add files: a whole folder, with Shift, by search; never twice", async ({ page }) => {
  await open(page);
  await newList(page, "Meeting");
  await page.getByTestId("list-add").click();
  const dialog = page.getByTestId("add-files");
  await dialog.locator("section", { hasText: "2026-01-12" }).getByTestId("add-folder").check();
  await expect(dialog.getByTestId("add-ticked")).toHaveText("Add 2 files");
  await dialog.getByTestId("search").fill("sh0");
  await dialog.getByTestId("add-row").first().click();
  await dialog.getByTestId("add-row").last().click({ modifiers: ["Shift"] });
  await dialog.getByTestId("add-ticked").click();
  await expect(items(page)).toHaveCount(5);
  await page.getByTestId("list-add").click();
  await expect(dialog.getByTestId("add-row").filter({ hasText: "Already in the list" })).toHaveCount(5);
});

test("the open list follows changes: reorder, take out, undo", async ({ page }) => {
  await open(page);
  await listOf(page, "Meeting", ["sh010_anim", "sh020_light", "sh030_fx"]);
  await expect(items(page)).toContainText(["sh010_anim", "sh020_light", "sh030_fx"]);
  await items(page).nth(2).locator(".shot").dragTo(items(page).nth(0).locator(".shot"), { targetPosition: { x: 60, y: 4 } });
  await expect(items(page)).toContainText(["sh030_fx", "sh010_anim", "sh020_light"]);
  await items(page).nth(0).locator(".shot").click({ button: "right" });
  await page.getByRole("button", { name: "Move down" }).click();
  await expect(items(page)).toContainText(["sh010_anim", "sh030_fx", "sh020_light"]);
  await items(page).nth(1).hover();
  await items(page).nth(1).getByTestId("list-out").click();
  await expect(items(page)).toContainText(["sh010_anim", "sh020_light"]);
  await undo(page).click();
  await expect(items(page)).toContainText(["sh010_anim", "sh030_fx", "sh020_light"]);
  // ↑↓ go through the list, in its order, and stop at its end.
  await items(page).nth(0).locator(".shot").click();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByTestId("shot-title")).toHaveText("sh030_fx");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(page.getByTestId("shot-title")).toHaveText("sh020_light");
});

test("drag a file onto a list, add with A, and use a newer version", async ({ page }) => {
  await open(page);
  await newList(page, "Meeting");
  await page.getByTestId("all-files").click();
  await shot(page, "sh020_light").scrollIntoViewIfNeeded();
  await shot(page, "sh020_light").dragTo(lists(page));
  await expect(lists(page)).toContainText("1");
  // An older version, from its stack, with the keyboard.
  await shot(page, "sh010_anim").click();
  await page.locator('.stack[data-stack="sh010_anim"]').getByTestId("stack-row").nth(1).locator(".stack-pick").click();
  await expect(page.getByTestId("file-name")).toHaveText("sh010_anim_v002.mov");
  await page.keyboard.press("a");
  await expect(page.getByTestId("item-menu")).toContainText("sh010_anim_v002.mov");
  await page.keyboard.press("Enter");
  await expect(lists(page)).toContainText("2");
  await lists(page).getByText("Meeting").click();
  await expect(items(page).nth(1)).toContainText("v002");
  await page.getByTestId("use-newer").click();
  await expect(items(page).nth(1)).toContainText("v003");
  await expect(page.getByTestId("use-newer")).toHaveCount(0);
});

test("get a list ready: download and prepare what's online only", async ({ page }) => {
  await open(page);
  await listOf(page, "Meeting", ["Lamplight_SelectScenes", "Lamplight_Harbor", "sh010_anim"]);
  await expect(page.getByTestId("list-wait")).toContainText("2 of 3 not ready to watch yet");
  await expect(items(page).filter({ hasText: "Online only" })).toHaveCount(2);
  await page.getByTestId("list-prepare").click();
  await expect(items(page).filter({ hasText: "Online only" })).toHaveCount(0);
  // They have ids now, and the list still has them.
  await expect(items(page).filter({ hasText: /Preparing|Up next|In line|Waiting/ })).toHaveCount(2);
  await expect(items(page)).toHaveCount(3);
});

test("play a list through, and share it in its order", async ({ page }) => {
  await open(page);
  await listOf(page, "Client", ["sh010_anim", "sh020_light", "Lamplight_SelectScenes"]);
  await expect(items(page)).toContainText(["Lamplight_SelectScenes", "sh010_anim", "sh020_light"]);
  await items(page).nth(2).locator(".shot").click({ button: "right" });
  await page.getByRole("button", { name: "Move up" }).click();
  await expect(items(page).nth(1)).toContainText("sh020_light");
  await items(page).nth(2).locator(".shot").click();
  await expect(page.getByTestId("shot-title")).toHaveText("sh010_anim");
  await page.getByTestId("list-play").click();
  await expect(page.getByTestId("shot-title")).toHaveText("sh020_light");
  // On to the next one by itself.
  await expect(page.getByTestId("shot-title")).toHaveText("sh010_anim", { timeout: 20_000 });

  await page.getByTestId("list-share").click();
  await expect(page.getByTestId("share-dialog")).toContainText("1 of 3 files aren't ready to watch yet");
  await expect(page.getByTestId("share-dialog").locator("input.field").first()).toHaveValue("Client");
});

test("one list of files, with filters, sorting and folding folders", async ({ page }) => {
  await open(page);
  const rows = page.getByTestId("shot");
  await expect(rows).toHaveCount(8);
  await page.getByTestId("filter").click();
  const panel = page.getByTestId("filter-panel");
  await panel.getByRole("button", { name: "Not prepared" }).click();
  await expect(rows).toHaveCount(3);
  await panel.getByRole("button", { name: "Each on its own" }).click();
  await expect(rows).toHaveCount(5);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await page.getByTestId("search").fill("roughcut 2026-01-09");
  await expect(rows).toHaveCount(1);
  await page.getByTestId("search").press("Escape");
  await page.getByTestId("filter-chips").getByRole("button", { name: "Not prepared" }).click();
  await expect(rows).toHaveCount(14);
  // An older version of something online only opens as itself.
  await shot(page, "Lamplight_Feature_Roughcut_20260108_v1.mp4").click();
  await expect(page.getByTestId("file-name")).toHaveText("Lamplight_Feature_Roughcut_20260108_v1.mp4");
  await expect(page.locator(".version.is-on")).toHaveText("v1");

  const folder = page.getByTestId("folder").filter({ hasText: "sh010" });
  await folder.click();
  await expect(rows).toHaveCount(11);
  await folder.click({ button: "right" });
  await page.getByTestId("menu-new-list").click();
  await page.getByTestId("list-name").fill("All of sh010");
  await page.getByTestId("list-name").press("Enter");
  await expect(lists(page)).toContainText("3");
});

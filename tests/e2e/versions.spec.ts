import { expect, test, type Page } from "@playwright/test";

// Which files are versions of one shot: delivery folders, remarks, reels and
// copies (?scenario=versions), and correcting it by hand.

async function open(page: Page) {
  await page.goto("/?scenario=versions");
  await page.getByTestId("your-name").fill("Evan");
  await page.getByTestId("your-name").press("Enter");
  await page.getByTestId("open-folder").click();
  await expect(shot(page, "TE_sh070_comp")).toBeVisible();
}
const shot = (page: Page, name: string) => page.locator(`.shot[data-shot="${name}"]`);
const stack = (page: Page, name: string) => page.locator(`.stack[data-stack="${name}"]`).getByTestId("stack-row");
const tabs = (page: Page) => page.locator(".top-bar .version");

test("versions are found across folders, and different things stay apart", async ({ page }) => {
  await open(page);
  await shot(page, "TE_sh070_comp").click();
  await expect(tabs(page)).toHaveText(["v001", "v002"]);
  await shot(page, "TwoEmbers_Cut").click();
  await expect(tabs(page)).toHaveText(["v69", "v71"]);
  await expect(shot(page, "TwoEmbers_Cut · Reel 01")).toBeVisible();
  // The copy in "to client" isn't listed again, and the dialog says it's there.
  await expect(page.locator('.shot[data-shot^="TE_sh070"]')).toHaveCount(1);
  await shot(page, "TE_sh070_comp").click({ button: "right" });
  await page.getByRole("button", { name: "Edit versions…" }).click();
  await expect(page.getByTestId("version-row").nth(1)).toContainText("1 more copy");
});

test("a question about a file is answered once", async ({ page }) => {
  await open(page);
  await expect(shot(page, "sh080_anim · slower")).toBeVisible();
  // Asked right under the file it's about.
  await expect(page.getByTestId("maybe-row")).toContainText("A version of sh080_anim?");
  await page.getByRole("button", { name: "Yes, stack it" }).click();
  await expect(page.getByTestId("maybe-row")).toHaveCount(0);
  await expect(shot(page, "sh080_anim · slower")).toHaveCount(0);
  await shot(page, "sh080_anim").click();
  await expect(tabs(page)).toHaveText(["v001", "v002"]);
});

test("combine, renumber, separate and go back to automatic; it lasts", async ({ page }) => {
  await open(page);
  await shot(page, "sh080_anim").click({ button: "right" });
  await page.getByRole("button", { name: "Edit versions…" }).click();
  const dialog = page.getByTestId("versions-dialog");
  await dialog.locator('[data-testid="combine-with"][data-shot="sh080_performance"]').click();
  await expect(dialog.getByTestId("version-row")).toHaveCount(2);
  await expect(dialog).toContainText("Put here by Evan");
  const number = dialog.getByLabel("Version number of sh080_performance_v003.mov");
  await number.fill("2");
  await number.press("Enter");
  await expect(tabs(page).filter({ hasText: "v002" })).toBeVisible();

  // Saved in the folder, so it's there next time.
  await page.reload();
  await expect(shot(page, "sh080_anim")).toBeVisible();
  await expect(shot(page, "sh080_performance")).toHaveCount(0);
  await shot(page, "sh080_anim").click();
  await expect(tabs(page)).toHaveText(["v001", "v002"]);

  await page.getByTestId("edit-versions").click();
  await dialog.getByTestId("version-row").nth(1).getByTestId("separate").click();
  await expect(shot(page, "sh080_performance")).toHaveCount(1);
  await expect(dialog.getByTestId("version-row")).toHaveCount(1);
  await dialog.getByRole("button", { name: "Done" }).click();
  await shot(page, "sh080_performance").click({ button: "right" });
  await page.getByRole("button", { name: "Edit versions…" }).click();
  await dialog.getByTestId("automatic").click();
  await expect(dialog.getByTestId("automatic")).toHaveCount(0);
  await expect(dialog.getByLabel("Version number of sh080_performance_v003.mov")).toHaveValue("3");
});

test("a stack shows its files, by their own names", async ({ page }) => {
  await open(page);
  const rows = stack(page, "TE_sh070_comp");
  await expect(rows).toHaveCount(0);
  // Picking a shot opens its stack, newest first, with where each file is.
  await shot(page, "TE_sh070_comp").click();
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("v002");
  await expect(rows.nth(0)).toContainText("Latest");
  await expect(rows.nth(0)).toContainText("TE_sh070_comp_v002_warmer.mov");
  await expect(rows.nth(0)).toContainText("1 more copy");
  await expect(rows.nth(1)).toContainText("TE_sh070_comp.v001.mov");
  await expect(rows.nth(1)).toContainText("delivery/2026-12-18");
  await rows.nth(1).locator(".stack-pick").click();
  await expect(tabs(page).filter({ hasText: "v001" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("file-name")).toHaveText("TE_sh070_comp.v001.mov");
  // The arrow folds it away.
  await shot(page, "TE_sh070_comp").locator("..").getByTestId("stack-toggle").click();
  await expect(rows).toHaveCount(0);
});

test("every version on its own, if you'd rather, and it's remembered", async ({ page }) => {
  await open(page);
  await page.getByTestId("filter").click();
  await page.getByRole("button", { name: "Each on its own" }).click();
  await page.keyboard.press("Escape");
  await expect(shot(page, "TE_sh070_comp.v001.mov")).toContainText("one of 2 versions");
  await expect(shot(page, "TE_sh070_comp_v002_warmer.mov")).toHaveCount(1);
  await shot(page, "sh010_anim_v001.mov").click();
  await expect(page.getByTestId("file-name")).toHaveText("sh010_anim_v001.mov");
  await page.reload();
  await expect(shot(page, "sh010_anim_v001.mov")).toBeVisible();
});

test("drag a shot onto another to stack them, take one out, and undo", async ({ page }) => {
  await open(page);
  await shot(page, "sh080_performance").scrollIntoViewIfNeeded();
  await shot(page, "sh080_performance").dragTo(shot(page, "sh080_anim"));
  const rows = stack(page, "sh080_anim");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("sh080_performance_v003.mov");
  const undo = page.getByTestId("stack-undo").getByRole("button", { name: "Undo" });
  await undo.click();
  await expect(shot(page, "sh080_performance")).toBeVisible();
  await expect(rows).toHaveCount(0);

  const three = stack(page, "sh010_anim");
  await shot(page, "sh010_anim").click();
  await expect(three).toHaveCount(3);
  await three.nth(1).hover();
  await three.nth(1).getByTestId("take-out").click();
  await expect(three).toHaveCount(2);
  await undo.click();
  await expect(three).toHaveCount(3);
});

test("a new version that differs only in the middle gets its own id", async ({ page }) => {
  await page.goto("/?scenario=lookalike");
  await page.getByTestId("your-name").fill("Evan");
  await page.getByTestId("your-name").press("Enter");
  await page.getByTestId("open-folder").click();
  await shot(page, "sh020_light").click();
  // Until v003 has been read through, it looks like another copy of v002.
  await expect(tabs(page)).toHaveText(["v001", "v002"]);
  await expect(tabs(page)).toHaveText(["v001", "v002", "v003"]);
});

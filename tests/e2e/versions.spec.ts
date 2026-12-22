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
  await expect(page.getByTestId("version-row").nth(1)).toContainText("1 more copy");
});

test("a question about a file is answered once", async ({ page }) => {
  await open(page);
  await expect(shot(page, "sh080_anim · slower")).toBeVisible();
  await page.getByTestId("maybe").locator(".left-out-head").click();
  await expect(page.getByTestId("maybe-row")).toContainText("Same shot as sh080_anim?");
  await page.getByRole("button", { name: "Same shot", exact: true }).click();
  await expect(page.getByTestId("maybe")).toHaveCount(0);
  await expect(shot(page, "sh080_anim · slower")).toHaveCount(0);
  await shot(page, "sh080_anim").click();
  await expect(tabs(page)).toHaveText(["v001", "v002"]);
});

test("combine, renumber, separate and go back to automatic; it lasts", async ({ page }) => {
  await open(page);
  await shot(page, "sh080_anim").click();
  await page.getByTestId("edit-versions").click();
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
  await dialog.getByTestId("automatic").click();
  await expect(dialog.getByTestId("automatic")).toHaveCount(0);
  await expect(dialog.getByLabel("Version number of sh080_performance_v003.mov")).toHaveValue("3");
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

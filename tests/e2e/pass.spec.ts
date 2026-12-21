import { expect, test, type Page } from "@playwright/test";

// 0.2: only reviewable files, preparing progress, resizable panels, zoom,
// guides, go to a frame, full screen, compare any two, play through, @mentions.

async function openDemo(page: Page, name = "Evan", query = "") {
  await page.goto(`/${query}`);
  await page.getByTestId("your-name").fill(name);
  await page.getByTestId("your-name").press("Enter");
  await page.getByTestId("open-folder").click();
  await expect(page.getByTestId("shot").first()).toBeVisible();
}

async function pickShot(page: Page, name: string) {
  await page.locator(`[data-shot="${name}"]`).click();
  await expect(page.getByTestId("frame-canvas").first()).toHaveAttribute("data-ready", "yes");
}

test("only files that can be reviewed are listed, and preparing shows progress", async ({ page }) => {
  await openDemo(page, "Evan", "?scenario=pending");
  // Sound-only and broken files are folded away at the bottom, with why.
  await expect(page.getByTestId("left-out")).toContainText("2 files can't be reviewed");
  await expect(page.locator('[data-shot="temp_vo"]')).toHaveCount(0);
  await page.getByTestId("left-out").getByRole("button").first().click();
  await expect(page.getByTestId("left-out-row")).toHaveCount(2);
  await expect(page.getByTestId("left-out")).toContainText("Sound only");
  // The one being made shows a bar and a percentage; the rest wait in line.
  await expect(page.getByTestId("prep-head")).toContainText(/Preparing .*\d+%/);
  await expect(page.locator(".shot .prep-bar").first()).toBeVisible();
  await expect(page.locator(".shot", { hasText: "Up next" })).toHaveCount(1);
  const waiting = page.locator(".shot", { hasText: /In line · \d ahead/ }).first();
  const name = await waiting.getAttribute("data-shot");
  await waiting.click();
  await expect(page.getByTestId("stage-wait")).toContainText("In line to prepare");
  await page.getByTestId("prepare-next").click();
  await expect(page.getByTestId("stage-wait")).toContainText("Up next");
  await expect(page.locator(`[data-shot="${name}"]`)).toContainText("Up next");
});

test("zoom, guides, go to a timecode and full screen", async ({ page }) => {
  await openDemo(page);
  await pickShot(page, "sh020_light");
  await page.keyboard.press("=");
  await expect(page.getByTestId("zoom-chip")).toContainText("%");
  await page.keyboard.press("z");
  await expect(page.getByTestId("zoom-chip")).toHaveCount(0);

  await page.getByTestId("guides-menu").click();
  await page.getByTestId("matte-2.39").click();
  await expect(page.getByTestId("guides-overlay").first()).toBeVisible();
  await page.keyboard.press("Shift+G");
  await expect(page.getByTestId("guides-overlay")).toHaveCount(0);

  // sh020 starts at 01:00:10:00 at 24 fps: 01:00:11:00 is frame 25.
  await page.keyboard.press("g");
  await page.getByTestId("jump-input").fill("01:00:11:00");
  await page.getByTestId("jump-input").press("Enter");
  await expect(page.getByTestId("frame-number")).toHaveText("25");
  await page.getByTestId("jump-open").click();
  await page.getByTestId("jump-input").fill("+5");
  await page.getByTestId("jump-input").press("Enter");
  await expect(page.getByTestId("frame-number")).toHaveText("30");

  await page.keyboard.press("f");
  await expect(page.locator(".project.is-full")).toHaveCount(1);
  await expect(page.getByTestId("notes-panel")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(page.locator(".project.is-full")).toHaveCount(0);
});

test("panels resize and remember their width", async ({ page }) => {
  await openDemo(page);
  await pickShot(page, "sh010_anim");
  const edge = await page.getByTestId("resize-list").boundingBox();
  await page.mouse.move(edge!.x + 3, edge!.y + 200);
  await page.mouse.down();
  await page.mouse.move(edge!.x + 103, edge!.y + 200, { steps: 4 });
  await page.mouse.up();
  const width = () => page.evaluate(() => JSON.parse(localStorage.getItem("cerno:prefs") ?? "{}").listWidth as number);
  await expect.poll(width).toBeGreaterThan(330);
  await page.getByTestId("resize-list").dblclick();
  await expect.poll(width).toBe(248);
});

test("compare with another shot, and play the list through", async ({ page }) => {
  await openDemo(page);
  await pickShot(page, "sh010_anim");
  await page.getByTestId("compare").click();
  await page.getByTestId("compare-elsewhere").getByRole("button", { name: "sh020_light v002" }).click();
  await expect(page.getByTestId("frame-canvas")).toHaveCount(2);

  await page.getByTestId("compare").click();
  await page.getByRole("button", { name: /Stop comparing/ }).click();
  await page.getByTestId("play-all").click();
  await page.keyboard.press("End");
  await page.keyboard.press("Home");
  await page.keyboard.press("End");
  for (let i = 0; i < 6; i += 1) await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Space");
  await expect(page.getByTestId("shot-title")).toContainText("sh020_light", { timeout: 10_000 });
});

test("@mention a teammate: they see it on the shot and get told", async ({ page }) => {
  await openDemo(page, "Gabe");
  await pickShot(page, "sh010_anim");
  await page.getByTestId("note-input").fill("@Evan the sky is too warm here");
  await page.getByTestId("note-input").press("Enter");
  await expect(page.getByTestId("note")).toHaveCount(1);

  // Evan's computer: a new device key, same folder (notes files stay).
  await page.evaluate(() => {
    localStorage.removeItem("cerno:mock:secret");
    localStorage.removeItem("cerno:mock:config");
    localStorage.removeItem("cerno:read");
  });
  await openDemo(page, "Evan");
  await expect(page.locator('[data-shot="sh010_anim"]').getByTestId("mentioned")).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as { cernoNotified?: { title: string }[] }).cernoNotified?.map((n) => n.title) ?? [])).toEqual(["Gabe mentioned you"]);

  await pickShot(page, "sh010_anim");
  await expect(page.locator(".note.is-for-me .mention.is-me")).toHaveText("@Evan");
  await page.getByTestId("notes-for-me").click();
  await expect(page.getByTestId("note")).toHaveCount(1);

  // Writing back: "@Ga" lists Gabe; Enter picks him.
  await page.getByTestId("note-input").fill("");
  await page.getByTestId("note-input").pressSequentially("On it @Ga");
  await expect(page.getByTestId("mention-list")).toContainText("Gabe");
  await page.getByTestId("note-input").press("Enter");
  await expect(page.getByTestId("note-input")).toHaveValue("On it @Gabe ");
  await page.getByTestId("note-input").press("Enter");
  await page.locator(".seg button", { hasText: "All" }).click();
  await expect(page.getByTestId("mention").filter({ hasText: "@Gabe" })).toHaveCount(1);
});

test("one click saves a PDF summary, and the drawn frames as a ZIP", async ({ page }) => {
  await openDemo(page);
  await pickShot(page, "sh010_anim");
  await page.getByTestId("note-input").fill("Ease into the hold");
  await page.getByTestId("note-input").press("Enter");
  await expect(page.getByTestId("note")).toHaveCount(1);
  const save = async (id: string) => {
    await page.getByTestId("more").click();
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId(id).click()]);
    const path = await dl.path();
    const { readFileSync } = await import("node:fs");
    return { name: dl.suggestedFilename(), head: readFileSync(path).subarray(0, 8).toString("latin1") };
  };
  const pdf = await save("export-pdf");
  expect(pdf.name).toBe("Two Embers shots review.pdf");
  expect(pdf.head.startsWith("%PDF-1.4")).toBe(true);
  const frames = await save("export-frames");
  expect(frames.name).toBe("Two Embers shots frames.zip");
  expect(frames.head.startsWith("PK")).toBe(true);
});

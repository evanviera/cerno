import { expect, test, type Page } from "@playwright/test";

// Drawing tools and keyboard shortcuts, in the browser build.

async function openDemo(page: Page, name = "Evan") {
  await page.goto("/");
  await page.getByTestId("your-name").fill(name);
  await page.getByTestId("your-name").press("Enter");
  await page.getByTestId("open-folder").click();
  await expect(page.getByTestId("shot").first()).toBeVisible();
}

async function pickShot(page: Page, name: string) {
  await page.locator(`[data-shot="${name}"]`).click();
  await expect(page.getByTestId("frame-canvas").first()).toHaveAttribute("data-ready", "yes");
}

/** Drag across the frame, in frame units (0-1). */
async function drag(page: Page, from: [number, number], to: [number, number]) {
  const b = (await page.getByTestId("draw-layer").boundingBox())!;
  await page.mouse.move(b.x + b.width * from[0], b.y + b.height * from[1]);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * to[0], b.y + b.height * to[1], { steps: 8 });
  await page.mouse.up();
}

async function addNote(page: Page, text: string) {
  await page.getByTestId("note-input").fill(text);
  await page.getByTestId("note-input").press("Enter");
  await expect(page.getByTestId("note").filter({ hasText: text })).toBeVisible();
  await page.getByTestId("note-input").blur();
}

const own = (page: Page) => page.getByTestId("own-strokes").locator("path, text");
const saved = (page: Page) => page.locator("[data-testid=draw-layer] > g:not([data-testid]) path");

test("erase, move, recolor, undo and redo strokes", async ({ page }) => {
  await openDemo(page);
  await pickShot(page, "sh020_light");
  await page.keyboard.press("d");
  await drag(page, [0.2, 0.2], [0.6, 0.2]);
  await drag(page, [0.2, 0.5], [0.6, 0.5]);
  await drag(page, [0.2, 0.8], [0.6, 0.8]);
  await expect(own(page)).toHaveCount(3);

  // The eraser takes whole strokes: one drag across two of them is one undo.
  await page.keyboard.press("e");
  await drag(page, [0.4, 0.1], [0.4, 0.6]);
  await expect(own(page)).toHaveCount(1);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(own(page)).toHaveCount(3);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(own(page)).toHaveCount(1);

  // Move the one that's left, change its color, then take it away.
  await page.keyboard.press("v");
  const before = await own(page).getAttribute("d");
  await drag(page, [0.4, 0.8], [0.5, 0.4]);
  await expect(own(page)).not.toHaveAttribute("d", before!);
  await expect(page.locator(".stroke-box")).toBeVisible();
  const was = await own(page).getAttribute("stroke");
  // At this width, color and thickness are behind one button.
  await page.getByTestId("ink-menu").click();
  await page.locator(".menu .swatch:not(.is-on)").first().click();
  await expect(own(page)).not.toHaveAttribute("stroke", was!);
  await page.keyboard.press("Delete");
  await expect(own(page)).toHaveCount(0);
  await page.getByTestId("undo").click();
  await page.getByTestId("undo").click();
  await page.getByTestId("undo").click();
  await expect(own(page)).toHaveAttribute("d", before!);
  // Esc puts the tool away.
  await page.keyboard.press("Escape");
  await expect(page.locator(".draw-layer.is-drawing")).toHaveCount(0);
});

test("change the drawing on a saved note", async ({ page }) => {
  await openDemo(page);
  await pickShot(page, "sh020_light");
  for (let i = 0; i < 5; i += 1) await page.keyboard.press("ArrowRight");
  await page.keyboard.press("d");
  await drag(page, [0.2, 0.2], [0.6, 0.2]);
  await drag(page, [0.2, 0.6], [0.6, 0.6]);
  await addNote(page, "Darker here");
  await expect(saved(page)).toHaveCount(2);

  // From another frame, "Edit drawing" goes back to the note's.
  await page.keyboard.press("Home");
  await expect(saved(page)).toHaveCount(0);
  await page.getByTestId("edit-drawing").click();
  await expect(page.getByTestId("changing-drawing")).toContainText("frame 6");
  await expect(own(page)).toHaveCount(2);
  await page.keyboard.press("e");
  await drag(page, [0.4, 0.5], [0.4, 0.7]);
  await page.getByTestId("save-drawing").click();
  await expect(page.getByTestId("changing-drawing")).toHaveCount(0);
  await expect(saved(page)).toHaveCount(1);

  // The eraser on a saved drawing picks it up too, and Cancel leaves it alone.
  await page.keyboard.press("e");
  await drag(page, [0.4, 0.1], [0.4, 0.3]);
  await expect(page.getByTestId("changing-drawing")).toBeVisible();
  await expect(own(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(saved(page)).toHaveCount(1);
  await page.reload();
  await pickShot(page, "sh020_light");
  await page.getByTestId("note").first().locator(".note-head").click();
  await expect(saved(page)).toHaveCount(1);
});

test("a drawing holds until the next one, and ghosts show while drawing", async ({ page }) => {
  await openDemo(page);
  await pickShot(page, "sh020_light");
  await page.keyboard.press("d");
  await drag(page, [0.2, 0.2], [0.6, 0.2]);
  await addNote(page, "First");
  await expect(saved(page)).toHaveCount(1);
  for (let i = 0; i < 4; i += 1) await page.keyboard.press("ArrowRight");
  await expect(saved(page)).toHaveCount(0);
  // With a pen in hand, the drawing four frames back shows faintly.
  await page.keyboard.press("d");
  await expect(saved(page)).toHaveCount(1);
  await expect(page.locator("[data-testid=draw-layer] > g[opacity='0.3']")).toHaveCount(1);
  await page.keyboard.press("d");
  await expect(saved(page)).toHaveCount(0);

  await page.getByTestId("drawings-menu").click();
  await page.getByTestId("hold--1").click();
  await expect(saved(page)).toHaveCount(1);
  await expect(page.locator("[data-testid=draw-layer] > g[opacity='1']")).toHaveCount(1);
});

test("change a shortcut from the Keyboard Shortcuts sheet", async ({ page }) => {
  await openDemo(page);
  await pickShot(page, "sh020_light");
  await page.keyboard.press("?");
  const sheet = page.getByTestId("shortcuts");
  await expect(sheet).toBeVisible();
  const row = sheet.locator(".shortcut").filter({ hasText: "Draw on the frame" });
  await row.locator(".key").first().click();
  await page.keyboard.press("b");
  await expect(row.locator(".key").first()).toHaveText("B");
  // A key another command has moves here, and the sheet says so.
  await row.locator(".key.is-add").click();
  await page.keyboard.press("j");
  await expect(page.getByTestId("keys-note")).toContainText("Play backward");
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);

  await page.keyboard.press("d");
  await expect(page.locator(".draw-layer.is-drawing")).toHaveCount(0);
  await page.keyboard.press("b");
  await expect(page.locator(".draw-layer.is-drawing")).toBeVisible();
  await expect(
    page
      .locator(".tool-btn, .icon-btn")
      .filter({ has: page.locator("svg") })
      .and(page.locator('[title="Pen (B)"]'))
  ).toBeVisible();

  // It's this person's own, and it's still there after a reload.
  await page.reload();
  await pickShot(page, "sh020_light");
  await page.keyboard.press("j");
  await expect(page.locator(".draw-layer.is-drawing")).toBeVisible();
  await page.keyboard.press("?");
  await sheet.getByRole("button", { name: "Reset all" }).click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("b");
  await expect(page.locator(".draw-layer.is-drawing")).toBeVisible();
  await page.keyboard.press("d");
  await expect(page.locator(".draw-layer.is-drawing")).toHaveCount(0);
});

import { expect, test, type Browser, type Page } from "@playwright/test";

// Live sessions between two copies of the app (tests/e2e/review.spec.ts checks
// that followers stay on the leader's frame): who's ready, and drawing together.

// Everyone here shares the demo project's room: leave it before the next test.
test.afterEach(async ({ browser }) => {
  for (const c of browser.contexts()) await c.close();
});

async function openAs(browser: Browser, name: string, scenario = "") {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await page.goto(`/${scenario ? `?scenario=${scenario}` : ""}`);
  await page.getByTestId("your-name").fill(name);
  await page.getByTestId("your-name").press("Enter");
  await page.getByTestId("open-folder").click();
  await expect(page.getByTestId("shot").first()).toBeVisible();
  return page;
}

async function pickShot(page: Page, name: string) {
  await page.locator(`[data-shot="${name}"]`).click();
  await expect(page.getByTestId("frame-canvas").first()).toHaveAttribute("data-ready", "yes");
}

async function together(browser: Browser, scenario = "") {
  const lead = await openAs(browser, "Evan");
  const other = await openAs(browser, "Gabe", scenario);
  await pickShot(lead, "sh030_fx");
  await lead.getByTestId("session").click();
  await lead.getByTestId("start-session").click();
  await other.getByTestId("join-session").click({ timeout: 15_000 });
  await expect(other.getByTestId("shot-title")).toHaveText("sh030_fx", { timeout: 15_000 });
  return { lead, other };
}

test("a session says who's ready, and gets its review copies first", async ({ browser }) => {
  // Gabe's review copies are online only until the session brings them down.
  const { lead, other } = await together(browser, "cloud");
  await expect(lead.getByTestId("live-ready")).toHaveText("1 of 2 ready");
  await expect(other.getByTestId("live-getting")).toContainText("Getting the review copy");
  await expect(other.getByTestId("live-ready")).toHaveText("1 of 2 ready");
  await expect(lead.getByTestId("live-ready")).toHaveText("Everyone's ready", { timeout: 15_000 });
  await expect(other.getByTestId("live-getting")).toHaveCount(0);
  await expect(other.getByTestId("live-ready")).toHaveText("Everyone's ready");
});

test("a drawing in progress shows for everyone, and an undo takes it away", async ({ browser }) => {
  const { lead, other } = await together(browser);
  await lead.keyboard.press("d");
  const box = (await lead.getByTestId("draw-layer").boundingBox())!;
  for (const y of [0.3, 0.6]) {
    await lead.mouse.move(box.x + box.width * 0.3, box.y + box.height * y);
    await lead.mouse.down();
    await lead.mouse.move(box.x + box.width * 0.6, box.y + box.height * y, { steps: 6 });
    await lead.mouse.up();
  }
  const strokes = other.getByTestId("draw-layer").locator("path");
  await expect(strokes).toHaveCount(2);
  await lead.keyboard.press("ControlOrMeta+z");
  await expect(strokes).toHaveCount(1);
  await lead.getByTestId("note-input").fill("Hotter here");
  await lead.getByTestId("note-input").press("Enter");
  // Saved: it's a note now, not a drawing in progress.
  await expect(strokes).toHaveCount(0);
});

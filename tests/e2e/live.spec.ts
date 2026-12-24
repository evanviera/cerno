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

/** Evan with a client link made, and Dana with it open in a browser. */
async function withClient(browser: Browser) {
  const team = await openAs(browser, "Evan");
  await pickShot(team, "sh010_anim");
  await team.getByTestId("share").click();
  await team.getByTestId("make-link").click();
  const url = await team.getByTestId("share-url").inputValue({ timeout: 60_000 });
  await team.keyboard.press("Escape");
  const client = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await client.goto(url);
  await client.getByTestId("client-name").fill("Dana");
  await client.getByTestId("client-name").press("Enter");
  await expect(client.getByTestId("frame-canvas")).toHaveAttribute("data-ready", "yes", { timeout: 30_000 });
  return { team, client };
}

const frameOf = async (page: Page) => Number((await page.getByTestId("frame-number").textContent())!.split("/")[0]);

test("both sides press Session: the team is asked over to the client's", async ({ browser }) => {
  const { team, client } = await withClient(browser);
  await team.getByTestId("session").click();
  await team.getByTestId("start-session").click();
  await expect(team.getByTestId("live-banner")).toContainText("You're leading");
  await client.getByTestId("session").click();
  await client.getByTestId("start-session").click();

  await expect(team.getByTestId("link-invite")).toContainText("Dana started a session", { timeout: 15_000 });
  await team.getByTestId("join-link").click();
  await expect(team.getByTestId("live-banner")).toContainText("Following Dana", { timeout: 15_000 });
  await expect(client.getByTestId("live-banner")).toContainText("Evan following", { timeout: 15_000 });
  await client.keyboard.press("Home");
  for (let i = 0; i < 7; i += 1) await client.keyboard.press("ArrowRight");
  const at = await frameOf(client);
  await expect.poll(() => frameOf(team), { timeout: 10_000 }).toBe(at);

  // When it's over, Evan is back with the team.
  await client.getByRole("button", { name: "End session" }).click();
  await expect(team.getByTestId("link-room")).toHaveCount(0);
  await expect(team.getByTestId("live-banner")).toHaveCount(0);
  await team.getByTestId("session").click();
  await expect(team.getByTestId("start-session")).toBeEnabled();
});

test("start a session with a client link from the Session menu", async ({ browser }) => {
  const { team, client } = await withClient(browser);
  // Evan is on a shot the link doesn't have: the session starts on one it does.
  await pickShot(team, "sh030_fx");
  await team.getByTestId("session").click();
  await expect(team.getByTestId("link-session").first()).toContainText("Dana here", { timeout: 15_000 });
  await team.getByTestId("link-session").first().click();
  await expect(team.getByTestId("shot-title")).toHaveText("sh010_anim");
  await client.getByTestId("join-session").click({ timeout: 15_000 });
  await expect(team.getByTestId("live-banner")).toContainText("Dana following", { timeout: 15_000 });
  await team.keyboard.press("Home");
  for (let i = 0; i < 9; i += 1) await team.keyboard.press("ArrowRight");
  const at = await frameOf(team);
  await expect.poll(() => frameOf(client), { timeout: 10_000 }).toBe(at);
  await team.getByRole("button", { name: "End session" }).click();
  await expect(client.getByTestId("live-banner")).toHaveCount(0);
});

/** A teammate on another computer, with the same project folder. */
async function teammate(browser: Browser, of: Page, name: string) {
  const files = await of.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith("cerno:mock:file:")));
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript((all) => all.forEach(([k, v]) => localStorage.setItem(k, v)), files);
  const page = await context.newPage();
  await page.goto("/");
  await page.getByTestId("your-name").fill(name);
  await page.getByTestId("your-name").press("Enter");
  await page.getByTestId("open-folder").click();
  await expect(page.getByTestId("shot").first()).toBeVisible();
  return page;
}

test("a session with a client link is open to the team too", async ({ browser }) => {
  const { team, client } = await withClient(browser);
  const mate = await teammate(browser, team, "Gabe");
  await team.getByTestId("session").click();
  await team.getByTestId("link-session").first().click();
  await client.getByTestId("join-session").click({ timeout: 15_000 });
  await expect(mate.getByTestId("link-invite")).toContainText("Evan is leading a review with the client link", { timeout: 15_000 });
  await mate.getByTestId("join-link").click();
  await expect(team.getByTestId("live-banner")).toContainText("Gabe", { timeout: 15_000 });
  await expect(team.getByTestId("live-banner")).toContainText("Dana");
  await team.keyboard.press("Home");
  for (let i = 0; i < 5; i += 1) await team.keyboard.press("ArrowRight");
  const at = await frameOf(team);
  await expect.poll(() => frameOf(client), { timeout: 10_000 }).toBe(at);
  await expect.poll(() => frameOf(mate), { timeout: 10_000 }).toBe(at);
});

test("a client link let into a running team session: the team comes along", async ({ browser }) => {
  const { team, client } = await withClient(browser);
  const mate = await teammate(browser, team, "Gabe");
  await team.getByTestId("session").click();
  await team.getByTestId("start-session").click();
  await mate.getByTestId("join-session").click({ timeout: 15_000 });
  await expect(team.getByTestId("live-banner")).toContainText("Gabe following", { timeout: 15_000 });
  await team.getByTestId("session").click();
  await team.getByTestId("let-in").first().click();
  await client.getByTestId("join-session").click({ timeout: 15_000 });
  // Gabe clicked nothing more.
  await expect(mate.getByTestId("link-room")).toContainText("Open to the team and the client link", { timeout: 15_000 });
  await expect(team.getByTestId("live-banner")).toContainText("Gabe", { timeout: 15_000 });
  await expect(team.getByTestId("live-banner")).toContainText("Dana");
  // Leaving is leaving: nobody pulls Gabe back in.
  await mate.getByRole("button", { name: "Leave" }).click();
  await expect(mate.getByTestId("link-invite")).toBeVisible({ timeout: 15_000 });
  await expect(team.getByTestId("live-banner")).not.toContainText("Gabe", { timeout: 15_000 });
});

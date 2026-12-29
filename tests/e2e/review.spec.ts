import { expect, test, type Page } from "@playwright/test";
import { scrubBench } from "../../src/selftest/bench";

// The review app in the browser build: the demo project stands in for a
// review folder (public/demo, scripts/make-demo-media.mjs).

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

async function frameIs(page: Page, n: number) {
  await expect(page.getByTestId("frame-number")).toHaveText(String(n + 1));
}

/** The middle pixel's red value (the frame chart is grey). */
function centerRed(page: Page) {
  return page.getByTestId("frame-canvas").evaluate((c: HTMLCanvasElement) => {
    const d = c.getContext("2d")!.getImageData(Math.floor(c.width / 2), Math.floor(c.height / 2), 1, 1).data;
    return d[0];
  });
}

test("lists shots with their versions", async ({ page }) => {
  await openDemo(page);
  await expect(page.locator('[data-shot="sh010_anim"]')).toContainText("3 versions");
  await pickShot(page, "sh010_anim");
  await expect(page.getByTestId("version")).toHaveText(["v001", "v002", "v003"]);
  await expect(page.locator(".version.is-on")).toHaveText("v003");
});

test("every frame is the right frame", async ({ page }) => {
  await openDemo(page);
  await pickShot(page, "frame_chart");
  await frameIs(page, 0);
  // Brightness in the chart is 32 + (frame * 5 mod 192), in video levels.
  const expected = (n: number) => Math.round(((32 + ((n * 5) % 192)) - 16) * (255 / 219));
  let at = 0;
  for (const target of [1, 11, 12, 13, 37, 60, 95, 119, 50, 3]) {
    if (target > at) for (let i = at; i < target; i += 1) await page.keyboard.press("ArrowRight");
    else for (let i = at; i > target; i -= 1) await page.keyboard.press("ArrowLeft");
    at = target;
    await frameIs(page, target);
    await expect.poll(() => centerRed(page), { message: `frame ${target}` }).toBeGreaterThan(expected(target) - 6);
    expect(Math.abs((await centerRed(page)) - expected(target))).toBeLessThanOrEqual(6);
  }
});

test("dragging the playhead keeps the picture moving, and lands on the exact frame", async ({ page }) => {
  await openDemo(page);
  await pickShot(page, "frame_chart");
  // Long cuts outgrow the readout's minimum width; take it away so the frame number's digits count here too.
  await page.addStyleTag({ content: ".timeline-read { min-width: 0 !important; }" });
  const r = await page.evaluate(scrubBench, { quick: true });
  console.log(JSON.stringify(r));
  for (const d of r.drags) {
    // A new picture several times a second while the pointer moves, never frozen until it stops.
    expect(d.pictures, d.name).toBeGreaterThan(3);
    expect(d.longestStill, d.name).toBeLessThan(400);
    // The playhead and frame number follow the pointer at once, whatever the picture is doing.
    expect(d.headBehind, d.name).toBeLessThanOrEqual(1);
    expect(d.barShift, d.name).toBe(0);
  }
  expect(r.steps.landed).toBe(true);
  // A click lands on the exact frame at once, not after the drag's rest timer.
  expect(Math.max(...r.clicks)).toBeLessThan(80);
  // Where the pointer let go is the frame on screen, and it's the exact frame.
  const expected = (n: number) => Math.round(((32 + ((n * 5) % 192)) - 16) * (255 / 219));
  const at = Number(await page.getByTestId("frame-number").textContent()) - 1;
  await expect.poll(async () => Math.abs((await centerRed(page)) - expected(at))).toBeLessThanOrEqual(6);
});

test("a note with a drawing stays on its frame", async ({ page }) => {
  await openDemo(page);
  await pickShot(page, "sh020_light");
  for (let i = 0; i < 10; i += 1) await page.keyboard.press("ArrowRight");
  await frameIs(page, 10);
  await page.keyboard.press("d");
  const box = (await page.getByTestId("draw-layer").boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator(".composer-strokes")).toContainText("1 stroke");
  await page.getByTestId("note-input").fill("Lift the shadows here");
  await page.getByTestId("note-input").press("Enter");
  const note = page.getByTestId("note").first();
  await expect(note).toContainText("Lift the shadows here");
  await expect(note.locator(".note-frame")).toHaveText("01:00:10:1011");
  await expect(note.locator(".note-drawn")).toBeVisible();
  // It's in the folder, so it's still there after a reload.
  await page.reload();
  await pickShot(page, "sh020_light");
  await expect(page.getByTestId("note").first()).toContainText("Lift the shadows here");
  // Clicking it goes to its frame.
  await page.getByTestId("note").first().locator(".note-head").click();
  await frameIs(page, 10);
});

test("approve a version and compare it with the last one", async ({ page }) => {
  await openDemo(page);
  await pickShot(page, "sh010_anim");
  await page.keyboard.press("Shift+A");
  await expect(page.getByTestId("status")).toContainText("Approved");
  await page.keyboard.press("c");
  await expect(page.getByTestId("compare")).toContainText("Comparing");
  await expect(page.locator(".wipe-handle")).toBeVisible();
  await page.keyboard.press("c");
  await expect(page.getByTestId("compare")).toContainText("Compare");
});

test("a live session keeps everyone on the leader's frame", async ({ browser }) => {
  const a = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const b = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await openDemo(a, "Evan");
  await openDemo(b, "Gabe");
  await pickShot(a, "sh030_fx");
  await pickShot(b, "frame_chart");
  await a.getByTestId("session").click();
  await a.getByTestId("start-session").click();
  await expect(b.getByTestId("join-session")).toBeVisible({ timeout: 15_000 });
  await b.getByTestId("join-session").click();
  // Gabe follows Evan to his shot and frame.
  await expect(b.getByTestId("shot-title")).toHaveText("sh030_fx", { timeout: 15_000 });
  for (let i = 0; i < 25; i += 1) await a.keyboard.press("ArrowRight");
  await frameIs(a, 25);
  await frameIs(b, 25);
  await a.keyboard.press("Space");
  await a.waitForTimeout(1500);
  await a.keyboard.press("Space");
  const leader = Number((await a.getByTestId("frame-number").textContent())!.split("/")[0]);
  await expect.poll(async () => Number((await b.getByTestId("frame-number").textContent())!.split("/")[0]), { timeout: 10_000 }).toBe(leader);
});

test("a client reviews from a link, and answers come back", async ({ page, browser }) => {
  await openDemo(page);
  await pickShot(page, "sh010_anim");
  await page.getByTestId("share").click();
  await page.getByTestId("make-link").click();
  const url = await page.getByTestId("share-url").inputValue({ timeout: 60_000 });
  expect(url).toMatch(/\/s\/[A-Za-z0-9_-]{16}#[0-9a-f]{64}$/);
  await page.keyboard.press("Escape");

  const client = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await client.goto(url);
  await client.getByTestId("client-name").fill("Dana");
  await client.getByTestId("client-name").press("Enter");
  await expect(client.getByTestId("frame-canvas")).toHaveAttribute("data-ready", "yes", { timeout: 30_000 });
  await client.keyboard.press("ArrowRight");
  await client.getByTestId("note-input").fill("Can the glow be warmer?");
  await client.getByTestId("note-input").press("Enter");
  await client.getByTestId("approve").click();
  await expect(client.getByTestId("status")).toContainText("Approved");

  // The team's app brings the client's note into the folder.
  await expect(page.getByTestId("note").filter({ hasText: "Can the glow be warmer?" })).toBeVisible({ timeout: 40_000 });
  await expect(page.getByTestId("note").first().locator(".chip")).toHaveText("Client");
  await page.getByTestId("note").first().getByRole("button", { name: "Reply" }).click();
  await page.locator(".reply-input").fill("Yes, in v004.");
  await page.locator(".reply-input").press("Enter");

  // And the answer reaches the client.
  await expect(client.locator(".replies")).toContainText("Yes, in v004.", { timeout: 60_000 });
});

test("a link opens its frame once, copies as a web link, and says so when the folder isn't here", async ({ page, context, browserName }) => {
  // WebKit has no permission for writing: it always may, on a click.
  await context.grantPermissions(browserName === "chromium" ? ["clipboard-read", "clipboard-write"] : ["clipboard-read"]);
  const project = "project_00000000000000d1";
  await page.addInitScript((id) => {
    localStorage.setItem("cerno:mock:file:/demo/Lamplight shots:cerno-data/project.json", JSON.stringify({ format: 1, id, name: "Lamplight shots", live: "0".repeat(64) }));
  }, project);
  await openDemo(page);
  const other = await page.evaluate(async () => {
    const m = (await (await fetch("/demo/manifest.json")).json()) as { ids: Record<string, string> };
    return m.ids["sh010/sh010_anim_v002.mov"];
  });

  await page.goto(`/?link=${encodeURIComponent(`cerno://open/${project}/${other}?frame=12`)}`);
  await expect(page.getByTestId("frame-canvas").first()).toHaveAttribute("data-ready", "yes");
  await frameIs(page, 12);
  await expect(page.locator(".version.is-on")).toHaveText("v002");
  // Stepping away and back doesn't jump to the link's frame again.
  await page.keyboard.press("ArrowRight");
  await frameIs(page, 13);

  await page.getByTestId("more").click();
  await page.getByRole("button", { name: "Copy link to this frame" }).click();
  await expect(page.locator(".toast")).toHaveText("Link copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`https://forme.md/open/cerno/${project}/${other}?frame=13#name=Lamplight+shots`);

  await page.goto(`/?link=${encodeURIComponent("cerno://open/project_00000000000000ff/3f9c0a7e12b45d68?frame=1")}`);
  await expect(page.getByRole("dialog", { name: "That project isn't here yet" })).toBeVisible();
});

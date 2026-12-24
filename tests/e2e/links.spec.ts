import { expect, test, type Page } from "@playwright/test";

// Client links for long cuts: the link is made in the background, and the
// client's browser plays while it downloads (public/demo's six-minute cut:
// frame n shows chart frame n % 120, and its sound is on its own).

const expected = (n: number) => Math.round((32 + (((n % 120) * 5) % 192) - 16) * (255 / 219));

/** What's on screen: the frame number, the picture's middle pixel, and where the sound is (in frames). */
const now = (page: Page) =>
  page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('[data-testid="frame-canvas"]')!;
    const red = c.getContext("2d")!.getImageData(c.width / 2, c.height / 2, 1, 1).data[0];
    const el = [...(window as unknown as { heard: Set<HTMLMediaElement> }).heard][0];
    return { frame: Number(c.dataset.frame), red, sound: el && !el.paused && el.readyState >= 3 ? el.currentTime * 24 : null };
  });

async function openLong(page: Page) {
  await page.goto("/?scenario=long");
  await page.getByTestId("your-name").fill("Evan");
  await page.getByTestId("your-name").press("Enter");
  await page.getByTestId("open-folder").click();
  await page.locator('[data-shot="long_cut"]').click();
  await expect(page.getByTestId("frame-canvas").first()).toHaveAttribute("data-ready", "yes");
}

test("a client plays a long cut while it downloads", async ({ page, browser, browserName }) => {
  await openLong(page);
  await page.getByTestId("share").click();
  await expect(page.locator(".dialog")).toContainText("45 MB");
  await page.getByTestId("make-link").click();
  const url = await page.getByTestId("share-url").inputValue({ timeout: 40_000 });

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(() => {
    const heard = new Set<HTMLMediaElement>();
    Object.assign(window, { heard });
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      heard.add(this);
      return play.call(this);
    };
  });
  const client = await context.newPage();
  let got = 0;
  // Only Chromium can slow a connection down and count what comes through it.
  if (browserName === "chromium") {
    const net = await context.newCDPSession(client);
    net.on("Network.dataReceived", (e) => (got += e.dataLength));
    await net.send("Network.enable");
    await net.send("Network.emulateNetworkConditions", { offline: false, latency: 20, downloadThroughput: 3_000_000, uploadThroughput: 1_000_000 });
  }
  await client.goto(url);
  await client.getByTestId("client-name").fill("Dana");
  await client.getByTestId("client-name").press("Enter");
  await expect(client.getByTestId("frame-canvas")).toHaveAttribute("data-ready", "yes", { timeout: 20_000 });
  // The first picture took the start of the file, not all 47 MB of it.
  expect(got).toBeLessThan(12_000_000);

  // Far into the cut: the exact picture, then playing from there with the sound in step.
  const bar = (await client.getByTestId("timeline").boundingBox())!;
  await client.mouse.click(bar.x + bar.width * 0.7, bar.y + bar.height / 2);
  await expect.poll(async () => (await now(client)).frame, { timeout: 15_000 }).toBeGreaterThan(5000);
  const at = await now(client);
  expect(Math.abs(at.red - expected(at.frame))).toBeLessThanOrEqual(6);
  await client.keyboard.press("Space");
  await expect.poll(async () => (await now(client)).sound ?? 0, { timeout: 15_000 }).toBeGreaterThan(at.frame + 12);
  await client.waitForTimeout(500);
  const later = await now(client);
  expect(Math.abs(later.sound! - later.frame)).toBeLessThan(4);
  expect(Math.abs(later.red - expected(later.frame))).toBeLessThanOrEqual(6);
  await context.close();
});

test("keep working while a link is made, or stop it", async ({ page }) => {
  await openLong(page);
  // Hold the upload back so there's time to look.
  await page.route("**/api/shares/*/files/**", async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.continue().catch(() => {});
  });
  await page.getByTestId("share").click();
  await page.getByTestId("make-link").click();
  await expect(page.getByTestId("share-busy")).toBeVisible();
  await page.getByRole("button", { name: "Keep working" }).click();
  await expect(page.getByTestId("share")).toContainText("Sharing");
  await page.getByTestId("share").click();
  await page.getByTestId("share-busy").getByRole("button", { name: "Stop" }).click();
  await expect(page.getByTestId("make-link")).toBeVisible();
  await expect(page.getByTestId("share-link")).toHaveCount(0);
});

test("the Client links page: what was sent, whether it was opened, and taking it down", async ({ page, browser }) => {
  await page.goto("/");
  await page.getByTestId("your-name").fill("Evan");
  await page.getByTestId("your-name").press("Enter");
  await page.getByTestId("open-folder").click();
  await page.locator('[data-shot="sh010_anim"]').click();
  await expect(page.getByTestId("frame-canvas").first()).toHaveAttribute("data-ready", "yes");
  // Nothing sent yet: no button for it.
  await expect(page.getByTestId("links")).toHaveCount(0);
  await page.getByTestId("share").click();
  await page.getByTestId("make-link").click();
  const url = await page.getByTestId("share-url").inputValue({ timeout: 60_000 });
  await page.keyboard.press("Escape");

  await page.getByTestId("links").click();
  const link = page.getByTestId("client-link");
  await expect(link).toHaveCount(1);
  await expect(link).toContainText("Made by you today");
  await expect(link).toContainText("14 more days");
  await expect(link.getByTestId("link-version")).toContainText("sh010_anim");
  await expect(link.getByTestId("link-seen")).toHaveText("Not opened yet · No client notes");

  const client = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await client.goto(url);
  await client.getByTestId("client-name").fill("Dana");
  await client.getByTestId("client-name").press("Enter");
  await expect(client.getByTestId("frame-canvas")).toHaveAttribute("data-ready", "yes", { timeout: 30_000 });
  await client.getByTestId("note-input").fill("Lovely light here");
  await client.getByTestId("note-input").press("Enter");
  // Coming straight back is the same visit.
  await client.reload();
  await expect(client.getByTestId("frame-canvas")).toHaveAttribute("data-ready", "yes", { timeout: 30_000 });

  await expect(link.getByTestId("link-seen")).toContainText("Dana has it open now", { timeout: 15_000 });
  await expect(link.getByTestId("link-seen")).toContainText("Opened once, today at", { timeout: 30_000 });
  await expect(link.getByTestId("link-seen")).toContainText("1 note from Dana", { timeout: 30_000 });
  await expect(link.getByTestId("link-version")).toContainText("1 client note");

  // From another shot, one click goes to the version the client wrote on.
  await page.keyboard.press("Escape");
  await page.locator('[data-shot="sh020_light"]').click();
  await page.getByTestId("links").click();
  await link.getByTestId("link-version").click();
  await expect(page.getByTestId("shot-title")).toContainText("sh010_anim");
  await expect(page.getByTestId("note").filter({ hasText: "Lovely light here" })).toBeVisible();

  // Offline, it says the link still works instead of pretending.
  await page.getByTestId("links").click();
  await page.route("**/api/shares/*", (r) => (r.request().method() === "DELETE" ? r.abort() : r.continue()));
  await link.getByRole("button", { name: "Take down" }).click();
  await page.getByTestId("take-down").click();
  await expect(page.locator(".toast")).toContainText("still works");
  await expect(link).toHaveCount(1);
  await page.unroute("**/api/shares/*");
  await link.getByRole("button", { name: "Take down" }).click();
  await page.getByTestId("take-down").click();
  await expect(link).toHaveCount(0);
  await page.getByTestId("ended-links").click();
  await expect(link).toContainText("Taken down by Evan today");
  await expect(link).toContainText("1 note from Dana");
  await client.goto("about:blank");
  await client.goto(url);
  await expect(client.getByText("Can't open this review")).toBeVisible();
});

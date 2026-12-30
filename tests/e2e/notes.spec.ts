import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

// Where a note goes, notes from earlier versions, finding notes, exports of
// notes far apart, and the client page on a phone.

async function openDemo(page: Page, query = "") {
  await page.goto(`/${query}`);
  await page.getByTestId("your-name").fill("Evan");
  await page.getByTestId("your-name").press("Enter");
  await page.getByTestId("open-folder").click();
  await expect(page.getByTestId("shot").first()).toBeVisible();
}

async function pickShot(page: Page, name: string) {
  await page.locator(`[data-shot="${name}"]`).click();
  await ready(page);
}

const ready = (page: Page) => expect(page.getByTestId("frame-canvas").first()).toHaveAttribute("data-ready", "yes");
const onScreen = (page: Page) => page.getByTestId("frame-canvas").first().getAttribute("data-frame").then(Number);
const blur = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

test("a note goes on the frame where you started writing", async ({ page }) => {
  await openDemo(page);
  await pickShot(page, "sh010_anim");
  await page.keyboard.press("Space");
  await expect.poll(() => onScreen(page)).toBeGreaterThan(5);
  // Clicking into the note stops the picture.
  await page.getByTestId("note-input").click();
  await expect(page.locator('[data-testid="play"][title^="Play"]')).toBeVisible();
  await page.getByTestId("note-input").pressSequentially("Here", { delay: 60 });
  const at = await page.getByTestId("note-at").innerText();
  await expect(page.getByTestId("frame-number")).toHaveText(at);
  await blur(page);
  // Looking elsewhere before saving doesn't take the note along.
  await page.keyboard.press("Home");
  await expect(page.getByTestId("frame-number")).toHaveText("1");
  await expect(page.getByTestId("note-at")).toHaveText(at);
  await page.getByTestId("note-input").press("Enter");
  await expect(page.getByTestId("note").locator(".note-frame-n")).toHaveText(at);
  // Unless you say so.
  await page.getByTestId("note-input").fill("There");
  await blur(page);
  await page.keyboard.press("ArrowRight");
  await page.getByTestId("note-here").click();
  await expect(page.getByTestId("note-at")).toHaveText("2");
});

test("a note left on an earlier version is checked, answered and resolved from the new one", async ({ page }) => {
  await openDemo(page);
  await pickShot(page, "sh010_anim");
  await page.getByTestId("version").first().click();
  await ready(page);
  for (let i = 0; i < 12; i += 1) await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("frame-number")).toHaveText("13");
  await page.getByTestId("note-input").fill("The arm pops");
  await page.getByTestId("note-input").press("Enter");
  await blur(page);

  await page.getByTestId("version").last().click();
  await ready(page);
  await expect(page.getByTestId("open-count")).toHaveText("1 open");
  const old = page.locator(".earlier").getByTestId("note");
  await old.locator(".note-head").click();
  await expect(page.getByTestId("frame-number")).toHaveText("13");
  await expect(page.getByTestId("version").last()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Home");

  await old.getByTestId("see-earlier").click();
  await expect(page.getByTestId("version").first()).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("frame-number")).toHaveText("13");

  await page.getByTestId("version").last().click();
  await ready(page);
  await old.getByRole("button", { name: "Reply" }).click();
  await page.locator(".reply-input").fill("Fixed here");
  await page.locator(".reply-input").press("Enter");
  await expect(old.locator(".replies")).toContainText("Fixed here");
  await old.getByTestId("resolve").click();
  await expect(page.getByTestId("open-count")).toHaveText("0 open");
  await expect(old).toHaveCount(0);
});

test("search finds a note and goes to it", async ({ page }) => {
  await openDemo(page);
  await pickShot(page, "sh020_light");
  await expect(page.getByTestId("status")).toContainText("No status");
  for (let i = 0; i < 8; i += 1) await page.keyboard.press("ArrowRight");
  await page.getByTestId("note-input").fill("Lantern flickers");
  await page.getByTestId("note-input").press("Enter");
  await pickShot(page, "sh010_anim");
  await page.getByTestId("search").fill("flicker");
  await expect(page.getByTestId("shot")).toHaveCount(1);
  await page.getByTestId("found-note").click();
  await expect(page.getByTestId("shot-title")).toContainText("sh020_light");
  await expect(page.getByTestId("frame-number")).toHaveText("9");
});

test("notes far apart all keep their picture in the exports", async ({ page }) => {
  await openDemo(page, "?scenario=long");
  await pickShot(page, "long_cut");
  for (const frame of ["100", "2500", "5000", "8000"]) {
    await page.keyboard.press("g");
    await page.getByTestId("jump-input").fill(frame);
    await page.getByTestId("jump-input").press("Enter");
    await expect(page.getByTestId("frame-number")).toHaveText(frame);
    await page.getByTestId("note-input").fill(`Note ${frame}`);
    await page.getByTestId("note-input").press("Enter");
    await expect(page.getByTestId("note").filter({ hasText: `Note ${frame}` })).toBeVisible();
    await blur(page);
  }
  const save = async (id: string) => {
    await page.getByTestId("export").click();
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId(id).click()]);
    return readFileSync(await dl.path()).toString("latin1");
  };
  expect((await save("export-pdf")).match(/\/DCTDecode/g)).toHaveLength(4);
  const zip = await save("export-frames");
  // Each name is in the ZIP twice: at the file and in the directory.
  for (const f of ["0100", "2500", "5000", "8000"]) expect(zip.match(new RegExp(`f${f} Evan\\.png`, "g"))).toHaveLength(2);
});

test("at the smallest window the file's name and versions stay, and nothing overlaps", async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 600 });
  await openDemo(page);
  await pickShot(page, "sh010_anim");
  const box = async (id: string, last = false) => (await (last ? page.getByTestId(id).last() : page.getByTestId(id).first()).boundingBox())!;
  const notes = await box("notes-panel");
  for (const b of [await box("shot-title"), await box("version", true), await box("more")]) {
    expect(b.width).toBeGreaterThan(20);
    expect(b.x + b.width).toBeLessThanOrEqual(notes.x);
  }
  expect((await box("timeline")).width).toBeGreaterThan(300);
});

test("a client reviews on a phone and on an upright tablet", async ({ page, browser }) => {
  await openDemo(page);
  await pickShot(page, "sh010_anim");
  await page.getByTestId("share").click();
  await page.getByTestId("make-link").click();
  const url = await page.getByTestId("share-url").inputValue({ timeout: 60_000 });
  const open = async (width: number, height: number) => {
    const c = await (await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true })).newPage();
    await c.goto(url);
    await c.getByTestId("client-name").fill("Dana");
    await c.getByTestId("client-name").press("Enter");
    await expect(c.getByTestId("frame-canvas")).toHaveAttribute("data-ready", "yes", { timeout: 30_000 });
    return c;
  };
  const picture = async (c: Page) => (await c.getByTestId("frame-canvas").boundingBox())!;

  const phone = await open(390, 664);
  expect((await picture(phone)).width).toBeGreaterThan(380);
  // Nothing sideways, and the picture stays while you write under it.
  expect(await phone.evaluate(() => document.querySelector(".project")!.scrollWidth)).toBe(390);
  await phone.getByTestId("note-input").tap();
  await phone.getByTestId("note-input").fill("Lovely");
  await phone.getByTestId("save-note").tap();
  await expect(phone.getByTestId("note")).toContainText("Lovely");
  const p = await picture(phone);
  expect(p.y).toBeGreaterThanOrEqual(0);
  await phone.getByTestId("approve").tap();
  await expect(phone.getByTestId("status")).toContainText("Approved");

  const tablet = await open(820, 1180);
  expect((await picture(tablet)).width).toBeGreaterThan(800);
  const side = await open(844, 390);
  const s = await picture(side);
  expect(s.height).toBeGreaterThan(230);
  // It opens at the top, with the timeline on screen.
  const line = (await side.getByTestId("timeline").boundingBox())!;
  expect(line.y + line.height).toBeLessThanOrEqual(390);
});

test("notes go to an editing app as markers", async ({ page }) => {
  await openDemo(page);
  await pickShot(page, "sh010_anim");
  for (const text of ["Hold — a beat longer", "Résumé on the desk"]) {
    for (let i = 0; i < 5; i += 1) await page.keyboard.press("ArrowRight");
    await page.getByTestId("note-input").fill(text);
    await page.getByTestId("note-input").press("Enter");
    await blur(page);
  }
  await page.getByTestId("resolve").first().click();
  await page.getByTestId("export").click();
  await page.getByTestId("export-markers").click();
  await expect(page.getByTestId("markers-count")).toHaveText("1 open note");
  await page.getByTestId("markers-resolved").check();
  await expect(page.getByTestId("markers-count")).toHaveText("2 notes");

  const save = async (id: string) => {
    await page.getByTestId(`editor-${id}`).click();
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${id}.png` });
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("save-markers").click()]);
    if (process.env.SHOTS) await dl.saveAs(`${process.env.SHOTS}/${dl.suggestedFilename()}`);
    return { name: dl.suggestedFilename(), text: readFileSync(await dl.path(), "utf8") };
  };
  await page.getByTestId("markers-start").fill("nonsense");
  await expect(page.getByTestId("save-markers")).toBeDisabled();
  await page.getByTestId("markers-start").fill("10:00:00:00");
  const avid = await save("avid");
  expect(avid.name).toMatch(/^sh010_anim v\d+ markers\.txt$/);
  expect(avid.text).toBe("Evan\t10:00:00:05\tV1\tgreen\tHold - a beat longer (resolved)\t1\nEvan\t10:00:00:10\tV1\tred\tResume on the desk\t1\n");
  expect((await save("resolve")).text).toContain("|C:ResolveColorBlue |M:Evan: Resume on the desk |D:1");
  const xml = (await save("premiere")).text;
  expect(xml).toContain("<name>Evan</name><comment>Résumé on the desk</comment><in>10</in><out>-1</out>");
  // Several cuts come as a ZIP, a file for each.
  await page.keyboard.press("Escape");
  await pickShot(page, "sh020_light");
  await page.getByTestId("note-input").fill("Too dark");
  await page.getByTestId("note-input").press("Enter");
  await blur(page);
  await page.getByTestId("export").click();
  await page.getByTestId("export-markers").click();
  await page.getByTestId("markers-all").click();
  await expect(page.getByTestId("markers-count")).toHaveText("2 open notes on 2 files, saved as a ZIP");
  const all = await save("avid");
  expect(all.name).toMatch(/ Avid markers\.zip$/);
  expect(all.text).toMatch(/sh010_anim v\d+ markers\.txt[^]*sh020_light v\d+ markers\.txt/);
  expect(await page.evaluate((x) => new DOMParser().parseFromString(x, "text/xml").querySelector("parsererror")?.textContent ?? "", xml)).toBe("");
});

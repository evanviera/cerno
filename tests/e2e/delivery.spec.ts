import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

// Sending files to a client (deliveries): the browser build "picks" a 70 MB
// master and a small PDF whose bytes are known (lib/mockScenario.ts).

const SIZE = 70 * 1024 ** 2 + 123;
const hash = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const expected = (size: number) => hash(Uint8Array.from({ length: size }, (_, i) => Math.imul(i, 2654435761) >>> 24));

async function openSend(page: Page) {
  await page.goto("/");
  await page.getByTestId("your-name").fill("Evan");
  await page.getByTestId("your-name").press("Enter");
  await page.getByTestId("open-folder").click();
  await page.getByTestId("more").click();
  await page.getByTestId("send-files").click();
  await page.getByTestId("pick-files").click();
}
const sent = (page: Page) => page.getByTestId("sent").first();

test("send a master, and a client downloads it across a lost connection and a closed tab", async ({ page, browser, browserName }) => {
  await openSend(page);
  await page.getByTestId("send-dialog").locator("textarea").fill("The graded master, plus credits.");
  await page.getByTestId("send").click();
  await expect(sent(page)).toHaveAttribute("data-state", "ready", { timeout: 40_000 });
  const url = (await page.getByTestId("copy-delivery").getAttribute("data-url"))!;
  expect(url).toMatch(/\/d\/[\w-]{16}#[0-9a-f]{64}$/);

  const context = await browser.newContext();
  const open = async () => {
    const p = await context.newPage();
    await p.goto(url);
    await expect(p.getByTestId("delivery-file")).toHaveCount(2);
    return p;
  };
  let client = await open();
  await expect(client.locator("body")).toContainText("Evan sent you 2 files, 70 MB");
  await expect(client.locator("body")).toContainText("The graded master");
  // Slowly: every request gives up after a few pieces.
  await context.route("**/files/data.0", async (route) => {
    const [, a, b] = /bytes=(\d+)-(\d+)/.exec(route.request().headers().range)!.map(Number);
    await new Promise((r) => setTimeout(r, 150));
    await route.continue({ headers: { ...route.request().headers(), range: `bytes=${a}-${Math.min(b, a + 3 * 1024 ** 2)}` } }).catch(() => {});
  });
  const big = (p: Page) => p.getByTestId("delivery-file").first();
  await big(client).getByTestId("download").click();
  await expect(big(client).getByTestId("download-progress")).toContainText(/^[2-5]\d MB of 70 MB/, { timeout: 30_000 });
  await context.setOffline(true);
  await expect(big(client).getByTestId("download-progress")).toContainText("No connection", { timeout: 20_000 });
  await context.setOffline(false);
  await expect(big(client).getByTestId("download-progress")).not.toContainText("No connection", { timeout: 25_000 });
  await client.close();

  // Another day, the same browser: it carries on.
  await context.unroute("**/files/data.0");
  client = await open();
  await expect(big(client).getByTestId("download-progress")).toContainText(/^[2-6]\d MB of 70 MB/);
  let asked = 0;
  client.on("request", (r) => {
    const m = /bytes=(\d+)-(\d+)/.exec(r.headers().range ?? "");
    if (m) asked += Number(m[2]) - Number(m[1]) + 1;
  });
  const arriving = client.waitForEvent("download", { timeout: 40_000 });
  await big(client).getByRole("button", { name: "Carry on" }).click();
  const file = await arriving;
  expect(file.suggestedFilename()).toBe("Lamplight_master_v012.mov");
  expect(hash(await readFile((await file.path())!))).toBe(expected(SIZE));
  if (browserName === "chromium") expect(asked).toBeLessThan(SIZE - 15 * 1024 ** 2);
  await expect(big(client).getByTestId("saved")).toBeVisible();

  const small = client.waitForEvent("download");
  await client.getByTestId("download").nth(1).click();
  expect(hash(await readFile((await (await small).path())!))).toBe(expected(40_000));
  await expect(client.getByTestId("saved")).toHaveCount(2);
  await context.close();

  // The sender hears that all of it was downloaded, and can end the link.
  await page.getByTitle("Close", { exact: true }).click();
  await page.getByTestId("more").click();
  await page.getByTestId("send-files").click();
  await expect(sent(page)).toContainText("Downloaded in full once");
  await sent(page).getByRole("button", { name: "Take down" }).click();
  await expect(page.getByTestId("sent")).toHaveCount(0);
  await page.goto(url);
  await expect(page.locator("h1")).toHaveText("Can't open this link");
});

test("an upload carries on after Cerno closes halfway", async ({ page }) => {
  await openSend(page);
  // The first part gets there; the rest don't.
  let through = 0;
  await page.route("**/files/data.0?part=*", async (route) => (through++ < 1 ? route.continue() : route.abort()));
  await page.getByTestId("send").click();
  await expect(sent(page)).toContainText("No connection", { timeout: 20_000 });
  await page.getByTitle("Close", { exact: true }).click();
  await expect(page.getByTestId("sending")).toHaveText("Sending: no connection");
  await page.unroute("**/files/data.0?part=*");
  const parts: string[] = [];
  page.on("request", (r) => r.method() === "PUT" && parts.push(r.url().split("/files/")[1]));
  await page.reload();
  await expect(page.getByTestId("sending")).toHaveText("Files sent", { timeout: 30_000 });
  expect(parts.filter((p) => p.startsWith("data.0"))).toHaveLength(2);
});

test("a plain link for download tools, and a password", async ({ page, request }) => {
  await openSend(page);
  await page.getByTestId("plain").check();
  await expect(page.getByTestId("send-dialog")).toContainText("The files aren't sealed");
  await page.getByTestId("send").click();
  await expect(sent(page)).toHaveAttribute("data-state", "ready", { timeout: 40_000 });
  const plain = (await page.getByTestId("copy-plain").nth(1).getAttribute("data-url"))!;
  const res = await request.get(plain, { headers: { range: "bytes=30000-" } });
  expect([res.status(), (await res.body()).length]).toEqual([206, 10_000]);
  const url = (await page.getByTestId("copy-delivery").getAttribute("data-url"))!;

  await page.getByTestId("pick-files").click();
  await page.getByTestId("send-dialog").getByRole("button", { name: "Remove" }).first().click();
  await page.getByTestId("send-dialog").locator('input[type="password"]').fill("tern");
  await page.getByTestId("send").click();
  await expect(page.getByTestId("sent")).toHaveCount(2);
  await expect(sent(page)).toHaveAttribute("data-state", "ready");
  const locked = (await page.getByTestId("copy-delivery").first().getAttribute("data-url"))!;

  await page.goto(url);
  const got = page.waitForEvent("download");
  await page.getByTestId("download").nth(1).click();
  expect((await got).suggestedFilename()).toBe("Credits.pdf");

  await page.goto(locked);
  await page.getByTestId("link-password").fill("wrong");
  await page.getByRole("button", { name: "Open" }).click();
  await expect(page.locator(".error")).toContainText("password isn't right");
  await page.getByTestId("link-password").fill("tern");
  await page.getByRole("button", { name: "Open" }).click();
  await expect(page.getByTestId("delivery-file")).toHaveCount(1);
});

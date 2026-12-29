import { chromium } from "playwright";
import assert from "node:assert/strict";
const b = await chromium.launch({ channel: "chrome" });
try {
  const page = await b.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(process.env.TEST_URL || "http://localhost:5173");
  await page.waitForSelector("[data-live]", { timeout: 25000 });
  for (const [width, height] of [
    [1280, 800],
    [390, 844],
    [320, 640],
  ]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(250);
    await page.screenshot({ path: "start" + width + ".png" });
    await page.locator("article:not([inert]) button").click();
    const dialog = page.getByRole("dialog", { name: "Research results" });
    assert.equal(await dialog.locator(".score").innerText(), "84.96% macro F1");
    await page.screenshot({ path: "stats" + width + ".png" });
    for (const toggle of await dialog.locator("summary").all())
      await toggle.click();
    assert.deepEqual(
      await dialog.locator("table").nth(1).locator("td").allTextContents(),
      ["217", "31", "5", "10", "60", "2", "1", "8", "137"],
    );
    assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
    await dialog.locator(".caution").scrollIntoViewIfNeeded();
    await page.getByRole("button", { name: "Close", exact: true }).click();
    assert.equal(await page.evaluate(() => scrollY), 0);
    console.log(width, "results, matrix, dialog and scroll position OK");
  }
  assert.deepEqual(errors, []);
} finally {
  await b.close();
}

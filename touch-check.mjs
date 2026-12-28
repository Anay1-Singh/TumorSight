import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const url = process.env.TEST_URL || "http://localhost:5173";
  await page.goto(url);
  await page.waitForSelector("[data-live]");
  const session = await page.context().newCDPSession(page);
  async function swipe(x, y) {
    for (let i = 0; i <= 10; i++) {
      await session.send("Input.dispatchTouchEvent", {
        type: i ? "touchMove" : "touchStart",
        touchPoints: [{ x: x + 6 * i, y: y - 10 * i }],
      });
    }
    await session.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
  }
  await swipe(160, 380);
  await page.waitForSelector("[data-rotated=true]", { timeout: 2000 });
  assert.equal(await page.evaluate(() => scrollY), 0);
  await page.locator(".reset-view").tap();
  await page.waitForSelector("[data-rotated=false]", { timeout: 2200 });
  await swipe(160, 380);
  await page.waitForSelector("[data-rotated=true]", { timeout: 2000 });
  await swipe(100, 740);
  await page.waitForFunction(() => scrollY > 0);
  await page.waitForSelector("[data-rotated=false]", { timeout: 1800 });
  console.log("Touch rotation, reset and page scrolling passed");
  await page.route("**/brain.bin", (route) => route.abort());
  await page.reload();
  await page.waitForSelector("canvas.ready");
  await page.locator(".track button").nth(1).click();
  await page.waitForSelector('canvas[data-frame="48"]', { timeout: 5000 });
  assert.equal(await page.locator(".orbit").isVisible(), false);
  console.log("Frame fallback passed");
} finally {
  await browser.close();
}

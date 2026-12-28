import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--enable-unsafe-swiftshader"],
});
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(process.env.TEST_URL || "http://localhost:5173/");
  await page.waitForSelector("canvas.ready:visible, [data-live] .orbit", {
    timeout: 10000,
  });
  assert.equal(
    await page.locator("canvas").first().getAttribute("width"),
    "1440",
  );
  await page.getByRole("button", { name: "Explore workflow" }).click();
  await page.waitForSelector('[data-step="1"]');
  await page.waitForTimeout(850);
  await page.mouse.wheel(0, -800);
  await page.waitForSelector('[data-step="0"]');
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const [width, height] of [
    [1280, 800],
    [390, 844],
    [360, 640],
    [820, 1180],
    [844, 390],
  ]) {
    await page.setViewportSize({ width, height });
    for (let i = 0; i < 8; i++) {
      await page.locator(".track button").nth(i).click();
      await page.waitForSelector('[data-step="' + i + '"]', { timeout: 3000 });
      await page.waitForSelector('canvas[data-frame="' + i * 48 + '"]', {
        timeout: 4000,
        state: "attached",
      });
      if (i === 3 || i === 4) {
        const labels = await page
          .locator(".markers g")
          .evaluateAll((groups) =>
            groups
              .filter((g) => g.style.opacity === "1")
              .map((g) => g.textContent.trim()),
          );
        assert.equal(labels.length, 4);
        assert(labels.includes(i === 3 ? "Putamen" : "Vessels"));
      }
      const box = await page.locator("article:not([inert])").boundingBox();
      const header = await page.locator("header").boundingBox();
      const foot = await page.locator("footer").boundingBox();
      if (
        box.y < header.height ||
        box.y + box.height > foot.y ||
        box.x + box.width > width
      )
        errors.push({ width, i, box });
      if (i === 3 && width === 820) {
        const input = page.getByRole("slider");
        await page.getByRole("button", { name: "Hide labels" }).click();
        await page.getByRole("button", { name: "Show labels" }).click();
        await input.press("ArrowRight");
        await page.waitForTimeout(150);
        assert.equal(await input.inputValue(), "145");
      }
      if (process.env.SHOTS && [1280, 390].includes(width)) {
        await page.waitForTimeout(160);
        await page.screenshot({ path: "shot" + width + i + ".png" });
      }
    }
    console.log(width, "all 8 stages checked");
  }
  await page.getByRole("button", { name: "About project" }).click();
  assert(await page.locator("dialog").isVisible());
  await page.keyboard.press("Escape");
  assert(!(await page.locator("dialog").isVisible()));
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}


import { chromium } from "playwright";
import sharp from "sharp";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({
    viewport: { width: 1120, height: 700 },
  });
  await page.goto(process.env.TEST_URL || "http://localhost:5173");
  await page.waitForSelector("canvas.ready:visible, [data-live] .orbit");
  assert.equal(
    await page
      .locator(".volume")
      .first()
      .evaluate((el) => getComputedStyle(el).position),
    "absolute",
  );
  // Check reversible separation and zoom.
  async function seek(t) {
    await page.evaluate((v) => scrollTo(0, Math.round(v * innerHeight)), t);
    const stops = [0, 1.25, 2.7, 4.15, 5.6, 7.05, 8.5, 10];
    const i = stops.findIndex((s) => s >= t);
    const f =
      i === 0
        ? 0
        : Math.round(
            48 * (i - 1 + (t - stops[i - 1]) / (stops[i] - stops[i - 1])),
          );
    await page.waitForSelector('canvas[data-frame="' + f + '"]', {
      state: "attached",
      timeout: 10000,
    });
    await page.waitForTimeout(100);
  }
  async function sample(t) {
    await seek(t);
    return sharp(
      await page.screenshot({
        clip: { x: 350, y: 122, width: 440, height: 452 },
      }),
    )
      .removeAlpha()
      .raw()
      .toBuffer();
  }
  const delta = (a, b) =>
    a.reduce((sum, x, i) => sum + Math.abs(x - b[i]), 0) / a.length;
  const intact = await sample(1.25);
  const cut = await sample(4.15);
  const tumour = await sample(10);
  const reverse = await sample(4.15);
  const values = {
    separation: delta(intact, cut),
    zoom: delta(tumour, cut),
    reverse: delta(cut, reverse),
  };
  console.log(values);
  assert(values.separation > 8 && values.zoom > 8 && values.reverse < 3);
  const shots = [];
  for (const p of [0, 1.25, 2.7, 3.4, 4.15, 5.6, 6.3, 7.05, 8.5, 10]) {
    await seek(p);
    const img = await page.screenshot({
      clip: { x: 260, y: 45, width: 620, height: 610 },
    });
    const input = await sharp(img).resize(270).png().toBuffer();
    shots.push({
      input,
      left: (shots.length % 5) * 270,
      top: Math.floor(shots.length / 5) * 266,
    });
  }
  await sharp({
    create: { width: 1350, height: 532, channels: 3, background: "white" },
  })
    .composite(shots)
    .png()
    .toFile("motion.png");
} finally {
  await browser.close();
}


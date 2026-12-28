import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
  });
  page.on("pageerror", console.error);
  page.on("console", (m) => {
    if (m.type() !== "debug") console.log(m.text().slice(0, 300));
  });
  await page.goto(process.env.TEST_URL || "http://localhost:5173");
  await page.waitForSelector("[data-live]", { timeout: 7000 });
  const orbit = page.locator(".orbit");
  assert(
    await orbit.evaluate((canvas) => canvas.width > 0 && canvas.height > 0),
  );
  await page.screenshot({ path: "live0.png" });
  const box = await orbit.boundingBox();
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  async function drag() {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 205, y - 110, { steps: 12 });
    await page.mouse.up();
    await page.waitForSelector("[data-rotated=true]", { timeout: 2000 });
  }
  await drag();
  await page.screenshot({ path: "turned.png" });
  await page.locator(".reset-view").click();
  await page.waitForSelector("[data-rotated=false]");
  const frames = await page.evaluate(async () => {
    scrollTo(0, 4.15 * innerHeight);
    const samples = [];
    const start = performance.now();
    while (performance.now() - start < 3450) {
      const t = await new Promise(requestAnimationFrame);
      samples.push([
        Math.round(t - start),
        Number(document.querySelector("canvas").dataset.frame),
      ]);
    }
    return samples;
  });
  console.log(
    frames.length,
    frames.filter((v, i) => i % 15 === 0),
    frames.at(-1),
  );
  assert.equal(frames.at(-1)[1], 144);
  const moving = frames.filter(([, f]) => f > 0 && f < 144);
  const [start, first] = moving[0],
    [end, last] = moving.at(-1);
  const rate = ((last - first) * 1000) / (end - start);
  console.log("Timeline frames per second", rate);
  assert(Math.abs(rate - 48) < 2);
  await page.screenshot({ path: "live3.png" });
  const labels = () =>
    page.locator(".markers g").evaluateAll((groups) =>
      groups.map((g) => {
        const dot = g.querySelector("circle");
        const label = g.querySelector("text");
        return [
          dot.getAttribute("cx"),
          dot.getAttribute("cy"),
          label.getAttribute("y"),
          getComputedStyle(g).visibility,
        ];
      }),
    );
  const before = await labels();
  await drag();
  await page.screenshot({ path: "turned3.png" });
  const after = await labels();
  for (let i = 0; i < 4; i++) {
    assert.equal(after[i][3], "visible");
    assert.notDeepEqual(after[i].slice(0, 2), before[i].slice(0, 2));
    assert.notEqual(after[i][2], before[i][2]);
  }
  assert(!(await page.getByText("Drag to rotate").count()));
  await page.mouse.wheel(0, 1160);
  await page.waitForFunction(
    () => Number(document.querySelector("canvas").dataset.frame) > 146,
  );
  await page.waitForSelector("[data-rotated=false]", { timeout: 1500 });
  await page.waitForSelector('canvas[data-frame="192"]', {
    state: "attached",
    timeout: 2000,
  });
  await drag();
  await orbit.press("Home");
  await page.waitForSelector("[data-rotated=false]");
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const i of [5, 6, 7]) {
    await page.locator(".track button").nth(i).click();
    await page.waitForSelector('[data-step="' + i + '"]');
    await page.screenshot({ path: "live" + i + ".png" });
  }
  await drag();
  await page.screenshot({ path: "turned7.png" });
} finally {
  await browser.close();
}

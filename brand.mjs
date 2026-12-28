import fs from "node:fs";
import sharp from "sharp";
import { chromium } from "playwright";
const logo = fs.readFileSync("public/logo.svg", "utf8");
const tile = logo
  .replace("0 0 1250 1250", "-160 -160 1570 1570")
  .replace(
    "<title>",
    '<rect x="-160" y="-160" width="1570" height="1570" rx="300" fill="#f6e8ef"/><title>',
  );
fs.writeFileSync("public/icon.svg", tile);
for (const [file, size] of [
  ["favicon-32", 32],
  ["apple-touch-icon", 180],
  ["icon-192", 192],
  ["icon-512", 512],
  ["logo", 1024],
]) {
  const svg =
    file === "logo"
      ? logo
      : file === "favicon-32"
        ? tile
        : tile.replace('rx="300"', 'rx="0"');
  await sharp(Buffer.from(svg))
    .resize(size)
    .png()
    .toFile("public/" + file + ".png");
}
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({
    viewport: { width: 1200, height: 630 },
  });
  const inline = (path, type) =>
    "data:" + type + ";base64," + fs.readFileSync(path).toString("base64");
  await page.setContent(`<style>
@font-face{font-family:EB;src:url(${inline("node_modules/@fontsource-variable/eb-garamond/files/eb-garamond-latin-wght-normal.woff2", "font/woff2")});font-weight:400 800}
body{background:radial-gradient(ellipse at 68% 50%,#fff8f2,#eddee8 76%);color:#32142a;margin:0;padding:128px 76px}
svg{width:120px;height:120px}h1{font:600 122px/1 EB;letter-spacing:-.065em;margin:22px 0 24px}p{font:22px Arial;letter-spacing:4px;text-transform:uppercase}img{position:absolute;right:-12px;top:-6px;width:642px}
</style>${logo}<h1>TumorSight</h1><p>Brain MRI research</p><img src="${inline("public/anatomy/a0.webp", "image/webp")}">`);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: "public/share.png" });
} finally {
  await browser.close();
}

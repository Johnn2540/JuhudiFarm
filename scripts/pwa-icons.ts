/**
 * Makes the phone app icons in public/icons from the shop's logo: `npm run pwa:icons`.
 * Run it again after changing public/juhudi-agro-logo.webp. Only the emblem and "JUHUDI" are used: the small
 * print in the full logo can't be read at icon size.
 */
import fs from "node:fs";
import sharp from "sharp";

const LOGO = "public/juhudi-agro-logo.webp";
const OUT = "public/icons";
/** The emblem and "JUHUDI" inside the 400×400 logo. */
const CROP = { left: 20, top: 12, width: 360, height: 235 };

/** `fill`: how much of the icon's width the logo takes. */
async function icon(file: string, size: number, fill: number) {
  const logo = await sharp(LOGO).extract(CROP).flatten({ background: "#fff" }).resize({ width: Math.round(size * fill), kernel: "lanczos3" }).toBuffer();
  await sharp({ create: { width: size, height: size, channels: 3, background: "#fff" } })
    .composite([{ input: logo, gravity: "centre" }])
    .png({ compressionLevel: 9, palette: true, quality: 95 })
    .toFile(`${OUT}/${file}`);
}

fs.mkdirSync(OUT, { recursive: true });
await icon("icon-192.png", 192, 0.92);
await icon("icon-512.png", 512, 0.92);
// Android cuts "maskable" icons into circles and other shapes: everything must stay inside the middle 80%.
await icon("maskable-192.png", 192, 0.66);
await icon("maskable-512.png", 512, 0.66);
// iPhone home screen (iOS rounds the corners itself).
await icon("apple-touch-icon.png", 180, 0.86);
console.log(`icons written to ${OUT}`);

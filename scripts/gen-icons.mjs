/**
 * Generates app icons with no image dependencies: shapes are rasterised at 4x
 * and box-filtered down, then encoded as PNG by hand.
 */
import { deflateSync } from "node:zlib";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const name = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([length, name, data, crc]);
}

function encodePng(width, height, rgba, { opaque = false } = {}) {
  const channels = opaque ? 3 : 4;
  const stride = width * channels;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    for (let x = 0; x < width; x++) {
      const from = (y * width + x) * 4;
      const to = rowStart + 1 + x * channels;
      raw[to] = rgba[from];
      raw[to + 1] = rgba[from + 1];
      raw[to + 2] = rgba[from + 2];
      if (!opaque) raw[to + 3] = rgba[from + 3];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = opaque ? 2 : 6; // RGB, or RGBA when the image is transparent
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const hex = (value) => [
  parseInt(value.slice(1, 3), 16),
  parseInt(value.slice(3, 5), 16),
  parseInt(value.slice(5, 7), 16),
];

const INK = hex("#14160f");
const PAPER = hex("#f4f4ee");
const ACCENT = hex("#8cc9a7");

/** Paints an existing splash image ink, keeping its size so it is not stretched. */
function paintInk(path) {
  const png = readFileSync(path);
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = INK[0];
    pixels[i + 1] = INK[1];
    pixels[i + 2] = INK[2];
    pixels[i + 3] = 255;
  }
  writeFileSync(path, encodePng(width, height, pixels));
}

function insideRounded(x, y, size, radius) {
  const rx = Math.min(Math.max(x, radius), size - radius);
  const ry = Math.min(Math.max(y, radius), size - radius);
  return (x - rx) ** 2 + (y - ry) ** 2 <= radius ** 2;
}

function distanceToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function draw(size, { rounded = true, maskable = false } = {}) {
  const ss = 4;
  const n = size * ss;
  const pixels = new Uint8ClampedArray(n * n * 4);
  const corner = rounded ? n * 0.225 : 0;
  const scale = maskable ? 0.82 : 1;
  const ringRadius = n * 0.3 * scale;
  const ringWidth = n * 0.055 * scale;
  const cx = n / 2;
  const cy = n / 2;
  const tickWidth = n * 0.062 * scale;

  const points = [
    [n * (0.5 + (0.355 - 0.5) * scale), n * (0.5 + (0.5 - 0.5) * scale)],
    [n * (0.5 + (0.465 - 0.5) * scale), n * (0.5 + (0.605 - 0.5) * scale)],
    [n * (0.5 + (0.65 - 0.5) * scale), n * (0.5 + (0.4 - 0.5) * scale)],
  ];

  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = (y * n + x) * 4;
      if (!insideRounded(x + 0.5, y + 0.5, n, corner)) continue;

      let color = INK;
      const dist = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      if (Math.abs(dist - ringRadius) <= ringWidth / 2) color = PAPER;

      const nearTick =
        distanceToSegment(x + 0.5, y + 0.5, ...points[0], ...points[1]) <= tickWidth / 2 ||
        distanceToSegment(x + 0.5, y + 0.5, ...points[1], ...points[2]) <= tickWidth / 2;
      if (nearTick) color = ACCENT;

      pixels[i] = color[0];
      pixels[i + 1] = color[1];
      pixels[i + 2] = color[2];
      pixels[i + 3] = 255;
    }
  }

  // Box filter: average each ss*ss block, weighing alpha.
  const out = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const i = ((y * ss + sy) * n + (x * ss + sx)) * 4;
          const alpha = pixels[i + 3] / 255;
          r += pixels[i] * alpha;
          g += pixels[i + 1] * alpha;
          b += pixels[i + 2] * alpha;
          a += alpha;
        }
      }
      const o = (y * size + x) * 4;
      if (a === 0) continue;
      out[o] = r / a;
      out[o + 1] = g / a;
      out[o + 2] = b / a;
      out[o + 3] = (a / (ss * ss)) * 255;
    }
  }
  return out;
}

const outDir = resolve("public", "icons");
mkdirSync(outDir, { recursive: true });

const targets = [
  { name: "icon-192.png", size: 192, opts: { rounded: true } },
  { name: "icon-512.png", size: 512, opts: { rounded: true } },
  { name: "maskable-512.png", size: 512, opts: { rounded: false, maskable: true } },
  { name: "apple-touch-icon.png", size: 180, opts: { rounded: false, maskable: true } },
];

for (const target of targets) {
  const png = encodePng(target.size, target.size, draw(target.size, target.opts));
  writeFileSync(resolve(outDir, target.name), png);
  console.log(`wrote public/icons/${target.name} (${png.length} bytes)`);
}

// Android launcher icons, when the native project exists (npm run android:icons).
const androidRes = resolve("android", "app", "src", "main", "res");
if (existsSync(androidRes)) {
  const densities = [
    { dir: "mipmap-mdpi", legacy: 48, adaptive: 108 },
    { dir: "mipmap-hdpi", legacy: 72, adaptive: 162 },
    { dir: "mipmap-xhdpi", legacy: 96, adaptive: 216 },
    { dir: "mipmap-xxhdpi", legacy: 144, adaptive: 324 },
    { dir: "mipmap-xxxhdpi", legacy: 192, adaptive: 432 },
  ];

  for (const density of densities) {
    const dir = resolve(androidRes, density.dir);
    mkdirSync(dir, { recursive: true });

    const legacy = encodePng(
      density.legacy,
      density.legacy,
      draw(density.legacy, { rounded: true }),
    );
    writeFileSync(resolve(dir, "ic_launcher.png"), legacy);
    writeFileSync(resolve(dir, "ic_launcher_round.png"), legacy);
    writeFileSync(
      resolve(dir, "ic_launcher_foreground.png"),
      encodePng(
        density.adaptive,
        density.adaptive,
        draw(density.adaptive, { rounded: false, maskable: true }),
      ),
    );
  }
  console.log("wrote Android launcher icons");

  // Splash screens: a flat ink panel instead of the Capacitor template logo,
  // keeping each density's original size so the image is not stretched.
  const splashDirs = [
    "drawable",
    "drawable-land-mdpi",
    "drawable-land-hdpi",
    "drawable-land-xhdpi",
    "drawable-land-xxhdpi",
    "drawable-land-xxxhdpi",
    "drawable-port-mdpi",
    "drawable-port-hdpi",
    "drawable-port-xhdpi",
    "drawable-port-xxhdpi",
    "drawable-port-xxxhdpi",
  ];

  for (const dirName of splashDirs) {
    const splashPath = resolve(androidRes, dirName, "splash.png");
    if (existsSync(splashPath)) paintInk(splashPath);
  }
  console.log("wrote Android splash screens");
}

// iOS app icon and launch screen, when the native project exists (npm run icons).
const iosAssets = resolve("ios", "App", "App", "Assets.xcassets");
if (existsSync(iosAssets)) {
  const iconSet = resolve(iosAssets, "AppIcon.appiconset");
  if (existsSync(iconSet)) {
    // iOS rounds the corners itself and App Store validation rejects an alpha
    // channel, so the artwork is a full square written without transparency.
    writeFileSync(
      resolve(iconSet, "AppIcon-512@2x.png"),
      encodePng(1024, 1024, draw(1024, { rounded: false, maskable: true }), { opaque: true }),
    );
    console.log("wrote the iOS app icon");
  }

  const splashSet = resolve(iosAssets, "Splash.imageset");
  if (existsSync(splashSet)) {
    for (const name of [
      "splash-2732x2732.png",
      "splash-2732x2732-1.png",
      "splash-2732x2732-2.png",
    ]) {
      const splashPath = resolve(splashSet, name);
      if (existsSync(splashPath)) paintInk(splashPath);
    }
    console.log("wrote the iOS launch screen");
  }
}

const favicon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="14" fill="#14160f"/>
  <circle cx="32" cy="32" r="19" fill="none" stroke="#f4f4ee" stroke-width="3.5"/>
  <path d="M23.5 33.2 29.2 39 41 26.6" fill="none" stroke="#8cc9a7" stroke-width="4.2"
        stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

writeFileSync(resolve(outDir, "favicon.svg"), favicon);
console.log("wrote public/icons/favicon.svg");

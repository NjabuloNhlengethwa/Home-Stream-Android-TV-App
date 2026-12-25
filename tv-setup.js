// Patches the generated Android project for TV + banner + leanback launcher.
// Run after `npx cap add android`, before `npx cap sync`.
const fs = require('fs');
const path = require('path');

const manifestPath = path.join(
  __dirname, 'android', 'app', 'src', 'main', 'AndroidManifest.xml'
);

if (!fs.existsSync(manifestPath)) {
  console.error('AndroidManifest.xml not found. Run `npx cap add android` first.');
  process.exit(1);
}

let xml = fs.readFileSync(manifestPath, 'utf8');

const features = `
    <uses-feature android:name="android.software.leanback" android:required="false" />
    <uses-feature android:name="android.hardware.touchscreen" android:required="false" />`;

if (!xml.includes('android.software.leanback')) {
  xml = xml.replace('<application', `${features}\n\n    <application`);
}

if (!xml.includes('LEANBACK_LAUNCHER')) {
  xml = xml.replace(
    '<category android:name="android.intent.category.LAUNCHER" />',
    '<category android:name="android.intent.category.LAUNCHER" />\n                <category android:name="android.intent.category.LEANBACK_LAUNCHER" />'
  );
}

if (!xml.includes('android:banner')) {
  xml = xml.replace(
    '<application',
    '<application\n        android:banner="@drawable/banner"'
  );
}

fs.writeFileSync(manifestPath, xml);
console.log('TV manifest patched.');

// Generate a crisp 320x180 PNG Android TV Leanback banner using only Node built-ins (zlib)
function generateBannerPng(outPath) {
  const zlib = require('zlib');
  const W = 320;
  const H = 180;
  const raw = Buffer.alloc((W * 4 + 1) * H);

  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const blend = (dst, r, g, b, a) => {
    const al = clamp01(a);
    dst[0] = lerp(dst[0], r, al);
    dst[1] = lerp(dst[1], g, al);
    dst[2] = lerp(dst[2], b, al);
  };
  const sdRoundRect = (px, py, cx, cy, hw, hh, r) => {
    const qx = Math.abs(px - cx) - hw + r;
    const qy = Math.abs(py - cy) - hh + r;
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  };
  const sdTriangle = (px, py, ax, ay, bx, by, cx, cy) => {
    const e0x = bx - ax, e0y = by - ay;
    const e1x = cx - bx, e1y = cy - by;
    const e2x = ax - cx, e2y = ay - cy;
    const v0x = px - ax, v0y = py - ay;
    const v1x = px - bx, v1y = py - by;
    const v2x = px - cx, v2y = py - cy;
    const proj = (vx, vy, ex, ey) => {
      const t = clamp01((vx * ex + vy * ey) / (ex * ex + ey * ey));
      return [vx - ex * t, vy - ey * t];
    };
    const pq0 = proj(v0x, v0y, e0x, e0y);
    const pq1 = proj(v1x, v1y, e1x, e1y);
    const pq2 = proj(v2x, v2y, e2x, e2y);
    const s = Math.sign(e0x * e2y - e0y * e2x);
    const d0 = pq0[0] * pq0[0] + pq0[1] * pq0[1];
    const d1 = pq1[0] * pq1[0] + pq1[1] * pq1[1];
    const d2 = pq2[0] * pq2[0] + pq2[1] * pq2[1];
    const s0 = s * (v0x * e0y - v0y * e0x);
    const s1 = s * (v1x * e1y - v1y * e1x);
    const s2 = s * (v2x * e2y - v2y * e2x);
    const d = Math.min(d0, d1, d2);
    const sg = Math.min(s0, s1, s2);
    return -Math.sqrt(d) * Math.sign(sg);
  };

  for (let y = 0; y < H; y++) {
    const rowOff = y * (W * 4 + 1);
    raw[rowOff] = 0; // filter: None
    for (let x = 0; x < W; x++) {
      const px = x + 0.5;
      const py = y + 0.5;

      // Deep obsidian diagonal gradient
      const gt = clamp01((px / W) * 0.6 + (py / H) * 0.4);
      const col = [lerp(6, 10, gt), lerp(10, 22, gt), lerp(19, 36, gt)];

      // Ambient radial cyan glow (top-right / center)
      const g1 = Math.max(0, 1 - Math.hypot(px - 160, py - 90) / 118);
      blend(col, 34, 211, 238, g1 * g1 * 0.36);

      // Secondary subtle indigo orb bottom-left
      const g2 = Math.max(0, 1 - Math.hypot(px - 54, py - 154) / 115);
      blend(col, 99, 102, 241, g2 * g2 * 0.25);

      // Soft outer shadow under emblem tile
      const sdSh = sdRoundRect(px, py - 4, 160, 90, 40, 36, 18);
      if (sdSh < 24) {
        const sh = clamp01(1 - (sdSh + 2) / 26);
        blend(col, 0, 0, 0, sh * sh * 0.52);
      }

      // Rounded cyan gradient play tile
      const sdTile = sdRoundRect(px, py, 160, 90, 40, 36, 18);
      const tileA = clamp01(0.5 - sdTile);
      if (tileA > 0) {
        const tt = clamp01((px - 120) / 80 * 0.55 + (py - 54) / 72 * 0.45);
        blend(col, lerp(56, 8, tt), lerp(225, 145, tt), lerp(245, 178, tt), tileA);

        // Specular top glass highlight
        const spec = clamp01(1 - (py - 54) / 28) * 0.28;
        blend(col, 255, 255, 255, spec * tileA);

        // Crisp rim border
        const rim = clamp01(1 - Math.abs(sdTile + 0.8) / 1.2) * 0.45;
        blend(col, 255, 255, 255, rim * tileA);
      }

      // Centered play triangle inside tile
      const sdPlay = sdTriangle(px, py, 149, 73, 149, 107, 178, 90);
      const playA = clamp01(0.5 - sdPlay);
      if (playA > 0) {
        blend(col, 3, 16, 24, playA);
      }

      const o = rowOff + 1 + x * 4;
      raw[o] = Math.round(col[0]);
      raw[o + 1] = Math.round(col[1]);
      raw[o + 2] = Math.round(col[2]);
      raw[o + 3] = 255;
    }
  }

  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[i] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const t = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  fs.writeFileSync(outPath, png);
}

// Copy banner into res/drawable, or generate a crisp 320x180 PNG fallback
const drawableDir = path.join(__dirname, 'android', 'app', 'src', 'main', 'res', 'drawable');
const bannerSrc = path.join(__dirname, 'www', 'icons', 'banner.png');
const bannerDstPng = path.join(drawableDir, 'banner.png');
const bannerDstXml = path.join(drawableDir, 'banner.xml');

fs.mkdirSync(drawableDir, { recursive: true });
if (fs.existsSync(bannerDstXml)) fs.unlinkSync(bannerDstXml);

if (fs.existsSync(bannerSrc)) {
  fs.copyFileSync(bannerSrc, bannerDstPng);
  console.log('Banner PNG copied.');
} else {
  generateBannerPng(bannerDstPng);
  console.log('Fallback banner.png (320x180) generated.');
}
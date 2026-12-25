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

// Copy banner into res/drawable
const bannerSrc = path.join(__dirname, 'www', 'icons', 'banner.png');
const bannerDst = path.join(
  __dirname, 'android', 'app', 'src', 'main', 'res', 'drawable', 'banner.png'
);
if (fs.existsSync(bannerSrc)) {
  fs.mkdirSync(path.dirname(bannerDst), { recursive: true });
  fs.copyFileSync(bannerSrc, bannerDst);
  console.log('Banner copied.');
}
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const expected = read('VERSION').trim();
const failures = [];

function check(label, actual) {
  if (actual !== expected) {
    failures.push(`${label}: expected ${expected}, found ${actual || '(missing)'}`);
  }
}

function matchOne(label, text, pattern) {
  const match = text.match(pattern);
  check(label, match && match[1]);
}

const windowsPackage = JSON.parse(read('windows/package.json'));
const windowsLock = JSON.parse(read('windows/package-lock.json'));
const extension = JSON.parse(read('windows/browser-extension/manifest.json'));
const tauriConfig = JSON.parse(read('windows/src-tauri/tauri.conf.json'));

check('windows/package.json', windowsPackage.version);
check('windows/package-lock.json', windowsLock.version);
check('windows/package-lock.json root package', windowsLock.packages?.['']?.version);
check('browser extension manifest', extension.version);
check('Tauri config', tauriConfig.version);

matchOne(
  'Info.plist',
  read('Info.plist'),
  /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/
);
matchOne('core Cargo.toml', read('core/Cargo.toml'), /^version\s*=\s*"([^"]+)"/m);
matchOne(
  'Tauri Cargo.toml',
  read('windows/src-tauri/Cargo.toml'),
  /^version\s*=\s*"([^"]+)"/m
);
matchOne(
  'core Cargo.lock',
  read('core/Cargo.lock'),
  /\[\[package\]\]\s+name = "notchlyrics-core"\s+version = "([^"]+)"/
);
matchOne(
  'Tauri Cargo.lock',
  read('windows/src-tauri/Cargo.lock'),
  /\[\[package\]\]\s+name = "notchlyrics-tauri"\s+version = "([^"]+)"/
);

const ffi = read('core/src/ffi.rs');
matchOne('Rust core version function', ffi, /pub fn core_version_string\(\)[\s\S]*?\n\s*"([^"]+)"/);
matchOne('Rust ABI version', ffi, /static VERSION:\s*&\[u8\]\s*=\s*b"([^\\]+)\\0"/);

const userAgentVersions = [
  ...read('core/src/fetcher/mod.rs').matchAll(/NotchLyrics\/(\d+\.\d+\.\d+)\s+\(rust-core\)/g),
].map((match) => match[1]);
if (userAgentVersions.length === 0 || userAgentVersions.some((version) => version !== expected)) {
  failures.push(`Rust core user-agent versions: expected ${expected}, found ${userAgentVersions.join(', ') || '(missing)'}`);
}

const readme = read('README.md');
const releaseStart = readme.indexOf('## Prebuilt Releases');
const androidStart = readme.indexOf('## Android', releaseStart);
const readmeReleaseSection = releaseStart >= 0
  ? readme.slice(releaseStart, androidStart >= 0 ? androidStart : undefined)
  : '';
const readmeVersions = [...readmeReleaseSection.matchAll(/\b(\d+\.\d+\.\d+)\b/g)].map((match) => match[1]);
if (readmeVersions.length === 0 || readmeVersions.some((version) => version !== expected)) {
  failures.push(`README release assets: expected ${expected}, found ${readmeVersions.join(', ') || '(missing)'}`);
}

const site = read('site/index.html');
const siteVersions = [...site.matchAll(/\bv(\d+\.\d+\.\d+)\b/g)].map((match) => match[1]);
if (siteVersions.length === 0 || siteVersions.some((version) => version !== expected)) {
  failures.push(`site/index.html: expected all release labels to use v${expected}, found ${siteVersions.join(', ') || '(missing)'}`);
}

matchOne('site release tag', read('site/app.js'), /let releaseTag\s*=\s*'v([^']+)'/);

if (failures.length > 0) {
  console.error(`Version consistency check failed:\n- ${failures.join('\n- ')}`);
  process.exitCode = 1;
} else {
  console.log(`Version consistency check passed (${expected})`);
}

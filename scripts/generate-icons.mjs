/**
 * Erzeugt PWA-/iOS-Icons aus public/icons/icon-1b.svg (Variante 1b).
 * Benötigt: npm install (sharp).
 */
import sharp from 'sharp';
import { copyFile, readFile } from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const iconsDir = path.join(root, 'public', 'icons');
const srcSvg = path.join(iconsDir, 'icon-1b.svg');

const svg = await readFile(srcSvg);

async function png(size, outName) {
  const density = Math.max(144, Math.round((size / 1024) * 384));
  await sharp(svg, { density }).resize(size, size).png().toFile(path.join(iconsDir, outName));
  console.log(`wrote ${outName} (${size}×${size})`);
}

await png(32, 'favicon-32.png');
await png(180, 'apple-touch-icon.png');
await png(192, 'icon-192.png');
await png(512, 'icon-512.png');
await png(512, 'icon-512-maskable.png');

await copyFile(srcSvg, path.join(iconsDir, 'favicon.svg'));
console.log('wrote favicon.svg');
import { chromium, devices } from 'playwright';
import { spawn } from 'child_process';
import { mkdir } from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { SESSION_STORAGE_KEY } from '../src/lib/supabaseClient.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const outDir = '/opt/cursor/artifacts/skillcheck-remote-duel-r1';

const build = spawn('npm', ['run', 'build'], { cwd: root, stdio: 'inherit' });
await new Promise((resolve, reject) => {
  build.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`build ${code}`))));
});

const preview = spawn('npm', ['run', 'preview', '--', '--host', '127.0.0.1', '--port', '4179'], {
  cwd: root,
  stdio: 'ignore',
});
await new Promise((r) => setTimeout(r, 2500));

const browser = await chromium.launch();
const page = await browser.newPage({
  ...devices['iPhone SE'],
  viewport: { width: 375, height: 667 },
  hasTouch: true,
  deviceScaleFactor: 2,
});
const url = 'http://127.0.0.1:4179/Skillcheck/?screenshot=1';
await mkdir(outDir, { recursive: true });
await page.goto(url, { waitUntil: 'networkidle' });

await page.evaluate(
  ({ key }) => {
    localStorage.setItem(
      key,
      JSON.stringify({
        access_token: 'screenshot-session',
        refresh_token: 'screenshot-refresh',
        expires_at: Date.now() + 3600000,
      })
    );
    const api = window.__skillcheck;
    api.state.remoteMenuBadgeLabel = '3 dran';
    api.render();
  },
  { key: SESSION_STORAGE_KEY }
);
await page.waitForTimeout(120);
await page.screenshot({ path: path.join(outDir, 'spielmodus-mit-badge-375x667.png') });

await page.evaluate(() => {
  localStorage.removeItem('skillcheck-duell-v1');
  document.getElementById('name-sheet-root')?.remove();
  window.__skillcheck.openNameSheet();
});
await page.waitForTimeout(300);
await page.screenshot({ path: path.join(outDir, 'name-sheet-leer-375x667.png') });

await page.evaluate(() => {
  document.getElementById('name-sheet-root')?.remove();
  localStorage.setItem(
    'skillcheck-duell-v1',
    JSON.stringify({ bestOf: 5, names: ['Alex', 'Spieler 2'], colors: ['turquoise', 'blue'] })
  );
  window.__skillcheck.openNameSheet();
});
await page.waitForTimeout(300);
await page.screenshot({ path: path.join(outDir, 'name-sheet-vorbefuellt-375x667.png') });

await browser.close();
preview.kill('SIGTERM');
console.log(`Screenshots in ${outDir}`);
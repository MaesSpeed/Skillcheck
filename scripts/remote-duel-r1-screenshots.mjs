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
const url = 'http://127.0.0.1:4179/Skillcheck/?screenshot=1';
await mkdir(outDir, { recursive: true });

async function shot(page, file) {
  await page.screenshot({ path: path.join(outDir, file) });
}

for (const [label, viewport] of [
  ['375x667', { width: 375, height: 667 }],
  ['412x915', { width: 412, height: 915 }],
]) {
  const page = await browser.newPage({
    ...devices['iPhone SE'],
    viewport,
    hasTouch: true,
    deviceScaleFactor: 2,
  });
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForTimeout(150);
  await shot(page, `spielmodus-ohne-badge-${label}.png`);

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
      api.state.remoteBadgeCount = 3;
      api.render();
    },
    { key: SESSION_STORAGE_KEY }
  );
  await page.waitForTimeout(120);
  await shot(page, `spielmodus-mit-badge-${label}.png`);

  await page.evaluate(() => {
    window.__skillcheck.openNameSheet({ defaultName: 'Alex' });
  });
  await page.waitForTimeout(150);
  await shot(page, `name-sheet-${label}.png`);
  await page.close();
}

await browser.close();
preview.kill('SIGTERM');
console.log(`Screenshots in ${outDir}`);
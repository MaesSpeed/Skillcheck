import assert from 'node:assert/strict';
import net from 'node:net';
import { chromium, devices } from 'playwright';
import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');

function getFreePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const port = s.address().port;
      s.close((err) => (err ? reject(err) : resolve(port)));
    });
    s.on('error', reject);
  });
}

await new Promise((resolve, reject) => {
  const preview = spawn('npm', ['run', 'build'], { cwd: root, stdio: 'inherit' });
  preview.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`build ${code}`))));
});

const port = await getFreePort();
const server = spawn('npm', ['run', 'preview', '--', '--host', '127.0.0.1', '--port', String(port)], {
  cwd: root,
  stdio: 'ignore',
});
await new Promise((r) => setTimeout(r, 2500));

const browser = await chromium.launch();
const page = await browser.newPage({
  ...devices['iPhone SE'],
  viewport: { width: 375, height: 667 },
  hasTouch: true,
});

const url = `http://127.0.0.1:${port}/Skillcheck/?screenshot=1`;
let signups = 0;

await page.route('**/*supabase.co/**', async (route) => {
  const u = route.request().url();
  if (u.includes('/auth/v1/signup')) {
    signups += 1;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        access_token: 'mock-access',
        refresh_token: 'mock-refresh',
        expires_in: 3600,
      }),
    });
  }
  if (u.includes('/auth/v1/token')) {
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        access_token: 'mock-access-2',
        refresh_token: 'mock-refresh-2',
        expires_in: 3600,
      }),
    });
  }
  if (u.includes('/rpc/my_counts')) {
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([{ dran: 1, neu: 1 }]),
    });
  }
  if (u.includes('/rpc/upsert_player')) {
    return route.fulfill({ status: 200, contentType: 'application/json', body: 'null' });
  }
  return route.fulfill({ status: 404, body: 'not mocked' });
});

async function startMutationCount() {
  await page.evaluate(() => {
    const app = document.getElementById('app');
    window.__scMutations = 0;
    window.__scObs?.disconnect();
    window.__scObs = new MutationObserver(() => {
      window.__scMutations += 1;
    });
    window.__scObs.observe(app, { childList: true, subtree: true });
  });
}

async function stopMutationCount() {
  return page.evaluate(() => {
    window.__scObs?.disconnect();
    return window.__scMutations ?? 0;
  });
}

await page.goto(url, { waitUntil: 'networkidle' });
await startMutationCount();
await page.evaluate(() => window.__skillcheck.navigate('auswahl'));
await page.evaluate(() => window.__skillcheck.navigate('spielmodus'));
await page.waitForTimeout(400);
const menuMutations = await stopMutationCount();
assert.ok(menuMutations <= 12, `zu viele DOM-Mutationen im Menü: ${menuMutations}`);

signups = 0;
await page.evaluate(() => {
  localStorage.removeItem('skillcheck-supabase-session-v1');
  localStorage.removeItem('skillcheck-remote-player-v1');
});
await startMutationCount();
await page.click('[data-testid="duell-online"]');
await page.waitForTimeout(600);
const onlineMutations = await stopMutationCount();
const sheet = await page.locator('[data-testid="name-sheet"]').count();
assert.equal(signups, 1, `erwartet 1 Signup, war ${signups}`);
assert.ok(onlineMutations <= 16, `zu viele DOM-Mutationen nach Online-Tipp: ${onlineMutations}`);
assert.equal(sheet, 1, 'Namens-Sheet sollte erscheinen');

console.log(`PASS Menü-Mutationen=${menuMutations}, Online-Signups=${signups}, Online-Mutationen=${onlineMutations}`);

await browser.close();
server.kill('SIGTERM');
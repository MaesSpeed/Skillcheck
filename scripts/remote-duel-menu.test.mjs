import assert from 'node:assert/strict';
import { chromium, devices } from 'playwright';
import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');

const preview = spawn('npm', ['run', 'build'], { cwd: root, stdio: 'inherit' });
await new Promise((resolve, reject) => {
  preview.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`build ${code}`))));
});

const server = spawn('npm', ['run', 'preview', '--', '--host', '127.0.0.1', '--port', '4181'], {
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

const url = 'http://127.0.0.1:4181/Skillcheck/?screenshot=1';
let signups = 0;
let countCalls = 0;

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
    countCalls += 1;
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

await page.goto(url, { waitUntil: 'networkidle' });
await page.evaluate(() => {
  window.__scRenderCount = 0;
});
await page.evaluate(() => window.__skillcheck.navigate('auswahl'));
await page.evaluate(() => window.__skillcheck.navigate('spielmodus'));
await page.waitForTimeout(400);

const menuRenders = await page.evaluate(() => window.__scRenderCount ?? 0);
assert.ok(menuRenders <= 3, `zu viele Renders im Menü: ${menuRenders}`);

signups = 0;
await page.evaluate(() => {
  localStorage.removeItem('skillcheck-supabase-session-v1');
  localStorage.removeItem('skillcheck-remote-player-v1');
  window.__scRenderCount = 0;
});
await page.click('[data-testid="duell-online"]');
await page.waitForTimeout(600);

const onlineStats = await page.evaluate(() => ({
  renders: window.__scRenderCount ?? 0,
  sheet: !!document.querySelector('[data-testid="name-sheet"]'),
}));
assert.equal(signups, 1, `erwartet 1 Signup, war ${signups}`);
assert.ok(onlineStats.renders <= 4, `zu viele Renders nach Online-Tipp: ${onlineStats.renders}`);
assert.ok(onlineStats.sheet, 'Namens-Sheet sollte erscheinen');

console.log(`PASS Menü-Renders=${menuRenders}, Online-Signups=${signups}, Online-Renders=${onlineStats.renders}`);

await browser.close();
server.kill('SIGTERM');
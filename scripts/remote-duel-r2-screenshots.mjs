import { chromium, devices } from 'playwright';
import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const outDir = path.join(root, 'scripts', 'remote-duel-r2-screenshots');
fs.mkdirSync(outDir, { recursive: true });

await new Promise((resolve, reject) => {
  const build = spawn('npm', ['run', 'build'], { cwd: root, stdio: 'inherit' });
  build.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`build ${code}`))));
});

const server = spawn('npm', ['run', 'preview', '--', '--host', '127.0.0.1', '--port', '4191'], {
  cwd: root,
  stdio: 'ignore',
});

await new Promise((r) => setTimeout(r, 2200));
const base = 'http://127.0.0.1:4191/Skillcheck/?screenshot=1';

async function capture(viewport, tag) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ ...devices['iPhone SE'], viewport, hasTouch: true });
  await page.route('**/*supabase.co/**', async (route) => {
    const u = route.request().url();
    if (u.includes('/auth/')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ access_token: 'm', refresh_token: 'r', expires_in: 3600 }),
      });
    }
    if (u.includes('/rpc/create_duel')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([{ id: 'd0000000-0000-4000-8000-000000000099', code: 'K7QM', seed: 12345 }]),
      });
    }
    if (u.includes('/rpc/submit_result')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    }
    return route.fulfill({ status: 200, body: 'null' });
  });

  await page.goto(base, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__skillcheck?.navigate);
  await page.evaluate(() => {
    localStorage.setItem('skillcheck-supabase-session-v1', JSON.stringify({
      access_token: 'm',
      refresh_token: 'r',
      expires_at: Date.now() + 3600000,
    }));
    localStorage.setItem('skillcheck-remote-player-v1', JSON.stringify({ name: 'Dominik' }));
    window.__skillcheck.navigate('remote-duell');
  });
  await page.click('[data-testid="remote-duell-new"]');
  await page.waitForSelector('[data-screen="remote-duell-spiel"]');
  await page.evaluate(async () => {
    const api = window.__skillcheck;
    const run = api.state.remoteDuel.run;
    run._testFast = true;
    run.waits = [1, 1, 1, 1, 1];
    run._goStarted = true;
    run.phase = 'active';
    run.roundIndex = 3;
    run.signalAt = performance.now() - 245;
    run.circle = 'active';
    run.circleContent = '<span class="time-ms">245 ms</span>';
    run.mid[1] = '<div class="dh__big win">Getroffen</div>';
    api.render();
  });
  await page.screenshot({ path: path.join(outDir, `${tag}-lauf.png`), fullPage: true });

  await page.evaluate(async () => {
    const api = window.__skillcheck;
    const run = api.state.remoteDuel.run;
    run.roundMs = [210, 220, -1, 240, 250];
    run.phase = 'finished';
    await api.submitRemoteResult([...run.roundMs], { toInvite: true });
  });
  await page.waitForSelector('[data-screen="remote-duell-einladen"]');
  await page.screenshot({ path: path.join(outDir, `${tag}-einladen.png`), fullPage: true });

  await browser.close();
  console.log(`screenshots ${tag} → ${outDir}`);
}

await capture({ width: 375, height: 667 }, '375x667');
await capture({ width: 412, height: 915 }, '412x915');

server.kill('SIGTERM');
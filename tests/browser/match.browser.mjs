// Browser test (DESIGN.md 15), development only: headless Chrome opens the TV page and four phones.
// All four join and their buttons reach the TV; then three leave, and the host plays a match with
// 1 life against three bots until the match results show. No page errors, no failed requests.
//
// Needs Playwright and its Chromium, once:  npm i -D playwright && npx playwright install chromium
// Run from the project folder:              npm run test:browser
// To use another Chrome or Chromium, set CHROME_PATH to its executable.

import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const { createApp } = await import(pathToFileURL(join(process.cwd(), 'dist/server/app.js')).href);
const { setLogLevel } = await import(pathToFileURL(join(process.cwd(), 'dist/server/log.js')).href);

test('four phones join, then a match against bots is played to the end', { timeout: 300_000 }, async () => {
  setLogLevel('warn');
  const app = createApp({ publicUrl: '', phoneGraceMs: 300 });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  let browser;
  const errors = [];
  const failed = [];
  const watch = (page, name) => {
    page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
    page.on('console', (m) => m.type() === 'error' && errors.push(`${name} console: ${m.text()}`));
    page.on('response', (r) => r.status() >= 400 && failed.push(`${r.status()} ${r.url()}`));
  };

  try {
    browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--autoplay-policy=no-user-gesture-required'] });

    // --- TV ---
    const tv = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
    watch(tv, 'TV');
    await tv.goto(`${base}/`);
    await tv.keyboard.press('Enter'); // the OK press: sound and fullscreen (13.5)
    await tv.waitForFunction(() => /^[A-Z]{4}$/.test(window.bonkParty.code));
    const code = await tv.evaluate(() => window.bonkParty.code);
    assert.match(code, /^[A-Z]{4}$/);

    // --- Four phones join ---
    const phones = [];
    for (let i = 0; i < 4; i++) {
      const context = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
      const phone = await context.newPage();
      watch(phone, `phone ${i + 1}`);
      await phone.goto(`${base}/c/${code}`);
      await phone.fill('#name', `P${i + 1}`);
      await phone.click('#join-button');
      await phone.waitForSelector('#pad:not([hidden])');
      phones.push({ context, page: phone });
    }
    await tv.waitForFunction(() => window.bonkParty.slots.every((s) => s.name && s.connected));
    assert.deepEqual(await tv.evaluate(() => window.bonkParty.slots.map((s) => s.name)), ['P1', 'P2', 'P3', 'P4']);

    // Phones 2-4 hold Right: the TV sees it on that player's slot. (The host's phone shows the settings
    // in the lobby instead of the buttons; it is checked through the settings below.)
    for (const [i, { page }] of phones.entries()) {
      if (i === 0) continue;
      await page.evaluate(() => {
        const r = document.getElementById('btn-right').getBoundingClientRect();
        const down = new PointerEvent('pointerdown', { pointerId: 1, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, pointerType: 'touch' });
        document.getElementById('pad').dispatchEvent(down);
      });
      await tv.waitForFunction((slot) => (window.bonkParty.slots[slot].buttons & 2) !== 0, i);
    }

    // --- Three leave; the host plays against bots ---
    for (const { context } of phones.slice(1)) await context.close();
    await tv.waitForFunction(() => window.bonkParty.slots.slice(1).every((s) => s.name === null));
    const host = phones[0].page;
    await host.waitForSelector('#settings .choice button');
    const set = async (key, value) => {
      await host.tap(`#settings .choice[data-setting="${key}"] button[data-value="${value}"]`);
      await tv.waitForFunction(([k, v]) => String(window.bonkParty.settings[k]) === v, [key, value]);
    };
    await set('lives', '1');
    await set('roundsToWin', '1');
    await set('difficulty', 'hard');
    await set('cpuPlayers', 'fill');
    await host.tap('#start-button');
    await tv.waitForFunction(() => window.bonkParty.screen === 'game');

    await tv.waitForFunction(() => window.bonkParty.match?.over, null, { timeout: 240_000, polling: 250 });
    const result = await tv.evaluate(() => ({ winner: window.bonkParty.match.over.winner, wins: window.bonkParty.match.wins }));
    if (result.winner !== null) assert.equal(result.wins[result.winner], 1, 'the winner has the round win');
    await host.waitForFunction(() => !document.getElementById('message').hidden);

    // Assets came from versioned addresses (12.6).
    const versioned = await tv.evaluate(() =>
      performance.getEntriesByType('resource').filter((e) => e.name.includes('/assets/')).every((e) => /\/assets\/v-[0-9a-f]{8}\//.test(e.name)),
    );
    assert.ok(versioned, 'every asset address carries the version');

    assert.deepEqual(failed, [], 'failed requests');
    assert.deepEqual(errors, [], 'page errors');
  } finally {
    app.server.close();
    app.server.closeAllConnections();
    await browser?.close();
  }
});

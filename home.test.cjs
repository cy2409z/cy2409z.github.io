/* Uses existing local Playwright and Chromium. Opens file://; starts no server. */
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    headless: true,
    args: ['--no-sandbox'],
    env: { ...process.env, XDG_CONFIG_HOME: '/tmp/glasshome-test-config', XDG_CACHE_HOME: '/tmp/glasshome-test-cache' }
  });
  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'geolocation', { value: {
        getCurrentPosition: success => success({ coords: { latitude: 31.2, longitude: 121.4 } })
      }, configurable: true });
    });
    await context.route('https://api.open-meteo.com/**', route => route.fulfill({
      json: { current: { temperature_2m: 18, weather_code: 2 } }, headers: { 'access-control-allow-origin': '*' }
    }));
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const url = pathToFileURL(path.join(__dirname, 'index.html')).href;
    await page.goto(url);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForFunction(() => document.querySelector('#weather-text').textContent.includes('18°C'));
    assert.equal(await page.locator('#daily-links .site-tile').count(), 8);
    assert.equal(await page.locator('#tool-links .site-tile').count(), 8);
    assert.equal(await page.locator('a.site-tile').count(), 11);
    assert.equal(await page.locator('[data-placeholder]').count(), 5);
    assert.equal(await page.locator('.avatar').evaluate(i => i.complete && i.naturalWidth === 916), true);
    assert.match(await page.locator('#clock').innerText(), /^\d{2}:\d{2}$/);
    assert.equal(await page.locator('#profile-name').innerText(), '晨阳');
    assert.equal(await page.locator('.profile-handle').innerText(), 'cy2409');
    const targetFile = path.join(__dirname, 'preview-desktop.png');
    await page.screenshot({ path: targetFile, fullPage: true });
    await page.locator('#settings-button').click();
    assert.equal(await page.locator('[data-choice]').count(), 6);
    for (const material of ['milk', 'clear', 'css', 'glass', 'reference', 'control']) {
      await page.locator(`[data-choice="${material}"]`).click();
      assert.equal(await page.locator('body').getAttribute('data-material'), material);
      assert.equal(await page.locator('[data-choice][aria-pressed="true"]').count(), 1);
      const styles = await page.locator('.profile-card').evaluate(el => ({
        bg: getComputedStyle(el).backgroundColor, blur: getComputedStyle(el).backdropFilter, color: getComputedStyle(el).color
      }));
      assert.equal(styles.blur === 'none', material === 'milk');
      if (material === 'control') assert.equal(styles.color, 'rgb(247, 248, 255)');
      const background = await page.locator('.backdrop').evaluate(el => {
        const softener = getComputedStyle(el, '::before');
        const overlay = getComputedStyle(el, '::after');
        return { content: softener.content, blur: softener.backdropFilter, bg: softener.backgroundColor,
          blend: overlay.mixBlendMode, animation: overlay.animationName };
      });
      assert.equal(background.blur, material === 'reference' ? 'blur(12px)' : 'none');
      if (material === 'reference') {
        assert.equal(styles.blur, 'blur(12px)');
        assert.equal(styles.bg, 'rgba(255, 255, 255, 0.4)');
        assert.equal(background.bg, 'rgba(255, 255, 255, 0.3)');
        assert.equal(background.blend, 'color');
        assert.equal(background.animation, 'reference-gradient');
        assert.equal(await page.locator('.search-bar').evaluate(el => getComputedStyle(el).backdropFilter), 'blur(24px)');
        assert.equal(await page.locator('.settings-menu').evaluate(el => getComputedStyle(el).backdropFilter), 'blur(24px)');
        await page.reload();
        assert.equal(await page.locator('body').getAttribute('data-material'), 'reference');
        assert.equal(await page.locator('.backdrop').evaluate(el => getComputedStyle(el, '::before').backdropFilter), 'blur(12px)');
        await page.locator('#settings-button').click();
        await page.locator('[data-choice="reference"]').focus();
        await page.keyboard.press('ArrowDown');
        assert.equal(await page.locator('[data-choice="milk"]').evaluate(el => el === document.activeElement), true);
      } else {
        assert.equal(background.content, 'none');
        assert.equal(background.animation, 'none');
      }
    }
    assert.equal(await page.evaluate(() => localStorage.getItem('glasshome.material')), 'control');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#settings-menu').isVisible(), false);
    await page.locator('#music-open').click();
    assert.equal(await page.locator('#music-dialog').evaluate(d => d.open), true);
    assert.equal(await page.locator('#music-close').evaluate(e => e === document.activeElement), true);
    assert.equal(await page.locator('.player-controls button:disabled').count(), 3);
    await page.screenshot({ path: path.join(__dirname, 'preview-music.png'), fullPage: true });
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#music-dialog').evaluate(d => d.open), false);
    assert.equal(await page.locator('#music-open').evaluate(e => e === document.activeElement), true);
    await page.locator('#music-open').click();
    await page.locator('#music-close').click();
    await page.locator('[data-placeholder]').first().click();
    assert.equal(await page.locator('#toast').evaluate(e => e.classList.contains('is-visible')), true);
    await page.locator('#settings-button').click();
    await page.locator('[data-choice="glass"]').click();
    await page.keyboard.press('Escape');
    for (const width of [1920, 1440, 1280, 1024, 1000, 800, 700, 600, 480, 390, 360, 320]) {
      await page.setViewportSize({ width, height: width > 700 ? 1080 : 844 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `overflow ${width}`);
      if (width > 1000) {
        const layout = await page.evaluate(() => {
          const main = document.querySelector('.home-content').getBoundingClientRect();
          const clock = document.querySelector('.time-weather').getBoundingClientRect();
          return { centerX: main.x + main.width / 2, centerY: main.y + scrollY + main.height / 2,
            mainTop: main.top + scrollY, mainHeight: main.height,
            clockTop: clock.top + scrollY, clockLeft: clock.left, clockBottom: clock.bottom + scrollY,
            clockPosition: getComputedStyle(document.querySelector('.time-weather')).position };
        });
        assert.ok(Math.abs(layout.centerX - width / 2) < 1, `PC horizontal center ${width}`);
        assert.equal(layout.clockPosition, 'absolute');
        assert.equal(layout.clockLeft, 36);
        assert.equal(layout.clockTop, 30);
        assert.ok(layout.clockBottom < layout.mainTop, `clock does not cover main ${width}`);
        if (layout.mainHeight + 320 <= 1080) {
          assert.ok(Math.abs(layout.centerY - 540) < 1, `PC vertical center ${width}`);
        }
      }
      const tiles = await page.locator('.site-tile').evaluateAll(items => items.map(item => {
        const b = item.getBoundingClientRect();
        return { w: b.width, h: b.height, right: b.right };
      }));
      assert.equal(tiles.every(t => Math.abs(t.w - t.h) < 1 && t.right <= width), true, `tile layout ${width}`);
      await page.locator('#music-open').click();
      const dialogBox = await page.locator('#music-dialog').boundingBox();
      assert.ok(dialogBox.width <= width && dialogBox.x >= 0, `dialog ${width}`);
      await page.keyboard.press('Escape');
      await page.locator('#settings-button').click();
      await page.locator('[data-choice="reference"]').click();
      const menuBox = await page.locator('#settings-menu').boundingBox();
      assert.ok(menuBox.x >= 0 && menuBox.x + menuBox.width <= width, `reference menu ${width}`);
      await page.keyboard.press('Escape');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `reference overflow ${width}`);
      await page.locator('#music-open').click();
      assert.equal(await page.locator('#music-dialog').evaluate(el => getComputedStyle(el).backdropFilter), 'blur(24px)');
      await page.keyboard.press('Escape');
      await page.locator('#settings-button').click();
      await page.locator('[data-choice="glass"]').click();
      await page.keyboard.press('Escape');
    }
    await page.setViewportSize({ width: 390, height: 1200 });
    await page.locator('#tools-title').click();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.screenshot({ path: path.join(__dirname, 'preview-mobile.png'), fullPage: true, animations: 'disabled' });
    await page.locator('#settings-button').click();
    await page.locator('[data-choice="reference"]').click();
    await page.keyboard.press('Escape');
    await page.screenshot({ path: path.join(__dirname, 'preview-reference-mobile.png'), fullPage: true, animations: 'disabled' });
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.screenshot({ path: path.join(__dirname, 'preview-reference-desktop.png'), fullPage: true, animations: 'disabled' });
    await page.locator('#settings-button').click();
    await page.screenshot({ path: path.join(__dirname, 'preview-reference-settings.png'), fullPage: true, animations: 'disabled' });
    await page.keyboard.press('Escape');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal(await page.locator('.backdrop').evaluate(el => getComputedStyle(el, '::after').animationName), 'none');
    assert.equal(await page.locator('.site-tile').first().evaluate(e => getComputedStyle(e).transitionDuration), '0s');
    await page.locator('#search-input').fill('  ');
    await page.locator('#search-form').evaluate(f => f.requestSubmit());
    assert.equal(page.url(), url);
    const query = '晨阳 & glass';
    await context.route('https://www.bing.com/search**', route => route.fulfill({ contentType: 'text/html', body: '<title>Search test</title>' }));
    await page.locator('#search-input').fill(query);
    await Promise.all([page.waitForURL('https://www.bing.com/search**'), page.locator('.search-submit').click()]);
    assert.equal(new URL(page.url()).searchParams.get('q'), query);
    assert.deepEqual(errors, []);
    console.log('PASS: 16 square tiles / 2 categories; supplied avatar; profile; mocked weather; six materials; bound reference glass/background with reload persistence and keyboard wrap; localStorage; settings; dialog open/close/focus; disabled player placeholders; toast; both glass presets at 12 viewport sizes; reduced motion; Bing search; zero JS errors.');
    console.log('Screenshots: preview-desktop.png, preview-music.png, preview-mobile.png');
    console.log('Weather response is mocked; real API availability is not covered.');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });

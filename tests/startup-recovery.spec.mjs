/* global window, localStorage, sessionStorage, navigator, HTMLMediaElement */
import { test, expect } from '@playwright/test';

test('malformed saved volume does not erase the first-run UI', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem('prism-player.settings', JSON.stringify({ lastVolume: 'invalid' }));
  });
  await page.goto('/');
  await expect(page.getByRole('dialog', { name: 'Connect Prism to Navidrome' })).toBeVisible();
  expect(await page.locator('audio').evaluateAll(elements => elements.every(audio => audio.volume === 0.82))).toBe(true);
  expect(errors).toEqual([]);
});

test('unavailable local storage does not unmount setup', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new Error('Storage denied'); } });
  });
  await page.goto('/');
  await expect(page.getByRole('dialog', { name: 'Connect Prism to Navidrome' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('Windows first-run portal uses reduced effects', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'platform', { value: 'Win32' });
    window.__TAURI_INTERNALS__ = { transformCallback: () => 1, invoke: async command => command === 'get_native_architecture' ? 'x64' : null };
  });
  await page.goto('/');
  await expect(page.getByRole('dialog', { name: 'Connect Prism to Navidrome' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-prism-reduced-effects', 'true');
  expect(await page.locator('.modal-backdrop').evaluate(element => window.getComputedStyle(element).backdropFilter)).toBe('none');
});

test('a startup effect failure shows recovery controls and preserves unrelated settings', async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('recovery-fixture')) {
      localStorage.setItem('prism-player.settings', JSON.stringify({ radioStationUrls: ['https://radio.fixture.invalid'], analyticsEnabled: false }));
      sessionStorage.setItem('recovery-fixture', 'true');
    }
    const volume = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'volume');
    Object.defineProperty(HTMLMediaElement.prototype, 'volume', { configurable: true, get: volume.get, set(value) {
      if (!JSON.parse(localStorage.getItem('prism-player.settings')).lowPerformanceMode) throw new Error('Synthetic startup failure');
      volume.set.call(this, value);
    } });
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Prism could not finish opening' })).toBeVisible();
  const reload = page.waitForEvent('framenavigated', frame => frame === page.mainFrame());
  await page.getByRole('button', { name: 'Restart with reduced effects' }).click();
  await reload;
  await expect(page.getByRole('dialog', { name: 'Connect Prism to Navidrome' })).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('prism-player.settings')))).toMatchObject({ lowPerformanceMode: true, lastVolume: 0.82, trackTransitionSeconds: 0, radioStationUrls: ['https://radio.fixture.invalid'], analyticsEnabled: false });
});

for (const saved of [false,true]) test(`Windows preserves explicit reduced-effects preference ${saved}`, async ({page}) => {
  await page.addInitScript(value => {
    Object.defineProperty(navigator, 'platform', {value:'Win32'});
    window.__TAURI_INTERNALS__ = {transformCallback:() => 1,invoke:async () => null};
    localStorage.setItem('prism-player.settings',JSON.stringify({lowPerformanceMode:value}));
  }, saved);
  await page.goto('/');
  await expect(page.getByRole('dialog',{name:'Connect Prism to Navidrome'})).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-prism-reduced-effects', String(saved));
});

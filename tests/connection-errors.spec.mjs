/* global window, localStorage, URL */
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const appVersion = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

test('native credential failure stays visible and retry preserves first-run form', async ({ page }) => {
  await page.addInitScript(appVersion => {
    localStorage.setItem('prism-player.settings', JSON.stringify({ analyticsPromptDismissed: true, lastSeenWhatsNewVersion: appVersion }));
    let saves = 0;
    window.__TAURI_INTERNALS__ = { transformCallback: () => 1, invoke: async command => {
      if (command === 'get_navidrome_password') return null;
      if (command === 'get_native_architecture') return 'x64';
      if (command === 'set_navidrome_password' && ++saves === 1) {
        throw 'Password storage setup was cancelled. Connect again and complete the system keyring dialog.';
      }
      return null;
    } };
  }, appVersion);
  await page.route('https://music.fixture.invalid/**', route => {
    const endpoint = new URL(route.request().url()).pathname.split('/').pop()?.replace('.view', '');
    const payload = {
      getAlbumList2: { albumList2: { album: [] } },
      getArtists: { artists: { index: [] } },
      getPlaylists: { playlists: { playlist: [] } },
      getStarred2: { starred2: {} },
      getScanStatus: { scanStatus: { scanning: false } },
    }[endpoint] || {};
    return route.fulfill({ json: { 'subsonic-response': { status: 'ok', ...payload } } });
  });
  await page.goto('/');
  const setup = page.getByRole('dialog', { name: 'Connect Prism to Navidrome' });
  await setup.getByPlaceholder('https://music.example.com').fill('music.fixture.invalid');
  await setup.getByPlaceholder('Username', { exact: true }).fill('fixture');
  await setup.getByPlaceholder('Password', { exact: true }).fill('synthetic-only');
  await setup.getByRole('button', { name: 'Connect Library' }).click();
  await expect(setup.getByText('Password storage setup was cancelled.', { exact: false })).toBeVisible();
  await expect(setup.getByPlaceholder('Password', { exact: true })).toHaveValue('synthetic-only');
  expect(await page.evaluate(() => localStorage.getItem('prism-player.navidrome'))).toBeNull();
  await setup.getByRole('button', { name: 'Connect Library' }).click();
  await expect(setup).toBeHidden();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('prism-player.navidrome')))).toEqual({ serverUrl: 'https://music.fixture.invalid', username: 'fixture' });
});

test('a stalled artist list leaves albums available and retries only artists', async ({ page }) => {
  const artist = { id: 'artist', name: 'Fixture Artist', albumCount: 1 };
  const album = { id: 'album', name: 'Fixture Album', artist: artist.name, artistId: artist.id, songCount: 0 };
  const calls = [];
  const firstArtistResponse = Promise.withResolvers();
  let artistCalls = 0;

  await page.addInitScript(appVersion => {
    localStorage.setItem('prism-player.settings', JSON.stringify({ analyticsPromptDismissed: true, lastSeenWhatsNewVersion: appVersion }));
  }, appVersion);
  await page.route('https://music.fixture.invalid/**', async route => {
    const url = new URL(route.request().url());
    const endpoint = url.pathname.split('/').pop()?.replace('.view', '');
    calls.push(endpoint);
    if (endpoint === 'getArtists' && ++artistCalls === 1) {
      await firstArtistResponse.promise;
      return route.fulfill({ status: 504 });
    }
    const payload = {
      getAlbumList2: { albumList2: { album: url.searchParams.get('type') === 'alphabeticalByName' ? [album] : [] } },
      getAlbum: { album: { ...album, song: [] } },
      getArtists: { artists: { index: [{ name: 'F', artist: [artist] }] } },
    }[endpoint] || {};
    return route.fulfill({ json: { 'subsonic-response': { status: 'ok', ...payload } } });
  });

  try {
    await page.goto('/');
    const setup = page.getByRole('dialog', { name: 'Connect Prism to Navidrome' });
    await setup.getByPlaceholder('https://music.example.com').fill('https://music.fixture.invalid');
    await setup.getByPlaceholder('Username', { exact: true }).fill('fixture');
    await setup.getByPlaceholder('Password', { exact: true }).fill('synthetic-only');
    await setup.getByRole('button', { name: 'Connect Library' }).click();
    await expect(setup).toBeHidden();

    await page.locator('.sidebar').getByRole('button', { name: 'Albums', exact: true }).click();
    await expect(page.getByText(album.name, { exact: true })).toBeVisible();
    await page.locator('.sidebar').getByRole('button', { name: 'Artists', exact: true }).click();
    await expect(page.getByText('Loading your artists…')).toBeVisible();
    expect(artistCalls).toBe(1);
    firstArtistResponse.resolve();

    await expect(page.getByText('Artists could not load')).toBeVisible();
    expect(artistCalls).toBe(1);
    const albumListCalls = calls.filter(endpoint => endpoint === 'getAlbumList2').length;
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(page.getByText(artist.name, { exact: true })).toBeVisible();
    await expect(page.getByText('Artists could not load')).toBeHidden();
    expect(artistCalls).toBe(2);
    expect(calls.filter(endpoint => endpoint === 'getAlbumList2')).toHaveLength(albumListCalls);
  } finally {
    firstArtistResponse.resolve();
  }
});

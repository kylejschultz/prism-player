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

test('a stalled artist list leaves a paginated library available and retries only artists', async ({ page }) => {
  const artists = Array.from({ length: 401 }, (_, index) => ({
    id: `artist-${index}`,
    name: `Fixture Artist ${String(index).padStart(3, '0')}`,
    albumCount: index === 400 ? 1 : 3,
  }));
  const albums = Array.from({ length: 1201 }, (_, index) => {
    const artist = artists[Math.floor(index / 3)];
    return {
      id: `album-${index}`,
      name: index === 1200 ? 'Z Final Album' : `Fixture Album ${String(index).padStart(4, '0')}`,
      artist: artist.name,
      artistId: artist.id,
      songCount: 12,
    };
  });
  const albumPages = [];
  const firstArtistResponse = Promise.withResolvers();
  let artistCalls = 0;
  let albumListCalls = 0;

  await page.addInitScript(appVersion => {
    localStorage.setItem('prism-player.settings', JSON.stringify({
      analyticsPromptDismissed: true,
      lastSeenWhatsNewVersion: appVersion,
      defaultAlbumView: 'list',
    }));
  }, appVersion);
  await page.route('https://music.fixture.invalid/**', async route => {
    const url = new URL(route.request().url());
    const endpoint = url.pathname.split('/').pop()?.replace('.view', '');
    if (endpoint === 'getArtists' && ++artistCalls === 1) {
      await firstArtistResponse.promise;
      return route.fulfill({ status: 504 });
    }

    let payload = {};
    if (endpoint === 'getAlbumList2') {
      albumListCalls += 1;
      let pageAlbums = [];
      if (url.searchParams.get('type') === 'alphabeticalByName') {
        const offset = Number(url.searchParams.get('offset'));
        const size = Number(url.searchParams.get('size'));
        pageAlbums = albums.slice(offset, offset + size);
        albumPages.push({ offset, count: pageAlbums.length });
      }
      payload = { albumList2: { album: pageAlbums } };
    } else if (endpoint === 'getAlbum') {
      const album = albums[Number(url.searchParams.get('id')?.replace('album-', ''))];
      const song = Array.from({ length: album.songCount }, (_, index) => ({
        id: `${album.id}-${index}`, title: `Track ${index + 1}`, albumId: album.id,
        album: album.name, artist: album.artist, artistId: album.artistId, track: index + 1, duration: 180,
      }));
      payload = { album: { ...album, song } };
    } else if (endpoint === 'getArtists') {
      payload = { artists: { index: [{ name: 'F', artist: artists }] } };
    }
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
    expect(albumPages).toEqual([
      { offset: 0, count: 500 },
      { offset: 500, count: 500 },
      { offset: 1000, count: 201 },
    ]);

    await page.locator('.sidebar').getByRole('button', { name: 'Albums', exact: true }).click();
    await page.getByRole('button', { name: 'Jump to Z' }).click();
    await expect(page.getByText('Z Final Album', { exact: true })).toBeVisible();
    await page.locator('.sidebar').getByRole('button', { name: 'Artists', exact: true }).click();
    await expect(page.getByText('Loading your artists…')).toBeVisible();
    expect(artistCalls).toBe(1);
    firstArtistResponse.resolve();

    await expect(page.getByText('Artists could not load')).toBeVisible();
    expect(artistCalls).toBe(1);
    const callsBeforeRetry = albumListCalls;
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(page.getByText(artists[0].name, { exact: true })).toBeVisible();
    await expect(page.getByText('Artists could not load')).toBeHidden();
    expect(artistCalls).toBe(2);
    expect(albumListCalls).toBe(callsBeforeRetry);
  } finally {
    firstArtistResponse.resolve();
  }
});

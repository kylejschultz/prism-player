/* global window, localStorage, sessionStorage, indexedDB, HTMLMediaElement, Event, URL, getComputedStyle, document */
import { test, expect } from '@playwright/test';
import { Buffer } from 'node:buffer';
import process from 'node:process';
import { readFileSync, writeFileSync } from 'node:fs';
import { WHATS_NEW_RELEASES } from '../src/whatsNew.ts';

const appVersion = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

const artist = { id: 'artist', name: 'Brigham Young University Vocal Point', albumCount: 2 };
const baseAlbums = ['a', 'b'].map((id, index) => ({ id, name: `Album ${id}`, artist: artist.name, artistId: artist.id, songCount: 4, year: 2026 - index }));
const baseSongs = baseAlbums.flatMap(album => Array.from({ length: 4 }, (_, index) => ({ id: `${album.id}-${index}`, title: `${album.name} track ${index + 1}`, albumId: album.id, album: album.name, artist: artist.name, artistId: artist.id, duration: 120, track: index + 1 })));
const cachedSong = { ...baseSongs[0], id: 'removed', title: 'Previously indexed song', albumId: 'removed-album' };

async function fixture(page, { holdAlbums, failAlbums = false, empty = false, lyricsEnabled, lyricsResponse, lyricsStatus = 200, holdLyrics, localLyrics, localLyricsStatus = 200, holdLocalLyrics, legacyLyrics = "First lyric\nSecond lyric", realMedia = false, mediaType, largeLibrary = false, artwork = false, radioState, firstRun = false, unplayed = false, unread = false, selectionPlaylist = false, multiDisc = false, distinctArtwork = false, playbackIndex = 0, standalone = false, missingAlbumArtwork = false, installedVersion = appVersion } = {}) {
  const albums = (largeLibrary ? Array.from({ length: 45 }, (_, i) => ({ id: `large-${i}`, name: `${i < 25 ? "A" : "Z"} Album ${String(i).padStart(2, '0')}`, artist: artist.name, artistId: artist.id, songCount: 4 })) : baseAlbums).map(album => ({...album, ...(!missingAlbumArtwork && artwork ? {coverArt:distinctArtwork ? `album-${album.id}` : "fixture-cover"} : {})}));
  const songs = (largeLibrary ? albums.flatMap(album => Array.from({ length: 4 }, (_, i) => ({ id: `${album.id}-${i}`, title: `Track ${album.id}-${i}`, artist: artist.name, albumId: album.id, album: album.name, duration: 120 }))) : baseSongs).map((song,index) => ({...song,...(standalone ? {albumId:undefined,album:undefined} : {}),...(distinctArtwork ? {coverArt:`track-${song.id}`} : {}),...(multiDisc ? {discNumber:index % 4 < 2 ? 1 : 2} : {})}));
  const artists = largeLibrary ? Array.from({ length: 45 }, (_, i) => ({ ...artist, id: `artist-${i}`, name: `${i < 25 ? "A" : "Z"} Artist ${String(i).padStart(2, '0')}` })) : [artist];
  const playlists = largeLibrary ? Array.from({ length: 40 }, (_, i) => ({ id: `playlist-${i}`, name: `Playlist ${i}`, songCount: 4 })) : selectionPlaylist ? [{id:'selection-playlist',name:'Selection playlist',songCount:0}] : [];
  const requests = [];
  const playlistAdds = [];
  const playlistCreates = [];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(({ albums, songs, cachedSong, realMedia, artists, playlists, firstRun, unplayed, unread, appVersion, playbackIndex }) => {
    if (!firstRun || !sessionStorage.getItem('prism-fixture-first-run-seeded')) {
      if (!firstRun) localStorage.setItem('prism-player.navidrome', JSON.stringify({ serverUrl: 'https://music.fixture.invalid', username: 'fixture' }));
      localStorage.setItem('prism-player.settings', JSON.stringify({ analyticsPromptDismissed: true, lastSeenWhatsNewVersion: firstRun || unread ? '' : appVersion, radioStationUrl: 'https://radio.fixture.invalid', radioStationUrls: ['https://radio.fixture.invalid'] }));
      if (!unplayed) localStorage.setItem('prism-player.playbackState', JSON.stringify({ queue: songs, sourceQueue: songs, currentIndex: playbackIndex, position: 30, shuffleEnabled: false, repeatMode: 'off' }));
      if (firstRun) sessionStorage.setItem('prism-fixture-first-run-seeded', 'true');
    }
    const library = { albums: [albums[0]], recentAlbums: [], recentlyPlayedAlbums: [], frequentAlbums: [], artists, playlists, favorites: { artists: [], albums: [], songs: [] } };
    window.fixtureReady = new Promise(resolve => {
      const request = indexedDB.open('prism-player-library-catalog', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('catalogs', { keyPath: 'key' });
      request.onsuccess = () => {
        const db = request.result, transaction = db.transaction('catalogs', 'readwrite');
        transaction.objectStore('catalogs').put({ key: 'https://music.fixture.invalid::fixture', version: 1, savedAt: new Date().toISOString(), library, songs: [cachedSong], songsComplete: true, artistImages: {} });
        transaction.oncomplete = () => { db.close(); resolve(); };
      };
    });
    if (!realMedia) {
    const playing = new WeakSet();
    Object.defineProperty(HTMLMediaElement.prototype, 'paused', { get() { return !playing.has(this); } });
    HTMLMediaElement.prototype.play = function () { playing.add(this); this.dispatchEvent(new Event('play')); this.dispatchEvent(new Event('playing')); return Promise.resolve(); };
    HTMLMediaElement.prototype.pause = function () { playing.delete(this); this.dispatchEvent(new Event('pause')); };
    HTMLMediaElement.prototype.load = function () {};
    }
    window.__TAURI_INTERNALS__ = { transformCallback: () => 1, invoke: async command => {
      if (command === 'get_navidrome_password') { await window.fixtureReady; return 'fixture-only'; }
      if (command === 'get_native_architecture') return 'arm64';
      if (command === 'plugin:app|version') return appVersion;
      if (command === 'plugin:event|listen') return 1;
      return null;
    } };
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  }, { artist, albums, songs: songs.map(song => ({ ...song, ...(artwork && !distinctArtwork ? { coverArt: 'fixture-cover' } : {}), ...(mediaType ? { contentType: mediaType } : {}), ...(realMedia ? { duration: 6 } : {}) })), cachedSong, realMedia, artists, playlists, firstRun, unplayed, unread, appVersion: installedVersion, playbackIndex });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === 'http://127.0.0.1:1421') return route.continue();
    if (route.request().resourceType() === 'media' || (url.hostname === 'music.fixture.invalid' && url.pathname.includes('/rest/stream'))) {
      const bytes = realMedia ? 96000 : 16000;
      const wav = Buffer.alloc(bytes + 44);
      wav.write('RIFF', 0); wav.writeUInt32LE(bytes + 36, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(bytes, 40);
      if (!realMedia) return route.fulfill({ contentType: 'audio/wav', body: wav });
      // Real seeking requires the same byte-range response contract as a raw file.
      const range = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range || '');
      const start = range ? Number(range[1]) : 0;
      const end = range?.[2] ? Math.min(Number(range[2]), wav.length - 1) : wav.length - 1;
      return route.fulfill({ status: range ? 206 : 200, contentType: 'audio/wav', headers: {
        'Accept-Ranges': 'bytes', 'Content-Length': String(end - start + 1),
        ...(range ? { 'Content-Range': `bytes ${start}-${end}/${wav.length}` } : {}),
      }, body: wav.subarray(start, end + 1) });
    }
    if (url.hostname === 'radio.fixture.invalid') {
      if (route.request().resourceType() === 'image') return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="#304745"/></svg>' });
      if (url.pathname === '/api/lyrics/current') {
        requests.push(`radio-lyrics:${url.searchParams.get('songId')}`);
        await holdLyrics;
        return route.fulfill({ status: lyricsStatus, headers: lyricsStatus === 503 ? { 'Retry-After': '10' } : {}, json: lyricsResponse || {} });
      }
      return route.fulfill({ json: url.pathname === '/api/state' || url.pathname === '/api/now-playing' ? { lyrics: lyricsEnabled === undefined ? undefined : { enabled: lyricsEnabled }, station: { name: 'A station with a meaningful long name' }, nowPlaying: { title: 'On air', artist: 'Radio Artist', subsonic_id: 'heard', startedAt: Date.now() - 5000 }, upcoming: [{ title: 'Up next' }], history: [{ title: 'Previously played' }], streamOnline: true, listeners: 1, ...radioState } : {} });
    }
    if (url.hostname !== 'music.fixture.invalid') return route.fulfill({ json: {} });
    const endpoint = url.pathname.split('/').at(-1).replace('.view', ''), id = url.searchParams.get('id');
    requests.push(endpoint);
    if (endpoint === 'updatePlaylist') {
      playlistAdds.push({playlistId:url.searchParams.get('playlistId'),songs:url.searchParams.getAll('songIdToAdd')});
      return route.fulfill({json:{'subsonic-response':{status:'ok'}}});
    }
    if (endpoint === 'createPlaylist') {
      const selected=url.searchParams.getAll('songId');
      const playlist={id:'created-selection',name:url.searchParams.get('name'),songCount:selected.length};
      playlistCreates.push({name:playlist.name,songs:selected});
      playlists.push(playlist);
      return route.fulfill({json:{'subsonic-response':{status:'ok',playlist}}});
    }
    if (endpoint === 'getPlaylist') {
      const playlist=playlists.find(entry=>entry.id===id);
      const ids=playlistCreates.at(-1)?.songs ?? [];
      return route.fulfill({json:{'subsonic-response':{status:'ok',playlist:{...playlist,entry:ids.map(id=>songs.find(song=>song.id===id))}}}});
    }
    if (endpoint === 'getCoverArt' && artwork) return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600"><rect width="300" height="600" fill="#59A99E"/><rect x="300" width="300" height="600" fill="#ADC8DE"/></svg>' });
    if (endpoint === 'getCoverArt' || endpoint === 'stream') return route.abort();
    if (url.pathname === '/auth/login') return route.fulfill({ json: { name: 'Fixture' } });
    if (endpoint === 'getLyricsBySongId') {
      await holdLocalLyrics;
      return route.fulfill({ status: localLyricsStatus, json: { 'subsonic-response': { status: 'ok', lyricsList: { structuredLyrics: localLyrics || [] } } } });
    }
    if (endpoint === 'getAlbum') {
      await holdAlbums;
      if (failAlbums) return route.fulfill({ status: 503, body: 'Fixture failure' });
      return route.fulfill({ json: { 'subsonic-response': { status: 'ok', album: { ...albums.find(album => album.id === id), song: songs.filter(song => song.albumId === id) } } } });
    }
    const payload = {
      search3: { searchResult3: { album: albums, song: songs.slice(0, 1) } },
      getAlbumList2: { albumList2: { album: empty ? [] : albums } },
      getArtists: { artists: { index: [{ name: 'A', artist: artists }] } },
      getArtist: { artist: { ...artist, album: empty ? [] : albums } },
      getArtistInfo2: { artistInfo2: {} },
      getTopSongs: { topSongs: { song: [] } },
      getStarred2: { starred2: {} }, getPlaylists: { playlists: { playlist: playlists } },
      getScanStatus: { scanStatus: { scanning: false, lastScan: 2 } },
      getLyrics: { lyrics: { value: legacyLyrics } },
    }[endpoint] || {};
    return route.fulfill({ json: { 'subsonic-response': { status: 'ok', ...payload } } });
  });
  if (installedVersion !== appVersion) {
    // The app selects offline notes from bundled package metadata, not the native
    // bridge version. Simulate a future build without changing repository versions.
    await page.route('**/package.json?import', route => route.fulfill({contentType:'application/javascript',body:`export default ${JSON.stringify({version:installedVersion})};`}));
  }
  await page.goto('/');
  return { requests, errors, playlistAdds, playlistCreates };
}

async function savedSongs(page) {
  return page.evaluate(() => new Promise(resolve => {
    const request = indexedDB.open('prism-player-library-catalog', 1);
    request.onsuccess = () => {
      const db = request.result, get = db.transaction('catalogs').objectStore('catalogs').get('https://music.fixture.invalid::fixture');
      get.onsuccess = () => { db.close(); resolve(get.result); };
    };
  }));
}

test('completed cache keeps songs usable until additions, edits and removals replace it', async ({ page }) => {
  let finish;
  const holdAlbums = new Promise(resolve => { finish = resolve; });
  const { requests, errors } = await fixture(page, { holdAlbums });
  await page.locator('.sidebar').getByRole('button', { name: 'Songs', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Play Previously indexed song', exact: true })).toBeVisible();
  await expect.poll(() => requests.filter(name => name === 'getAlbum').length).toBe(2);
  finish();
  await expect(page.locator('.song-browser-row')).toHaveCount(8);
  await expect(page.getByRole('button', { name: 'Play Previously indexed song', exact: true })).toHaveCount(0);
  await expect.poll(async () => (await savedSongs(page))?.songs.length).toBe(8);
  expect((await savedSongs(page)).songsComplete).toBe(true);
  expect(errors).toEqual([]);
});

test('a failed background refresh preserves usable cached songs', async ({ page }) => {
  await fixture(page, { failAlbums: true });
  await page.locator('.sidebar').getByRole('button', { name: 'Songs', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Play Previously indexed song', exact: true })).toBeVisible();
  await expect.poll(async () => (await savedSongs(page))?.songsComplete).toBe(false);
});

test('removing the last album persists an empty completed catalog', async ({ page }) => {
  await fixture(page, { empty: true });
  await expect.poll(async () => (await savedSongs(page))?.songs.length).toBe(0);
  expect((await savedSongs(page)).songsComplete).toBe(true);
});

test('Space activates focused buttons and background Space retains playback shortcut', async ({ page }) => {
  await fixture(page);
  const queue = page.getByRole('button', { name: 'Open playback sidebar', exact: true });
  await queue.focus(); await page.keyboard.press('Space');
  await expect(page.locator('#playback-sidebar')).toBeVisible();
  await page.locator('#playback-sidebar').getByRole('button', { name: 'Close playback sidebar', exact: true }).focus();
  await page.keyboard.press('Space'); await expect(page.locator('#playback-sidebar')).toHaveCount(0);
  await page.getByRole('button', { name: 'Open playback sidebar', exact: true }).focus(); await page.keyboard.press('Space');
  await expect(page.locator('#playback-sidebar')).toHaveAttribute('aria-label', 'Playback sidebar');
  await page.locator('#playback-sidebar').getByRole('button', { name: 'Close playback sidebar', exact: true }).click();
  await page.locator('body').click({ position: { x: 400, y: 750 } });
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
});

test('artist list has readable initials and a compact two-line discography', async ({ page }) => {
  await fixture(page);
  await page.locator('.sidebar').getByRole('button', { name: 'Artists', exact: true }).click();
  await page.locator('.view-toggle').getByRole('button', { name: 'List', exact: true }).click();
  const initials = page.locator('.artist-row .artist-initials');
  await expect(initials).toHaveText('BYUVP');
  expect(await initials.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(11);
  expect(await initials.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
  await page.locator('.artist-main').click();
  await page.locator('[aria-label="Artist album view"]').getByRole('button', { name: 'List', exact: true }).click();
  const row = page.locator('.artist-album-group .track-row').first();
  await expect(row).toBeVisible();
  const title = await row.locator('.track-name').boundingBox(), credit = await row.locator('.track-artist').boundingBox();
  expect(credit.y).toBeGreaterThanOrEqual(title.y + title.height);
  await page.locator('.workspace').evaluate(el => { for (const node of el.querySelectorAll('*')) node.scrollTop = 0; });
  await expect(page.locator('.artist-hero h3')).toBeInViewport();
  expect((await row.boundingBox()).y).toBeLessThan(600);
  await page.screenshot({ path: test.info().outputPath('artist-list.png') });
});

test('narrow radio workspace wraps summaries beside the timeline', async ({ page }) => {
  await fixture(page);
  await page.setViewportSize({ width: 900, height: 900 });
  await page.locator('.sidebar').getByRole('button', { name: 'Radio', exact: true }).click();
  await page.getByRole('button', { name: 'Tune In', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Stop radio', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Open playback sidebar', exact: true }).click();
  const details = page.locator('.radio-broadcast-details');
  await expect(details).toBeVisible();
  expect(await details.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length)).toBe(1);
  for (const text of await details.locator('strong,small').all()) {
    expect(await text.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('radio-narrow.png') });
  await page.getByRole('button', { name: 'Stop radio', exact: true }).click();
});

async function radioLyrics(page) {
  await page.locator('.sidebar').getByRole('button', { name: 'Radio', exact: true }).click();
  await page.getByRole('button', { name: 'Tune In', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Stop radio', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Open playback sidebar', exact: true }).click();
  return page.locator('#playback-sidebar');
}

for (const enabled of [undefined, false]) {
  test(`radio lyrics do not request older/disabled stations (${enabled})`, async ({ page }) => {
    const { requests } = await fixture(page, { lyricsEnabled: enabled });
    const sidebar = await radioLyrics(page);
    await expect(sidebar).toContainText(enabled === false ? 'switched off' : 'does not advertise');
    expect(requests.filter(request => request.startsWith('radio-lyrics:'))).toEqual([]);
    await expect(page.getByRole('button', { name: 'Stop radio', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Stop radio', exact: true }).click();
  });
}

async function expectCenteredLyric(lines) {
  await expect.poll(() => lines.evaluate(el => {
    const verse = el.querySelector('p.active').getBoundingClientRect();
    return Math.abs(verse.top + verse.height / 2 - el.getBoundingClientRect().top - el.clientHeight / 2);
  })).toBeLessThan(2);
}

test('radio lyrics use the heard track, played clock and station offset', async ({ page }) => {
  const { requests } = await fixture(page, { lyricsEnabled: true, lyricsResponse: { songId: 'heard', synced: true, offsetMs: 1500, lines: [{ text: 'Opening line', startMs: 0 }, { text: 'Current line', startMs: 6000 }, { text: 'Later line', startMs: 60000 }] } });
  const sidebar = await radioLyrics(page);
  await expect(sidebar.locator('.lyrics-lines p')).toHaveCount(3);
  await expect(sidebar.locator('.lyrics-lines p.active')).toHaveText('Current line');
  await expectCenteredLyric(sidebar.locator('.lyrics-lines'));
  expect(requests).toContain('radio-lyrics:heard');
  await page.screenshot({ path: test.info().outputPath('radio-lyrics.png') });
  await page.getByRole('button', { name: 'Stop radio', exact: true }).click();
});

for (const status of [401, 403, 404, 409, 501]) {
  test(`radio lyrics status ${status} stays optional without retries`, async ({ page }) => {
    const { requests } = await fixture(page, { lyricsEnabled: true, lyricsStatus: status });
    const sidebar = await radioLyrics(page);
    await expect(sidebar.locator('.empty-panel')).toBeVisible();
    await expect(sidebar.locator('.lyrics-lines p')).toHaveCount(0);
    expect(requests.filter(request => request.startsWith('radio-lyrics:'))).toHaveLength(1);
    await expect(page.getByRole('button', { name: 'Stop radio', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Stop radio', exact: true }).click();
  });
}

test('radio lyric responses cannot overwrite local lyrics after playback switches', async ({ page }) => {
  let finish;
  const holdLyrics = new Promise(resolve => { finish = resolve; });
  await fixture(page, { lyricsEnabled: true, holdLyrics, lyricsResponse: { songId: 'heard', synced: false, offsetMs: 0, lines: [{ text: 'Stale radio response', startMs: null }] } });
  const sidebar = await radioLyrics(page);
  await expect(sidebar).toContainText('Loading lyrics');
  await page.getByRole('button', { name: 'Stop radio', exact: true }).click();
  finish();
  await expect(sidebar).not.toContainText('Stale radio response');
});

test('radio outages respect Retry-After and stop retrying after four requests', async ({ page }) => {
  await page.clock.install();
  const { requests } = await fixture(page, { lyricsEnabled: true, lyricsStatus: 503 });
  const sidebar = await radioLyrics(page);
  await expect.poll(() => requests.filter(request => request.startsWith('radio-lyrics:')).length).toBe(1);
  for (const [milliseconds, count] of [[11_000, 2], [21_000, 3], [41_000, 4]]) {
    await page.clock.runFor(milliseconds);
    await expect.poll(() => requests.filter(request => request.startsWith('radio-lyrics:')).length).toBe(count);
  }
  await expect(sidebar).toContainText('temporarily unavailable');
  await page.clock.runFor(120_000);
  expect(requests.filter(request => request.startsWith('radio-lyrics:'))).toHaveLength(4);
  await page.getByRole('button', { name: 'Stop radio', exact: true }).click();
});

test('closing radio lyrics cancels a scheduled outage retry', async ({ page }) => {
  await page.clock.install();
  const { requests } = await fixture(page, { lyricsEnabled: true, lyricsStatus: 503 });
  const sidebar = await radioLyrics(page);
  await expect.poll(() => requests.filter(request => request.startsWith('radio-lyrics:')).length).toBe(1);
  await sidebar.getByRole('button', { name: 'Close playback sidebar', exact: true }).click();
  await page.clock.runFor(60_000);
  expect(requests.filter(request => request.startsWith('radio-lyrics:'))).toHaveLength(1);
  await page.getByRole('button', { name: 'Stop radio', exact: true }).click();
});


test('local synced lyrics follow playback, pause, seeking and instrumental gaps', async ({ page }) => {
  // Match the fixture song duration; the tiny WAV only supplies a valid media response.
  await page.addInitScript(() => {
    const times = new WeakMap();
    Object.defineProperty(HTMLMediaElement.prototype, 'duration', { get() { return 120; } });
    Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', { get() { return times.get(this) || 0; }, set(time) { times.set(this, time); } });
  });
  const lines = Array.from({ length: 30 }, (_, index) => ({ start: index * 3000 + 500, value: `Library line ${index + 1}` }));
  lines.splice(12, 0, { start: 35000, value: '' });
  const { requests, errors } = await fixture(page, { localLyrics: [{ synced: true, offset: 500, line: lines }] });
  await page.getByRole('button', { name: 'Open playback sidebar', exact: true }).click();
  const sidebar = page.locator('#playback-sidebar');
  await expect(sidebar.locator('.lyrics-lines p')).toHaveCount(31);
  const seek = page.getByRole('slider', { name: 'Seek', exact: true });
  await expect(seek).toHaveAttribute('max', '120');
  await seek.fill('18');
  await expect(sidebar.locator('.lyrics-lines p.active')).toHaveText('Library line 7');
  await expect(sidebar.locator('.lyrics-lines p.active')).toBeInViewport();
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  // Deliver an actual media timeupdate to the playing audio slot.
  await page.locator('audio').evaluateAll(elements => {
    const audio = elements.find(audio => !audio.paused);
    audio.currentTime = 60;
    audio.dispatchEvent(new Event('timeupdate'));
  });
  await expect(sidebar.locator('.lyrics-lines p.active')).toHaveText('Library line 21');
  await expect(sidebar.locator('.lyrics-lines p.active')).toBeInViewport();
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await expect(sidebar.locator('.lyrics-lines p.active')).toHaveText('Library line 21');
  await seek.fill('3');
  await expect(sidebar.locator('.lyrics-lines p.active')).toHaveText('Library line 2');
  await seek.fill('35');
  await expect(sidebar.locator('.lyrics-lines p.active')).toHaveText('');
  await seek.fill('60');
  await expect(sidebar.locator('.lyrics-lines p.active')).toHaveText('Library line 21');
  await page.screenshot({ path: test.info().outputPath('local-synced-lyrics.png') });
  expect(requests.filter(request => request === 'getLyricsBySongId')).toHaveLength(1);
  expect(requests).not.toContain('getLyrics');
  expect(errors).toEqual([]);
});

for (const mode of ['structured plain', 'older server', 'no lyrics']) {
  test(`local lyrics handle ${mode} without disrupting playback`, async ({ page }) => {
    const { errors } = await fixture(page, {
      localLyricsStatus: mode === 'older server' ? 404 : 200,
      localLyrics: mode === 'structured plain' ? [{ synced: false, line: [{ start: 0, value: 'Untimed verse' }] }] : [],
      legacyLyrics: mode === 'no lyrics' ? '' : 'First lyric\nSecond lyric',
    });
    await page.getByRole('button', { name: 'Open playback sidebar', exact: true }).click();
    const sidebar = page.locator('#playback-sidebar');
    if (mode === 'no lyrics') await expect(sidebar).toContainText('No lyrics found');
    else await expect(sidebar.locator('.lyrics-lines p.plain')).toHaveCount(mode === 'structured plain' ? 1 : 2);
    await expect(sidebar.locator('.lyrics-lines p.active')).toHaveCount(0);
    if (mode !== 'no lyrics') {
      expect(await sidebar.locator('.lyrics-lines').evaluate(el => el.querySelector('p').getBoundingClientRect().top - el.getBoundingClientRect().top)).toBeLessThan(4);
      await expect(sidebar.locator('.lyrics-lines p').first()).toHaveCSS('filter', 'none');
    }
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
    expect(errors).toEqual([]);
  });
}

test('late local lyrics cannot overwrite radio lyrics after switching playback modes', async ({ page }) => {
  let finish;
  const holdLocalLyrics = new Promise(resolve => { finish = resolve; });
  await fixture(page, { holdLocalLyrics, localLyrics: [{ synced: true, line: [{ start: 0, value: 'Stale local verse' }] }], lyricsEnabled: true, lyricsResponse: { songId: 'heard', synced: true, offsetMs: 0, lines: [{ startMs: 0, text: 'Radio verse' }] } });
  await page.getByRole('button', { name: 'Open playback sidebar', exact: true }).click();
  const sidebar = page.locator('#playback-sidebar');
  await expect(sidebar).toContainText('Loading lyrics');
  await page.locator('.sidebar').getByRole('button', { name: 'Radio', exact: true }).click();
  await page.getByRole('button', { name: 'Tune In', exact: true }).click();
  await expect(sidebar).toContainText('Radio verse');
  finish();
  await expect(sidebar).not.toContainText('Stale local verse');
  await page.getByRole('button', { name: 'Stop radio', exact: true }).click();
});


test('lyrics fill their lower sidebar allocation at every window size and emphasize the current verse', async ({ page }) => {
  await page.addInitScript(() => {
    const times = new WeakMap();
    Object.defineProperty(HTMLMediaElement.prototype, 'duration', { get() { return 120; } });
    Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', { get() { return times.get(this) || 0; }, set(time) { times.set(this, time); } });
  });
  const verses = ['Leave the porch light on', 'Let the evening settle in', 'We have time enough to listen', 'To the streets beneath the rain', 'Keep the melody beside you', 'Let the quiet find its way'];
  const { errors } = await fixture(page, { localLyrics: [{ synced: true, line: Array.from({ length: 48 }, (_, index) => ({ start: index * 3000, value: verses[index % verses.length] })) }] });
  await page.getByRole('button', { name: 'Open playback sidebar', exact: true }).click();
  const sidebar = page.locator('#playback-sidebar'), lines = sidebar.locator('.lyrics-lines');
  await expect(lines.locator('p')).toHaveCount(48);
  const seek = page.getByRole('slider', { name: 'Seek', exact: true });
  await expect(seek).toHaveAttribute('max', '120');
  await seek.fill('42');
  await expect(lines.locator('p.active')).toHaveText('We have time enough to listen');
  for (const [width, height] of [[1440, 720], [1440, 1200], [900, 900]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(async () => lines.evaluate(el => {
      const sidebar = el.closest('.right-sidebar');
      return Math.abs(sidebar.getBoundingClientRect().bottom - parseFloat(getComputedStyle(sidebar).paddingBottom) - el.getBoundingClientRect().bottom);
    })).toBeLessThan(2);
    const metrics = await lines.evaluate(el => {
      const active = el.querySelector('p.active'), context = el.querySelector('p:not(.active)');
      const activeStyle = getComputedStyle(active), contextStyle = getComputedStyle(context);
      const pane = el.closest('.lyrics-panel');
      const allocatedHeight = pane.clientHeight - pane.querySelector('.lyrics-track').getBoundingClientRect().height - parseFloat(getComputedStyle(pane).rowGap);
      return { allocatedHeight, activeSize: parseFloat(activeStyle.fontSize), activeWeight: Number(activeStyle.fontWeight), contextSize: parseFloat(contextStyle.fontSize), contextWeight: Number(contextStyle.fontWeight), gap: parseFloat(getComputedStyle(el).rowGap), fitsWidth: [...el.querySelectorAll('p')].every(p => p.scrollWidth <= p.clientWidth), height: el.clientHeight };
    });
    expect(metrics.activeSize).toBeGreaterThanOrEqual(metrics.contextSize * 1.4);
    expect(metrics.activeWeight).toBeGreaterThanOrEqual(600);
    expect(metrics.activeWeight).toBeGreaterThan(metrics.contextWeight);
    expect(metrics.contextSize).toBeGreaterThanOrEqual(18);
    expect(metrics.gap).toBeLessThanOrEqual(4);
    expect(metrics.fitsWidth).toBe(true);
    // The lyrics must fill the lower allocation completely, rather than the old standalone sidebar.
    expect(Math.abs(metrics.height - metrics.allocatedHeight)).toBeLessThan(2);
    const upperPane = await sidebar.locator('.queue-panel-section').boundingBox();
    const lowerPane = await sidebar.locator('.playback-lyrics-section').boundingBox();
    expect(lowerPane.y).toBeGreaterThan(upperPane.y + upperPane.height);
    expect(lowerPane.height).toBeGreaterThan(upperPane.height);
    await expect(lines.locator('p.active')).toHaveAttribute('aria-current', 'true');
    await expect(lines.locator('p.active')).toBeInViewport();
    await expectCenteredLyric(lines);
    const listBox = await lines.boundingBox(), footer = await page.locator('.player-bar').boundingBox();
    expect(listBox.y + listBox.height).toBeLessThanOrEqual(footer.y);
    await page.screenshot({ path: test.info().outputPath(`lyrics-${width}-${height}.png`) });
  }
  await seek.fill('117');
  await expect(lines.locator('p.active')).toHaveText('To the streets beneath the rain');
  await expect(lines.locator('p.active')).toBeInViewport();
  expect(errors).toEqual([]);
});


for (const count of [1, 6]) {
  test(`synced lyrics center first and final wrapped verses through resizing (${count} lines)`, async ({ page }) => {
    await installTimingFixture(page, 120);
    const { errors } = await fixture(page, { localLyrics: [{ synced: true, line: Array.from({ length: count }, (_, i) => ({ start: i * 3000, value: `Verse ${i}: keep the melody beside you, through the streets beneath the rain, until the evening settles in` })) }] });
    await page.getByRole('button', { name: 'Open playback sidebar', exact: true }).click();
    const lines = page.locator('#playback-sidebar .lyrics-lines');
    const seek = page.getByRole('slider', { name: 'Seek', exact: true });
    await expect(lines.locator('p')).toHaveCount(count);
    for (const time of [0, Math.floor(count / 2) * 3, (count - 1) * 3]) {
      await seek.fill(String(time));
      await expect(lines.locator('p.active')).toContainText(`Verse ${time / 3}:`);
      for (const [width, height] of [[1440, 900], [900, 650]]) {
        await page.setViewportSize({ width, height });
        await expectCenteredLyric(lines);
        await page.getByRole('separator', { name: 'Resize right sidebar', exact: true }).press('End');
        await expectCenteredLyric(lines);
        await page.getByRole('separator', { name: 'Resize right sidebar', exact: true }).press('Home');
        await expectCenteredLyric(lines);
      }
      if (count === 6) await page.screenshot({ path: test.info().outputPath(`lyrics-centered-${time}.png`) });
    }
    expect(errors).toEqual([]);
  });
}

test('synced lyric focus blurs distant lines in both directions and follows seeking', async ({ page }) => {
  await installTimingFixture(page, 120);
  const { errors } = await fixture(page, { localLyrics: [{ synced: true, line: Array.from({ length: 20 }, (_, i) => ({ start: 10000 + i * 3000, value: `Verse ${i}: leave the porch light on` })) }] });
  await page.getByRole('button', { name: 'Open playback sidebar', exact: true }).click();
  // Avoid hovering a verse while measuring its resting blur.
  await page.mouse.move(0, 0);
  const lines = page.locator('#playback-sidebar .lyrics-lines'), rows = lines.locator('p');
  const seek = page.getByRole('slider', { name: 'Seek', exact: true });
  // Before the first timestamp, focus the first verse without marking it active.
  await seek.fill('0');
  await expect(lines.locator('p.active')).toHaveCount(0);
  await expect(rows.nth(0)).toHaveCSS('filter', 'none');
  await expect(rows.nth(1)).toHaveCSS('filter', 'none');
  await expect(rows.nth(2)).toHaveCSS('filter', 'blur(1px)');
  await expect(rows.nth(3)).toHaveCSS('filter', 'blur(2px)');
  await rows.nth(3).hover();
  await expect(rows.nth(3)).toHaveCSS('filter', 'blur(2px)');
  await page.mouse.move(0, 0);
  await page.screenshot({ path: test.info().outputPath('lyrics-before-first-timestamp.png') });
  for (const current of [6, 10, 0, 19]) {
    await seek.fill(String(10 + current * 3));
    await expect(lines.locator('p.active')).toContainText(`Verse ${current}:`);
    await expectCenteredLyric(lines);
    for (const offset of [-3, -2, -1, 0, 1, 2, 3]) {
      const index = current + offset;
      if (index < 0 || index >= 20) continue;
      await expect(rows.nth(index)).toHaveAttribute('data-distance', String(Math.min(3, Math.abs(offset))));
      await expect(rows.nth(index)).toHaveCSS('filter', Math.abs(offset) < 2 ? 'none' : Math.abs(offset) === 2 ? 'blur(1px)' : 'blur(2px)');
    }
  }
  await seek.fill('40');
  await expectCenteredLyric(lines);
  await page.screenshot({ path: test.info().outputPath('lyrics-distance-focus.png') });
  const distant = rows.nth(12);
  await distant.hover();
  await expect(distant).toHaveCSS('filter', 'blur(1px)');
  expect(errors).toEqual([]);
});

async function installTimingFixture(page, duration) {
  await page.addInitScript(duration => {
    window.timingFixture = { duration };
    const times = new WeakMap();
    Object.defineProperty(HTMLMediaElement.prototype, 'duration', { get() { return window.timingFixture.duration; } });
    Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', { get() { return times.get(this) || 0; }, set(time) { times.set(this, time); } });
  }, duration);
}

test('library progress reaches fractional endpoints and follows the active media duration', async ({ page }) => {
  await installTimingFixture(page, 183.75);
  const { errors } = await fixture(page);
  const seek = page.getByRole('slider', { name: 'Seek', exact: true });
  await expect(seek).toHaveAttribute('max', '183.75');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.locator('audio').evaluateAll(elements => {
    const audio = elements.find(audio => !audio.paused);
    audio.currentTime = 183.25; audio.dispatchEvent(new Event('timeupdate'));
  });
  await expect(seek).toHaveValue('183.25');
  await expect(page.locator('.seek-row span')).toHaveText(['3:03', '3:04']);
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await seek.press('End');
  await expect(seek).toHaveValue('183.75');
  await page.locator('audio').evaluateAll(elements => {
    window.timingFixture.duration = 200.5;
    const audio = elements.find(audio => !audio.paused);
    audio.currentTime = 190.25; audio.dispatchEvent(new Event('timeupdate'));
  });
  await expect(seek).toHaveAttribute('max', '200.5');
  await expect(seek).toHaveValue('190.25');
  await expect(page.locator('.seek-row span')).toHaveText(['3:10', '3:21']);
  // Standby events must not overwrite the active track's timing.
  await page.locator('audio').evaluateAll(elements => {
    const standby = elements.slice(0, 2).find(audio => audio.paused);
    Object.defineProperty(standby, 'duration', { configurable: true, value: 999 });
    standby.dispatchEvent(new Event('durationchange'));
    standby.currentTime = 900; standby.dispatchEvent(new Event('timeupdate'));
    delete standby.duration;
  });
  await expect(seek).toHaveAttribute('max', '200.5');
  await expect(seek).toHaveValue('190.25');
  await page.screenshot({ path: test.info().outputPath('media-duration-after.png') });
  // Changing tracks replaces the preceding duration instead of retaining its endpoint.
  await page.evaluate(() => { window.timingFixture.duration = 61.4; });
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.locator('.player-bar .now-playing-copy .track-title')).toHaveText('Album a track 2');
  await page.locator('audio').evaluateAll(elements => {
    const audio = elements.find(audio => !audio.paused); audio.dispatchEvent(new Event('loadedmetadata'));
  });
  await expect(seek).toHaveAttribute('max', '61.4');
  await expect(page.locator('.seek-row span').last()).toHaveText('1:02');
  expect(errors).toEqual([]);
});

test('library progress uses a finite catalog fallback until media duration is available', async ({ page }) => {
  await installTimingFixture(page, null);
  // Infinity represents media metadata whose duration is not yet known.
  await page.addInitScript(() => { window.timingFixture.duration = Infinity; });
  await fixture(page);
  const seek = page.getByRole('slider', { name: 'Seek', exact: true });
  await expect(seek).toHaveAttribute('max', '120');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.locator('audio').evaluateAll(elements => {
    window.timingFixture.duration = 125.5;
    const audio = elements.find(audio => !audio.paused); audio.currentTime = 124.5; audio.dispatchEvent(new Event('timeupdate'));
  });
  await expect(seek).toHaveAttribute('max', '125.5');
  await expect(seek).toHaveValue('124.5');
  await expect(page.locator('.seek-row span')).toHaveText(['2:04', '2:06']);
});

test('Instrument Sans loads locally across the app and its full license is readable', async ({ page }) => {
  const requests = [];
  page.on('request', request => { if (/\.woff2/.test(request.url())) requests.push(request.url()); });
  await fixture(page, { localLyrics: [{ synced: true, line: [{ start: 0, value: 'Leave the porch light on' }] }] });
  await page.getByRole('button', { name: 'Open playback sidebar', exact: true }).click();
  const active = page.locator('.lyrics-lines p.active');
  await expect(active).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const { root } = await cdp.send('DOM.getDocument');
  const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '.lyrics-lines p.active' });
  const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
  expect(fonts.some(font => font.isCustomFont && font.familyName === 'Instrument Sans' && font.glyphCount > 0)).toBe(true);
  expect(requests.length).toBeGreaterThan(0);
  expect(requests.every(url => new URL(url).origin === 'http://127.0.0.1:1421')).toBe(true);
  const family = await page.locator('.sidebar').getByRole('button', { name: 'Artists', exact: true }).evaluate(el => getComputedStyle(el).fontFamily);
  expect(family).toContain('Instrument Sans');
  await expect(active).toHaveCSS('font-weight', '600');
  await page.screenshot({ path: test.info().outputPath('instrument-sans-app.png') });
  await page.locator('.sidebar').getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByText('Typography & licenses', { exact: true }).click();
  const license = page.locator('.about-font-license pre');
  await expect(license).toBeVisible();
  await expect(license).toContainText('Copyright 2022 The Instrument Sans Project Authors');
  await expect(license).toContainText('SIL OPEN FONT LICENSE Version 1.1');
  expect((await license.textContent()).length).toBeGreaterThan(4000);
  await page.screenshot({ path: test.info().outputPath('font-license.png') });
});


test('library seek waits for the media engine to confirm the actual position', async ({ page }) => {
  await installTimingFixture(page, 120);
  await fixture(page);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.locator('audio').first().evaluate(audio => {
    audio.currentTime = 30;
    audio.dispatchEvent(new Event('timeupdate'));
    Object.defineProperty(audio, 'seeking', { configurable: true, value: true });
  });
  const seek = page.getByRole('slider', { name: 'Seek', exact: true });
  await seek.fill('110');
  await expect(page.locator('.seek-row span').first()).toHaveText('0:30');
  await page.locator('audio').first().evaluate(audio => {
    // An engine can land somewhere other than the requested target.
    audio.currentTime = 104.25;
    Object.defineProperty(audio, 'seeking', { configurable: true, value: false });
    audio.dispatchEvent(new Event('seeked'));
  });
  await expect(seek).toHaveValue('104.25');
  await expect(page.locator('.seek-row span').first()).toHaveText('1:44');
});

test('supported originals use raw streams and decoding failure falls back only once', async ({ page }) => {
  await page.addInitScript(() => { HTMLMediaElement.prototype.canPlayType = () => 'probably'; });
  const { errors } = await fixture(page, { mediaType: 'audio/flac' });
  await expect.poll(() => page.locator('audio').first().evaluate(a => new URL(a.src).searchParams.get('format'))).toBe('raw');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.locator('audio').first().dispatchEvent('error');
  await expect.poll(() => page.locator('audio').first().evaluate(a => new URL(a.src).searchParams.has('format'))).toBe(false);
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await page.locator('audio').first().dispatchEvent('error');
  await expect(page.locator('.player-error')).toHaveText('Track stream failed.');
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('real media clock and completed seeks drive progress through a real track end', async ({ page }) => {
  await page.addInitScript(() => {
    window.mediaEvents = [];
    for (const name of ['loadedmetadata','durationchange','seeking','seeked','timeupdate','play','pause','ended','error']) {
      document.addEventListener(name, event => {
        const a = event.target;
        if (a instanceof HTMLMediaElement) window.mediaEvents.push({ event: name, time: a.currentTime, duration: a.duration, paused: a.paused, seeking: a.seeking, slot: Array.from(document.querySelectorAll('audio')).indexOf(a) });
      }, true);
    }
  });
  const { errors } = await fixture(page, { realMedia: true, mediaType: 'audio/wav' });
  const seek = page.getByRole('slider', { name: 'Seek', exact: true });
  await expect(seek).toHaveAttribute('max', '6');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await seek.fill('2');
  await expect.poll(() => page.locator('audio').first().evaluate(a => !a.seeking && a.currentTime >= 2)).toBe(true);
  await expect.poll(async () => Number(await seek.inputValue())).toBeGreaterThanOrEqual(2);
  await expect.poll(() => page.locator('audio').first().evaluate(a => a.currentTime)).toBeGreaterThan(2.2);
  const comparison = await page.locator('audio').first().evaluate(a => ({ time: a.currentTime, display: Number(document.querySelector('input[aria-label="Seek"]').value) }));
  expect(Math.abs(comparison.time - comparison.display)).toBeLessThan(0.5);
  await seek.fill('5');
  try {
    await expect(page.locator('.player-bar .now-playing-copy .track-title')).toHaveText('Album a track 2', { timeout: 5000 });
  } finally {
    await test.info().attach('real-media-events', { body: JSON.stringify(await page.evaluate(() => ({ events: window.mediaEvents, final: Array.from(document.querySelectorAll('audio')).map(a => ({ time: a.currentTime, duration: a.duration, paused: a.paused, seeking: a.seeking, ended: a.ended, readyState: a.readyState })) })), null, 2), contentType: 'application/json' });
  }
  expect(errors).toEqual([]);
});

test('Facet is the default with a vector brand, readable state colors and retained alternative themes', async ({ page }) => {
  await fixture(page, { localLyrics: [{ synced: true, line: [{ start: 0, value: 'A clear current lyric' }] }] });
  await expect(page.locator('.app-shell')).toHaveClass(/theme-prism/);
  await expect(page.locator('.brand-mark')).toHaveAttribute('src', /facet.*svg/);
  const colors = await page.locator('.app-shell').evaluate(el => {
    const css = getComputedStyle(el);
    return { accent: css.getPropertyValue('--prism-accent').trim(), highlight: css.getPropertyValue('--prism-highlight').trim(), background: css.backgroundColor };
  });
  expect(colors).toEqual({ accent: '#adc8de', highlight: '#59a99e', background: 'rgb(19, 22, 25)' });
  await page.getByRole('button', { name: 'Open playback sidebar', exact: true }).click();
  await expect(page.locator('.lyrics-lines p.active')).toHaveCSS('border-left-color', 'rgb(89, 169, 158)');
  for (const width of [1440, 1100, 900]) {
    await page.setViewportSize({ width, height: 1000 });
    await expect.poll(() => page.locator('.app-shell').evaluate(el => el.getBoundingClientRect().height)).toBe(1000);
    await page.waitForTimeout(250);
    const resume = await page.locator('.home-resume-card').boundingBox();
    const radio = await page.locator('.home-dashboard-lead .home-radio-card').boundingBox();
    expect(radio.y >= resume.y + resume.height || radio.x >= resume.x + resume.width).toBe(true);
    await page.screenshot({ path: test.info().outputPath(`facet-lyrics-${width}.png`) });
  }
  await page.locator('.sidebar').getByRole('button', { name: 'Settings', exact: true }).click();
  const facet = page.getByRole('button', { name: /Facet Teal, pale blue and periwinkle/ });
  await expect(facet).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: /Ocean Blue and sea-glass/ }).click();
  await expect(page.locator('.app-shell')).toHaveClass(/theme-ocean/);
  await facet.click();
  await expect(page.locator('.app-shell')).toHaveClass(/theme-prism/);
});


test('Library expands accessibly, remembers collapse, and Recently added replaces Discover', async ({ page }) => {
  const { errors } = await fixture(page);
  const nav = page.getByRole('complementary', { name: 'Primary navigation' });
  const library = nav.getByRole('button', { name: 'Library', exact: true });
  await expect(library).toHaveAttribute('aria-expanded', 'true');
  await library.focus(); await page.keyboard.press('Space');
  await expect(library).toHaveAttribute('aria-expanded', 'false');
  await expect(nav.getByRole('button', { name: 'Artists', exact: true })).toBeHidden();
  await page.reload();
  await expect(library).toHaveAttribute('aria-expanded', 'false');
  await library.click();
  await nav.getByRole('button', { name: 'Albums', exact: true }).click();
  await expect(page.locator('.library-view-switcher').getByRole('button', { name: 'Albums', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(nav.getByRole('button', { name: 'Discover', exact: true })).toHaveCount(0);
  await nav.getByRole('button', { name: 'Recently added', exact: true }).click();
  await expect(page.locator('.browser-heading h3')).toHaveText('Recently added');
  expect(errors).toEqual([]);
});

test('Library title and section controls stay below Search while all four sections scroll', async ({ page }) => {
  await fixture(page, { largeLibrary: true, artwork: true });
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.locator('.cover-wash-backdrop')).toBeVisible();
  await page.getByRole('button', { name: 'Open playback sidebar', exact: true }).click();
  for (const width of [1440, 980]) {
    await page.setViewportSize({ width, height: 800 });
    for (const section of ['Artists', 'Albums', 'Songs', 'Playlists']) {
      await page.locator('.sidebar').getByRole('button', { name: section, exact: true }).click();
      const panel = page.locator(`.view-${section.toLowerCase()}`), header = panel.locator('.library-browser-heading');
      await expect(header).toBeVisible();
      const surface = await header.evaluate(el => ({ background: getComputedStyle(el).backgroundColor, blur: getComputedStyle(el).backdropFilter || getComputedStyle(el).webkitBackdropFilter }));
      expect(surface.background).toBe('rgba(0, 0, 0, 0)');
      expect(surface.blur).toBe('none');
      const scroller = panel.locator('.library-browser-content');
      await expect.poll(() => scroller.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
      expect((await scroller.boundingBox()).y).toBeGreaterThanOrEqual((await header.boundingBox()).y + (await header.boundingBox()).height);
      const before = await header.boundingBox(), search = await page.locator('.topbar').boundingBox();
      expect(before.y - search.y - search.height).toBeLessThan(20);
      await scroller.evaluate(el => { el.scrollTop = el.scrollHeight / 2; });
      if (section === 'Songs') await expect.poll(() => panel.locator('.song-browser-row').first().getAttribute('aria-posinset').then(Number)).toBeGreaterThan(1);
      await expect.poll(async () => Math.abs((await header.boundingBox()).y - before.y)).toBeLessThan(2);
      await expect(header.getByRole('button', { name: section, exact: true })).toBeInViewport();
      if (section === 'Artists' || section === 'Albums') {
        await panel.getByRole('button', { name: 'Jump to Z', exact: true }).click();
        const target = panel.locator('[id$="-Z"]');
        await expect(target).toBeInViewport();
        await expect.poll(async () => (await target.boundingBox()).y - (await header.boundingBox()).y - (await header.boundingBox()).height).toBeLessThan(24);
        await expect.poll(async () => (await target.boundingBox()).y - (await header.boundingBox()).y - (await header.boundingBox()).height).toBeGreaterThanOrEqual(0);
      }
      if (width === 1440) await header.screenshot({ path: test.info().outputPath(`library-wash-${section}.png`) });
      if (section === 'Playlists') await page.screenshot({ path: test.info().outputPath(`library-sticky-${width}.png`) });
    }
  }
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.locator('.sidebar').getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('checkbox', { name: /Low performance mode/ }).check();
  await page.locator('.sidebar').getByRole('button', { name: 'Songs', exact: true }).click();
  await expect(page.locator('.cover-wash-backdrop')).toHaveCount(0);
  await expect(page.locator('.library-browser-heading')).toBeVisible();
});

test('Home recently played See all opens albums instead of individual listening history', async ({ page }) => {
  await fixture(page);
  const shelf = page.locator('.home-album-shelf').filter({ has: page.getByRole('heading', { name: 'Keep It Going', exact: true }) });
  await expect(shelf).toBeVisible();
  await shelf.getByRole('button', { name: 'See all', exact: false }).click();
  await expect(page.locator('.browser-heading h3')).toHaveText('Recently played albums');
  await expect(page.locator('.album-list-row')).toHaveCount(2);
  await expect(page.locator('.history-track-row')).toHaveCount(0);
});

for (const ready of [true, false]) {
  test(`ended track selects the next song during a pending play (preloaded: ${ready})`, async ({ page }) => {
    await installTimingFixture(page, 120);
    const { errors } = await fixture(page);
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await page.evaluate(ready => {
      const originalPlay = HTMLMediaElement.prototype.play;
      let pending;
      HTMLMediaElement.prototype.play = function () {
        if (new URL(this.src).searchParams.get('id') === 'a-1') {
          pending ||= new Promise(resolve => { window.finishNextPlay = () => originalPlay.call(this).then(resolve); });
          return pending;
        }
        return originalPlay.call(this);
      };
      const [current, standby] = document.querySelectorAll('audio');
      Object.defineProperty(standby, 'readyState', { configurable: true, value: ready ? 4 : 0 });
      Object.defineProperty(current, 'ended', { configurable: true, value: true });
      current.currentTime = 120; current.dispatchEvent(new Event('ended'));
    }, ready);
    await expect(page.locator('.player-bar .track-title')).toHaveText('Album a track 2');
    await expect(page.locator('.player-loading')).toHaveText('Loading…');
    await page.evaluate(() => window.finishNextPlay());
    await expect(page.locator('.player-loading')).toHaveCount(0);
    await expect(page.locator('.player-bar .track-title')).toHaveText('Album a track 2');
    // Handoff completion must re-arm preloading for the following song.
    await expect.poll(() => page.locator('audio').nth(ready ? 0 : 1).evaluate(a => new URL(a.src).searchParams.get('id'))).toBe('a-2');
    expect(errors).toEqual([]);
  });
}

test('a completed endpoint seek advances immediately and repeat one restarts the same song', async ({ page }) => {
  await installTimingFixture(page, 120);
  await fixture(page);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.locator('audio').first().evaluate(audio => { audio.currentTime = 120; audio.dispatchEvent(new Event('seeked')); });
  await expect(page.locator('.player-bar .track-title')).toHaveText('Album a track 2');
  await page.getByRole('button', { name: 'Enable repeat all', exact: true }).click();
  await page.getByRole('button', { name: 'Enable repeat one', exact: true }).click();
  await page.locator('audio').evaluateAll(elements => {
    const audio = elements.slice(0, 2).find(a => !a.paused);
    audio.currentTime = 120; audio.dispatchEvent(new Event('seeked'));
  });
  await expect(page.locator('.player-bar .track-title')).toHaveText('Album a track 2');
  await expect(page.getByRole('slider', { name: 'Seek', exact: true })).toHaveValue('0');
});


test('an old pending handoff cannot replace or pause a later Next selection', async ({ page }) => {
  await installTimingFixture(page, 120);
  await fixture(page);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.evaluate(() => {
    const originalPlay = HTMLMediaElement.prototype.play;
    let pending;
    HTMLMediaElement.prototype.play = function () {
      if (new URL(this.src).searchParams.get('id') === 'a-1') {
        pending ||= new Promise(resolve => { window.finishOldHandoff = () => originalPlay.call(this).then(resolve); });
        return pending;
      }
      return originalPlay.call(this);
    };
    const [current, standby] = document.querySelectorAll('audio');
    Object.defineProperty(standby, 'readyState', { configurable: true, value: 4 });
    current.currentTime = 120; current.dispatchEvent(new Event('seeked'));
  });
  await expect(page.locator('.player-bar .track-title')).toHaveText('Album a track 2');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.locator('.player-bar .track-title')).toHaveText('Album a track 3');
  await page.evaluate(() => window.finishOldHandoff());
  await expect(page.locator('.player-bar .track-title')).toHaveText('Album a track 3');
  expect(await page.locator('audio').nth(1).evaluate(a => a.paused)).toBe(false);
});

test('crossfade retains its volume ramp and Pause cancels both audio slots', async ({ page }) => {
  await installTimingFixture(page, 120);
  await fixture(page);
  await page.locator('.sidebar').getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Enable crossfade', exact: true }).check();
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  const configuredVolume = await page.locator('audio').first().evaluate(a => a.volume);
  await page.locator('audio').evaluateAll(elements => {
    Object.defineProperty(elements[1], 'readyState', { configurable: true, value: 4 });
    elements[0].currentTime = 116; elements[0].dispatchEvent(new Event('timeupdate'));
  });
  await expect(page.locator('.player-bar .track-title')).toHaveText('Album a track 2');
  await expect.poll(() => page.locator('audio').nth(1).evaluate(a => a.volume)).toBeGreaterThan(0);
  const volumes = await page.locator('audio').evaluateAll(elements => elements.slice(0, 2).map(a => a.volume));
  expect(volumes[0]).toBeLessThan(configuredVolume);
  expect(volumes[1]).toBeLessThan(configuredVolume);
  expect(volumes[0] + volumes[1]).toBeCloseTo(configuredVolume, 4);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  expect(await page.locator('audio').evaluateAll(elements => elements.slice(0, 2).every(a => a.paused))).toBe(true);
  await expect(page.locator('.player-bar .track-title')).toHaveText('Album a track 2');
});


test('seeking to the end while paused stays paused with crossfade enabled', async ({ page }) => {
  await installTimingFixture(page, 120);
  await fixture(page);
  await page.locator('.sidebar').getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Enable crossfade', exact: true }).check();
  await page.locator('audio').evaluateAll(elements => {
    Object.defineProperty(elements[1], 'readyState', { configurable: true, value: 4 });
    elements[0].currentTime = 120; elements[0].dispatchEvent(new Event('seeked'));
    Object.defineProperty(elements[0], 'ended', { configurable: true, value: true });
    elements[0].dispatchEvent(new Event('ended'));
  });
  await expect(page.locator('.player-bar .track-title')).toHaveText('Album a track 1');
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  expect(await page.locator('audio').evaluateAll(elements => elements.slice(0, 2).every(a => a.paused))).toBe(true);
});


test('MP3 playback with FLAC mode enabled has no compatibility warning or recorder', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window.navigator, 'platform', { configurable: true, get: () => 'MacIntel' }));
  await fixture(page, { realMedia: true, mediaType: 'audio/mpeg' });
  await page.locator('.sidebar').getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Prepare FLAC tracks for accurate seeking', exact: true }).check();
  await expect(page.getByRole('heading', { name: 'Playback diagnostics', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Start recording', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => page.locator('audio').first().evaluate(a => !a.paused && !a.src.startsWith('blob:'))).toBe(true);
  await expect(page.getByText(/Compatibility unavailable/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
});

async function flacFixture(page, { holdFirst, failPreparation = false, samplePath } = {}) {
  await page.addInitScript(() => {
    Object.defineProperty(window.navigator, 'platform', { configurable: true, get: () => 'MacIntel' });
    const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
    window.flacCreated = []; window.flacRevoked = [];
    URL.createObjectURL = blob => { const url = create(blob); window.flacCreated.push(url); return url; };
    URL.revokeObjectURL = url => { window.flacRevoked.push(url); revoke(url); };
  });
  const { errors } = await fixture(page, { realMedia: true, mediaType: 'audio/flac' });
  const bytes = readFileSync(samplePath || new URL('./fixtures/clock-24bit.flac', import.meta.url));
  const preparationRequests = [];
  await page.route('**/rest/stream*', async route => {
    const request = route.request(), id = new URL(request.url()).searchParams.get('id');
    if (request.resourceType() === 'fetch') {
      preparationRequests.push(id);
      if (id === 'a-0') await holdFirst;
      if (failPreparation) return route.fulfill({ status: 503, body: 'Fixture preparation unavailable' });
    }
    const range = /bytes=(\d+)-(\d*)/.exec(request.headers().range || '');
    const start = range ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(Number(range[2]), bytes.length - 1) : bytes.length - 1;
    try {
      await route.fulfill({ status: range ? 206 : 200, contentType: 'audio/flac', headers: { 'Content-Length': String(end - start + 1), 'Accept-Ranges': 'bytes', ...(range ? { 'Content-Range': `bytes ${start}-${end}/${bytes.length}` } : {}) }, body: bytes.subarray(start, end + 1) });
    } catch { /* A cancelled preparation can finish after its request was aborted. */ }
  });
  await page.locator('.sidebar').getByRole('button', { name: 'Settings', exact: true }).click();
  const toggle = page.getByRole('checkbox', { name: 'Prepare FLAC tracks for accurate seeking', exact: true });
  await expect(toggle).not.toBeChecked();
  expect(preparationRequests).toEqual([]);
  return { toggle, errors, preparationRequests };
}

test('a pending non-crossfade handoff cannot allow the old player to restart', async ({ page }) => {
  await installTimingFixture(page, 120);
  const { errors } = await fixture(page);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.evaluate(() => {
    const play = HTMLMediaElement.prototype.play;
    let pending;
    HTMLMediaElement.prototype.play = function () {
      const started = play.call(this);
      if (new URL(this.src, window.location.href).searchParams.get('id') === 'a-1') {
        pending ||= new Promise(resolve => { window.finishNextPlay = resolve; });
        return pending;
      }
      return started;
    };
    const [current, standby] = document.querySelectorAll('audio');
    Object.defineProperty(standby, 'readyState', { configurable: true, value: 4 });
    Object.defineProperty(current, 'ended', { configurable: true, value: true });
    current.currentTime = 120; current.dispatchEvent(new Event('ended'));
  });
  await expect(page.locator('.player-bar .track-title')).toHaveText('Album a track 2');
  await expect.poll(() => page.locator('audio').nth(1).evaluate(a => !a.paused)).toBe(true);
  await expect(page.locator('audio').first()).not.toHaveAttribute('src');
  await page.locator('audio').first().evaluate(a => a.play());
  await expect.poll(() => page.locator('audio').first().evaluate(a => a.paused)).toBe(true);
  expect(await page.locator('audio').nth(1).evaluate(a => a.paused)).toBe(false);
  await page.evaluate(() => window.finishNextPlay());
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  expect(errors).toEqual([]);
});

test('a delayed standby playback start cannot overlap the current FLAC outside a crossfade', async ({ page }) => {
  const { toggle, errors } = await flacFixture(page);
  await toggle.check();
  await expect.poll(() => page.locator('audio').nth(1).evaluate(a => a.src.startsWith('blob:') && a.readyState >= 3)).toBe(true);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => page.locator('audio').first().evaluate(a => !a.paused)).toBe(true);
  const source = await page.locator('audio').first().evaluate(a => a.src);
  // Emulate a late engine/play request on the preloaded, inactive player.
  await page.locator('audio').nth(1).evaluate(a => a.play().catch(() => undefined));
  await expect.poll(() => page.locator('audio').nth(1).evaluate(a => a.paused)).toBe(true);
  expect(await page.locator('audio').first().evaluate(a => ({ src: a.src, paused: a.paused }))).toEqual({ src: source, paused: false });
  await expect(page.locator('.player-bar .track-title')).toHaveText('Album a track 1');
  // Repeat after a natural handoff, when the other slot owns current playback.
  await page.getByRole('slider', { name: 'Seek', exact: true }).fill('5');
  await expect(page.locator('.player-bar .track-title')).toHaveText('Album a track 2');
  await expect.poll(() => page.locator('audio').first().evaluate(a => a.src.startsWith('blob:') && a.readyState >= 3)).toBe(true);
  await page.locator('audio').first().evaluate(a => a.play().catch(() => undefined));
  await expect.poll(() => page.locator('audio').first().evaluate(a => a.paused)).toBe(true);
  expect(await page.locator('audio').nth(1).evaluate(a => a.paused)).toBe(false);
  await expect(page.locator('.player-bar .track-title')).toHaveText('Album a track 2');
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  expect(errors).toEqual([]);
});

test('FLAC compatibility is opt-in and real prepared audio seeks, advances and releases old data', async ({ page }) => {
  const { toggle, errors, preparationRequests } = await flacFixture(page);
  await toggle.check();
  await expect.poll(() => page.locator('audio').nth(1).evaluate(a => a.src.startsWith('blob:') && a.readyState >= 3)).toBe(true);
  await expect(page.getByRole('slider', { name: 'Seek', exact: true })).toHaveAttribute('max', '6');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.getByRole('slider', { name: 'Seek', exact: true }).fill('5');
  await expect(page.locator('.player-bar .track-title')).toHaveText('Album a track 2', { timeout: 5000 });
  await expect.poll(() => page.evaluate(() => window.flacRevoked.length)).toBeGreaterThan(0);
  expect(preparationRequests.slice(0, 2)).toEqual(['a-0', 'a-1']);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  expect(errors).toEqual([]);
  await page.getByRole('region', { name: 'FLAC compatibility', exact: true }).screenshot({ path: test.info().outputPath('flac-compatibility.png') });
});

test('Pause during FLAC preparation stays paused and disabling the mode resumes the same position', async ({ page }) => {
  let finish; const holdFirst = new Promise(resolve => { finish = resolve; });
  const { toggle, errors } = await flacFixture(page, { holdFirst });
  await toggle.check(); await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.locator('.player-loading')).toHaveText('Preparing lossless audio…');
  await page.getByRole('button', { name: 'Pause', exact: true }).click(); finish();
  await expect.poll(() => page.locator('audio').first().evaluate(a => a.src.startsWith('blob:') && a.readyState >= 3)).toBe(true);
  expect(await page.locator('audio').first().evaluate(a => a.paused)).toBe(true);
  await page.getByRole('slider', { name: 'Seek', exact: true }).fill('1');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => page.locator('audio').first().evaluate(a => a.currentTime)).toBeGreaterThan(1.2);
  await toggle.uncheck();
  await expect.poll(() => page.locator('audio').first().evaluate(a => !a.src.startsWith('blob:') && !a.paused && a.currentTime >= 1)).toBe(true);
  await expect.poll(() => page.evaluate(() => window.flacRevoked.length)).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Pause', exact: true }).click(); expect(errors).toEqual([]);
});

test('Next during FLAC preparation ignores the cancelled result and fallback stays playable', async ({ page }) => {
  let finish; const holdFirst = new Promise(resolve => { finish = resolve; });
  const { toggle, errors, preparationRequests } = await flacFixture(page, { holdFirst });
  await toggle.check(); await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => preparationRequests.includes('a-0')).toBe(true);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.locator('.player-bar .track-title')).toHaveText('Album a track 2');
  await expect.poll(() => page.locator('audio').first().evaluate(a => a.src.startsWith('blob:') && !a.paused)).toBe(true);
  finish(); await expect(page.locator('.player-bar .track-title')).toHaveText('Album a track 2');
  await page.locator('audio').first().dispatchEvent('error');
  await expect(page.getByText(/Compatibility unavailable/)).toHaveCount(0);
  await expect.poll(() => page.locator('audio').first().evaluate(a => !a.src.startsWith('blob:') && !a.paused)).toBe(true);
  await page.getByRole('button', { name: 'Pause', exact: true }).click(); expect(errors).toEqual([]);
});

test('failed FLAC preparation quietly uses original-stream fallback without an automatic retry loop', async ({ page }) => {
  const { toggle, errors, preparationRequests } = await flacFixture(page, { failPreparation: true });
  await toggle.check();
  await expect(page.getByText(/Compatibility unavailable/)).toHaveCount(0);
  await expect.poll(() => page.locator('audio').first().evaluate(a => a.readyState >= 3)).toBe(true);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => page.locator('audio').first().evaluate(a => !a.paused && !a.src.startsWith('blob:'))).toBe(true);
  expect(preparationRequests.filter(id => id === 'a-0')).toHaveLength(1);
  await page.getByRole('button', { name: 'Pause', exact: true }).click(); expect(errors).toEqual([]);
});

test('prepared FLAC rejection preserves play intent through the original-stream retry', async ({ page }) => {
  const { toggle, errors } = await flacFixture(page);
  await toggle.check(); await expect.poll(() => page.locator('audio').first().evaluate(a => a.src.startsWith('blob:') && a.readyState >= 3)).toBe(true);
  await page.evaluate(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (this.src.startsWith('blob:') && !window.failedPreparedPlay) {
        window.failedPreparedPlay = true;
        Object.defineProperty(this, 'error', { configurable: true, value: { code: 3 } });
        this.dispatchEvent(new Event('error'));
        return Promise.reject(new Error('Fixture prepared decode failure'));
      }
      return play.call(this);
    };
  });
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => page.locator('audio').first().evaluate(a => !a.src.startsWith('blob:') && !a.paused)).toBe(true);
  await expect(page.getByText(/Compatibility unavailable/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Pause', exact: true }).click(); expect(errors).toEqual([]);
});

test('prepared FLAC repeat one restarts and crossfade retains outgoing audio until Pause', async ({ page }) => {
  const { toggle, errors } = await flacFixture(page);
  await toggle.check(); await expect.poll(() => page.locator('audio').nth(1).evaluate(a => a.src.startsWith('blob:') && a.readyState >= 3)).toBe(true);
  const seek = page.getByRole('slider', { name: 'Seek', exact: true });
  await seek.fill('0');
  await page.getByRole('button', { name: 'Enable repeat all', exact: true }).click();
  await page.getByRole('button', { name: 'Enable repeat one', exact: true }).click();
  await page.getByRole('button', { name: 'Play', exact: true }).click(); await seek.fill('6');
  await expect.poll(() => page.locator('audio').first().evaluate(a => !a.paused && a.currentTime < 2)).toBe(true);
  await expect(page.locator('.player-bar .track-title')).toHaveText('Album a track 1');
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByRole('button', { name: 'Turn repeat off', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Enable crossfade', exact: true }).check(); await seek.fill('0');
  const outgoing = await page.locator('audio').first().evaluate(a => a.src);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.locator('.player-bar .track-title')).toHaveText('Album a track 2', { timeout: 4000 });
  expect(await page.evaluate(url => window.flacRevoked.includes(url), outgoing)).toBe(false);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect.poll(() => page.locator('audio').evaluateAll(audios => audios.slice(0, 2).every(a => a.paused))).toBe(true);
  await expect.poll(() => page.evaluate(url => window.flacRevoked.includes(url), outgoing)).toBe(true);
  expect(errors).toEqual([]);
});

test('Radio keeps prepared local audio cached and paused, and the FLAC setting is stored', async ({ page }) => {
  const { toggle, errors } = await flacFixture(page);
  await toggle.check(); await expect.poll(() => page.locator('audio').first().evaluate(a => a.src.startsWith('blob:') && a.readyState >= 3)).toBe(true);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('prism-player.settings')).flacCompatibility)).toBe(true);
  await page.getByRole('slider', { name: 'Seek', exact: true }).fill('1');
  const source = await page.locator('audio').first().evaluate(a => a.src);
  await page.locator('.sidebar').getByRole('button', { name: 'Radio', exact: true }).click();
  await page.getByRole('button', { name: 'Tune In', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Stop radio', exact: true })).toBeVisible();
  expect(await page.locator('audio').first().evaluate(a => ({ src: a.src, paused: a.paused, time: a.currentTime }))).toEqual({ src: source, paused: true, time: 0 });
  await page.getByRole('button', { name: 'Stop radio', exact: true }).click(); expect(errors).toEqual([]);
});

test.describe('optional supplied FLAC in WebKit', () => {
  test('prepared original FLAC reaches its real endpoint and hands off without the captured overrun', async ({ playwright }) => {
    test.skip(!process.env.PRISM_FLAC_SAMPLE, 'Provide a local sample path to run this private-media check.');
    test.setTimeout(45000);
    const browser = await playwright.webkit.launch({ channel: undefined });
    try {
    const context = await browser.newContext({ baseURL: 'http://127.0.0.1:1421' });
    const page = await context.newPage();
    const { toggle, errors } = await flacFixture(page, { samplePath: process.env.PRISM_FLAC_SAMPLE });
    await toggle.check();
    await expect.poll(() => page.locator('audio').nth(1).evaluate(a => a.src.startsWith('blob:') && a.readyState >= 3), { timeout: 15000 }).toBe(true);
    await expect(page.getByRole('slider', { name: 'Seek', exact: true })).toHaveAttribute('max', '112.92');
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    const started = Date.now();
    await page.getByRole('slider', { name: 'Seek', exact: true }).fill('105.759');
    await expect(page.locator('.player-bar .track-title')).toHaveText('Album a track 2', { timeout: 11000 });
    expect(Date.now() - started).toBeLessThan(11000);
    expect(await page.locator('audio').nth(1).evaluate(a => a.duration)).toBe(112.92);
    await page.getByRole('button', { name: 'Pause', exact: true }).click(); expect(errors).toEqual([]);
    } finally { await browser.close(); }
  });
});

test('workspace spacing preserves usable content and controls at native window sizes', async ({ page }) => {
  test.setTimeout(60000);
  page.setDefaultTimeout(6000);
  const { errors } = await fixture(page, { artwork: true });
  await page.locator('.sidebar').getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByLabel('Home shelves').selectOption('art');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  const measurements = [];
  for (const [width, height] of [[980, 640], [1440, 900], [1920, 1080]]) {
    await page.setViewportSize({ width, height });
    for (const sidebarOpen of [true, false]) {
      if (await page.locator('#playback-sidebar').isVisible() !== sidebarOpen) {
        await page.getByRole('group', { name: 'Player panels' }).getByRole('button', { name: sidebarOpen ? 'Open playback sidebar' : 'Close playback sidebar', exact: true }).click();
      }
      for (const screen of ['Home', 'Albums', 'Album detail', 'Radio']) {
        if (screen === 'Album detail') await page.getByRole('button', { name: 'Open Album a', exact: true }).click({ position: { x: 12, y: 12 } });
        else await page.locator('.sidebar').getByRole('button', { name: screen, exact: true }).click();
        const content = page.locator(screen === 'Home' ? '.home-dashboard-heading' : screen === 'Albums' ? '.library-browser-heading' : screen === 'Album detail' ? '.detail-page-hero' : '.radio-view');
        await expect(content).toBeVisible();
        const workspace = await page.locator('.workspace').boundingBox();
        const topbar = await page.locator('.topbar').boundingBox();
        const search = await page.locator('.topbar .global-search').boundingBox();
        const bounds = await content.boundingBox();
        const bodyWidth = await page.locator('body').evaluate(el => el.scrollWidth);
        if (screen === 'Album detail') {
          for (const action of await page.locator('.detail-actions > button').all()) {
            const box = await action.boundingBox();
            expect(box.x).toBeGreaterThanOrEqual(workspace.x);
            expect(box.x + box.width).toBeLessThanOrEqual(workspace.x + workspace.width);
          }
          const lastTrack = page.locator('.album-detail-page .track-row').last();
          await lastTrack.scrollIntoViewIfNeeded();
          await expect(lastTrack).toBeInViewport();
          await page.locator('.detail-page-hero').scrollIntoViewIfNeeded();
        }
        measurements.push({ width, height, sidebarOpen, screen, workspaceWidth: workspace.width, topbarHeight: topbar.height, searchHeight: search.height, searchTopInset: search.y - topbar.y, searchBottomInset: topbar.y + topbar.height - search.y - search.height, contentLeftInset: bounds.x - workspace.x, contentRightInset: workspace.x + workspace.width - bounds.x - bounds.width, contentWidth: bounds.width, contentTop: bounds.y });
        expect(bodyWidth).toBeLessThanOrEqual(width);
        expect(bounds.x).toBeGreaterThanOrEqual(workspace.x);
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(workspace.x + workspace.width + 1);
        const footer = await page.locator('.player-bar').boundingBox();
        expect(topbar.y + topbar.height).toBeLessThan(footer.y);
        await expect(page.getByRole('slider', { name: 'Seek', exact: true })).toBeInViewport();
        if (width !== 1920 && sidebarOpen) await page.screenshot({ path: test.info().outputPath(`spacing-${screen.replace(' ', '-')}-${width}.png`) });
      }
    }
  }
  writeFileSync(test.info().outputPath('spacing-metrics.json'), JSON.stringify(measurements, null, 2));
  for (const entry of measurements) {
    expect(entry.topbarHeight).toBeLessThanOrEqual(56);
    expect(entry.searchHeight).toBeGreaterThanOrEqual(36);
    expect(entry.searchTopInset).toBeLessThanOrEqual(10);
    expect(entry.searchBottomInset).toBeLessThanOrEqual(10);
    if (entry.screen === 'Home' && entry.width !== 1920) {
      expect(entry.contentLeftInset).toBeLessThanOrEqual(entry.width <= 1120 ? 20 : 28);
      expect(entry.contentRightInset).toBeLessThanOrEqual(entry.width <= 1120 ? 30 : 38);
    }
  }
  expect(errors).toEqual([]);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
});

test('Radio listening content centers above station details without overlap or a backdrop seam', async ({ page }) => {
  await fixture(page, { artwork: true, radioState: { nowPlaying: { title: 'A song with a long title (Live Acoustic Sessions)', artist: 'Radio Artist', album: 'A late-night session', subsonic_id: 'heard', startedAt: Date.now() - 5000 } } });
  await page.locator('.sidebar').getByRole('button', { name: 'Radio', exact: true }).click();
  await page.getByRole('button', { name: 'Tune In', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Stop radio', exact: true })).toBeVisible();
  for (const [width, height] of [[1440, 900], [1920, 1080], [980, 640]]) {
    await page.setViewportSize({ width, height });
    for (const sidebarOpen of [false, true]) {
      if (await page.locator('#playback-sidebar').isVisible() !== sidebarOpen) {
        await page.getByRole('group', { name: 'Player panels' }).getByRole('button').click();
      }
      const layout = await page.locator('.radio-hero').evaluate(el => {
        const hero = el.getBoundingClientRect();
        const cover = el.querySelector('.radio-cover-card').getBoundingClientRect();
        const copy = el.querySelector('.radio-copy').getBoundingClientRect();
        const details = el.querySelector('.radio-broadcast-details').getBoundingClientRect();
        const css = getComputedStyle(el);
        const gap = parseFloat(css.rowGap);
        const availableTop = hero.top + parseFloat(css.paddingTop);
        const availableBottom = hero.bottom - parseFloat(css.paddingBottom);
        const contentHeight = Math.max(cover.height, copy.height);
        const roomForCenter = availableBottom - availableTop >= contentHeight + details.height + gap;
        return { roomForCenter, detailsTop: details.top, contentBottom: Math.max(cover.bottom, copy.bottom), center: (availableTop + details.top - gap) / 2, coverCenter: (cover.top + cover.bottom) / 2, copyCenter: (copy.top + copy.bottom) / 2, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, backdrop: css.backdropFilter, background: css.backgroundImage };
      });
      if (layout.roomForCenter) {
        expect(Math.abs(layout.coverCenter - layout.center)).toBeLessThanOrEqual(2);
        expect(Math.abs(layout.copyCenter - layout.center)).toBeLessThanOrEqual(2);
      }
      expect(Math.abs(layout.coverCenter - layout.copyCenter)).toBeLessThanOrEqual(2);
      expect(layout.contentBottom).toBeLessThan(layout.detailsTop);
      await page.locator('.radio-broadcast-details').scrollIntoViewIfNeeded();
      await expect(page.locator('.radio-broadcast-details')).toBeInViewport();
      await page.locator('.radio-hero').evaluate(el => { el.scrollTop = 0; });
      expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth);
      expect(layout.backdrop).toBe('none');
      expect(layout.background).toBe('none');
      await expect(page.locator('.radio-dj-callout')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await expect(page.locator('.radio-dj-callout')).toHaveCSS('box-shadow', 'none');
      await expect(page.locator('.radio-dj-callout')).toHaveCSS('backdrop-filter', 'none');
      expect(await page.locator('.topbar').evaluate(el => getComputedStyle(el).backgroundImage)).toBe('none');
      await page.screenshot({ path: test.info().outputPath(`radio-centered-${width}-${sidebarOpen ? 'with-sidebar' : 'full'}.png`) });
    }
  }
  await page.getByRole('button', { name: 'Stop radio', exact: true }).click();
});

test('macOS overlay reserves native button space and keeps search and Back interactive with either sidebar layout', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window.navigator, 'platform', { value: 'MacIntel' }));
  const { errors } = await fixture(page, { artwork: true });
  await expect(page.locator('.app-shell')).toHaveClass(/macos-titlebar/);
  for (const [width, height] of [[980, 640], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    for (const collapsed of [false, true]) {
      const sidebar = page.locator('.sidebar');
      if (await sidebar.isVisible() === collapsed) await page.getByRole('button', { name: collapsed ? 'Hide left sidebar' : 'Show left sidebar', exact: true }).click();
      const search = page.getByRole('searchbox', { name: 'Search', exact: true });
      const bounds = await search.boundingBox();
      expect(bounds.y).toBeLessThan(20);
      expect(bounds.x).toBeGreaterThan(96);
      await search.fill('Album');
      await expect(search).toBeFocused();
      await search.fill('');
      await expect(page.locator('.topbar')).toHaveAttribute('data-tauri-drag-region', 'true');
      await expect(page.locator('.native-window-drag-region')).toHaveAttribute('data-tauri-drag-region', 'true');
      const drag = await page.locator('.native-window-drag-region').boundingBox();
      expect(drag.width).toBeGreaterThanOrEqual(96);
      if (!collapsed) {
        const brand = await page.locator('.brand').boundingBox();
        expect(brand.y).toBeGreaterThanOrEqual(drag.y + drag.height);
      }
      await page.screenshot({ path: test.info().outputPath(`overlay-${width}-${collapsed ? 'collapsed' : 'expanded'}.png`) });
    }
    await page.getByRole('button', { name: 'Show left sidebar', exact: true }).click();
    await page.locator('.sidebar').getByRole('button', { name: 'Albums', exact: true }).click();
    await page.getByRole('button', { name: 'Open Album a', exact: true }).click({ position: { x: 12, y: 12 } });
    await page.getByRole('button', { name: 'Hide left sidebar', exact: true }).click();
    const back = page.getByRole('button', { name: 'Back', exact: true });
    expect((await back.boundingBox()).x).toBeGreaterThanOrEqual(96);
    await back.click();
    await expect(page.locator('.library-browser-heading')).toBeVisible();
    await page.getByRole('button', { name: 'Show left sidebar', exact: true }).click();
  }
  expect(errors).toEqual([]);
});

test('non-macOS keeps its standard native window layout', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window.navigator, 'platform', { value: 'Win32' }));
  await fixture(page);
  await expect(page.locator('.app-shell')).not.toHaveClass(/macos-titlebar/);
  await expect(page.locator('.native-window-drag-region')).toHaveCount(0);
  await expect(page.locator('.topbar')).not.toHaveAttribute('data-tauri-drag-region');
});

test('album search suggestions open only on a completed click and never replace playback', async ({ page }) => {
  const { errors } = await fixture(page, { artwork: true });
  const footerTitle = page.locator('.player-bar .track-title');
  await expect(footerTitle).toHaveText('Album a track 1');
  const search = page.getByRole('searchbox', { name: 'Search', exact: true });
  await search.fill('Album');
  const result = page.locator('.search-suggestions .suggestion-row').filter({ has: page.locator('span', { hasText: /^Album b$/ }) });
  await expect(result).toBeVisible();
  const box = await result.boundingBox();
  await page.mouse.move(box.x + 12, box.y + box.height / 2);
  await page.mouse.down();
  // A held press must not navigate beneath the pointer before release.
  await page.waitForTimeout(180);
  await expect(page.locator('.album-detail-hero')).toHaveCount(0);
  await page.mouse.up();
  await expect(page.locator('.album-detail-hero h3')).toHaveText('Album b');
  await expect(page.locator('.search-suggestions')).toHaveCount(0);
  await expect(footerTitle).toHaveText('Album a track 1');
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toHaveCount(2);
  await search.focus();
  const firstAlbum = page.locator('.search-suggestions .suggestion-row').filter({ has: page.locator('span', { hasText: /^Album a$/ }) });
  await firstAlbum.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.album-detail-hero h3')).toHaveText('Album a');
  await expect(footerTitle).toHaveText('Album a track 1');
  expect(errors).toEqual([]);
});

test('one playback sidebar shows queue above centered lyrics and remembers its open state', async ({ page }) => {
  await installTimingFixture(page, 120);
  const { errors } = await fixture(page, { localLyrics: [{ synced: true, line: Array.from({ length: 20 }, (_, i) => ({ start: i * 4000, value: `Verse ${i}: keep the melody beside you` })) }] });
  const toggles = page.getByRole('group', { name: 'Player panels' });
  await expect(toggles.getByRole('button')).toHaveCount(1);
  await toggles.getByRole('button', { name: 'Open playback sidebar', exact: true }).click();
  const sidebar = page.getByRole('complementary', { name: 'Playback sidebar', exact: true });
  const queue = sidebar.locator('.queue-panel-section'), lyrics = sidebar.locator('.playback-lyrics-section');
  const lines = lyrics.locator('.lyrics-lines');
  await expect(lines.locator('p')).toHaveCount(20);
  for (const [width, height] of [[980, 640], [1440, 900], [1440, 1200]]) {
    await page.setViewportSize({ width, height });
    const top = await queue.boundingBox(), bottom = await lyrics.boundingBox();
    expect(top.y + top.height).toBeLessThan(bottom.y);
    expect(bottom.height).toBeGreaterThan(top.height);
    await page.getByRole('slider', { name: 'Seek', exact: true }).fill('36');
    await expect(lines.locator('p.active')).toContainText('Verse 9:');
    await expectCenteredLyric(lines);
    await sidebar.getByRole('button', { name: 'Remove Album a track 4', exact: true }).scrollIntoViewIfNeeded();
    await expectCenteredLyric(lines);
    await page.screenshot({ path: test.info().outputPath(`combined-sidebar-${width}-${height}.png`) });
  }
  await page.reload();
  await expect(sidebar).toBeVisible();
  await expect(lines.locator('p')).toHaveCount(20);
  await sidebar.getByRole('button', { name: 'Remove Album a track 1', exact: true }).click();
  await expect(page.locator('.player-bar .track-title')).toHaveText('Album a track 2');
  await expect(lines.locator('p')).toHaveCount(20);
  await sidebar.getByRole('button', { name: 'Close playback sidebar', exact: true }).click();
  await expect(sidebar).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('radio tools share the upper sidebar while lyrics remain loaded below', async ({ page }) => {
  const { requests, errors } = await fixture(page, { lyricsEnabled: true, lyricsResponse: { songId: 'heard', synced: true, offsetMs: 0, lines: [{ text: 'On air verse', startMs: 0 }, { text: 'Next verse', startMs: 60000 }] } });
  const sidebar = await radioLyrics(page);
  const lyrics = sidebar.locator('.playback-lyrics-section');
  await expect(lyrics.locator('.lyrics-lines p')).toHaveCount(2);
  for (const [control, title] of [['Show radio schedule', 'Schedule'], ['Request a song', 'Request'], ['Show booth feed', 'Booth Feed']]) {
    await page.getByRole('button', { name: control, exact: true }).click();
    await expect(sidebar.locator('.right-sidebar-heading h3')).toHaveText(title);
    await expect(lyrics.locator('.lyrics-lines p')).toHaveCount(2);
    const upper = await sidebar.locator('.radio-sidebar-content').boundingBox(), lower = await lyrics.boundingBox();
    expect(upper.y + upper.height).toBeLessThan(lower.y);
    if (title === 'Request') await sidebar.getByRole('button', { name: 'Cancel', exact: true }).click();
    else await sidebar.getByRole('button', { name: 'Show timeline', exact: true }).click();
    await expect(sidebar.locator('.right-sidebar-heading h3')).toHaveText('Timeline');
    await expect(lyrics.locator('.lyrics-lines p')).toHaveCount(2);
  }
  expect(requests.filter(request => request === 'radio-lyrics:heard')).toHaveLength(1);
  await page.screenshot({ path: test.info().outputPath('combined-radio-sidebar.png') });
  await page.getByRole('button', { name: 'Stop radio', exact: true }).click();
  await expect(sidebar.locator('.right-sidebar-heading h3')).toHaveText('Queue');
  await expect(sidebar.locator('.lyrics-panel')).toBeVisible();
  expect(errors).toEqual([]);
});

test('short-window unavailable lyrics stay within their lower pane', async ({ page }) => {
  await fixture(page, { lyricsEnabled: false });
  await page.setViewportSize({ width: 980, height: 640 });
  const sidebar = await radioLyrics(page);
  const lyrics = sidebar.locator('.playback-lyrics-section'), empty = lyrics.locator('.empty-panel');
  await expect(empty).toContainText('switched off');
  const bounds = await empty.boundingBox(), pane = await lyrics.boundingBox(), footer = await page.locator('.player-bar').boundingBox();
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(pane.y + pane.height + 1);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(footer.y);
  await page.screenshot({ path: test.info().outputPath('combined-radio-empty-980.png') });
  await page.getByRole('button', { name: 'Stop radio', exact: true }).click();
});

test('playback sidebar toggle follows the volume control in visual and keyboard order', async ({ page, browserName }) => {
  await fixture(page);
  const volume = page.locator('.volume-control'), toggle = page.getByRole('group', { name: 'Player panels' });
  const volumeBounds = await volume.boundingBox(), toggleBounds = await toggle.boundingBox();
  expect(toggleBounds.x).toBeGreaterThanOrEqual(volumeBounds.x + volumeBounds.width);
  await page.getByRole('slider', { name: 'Volume', exact: true }).focus();
  // WebKit follows macOS's default Tab behavior; Option+Tab includes buttons.
  await page.keyboard.press(process.platform === 'darwin' && browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
  await expect(toggle.getByRole('button')).toBeFocused();
});

test('playback divider resizes by pointer and keyboard, persists, and protects both panes through resizing', async ({ page }) => {
  await installTimingFixture(page, 120);
  const { errors } = await fixture(page, { localLyrics: [{ synced: true, line: Array.from({ length: 24 }, (_, i) => ({ start: i * 4000, value: `Verse ${i}: keep the melody beside you` })) }] });
  await page.getByRole('button', { name: 'Open playback sidebar', exact: true }).click();
  const sidebar = page.locator('#playback-sidebar'), upper = sidebar.locator('.queue-panel-section'), lower = sidebar.locator('.playback-lyrics-section');
  const divider = sidebar.getByRole('separator', { name: 'Resize playback panes', exact: true });
  const lines = lower.locator('.lyrics-lines');
  await expect(divider).toHaveAttribute('aria-orientation', 'horizontal');
  await expect(lines.locator('p')).toHaveCount(24);
  await page.getByRole('slider', { name: 'Seek', exact: true }).fill('36');
  await expectCenteredLyric(lines);
  const initial = await upper.boundingBox(), grip = await divider.boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2 + 100, { steps: 8 });
  await page.mouse.up();
  expect((await upper.boundingBox()).height).toBeGreaterThan(initial.height + 80);
  await expectCenteredLyric(lines);
  const dragged = Number(await divider.getAttribute('aria-valuenow'));
  await divider.focus(); await page.keyboard.press('ArrowUp');
  expect(Number(await divider.getAttribute('aria-valuenow'))).toBeLessThan(dragged);
  const saved = await divider.getAttribute('aria-valuenow');
  await sidebar.getByRole('button', { name: 'Close playback sidebar', exact: true }).click();
  await page.getByRole('button', { name: 'Open playback sidebar', exact: true }).click();
  await expect(divider).toHaveAttribute('aria-valuenow', saved);
  await page.reload();
  await expect(divider).toHaveAttribute('aria-valuenow', saved);
  await expect(lines.locator('p')).toHaveCount(24);
  for (const [width, height] of [[980, 640], [1440, 900], [1440, 1200]]) {
    await page.setViewportSize({ width, height });
    for (const key of ['Home', 'End']) {
      await divider.focus(); await page.keyboard.press(key);
      await expect.poll(async () => (await upper.boundingBox()).height).toBeGreaterThanOrEqual(95);
      await expect.poll(async () => (await lower.boundingBox()).height).toBeGreaterThanOrEqual(111);
      if (key === 'Home') await expect.poll(async () => (await upper.boundingBox()).height).toBeLessThan(110);
      if (key === 'End') await expect.poll(async () => (await lower.boundingBox()).height).toBeLessThan(125);
      const top = await upper.boundingBox(), bottom = await lower.boundingBox(), footer = await page.locator('.player-bar').boundingBox();
      expect(top.y + top.height).toBeLessThan(bottom.y);
      expect(bottom.y + bottom.height).toBeLessThanOrEqual(footer.y);
      await expectCenteredLyric(lines);
      await page.screenshot({ path: test.info().outputPath(`divider-${width}-${height}-${key}.png`) });
    }
  }
  expect(errors).toEqual([]);
});


test('radio timeline switches newest-first history and upcoming while On air and lyrics stay in place', async ({ page }) => {
  const { errors } = await fixture(page, {
    lyricsEnabled: true,
    lyricsResponse: { songId: 'heard', synced: false, offsetMs: 0, lines: Array.from({ length: 24 }, (_, i) => ({ text: `Plain radio verse ${i}`, startMs: null })) },
    radioState: {
      nowPlaying: { title: 'Current radio track', artist: 'Radio Artist', subsonic_id: 'heard', startedAt: Date.now() - 5000 },
      upcoming: Array.from({ length: 8 }, (_, i) => ({ title: `Upcoming ${i}`, artist: 'Radio Artist' })),
      history: Array.from({ length: 8 }, (_, i) => ({ title: `Previous ${i}`, artist: 'Radio Artist' })),
    },
  });
  const sidebar = await radioLyrics(page);
  const current = sidebar.locator('.radio-timeline-current');
  let scroll = sidebar.getByRole('region', { name: 'Recently played radio tracks', exact: true });
  const recent = sidebar.getByRole('button', { name: 'Recently played', exact: true });
  const upcoming = sidebar.getByRole('button', { name: 'Up next', exact: true });
  await expect(current.locator('.radio-queue-row.current')).toHaveCount(1);
  await expect(current).toContainText('On air');
  await expect(recent).toHaveAttribute('aria-pressed', 'true');
  await expect(scroll.locator('.radio-queue-row strong')).toHaveText(Array.from({ length: 5 }, (_, i) => `Previous ${i}`));
  await expect(scroll.getByText('Previous 0', { exact: true })).toBeInViewport({ ratio: 1 });
  await expect(scroll.locator('.radio-queue-row.previous')).toHaveCount(5);
  const lyrics = sidebar.locator('.lyrics-lines');
  await expect(lyrics.locator('p')).toHaveCount(24);
  await lyrics.evaluate(el => { el.scrollTop = 90; });
  const lyricTop = await lyrics.evaluate(el => el.scrollTop), original = await current.boundingBox();
  await page.screenshot({ path: test.info().outputPath('radio-timeline-normal.png') });
  await scroll.hover(); await page.mouse.wheel(0, 2000);
  await expect.poll(() => scroll.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  expect((await current.boundingBox()).y).toBe(original.y);
  expect(await lyrics.evaluate(el => el.scrollTop)).toBe(lyricTop);
  await scroll.focus(); await page.keyboard.press('Home');
  await expect.poll(() => scroll.evaluate(el => el.scrollTop)).toBe(0);
  await page.keyboard.press('End');
  await expect(scroll.getByText('Previous 4', { exact: true })).toBeInViewport();
  await upcoming.focus(); await page.keyboard.press('Enter');
  scroll = sidebar.getByRole('region', { name: 'Upcoming radio tracks', exact: true });
  await expect(upcoming).toHaveAttribute('aria-pressed', 'true');
  await expect(recent).toHaveAttribute('aria-pressed', 'false');
  await expect(scroll.locator('.radio-queue-row strong')).toHaveText(Array.from({ length: 8 }, (_, i) => `Upcoming ${i}`));
  await expect.poll(() => scroll.evaluate(el => el.scrollTop)).toBe(0);
  expect((await current.boundingBox()).y).toBe(original.y);
  expect(await lyrics.evaluate(el => el.scrollTop)).toBe(lyricTop);
  await page.screenshot({ path: test.info().outputPath('radio-timeline-upcoming.png') });
  await scroll.focus(); await page.keyboard.press('End');
  await expect(scroll.getByText('Upcoming 7', { exact: true })).toBeInViewport();
  await recent.click();
  scroll = sidebar.getByRole('region', { name: 'Recently played radio tracks', exact: true });
  await expect.poll(() => scroll.evaluate(el => el.scrollTop)).toBe(0);
  await expect(scroll.getByText('Previous 0', { exact: true })).toBeInViewport({ ratio: 1 });
  await expect(current).toBeInViewport();
  await page.setViewportSize({ width: 980, height: 640 });
  await sidebar.getByRole('separator', { name: 'Resize playback panes', exact: true }).focus();
  await page.keyboard.press('Home');
  await expect.poll(async () => (await sidebar.locator('.radio-timeline-panel').boundingBox()).height).toBeGreaterThanOrEqual(159);
  await scroll.focus(); await page.keyboard.press('Home');
  await expect.poll(() => scroll.evaluate(el => el.scrollTop)).toBe(0);
  await expect(scroll.getByText('Previous 0', { exact: true })).toBeInViewport({ ratio: 1 });
  const live = await current.boundingBox(), list = await scroll.boundingBox(), divider = await sidebar.locator('.playback-pane-divider').boundingBox();
  expect(live.y + live.height).toBeLessThanOrEqual(list.y);
  expect(list.y + list.height).toBeLessThanOrEqual(divider.y);
  await page.screenshot({ path: test.info().outputPath('radio-timeline-short.png') });
  await page.getByRole('button', { name: 'Stop radio', exact: true }).click();
  expect(errors).toEqual([]);
});


test('radio timeline switch explains missing upcoming tracks without hiding On air or history', async ({ page }) => {
  const { errors } = await fixture(page, { radioState: { upcoming: [] } });
  const sidebar = await radioLyrics(page);
  await expect(sidebar.getByRole('region', { name: 'Recently played radio tracks', exact: true })).toContainText('Previously played');
  await sidebar.getByRole('button', { name: 'Up next', exact: true }).click();
  await expect(sidebar.getByRole('region', { name: 'Upcoming radio tracks', exact: true })).toHaveText('No upcoming tracks in the station payload yet.');
  await expect(sidebar.locator('.radio-timeline-current')).toBeVisible();
  await sidebar.getByRole('button', { name: 'Recently played', exact: true }).click();
  await expect(sidebar.getByRole('region', { name: 'Recently played radio tracks', exact: true })).toContainText('Previously played');
  await page.getByRole('button', { name: 'Stop radio', exact: true }).click();
  expect(errors).toEqual([]);
});


for (const finish of ['connect', 'close']) {
  test(`first run shows setup before release notes when users ${finish} setup`, async ({ page }) => {
    const { errors } = await fixture(page, { firstRun: true, unplayed: true });
    await page.screenshot({ path: test.info().outputPath('first-run-setup.png') });
    await expect(page.getByRole('dialog', { includeHidden: true })).toHaveCount(1);
    const setup = page.getByRole('dialog', { name: 'Connect Prism to Navidrome', exact: true });
    await expect(setup).toBeVisible();
    await expect(page.locator('.whats-new-modal')).toHaveCount(0);
    if (finish === 'connect') {
      await setup.getByPlaceholder('https://music.example.com').fill('music.fixture.invalid');
      await setup.getByPlaceholder('Username', { exact: true }).fill('fixture');
      await setup.getByPlaceholder('Password', { exact: true }).fill('synthetic-only');
      await setup.getByRole('button', { name: 'Connect Library', exact: true }).click();
    } else {
      await setup.getByRole('button', { name: 'Close setup', exact: true }).click();
    }
    await expect(page.locator('.whats-new-modal')).toBeVisible();
    await expect(page.locator('.setup-modal')).toHaveCount(0);
    await expect(page.getByRole('dialog', { includeHidden: true })).toHaveCount(1);
    await page.getByRole('button', { name: 'Got it', exact: true }).click();
    await expect(page.getByRole('dialog', { includeHidden: true })).toHaveCount(0);
    await expect(page.locator('.home-start-card')).toBeVisible();
    if (finish === 'close') {
      await page.getByRole('button', { name: 'Connect library', exact: true }).click();
      await expect(page.locator('.settings-layout')).toBeVisible();
    }
    await page.reload();
    if (finish === 'connect') await expect(page.getByRole('dialog', { includeHidden: true })).toHaveCount(0);
    else await expect(page.getByRole('dialog', { name: 'Connect Prism to Navidrome', exact: true })).toBeVisible();
    await expect(page.locator('.whats-new-modal')).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

test('unplayed Home fills the listening slot with a working library action', async ({ page }) => {
  const { errors } = await fixture(page, { unplayed: true });
  await page.screenshot({ path: test.info().outputPath('unplayed-home-initial.png') });
  const start = page.locator('.home-start-card'), radio = page.locator('.home-dashboard-lead .home-radio-card');
  await expect(start.getByRole('heading', { name: 'Choose your first album', exact: true })).toBeVisible();
  for (const [width, height] of [[1440, 900], [980, 640]]) {
    await page.setViewportSize({ width, height });
    const lead = await page.locator('.home-dashboard-lead').boundingBox(), primary = await start.boundingBox(), secondary = await radio.boundingBox();
    expect(Math.abs(primary.x - lead.x)).toBeLessThan(1);
    expect(secondary.y >= primary.y + primary.height || secondary.x >= primary.x + primary.width).toBe(true);
    expect(await start.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({ path: test.info().outputPath(`unplayed-home-${width}.png`) });
  }
  await start.getByRole('button', { name: 'Browse albums', exact: true }).click();
  await expect(page.locator('.library-browser-heading').getByRole('button', { name: 'Albums', exact: true })).toHaveClass(/active/);
  expect(errors).toEqual([]);
});

test('returning users can read grouped release notes in short windows and About without setup', async ({ page }) => {
  const { errors } = await fixture(page, { unread: true });
  const modal = page.locator('.whats-new-modal');
  const release = WHATS_NEW_RELEASES.find(entry => entry.version === appVersion);
  const grouped = Boolean(release.additionalChanges?.length);
  await expect(modal).toBeVisible();
  await expect(page.locator('.setup-modal')).toHaveCount(0);
  await expect(page.getByRole('dialog', { includeHidden: true })).toHaveCount(1);
  await expect(modal.getByRole('heading', { name: `Prism ${appVersion}`, exact: true })).toBeVisible();
  await expect(modal.getByText(release.introduction, { exact: true })).toBeVisible();
  if (grouped) await expect(modal.getByText('The highlights', { exact: true })).toBeVisible();
  else await expect(modal.getByText('The highlights', { exact: true })).toHaveCount(0);
  await modal.screenshot({ path: test.info().outputPath('release-highlights.png') });
  await page.setViewportSize({ width: 980, height: 640 });
  const lastChange = release.additionalChanges?.at(-1);
  await modal.getByText(lastChange ?? release.highlights.at(-1), { exact: true }).scrollIntoViewIfNeeded();
  if (lastChange) await expect(modal.getByText('Also in this update', { exact: true })).toBeVisible();
  await expect(modal.getByText(lastChange ?? release.highlights.at(-1), { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Got it', exact: true }).scrollIntoViewIfNeeded();
  await modal.screenshot({ path: test.info().outputPath('release-additional-short-window.png') });
  await page.getByRole('button', { name: 'Got it', exact: true }).click();
  await expect(page.locator('.home-resume-card:not(.home-start-card)')).toBeVisible();
  await page.locator('.sidebar').getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByText('Changelog', { exact: true }).click();
  const current = page.locator('.about-changelog article').filter({ has: page.getByRole('heading', { name: `Prism ${appVersion}`, exact: true }) });
  if (grouped) await expect(current.getByText('The highlights', { exact: true })).toBeVisible();
  else await expect(current.getByText('The highlights', { exact: true })).toHaveCount(0);
  await current.getByText(lastChange ?? release.highlights.at(-1), { exact: true }).scrollIntoViewIfNeeded();
  if (lastChange) await expect(current.getByText('Also in this update', { exact: true })).toBeVisible();
  if (appVersion === '1.1.0') await expect(page.locator('.about-changelog').getByRole('heading',{name:'Prism 1.2.0',exact:true})).toHaveCount(0);
  const previous = page.locator('.about-changelog article').filter({ has: page.getByRole('heading', { name: 'Prism 1.0.0', exact: true }) });
  await expect(previous.getByText('The highlights', { exact: true })).toHaveCount(0);
  expect(errors).toEqual([]);
});


for (const lastPane of ['lyrics', 'queue']) {
  test(`single ${lastPane} pane has one sidebar close control and reopens only it`, async ({ page }) => {
    const { errors } = await fixture(page);
    const sidebar = page.locator('#playback-sidebar');
    const footerToggle = page.getByRole('group', { name: 'Player panels' }).getByRole('button');
    await footerToggle.click();
    const firstPane = lastPane === 'lyrics' ? 'queue' : 'lyrics';
    await sidebar.getByRole('button', { name: `Close ${firstPane} pane`, exact: true }).click();
    const last = sidebar.locator(lastPane === 'lyrics' ? '.playback-lyrics-section' : '.queue-panel-section');
    const hidden = sidebar.locator(firstPane === 'lyrics' ? '.playback-lyrics-section' : '.queue-panel-section');
    await expect(last).toBeVisible();
    await expect(hidden).toBeHidden();
    await expect(sidebar.getByRole('separator', { name: 'Resize playback panes', includeHidden: true })).toBeHidden();
    const available = await sidebar.locator('.playback-sidebar-panes').boundingBox();
    const filled = await last.boundingBox();
    expect(Math.abs(available.height - filled.height)).toBeLessThan(2);
    await expect(sidebar.locator('.playback-pane-close:visible')).toHaveCount(0);
    const restore = sidebar.getByRole('button', { name: `Show ${firstPane} pane`, exact: true });
    await expect(restore.locator('svg.lucide-plus')).toBeVisible();
    const close = sidebar.getByRole('button', { name: 'Close playback sidebar', exact: true });
    await close.focus();
    await page.keyboard.press('Enter');
    await expect(sidebar).toHaveCount(0);
    await expect(footerToggle).toBeFocused();
    await page.reload();
    await expect(sidebar).toHaveCount(0);
    await footerToggle.click();
    await expect(last).toBeVisible();
    await expect(hidden).toBeHidden();
    await page.reload();
    await expect(last).toBeVisible();
    await expect(hidden).toBeHidden();
    await sidebar.getByRole('button', { name: `Show ${firstPane} pane`, exact: true }).focus();
    await page.keyboard.press('Space');
    await expect(last).toBeVisible();
    await expect(hidden).toBeVisible();
    await footerToggle.click();
    await expect(sidebar).toHaveCount(0);
    await footerToggle.click();
    await expect(last).toBeVisible();
    await expect(hidden).toBeVisible();
    await sidebar.getByRole('button', { name: `Close ${lastPane} pane`, exact: true }).focus();
    await page.keyboard.press('Escape');
    await expect(sidebar).toHaveCount(0);
    await expect(footerToggle).toBeFocused();
    expect(errors).toEqual([]);
  });
}

test('pane controls preserve the split, queue and centered lyrics without reloading them', async ({ page }) => {
  await installTimingFixture(page, 120);
  const { requests, errors } = await fixture(page, { localLyrics: [{ synced: true, line: Array.from({ length: 24 }, (_, i) => ({ start: i * 4000, value: `Verse ${i}: keep the melody beside you` })) }] });
  await page.getByRole('button', { name: 'Open playback sidebar', exact: true }).click();
  const sidebar = page.locator('#playback-sidebar');
  const lyrics = sidebar.locator('.playback-lyrics-section');
  const lines = lyrics.locator('.lyrics-lines');
  const divider = sidebar.getByRole('separator', { name: 'Resize playback panes', exact: true });
  await expect(lines.locator('p')).toHaveCount(24);
  await page.getByRole('slider', { name: 'Seek', exact: true }).fill('36');
  await expect(lines.locator('p.active')).toContainText('Verse 9:');
  await divider.focus();
  await divider.press('ArrowDown');
  const savedSplit = await divider.getAttribute('aria-valuenow');
  const trackTitle = await page.locator('.player-bar .track-title').textContent();
  const queueBefore = await sidebar.locator('.queue-track strong').allTextContents();
  for (const [width, height] of [[980, 640], [1440, 900], [1440, 1200]]) {
    await page.setViewportSize({ width, height });
    await sidebar.getByRole('button', { name: 'Close queue pane', exact: true }).click();
    await expectCenteredLyric(lines);
    await expect(lines.locator('p.active')).toContainText('Verse 9:');
    await page.screenshot({ path: test.info().outputPath(`lyrics-only-${width}-${height}.png`) });
    await sidebar.getByRole('button', { name: 'Show queue pane', exact: true }).click();
    await expectCenteredLyric(lines);
    await sidebar.getByRole('button', { name: 'Close lyrics pane', exact: true }).click();
    await expect(lyrics).toBeHidden();
    await expect(sidebar.locator('.queue-track strong')).toHaveText(queueBefore);
    await page.screenshot({ path: test.info().outputPath(`queue-only-${width}-${height}.png`) });
    await sidebar.getByRole('button', { name: 'Show lyrics pane', exact: true }).click();
    await expectCenteredLyric(lines);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(divider).toHaveAttribute('aria-valuenow', savedSplit);
  await sidebar.getByRole('separator', { name: 'Resize right sidebar', exact: true }).press('Home');
  await page.setViewportSize({ width: 980, height: 640 });
  const header = sidebar.locator('.right-sidebar-heading');
  expect(await header.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('both-panes-minimum.png') });
  await expect(page.locator('.player-bar .track-title')).toHaveText(trackTitle);
  expect(requests.filter(request => request === 'getLyricsBySongId')).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('radio tools reveal a hidden timeline pane without restarting lyrics', async ({ page }) => {
  const { requests, errors } = await fixture(page, { lyricsEnabled: true, lyricsResponse: { songId: 'heard', synced: true, offsetMs: 0, lines: [{ text: 'On air verse', startMs: 0 }, { text: 'Next verse', startMs: 60000 }] } });
  const sidebar = await radioLyrics(page);
  const lines = sidebar.locator('.lyrics-lines');
  await expect(lines.locator('p')).toHaveCount(2);
  for (const [control, title] of [['Show radio schedule', 'Schedule'], ['Request a song', 'Request'], ['Show booth feed', 'Booth Feed']]) {
    await sidebar.getByRole('button', { name: 'Close timeline pane', exact: true }).click();
    await expect(sidebar.locator('.queue-panel-section, .radio-sidebar-content')).toBeHidden();
    await expect(page.getByRole('button', { name: control, exact: true })).toHaveAttribute('aria-expanded', 'false');
    await page.getByRole('button', { name: control, exact: true }).click();
    await expect(sidebar.locator('.right-sidebar-heading h3')).toHaveText(title);
    await expect(sidebar.locator('.radio-sidebar-content')).toBeVisible();
    await expect(page.getByRole('button', { name: control, exact: true })).toHaveAttribute('aria-expanded', 'true');
    await expect(lines.locator('p')).toHaveCount(2);
    if (title === 'Request') await sidebar.getByRole('button', { name: 'Cancel', exact: true }).click();
    else await sidebar.getByRole('button', { name: 'Show timeline', exact: true }).click();
  }
  await sidebar.getByRole('button', { name: 'Close lyrics pane', exact: true }).click();
  await expect(lines).toBeHidden();
  await expect(sidebar.getByRole('group', { name: 'On air', exact: true })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('radio-timeline-only.png') });
  await sidebar.getByRole('button', { name: 'Show lyrics pane', exact: true }).click();
  expect(requests.filter(request => request === 'radio-lyrics:heard')).toHaveLength(1);
  await page.getByRole('button', { name: 'Stop radio', exact: true }).click();
  await expect(sidebar.getByRole('button', { name: 'Close queue pane', exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});


for (const mode of ['plain', 'loading', 'missing']) {
  test(`lyrics-only pane preserves ${mode} lyrics within a short window`, async ({ page }) => {
    let finish;
    const holdLocalLyrics = mode === 'loading' ? new Promise(resolve => { finish = resolve; }) : undefined;
    const { errors } = await fixture(page, {
      holdLocalLyrics,
      localLyrics: mode === 'plain' ? [{ synced: false, line: Array.from({ length: 40 }, (_, i) => ({ value: `Untimed line ${i}` })) }] : [],
      legacyLyrics: '',
    });
    await page.setViewportSize({ width: 980, height: 640 });
    await page.getByRole('button', { name: 'Open playback sidebar', exact: true }).click();
    const sidebar = page.locator('#playback-sidebar');
    await sidebar.getByRole('button', { name: 'Close queue pane', exact: true }).click();
    const lyrics = sidebar.locator('.playback-lyrics-section');
    if (mode === 'plain') {
      const lines = lyrics.locator('.lyrics-lines');
      await expect(lines.locator('p.plain')).toHaveCount(40);
      await lines.evaluate(node => { node.scrollTop = 160; });
      await sidebar.getByRole('button', { name: 'Show queue pane', exact: true }).click();
      await sidebar.getByRole('button', { name: 'Close lyrics pane', exact: true }).click();
      await sidebar.getByRole('button', { name: 'Show lyrics pane', exact: true }).click();
      await sidebar.getByRole('button', { name: 'Close queue pane', exact: true }).click();
      expect(await lines.evaluate(node => node.scrollTop)).toBe(160);
    } else {
      await expect(lyrics).toContainText(mode === 'loading' ? 'Loading lyrics' : 'No lyrics found');
      const empty = await lyrics.locator('.empty-panel').boundingBox();
      const pane = await lyrics.boundingBox();
      expect(empty.y + empty.height).toBeLessThanOrEqual(pane.y + pane.height + 1);
    }
    const pane = await lyrics.boundingBox(), footer = await page.locator('.player-bar').boundingBox();
    expect(pane.y + pane.height).toBeLessThanOrEqual(footer.y);
    await page.screenshot({ path: test.info().outputPath(`lyrics-only-${mode}.png`) });
    if (finish) {
      finish();
      await expect(lyrics).toContainText('No lyrics found');
    }
    expect(errors).toEqual([]);
  });
}


for (const [tone, colors] of [['bright', ['#f5df60', '#df6a74']], ['dark', ['#16272d', '#283e50']]]) {
  test(`player bar shares the artwork wash with ${tone} covers while controls stay readable`, async ({ page }) => {
    const { errors } = await fixture(page, { artwork: true });
    await page.route('**/rest/getCoverArt*', route => route.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600"><rect width="300" height="600" fill="${colors[0]}"/><rect x="300" width="300" height="600" fill="${colors[1]}"/></svg>` }));
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    const bar = page.locator('.player-bar'), wash = page.locator('.cover-wash-backdrop');
    await expect(wash).toBeVisible();
    await page.getByRole('button', { name: 'Open playback sidebar', exact: true }).click();
    const sidebar = page.locator('#playback-sidebar');
    await expect(sidebar.locator('.playback-pane-controls')).toHaveCount(0);
    await sidebar.getByRole('button', { name: 'Close queue pane', exact: true }).click();
    const restore = sidebar.getByRole('button', { name: 'Show queue pane', exact: true });
    await expect(restore).toBeVisible();
    await expect(sidebar.locator('.playback-pane-close:visible')).toHaveCount(0);
    await expect(restore.locator('svg.lucide-plus')).toBeVisible();
    for (const [width, height] of [[980, 640], [1440, 900]]) {
      await page.setViewportSize({ width, height });
      const footer = await bar.boundingBox(), backdrop = await wash.boundingBox();
      expect(backdrop.y + backdrop.height).toBeGreaterThanOrEqual(footer.y + footer.height - 1);
      const opacity = await bar.evaluate(node => getComputedStyle(node).opacity);
      expect(opacity).toBe('1'); // Only the surface is translucent, not its contents.
      for (const name of ['Pause', 'Close playback sidebar']) {
        const control = bar.getByRole('button', { name, exact: true });
        await expect(control).toBeVisible();
        const bounds = await control.boundingBox();
        expect(bounds.y).toBeGreaterThanOrEqual(footer.y);
        expect(bounds.y + bounds.height).toBeLessThanOrEqual(footer.y + footer.height);
      }
      await page.mouse.move(450, 40);
      await page.screenshot({ path: test.info().outputPath(`player-glass-${tone}-${width}.png`) });
    }
    await restore.click();
    await expect(sidebar.locator('.playback-lyrics-heading').getByRole('button', { name: 'Close lyrics pane', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    expect(errors).toEqual([]);
  });
}


for (const collapsed of ['queue', 'lyrics']) {
  test(`dragging the divider to the ${collapsed === 'queue' ? 'top' : 'bottom'} collapses ${collapsed} and preserves the usable split`, async ({ page }) => {
    await installTimingFixture(page, 120);
    const { requests, errors } = await fixture(page, { localLyrics: [{ synced: true, line: Array.from({ length: 24 }, (_, i) => ({ start: i * 4000, value: `Verse ${i}: beside you` })) }] });
    await page.getByRole('button', { name: 'Open playback sidebar', exact: true }).click();
    const sidebar=page.locator('#playback-sidebar'), divider=sidebar.getByRole('separator', { name:'Resize playback panes', exact:true });
    await expect(sidebar.locator('.lyrics-lines p')).toHaveCount(24);
    await divider.focus(); await divider.press('ArrowDown');
    const saved=await divider.getAttribute('aria-valuenow');
    const stored=await page.evaluate(()=>localStorage.getItem('prism-player.playbackSplit'));
    const grip=await divider.boundingBox(), stack=await sidebar.locator('.playback-sidebar-panes').boundingBox();
    await page.mouse.move(grip.x+grip.width/2,grip.y+grip.height/2); await page.mouse.down();
    await page.mouse.move(grip.x+grip.width/2, collapsed==='queue' ? stack.y+8 : stack.y+stack.height-8,{steps:8});
    await expect(sidebar.getByRole('status')).toHaveText(`Release to hide ${collapsed === 'queue' ? 'Queue' : 'Lyrics'}`);
    expect(await page.evaluate(()=>localStorage.getItem('prism-player.playbackSplit'))).toBe(stored);
    await page.mouse.up();
    await expect(sidebar.locator(collapsed==='queue'?'.queue-panel-section':'.playback-lyrics-section')).toBeHidden();
    const restore=sidebar.getByRole('button',{name:`Show ${collapsed} pane`,exact:true});
    await expect(restore).toBeVisible();
    await page.screenshot({path:test.info().outputPath(`edge-${collapsed}-collapsed.png`)});
    await restore.click();
    await expect(divider).toHaveAttribute('aria-valuenow',saved);
    await expect(sidebar.locator('.queue-panel-section')).toBeVisible();
    await expect(sidebar.locator('.playback-lyrics-section')).toBeVisible();
    expect(requests.filter(request=>request==='getLyricsBySongId')).toHaveLength(1);
    expect(errors).toEqual([]);
  });
}

test('compact edge headers keep their positions and cancelling edge drag preserves the split', async ({ page }) => {
  const { errors }=await fixture(page);
  await page.getByRole('button',{name:'Open playback sidebar',exact:true}).click();
  const sidebar=page.locator('#playback-sidebar'), divider=sidebar.getByRole('separator',{name:'Resize playback panes',exact:true});
  await sidebar.getByRole('separator',{name:'Resize right sidebar',exact:true}).press('Home');
  const header=sidebar.locator('.right-sidebar-heading');
  let baseline;
  for (const [width,height] of [[980,640],[1440,900]]) {
    await page.setViewportSize({width,height});
    const before=await header.evaluate(el=>({x:el.querySelector('h3').getBoundingClientRect().x,y:el.getBoundingClientRect().y,h:el.getBoundingClientRect().height,closeX:el.querySelector('.right-sidebar-close').getBoundingClientRect().x,overflow:el.scrollWidth>el.clientWidth}));
    expect(before.h).toBe(28); expect(before.overflow).toBe(false);
    await sidebar.getByRole('button',{name:'Close queue pane',exact:true}).click();
    const after=await header.evaluate(el=>({x:el.querySelector('h3').getBoundingClientRect().x,y:el.getBoundingClientRect().y,h:el.getBoundingClientRect().height,closeX:el.querySelector('.right-sidebar-close').getBoundingClientRect().x}));
    expect(after).toEqual({x:before.x,y:before.y,h:28,closeX:before.closeX});
    await page.screenshot({path:test.info().outputPath(`single-pane-header-${width}.png`)});
    await sidebar.getByRole('button',{name:'Show queue pane',exact:true}).click();
    await expect(sidebar.locator('.playback-lyrics-heading')).toHaveCSS('height','28px');
    await divider.focus(); await divider.press('Home');
    expect((await sidebar.locator('.queue-panel-section').boundingBox()).height).toBeLessThan(110);
    await divider.press('End');
    expect((await sidebar.locator('.playback-lyrics-section').boundingBox()).height).toBeLessThan(125);
    await page.screenshot({path:test.info().outputPath(`edge-compact-${width}.png`)});
    baseline=await divider.getAttribute('aria-valuenow');
  }
  await divider.evaluate(node=>node.addEventListener('pointerdown',event=>{node.dataset.testPointer=String(event.pointerId)},{once:true}));
  const grip=await divider.boundingBox(), stack=await sidebar.locator('.playback-sidebar-panes').boundingBox();
  await page.mouse.move(grip.x+grip.width/2,grip.y+grip.height/2);await page.mouse.down();
  await page.mouse.move(grip.x+grip.width/2,stack.y+8,{steps:8});
  await expect(sidebar.getByRole('status')).toBeVisible();
  const pointerId=Number(await divider.getAttribute('data-test-pointer'));
  await divider.dispatchEvent('pointercancel',{pointerId}); await page.mouse.up();
  await expect(divider).toHaveAttribute('aria-valuenow',baseline);
  await expect(sidebar.locator('.queue-panel-section')).toBeVisible();
  await expect(sidebar.locator('.playback-lyrics-section')).toBeVisible();
  expect(errors).toEqual([]);
});


async function openSelectionAlbum(page) {
  await page.locator('.sidebar').getByRole('button',{name:'Albums',exact:true}).click();
  await page.locator('.album-title-button').filter({hasText:/^Album a$/}).first().click();
  await expect(page.locator('.album-detail-page .album-track-row')).toHaveCount(4);
  return page.locator('.album-detail-page .album-track-row');
}

test('album row selection is visible without hover on odd, even and current tracks', async ({page}) => {
  await fixture(page,{multiDisc:true});
  const rows=await openSelectionAlbum(page);
  const unselected = await rows.nth(2).evaluate(el=>getComputedStyle(el).backgroundColor);
  await rows.nth(1).locator('.track-duration').click();
  await page.mouse.move(20,20);
  await expect(rows.nth(1)).toHaveClass(/selected/);
  await page.screenshot({path:test.info().outputPath('album-selection.png')});
  expect(await rows.nth(1).evaluate(el=>getComputedStyle(el).backgroundColor)).not.toBe(unselected);
  expect(await rows.nth(1).evaluate(el=>getComputedStyle(el).boxShadow)).not.toBe('none');
  await rows.nth(2).locator('.track-name').click();
  await page.mouse.move(20,20);
  expect(await rows.nth(2).evaluate(el=>getComputedStyle(el).backgroundColor)).not.toBe(unselected);
  await rows.nth(3).click({position:{x:3,y:27}});
  await expect(rows.nth(3)).toHaveClass(/selected/);
  await rows.nth(0).locator('.track-duration').click();
  await page.mouse.move(20,20);
  await expect(rows.nth(0)).toHaveClass(/active.*selected/);
  expect(await rows.nth(0).evaluate(el=>getComputedStyle(el).boxShadow)).toContain('inset');
  await expect(page.locator('.transport').getByRole('button',{name:'Play',exact:true})).toBeVisible();
});

test('album Command-click selects from title and row metadata and adds the exact batch to a playlist', async ({page}) => {
  const {playlistAdds,errors}=await fixture(page,{selectionPlaylist:true,multiDisc:true});
  const rows=await openSelectionAlbum(page);
  await rows.nth(0).locator('.track-name').click();
  await rows.nth(2).locator('.track-duration').click({modifiers:['Meta']});
  await expect(page.locator('.album-detail-page .album-track-row.selected')).toHaveCount(2);
  await rows.nth(2).locator('.track-duration').click({button:'right'});
  await expect(page.getByText('2 songs selected',{exact:true})).toBeVisible();
  await page.getByRole('menuitem',{name:'Add to playlist',exact:true}).hover();
  const destination=page.getByRole('menuitem',{name:/Selection playlist/});
  await expect(destination).toBeVisible();
  const box=await destination.boundingBox();
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2,{steps:12});
  await page.screenshot({path:test.info().outputPath('playlist-menu.png')});
  await destination.click();
  await expect.poll(()=>playlistAdds).toEqual([{playlistId:'selection-playlist',songs:['a-0','a-2']}]);
  await expect(page.locator('.transport').getByRole('button',{name:'Play',exact:true})).toBeVisible();
  expect(errors).toEqual([]);
});

test('album Shift selection crosses discs and Select All preserves the batch through the row menu', async ({page}) => {
  const {playlistAdds}=await fixture(page,{selectionPlaylist:true,multiDisc:true});
  const rows=await openSelectionAlbum(page);
  await rows.nth(0).locator('.track-duration').click();
  await rows.nth(3).locator('.album-track-album').click({modifiers:['Shift']});
  await expect(page.locator('.album-detail-page .album-track-row.selected')).toHaveCount(4);
  await rows.nth(1).locator('.track-name').click();
  await expect(page.locator('.album-detail-page .album-track-row.selected')).toHaveCount(1);
  await rows.nth(1).locator('.track-name').focus();
  await page.keyboard.press('Meta+a');
  await expect(page.locator('.album-detail-page .album-track-row.selected')).toHaveCount(4);
  await rows.nth(3).getByRole('button',{name:'More options for Album a track 4',exact:true}).click();
  await expect(page.getByText('4 songs selected',{exact:true})).toBeVisible();
  await page.getByRole('menuitem',{name:'Add to playlist',exact:true}).focus();
  await page.keyboard.press('ArrowRight');
  const destination=page.getByRole('menuitem',{name:/Selection playlist/});
  await expect(destination).toBeVisible();
  await page.keyboard.press('Home');
  await expect(destination).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(()=>playlistAdds).toEqual([{playlistId:'selection-playlist',songs:['a-0','a-1','a-2','a-3']}]);
});

test('album Command-click toggles selection and dedicated Play remains separate', async ({page}) => {
  await fixture(page);
  const rows=await openSelectionAlbum(page);
  await rows.nth(1).locator('.track-name').click();
  await rows.nth(2).locator('.track-duration').click({modifiers:['Meta']});
  await expect(page.locator('.album-detail-page .album-track-row.selected')).toHaveCount(2);
  await rows.nth(2).locator('.track-duration').click({modifiers:['Meta']});
  await expect(page.locator('.album-detail-page .album-track-row.selected')).toHaveCount(1);
  await rows.nth(3).getByRole('button',{name:'Play Album a track 4',exact:true}).click();
  await expect(page.locator('.album-detail-page .album-track-row.selected')).toHaveCount(1);
  await expect(rows.nth(1)).toHaveClass(/selected/);
  await expect(page.locator('.now-playing-copy')).toContainText('Album a track 4');
});


test('album selected tracks seed a new playlist instead of the current queue', async ({page}) => {
  const {playlistCreates,errors}=await fixture(page,{selectionPlaylist:true});
  const rows=await openSelectionAlbum(page);
  await rows.nth(0).locator('.track-name').click();
  await rows.nth(2).locator('.track-duration').click({modifiers:['Meta']});
  await rows.nth(2).getByRole('button',{name:'More options for Album a track 3',exact:true}).click();
  await page.getByRole('menuitem',{name:'Add to playlist',exact:true}).focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('End');
  await expect(page.getByRole('menuitem',{name:'Add to new playlist',exact:true})).toBeFocused();
  await page.keyboard.press('Enter');
  const form=page.locator('.playlist-modal');
  await expect(form.getByText('2 selected tracks will be added.',{exact:true})).toBeVisible();
  await expect(form.getByText('Start with current queue',{exact:true})).toHaveCount(0);
  await form.getByRole('textbox',{name:'Name',exact:true}).fill('Selected album tracks');
  await form.getByRole('button',{name:'Create',exact:true}).click();
  await expect.poll(()=>playlistCreates).toEqual([{name:'Selected album tracks',songs:['a-0','a-2']}]);
  await expect(page.locator('.playlist-track-editor .track-row')).toHaveCount(2);
  expect(errors).toEqual([]);
});


test('album artwork stays consistent across restored playback, Home and album navigation', async ({page}) => {
  const {errors} = await fixture(page, {artwork:true, distinctArtwork:true});
  const coverId = locator => locator.getAttribute('src').then(src => src ? new URL(src).searchParams.get('id') : null);
  const footer = page.locator('.player-cover');
  await expect.poll(() => coverId(footer)).toBe('album-a');
  await expect.poll(() => coverId(page.locator('.home-resume-cover'))).toBe('album-a');
  await page.getByRole('button', {name:'Play',exact:true}).click();
  await expect.poll(() => page.locator('.cover-wash-backdrop').getAttribute('style')).toContain('album-a');
  await page.locator('.sidebar').getByRole('button',{name:'Albums',exact:true}).click();
  await page.locator('.album-title-button').filter({hasText:/^Album a$/}).first().click();
  await expect.poll(() => coverId(page.locator('.album-detail-page .detail-cover'))).toBe('album-a');
  await page.getByRole('button',{name:'Next',exact:true}).click();
  await expect.poll(() => coverId(footer)).toBe('album-a');
  await page.locator('.sidebar').getByRole('button',{name:'Home',exact:true}).click();
  await expect.poll(() => coverId(page.locator('.home-resume-cover'))).toBe('album-a');
  // Persisted metadata retains the original song art; only presentation resolves the album.
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('prism-player.playbackState')).queue[0].coverArt)).toBe('track-a-0');
  await page.reload();
  await expect.poll(() => coverId(footer)).toBe('album-a');
  expect(errors).toEqual([]);
});


test('album artwork resolves for a restored track outside the album catalog', async ({page}) => {
  const {errors} = await fixture(page, {artwork:true, distinctArtwork:true, playbackIndex:4, empty:true});
  await expect(page.locator('.player-cover')).toHaveAttribute('src', /id=album-b(?:&|$)/);
  await expect(page.locator('.home-resume-cover')).toHaveAttribute('src', /id=album-b(?:&|$)/);
  await page.getByRole('button',{name:'Next',exact:true}).click();
  await expect(page.locator('.player-cover')).toHaveAttribute('src', /id=album-b(?:&|$)/);
  expect(errors).toEqual([]);
});

test('unavailable album artwork stays a placeholder rather than showing a track image', async ({page}) => {
  const {errors} = await fixture(page, {artwork:true, missingAlbumArtwork:true});
  await expect(page.locator('.player-cover')).toHaveClass(/cover-fallback/);
  await expect(page.locator('.home-resume-cover')).toHaveClass(/cover-fallback/);
  await page.locator('.sidebar').getByRole('button',{name:'Albums',exact:true}).click();
  await page.locator('.album-title-button').filter({hasText:/^Album a$/}).first().click();
  await expect(page.locator('.album-detail-page .detail-cover')).toHaveClass(/cover-fallback/);
  expect(errors).toEqual([]);
});

test('a standalone track without an album retains its own artwork', async ({page}) => {
  const {errors} = await fixture(page, {artwork:true, distinctArtwork:true, standalone:true});
  await expect(page.locator('.player-cover')).toHaveAttribute('src', /id=track-a-0(?:&|$)/);
  await expect(page.locator('.home-resume-cover')).toHaveAttribute('src', /id=track-a-0(?:&|$)/);
  expect(errors).toEqual([]);
});


test('installed 1.2 uses bundled curated notes and keeps older releases in About', async ({page}) => {
  const {errors} = await fixture(page, {installedVersion:'1.2.0',unread:true});
  const notes=page.locator('.whats-new-modal');
  await expect(notes.getByText('More control over your queue and lyrics, clearer artist pages, and easier album track selection.',{exact:true})).toBeVisible();
  await expect(notes.getByText('The highlights',{exact:true})).toBeVisible();
  await expect(notes.getByText('Also in this update',{exact:true})).toBeVisible();
  await notes.getByRole('button',{name:'Got it',exact:true}).click();
  await page.locator('.sidebar').getByRole('button',{name:'Settings',exact:true}).click();
  await page.getByText('Changelog',{exact:true}).click();
  await expect(page.locator('.about-changelog').getByRole('heading',{name:'Prism 1.2.0',exact:true})).toBeVisible();
  await expect(page.locator('.about-changelog').getByRole('heading',{name:'Prism 1.1.0',exact:true})).toBeVisible();
  expect(errors).toEqual([]);
});


for (const fails of [false, true]) test(`background track notifications use the native bridge; rejected=${fails}`, async ({ page }) => {
  const { errors } = await fixture(page);
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await page.evaluate(fail => {
    window.notificationCalls = [];
    const invoke = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (command, args) => {
      if (command === 'send_desktop_notification') {
        window.notificationCalls.push(args);
        if (fail) throw new Error('Notifications unavailable');
        return null;
      }
      if (command.startsWith('plugin:notification|')) throw new Error('Legacy notification path used');
      return invoke(command, args);
    };
    document.hasFocus = () => false;
  }, fails);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.notificationCalls)).toEqual([
    { title: baseSongs[1].title, body: artist.name },
  ]);
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  // A different track uses the same notification key and must respect its cooldown.
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  expect(await page.evaluate(() => window.notificationCalls.length)).toBe(1);
  expect(errors).toEqual([]);
});

test('foreground playback suppresses native notifications', async ({ page }) => {
  const { errors } = await fixture(page);
  await page.evaluate(() => {
    window.notificationCalls = [];
    const invoke = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (command, args) => {
      if (command === 'send_desktop_notification') window.notificationCalls.push(args);
      return invoke(command, args);
    };
    document.hasFocus = () => true;
  });
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.notificationCalls)).toEqual([]);
  expect(errors).toEqual([]);
});

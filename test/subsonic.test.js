import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { createClient, discoverAuth, listPlaylists, loadCatalog, loadPlaylistTracks, serverUrl, SubsonicNetworkError } from '../src/subsonic.js';

function apiResponse(fields) {
  return Response.json({ 'subsonic-response': { status: 'ok', ...fields } });
}

test('discovers API key support and sends key or salted credentials through the deployment subpath', async (t) => {
  const base = serverUrl('https://music.example.com/songs/');
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    apiResponse({ openSubsonicExtensions: [{ name: 'apiKeyAuthentication', versions: [1] }] })
  );
  const { signal } = new AbortController();
  assert.equal(await discoverAuth(base, signal), true);
  assert.equal(fetch.mock.calls[0].arguments[0].pathname, '/songs/rest/getOpenSubsonicExtensions.view');

  const client = createClient(base, { username: 'me', method: 'token', secret: 'a password' });
  await client.call('ping');
  await client.call('ping');
  for (const { arguments: [url, options] } of fetch.mock.calls.slice(1)) {
    const params = url.searchParams;
    assert.equal(url.pathname, '/songs/rest/ping.view');
    assert.equal(params.get('u'), 'me');
    assert.equal(params.get('t'), createHash('md5').update('a password' + params.get('s')).digest('hex'));
    assert.equal(params.has('p'), false);
    assert.equal(options.credentials, 'omit');
  }
  assert.notEqual(...fetch.mock.calls.slice(1).map(({ arguments: [url] }) => url.searchParams.get('s')));

  await createClient(base, { method: 'key', secret: 'a key' }).call('ping');
  const { searchParams } = fetch.mock.calls.at(-1).arguments[0];
  assert.equal(searchParams.get('apiKey'), 'a key');
  assert.equal(searchParams.has('u'), false);
  await assert.rejects(createClient('http://example.com', {
    method: 'legacy', username: 'me', secret: 'password',
  }).call('ping'), /requires an HTTPS server URL/);
});

test('reports a failed connection and allows retry', async (t) => {
  let reachable = false;
  t.mock.method(globalThis, 'fetch', async () => {
    if (!reachable) throw new TypeError('Failed to fetch');
    return apiResponse({ openSubsonicExtensions: [] });
  });

  const base = 'https://music.example.com';
  await assert.rejects(discoverAuth(base), {
    constructor: SubsonicNetworkError,
    message: /check local network access in Songless’s browser site permissions/i,
  });
  reachable = true;
  assert.equal(await discoverAuth(base), false);
});

test('reads short pages until an empty one and skips non-music rows', async () => {
  const offsets = [];
  const client = {
    async call(name, { query, songOffset }) {
      assert.equal(name, 'search3');
      assert.equal(query, '');
      offsets.push(songOffset);
      const pages = {
        0: [{ id: '1', title: 'First' }],
        1: [{ id: '2', title: 'Second' }, { id: 'video', title: 'Video', isVideo: true }],
      };
      return { searchResult3: { song: pages[songOffset] ?? [] } };
    },
  };
  const tracks = await loadCatalog(client, AbortSignal.timeout(1000), () => {});
  assert.deepEqual(offsets, [0, 1, 3]);
  assert.deepEqual(tracks.map(({ id }) => id), ['1', '2']);
});

test('falls back to album browsing when empty-query search repeats its first page', async () => {
  const offsets = [];
  const client = {
    async call(name, parameters) {
      if (name === 'search3') return { searchResult3: { song: [{ id: 'partial', title: 'Partial' }] } };
      if (name === 'getAlbumList2') {
        offsets.push(parameters.offset);
        return { albumList2: { album: parameters.offset ? [] : [{ id: 'album' }] } };
      }
      assert.equal(name, 'getAlbum');
      return { album: { id: 'album', name: 'Album', year: 2024, song: [{ id: 'track', title: 'Full result' }] } };
    },
  };
  const [track] = await loadCatalog(client, AbortSignal.timeout(1000), () => {});
  assert.deepEqual(offsets, [0, 1]);
  assert.equal(track.id, 'track');
  assert.equal(track.year, 2024);
});

test('loads playlist choices and deduplicates the selected playlist’s track IDs', async () => {
  const client = {
    async call(endpoint, params) {
      if (endpoint === 'getPlaylists') {
        assert.deepEqual(params, {});
        return { playlists: { playlist: [{ id: 'b', name: 'Workout' }, { id: 'a', name: 'Favorites' }] } };
      }
      assert.equal(endpoint, 'getPlaylist');
      assert.deepEqual(params, { id: 'a' });
      return { playlist: { entry: [{ id: '1' }, { id: '1' }, { id: '2' }] } };
    },
  };
  const { signal } = new AbortController();
  assert.deepEqual(await listPlaylists(client, signal), [
    { id: 'a', name: 'Favorites' }, { id: 'b', name: 'Workout' },
  ]);
  assert.deepEqual(await loadPlaylistTracks(client, 'a', signal), new Set(['1', '2']));
});

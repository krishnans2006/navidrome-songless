import { md5 } from 'js-md5';
import { libraryTrack } from './catalog.js';

const PAGE_SIZE = 200;
export class SubsonicNetworkError extends Error {}

class SubsonicError extends Error {
  constructor(code) {
    const messages = {
      10: 'The server rejected the API request.',
      20: 'This server requires an older API version.',
      30: 'This server requires a newer API version.',
      40: 'The music server rejected the username or password.',
      41: 'This server does not support salted token authentication. Select another authentication method.',
      42: 'This server does not support the selected authentication method.',
      43: 'The server rejected the authentication parameters.',
      44: 'The music server rejected the API key.',
      50: 'This account is not authorized for that operation.',
      70: 'The requested item is no longer available.',
    };
    super(messages[code] ?? 'The music server could not complete the API request.');
    this.code = code;
  }
}

export function serverUrl(value) {
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error('Enter a full server URL, such as https://music.example.com.');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('Enter an HTTP or HTTPS server URL without credentials, a query, or a fragment.');
  }
  return url.href.replace(/\/+$/, '');
}

function authentication(credentials) {
  if (!credentials) return {};
  const { method, username, secret } = credentials;
  if (method === 'key') return { apiKey: secret };
  if (method === 'legacy') return { u: username, p: secret };

  const salt = Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
  return { u: username, s: salt, t: md5(secret + salt) };
}

async function request(base, endpoint, params, credentials, signal, timeout = 15000) {
  if (credentials?.method === 'legacy' && !base.startsWith('https:')) {
    throw new Error('Legacy password authentication requires an HTTPS server URL.');
  }

  const url = new URL(`${base}/rest/${endpoint}.view`);
  url.search = new URLSearchParams({
    v: '1.16.1', c: 'navidrome-songless', f: 'json', ...params, ...authentication(credentials),
  });
  const timeoutSignal = AbortSignal.timeout(timeout);
  let response;
  try {
    response = await fetch(url, {
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      signal: signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new SubsonicNetworkError(timeoutSignal.aborted
      ? 'The music server request timed out. If your browser asked for local network access, allow it and retry.'
      : 'The browser could not read the music server API. For a private server, check local network access in Songless’s browser site permissions, then retry.');
  }

  if (response.status === 401 || response.status === 403) throw new SubsonicError(50);
  if (!response.ok) {
    throw new SubsonicError(response.status === 404 || response.status === 501 ? 70 : 0);
  }
  return response;
}

async function jsonResponse(response) {
  let responseBody;
  try {
    responseBody = (await response.json())['subsonic-response'];
  } catch {
    throw new Error('The server returned an invalid OpenSubsonic response. Check the server URL.');
  }
  if (responseBody?.status === 'failed') throw new SubsonicError(Number(responseBody.error?.code));
  if (responseBody?.status !== 'ok') throw new Error('The URL did not return an OpenSubsonic response.');
  return responseBody;
}

export async function discoverAuth(base, signal) {
  try {
    const data = await jsonResponse(await request(base, 'getOpenSubsonicExtensions', {}, null, signal, 30000));
    return (data.openSubsonicExtensions ?? []).some(({ name }) => name === 'apiKeyAuthentication');
  } catch (error) {
    if (signal?.aborted || error instanceof SubsonicNetworkError) throw error;
    return false;
  }
}

export function createClient(base, credentials) {
  return {
    async call(endpoint, params = {}, signal) {
      return jsonResponse(await request(base, endpoint, params, credentials, signal));
    },
    async stream(id, format, signal) {
      const response = await request(base, 'stream', { id, format }, credentials, signal, 60000);
      const type = response.headers.get('content-type') ?? '';
      if (type.includes('json')) await jsonResponse(response);
      if (type.includes('xml') || type.includes('html')) {
        const body = await response.text();
        const code = /<error\b[^>]*\bcode=["'](\d+)/i.exec(body)?.[1];
        throw new SubsonicError(Number(code));
      }
      return response.arrayBuffer();
    },
  };
}

function appendTracks(tracks, songs, album) {
  for (const song of songs) {
    if (song.id && song.title && !song.isDir && !song.isVideo &&
      (!song.type || song.type === 'music') && (!song.mediaType || song.mediaType === 'song')) {
      tracks.set(song.id, libraryTrack(song, album));
    }
  }
}

export async function listPlaylists(client, signal) {
  const response = await client.call('getPlaylists', {}, signal);
  return (response.playlists?.playlist ?? [])
    .filter(({ id, name }) => id && name)
    .map(({ id, name }) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

export async function loadPlaylistTracks(client, id, signal) {
  const { playlist } = await client.call('getPlaylist', { id }, signal);
  if (!playlist) throw new Error('The selected playlist could not be found.');
  return new Set((playlist.entry ?? []).map((track) => track.id).filter(Boolean));
}

async function searchCatalog(client, signal, onProgress) {
  const tracks = new Map();
  const seen = new Set();
  let offset = 0;
  while (true) {
    const response = await client.call('search3', {
      query: '', artistCount: 0, albumCount: 0, songCount: PAGE_SIZE, songOffset: offset,
    }, signal);
    const songs = response.searchResult3?.song ?? [];
    if (!songs.length) return [...tracks.values()];
    const newIds = songs.filter(({ id }) => id && !seen.has(id));
    if (!newIds.length) return null;
    for (const { id } of newIds) seen.add(id);
    appendTracks(tracks, songs);
    offset += songs.length;
    onProgress(tracks.size);
  }
}

async function albumCatalog(client, signal, onProgress) {
  const tracks = new Map();
  const seen = new Set();
  let offset = 0;
  while (true) {
    const response = await client.call('getAlbumList2', {
      type: 'alphabeticalByName', size: PAGE_SIZE, offset,
    }, signal);
    const albums = response.albumList2?.album ?? [];
    if (!albums.length) return [...tracks.values()];
    const pending = albums.filter(({ id }) => id && !seen.has(id));
    if (!pending.length) throw new Error('The music server did not advance to the next album page.');
    for (const { id } of pending) seen.add(id);
    for (let index = 0; index < pending.length; index += 4) {
      const batch = await Promise.all(pending.slice(index, index + 4).map(({ id }) =>
        client.call('getAlbum', { id }, signal)
      ));
      for (const { album } of batch) appendTracks(tracks, album?.song ?? [], album);
      onProgress(tracks.size);
    }
    offset += albums.length;
  }
}

export async function loadCatalog(client, signal, onProgress) {
  let tracks;
  try {
    tracks = await searchCatalog(client, signal, onProgress);
    if (tracks?.length) return tracks;
  } catch (error) {
    if (!(error instanceof SubsonicError) || ![0, 10, 70].includes(error.code)) throw error;
  }

  onProgress(0);
  try {
    return await albumCatalog(client, signal, onProgress);
  } catch (error) {
    if (tracks && error instanceof SubsonicError && [10, 70].includes(error.code)) return tracks;
    throw error;
  }
}

export const DEFAULT_DURATIONS = [0.1, 0.5, 2, 8, 15];
export const DEFAULT_FILTERS = { genre: '', artist: '', album: '', playlist: '', from: '', to: '', starred: false };

export function timelinePosition(time, durations) {
  if (time <= 0) return 0;
  const segment = durations.findIndex((end) => time <= end);
  if (segment === -1) return 100;
  const start = durations[segment - 1] ?? 0;
  const fraction = (time - start) / (durations[segment] - start);
  return ((segment + fraction) / durations.length) * 100;
}

export function validDurations(values) {
  return Array.isArray(values) && values.length === 5 &&
    values.every((value, index) => Number.isFinite(value) && value > (values[index - 1] ?? 0));
}

export function normalize(text = '') {
  return text.normalize('NFKD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
    .toLowerCase().replace(/[\p{P}\p{Z}\s]+/gu, ' ').trim();
}

export function libraryTrack(song, album = {}) {
  const artist = song.displayArtist || song.artist || '';
  const albumName = song.album || album.name || '';
  const albumArtist = song.displayAlbumArtist || album.displayArtist || album.artist || artist;
  const playCount = Number(song.playCount);
  const genres = [...new Set([song.genre, ...(song.genres ?? []).map((genre) => genre.name)].filter(Boolean))];
  return {
    id: song.id,
    mbid: song.musicBrainzId?.toLowerCase() || '',
    title: song.title,
    artist,
    artists: [...new Set((song.artists ?? []).map((entry) => entry.name).filter(Boolean))],
    album: albumName,
    albumKey: song.albumId || album.id || (albumName ? JSON.stringify([albumName, albumArtist]) : ''),
    albumArtist,
    genres,
    year: Number(song.year || album.year) || 0,
    playCount: Number.isFinite(playCount) ? Math.max(0, playCount) : 0,
    starred: Boolean(song.starred),
    searchText: normalize([song.title, artist, albumName].filter(Boolean).join(' ')),
  };
}

export function filterTracks(tracks, filters, playlistTracks) {
  return tracks.filter((track) =>
    (!filters.genre || track.genres.includes(filters.genre)) &&
    (!filters.artist || track.artist === filters.artist || track.artists.includes(filters.artist)) &&
    (!filters.album || track.albumKey === filters.album) &&
    (!filters.playlist || playlistTracks?.has(track.id)) &&
    (!filters.from || (track.year && track.year >= filters.from)) &&
    (!filters.to || (track.year && track.year <= filters.to)) &&
    (!filters.starred || track.starred)
  );
}

export function drawTrack(tracks, mode, previousId, random = Math.random) {
  const alternatives = tracks.filter((track) => track.id !== previousId);
  const pool = alternatives.length ? alternatives : tracks;
  if (mode === 'uniform') return pool[Math.floor(random() * pool.length)];

  const weights = pool.map(({ playCount }) => mode === 'most' ? 1 + playCount : 1 / (1 + playCount));
  let roll = random() * weights.reduce((sum, weight) => sum + weight, 0);
  return pool.find((_, index) => (roll -= weights[index]) < 0) ?? pool.at(-1);
}

export function searchLibrary(tracks, query) {
  const words = normalize(query).split(' ').filter(Boolean);
  if (!words.length) return [];

  const suggestions = [];
  for (const track of tracks) {
    if (words.every((word) => track.searchText.includes(word))) suggestions.push(track);
    if (suggestions.length === 40) break;
  }
  return suggestions;
}

function sameCredit(a, b) {
  return normalize(a.title) === normalize(b.title) && normalize(a.artist) === normalize(b.artist);
}

export function correctGuess(guess, target) {
  return (Boolean(guess.mbid) && guess.mbid === target.mbid) || sameCredit(guess, target);
}

export function mergeGuesses(local, global) {
  const merged = [];
  for (const guess of [...local, ...global]) {
    if (!merged.some((entry) => entry.mbid && guess.mbid
      ? entry.mbid === guess.mbid
      : sameCredit(entry, guess))) {
      merged.push(guess);
    }
  }
  return merged;
}

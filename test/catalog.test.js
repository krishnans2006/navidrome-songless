import assert from 'node:assert/strict';
import { test } from 'node:test';
import { correctGuess, DEFAULT_DURATIONS, drawTrack, filterTracks, libraryTrack, mergeGuesses, searchLibrary, timelinePosition, validDurations } from '../src/catalog.js';

const tracks = [
  libraryTrack({ id: '1', title: 'Déjà Vu', artist: 'Example', album: 'Hits', albumId: 'a', year: 1999,
    genres: [{ name: 'Pop' }], playCount: 9, starred: '2026-01-01', musicBrainzId: 'ABC' }),
  libraryTrack({ id: '2', title: 'Only Here', artist: 'Guest', album: 'Hits', albumId: 'b',
    artists: [{ name: 'Example' }], year: 2000, genre: 'Pop' }),
];

test('combines catalog filters, includes year endpoints, and distinguishes same-named albums', () => {
  assert.deepEqual(filterTracks(tracks, { genre: 'Pop', artist: 'Example', from: 1999, to: 2000 }), tracks);
  assert.deepEqual(filterTracks(tracks, { album: 'b' }), [tracks[1]]);
  assert.deepEqual(filterTracks(tracks, { genre: 'Pop', artist: 'Example', from: 1999, to: 2000, favoritesOnly: true }), [tracks[0]]);
  assert.deepEqual(filterTracks(tracks, { year: 2001, from: 2001 }), []);
});

test('weights both ways and avoids an immediate repeat when possible', () => {
  assert.equal(drawTrack(tracks, 0, '', () => 0.5), tracks[1]);
  assert.equal(drawTrack(tracks, 3, '', () => 0.5), tracks[0]);
  assert.equal(drawTrack(tracks, -3, '', () => 0.5), tracks[1]);
  assert.equal(drawTrack(tracks, 3, '1', () => 0), tracks[1]);
  assert.equal(drawTrack([tracks[1]], -3, '2', () => 0), tracks[1]);
  assert.equal(drawTrack([], 'least'), undefined);
});

test('keeps library matches, removes duplicate MBIDs, and accepts matching credits across recordings', () => {
  const remote = { mbid: 'abc', title: 'Other spelling', artist: 'Example' };
  const duplicate = { mbid: 'elsewhere', title: 'Only Here', artist: 'Guest' };
  const globalOnly = { mbid: 'global', title: 'Déjà Vu', artist: 'Different Artist' };
  assert.deepEqual(mergeGuesses(tracks, [remote, duplicate, globalOnly]), [...tracks, globalOnly]);
  assert.equal(correctGuess(remote, tracks[0]), true);
  assert.equal(correctGuess({ title: 'Deja Vu', artist: 'EXAMPLE' }, tracks[0]), true);
  assert.equal(correctGuess(globalOnly, tracks[0]), false);
  assert.deepEqual(searchLibrary(tracks, 'deja example'), [tracks[0]]);
});

test('accepts only five positive and increasing clip durations', () => {
  assert.equal(validDurations(DEFAULT_DURATIONS), true);
  assert.equal(validDurations([0.05, 0.2, 1, 10, 13]), true);
  assert.equal(validDurations([0, 0.5, 2, 8, 15]), false);
  assert.equal(validDurations([0.1, 0.5, 2, 2, 15]), false);
  assert.equal(validDurations([0.1, 0.5, 2, 8, Infinity]), false);
});

test('timeline places each clip end at its segment boundary and interpolates playback', () => {
  for (const durations of [DEFAULT_DURATIONS, [1, 1.1, 1.2, 1.3, 60]]) {
    assert.deepEqual(durations.map((time) => timelinePosition(time, durations)), [20, 40, 60, 80, 100]);
    assert.equal(timelinePosition(0, durations), 0);
    assert.equal(timelinePosition(durations[0] / 2, durations), 10);
  }
  assert.equal(timelinePosition(5, DEFAULT_DURATIONS), 70);
});

test('intersects playlist membership with other filters and keeps an empty playlist empty', () => {
  const filters = { playlist: 'favorites', favoritesOnly: true };
  assert.deepEqual(filterTracks(tracks, filters, new Set(['1', '2'])), [tracks[0]]);
  assert.deepEqual(filterTracks(tracks, filters, new Set()), []);
  assert.deepEqual(filterTracks(tracks, filters), []);
});

test('each track selection step samples according to its normalized weights', () => {
  for (let bias = -3; bias <= 3; bias++) {
    const weight = 10 ** (bias / 3);
    const split = weight / (weight + 1);
    assert.equal(drawTrack(tracks, bias, '', () => split - 0.000001), tracks[0]);
    assert.equal(drawTrack(tracks, bias, '', () => split + 0.000001), tracks[1]);
  }
});

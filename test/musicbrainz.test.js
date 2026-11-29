import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { createGlobalSearch } from '../src/musicbrainz.js';

test('debounces typing, limits the request rate, and discards stale responses', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const pending = [];
  t.mock.method(globalThis, 'fetch', (url) => new Promise((resolve) => {
    pending.push({ query: url.searchParams.get('query'), resolve });
  }));

  const results = [];
  const search = createGlobalSearch();
  const onError = () => assert.fail('Unexpected MusicBrainz error');
  const searchFor = (query) => search.search(query, (tracks) => results.push(...tracks), onError);
  const respond = ({ resolve, query }) => resolve(Response.json({ recordings: [{ id: query, title: query }] }));

  searchFor('first');
  t.mock.timers.tick(349);
  assert.equal(pending.length, 0);
  t.mock.timers.tick(1);
  assert.equal(pending.length, 1);

  searchFor('sec');
  searchFor('second');
  t.mock.timers.tick(999);
  assert.equal(pending.length, 1);
  t.mock.timers.tick(1);
  assert.equal(pending.length, 2);

  respond(pending[1]);
  respond(pending[0]);
  await setImmediate();
  assert.deepEqual(results.map(({ title }) => title), ['second']);

  searchFor('cancel this');
  search.cancel();
  t.mock.timers.tick(1000);
  assert.equal(pending.length, 2);
});

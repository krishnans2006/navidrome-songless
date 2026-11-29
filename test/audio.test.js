import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAudioPlayer } from '../src/audio.js';

test('prepares the intro before opening a playback context', async (t) => {
  const samples = Float32Array.of(1, 2, 3, 4);
  const bytes = new ArrayBuffer(8);
  const intro = { copyToChannel: t.mock.fn() };

  globalThis.OfflineAudioContext = class {
    async decodeAudioData(data) {
      assert.equal(data, bytes);
      return { numberOfChannels: 1, length: samples.length, sampleRate: 2, getChannelData: () => samples };
    }

    createBuffer(channels, frames, sampleRate) {
      assert.deepEqual([channels, frames, sampleRate], [1, 2, 2]);
      return intro;
    }
  };
  t.after(() => { delete globalThis.OfflineAudioContext; });

  const player = createAudioPlayer(() => assert.fail('Playback started during preparation'), () => {});
  const signal = new AbortController().signal;
  const stream = t.mock.fn(async () => bytes);

  assert.equal(await player.load({ stream }, 'track', 1, signal), intro);
  assert.deepEqual(stream.mock.calls[0].arguments, ['track', 'mp3', signal]);
  assert.deepEqual(intro.copyToChannel.mock.calls[0].arguments, [samples.subarray(0, 2), 0]);
});

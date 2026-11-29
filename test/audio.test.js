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

test('skips quiet lead-in on either channel and keeps enough audio for the full clip', async (t) => {
  const sampleRate = 1000;
  const right = new Float32Array(4000).fill(0.0001);
  const channels = [new Float32Array(right.length), right];
  const copyToChannel = t.mock.fn();

  globalThis.OfflineAudioContext = class {
    async decodeAudioData() {
      return { numberOfChannels: 2, length: right.length, sampleRate, getChannelData: (index) => channels[index] };
    }

    createBuffer(channelCount, frames, rate) {
      assert.deepEqual([channelCount, frames, rate], [2, 1000, sampleRate]);
      return { copyToChannel };
    }
  };
  t.after(() => { delete globalThis.OfflineAudioContext; });

  const player = createAudioPlayer(() => {}, () => {});
  const client = { stream: async () => new ArrayBuffer(0) };
  const signal = new AbortController().signal;

  right.fill(0.1, 2000);
  await player.load(client, 'track', 1, signal);
  assert.deepEqual(copyToChannel.mock.calls.at(-1).arguments, [right.subarray(1990, 2990), 1]);

  right.fill(0, 0, 3500);
  await player.load(client, 'track', 1, signal);
  assert.deepEqual(copyToChannel.mock.calls.at(-1).arguments, [right.subarray(3000), 1]);
});

const AUDIBLE_LEVEL = 0.002;

function findAudioStart(channels, sampleRate) {
  const length = channels[0].length;
  const windowSize = Math.max(1, Math.round(sampleRate * 0.01));
  for (let start = 0; start < length; start += windowSize) {
    const end = Math.min(start + windowSize, length);
    const threshold = (end - start) * AUDIBLE_LEVEL ** 2;
    for (const samples of channels) {
      let energy = 0;
      for (let index = start; index < end; index++) {
        energy += samples[index] ** 2;
      }
      if (energy >= threshold) return Math.max(0, start - windowSize);
    }
  }
  return 0;
}

export function createAudioPlayer(onProgress, onEnd) {
  let context;
  let decoder;
  let gain;
  let source;
  let frame;

  function stop() {
    cancelAnimationFrame(frame);
    if (!source) return;
    source.onended = null;
    source.stop();
    source.disconnect();
    source = null;
  }

  return {
    async open(volume) {
      context ??= new AudioContext();
      if (!gain) {
        gain = context.createGain();
        gain.connect(context.destination);
      }
      gain.gain.value = volume;
      await context.resume();
    },
    setVolume(volume) {
      if (gain) gain.gain.value = volume;
    },
    async load(client, id, duration, signal) {
      decoder ??= new OfflineAudioContext(1, 1, 44100);
      let decoded;
      let lastError;
      for (const format of ['mp3', 'raw']) {
        try {
          const bytes = await client.stream(id, format, signal);
          signal.throwIfAborted();
          decoded = await decoder.decodeAudioData(bytes);
          break;
        } catch (error) {
          signal.throwIfAborted();
          if ([40, 41, 42, 43, 44, 50, 70].includes(error.code)) throw error;
          lastError = error;
        }
      }
      signal.throwIfAborted();
      if (!decoded) throw lastError;

      const frames = Math.ceil(duration * decoded.sampleRate);
      if (decoded.length < frames) throw new Error('This track is shorter than the longest clip.');

      const channels = Array.from({ length: decoded.numberOfChannels }, (_, index) => decoded.getChannelData(index));
      const start = Math.min(findAudioStart(channels, decoded.sampleRate), decoded.length - frames);
      const intro = decoder.createBuffer(channels.length, frames, decoded.sampleRate);
      for (const [index, samples] of channels.entries()) {
        intro.copyToChannel(samples.subarray(start, start + frames), index);
      }
      return intro;
    },
    play(buffer, duration) {
      stop();
      const playing = context.createBufferSource();
      playing.buffer = buffer;
      playing.connect(gain);
      source = playing;

      const start = context.currentTime;
      onProgress(0);
      playing.onended = () => {
        if (source !== playing) return;
        cancelAnimationFrame(frame);
        source = null;
        playing.disconnect();
        onProgress(duration);
        onEnd();
      };
      playing.start(start, 0, duration);

      function update() {
        if (source !== playing) return;
        onProgress(Math.min(duration, Math.max(0, context.currentTime - start)));
        frame = requestAnimationFrame(update);
      }
      frame = requestAnimationFrame(update);
    },
    stop,
    close() {
      stop();
      void context?.close();
    },
  };
}

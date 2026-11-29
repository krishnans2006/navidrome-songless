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

      const intro = decoder.createBuffer(decoded.numberOfChannels, frames, decoded.sampleRate);
      for (let channel = 0; channel < decoded.numberOfChannels; channel++) {
        intro.copyToChannel(decoded.getChannelData(channel).subarray(0, frames), channel);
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

const SEARCH_INTERVAL = 1000;
const DEBOUNCE = 350;

export function createGlobalSearch() {
  let lastRequest = -Infinity;
  let timer;
  let controller;
  let cooldown = 0;

  function cancel() {
    clearTimeout(timer);
    controller?.abort();
  }

  function search(query, onResults, onError) {
    cancel();
    if (query.trim().length < 2) return;

    const waiting = Math.max(DEBOUNCE, lastRequest + SEARCH_INTERVAL - Date.now(), cooldown - Date.now());
    timer = setTimeout(async () => {
      const request = new AbortController();
      controller = request;
      lastRequest = Date.now();

      const url = new URL('https://musicbrainz.org/ws/2/recording');
      url.search = new URLSearchParams({ query, fmt: 'json', limit: 15, dismax: true });
      try {
        const response = await fetch(url, {
          credentials: 'omit',
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(12000)]),
        });
        if (response.status === 429 || response.status === 503) {
          const retry = response.headers.get('retry-after');
          const seconds = Number(retry);
          cooldown = retry && Number.isFinite(seconds)
            ? Date.now() + seconds * 1000
            : Math.max(Date.parse(retry) || 0, Date.now() + 3000);
        }
        if (!response.ok) throw new Error('MusicBrainz search unavailable.');

        const data = await response.json();
        if (request.signal.aborted) return;
        onResults((data.recordings ?? []).filter(({ id, title }) => id && title).map((recording) => ({
          mbid: recording.id.toLowerCase(),
          title: recording.title,
          artist: (recording['artist-credit'] ?? [])
            .map((credit) => (credit.name ?? credit.artist?.name ?? '') + (credit.joinphrase ?? ''))
            .join(''),
          album: recording.disambiguation || recording.releases?.[0]?.title || '',
        })));
      } catch {
        if (!request.signal.aborted) onError();
      }
    }, waiting);
  }

  return { cancel, search };
}

<script>
  import { onDestroy, tick } from 'svelte';
  import Autocomplete from './Autocomplete.svelte';
  import Connection from './Connection.svelte';
  import { createAudioPlayer } from './audio.js';
  import { correctGuess, DEFAULT_DURATIONS, drawTrack, filterTracks, timelinePosition, validDurations } from './catalog.js';
  import { createGlobalSearch } from './musicbrainz.js';
  import { loadSettings, saveSettings } from './storage.js';
  import { listPlaylists, loadCatalog, loadPlaylistTracks } from './subsonic.js';

  const resultMarks = { correct: '🟩', wrong: '🟥', skip: '⬜', unused: '⬛' };
  const weightingLabels = [
    'Strongly favor least played', 'Favor least played', 'Slightly favor least played', 'Equal odds',
    'Slightly favor most played', 'Favor most played', 'Strongly favor most played',
  ];
  const numberFormat = new Intl.NumberFormat('en', { maximumSignificantDigits: 8 });
  const globalSearch = createGlobalSearch();

  let settings = $state(loadSettings());
  let catalog = $state.raw(null);
  let client = $state.raw(null);
  let catalogStatus = $state('');
  let catalogError = $state('');
  let playlists = $state.raw([]);
  let playlistTracks;
  let playlistError = $state('');
  let playlistListError = $state('');
  let listingPlaylists = $state(false);
  let savingSettings = $state(false);
  let round = $state(null);
  let previousId;
  let unavailable = $state.raw(new Set());
  let catalogRequest;
  let audioRequest;
  let pendingClip;
  let clipReady = false;
  let queuedClip;
  let progress = $state(0);
  let playback = $state('idle');
  let playbackError = $state('');
  let shareStatus = $state('');
  let manualCopy = $state(false);
  let shareField = $state();

  let settingsDialog = $state();
  let draft = $state(null);
  let settingsError = $state('');
  const audio = createAudioPlayer((elapsed) => { progress = elapsed; }, () => { playback = 'idle'; });

  const filterOptions = $derived.by(() => {
    const genre = new Map();
    const artist = new Map();
    const album = new Map();
    for (const track of catalog ?? []) {
      for (const name of track.genres) genre.set(name, name);
      for (const name of [track.artist, ...track.artists]) if (name) artist.set(name, name);
      if (track.album && !album.has(track.albumKey)) {
        album.set(track.albumKey, [track.album, track.albumArtist].filter(Boolean).join(' · '));
      }
    }
    return Object.fromEntries(Object.entries({ genre, artist, album }).map(([key, values]) =>
      [key, [...values].sort((a, b) => a[1].localeCompare(b[1], undefined, { sensitivity: 'base' }))]
    ));
  });

  let longest = $derived(round?.durations.at(-1) ?? 1);
  let unlocked = $derived(round?.result ? longest : round?.durations[Math.min(round.attempts.length, 4)] ?? 0);
  let shareText = $derived.by(() => {
    if (!round?.result) return '';
    const score = round.result === 'won' ? round.attempts.length : 'X';
    const marks = round.durations.map((_, i) => resultMarks[round.attempts[i]?.kind ?? 'unused']);
    return `Navidrome Songless · ${score}/5\n${marks.join('')}`;
  });

  onDestroy(() => {
    catalogRequest?.abort();
    audioRequest?.abort();
    discardQueuedClip();
    globalSearch.cancel();
    audio.close();
  });

  function stopPlayback() {
    audio.stop();
    playback = 'idle';
    progress = 0;
  }

  function discardClip() {
    audioRequest?.abort();
    pendingClip = undefined;
    clipReady = false;
    stopPlayback();
  }

  function discardQueuedClip() {
    queuedClip?.request.abort();
    queuedClip = undefined;
  }

  async function connect(connectedClient) {
    client = connectedClient;
    catalogRequest?.abort();
    const request = new AbortController();
    catalogRequest = request;
    catalogError = '';
    listingPlaylists = false;
    catalogStatus = 'Loading your library…';
    try {
      const tracks = await loadCatalog(connectedClient, request.signal, (count) => {
        if (!request.signal.aborted) catalogStatus = `Loading your library… ${count.toLocaleString()} tracks`;
      });
      if (!request.signal.aborted) {
        playlistTracks = undefined;
        playlistError = '';
        const playlist = settings.filters.playlist;
        if (playlist) {
          try {
            const members = await loadPlaylistTracks(connectedClient, playlist, request.signal);
            if (!request.signal.aborted && settings.filters.playlist === playlist) playlistTracks = members;
          } catch (error) {
            if (!request.signal.aborted && settings.filters.playlist === playlist) playlistError = error.message;
          }
        }
        if (request.signal.aborted) return;
        catalog = tracks;
        nextRound();
      }
    } catch (error) {
      if (!request.signal.aborted) catalogError = error.message;
    } finally {
      if (!request.signal.aborted) catalogStatus = '';
    }
  }

  function changeServer() {
    catalogRequest?.abort();
    discardClip();
    discardQueuedClip();
    catalog = null;
    catalogStatus = '';
    catalogError = '';
    playlists = [];
    playlistTracks = undefined;
    playlistError = '';
    playlistListError = '';
    listingPlaylists = false;
    round = null;
    previousId = undefined;
    unavailable = new Set();
    client = null;
  }

  function selectTrack() {
    const eligible = filterTracks(catalog, settings.filters, playlistTracks).filter(({ id }) => !unavailable.has(id));
    return drawTrack(eligible, settings.weighting, previousId);
  }

  function loadClip(track, durations) {
    const request = new AbortController();
    const promise = audio.load(client, track.id, durations.at(-1), request.signal);
    return { track, durations, request, promise };
  }

  function preloadNextClip() {
    if (queuedClip) return;
    const track = selectTrack();
    if (!track || track.id === round.track.id) return;

    const clip = loadClip(track, [...settings.durations]);
    queuedClip = clip;
    void clip.promise.catch(() => {
      if (queuedClip === clip) queuedClip = undefined;
    });
  }

  function nextRound() {
    discardClip();
    playbackError = '';
    shareStatus = '';
    manualCopy = false;
    const prepared = queuedClip;
    queuedClip = undefined;
    const track = prepared?.track ?? selectTrack();
    if (!track) {
      round = null;
      return;
    }
    previousId = track.id;
    round = { track, durations: prepared?.durations ?? [...settings.durations], attempts: [], result: '' };
    prepareClip(prepared);
  }

  function prepareClip(clip = loadClip(round.track, round.durations)) {
    playbackError = '';
    const { request, promise } = clip;
    audioRequest = request;
    pendingClip = promise.then((buffer) => {
      if (!request.signal.aborted) {
        clipReady = true;
        preloadNextClip();
      }
      return buffer;
    }, (error) => {
      if (!request.signal.aborted) {
        pendingClip = undefined;
        playbackError = error.name === 'EncodingError' ? 'This browser could not decode the track.' : error.message;
      }
      return null;
    });
  }

  async function play() {
    if (!round || playback === 'loading') return;
    stopPlayback();
    if (!pendingClip) prepareClip();
    const request = audioRequest;
    const clip = pendingClip;
    const result = round.result;
    playbackError = '';
    playback = 'loading';

    try {
      await audio.open(settings.volume);
      const buffer = await clip;
      request.signal.throwIfAborted();
      if (round.result !== result) return;
      if (!buffer) {
        playback = 'idle';
        return;
      }
      playback = 'playing';
      audio.play(buffer, unlocked);
    } catch (error) {
      if (request.signal.aborted || round.result !== result) return;
      playback = 'idle';
      playbackError = error.name === 'EncodingError' ? 'This browser could not decode the track.' : error.message;
    }
  }

  function drawAnother() {
    unavailable = new Set(unavailable).add(round.track.id);
    nextRound();
  }

  function retryUnavailable() {
    unavailable = new Set();
    nextRound();
  }

  function finish(result) {
    stopPlayback();
    round.result = result;
    preloadNextClip();
  }

  function attempt(kind, track) {
    if (round.result || playback === 'loading' || playbackError) return;
    stopPlayback();
    const correct = track && correctGuess(track, round.track);
    round.attempts.push({ kind: correct ? 'correct' : kind, track });
    if (correct || round.attempts.length === 5) finish(correct ? 'won' : 'lost');
  }

  function setVolume(event) {
    settings.volume = Number(event.currentTarget.value);
    audio.setVolume(settings.volume);
    saveSettings(settings);
  }

  function showSettings() {
    draft = $state.snapshot(settings);
    settingsError = '';
    savingSettings = false;
    settingsDialog.showModal();
    if (client && !listingPlaylists) void refreshPlaylists();
  }

  async function refreshPlaylists() {
    const signal = catalogRequest.signal;
    playlistListError = '';
    listingPlaylists = true;
    try {
      const options = await listPlaylists(client, signal);
      if (!signal.aborted) playlists = options;
    } catch (error) {
      if (!signal.aborted) playlistListError = error.message;
    } finally {
      if (!signal.aborted) listingPlaylists = false;
    }
  }

  async function applySettings(event) {
    event.preventDefault();
    if (savingSettings) return;
    if (!validDurations(draft.durations)) {
      settingsError = 'Enter five positive clip lengths in increasing order.';
      return;
    }
    const { from, to } = draft.filters;
    if (from && to && Number(from) > Number(to)) {
      settingsError = 'The starting year must come before or equal the ending year.';
      return;
    }
    const editing = draft;
    const updated = $state.snapshot(draft);
    const playlist = updated.filters.playlist;
    let members = playlist ? playlistTracks : undefined;
    if (catalog && playlist && (playlist !== settings.filters.playlist || !members)) {
      const signal = catalogRequest.signal;
      savingSettings = true;
      try {
        members = await loadPlaylistTracks(client, playlist, signal);
      } catch (error) {
        if (!signal.aborted && draft === editing) settingsError = error.message;
        return;
      } finally {
        if (draft === editing) savingSettings = false;
      }
      if (signal.aborted || draft !== editing || !settingsDialog.open) return;
    }
    if (updated.durations.at(-1) !== settings.durations.at(-1)) unavailable = new Set();
    discardQueuedClip();
    playlistTracks = members;
    playlistError = '';
    settings = { ...updated, volume: settings.volume };
    saveSettings(settings);
    settingsDialog.close();
    if (catalog && !round) nextRound();
    else if (round?.result || clipReady) preloadNextClip();
  }

  async function copyResult() {
    try {
      await navigator.clipboard.writeText(shareText);
      shareStatus = 'Result copied.';
    } catch {
      manualCopy = true;
      shareStatus = 'Select and copy your result.';
      await tick();
      shareField?.focus();
      shareField?.select();
    }
  }

  async function flyCorrectBadge(badge) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    await tick();
    const attempts = badge.closest('.game')?.querySelector('.attempts');
    if (!attempts || !badge.isConnected) return;

    const fourth = attempts.children[3].getBoundingClientRect();
    const fifth = attempts.children[4].getBoundingClientRect();
    const to = badge.getBoundingClientRect();
    const x = fourth.left + fourth.width / 2 - (to.left + to.width / 2);
    const y = (fourth.bottom + fifth.top) / 2 - (to.top + to.height / 2);
    const centered = `translate(${x}px, ${y}px) scale(2)`;

    badge.animate([
      { transform: centered },
      { transform: centered, offset: 0.55, easing: 'ease-in-out' },
      { transform: 'translate(0px, 0px) scale(1)' },
    ], { duration: 1000 });
  }

  function timeLabel(seconds) {
    return `${numberFormat.format(seconds)} s`;
  }
</script>

<div class="shell">
  <header class="masthead">
    <h1>Navidrome <span>Songless</span></h1>
    <button class="quiet settings-button" onclick={showSettings}>Settings</button>
  </header>

  <main>
    {#if !client}
      <Connection onconnect={connect} />
    {:else if catalogStatus || catalogError}
      <section class="panel status-panel">
        {#if catalogStatus}<p role="status">{catalogStatus}</p>{/if}
        {#if catalogError}
          <p class="error" role="alert">{catalogError}</p>
          <button class="primary" onclick={() => connect(client)}>Retry catalog</button>
        {/if}
        <button class="quiet" onclick={changeServer}>Change server</button>
      </section>
    {:else if !round}
      <section class="panel status-panel">
        {#if playlistError}
          <p class="error" role="alert">Could not load the selected playlist. {playlistError}</p>
        {:else}
          <p role="status">{catalog?.length ? 'No playable tracks match these settings.' : 'No songs found on this server.'}</p>
        {/if}
        <div class="button-row">
          <button class="primary" onclick={showSettings}>Settings</button>
          {#if unavailable.size}<button class="quiet" onclick={retryUnavailable}>Retry tracks</button>{/if}
          {#if !catalog?.length}<button class="quiet" onclick={() => connect(client)}>Reload catalog</button>{/if}
        </div>
      </section>
    {:else}
      <section class="panel game" aria-label="Song guessing game">
        <p class="sr-only" role="status">{round.result === 'won' ? 'Correct guess!' : ''}</p>
        <div class="playback">
          <div class="playback-head">
            <div class="play-control">
              <button class="play" aria-label={round.result || playback === 'playing' ? 'Replay clip' : 'Play clip'}
                onclick={play} disabled={playback === 'loading' || (!round.result && Boolean(playbackError))}>
                <span class="play-triangle" aria-hidden="true"></span>
              </button>
              <div>
                {#if round.result === 'won'}
                  <strong class="correct-badge" use:flyCorrectBadge><span aria-hidden="true">✓</span> Correct!</strong>
                {:else if round.result}
                  <strong>Round over</strong>
                {:else}
                  <strong>{playback === 'loading' ? 'Loading clip…' : playback === 'playing' ? 'Playing clip' : 'Play clip'}</strong>
                  <span class="clip-time">{timeLabel(unlocked)} unlocked</span>
                {/if}
              </div>
            </div>
            <label class="volume">
              <span>Volume</span>
              <input type="range" min="0" max="1" step="0.01" value={settings.volume} oninput={setVolume} />
            </label>
          </div>
          <div class="timeline" role="progressbar" aria-label="Clip playback"
            aria-valuemin="0" aria-valuemax={longest} aria-valuenow={progress}
            aria-valuetext={`${timeLabel(progress)} played, ${timeLabel(unlocked)} unlocked`}>
            <div class="unlocked" style:width={`${timelinePosition(unlocked, round.durations)}%`}></div>
            <div class="elapsed" style:width={`${timelinePosition(progress, round.durations)}%`}></div>
            {#each round.durations as duration}
              <span class="boundary" style:left={`${timelinePosition(duration, round.durations)}%`} aria-hidden="true"></span>
            {/each}
          </div>
          <ol class="durations" aria-label="Clip lengths">
            {#each round.durations as duration}
              <li class:available={duration <= unlocked}>{timeLabel(duration)}</li>
            {/each}
          </ol>
        </div>

        {#if playbackError}
          <div class="playback-error">
            <p role="alert" class="error">{playbackError}</p>
            {#if !round.result}
              <div class="button-row">
                <button class="quiet" onclick={play}>Retry clip</button>
                <button class="quiet" onclick={drawAnother}>Draw another track</button>
              </div>
            {/if}
          </div>
        {/if}

        <ol class="attempts" aria-label="Five attempts">
          {#each round.durations as _, index}
            {@const entry = round.attempts[index]}
            <li class:current={!round.result && index === round.attempts.length} class={entry?.kind ?? ''}>
              <span class="attempt-number">{index + 1}</span>
              {#if entry?.track}
                <span>{entry.track.title}{entry.track.artist ? ` · ${entry.track.artist}` : ''}</span>
                <span class="sr-only">{entry.kind === 'correct' ? 'Correct guess' : 'Incorrect guess'}</span>
              {:else if entry}
                <span>Skipped</span>
              {:else}
                <span class="sr-only">Unused</span>
              {/if}
              {#if index === round.durations.length - 1 && round.attempts.at(-1)?.kind === 'wrong'}
                {#key round.attempts.length}
                  <strong class="incorrect-badge" aria-hidden="true">× Incorrect</strong>
                {/key}
              {/if}
            </li>
          {/each}
        </ol>

        {#if round.result}
          <div class="result" aria-live="polite">
            <strong>{round.track.title}</strong>
            {#if round.track.artist}<span>{round.track.artist}</span>{/if}
          </div>
          <div class="button-row round-actions">
            <button class="quiet" onclick={copyResult}>Copy result</button>
            <button class="primary" onclick={nextRound}>Next round</button>
          </div>
          {#if shareStatus}<p role="status" class="share-status">{shareStatus}</p>{/if}
          {#if manualCopy}
            <textarea aria-label="Share text" bind:this={shareField} readonly value={shareText} rows="2"></textarea>
          {/if}
        {:else if !playbackError}
          <Autocomplete {catalog} mode={settings.searchMode} {globalSearch} disabled={playback === 'loading'}
            onguess={(guess) => attempt('wrong', guess)} />
          <div class="button-row round-actions">
            <button class="quiet" onclick={() => finish('lost')}>Give up</button>
            <button class="secondary" onclick={() => attempt('skip')} disabled={playback === 'loading'}>Skip</button>
          </div>
        {/if}
      </section>
    {/if}
  </main>
  <footer class="site-footer">
    <a href="https://github.com/krishnans2006/navidrome-songless" target="_blank" rel="noopener">GitHub</a>
  </footer>
</div>

<dialog bind:this={settingsDialog} aria-labelledby="settings-title">
  {#if draft}
    <form class="settings-form" onsubmit={applySettings}>
      <header class="dialog-header">
        <h2 id="settings-title">Settings</h2>
        <button type="button" class="quiet" onclick={() => settingsDialog.close()}>Close</button>
      </header>

      <fieldset disabled={savingSettings}>
        <legend>Round filters</legend>
        <div class="settings-grid">
          {#each ['genre', 'artist', 'album'] as key}
            <label>
              {key[0].toUpperCase() + key.slice(1)}
              <select bind:value={draft.filters[key]}>
                <option value="">Any {key}</option>
                {#if draft.filters[key] && !filterOptions[key].some(([value]) => value === draft.filters[key])}
                  <option value={draft.filters[key]}>{draft.filters[key]}</option>
                {/if}
                {#each filterOptions[key] as [value, label]}<option {value}>{label}</option>{/each}
              </select>
            </label>
          {/each}
          <label>
            Playlist
            <select bind:value={draft.filters.playlist} disabled={!catalog}>
              <option value="">Any playlist</option>
              {#if draft.filters.playlist && !playlists.some(({ id }) => id === draft.filters.playlist)}
                <option value={draft.filters.playlist}>Saved playlist</option>
              {/if}
              {#each playlists as { id, name } (id)}<option value={id}>{name}</option>{/each}
            </select>
            {#if listingPlaylists}
              <span role="status">Loading playlists…</span>
            {:else if playlistListError}
              <span class="error">Could not list playlists. {playlistListError}</span>
            {/if}
          </label>
          <label>
            From year
            <input type="number" min="1" step="1" bind:value={draft.filters.from} />
          </label>
          <label>
            To year
            <input type="number" min="1" step="1" bind:value={draft.filters.to} />
          </label>
        </div>
        <label class="checkbox"><input type="checkbox" bind:checked={draft.filters.favoritesOnly} /> Favorites only</label>
      </fieldset>

      <fieldset class="track-selection" disabled={savingSettings}>
        <legend id="track-weighting-title">Track selection</legend>
        <p id="track-weighting-help" class="hint">Choose which tracks to prioritize</p>
        <input type="range" min="-3" max="3" step="1" list="track-weighting-stops"
          aria-labelledby="track-weighting-title" aria-describedby="track-weighting-help"
          aria-valuetext={weightingLabels[draft.weighting + 3]} bind:value={draft.weighting} />
        <datalist id="track-weighting-stops">
          {#each weightingLabels as _, index}<option value={index - 3}></option>{/each}
        </datalist>
        <div class="weighting-scale" aria-hidden="true"><span>Least played</span><span>Equal</span><span>Most played</span></div>
      </fieldset>

      <fieldset disabled={savingSettings}>
        <legend>Clip lengths (seconds)</legend>
        <div class="length-fields">
          {#each draft.durations as _, index}
            <label>
              Clip {index + 1}
              <input type="number" step="any" required bind:value={draft.durations[index]} />
            </label>
          {/each}
        </div>
        <button type="button" class="quiet" onclick={() => { draft.durations = [...DEFAULT_DURATIONS]; }}>
          Reset clip lengths
        </button>
      </fieldset>

      <fieldset disabled={savingSettings}>
        <legend id="guess-suggestions-title">Guess suggestions</legend>
        <select aria-labelledby="guess-suggestions-title"
          aria-describedby={draft.searchMode === 'global' ? 'guess-suggestions-help' : undefined} bind:value={draft.searchMode}>
          <option value="global">Global + library</option>
          <option value="library">Library only</option>
        </select>
        {#if draft.searchMode === 'global'}
          <p id="guess-suggestions-help" class="hint">Global search sends your typed query to MusicBrainz.</p>
        {/if}
      </fieldset>
      {#if settingsError}<p class="error" role="alert">{settingsError}</p>{/if}
      <div class="button-row settings-actions">
        {#if client}
          <button type="button" class="quiet" onclick={() => { settingsDialog.close(); changeServer(); }}>Change server</button>
        {/if}
        <button class="primary" disabled={savingSettings}>{savingSettings ? 'Loading playlist…' : 'Save settings'}</button>
      </div>
    </form>
  {/if}
</dialog>

<script>
  import { onDestroy, tick } from 'svelte';
  import { mergeGuesses, searchLibrary } from './catalog.js';

  let { catalog, mode, onguess, globalSearch: remoteSearch, disabled } = $props();

  let query = $state('');
  let open = $state(false);
  let cursor = $state(-1);
  let remote = $state.raw([]);
  let status = $state('');
  let results = $derived.by(() => {
    const local = mergeGuesses(searchLibrary(catalog, query), []);
    const merged = mergeGuesses(local, mode === 'global' ? remote : []);
    const global = merged.slice(local.length, local.length + 8);
    return [...local.slice(0, 16 - global.length), ...global];
  });
  let input = $state();

  $effect(() => {
    // Changing the source invalidates the last set of global suggestions.
    if (mode === 'library' || mode === 'global') {
      remoteSearch.cancel();
      remote = [];
      status = '';
      cursor = -1;
    }
  });

  onDestroy(() => remoteSearch.cancel());

  function change(event) {
    query = event.currentTarget.value;
    open = true;
    cursor = -1;
    remote = [];
    status = '';
    if (mode === 'global' && query.trim().length >= 2) {
      status = 'Searching MusicBrainz…';
      remoteSearch.search(query, (matches) => {
        remote = matches;
        status = '';
      }, () => {
        status = 'MusicBrainz is unavailable. Library results are still available.';
      });
    } else {
      remoteSearch.cancel();
    }
  }

  function select(guess) {
    remoteSearch.cancel();
    query = '';
    remote = [];
    status = '';
    open = false;
    cursor = -1;
    onguess(guess);
    input?.focus();
  }

  async function navigate(event) {
    if (event.key === 'Escape' && open) {
      event.stopPropagation();
      open = false;
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!results.length) return;
      event.preventDefault();
      open = true;
      if (event.key === 'ArrowDown') cursor = (cursor + 1) % results.length;
      else cursor = cursor <= 0 ? results.length - 1 : cursor - 1;
      await tick();
      document.getElementById(`guess-option-${cursor}`)?.scrollIntoView({ block: 'nearest' });
    }
    if (event.key === 'Enter' && open && results.length) {
      event.preventDefault();
      select(results[cursor] ?? results[0]);
    }
  }
</script>

<div class="autocomplete">
  <label class="sr-only" for="guess-input">Search for a song</label>
  <input id="guess-input" type="search" role="combobox"
    {disabled} aria-autocomplete="list" aria-expanded={open && results.length > 0}
    aria-controls="guess-options" aria-activedescendant={open && cursor >= 0 && results[cursor] ? `guess-option-${cursor}` : undefined}
    autocomplete="off" placeholder="Search a song or artist" value={query} bind:this={input}
    onfocus={() => { open = true; }} onblur={() => { open = false; cursor = -1; }}
    oninput={change} onkeydown={navigate} />
  <div id="guess-options" role="listbox" aria-label="Song suggestions" hidden={!open || !results.length}>
    {#each results as guess, index}
      <div id={`guess-option-${index}`} role="option" tabindex="-1" aria-selected={cursor === index}
        class:highlighted={cursor === index} onmousedown={(event) => event.preventDefault()}
        onclick={() => select(guess)} onkeydown={(event) => { if (event.key === 'Enter') select(guess); }}>
        <strong>{guess.title}</strong>
        <span>{[guess.artist, guess.album].filter(Boolean).join(' · ')}</span>
      </div>
    {/each}
  </div>
  {#if open && query.trim() && (status || !results.length)}
    <p class="search-status" role="status">{status || 'No matching songs.'}</p>
  {/if}
</div>

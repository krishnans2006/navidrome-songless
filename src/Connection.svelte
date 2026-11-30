<script>
  import { onDestroy } from 'svelte';
  import { createClient, discoverAuth, serverUrl, SubsonicNetworkError } from './subsonic.js';
  import { forgetConnection, forgetSecret, loadConnection, saveConnection } from './storage.js';

  let { onconnect } = $props();
  const saved = loadConnection();

  let hasSavedConnection = $state(Boolean(saved.url));
  let url = $state(saved.url ?? '');
  let username = $state(saved.username ?? '');
  let method = $state(saved.method ?? 'token');
  let secret = $state(saved.secret ?? '');
  let remember = $state(Boolean(saved.secret));
  let keySupported = $state(Boolean(saved.keySupported));
  let checkedUrl = $state(saved.url ?? '');
  let busy = $state(false);
  let error = $state('');
  let controller;

  onDestroy(() => controller?.abort());

  function editUrl(event) {
    url = event.currentTarget.value;
    if (!checkedUrl || url.trim() === checkedUrl) return;
    checkedUrl = '';
    keySupported = false;
    method = 'token';
    secret = '';
    remember = false;
    error = '';
  }

  function changeMethod(event) {
    method = event.currentTarget.value;
    secret = '';
    remember = false;
    forgetSecret();
  }

  function changeRemember(event) {
    remember = event.currentTarget.checked;
    if (!remember) forgetSecret();
  }

  function forget() {
    forgetConnection();
    hasSavedConnection = false;
    url = '';
    username = '';
    secret = '';
    method = 'token';
    remember = false;
    keySupported = false;
    checkedUrl = '';
    error = '';
  }

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    busy = true;
    error = '';
    controller = new AbortController();

    try {
      const base = serverUrl(url);
      if (base !== checkedUrl) {
        try {
          keySupported = await discoverAuth(base, controller.signal);
        } catch (cause) {
          if (!(cause instanceof SubsonicNetworkError)) throw cause;
          keySupported = undefined;
          error = cause.message;
        }
        checkedUrl = base;
        url = base;
        if (keySupported) method = 'key';
        return;
      }

      const credentials = { method, username: username.trim(), secret: method === 'key' ? secret.trim() : secret };
      if ((!credentials.username && method !== 'key') || !credentials.secret) {
        error = 'Enter your music server credentials.';
        return;
      }
      const client = createClient(base, credentials);
      await client.call('ping', {}, controller.signal);
      saveConnection({ ...credentials, url: base, keySupported: keySupported || method === 'key' }, remember);
      onconnect(client);
    } catch (cause) {
      if (!controller.signal.aborted) error = cause.message;
    } finally {
      busy = false;
    }
  }
</script>

<p class="hint connection-privacy">Runs entirely in your browser: no server-side code or telemetry</p>
<section class="panel connect-panel" aria-labelledby="connect-title">
  <h2 id="connect-title">Connect to your music server</h2>
  <form onsubmit={submit}>
    <fieldset disabled={busy}>
      <label>
        Server URL
        <input type="url" placeholder="https://music.example.com" spellcheck="false"
          required autocomplete="url" value={url} oninput={editUrl} />
      </label>

      {#if checkedUrl}
        <label>
          Authentication
          <select value={method === 'legacy' ? 'token' : method} onchange={changeMethod}>
            {#if keySupported !== false}<option value="key">API key</option>{/if}
            <option value="token">Username and password</option>
          </select>
        </label>

        {#if method !== 'key'}
          <label>
            Username
            <input type="text" bind:value={username} required autocomplete="username" spellcheck="false" />
          </label>
        {/if}

        <label>
          {method === 'key' ? 'API key' : 'Password'}
          <input type="password" bind:value={secret} required autocomplete={method === 'key' ? 'off' : 'current-password'} />
        </label>

        {#if method !== 'key' && checkedUrl.startsWith('https://')}
          <div>
            <label class="checkbox">
              <input type="checkbox" checked={method === 'legacy'} aria-describedby="compatibility-help"
                onchange={(event) => { method = event.currentTarget.checked ? 'legacy' : 'token'; }} />
              Compatibility mode
            </label>
            <p id="compatibility-help" class="search-status">Uses your password directly over HTTPS for servers that don’t support salted tokens, such as older Subsonic servers or some LDAP setups.</p>
          </div>
        {/if}

        <label class="checkbox">
          <input type="checkbox" checked={remember} onchange={changeRemember} />
          Remember credentials on this browser
        </label>
      {/if}
    </fieldset>

    {#if error}<p class="error" role="alert">{error}</p>{/if}

    <div class="button-row">
      <button class="primary" disabled={busy}>
        {busy ? 'Connecting…' : checkedUrl ? 'Connect' : 'Continue'}
      </button>
      {#if hasSavedConnection || checkedUrl}
        <button type="button" class="quiet" disabled={busy} onclick={forget}>Forget connection</button>
      {/if}
    </div>
  </form>
</section>

# Navidrome Songless

[Songless](https://lessgames.com/songless), adapted to pull from your Navidrome server.

## Features

- Connects to your Navidrome (or OpenSubsonic) server, **even if it's not publicly accessible**
- Runs fully client-side in your browser (no server-side logic, no telemetry)
- Filter by genre, artist, album, playlist, year range, and more
- Fully customize track selection and difficulty

## Connecting to a private server

When the browser prompts, allow local network access; if you previously blocked it, change that permission in the browser’s site settings and retry.

Your device must be connected to the server's private network or tailnet (if you can't access the server yourself, the site definitely can't).

For separate origins, the music server must allow CORS on its `/rest/` endpoints, including audio streaming.

## Development

On NixOS, run `direnv allow` with nix-direnv enabled, or enter the development shell with `nix develop`. Then run:

```sh
pnpm install
pnpm run dev
```

Run `pnpm test` for API and functionality tests, or `pnpm run build` to build for deployment. Serve `dist/` on a static HTTPS host.

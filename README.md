# Navidrome Songless

[Songless](https://lessgames.com/songless), adapted to pull from your Navidrome server.

## Features

- Connects to your Navidrome (or other OpenSubsonic-compatible) server, **even if it's not publicly accessible**
- Runs fully client-side in your browser (no server-side logic or telemetry)
- Filter by genre, artist, album, year range, and more
- Customize the algorithm to focus on most played (or least played) tracks
- Customize snippet length for easier or more challenging gameplay
- Guess songs from your own music library, or from a global list of songs

## Development

On NixOS, run `direnv allow` with nix-direnv enabled, or enter the development shell with `nix develop`. Then run:

```sh
pnpm install
pnpm run dev
```

Run `pnpm test` for API and functionality tests, or `pnpm run build` to build for deployment. Serve `dist/` on a static HTTPS host.

# simple-solitaire

This was a project I did in a weekend. It uses the browsers drag and drop api to move cards between columns. I used JSDoc to add type hints to the code.

![screenshot](screenshot.png)

## How To Play

- Click the deck to flip a card
- Click and drag a card to place one card on another
- Double click a card to move it to its completed column in the top right corner.

## Project Layout

- `core/solitaire.js` is the game engine: the rules, the deal, and all moves. It has no DOM or network code, and its state is plain JSON, so other front ends (like a native app) can reuse it.
- `web/ui.js` renders engine state into the page and turns clicks, taps and drags into engine moves.
- `core/clock.js` is a pausable game clock (pure; driven by any time source).
- `web/session.js` records games with the API and fetches the all-time stats shown in the header.
- `server/app.ts` is the stats API (Hono + Drizzle). It runs in two places:
  - `server/index.ts`: local development with Bun and a SQLite file in `data/`.
  - `server/worker.ts`: production on Cloudflare Workers, with a D1 database.

## Running and deploying

```sh
bun run dev          # local server on http://localhost:3000 (Bun + SQLite)
bun run dev:worker   # the production Worker locally, with a local D1 database
bun run deploy       # publish to Cloudflare (simplesolitaire.app)
bun run db:migrate   # apply new files in migrations/ to the live D1 database
```

The site is a Cloudflare Worker with static assets. Only `/api/*` runs code; every other
path is a static file. `.assetsignore` keeps the server code, tests and data from being published.

## Daily Deals

`/?daily` plays today's Daily Deal: the same deal for everyone, by the player's local
date, always Draw 1. The deals in `deals/YYYY.json` come from the
[simple-solitaire-solver](https://github.com/WesBosman/simple-solitaire-solver) repo, which
proves each one winnable. To update them:

```sh
cp ../simple-solitaire-solver/deals/*.json deals/
```

Progress in the Daily is saved apart from the player's own game, and Daily results have
their own tab in Statistics (`web/daily.js`).

## Tests

```sh
bun test
```

- `tests/core.test.ts` covers the engine rules; `tests/clock.test.ts` the game clock.
- `tests/ui.test.ts` plays the real page in happy-dom (seeded deals).
- `tests/server.test.ts` covers the API against an in-memory database.

## ToDo

1. Add themes
1. Add images for the backs of cards
1. Add a game win state 🎉
1. Make the bouncing card animation from windows 95 days
1. Add sounds
1. Add settings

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
- `server/` is the Bun + Hono server and SQLite stats API.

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

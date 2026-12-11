import { startDailyGame, startGame } from './web/ui.js';

// /?daily plays today's Daily Deal; anything else is the player's own game.
if (new URLSearchParams(location.search).has('daily')) startDailyGame();
else startGame();

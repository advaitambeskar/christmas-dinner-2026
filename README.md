# christmas-dinner-2026

A one-page menu for Christmas dinner, and a game to play after it. The menu is plain HTML and CSS, with no build step.

- See it: open `docs/index.html` in a browser.
- Change a dish: edit its `<h3>` (name) and `<p>` (ingredients) in `docs/index.html`.
- Add a dish: copy an `<h3>` and `<p>` pair inside its course.
- See it live: https://christmas-dinner-2026.advait-account.workers.dev/, hosted on Cloudflare from the `docs` folder. There is no build command.
- Take it offline: delete the project in its Cloudflare settings.
- Change the address: update `og:image` in `docs/index.html`, or links sent in chats lose their picture.

## Humbug, the game

A Mafia-style game for 5 to 16 people, each on their own phone, at `/mafia/`. One person starts a game and the others scan its square code.

- `docs/mafia/` is the page.
- `worker/` is the small server that deals the roles and keeps the phones in step. `worker/game.js` holds the rules, and `node --test worker/game.test.js` checks them.
- `wrangler.jsonc` tells Cloudflare about both. The menu does not depend on the server.
- Try it on your computer: `npx wrangler dev`.
- Player names stay in the game's own storage and are deleted 12 hours after its last move.
- `docs/mafia/qr.js` is [uqr](https://github.com/unjs/uqr), under the MIT licence at the top of the file.

## Notes

`docs/preview.png` is the picture chat apps show with the link. It includes the title and date, so replace it if either changes.

This repository is public, so keep the address and guest details out of it.

The typeface is Tenor Sans, under the licence in `docs/fonts/LICENSE.txt`.

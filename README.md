# christmas-dinner-2026

A one-page menu for Christmas dinner, and a murder game to play at the table. The menu is plain HTML and CSS, with no build step.

- See it: open `docs/index.html` in a browser.
- Change a dish: edit its `<h3>` (name) and `<p>` (ingredients) in `docs/index.html`.
- Add a dish: copy an `<h3>` and `<p>` pair inside its course.
- See it live: https://christmas-dinner-2026.advait-account.workers.dev/, hosted on Cloudflare from the `docs` folder. There is no build command.
- Take it offline: delete the project in its Cloudflare settings.
- Change the address: update `og:image` in `docs/index.html`, or links sent in chats lose their picture.

## The ribbon

The navigation on all three pages. Its look is in `docs/ribbon.css`, and its links are at the top of each page's `index.html`, so change a link in all three. The games hide it while someone is playing.

## The opening

The menu arrives as a present that unwraps itself, once per visit. Its look and timing are in `docs/opening.css`, and the script that starts it is in the `<head>` of `docs/index.html`. A tap speeds it up, and people who ask their device for less motion go straight to the menu. To see it again, open the page in a new tab. To remove it, delete that script.

## Dead by Dessert, the game

A Mafia-style game for 5 to 16 people, each on their own phone, at `/mafia/`. One person starts a game and the others scan its square code.

- `docs/mafia/` is the page.
- `worker/` is the small server that deals the roles and keeps the phones in step. `worker/game.js` holds the rules, and `node --test worker/game.test.js` checks them.
- `worker/flavour.js` holds the causes of death and the curses. Add a line to add a joke.
- `wrangler.jsonc` tells Cloudflare about both. The menu does not depend on the server.
- Try it on your computer: `npx wrangler dev`.
- Player names and last words stay in the game's own storage and are deleted 12 hours after its last move.
- `docs/mafia/qr.js` is [uqr](https://github.com/unjs/uqr), under the MIT licence at the top of the file. The typefaces are Shrikhand and Familjen Grotesk, under the licence in `docs/mafia/fonts/LICENSE.txt`.

## Notes

`docs/preview.png` is the picture chat apps show with the link. It includes the title and date, so replace it if either changes.

## Save the Dinner

A word-guessing game for one phone passed around, or several phones joined with a code, at https://christmas-dinner-2026.advait-account.workers.dev/save-the-dinner/.

- `docs/save-the-dinner/` is the page. `rules.js` holds the rules, and both the page and the server use it.
- The words are in `docs/save-the-dinner/words.txt`, one card per line, as `Shrek: green, ogre, donkey`. The game skips any line it can't read, and "See all the words" in the game lists the ones it skipped.
- On one phone there is no server: scores and used words stay on that phone.
- On several phones, `worker/save-the-dinner/` holds the game, so words don't repeat between phones. It forgets the game 12 hours after the last tap. It uses `docs/mafia/qr.js` to draw the square code.
- Check the rules and the word list: `node --test worker/save-the-dinner/rules.test.js`.

## Before you publish

This repository is public, so keep the address and guest details out of it.

The typeface is Tenor Sans, under the licence in `docs/fonts/LICENSE.txt`.

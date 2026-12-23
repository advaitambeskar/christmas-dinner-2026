# christmas-dinner-2026

A one-page menu for Christmas dinner. It is plain HTML and CSS, with no build step, server or database.

- See it: open `docs/index.html` in a browser.
- Change a dish: edit its `<h3>` (name) and `<p>` (ingredients) in `docs/index.html`.
- Add a dish: copy an `<h3>` and `<p>` pair inside its course.
- See it live: https://christmas-dinner-2026.advait-account.workers.dev/, hosted on Cloudflare from the `docs` folder. There is no build command.
- Take it offline: delete the project in its Cloudflare settings.
- Change the address: update `og:image` in `docs/index.html`, or links sent in chats lose their picture.

`docs/preview.png` is the picture chat apps show with the link. It includes the title and date, so replace it if either changes.

## Save the Dinner

A word-guessing game for one shared phone, in `docs/save-the-dinner`, at https://christmas-dinner-2026.advait-account.workers.dev/save-the-dinner/. It has no server: scores and used words stay on the phone.

The words are in `docs/save-the-dinner/words.txt`, one card per line, as `Snowman: snow, carrot, build`. The game skips any line it can't read, and "See all the words" in the game lists the ones it skipped.

## Before you publish

This repository is public, so keep the address and guest details out of it.

The typeface is Tenor Sans, under the licence in `docs/fonts/LICENSE.txt`.

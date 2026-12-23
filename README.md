# christmas-dinner-2026

A one-page menu for Christmas dinner. It is plain HTML and CSS, with no build step, server or database.

- See it: open `docs/index.html` in a browser.
- Change a dish: edit its `<h3>` (name) and `<p>` (ingredients) in `docs/index.html`.
- Add a dish: copy an `<h3>` and `<p>` pair inside its course.
- Put it online: in Cloudflare, under Workers & Pages, create a Pages project from this repository. Set the production branch to `main`, leave the build command blank and set the build output directory to `docs`. After that, every change to `main` is published.
- Take it offline: delete the Pages project in its Cloudflare settings.
- Change the address: update `og:image` in `docs/index.html`, or links sent in chats lose their picture.

`docs/preview.png` is the picture chat apps show with the link. It includes the title and date, so replace it if either changes.

This repository is public, so keep the address and guest details out of it.

The typeface is Tenor Sans, under the licence in `docs/fonts/LICENSE.txt`.

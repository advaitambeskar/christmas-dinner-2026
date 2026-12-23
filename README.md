# christmas-dinner-2026

One page for a Christmas dinner: the date, time and place, and a form where friends say if they are coming and list allergies. Replies are saved in a database, so everyone sees the same list.

## Run it

```sh
npm install
npm run dev
```

Then open <http://localhost:8787/#invite=local-test>. No Cloudflare account is needed. Local replies are kept in `.wrangler/`.

## Set the details

The first `npm run dev` creates `.dev.vars`, which git ignores. Fill in the date, time, place and invite code there and restart. Anything left empty shows as "To be confirmed".

This repository is public. Keep the address, the invite code and guest details out of every committed file.

## How it works

- `public/` is the page: plain HTML, CSS and JavaScript.
- `src/index.js` is a Cloudflare Worker with the API.
- `migrations/` holds the D1 (SQLite) tables.
- Guests open a link ending in `#invite=CODE`. The API refuses requests without the right code. Everyone with the code can see all replies, including allergies.
- Each browser keeps a random id, so a guest can change their own reply from the same phone but not anyone else's. Two people replying need two browsers.

## Put it online

See [DEPLOY.md](DEPLOY.md). It covers the Cloudflare account, the real settings and the link to send.

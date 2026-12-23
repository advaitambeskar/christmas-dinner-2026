# Putting the app online

The app runs on Cloudflare Workers, and replies are saved in a Cloudflare D1 database. Both fit in the free plan.

## First time

You need Node 22.19 or newer and a [free Cloudflare account](https://dash.cloudflare.com/sign-up) with a confirmed email.

1. Get the code and sign in. The second command opens your browser.

   ```sh
   npm ci
   npx wrangler login
   ```

2. Copy the settings file, then fill in `.prod.vars`. Git ignores it, so the address and invite code stay on your computer.

   ```sh
   cp .prod.vars.example .prod.vars
   ```

   For `INVITE_CODE`, use the output of `openssl rand -hex 8`. Delete the lines you do not know yet.

3. Publish. Answer yes when asked to create the database and apply the migrations. A new account is also asked to pick a `workers.dev` subdomain, which becomes part of the public link.

   ```sh
   npm run deploy
   ```

4. Open `https://christmas-dinner-2026.<your-subdomain>.workers.dev/#invite=<INVITE_CODE>` on your phone, send a test reply and reload. That whole link is what you send to friends.

If the first deploy adds a `database_id` to `wrangler.jsonc`, you can commit it. It is not a secret.

## Later changes

- New code or new details: edit `.prod.vars` if needed, then run `npm run deploy` again. Replies are kept.
- Removing a detail: deleting its line does not remove it online. Run `npx wrangler secret delete EVENT_PLACE`.
- Removing a test reply: `npx wrangler d1 execute DB --remote --command "DELETE FROM rsvps WHERE name = 'Test'"`
- Backup: `npx wrangler d1 export DB --remote --output backup.sql`. It holds guest details, so do not commit it.
- Taking it offline: `npx wrangler delete`. The database stays until you run `npx wrangler d1 delete christmas-dinner`.

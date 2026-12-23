import { Room } from "./save-the-dinner/room.js";
import { Table } from "./table.js";
export { Room, Table };

// No vowels, so a code never spells a word, and no letters that look alike.
const LETTERS = "BCDFGHJKLMNPQRSTVWXZ";

function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  return Array.from(bytes, (b) => LETTERS[b % LETTERS.length]).join("");
}

/** The first argument each game's `create` takes. */
const GAMES = {
  mafia: { rooms: (env) => env.TABLES, setup: (code) => code },
  "save-the-dinner": { rooms: (env) => env.ROOMS, setup: (code, body) => body },
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const [, name, code] = url.pathname.match(/^\/(mafia|save-the-dinner)\/api\/games(?:\/([A-Z]{4}))?$/) ?? [];
    if (!name) return env.ASSETS.fetch(request);
    const { rooms, setup } = GAMES[name];

    if (code) {
      if (request.headers.get("Upgrade") !== "websocket") return new Response("Expected a WebSocket", { status: 426 });
      if (request.headers.get("Origin") !== url.origin) return new Response("Wrong origin", { status: 403 });
      return rooms(env).getByName(code).fetch(request);
    }

    if (request.method !== "POST") return env.ASSETS.fetch(request);
    const body = await request.json().catch(() => null);
    for (let attempt = 0; attempt < 5; attempt++) {
      const fresh = newCode();
      if (await rooms(env).getByName(fresh).create(setup(fresh, body))) return Response.json({ code: fresh });
    }
    return new Response("No free code", { status: 503 });
  },
};

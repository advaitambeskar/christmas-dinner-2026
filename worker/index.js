import { Table } from "./table.js";
export { Table };

// No vowels, so a code never spells a word, and no letters that look alike.
const LETTERS = "BCDFGHJKLMNPQRSTVWXZ";
const API = "/mafia/api/games";

function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  return Array.from(bytes, (b) => LETTERS[b % LETTERS.length]).join("");
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === API && request.method === "POST") {
      for (let attempt = 0; attempt < 5; attempt++) {
        const code = newCode();
        if (await env.TABLES.getByName(code).create(code)) return Response.json({ code });
      }
      return new Response("No free code", { status: 503 });
    }

    const [, code] = url.pathname.match(/^\/mafia\/api\/games\/([A-Z]{4})$/) ?? [];
    if (code) {
      if (request.headers.get("Upgrade") !== "websocket") return new Response("Expected a WebSocket", { status: 426 });
      if (request.headers.get("Origin") !== url.origin) return new Response("Wrong origin", { status: 403 });
      return env.TABLES.getByName(code).fetch(request);
    }

    return env.ASSETS.fetch(request);
  },
};

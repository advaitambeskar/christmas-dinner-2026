import { fail, json, text } from "./http.js";

const MAX_ITEM = 60;
const MAX_ITEMS = 100;

// A claim only counts while the person is coming. If they change their answer to no,
// their items open up again without anyone having to tidy the list.
const COMING = "SELECT guest_id FROM rsvps WHERE coming = 1";
const OPEN = `(claimed_by IS NULL OR claimed_by NOT IN (${COMING}))`;

export async function items(request, env, guestId, pathname) {
  const { method } = request;
  if (pathname === "/api/items") {
    if (method === "GET") return json(await list(env, guestId));
    if (method === "POST") return add(request, env, guestId);
  }
  const id = pathname.match(/^\/api\/items\/(\d{1,9})\/claim$/)?.[1];
  if (id && method === "PUT") return claim(env, guestId, Number(id));
  if (id && method === "DELETE") return release(env, guestId, Number(id));
  return fail(404, "Not found.");
}

async function list(env, guestId) {
  const coming = Boolean(await isComing(env, guestId));
  const { results } = await env.DB.prepare(
    `SELECT items.id, items.name, rsvps.name AS by, rsvps.guest_id = ? AS mine
     FROM items LEFT JOIN rsvps ON rsvps.guest_id = items.claimed_by AND rsvps.coming = 1
     ORDER BY items.id`,
  ).bind(guestId).all();
  return { coming, items: results.map((item) => ({ ...item, mine: item.mine === 1 })) };
}

async function add(request, env, guestId) {
  const body = await request.json().catch(() => null);
  const name = text(body?.name).normalize("NFC").replace(/\s+/g, " ");
  if (!name) return fail(400, "Please write what you are bringing.");
  if (name.length > MAX_ITEM) return fail(400, `Items can be up to ${MAX_ITEM} characters.`);
  if (!(await isComing(env, guestId))) return replyFirst();

  const { count } = await env.DB.prepare("SELECT COUNT(*) AS count FROM items").first();
  if (count >= MAX_ITEMS) return fail(409, "The list is full.");

  const { meta } = await env.DB.prepare(
    `INSERT INTO items (name, name_key, claimed_by, added_by) VALUES (?, ?, ?, ?)
     ON CONFLICT (name_key) DO NOTHING`,
  ).bind(name, name.toLowerCase(), guestId, guestId).run();
  if (!meta.changes) return fail(409, `${name} is already on the list.`);
  return json(await list(env, guestId));
}

async function claim(env, guestId, id) {
  if (!(await isComing(env, guestId))) return replyFirst();

  // The check and the claim are one statement, so of two people tapping at once only one gets it.
  const { meta } = await env.DB.prepare(
    `UPDATE items SET claimed_by = ? WHERE id = ? AND (claimed_by = ? OR ${OPEN})`,
  ).bind(guestId, id, guestId).run();
  if (!meta.changes) return fail(409, "Someone else just took that, or it is no longer on the list.");
  return json(await list(env, guestId));
}

async function release(env, guestId, id) {
  // Something you added yourself leaves the list. A starter item opens up for someone else.
  await env.DB.batch([
    env.DB.prepare("DELETE FROM items WHERE id = ? AND claimed_by = ? AND added_by = ?")
      .bind(id, guestId, guestId),
    env.DB.prepare("UPDATE items SET claimed_by = NULL WHERE id = ? AND claimed_by = ?")
      .bind(id, guestId),
  ]);
  return json(await list(env, guestId));
}

const isComing = (env, guestId) =>
  env.DB.prepare(`${COMING} AND guest_id = ?`).bind(guestId).first();
const replyFirst = () => fail(403, "First reply that you are coming, then pick what to bring.");

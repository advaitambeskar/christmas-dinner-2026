const MAX_NAME = 60;
const MAX_ALLERGIES = 300;

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith("/api/")) return env.ASSETS.fetch(request);

    // Everything behind /api/ is for invited guests only. No code set means nobody gets in.
    if (!env.INVITE_CODE) return fail(500, "The host still has to set INVITE_CODE.");
    if (request.headers.get("X-Invite-Code") !== encodeURIComponent(env.INVITE_CODE)) {
      return fail(401, "That invite code is not right.");
    }

    // A random id the guest's browser keeps, so a guest can change their own answer.
    // It is never sent to other guests.
    const guestId = request.headers.get("X-Guest-Id") ?? "";
    if (!/^[0-9a-f-]{36}$/.test(guestId)) return fail(400, "Missing guest id.");

    const route = `${request.method} ${pathname}`;
    if (route === "GET /api/party") return json(await party(env, guestId));
    if (route === "PUT /api/rsvp") return saveRsvp(request, env, guestId);
    return fail(404, "Not found.");
  },
};

async function party(env, guestId) {
  const { results } = await env.DB.prepare(
    `SELECT name, coming, allergies, guest_id = ? AS mine
     FROM rsvps ORDER BY coming DESC, name COLLATE NOCASE`,
  ).bind(guestId).all();

  return {
    event: {
      title: env.EVENT_TITLE || "Christmas dinner",
      date: env.EVENT_DATE || null,
      time: env.EVENT_TIME || null,
      place: env.EVENT_PLACE || null,
    },
    rsvps: results.map((r) => ({ ...r, coming: r.coming === 1, mine: r.mine === 1 })),
  };
}

async function saveRsvp(request, env, guestId) {
  const body = await request.json().catch(() => null);
  const name = text(body?.name);
  const allergies = text(body?.allergies);

  if (!name) return fail(400, "Please add your name.");
  if (name.length > MAX_NAME) return fail(400, `Names can be up to ${MAX_NAME} characters.`);
  if (typeof body.coming !== "boolean") return fail(400, "Please say if you are coming.");
  if (allergies.length > MAX_ALLERGIES) {
    return fail(400, `Allergies can be up to ${MAX_ALLERGIES} characters.`);
  }

  await env.DB.prepare(
    `INSERT INTO rsvps (guest_id, name, coming, allergies) VALUES (?, ?, ?, ?)
     ON CONFLICT (guest_id) DO UPDATE SET
       name = excluded.name, coming = excluded.coming,
       allergies = excluded.allergies, updated_at = CURRENT_TIMESTAMP`,
  ).bind(guestId, name, body.coming ? 1 : 0, allergies).run();

  return json(await party(env, guestId));
}

const text = (value) => (typeof value === "string" ? value.trim() : "");
const json = (data, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
const fail = (status, error) => json({ error }, status);

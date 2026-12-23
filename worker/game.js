// The rules of Humbug, with no networking. `act` changes a game, `viewFor` says what one player may see.

export const MIN_PLAYERS = 5;
export const MAX_PLAYERS = 16;
const TALK_MS = 5 * 60 * 1000;
const NO_ONE = "none";

/** An error whose message is shown to the player. */
export class RuleError extends Error {}

export function newGame(code) {
  return {
    code,
    phase: "lobby", // lobby, roles, night, day, vote, verdict, over
    round: 0,
    hostId: null,
    players: [], // { id, token, name, role, out, notes }
    picks: {}, // player id: { target, locked }
    claims: [], // { token, playerId }: people asking for their seat back on a new phone
    lastCoffee: null,
    talkEndsAt: null,
    news: null,
    history: [],
    winner: null,
  };
}

export function rolesFor(count) {
  const humbugs = count < 7 ? 1 : Math.round(count / 4);
  const roles = Array(humbugs).fill("humbug");
  roles.push("snoop");
  if (count >= 6) roles.push("coffee");
  while (roles.length < count) roles.push("guest");
  return roles;
}

const living = (game) => game.players.filter((p) => !p.out);
const find = (game, id) => game.players.find((p) => p.id === id);
const isQuiet = (game) => game.phase === "night" && game.round === 1;

function random(max) {
  return crypto.getRandomValues(new Uint32Array(1))[0] % max;
}

function shuffle(items) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = random(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/** The most-picked targets, or an empty list when nobody picked. */
function leaders(targets) {
  const counts = new Map();
  for (const target of targets) counts.set(target, (counts.get(target) ?? 0) + 1);
  const most = Math.max(0, ...counts.values());
  return [...counts.keys()].filter((target) => counts.get(target) === most);
}

/** Who this player may pick right now. */
function targetsFor(game, player) {
  if (player.out) return [];
  const others = living(game).filter((p) => p !== player);
  if (game.phase === "vote") return [...others.map((p) => p.id), NO_ONE];
  if (game.phase !== "night") return [];
  if (player.role === "humbug" && !isQuiet(game)) {
    return others.filter((p) => p.role !== "humbug").map((p) => p.id);
  }
  if (player.role === "coffee" && !isQuiet(game)) {
    return living(game).filter((p) => p.id !== game.lastCoffee).map((p) => p.id);
  }
  return others.map((p) => p.id);
}

function cleanName(name) {
  const clean = String(name ?? "").replace(/\s+/g, " ").trim().slice(0, 16).trim();
  if (!clean) throw new RuleError("Type your name first.");
  return clean;
}

export function join(game, token, name) {
  const clean = cleanName(name);
  const namesake = game.players.find((p) => p.name.toLowerCase() === clean.toLowerCase());
  if (game.phase !== "lobby") {
    if (!namesake) throw new RuleError("This game has started. Join the next one.");
    game.claims = game.claims.filter((c) => c.token !== token);
    game.claims.push({ token, playerId: namesake.id });
    return null;
  }
  if (namesake) throw new RuleError(`There is already a ${namesake.name}. Add an initial.`);
  if (game.players.length >= MAX_PLAYERS) throw new RuleError(`The table is full at ${MAX_PLAYERS}.`);
  const player = { id: crypto.randomUUID().slice(0, 8), token, name: clean, role: null, out: null, notes: [] };
  game.players.push(player);
  game.hostId ??= player.id;
  return player;
}

/** Apply one player's action. `hostOnline` lets someone else take over when the host has gone. */
export function act(game, playerId, action, { now, hostOnline }) {
  const player = find(game, playerId);
  if (!player) throw new RuleError("You are not in this game.");

  switch (action.type) {
    case "ready":
      if (game.phase !== "roles") return;
      game.picks[player.id] = { target: null, locked: true };
      return settle(game, now);
    case "pick": {
      if (game.phase !== "night" && game.phase !== "vote") return;
      // A tap can arrive just after the round moved on. Ignoring it beats counting it in the wrong round.
      if (action.phase !== game.phase || action.round !== game.round) return;
      if (!targetsFor(game, player).includes(action.target)) throw new RuleError("Pick someone else.");
      game.picks[player.id] = { target: action.target, locked: Boolean(action.locked) };
      return settle(game, now);
    }
    case "takeOver":
      if (hostOnline) throw new RuleError("The host is still here.");
      game.hostId = player.id;
      return;
    case "leave":
      if (game.phase === "lobby") removeFromLobby(game, player.id);
      return;
  }

  if (player.id !== game.hostId) throw new RuleError("Only the host can do that.");

  switch (action.type) {
    case "start":
      if (game.phase === "lobby") start(game);
      return;
    case "next":
      if (action.phase !== game.phase) return;
      return advance(game, now);
    case "remove": {
      const target = find(game, action.target);
      if (!target || target.out || game.phase === "over") return;
      if (game.phase === "lobby") return removeFromLobby(game, target.id);
      return removeMidGame(game, target, now);
    }
    case "answerClaim": {
      const claim = game.claims.find((c) => c.playerId === action.target);
      if (!claim) return;
      game.claims = game.claims.filter((c) => c.playerId !== action.target);
      if (action.allow) find(game, claim.playerId).token = claim.token;
      return;
    }
    case "again":
      if (game.phase !== "over") return;
      return backToLobby(game);
  }
}

function removeFromLobby(game, id) {
  game.players = game.players.filter((p) => p.id !== id);
  if (game.hostId === id) game.hostId = game.players[0]?.id ?? null;
}

function start(game) {
  if (game.players.length < MIN_PLAYERS) throw new RuleError(`You need at least ${MIN_PLAYERS} people.`);
  const roles = shuffle(rolesFor(game.players.length));
  game.players.forEach((p, i) => Object.assign(p, { role: roles[i], out: null, notes: [] }));
  Object.assign(game, { phase: "roles", round: 1, picks: {} });
}

function backToLobby(game) {
  const { code, hostId, players } = game;
  Object.assign(game, newGame(code), {
    hostId,
    players: players.filter((p) => p.out !== "left").map((p) => ({ ...p, role: null, out: null, notes: [] })),
  });
  if (!find(game, hostId)) game.hostId = game.players[0]?.id ?? null;
}

function removeMidGame(game, target, now) {
  target.out = "left";
  delete game.picks[target.id];
  for (const [id, pick] of Object.entries(game.picks)) {
    if (pick.target === target.id) delete game.picks[id];
  }
  game.history.push({ kind: "left", name: target.name, role: target.role, round: game.round });
  if (checkWinner(game)) return;
  settle(game, now);
}

/** Move on by itself once everyone still in has locked their choice. */
function settle(game, now) {
  if (!["roles", "night", "vote"].includes(game.phase)) return;
  if (living(game).every((p) => game.picks[p.id]?.locked)) advance(game, now);
}

function advance(game, now) {
  if (game.phase === "roles") {
    game.phase = "night";
  } else if (game.phase === "night") {
    endNight(game, now);
  } else if (game.phase === "day") {
    game.phase = "vote";
    game.talkEndsAt = null;
  } else if (game.phase === "vote") {
    endVote(game);
  } else if (game.phase === "verdict") {
    game.phase = "night";
    game.round += 1;
    game.news = null;
  } else {
    return;
  }
  game.picks = {};
}

function endNight(game, now) {
  const quiet = isQuiet(game);
  const alive = living(game);
  const picksBy = (test) => alive.filter(test).map((p) => game.picks[p.id]?.target).filter(Boolean);

  const snoop = alive.find((p) => p.role === "snoop");
  const checked = snoop && find(game, game.picks[snoop.id]?.target);
  if (checked) {
    snoop.notes.push({ round: game.round, id: checked.id, name: checked.name, humbug: checked.role === "humbug" });
  }

  let fell = null;
  let saved = false;
  if (!quiet) {
    const coffee = alive.find((p) => p.role === "coffee");
    const kept = coffee ? (game.picks[coffee.id]?.target ?? null) : null;
    game.lastCoffee = kept;
    const wanted = leaders(picksBy((p) => p.role === "humbug"));
    const target = wanted.length ? find(game, wanted[random(wanted.length)]) : null;
    saved = Boolean(target) && target.id === kept;
    if (target && !saved) {
      target.out = "coma";
      fell = target;
    }
  }

  const whispers = leaders(picksBy((p) => p.role === "guest" || (quiet && p.role !== "snoop")));
  game.news = {
    quiet,
    saved,
    fell: fell && { id: fell.id, name: fell.name, role: fell.role },
    whispers: whispers.length <= 2 ? whispers.map((id) => find(game, id).name) : [],
  };
  if (!quiet) game.history.push({ kind: "night", round: game.round, saved, name: fell?.name, role: fell?.role });
  if (checkWinner(game)) return;
  game.phase = "day";
  game.talkEndsAt = now + TALK_MS;
}

function endVote(game) {
  const votes = living(game).map((p) => ({ from: p.name, target: game.picks[p.id]?.target ?? null }));
  const top = leaders(votes.map((v) => v.target).filter(Boolean));
  const sent = top.length === 1 && top[0] !== NO_ONE ? find(game, top[0]) : null;
  if (sent) sent.out = "washing";
  game.news = {
    sent: sent && { id: sent.id, name: sent.name, role: sent.role },
    tie: top.length > 1,
    votes: votes.map((v) => ({ from: v.from, to: find(game, v.target)?.name ?? null })),
  };
  game.history.push({ kind: "vote", round: game.round, name: sent?.name, role: sent?.role });
  if (checkWinner(game)) return;
  game.phase = "verdict";
}

function checkWinner(game) {
  const alive = living(game);
  const humbugs = alive.filter((p) => p.role === "humbug").length;
  if (humbugs === 0) game.winner = "guests";
  else if (humbugs >= alive.length - humbugs) game.winner = "humbugs";
  else return false;
  Object.assign(game, { phase: "over", picks: {}, talkEndsAt: null });
  return true;
}

/** Everything one player's phone is allowed to know. Secrets must be left out here, not hidden on the page. */
export function viewFor(game, playerId, { now, online }) {
  const me = find(game, playerId);
  const seesAll = game.phase === "over" || Boolean(me.out);
  const knowsRole = (p) =>
    seesAll || p === me || Boolean(p.out) || (me.role === "humbug" && p.role === "humbug");
  const seesPick = (p) =>
    game.phase === "night" && !p.out && (Boolean(me.out) || (me.role === "humbug" && p.role === "humbug" && !isQuiet(game)));
  const collecting = ["roles", "night", "vote"].includes(game.phase);
  const isHost = me.id === game.hostId;

  return {
    code: game.code,
    phase: game.phase,
    round: game.round,
    quiet: isQuiet(game),
    winner: game.winner,
    news: game.news,
    talkLeft: game.talkEndsAt && Math.max(0, game.talkEndsAt - now),
    isHost,
    host: find(game, game.hostId)?.name,
    hostOnline: online.has(game.hostId),
    minPlayers: MIN_PLAYERS,
    me: {
      id: me.id,
      name: me.name,
      role: me.role,
      out: me.out,
      notes: me.notes,
      pick: game.picks[me.id] ?? null,
      targets: targetsFor(game, me),
    },
    players: game.players.map((p) => ({
      id: p.id,
      name: p.name,
      out: p.out,
      online: online.has(p.id),
      role: knowsRole(p) ? p.role : null,
      pick: seesPick(p) ? (game.picks[p.id]?.target ?? null) : null,
    })),
    waitingFor: collecting ? living(game).filter((p) => !game.picks[p.id]?.locked).map((p) => p.name) : [],
    claims: isHost ? game.claims.map((c) => ({ id: c.playerId, name: find(game, c.playerId).name })) : [],
    history: game.phase === "over" ? game.history : [],
  };
}

// The rules of Dead by Dessert, with no networking. `act` changes a game, `viewFor` says what one player may see.

import { CURSES, DEATHS } from "./flavour.js";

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
    players: [], // { id, token, name, lastWords, role, out, notes }
    picks: {}, // player id: { target, locked }
    haunts: {}, // dead player id: the living player they want to haunt
    used: {}, // jokes this table has already heard
    claims: [], // { token, playerId }: people asking for their seat back on a new phone
    lastPatient: null,
    talkEndsAt: null,
    news: null,
    history: [],
    winner: null,
  };
}

export function rolesFor(count) {
  const killers = count < 7 ? 1 : Math.round(count / 4);
  const roles = Array(killers).fill("killer");
  roles.push("detective");
  if (count >= 6) roles.push("doctor");
  if (count >= 9) roles.push("martyr");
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

/** A random line this table has not heard yet. */
function draw(game, name, lines) {
  let left = lines.filter((line) => !game.used[name]?.includes(line));
  if (!left.length) {
    game.used[name] = [];
    left = lines;
  }
  const line = left[random(left.length)];
  game.used[name] = [...(game.used[name] ?? []), line];
  return line;
}

/** The most-picked targets, or an empty list when nobody picked. */
function leaders(targets) {
  const counts = new Map();
  for (const target of targets) counts.set(target, (counts.get(target) ?? 0) + 1);
  const most = Math.max(0, ...counts.values());
  return [...counts.keys()].filter((target) => counts.get(target) === most);
}

const canHaunt = (game, player) => ["killed", "buried"].includes(player.out) && game.phase !== "over";

/** Who this player may pick right now. */
function targetsFor(game, player) {
  if (player.out) return [];
  const others = living(game).filter((p) => p !== player);
  if (game.phase === "vote") return [...others.map((p) => p.id), NO_ONE];
  if (game.phase !== "night") return [];
  if (player.role === "killer" && !isQuiet(game)) {
    return others.filter((p) => p.role !== "killer").map((p) => p.id);
  }
  if (player.role === "doctor" && !isQuiet(game)) {
    return living(game).filter((p) => p.id !== game.lastPatient).map((p) => p.id);
  }
  return others.map((p) => p.id);
}

const tidy = (text, length) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, length).trim();

function cleanName(name) {
  const clean = tidy(name, 16);
  if (!clean) throw new RuleError("Type your name first.");
  return clean;
}

export function join(game, token, name, lastWords) {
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
  const player = { id: crypto.randomUUID().slice(0, 8), token, name: clean, lastWords: tidy(lastWords, 60), role: null, out: null, notes: [] };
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
    case "haunt": {
      if (!canHaunt(game, player)) return;
      const target = find(game, action.target);
      if (target && !target.out) game.haunts[player.id] = target.id;
      return;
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
  const { code, hostId, players, used } = game;
  Object.assign(game, newGame(code), {
    hostId,
    used,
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

const obituary = ({ id, name, role, lastWords }) => ({ id, name, role, lastWords });

function endNight(game, now) {
  const quiet = isQuiet(game);
  const alive = living(game);
  const picksBy = (test) => alive.filter(test).map((p) => game.picks[p.id]?.target).filter(Boolean);

  const detective = alive.find((p) => p.role === "detective");
  const checked = detective && find(game, game.picks[detective.id]?.target);
  if (checked) {
    detective.notes.push({ round: game.round, id: checked.id, name: checked.name, killer: checked.role === "killer" });
  }

  let fell = null;
  let saved = false;
  if (!quiet) {
    const doctor = alive.find((p) => p.role === "doctor");
    const kept = doctor ? (game.picks[doctor.id]?.target ?? null) : null;
    game.lastPatient = kept;
    const wanted = leaders(picksBy((p) => p.role === "killer"));
    const target = wanted.length ? find(game, wanted[random(wanted.length)]) : null;
    saved = Boolean(target) && target.id === kept;
    if (target && !saved) {
      target.out = "killed";
      fell = target;
    }
  }

  // The dead's favourite is haunted for the day. Anyone killed overnight has escaped it.
  const haunted = leaders(Object.values(game.haunts).filter((id) => !find(game, id).out));
  game.haunts = {};

  const whispers = leaders(picksBy((p) => ["guest", "martyr"].includes(p.role) || (quiet && p.role !== "detective")));
  game.news = {
    quiet,
    saved,
    fell: fell && { ...obituary(fell), how: draw(game, "deaths", DEATHS) },
    haunted: haunted.length
      ? { name: find(game, haunted[random(haunted.length)]).name, curse: draw(game, "curses", CURSES) }
      : null,
    whispers: whispers.length <= 2 ? whispers.map((id) => find(game, id).name) : [],
  };
  if (!quiet) game.history.push({ kind: "night", round: game.round, saved, name: fell?.name, role: fell?.role, how: game.news.fell?.how });
  if (checkWinner(game)) return;
  game.phase = "day";
  game.talkEndsAt = now + TALK_MS;
}

function endVote(game) {
  const votes = living(game).map((p) => ({ from: p.name, target: game.picks[p.id]?.target ?? null }));
  const top = leaders(votes.map((v) => v.target).filter(Boolean));
  const sent = top.length === 1 && top[0] !== NO_ONE ? find(game, top[0]) : null;
  if (sent) sent.out = "buried";
  game.news = {
    sent: sent && obituary(sent),
    tie: top.length > 1,
    votes: votes.map((v) => ({ from: v.from, to: find(game, v.target)?.name ?? null })),
  };
  game.history.push({ kind: "vote", round: game.round, name: sent?.name, role: sent?.role });
  if (checkWinner(game)) return;
  game.phase = "verdict";
}

function checkWinner(game) {
  const alive = living(game);
  const killers = alive.filter((p) => p.role === "killer").length;
  if (killers === 0) game.winner = "guests";
  else if (killers >= alive.length - killers) game.winner = "killers";
  else return false;
  Object.assign(game, { phase: "over", picks: {}, talkEndsAt: null });
  return true;
}

/** Everything one player's phone is allowed to know. Secrets must be left out here, not hidden on the page. */
export function viewFor(game, playerId, { now, online }) {
  const me = find(game, playerId);
  const seesAll = game.phase === "over" || Boolean(me.out);
  const knowsRole = (p) =>
    seesAll || p === me || Boolean(p.out) || (me.role === "killer" && p.role === "killer");
  const seesPick = (p) =>
    game.phase === "night" && !p.out && (Boolean(me.out) || (me.role === "killer" && p.role === "killer" && !isQuiet(game)));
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
      canHaunt: canHaunt(game, me),
      haunt: game.haunts[me.id] ?? null,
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

// Run with: node --test worker/game.test.js
import assert from "node:assert/strict";
import { test } from "node:test";
import { act, join, MAX_PLAYERS, MIN_PLAYERS, newGame, rolesFor, viewFor } from "./game.js";

const context = { now: 0, hostOnline: true };
const everyoneOnline = (game) => ({ now: 0, online: new Set(game.players.map((p) => p.id)) });

function table(count) {
  const game = newGame("TEST");
  for (let i = 0; i < count; i++) join(game, `token-${i}`, `Player ${i}`);
  return game;
}

function deal(count) {
  const game = table(count);
  host(game, { type: "start" });
  for (const p of game.players) act(game, p.id, { type: "ready" }, context);
  return game;
}

const host = (game, action) => act(game, game.hostId, action, context);
const living = (game) => game.players.filter((p) => !p.out);
const withRole = (game, role) => living(game).filter((p) => p.role === role);

/** Everyone still in locks the target that `choose` returns, or their first option. */
function everyonePicks(game, choose = () => undefined) {
  const { phase, round } = game;
  for (const p of living(game)) {
    const { targets } = viewFor(game, p.id, everyoneOnline(game)).me;
    const target = choose(p) ?? targets[0];
    act(game, p.id, { type: "pick", target, locked: true, phase, round }, context);
  }
}

/** From the first night to the morning after a night where the Killers may strike. */
function reachSecondNight(game) {
  everyonePicks(game);
  host(game, { type: "next", phase: "day" });
  everyonePicks(game, () => "none");
  host(game, { type: "next", phase: "verdict" });
}

test("every table size starts with fewer Killers than others", () => {
  for (let count = MIN_PLAYERS; count <= MAX_PLAYERS; count++) {
    const roles = rolesFor(count);
    const killers = roles.filter((r) => r === "killer").length;
    assert.equal(roles.length, count);
    assert.ok(killers >= 1 && killers < count / 2);
  }
  assert.equal(rolesFor(12).filter((r) => r === "killer").length, 3);
});

test("nobody falls on the first night", () => {
  const game = deal(12);
  everyonePicks(game);
  assert.equal(game.phase, "day");
  assert.equal(living(game).length, 12);
});

test("the Killers' pick falls, unless the Doctor picks them too", () => {
  for (const saved of [false, true]) {
    const game = deal(12);
    reachSecondNight(game);
    const [victim, other] = withRole(game, "guest");
    everyonePicks(game, (p) => ({ killer: victim.id, doctor: saved ? victim.id : other.id })[p.role]);
    assert.equal(victim.out, saved ? null : "killed");
    assert.equal(game.news.saved, saved);
  }
});

test("the Detective alone learns the answer", () => {
  const game = deal(12);
  const [killer] = withRole(game, "killer");
  const [detective] = withRole(game, "detective");
  everyonePicks(game, (p) => (p === detective ? killer.id : undefined));
  assert.equal(detective.notes[0].killer, true);
  for (const p of game.players.filter((p) => p !== detective)) {
    assert.deepEqual(viewFor(game, p.id, everyoneOnline(game)).me.notes, []);
  }
});

test("a player's view gives away no roles, picks or tokens", () => {
  const game = deal(12);
  reachSecondNight(game);
  const [killer] = withRole(game, "killer");
  const [guest, victim] = withRole(game, "guest");
  act(game, killer.id, { type: "pick", target: victim.id, locked: false, phase: "night", round: 2 }, context);

  const seen = viewFor(game, guest.id, everyoneOnline(game));
  assert.deepEqual(seen.players.filter((p) => p.role).map((p) => p.id), [guest.id]);
  assert.ok(seen.players.every((p) => p.pick === null));
  assert.ok(!JSON.stringify(seen).includes("token-"));

  const partner = viewFor(game, withRole(game, "killer")[1].id, everyoneOnline(game));
  assert.equal(partner.players.filter((p) => p.role === "killer").length, 3);
  assert.equal(partner.players.find((p) => p.id === killer.id).pick, victim.id);
});

test("a tied vote sends no one", () => {
  const game = deal(12);
  everyonePicks(game);
  host(game, { type: "next", phase: "day" });
  const [a, b] = game.players;
  everyonePicks(game, (p) => (p === b || (p !== a && game.players.indexOf(p) % 2) ? a.id : b.id));
  assert.equal(game.phase, "verdict");
  assert.equal(game.news.tie, true);
  assert.equal(living(game).length, 12);
});

test("guests win when the last Killer goes, Killers win at half", () => {
  for (const [role, winner] of [["killer", "guests"], ["guest", "killers"]]) {
    const game = deal(12);
    for (const p of withRole(game, role)) {
      if (game.phase !== "over") host(game, { type: "remove", target: p.id });
    }
    assert.equal(game.winner, winner);
  }
});

test("a round finishes when the only person left to choose goes home", () => {
  const game = deal(12);
  const guest = withRole(game, "guest").find((p) => p.id !== game.hostId);
  for (const p of living(game).filter((p) => p !== guest)) {
    const target = living(game).find((o) => o !== p && o !== guest).id;
    act(game, p.id, { type: "pick", target, locked: true, phase: "night", round: 1 }, context);
  }
  assert.equal(game.phase, "night");
  host(game, { type: "remove", target: guest.id });
  assert.equal(game.phase, "day");
});

test("the Martyr is buried, and the game goes on", () => {
  const game = deal(12);
  everyonePicks(game);
  host(game, { type: "next", phase: "day" });
  const [martyr] = withRole(game, "martyr");
  everyonePicks(game, (p) => (p === martyr ? "none" : martyr.id));
  assert.equal(martyr.out, "buried");
  assert.equal(game.news.sent.role, "martyr");
  assert.equal(game.phase, "verdict");
});

test("the dead haunt someone still alive, and the living can't haunt", () => {
  const game = deal(12);
  reachSecondNight(game);
  const [ghost, victim, haunted] = withRole(game, "guest");
  ghost.out = "killed";
  act(game, haunted.id, { type: "haunt", target: ghost.id }, context);
  assert.deepEqual(game.haunts, {});
  act(game, ghost.id, { type: "haunt", target: haunted.id }, context);
  everyonePicks(game, (p) => ({ killer: victim.id, doctor: haunted.id })[p.role]);
  assert.equal(game.news.haunted.name, haunted.name);
  assert.ok(game.news.haunted.curse);
  assert.deepEqual(game.haunts, {});
});

test("nobody is haunted once the haunted person is killed", () => {
  const game = deal(12);
  reachSecondNight(game);
  const [ghost, victim, other] = withRole(game, "guest");
  ghost.out = "killed";
  act(game, ghost.id, { type: "haunt", target: victim.id }, context);
  everyonePicks(game, (p) => ({ killer: victim.id, doctor: other.id })[p.role]);
  assert.equal(game.news.fell.id, victim.id);
  assert.equal(game.news.haunted, null);
});

test("late taps from an earlier phase are ignored", () => {
  const game = deal(12);
  const [p, other] = game.players;
  act(game, p.id, { type: "pick", target: other.id, locked: true, phase: "vote", round: 1 }, context);
  assert.deepEqual(game.picks, {});
});

test("a new phone gets a seat back only when the host allows it", () => {
  const game = deal(6);
  const player = game.players[2];
  join(game, "new-phone", "player 2");
  assert.equal(player.token, "token-2");
  host(game, { type: "answerClaim", target: player.id, allow: true });
  assert.equal(player.token, "new-phone");
});

test("only the host runs the game, until their phone is gone", () => {
  const game = table(6);
  const other = game.players[1].id;
  assert.throws(() => act(game, other, { type: "start" }, context), /Only the host/);
  assert.throws(() => act(game, other, { type: "takeOver" }, context), /still here/);
  act(game, other, { type: "takeOver" }, { now: 0, hostOnline: false });
  assert.equal(game.hostId, other);
});

test("playing again keeps the people and clears the secrets", () => {
  const game = deal(6);
  for (const p of withRole(game, "killer")) host(game, { type: "remove", target: p.id });
  host(game, { type: "again" });
  assert.equal(game.phase, "lobby");
  assert.equal(game.players.length, 5);
  assert.ok(game.players.every((p) => p.role === null && !p.out));
});

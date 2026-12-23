// Run with: node --test worker/save-the-dinner/rules.test.js
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { act, DISHES, net, newGame, parse, viewOf } from "../../docs/save-the-dinner/rules.js";

const deck = (n) => parse(Array.from({ length: n }, (_, i) => `Word${i}: a, b, c`).join("\n")).cards;

function play(settings, cards = deck(500)) {
  const game = newGame(settings);
  let now = 0;
  const tap = (type, more) => act(game, { type, turn: game.turn, n: game.log.length, ...more }, { now, cards, by: "phone" });
  tap("start");
  return { game, tap, wait: (ms) => { now += ms; } };
}

test("every line of words.txt makes a card", async () => {
  const text = await readFile(new URL("../../docs/save-the-dinner/words.txt", import.meta.url), "utf8");
  const { cards, bad } = parse(text);
  assert.deepEqual(bad, []);
  assert.ok(cards.length > 2000);
});

test("lines that can't be used are reported, not dropped in silence", () => {
  const { cards, bad } = parse("# A\nSnow: cold\nbroken\nsnow: again\n: x\nMission: Impossible: spy");
  assert.deepEqual(cards.map((c) => c.word), ["Snow", "Mission: Impossible"]);
  assert.equal(bad.length, 3);
});

test("no word comes back until all have been used, even in the next game", () => {
  const { game, tap, wait } = play({ turns: 3, secs: 45 }, deck(60));
  const seen = [];
  while (seen.length < 60) {
    if (game.phase === "end") { tap("again"); tap("start"); }
    tap("light");
    for (let i = 0; i < 4 && seen.length < 60; i++) { seen.push(game.card.word); if (i < 3) tap("answer", { r: "skip" }); }
    wait(45000); tap("time"); tap("next");
  }
  assert.equal(new Set(seen).size, 60);
});

test("points: a right guess adds, a forbidden word takes away, a fix changes both", () => {
  const { game, tap, wait } = play({ secs: 60 });
  tap("light");
  for (const r of ["got", "got", "buzz", "skip"]) tap("answer", { r });
  wait(60000); tap("time");
  assert.equal(net(game), 1);
  tap("fix", { i: 2, r: "got" });
  tap("next");
  assert.deepEqual(game.scores, [3, 0]);
});

test("late and doubled taps do nothing", () => {
  const { game, tap } = play();
  tap("light");
  tap("answer", { r: "got" });
  tap("answer", { r: "buzz", n: 0 }); // about the card that has just gone
  assert.equal(net(game), 1);
  tap("time"); // too early
  assert.equal(game.phase, "play");
  tap("pause");
  tap("answer", { r: "got" });
  assert.equal(game.log.length, 1);
});

test("a pause stops the clock", () => {
  const { game, tap, wait } = play({ secs: 60 });
  tap("light"); wait(20000); tap("pause"); wait(500000); tap("resume"); wait(39000); tap("time");
  assert.equal(game.phase, "play");
  wait(1000); tap("time");
  assert.equal(game.phase, "review");
});

test("one table saves a dish as soon as it has enough words", () => {
  const { game, tap } = play({ mode: "table", target: 4 });
  for (let d = 0; d < DISHES.length; d++) {
    tap("light");
    for (let i = 0; i < 4; i++) tap("answer", { r: "got" });
    assert.equal(game.phase, "review");
    tap("next");
  }
  assert.equal(game.phase, "end");
  assert.ok(game.saved.every(Boolean));
});

test("a guesser's view does not hold the word", () => {
  const { game, tap } = play();
  tap("light"); tap("answer", { r: "skip" });
  const view = JSON.stringify(viewOf(game, { now: 0, seesCard: false }));
  assert.ok(!/Word\d/.test(view));
  assert.ok(viewOf(game, { now: 0 }).card);
});

test("settings from another phone are checked", () => {
  const { set } = newGame({ count: 99, secs: "60", mode: "x", names: [1, "A".repeat(50)], off: "no" });
  assert.deepEqual([set.count, set.secs, set.mode, set.names[0], set.names[1].length, set.off], [2, 60, "teams", "Holly", 18, []]);
});

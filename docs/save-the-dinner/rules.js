// The rules of Save the Dinner, with no page and no networking.
// The page uses them for a game on one phone, and worker/save-the-dinner/ for a game on several.

export const NAMES = ['Holly', 'Ivy', 'Mistletoe', 'Robin'];
// The dishes on the menu. One table plays one turn for each.
export const DISHES = ['Bruschetta', 'Roast chicken', 'Brussels sprouts', 'Mashed potatoes', 'Arroz con espinacas', 'Gravy', 'Cranberry sauce', 'Dessert', 'Wine'];
export const POINTS = { got: 1, skip: 0, buzz: -1 };

const CHOICES = { mode: ['teams', 'table'], count: [2, 3, 4], turns: [3, 4, 6, 8], target: [4, 5, 7], secs: [45, 60, 90] };
const DEFAULTS = { mode: 'teams', count: 2, turns: 6, target: 5, secs: 60 };

/** Turn words.txt into cards, noting any line that can't be used. */
export function parse(text) {
  const cards = [], bad = [], seen = new Set();
  let cat = 'Words';
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith('//')) return;
    if (line.startsWith('#')) { cat = line.replace(/^#+\s*/, '') || 'Words'; return; }
    // The last colon, because a word can hold one: "Mission: Impossible: spy, message"
    const at = line.lastIndexOf(':');
    const word = line.slice(0, at).trim();
    const no = line.slice(at + 1).split(',').map(s => s.trim()).filter(Boolean);
    if (at < 1 || !word || !no.length) return bad.push(`Line ${i + 1}: ${line}`);
    if (seen.has(word.toLowerCase())) return bad.push(`Line ${i + 1} repeats a word: ${word}`);
    seen.add(word.toLowerCase());
    cards.push({ word, no, cat });
  });
  return { cards, bad, cats: [...new Set(cards.map(c => c.cat))] };
}

/** Settings with every value checked, since they can come from another phone. */
export function cleanSet(raw) {
  const set = {};
  for (const key in CHOICES) set[key] = CHOICES[key].includes(raw?.[key]) ? raw[key] : DEFAULTS[key];
  set.names = NAMES.map((n, i) => typeof raw?.names?.[i] === 'string' ? raw.names[i].slice(0, 18) : n);
  set.off = Array.isArray(raw?.off) ? raw.off.filter(s => typeof s === 'string').slice(0, 40).map(s => s.slice(0, 60)) : [];
  return set;
}

export const newGame = set => ({
  set: cleanSet(set), phase: 'lobby', // lobby, ready, play, review, end
  used: [], scores: [], saved: [], turn: 0, log: [], card: null, giver: null, endsAt: 0, left: 0, paused: false,
});

export const pool = (set, cards) => cards.filter(c => !set.off.includes(c.cat));
export const coop = g => g.set.mode === 'table';
export const teamOf = g => coop(g) ? 0 : g.turn % g.set.count;
export const lastTurn = g => coop(g) ? DISHES.length : g.set.count * g.set.turns;
export const net = g => g.log.reduce((n, l) => n + POINTS[l.r], 0);

function draw(g, cards) {
  const all = pool(g.set, cards), used = new Set(g.used);
  let left = all.filter(c => !used.has(c.word));
  if (!left.length) {
    const back = new Set(all.map(c => c.word));
    g.used = g.used.filter(w => !back.has(w));
    left = all;
  }
  g.card = left[crypto.getRandomValues(new Uint32Array(1))[0] % left.length];
  g.used.push(g.card.word);
}

function endTurn(g) { Object.assign(g, { phase: 'review', card: null, paused: false }); }

/**
 * Apply one tap. Taps say which turn or card they are for, so a late or doubled one from another phone does nothing.
 * `by` is the phone that tapped.
 */
export function act(g, a, { now, cards, by = null }) {
  const playing = g.phase === 'play' && a.turn === g.turn;
  switch (a.type) {
    case 'settings':
      if (g.phase === 'lobby') g.set = cleanSet(a.set);
      return;
    case 'start':
      if (g.phase !== 'lobby' || !pool(g.set, cards).length) return;
      g.set.names = g.set.names.map((n, i) => n.trim() || NAMES[i]);
      Object.assign(g, { phase: 'ready', scores: Array(g.set.count).fill(0), saved: [], turn: 0, log: [] });
      return;
    case 'light':
      if (g.phase !== 'ready' || a.turn !== g.turn) return;
      draw(g, cards);
      Object.assign(g, { phase: 'play', log: [], giver: by, paused: false, endsAt: now + g.set.secs * 1000 });
      return;
    case 'answer':
      if (!playing || g.paused || a.n !== g.log.length || !Object.hasOwn(POINTS, a.r)) return;
      g.log.push({ word: g.card.word, r: a.r });
      if (coop(g) && net(g) >= g.set.target) endTurn(g); else draw(g, cards);
      return;
    case 'time':
      // Phones' clocks can be a touch ahead.
      if (!playing || g.paused || now < g.endsAt - 300) return;
      g.log.push({ word: g.card.word, r: 'skip' });
      endTurn(g);
      return;
    case 'pause':
      if (playing && !g.paused) Object.assign(g, { paused: true, left: Math.max(1000, g.endsAt - now) });
      return;
    case 'resume':
      if (playing && g.paused) Object.assign(g, { paused: false, endsAt: now + g.left });
      return;
    case 'fix':
      if (g.phase === 'review' && a.turn === g.turn && g.log[a.i] && Object.hasOwn(POINTS, a.r)) g.log[a.i].r = a.r;
      return;
    case 'next':
      if (g.phase !== 'review' || a.turn !== g.turn) return;
      if (coop(g)) g.saved.push(net(g) >= g.set.target);
      else g.scores[teamOf(g)] += net(g);
      g.log = [];
      g.turn++;
      g.phase = g.turn >= lastTurn(g) ? 'end' : 'ready';
      return;
    case 'quit':
      if (g.phase === 'ready' && a.turn === g.turn) g.phase = g.turn ? 'end' : 'lobby';
      return;
    case 'again':
      if (g.phase === 'end') Object.assign(g, { phase: 'lobby', turn: 0, scores: [], saved: [] });
      return;
    case 'reset':
      g.used = [];
  }
}

/** What a phone may show. Without `seesCard`, the word is left out, not hidden on the page. */
export function viewOf(g, { now, seesCard = true }) {
  const { used, card, giver, endsAt, log, ...open } = g;
  return {
    ...open,
    used: used.length,
    net: net(g),
    n: log.length,
    last: log.at(-1)?.r ?? null,
    log: g.phase === 'review' ? log : [],
    card: g.phase === 'play' && !g.paused && seesCard ? card : null,
    left: g.phase !== 'play' ? 0 : g.paused ? g.left : Math.max(0, endsAt - now),
  };
}

import { act, coop, DISHES, lastTurn, NAMES, newGame, parse, pool, teamOf, viewOf } from './rules.js';

const EDIT = 'https://github.com/advaitambeskar/christmas-dinner-2026/edit/main/docs/save-the-dinner/words.txt';
const API = '/save-the-dinner/api/games';
const PING_MS = 10000;
const LABEL = { got: 'Got it +1', skip: 'Skipped 0', buzz: 'Forbidden −1' };
const AFTER = { got: 'skip', skip: 'buzz', buzz: 'got' };

const app = document.getElementById('app');
const ribbon = document.querySelector('.ribbon');
const $ = s => app.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const nice = s => esc(s.replace(/'/g, '’'));
const num = n => n.toLocaleString('en-GB');
const plural = (n, one) => `${n} ${one}${Math.abs(n) === 1 ? '' : 's'}`;

const read = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
};
const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch {} };

// ---- State ----
let words = { cards: [], cats: [], bad: [] };
// A game on this phone alone. It is saved after every tap, so a refresh loses nothing.
const local = { ...newGame(), ...read('std-local', {}) };
let phones = read('std-phones', 'one'); // the choice on the start screen: one or many
// A game on several phones. The server holds it and sends each phone what it may see.
let code = new URLSearchParams(location.search).get('g')?.toUpperCase().match(/^[A-Z]{4}$/)?.[0] ?? null;
let table = null, socket = null, offline = false, retry = 0;
const token = read('std-token', null) ?? crypto.randomUUID();
write('std-token', token);
ribbon.hidden = !!code;

let v; // what this phone shows
let draft = local.set; // the settings on the start screen
let page = null; // 'list' or 'settings', laid over the game
let notice = '';

// ---- Taps ----
function tap(action) {
  if (code) return send(action);
  act(local, action, { now: Date.now(), cards: words.cards });
  write('std-local', local);
  update();
}

// ---- Several phones ----
function connect() {
  if (!code || (socket && socket.readyState <= WebSocket.OPEN)) return;
  const current = new WebSocket(`${location.origin.replace(/^http/, 'ws')}${API}/${code}`);
  socket = current;
  current.heard = Date.now();
  current.onopen = () => {
    retry = 0;
    setOffline(false);
    current.send(JSON.stringify({ type: 'hello', token }));
    current.send('ping');
  };
  current.onmessage = ({ data }) => {
    current.heard = Date.now();
    if (data === 'pong') return;
    table = JSON.parse(data);
    update();
  };
  current.onclose = ({ code: reason, reason: text }) => {
    if (socket !== current) return;
    socket = null;
    if (reason === 4004 || reason === 4008) return leave(text);
    setOffline(true);
    setTimeout(connect, Math.min(8000, 500 * 2 ** retry++));
  };
}
/** Drop a connection that has gone quiet and start again at once. */
function reconnect() {
  const old = socket;
  socket = null;
  old?.close();
  retry = 0;
  setOffline(true);
  connect();
}
function setOffline(is) {
  offline = is;
  document.getElementById('offline').hidden = !is;
}
function send(message) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  else setOffline(true);
}
setInterval(() => {
  if (socket?.readyState !== WebSocket.OPEN) return;
  if (Date.now() - socket.heard > PING_MS * 2.5) reconnect(); else socket.send('ping');
}, PING_MS);

async function openTable() {
  try {
    const answer = await fetch(API, { method: 'POST', body: JSON.stringify(draft) });
    if (!answer.ok) throw answer.status;
    enter((await answer.json()).code);
  } catch {
    notice = 'The table didn’t open. Check your connection, or play on one phone.';
    show();
  }
}
function enter(next) {
  code = next;
  table = v = null;
  page = null;
  notice = '';
  history.replaceState(null, '', `?g=${code}`);
  connect();
  show();
}
function leave(why = '') {
  const old = socket;
  code = table = v = socket = null;
  old?.close();
  setOffline(false);
  history.replaceState(null, '', location.pathname);
  notice = why;
  page = null;
  draft = local.set;
  update();
}
const link = () => `${location.origin}${location.pathname}?g=${code}`;
let qr = {};
/** The square code for the link. Drawn once, and left out if it can't load. */
function paintQr() {
  const box = $('.qr');
  if (!box) return;
  if (qr.code === code) { box.innerHTML = qr.svg; return; }
  const wanted = code;
  import('../mafia/qr.js').then(({ renderSVG }) => {
    qr = { code: wanted, svg: renderSVG(`${location.origin}${location.pathname}?g=${wanted}`, { border: 1, blackColor: '#4a0716' }) };
    if ($('.qr') && wanted === code) $('.qr').innerHTML = qr.svg;
  }, () => box.remove());
}

// ---- Sound, and keeping the screen on ----
let audio, lock;
function wake() {
  try { audio ??= new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch {}
  if (!lock || lock.released) navigator.wakeLock?.request('screen').then(l => { lock = l; }, () => {});
}
function beep(freq, secs, type = 'sine') {
  if (!audio) return;
  const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime;
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + secs);
  o.connect(g).connect(audio.destination); o.start(t); o.stop(t + secs);
}

// ---- The clock ----
let deadline = 0, lastSecond = 0, saidTime = 0;
const left = () => v.paused ? v.left : Math.max(0, deadline - performance.now());
function paintClock() {
  $('.candle')?.style.setProperty('--left', left() / (v.set.secs * 1000));
  const c = $('#clock');
  if (c) c.textContent = Math.ceil(left() / 1000);
}
setInterval(() => {
  if (v?.phase !== 'play' || v.paused) return;
  paintClock();
  const second = Math.ceil(left() / 1000);
  if (second !== lastSecond && second > 0 && second <= 5) beep(660, 0.12);
  lastSecond = second;
  // Every phone says so, and says it again if nobody answers. The first one counts.
  if (!left() && performance.now() - saidTime > 1000) {
    saidTime = performance.now();
    tap({ type: 'time', turn: v.turn });
  }
}, 100);

// ---- Putting the latest state on screen ----
let shownKey = '', shownAt = 0;
function update() {
  const before = v;
  v = code ? table : { ...viewOf(local, { now: Date.now() }), giving: true, mayGive: true, team: null };
  if (!v) return show();
  deadline = performance.now() + v.left;
  if (before?.phase === 'play' && before.turn === v.turn) {
    if (v.phase === 'review' && !(coop(v) && v.net >= v.set.target)) { beep(196, 0.9, 'sawtooth'); navigator.vibrate?.(500); }
    else if (v.n > before.n && v.last === 'got') beep(880, 0.15);
    else if (v.n > before.n && v.last === 'buzz') { beep(150, 0.35, 'square'); navigator.vibrate?.(150); }
  }
  // Someone else's tap must not wipe what this person is typing.
  if (!page) show();
}

const FLAME = '<svg viewBox="0 0 30 50" aria-hidden="true"><path fill="#ffc2cf" d="M15 0C25 15 30 24 30 34A15 15 0 0 1 0 34C0 24 8 15 15 0Z"/><path fill="#d4213d" d="M15 20C20 28 23 32 23 38A8 8 0 0 1 7 38C7 32 11 28 15 20Z"/></svg>';
const ART = `<svg class="art" viewBox="0 0 400 230" aria-hidden="true">
  <path fill="#ffc2cf" d="M0 0H400V230H0Z"/><path fill="#d4213d" d="M0 176H400V230H0Z"/>
  <path fill="#0d5a40" d="M0 0H100A100 100 0 0 1 0 100ZM400 0H300A100 100 0 0 0 400 100Z"/>
  <path fill="#fff" d="M38 96H62V188H38ZM338 72H362V188H338Z"/>
  <path fill="#4a0716" d="M28 184H72V194H28ZM328 184H372V194H328Z"/>
  <path fill="#fff" d="M50 50C60 65 64 72 64 80A14 14 0 0 1 36 80C36 72 42 63 50 50ZM350 26C360 41 364 48 364 56A14 14 0 0 1 336 56C336 48 342 39 350 26Z"/>
  <path fill="#d4213d" d="M50 68C55 75 57 79 57 83A7 7 0 0 1 43 83C43 79 46 74 50 68ZM350 44C355 51 357 55 357 59A7 7 0 0 1 343 59C343 55 346 50 350 44Z"/>
  <path fill="#0d5a40" d="M98 176A24 24 0 0 1 146 176ZM256 176A24 24 0 0 1 304 176Z"/>
  <path fill="#fff" d="M264 92 296 62A9 9 0 1 1 306 72A9 9 0 1 1 300 82L276 112Z"/>
  <path fill="#4a0716" d="M126 176C112 112 156 74 204 74 256 74 292 120 276 176Z"/>
  <path fill="#d4213d" d="M126 176C112 112 156 74 204 74 220 74 230 80 238 90 190 92 164 126 172 176Z"/>
  <path fill="#d4213d" d="M200 176C192 138 218 108 248 106 274 84 292 98 284 116 288 146 270 170 246 176Z"/>
  <path fill="#ffc2cf" d="M150 128C156 110 170 98 186 94L189 100C174 105 162 115 157 131Z"/>
  <path fill="#fff" d="M82 174H318C314 194 296 202 276 202H124C104 202 86 194 82 174Z"/>
</svg>`;


// ---- Screens ----
const seg = (name, legend, options, note = '', value = draft[name]) => `<fieldset><legend>${legend}</legend><div class="seg">${options.map(([id, t]) =>
  `<label><input type="radio" name="${name}" id="${name}-${id}" value="${id}"${String(value) === String(id) ? ' checked' : ''}><span>${t}</span></label>`).join('')}</div>${note}</fieldset>`;

function settingsForm() {
  const teams = draft.mode === 'teams';
  return `${seg('mode', 'Who is playing?', [['teams', 'Teams'], ['table', 'One table']],
      teams ? '' : `<p class="note">Everyone plays together. Each turn, guess enough words in time to save one of the ${DISHES.length} dishes.</p>`)}
    ${teams ? seg('count', 'How many teams?', [[2, 2], [3, 3], [4, 4]], `<div class="names">${draft.names.slice(0, draft.count).map((n, i) =>
      `<input id="name-${i}" data-name="${i}" aria-label="Name of team ${i + 1}" maxlength="18" autocomplete="off" value="${esc(n)}">`).join('')}</div>`) : ''}
    ${teams ? seg('turns', 'Turns for each team', [[3, 3], [4, 4], [6, 6], [8, 8]]) : seg('target', 'Words to save a dish', [[4, '4, gentle'], [5, 5], [7, '7, tough']])}
    ${seg('secs', 'Seconds in a turn', [[45, 45], [60, 60], [90, 90]])}
    <fieldset><legend>Words</legend><div class="cats">${words.cats.map((c, i) =>
      `<label><input type="checkbox" id="cat-${i}" data-cat="${i}"${draft.off.includes(c) ? '' : ' checked'}><span>${esc(c)}</span></label>`).join('')}</div>
      <p class="note" id="total"></p></fieldset>`;
}
function paintTotal() {
  const n = pool(draft, words.cards).length;
  $('#total').textContent = n ? `${num(n)} words to draw from. None comes back until all have been used.` : 'Pick at least one group of words.';
  $('[data-needs-words]').disabled = !n;
}

function setupScreen() {
  const many = phones === 'many', teams = draft.mode === 'teams';
  return `${ART}
    <h1 tabindex="-1">Save the Dinner</h1>
    <p>Get your team to say the word before the candle burns out.</p>
    ${notice ? `<p class="bad" role="alert">${esc(notice)}</p>` : ''}
    <ul class="rules">
      <li>Describe the word on the card without saying it, any part of it, or the forbidden words.</li>
      <li>No spelling, rhymes or acting it out.</li>
      <li>${!teams ? 'A forbidden word undoes one you guessed.' : many ? 'The other teams see the card on their phones. If they hear a forbidden word, they press the button and you lose a point.' : 'Someone from another team watches the card. A forbidden word loses a point.'}</li>
    </ul>
    ${seg('phones', 'How many phones?', [['one', 'One, passed around'], ['many', 'Several']],
      many ? '<p class="note">You open a table here, and the others join it with a code.</p>' : '', phones)}
    ${settingsForm()}
    <button class="big" data-do="${many ? 'open' : 'start'}" data-needs-words>${many ? 'Open a table' : 'Start the game'}</button>
    <form class="join"><label for="code">Joining someone else’s table?</label>
      <div><input id="code" maxlength="4" placeholder="Code" autocomplete="off" autocapitalize="characters" spellcheck="false"><button>Join</button></div></form>
    <button class="link" data-do="list">See all the words</button>`;
}
const settingsScreen = () => `<button class="link back" data-do="close">Back without saving</button>
  <h1 tabindex="-1">Settings</h1>${settingsForm()}<button class="big" data-do="save" data-needs-words>Save</button>`;

const waitScreen = () => `<h1 tabindex="-1">Joining ${esc(code)}</h1><p class="say">Finding the table…</p>
  <div class="foot"><button class="link" data-do="leave">Go back</button></div>`;

const teamPicker = () => `<div class="teams">${v.set.names.slice(0, v.set.count).map((n, i) =>
  `<button class="t${i}" data-team="${i}" aria-pressed="${v.team === i}"><span>${nice(n)}</span><span>${plural(v.phones[i], 'phone')}</span></button>`).join('')}</div>`;

function lobbyScreen() {
  return `<h1 tabindex="-1">Table ${esc(code)}</h1>
    <p>Scan this with the other phones, or open <b>${esc(location.host + location.pathname)}</b> and type the code.</p>
    <div class="qr" role="img" aria-label="Square code to join the table"></div>
    ${coop(v) ? `<p class="note">${plural(v.connected, 'phone')} at the table.</p>` : `<h2>Pick your team</h2>${teamPicker()}`}
    <button class="big" data-do="start">Start the game</button>
    <div class="links"><button class="link" data-do="settings">Change the settings</button><button class="link" data-do="list">See all the words</button><button class="link" data-do="leave">Leave the table</button></div>`;
}
const pickScreen = () => `<h1 tabindex="-1">Pick your team</h1><p>The game has started.</p>${teamPicker()}`;

const scoreList = () => `<ul class="scores">${v.scores.map((s, i) => `<li><span>${nice(v.set.names[i])}</span><b>${s}</b></li>`).join('')}</ul>`;
const dishList = () => v.saved.length ? `<ul class="scores dishes">${v.saved.map((ok, i) =>
  `<li class="${ok ? '' : 'lost'}"><span>${DISHES[i]}</span><span>${ok ? 'Saved' : 'Lost'}</span></li>`).join('')}</ul>` : '';
const teamName = () => nice(v.set.names[teamOf(v)]);

function readyScreen() {
  const { count, target, secs, turns } = v.set;
  const goal = `guesses ${target} words in ${secs} seconds to save it.`;
  let say;
  if (coop(v)) say = code ? `One of you gives the clues. Everyone else ${goal}` : `Pass the phone to the next clue-giver. The rest of the table ${goal}`;
  else if (!code) say = 'Pass the phone to your next clue-giver. Someone from another team looks over their shoulder for forbidden words.';
  else if (v.team === teamOf(v)) say = 'It’s your team’s turn. Whoever gives the clues taps the button on their own phone. Everyone else guesses out loud.';
  else say = `${teamName()} is up next. You’ll see the card too, so press the button if you hear a forbidden word.`;
  return `<h2>${coop(v) ? `Dish ${v.turn + 1} of ${DISHES.length}` : `Turn ${Math.floor(v.turn / count) + 1} of ${turns}`}</h2>
    <h1 tabindex="-1">${coop(v) ? DISHES[v.turn] : teamName()}</h1>
    <p class="say">${say}</p>
    ${coop(v) ? dishList() : scoreList()}
    <div class="foot">${v.mayGive ? `<button class="big" data-do="light">${code ? 'I’ll give the clues' : 'Light the candle'}</button>` : ''}
      <button class="link" data-do="quit">End the game${code ? ' for everyone' : ''}</button></div>`;
}

function playScreen() {
  const { card, paused, giving } = v;
  const off = paused ? ' disabled' : '';
  const face = paused ? '<h1 tabindex="-1">Paused</h1><hr><p>The card is hidden until someone resumes.</p>'
    : card ? `<h1 tabindex="-1" id="word">${nice(card.word)}</h1><hr><p>Don’t say</p><ul>${card.no.map(n => `<li>${nice(n)}</li>`).join('')}</ul>`
    : '<h1 tabindex="-1">Guess!</h1><hr><p>Shout out every answer you can think of.</p>';
  return `
    <div class="bar"><span>${coop(v) ? `${v.net} of ${v.set.target} words` : plural(v.net, 'point')}</span>
      <span><span id="clock" role="timer"></span> seconds</span>
      <button data-do="${paused ? 'resume' : 'pause'}">${paused ? 'Resume' : 'Pause'}</button></div>
    <div class="table">
      <div class="candle" aria-hidden="true"><div class="wax"></div><div class="flame">${FLAME}</div></div>
      <div class="card">${face}</div>
    </div>
    ${giving ? `<div class="acts">
      <button class="got" data-r="got"${off}>Got it</button>
      <button data-r="skip"${off}>Skip</button>
      <button data-r="buzz"${off}>Said a forbidden word</button>
    </div>` : card ? `<div class="acts"><button class="got" data-r="buzz"${off}>They said a forbidden word</button></div>` : ''}`;
}
// Long words shrink to fit the card.
function fitWord() {
  const w = $('#word');
  if (!w) return;
  let size = w.textContent.length > 22 ? 38 : 54;
  do { w.style.fontSize = `${size}px`; size -= 2; } while (size > 18 && (w.scrollWidth > w.clientWidth || w.parentNode.scrollHeight > w.parentNode.clientHeight));
}

function reviewScreen() {
  return `
    <h2>${coop(v) ? `${v.net} of ${v.set.target} words` : teamName()}</h2>
    <h1 tabindex="-1">${coop(v) ? `${v.net >= v.set.target ? 'Saved' : 'Lost'}: ${DISHES[v.turn].toLowerCase()}` : plural(v.net, 'point')}</h1>
    <p class="say">Something wrong? Tap a word to change it.</p>
    <ul class="log">${v.log.map((l, i) => `<li><button class="${l.r}" data-fix="${i}"><span>${nice(l.word)}</span><span>${LABEL[l.r]}</span></button></li>`).join('')}</ul>
    <div class="foot"><button class="big" data-do="next">${v.turn + 1 >= lastTurn(v) ? 'See the result' : 'Next turn'}</button></div>`;
}

function endScreen() {
  let title, sub;
  if (coop(v)) {
    const n = v.saved.filter(Boolean).length, all = n === DISHES.length;
    title = all ? 'Dinner is saved' : n ? `${n} of ${DISHES.length} dishes saved` : 'Toast for dinner';
    sub = all ? 'Every dish made it to the table.' : n ? 'Eat what you rescued, then try again.' : 'Nothing survived. Try again?';
  } else {
    const top = Math.max(...v.scores), won = v.set.names.filter((_, i) => v.scores[i] === top).map(nice);
    title = won.length > 1 ? 'It’s a tie' : `${won[0]} wins`;
    sub = won.length > 1 ? `${won.join(' and ')} share the honours.` : 'The losing side does the washing-up.';
  }
  return `<h2>Save the Dinner</h2><h1 tabindex="-1">${title}</h1><p class="say">${sub}</p>
    ${coop(v) ? dishList() : scoreList()}
    <div class="foot"><button class="big" data-do="again">Play again</button>${code ? '<button class="link" data-do="leave">Leave the table</button>' : ''}</div>`;
}

let cat = 0;
function listScreen() {
  const { cards, cats, bad } = words;
  return `<button class="link back" data-do="close">Back to the game</button>
    <h1 tabindex="-1">${num(cards.length)} words</h1>
    <p>Each word has its forbidden words underneath. <a href="${EDIT}">Edit the list on GitHub</a>, and the game changes about a minute after you save.</p>
    ${bad.length ? `<div class="bad"><p>The game left out ${plural(bad.length, 'line')} it couldn’t use:</p>${bad.map(b => `<p>${esc(b)}</p>`).join('')}</div>` : ''}
    <div class="tools"><input id="find" type="search" placeholder="Find a word" aria-label="Find a word" autocomplete="off">
    <select id="pick" aria-label="Group">${cats.map((c, i) => `<option value="${i}"${i === cat ? ' selected' : ''}>${esc(c)} (${cards.filter(x => x.cat === c).length})</option>`).join('')}</select></div>
    ${v?.used ? `<p id="spent">${num(v.used)} used so far. <button class="link" data-do="reset">Put them back</button></p>` : ''}
    <ul class="words"></ul>`;
}
function paintList() {
  const q = $('#find').value.trim().toLowerCase();
  const hits = words.cards.filter(c => q ? c.word.toLowerCase().includes(q) || c.no.some(n => n.toLowerCase().includes(q)) : c.cat === words.cats[cat]);
  $('#pick').disabled = !!q;
  $('.words').innerHTML = hits.map(c => `<li>${nice(c.word)}<small>${nice(c.no.join(', '))}</small></li>`).join('') || '<li>No word matches.</li>';
}

const SCREENS = { setup: setupScreen, settings: settingsScreen, list: listScreen, wait: waitScreen, lobby: lobbyScreen, pick: pickScreen, ready: readyScreen, play: playScreen, review: reviewScreen, end: endScreen };
function screenNow() {
  if (page) return page;
  if (code && !v) return 'wait';
  if (v.phase === 'lobby') return code ? 'lobby' : 'setup';
  if (code && !coop(v) && v.team === null && v.phase !== 'end') return 'pick';
  return v.phase;
}
function show() {
  const name = screenNow();
  const key = [name, code, v?.turn, name === 'play' && v.n, v?.paused].join();
  const fresh = key !== shownKey;
  const held = !fresh && document.activeElement?.id;
  // No way to wander off by accident once a game is on.
  ribbon.hidden = !/setup|end/.test(name);
  app.innerHTML = SCREENS[name]();
  app.className = name + (/wait|ready|review|end/.test(name) ? ' on' : '');
  let ground = -1;
  if (/ready|play|review/.test(name)) ground = coop(v) ? v.turn % 2 : teamOf(v);
  if (name === 'end') ground = coop(v) ? 0 : v.scores.indexOf(Math.max(...v.scores));
  if (name === 'wait') ground = 0;
  document.body.className = ground < 0 ? '' : `t${ground}`;
  if (name === 'setup' || name === 'settings') paintTotal();
  if (name === 'list') paintList();
  if (name === 'lobby') paintQr();
  if (name === 'play') { paintClock(); fitWord(); }
  if (fresh) {
    shownKey = key;
    shownAt = performance.now();
    $('h1')?.focus({ preventScroll: true });
    if (name !== 'play') scrollTo(0, 0);
  } else if (held) document.getElementById(held)?.focus({ preventScroll: true });
}

// ---- Input ----
const saveDraft = () => { if (!code) write('std-local', local); };
const actions = {
  start: () => tap({ type: 'start' }),
  light: () => tap({ type: 'light', turn: v.turn }),
  pause: () => tap({ type: 'pause', turn: v.turn }),
  resume: () => tap({ type: 'resume', turn: v.turn }),
  next: () => settled(700) && tap({ type: 'next', turn: v.turn }),
  again: () => tap({ type: 'again' }),
  reset() { tap({ type: 'reset' }); v.used = 0; show(); },
  open: openTable,
  leave: () => leave(),
  settings() { draft = structuredClone(v.set); page = 'settings'; show(); },
  save() { tap({ type: 'settings', set: draft }); page = null; show(); },
  list() { page = 'list'; show(); },
  close() { page = null; show(); },
  quit(b) {
    if (b.dataset.sure) tap({ type: 'quit', turn: v.turn });
    else { b.dataset.sure = 1; b.textContent = 'Tap again to end the game'; }
  },
};
// A tap meant for the last screen or card must not land on this one.
const settled = ms => performance.now() - shownAt > ms;

app.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  wake();
  if (b.dataset.do) actions[b.dataset.do](b);
  else if (b.dataset.r) settled(350) && tap({ type: 'answer', turn: v.turn, n: v.n, r: b.dataset.r });
  else if (b.dataset.team) send({ type: 'team', team: +b.dataset.team });
  else if (b.dataset.fix && settled(700)) {
    const i = +b.dataset.fix;
    tap({ type: 'fix', turn: v.turn, i, r: AFTER[v.log[i].r] });
    $(`[data-fix="${i}"]`)?.focus({ preventScroll: true });
  }
});
app.addEventListener('submit', e => {
  e.preventDefault();
  const typed = $('#code').value.trim().toUpperCase();
  if (/^[A-Z]{4}$/.test(typed)) enter(typed);
  else { notice = 'A table’s code is four letters.'; show(); scrollTo(0, 0); }
});
app.addEventListener('input', e => {
  const el = e.target;
  if (el.dataset.name) { draft.names[+el.dataset.name] = el.value; saveDraft(); }
  else if (el.id === 'find') paintList();
});
app.addEventListener('change', e => {
  const el = e.target;
  if (el.type === 'radio') {
    if (el.name === 'phones') { phones = el.value; write('std-phones', phones); }
    else draft[el.name] = el.name === 'mode' ? el.value : +el.value;
    saveDraft();
    show();
  } else if (el.dataset.cat) {
    const c = words.cats[el.dataset.cat];
    draft.off = el.checked ? draft.off.filter(x => x !== c) : [...draft.off, c];
    paintTotal();
    saveDraft();
  } else if (el.id === 'pick') { cat = +el.value; paintList(); }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (!code && v?.phase === 'play' && !v.paused) tap({ type: 'pause', turn: v.turn });
    return;
  }
  if (code) {
    // Phones freeze the page while locked, so check the connection as soon as it is back.
    if (socket?.readyState === WebSocket.OPEN && Date.now() - socket.heard < PING_MS * 2) send({ type: 'hello', token });
    else reconnect();
  }
  if (v && v.phase !== 'lobby') wake();
});
addEventListener('resize', fitWord);

fetch('words.txt').then(r => { if (!r.ok) throw r.status; return r.text(); }).then(text => {
  words = parse(text);
  if (!words.cards.length) throw 'empty';
  if (local.phase === 'play') act(local, { type: 'pause', turn: local.turn }, { now: Date.now(), cards: words.cards });
  document.fonts?.ready.then(fitWord);
  connect();
  update();
}).catch(() => {
  app.innerHTML = '<p class="loading">The words didn’t load. Check your connection and refresh the page.</p>';
});

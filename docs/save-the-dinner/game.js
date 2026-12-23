{
  const EDIT = 'https://github.com/advaitambeskar/christmas-dinner-2026/edit/main/docs/save-the-dinner/words.txt';
  const NAMES = ['Holly', 'Ivy', 'Mistletoe', 'Robin'];
  // The dishes on the menu. One table plays one turn for each.
  const DISHES = ['Bruschetta', 'Roast chicken', 'Brussels sprouts', 'Roast potatoes', 'Arroz con espinacas', 'Gravy', 'Cranberry sauce', 'Dessert', 'Wine'];
  const POINTS = { got: 1, skip: 0, buzz: -1 };
  const LABEL = { got: 'Got it +1', skip: 'Skipped 0', buzz: 'Forbidden −1' };

  const app = document.getElementById('app');
  const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const nice = s => esc(s.replace(/'/g, '’'));
  const $ = s => app.querySelector(s);

  // ---- What the phone remembers, so a refresh loses nothing ----
  const read = (key, fallback) => {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
  };
  const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch {} };

  const set = { mode: 'teams', count: 2, names: NAMES, turns: 6, target: 5, secs: 60, off: [], ...read('std-settings', {}) };
  const used = new Set(read('std-used', []));
  let game = read('std-game', null);
  const save = () => { write('std-settings', set); write('std-game', game); };

  // ---- The words ----
  let cards = [], cats = [], bad = [];
  function parse(text) {
    const seen = new Set();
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
    cats = [...new Set(cards.map(c => c.cat))];
  }
  const pool = () => cards.filter(c => !set.off.includes(c.cat));
  function draw() {
    const all = pool();
    let left = all.filter(c => !used.has(c.word));
    if (!left.length) { all.forEach(c => used.delete(c.word)); left = all; }
    const card = left[Math.floor(Math.random() * left.length)];
    used.add(card.word);
    write('std-used', [...used]);
    return card;
  }

  // ---- Sound, and keeping the screen on ----
  let audio, lock;
  function wake() {
    try { audio ??= new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch {}
    navigator.wakeLock?.request('screen').then(l => { lock = l; }, () => {});
  }
  function beep(freq, secs, type = 'sine') {
    if (!audio) return;
    const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime;
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + secs);
    o.connect(g).connect(audio.destination); o.start(t); o.stop(t + secs);
  }

  // ---- The game ----
  const coop = () => game.mode === 'table';
  const team = () => coop() ? 0 : game.turn % game.names.length;
  const lastTurn = () => coop() ? DISHES.length : game.names.length * game.turns;
  const points = n => `${n} ${Math.abs(n) === 1 ? 'point' : 'points'}`;
  const net = () => game.log.reduce((n, l) => n + POINTS[l.r], 0);

  function newGame() {
    wake();
    game = {
      mode: set.mode, turns: set.turns, target: set.target, secs: set.secs,
      names: set.names.slice(0, set.count).map((n, i) => n.trim() || NAMES[i]),
      scores: Array(set.count).fill(0), saved: [], turn: 0, phase: 'ready', log: [], left: 0, card: null,
    };
    show();
  }

  let timer, endAt, shownAt = 0;
  function startTurn() {
    wake();
    Object.assign(game, { phase: 'play', log: [], left: game.secs * 1000, card: draw() });
    resume();
  }
  function resume() {
    wake();
    game.paused = false;
    endAt = performance.now() + game.left;
    clearInterval(timer);
    timer = setInterval(tick, 100);
    shownAt = performance.now();
    show();
  }
  function pause() {
    clearInterval(timer);
    game.left = Math.max(0, endAt - performance.now());
    game.paused = true;
    show();
  }
  function tick() {
    const before = Math.ceil(game.left / 1000);
    game.left = Math.max(0, endAt - performance.now());
    const now = Math.ceil(game.left / 1000);
    paintClock();
    if (now !== before) {
      save();
      if (now > 0 && now <= 5) beep(660, 0.12);
    }
    if (!game.left) {
      beep(196, 0.9, 'sawtooth');
      navigator.vibrate?.(500);
      game.log.push({ word: game.card.word, r: 'skip' });
      endTurn();
    }
  }
  function paintClock() {
    $('.candle')?.style.setProperty('--left', game.left / (game.secs * 1000));
    const c = $('#clock');
    if (c) c.textContent = Math.ceil(game.left / 1000);
  }
  function answer(r) {
    // A double tap would answer a card nobody has read.
    if (performance.now() - shownAt < 350) return;
    game.log.push({ word: game.card.word, r });
    if (r === 'buzz') beep(150, 0.35, 'square'); else if (r === 'got') beep(880, 0.15);
    if (coop() && net() >= game.target) return endTurn();
    game.card = draw();
    shownAt = performance.now();
    show();
  }
  function endTurn() {
    clearInterval(timer);
    game.phase = 'review';
    game.card = null;
    // A tap meant for the card must not land on the next screen.
    shownAt = performance.now();
    show();
  }
  function nextTurn() {
    if (performance.now() - shownAt < 700) return;
    if (coop()) game.saved.push(net() >= game.target);
    else game.scores[team()] += net();
    game.log = [];
    game.turn++;
    game.phase = game.turn >= lastTurn() ? 'end' : 'ready';
    show();
  }

  // ---- Screens ----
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

  const seg = (name, legend, options, note = '') => `<fieldset><legend>${legend}</legend><div class="seg">${options.map(([v, t]) =>
    `<label><input type="radio" name="${name}" id="${name}-${v}" value="${v}"${String(set[name]) === String(v) ? ' checked' : ''}><span>${t}</span></label>`).join('')}</div>${note}</fieldset>`;

  function setupScreen() {
    const teams = set.mode === 'teams';
    return `${ART}
      <h1 tabindex="-1">Save the Dinner</h1>
      <p>Get your team to say the word before the candle burns out. One phone, passed around the table.</p>
      <ul class="rules">
        <li>Describe the word on the card without saying it, any part of it, or the forbidden words.</li>
        <li>No spelling, rhymes or acting it out.</li>
        <li>${teams ? 'Someone from another team watches the card. A forbidden word loses a point.' : 'One person watches the card. A forbidden word undoes one you guessed.'}</li>
      </ul>
      ${seg('mode', 'Who is playing?', [['teams', 'Teams'], ['table', 'One table']],
        teams ? '' : `<p class="note">Everyone plays together. Each turn, guess enough words in time to save one of the ${DISHES.length} dishes.</p>`)}
      ${teams ? seg('count', 'How many teams?', [[2, 2], [3, 3], [4, 4]], `<div class="names">${set.names.slice(0, set.count).map((n, i) =>
        `<input id="name-${i}" data-name="${i}" aria-label="Name of team ${i + 1}" maxlength="18" autocomplete="off" value="${esc(n)}">`).join('')}</div>`) : ''}
      ${teams ? seg('turns', 'Turns for each team', [[3, 3], [4, 4], [6, 6], [8, 8]]) : seg('target', 'Words to save a dish', [[4, '4, gentle'], [5, 5], [7, '7, tough']])}
      ${seg('secs', 'Seconds in a turn', [[45, 45], [60, 60], [90, 90]])}
      <fieldset><legend>Words</legend><div class="cats">${cats.map((c, i) =>
        `<label><input type="checkbox" id="cat-${i}" data-cat="${i}"${set.off.includes(c) ? '' : ' checked'}><span>${esc(c)}</span></label>`).join('')}</div>
        <p class="note" id="total"></p></fieldset>
      <button class="big" data-do="new">Start the game</button>
      <button class="link" data-do="list">See all the words</button>`;
  }
  function paintTotal() {
    const all = pool(), left = all.filter(c => !used.has(c.word)).length;
    $('#total').textContent = all.length
      ? `${left.toLocaleString('en-GB')} words ready. None comes back until all have been used.` : 'Pick at least one group of words.';
    $('[data-do=new]').disabled = !all.length;
  }

  const scoreList = () => `<ul class="scores">${game.names.map((n, i) => `<li><span>${nice(n)}</span><b>${game.scores[i]}</b></li>`).join('')}</ul>`;
  const dishList = () => game.saved.length ? `<ul class="scores dishes">${game.saved.map((ok, i) =>
    `<li class="${ok ? '' : 'lost'}"><span>${DISHES[i]}</span><span>${ok ? 'Saved' : 'Lost'}</span></li>`).join('')}</ul>` : '';

  function readyScreen() {
    return coop() ? `
      <h2>Dish ${game.turn + 1} of ${DISHES.length}</h2>
      <h1 tabindex="-1">${DISHES[game.turn]}</h1>
      <p class="say">Pass the phone to the next clue-giver. The rest of the table guesses ${game.target} words in ${game.secs} seconds to save it.</p>
      ${dishList()}
      <div class="foot"><button class="big" data-do="start">Light the candle</button><button class="link" data-do="quit">End the game</button></div>` : `
      <h2>Turn ${Math.floor(game.turn / game.names.length) + 1} of ${game.turns}</h2>
      <h1 tabindex="-1">${nice(game.names[team()])}</h1>
      <p class="say">Pass the phone to your next clue-giver. Someone from another team looks over their shoulder for forbidden words.</p>
      ${scoreList()}
      <div class="foot"><button class="big" data-do="start">Light the candle</button><button class="link" data-do="quit">End the game</button></div>`;
  }

  function playScreen() {
    const { card, paused } = game;
    return `
      <div class="bar"><span>${coop() ? `${net()} of ${game.target} words` : points(net())}</span>
        <span><span id="clock" role="timer"></span> seconds</span>
        <button data-do="${paused ? 'resume' : 'pause'}">${paused ? 'Resume' : 'Pause'}</button></div>
      <div class="table">
        <div class="candle" aria-hidden="true"><div class="wax"></div><div class="flame">${FLAME}</div></div>
        <div class="card">${paused ? '<h1 tabindex="-1">Paused</h1><hr><p>The card is hidden until you resume.</p>'
          : `<h1 tabindex="-1" id="word">${nice(card.word)}</h1><hr><p>Don’t say</p><ul>${card.no.map(n => `<li>${nice(n)}</li>`).join('')}</ul>`}</div>
      </div>
      <div class="acts">
        <button class="got" data-r="got"${paused ? ' disabled' : ''}>Got it</button>
        <button data-r="skip"${paused ? ' disabled' : ''}>Skip</button>
        <button data-r="buzz"${paused ? ' disabled' : ''}>Said a forbidden word</button>
      </div>`;
  }
  // Long words shrink to fit the card's width.
  function fitWord() {
    const w = $('#word');
    if (!w) return;
    let size = w.textContent.length > 22 ? 38 : 54;
    do { w.style.fontSize = `${size}px`; size -= 2; } while (size > 18 && (w.scrollWidth > w.clientWidth || w.parentNode.scrollHeight > w.parentNode.clientHeight));
  }

  function reviewScreen() {
    const ok = net() >= game.target, n = net();
    return `
      <h2>${coop() ? `${n} of ${game.target} words` : nice(game.names[team()])}</h2>
      <h1 tabindex="-1">${coop() ? `${ok ? 'Saved' : 'Lost'}: ${DISHES[game.turn].toLowerCase()}` : points(n)}</h1>
      <p class="say">Something wrong? Tap a word to change it.</p>
      <ul class="log">${game.log.map((l, i) => `<li><button class="${l.r}" data-fix="${i}"><span>${nice(l.word)}</span><span>${LABEL[l.r]}</span></button></li>`).join('')}</ul>
      <div class="foot"><button class="big" data-do="next">${game.turn + 1 >= lastTurn() ? 'See the result' : 'Next turn'}</button></div>`;
  }

  function endScreen() {
    let title, sub;
    if (coop()) {
      const n = game.saved.filter(Boolean).length;
      title = n === DISHES.length ? 'Dinner is saved' : n ? `${n} of ${DISHES.length} dishes saved` : 'Toast for dinner';
      sub = n === DISHES.length ? 'Every dish made it to the table.' : n ? 'Eat what you rescued, then try again.' : 'Nothing survived. Try again?';
    } else {
      const top = Math.max(...game.scores), won = game.names.filter((_, i) => game.scores[i] === top);
      title = won.length > 1 ? 'It’s a tie' : `${nice(won[0])} wins`;
      sub = won.length > 1 ? `${won.map(nice).join(' and ')} share the honours.` : 'The losing side does the washing-up.';
    }
    return `<h2>Save the Dinner</h2><h1 tabindex="-1">${title}</h1><p class="say">${sub}</p>
      ${coop() ? dishList() : scoreList()}
      <div class="foot"><button class="big" data-do="setup">Play again</button></div>`;
  }

  let cat = 0;
  function listScreen() {
    return `<button class="link back" data-do="close">Back to the game</button>
      <h1 tabindex="-1">${cards.length.toLocaleString('en-GB')} words</h1>
      <p>Each word has its forbidden words underneath. <a href="${EDIT}">Edit the list on GitHub</a>, and the game changes about a minute after you save.</p>
      ${bad.length ? `<div class="bad"><p>The game left out ${bad.length} ${bad.length === 1 ? 'line' : 'lines'} it couldn’t use:</p>${bad.map(b => `<p>${esc(b)}</p>`).join('')}</div>` : ''}
      <div class="tools"><input id="find" type="search" placeholder="Find a word" aria-label="Find a word" autocomplete="off">
      <select id="pick" aria-label="Group">${cats.map((c, i) => `<option value="${i}"${i === cat ? ' selected' : ''}>${esc(c)} (${cards.filter(x => x.cat === c).length})</option>`).join('')}</select></div>
      ${used.size ? `<p id="spent">${used.size.toLocaleString('en-GB')} used so far. <button class="link" data-do="reset">Put them back</button></p>` : ''}
      <ul class="words"></ul>`;
  }
  function paintList() {
    const q = $('#find').value.trim().toLowerCase();
    const hits = cards.filter(c => q ? c.word.toLowerCase().includes(q) || c.no.some(n => n.toLowerCase().includes(q)) : c.cat === cats[cat]);
    $('#pick').disabled = !!q;
    $('.words').innerHTML = hits.map(c => `<li>${nice(c.word)}<small>${nice(c.no.join(', '))}</small></li>`).join('') || '<li>No word matches.</li>';
  }

  let listing = false;
  function show(focus = true) {
    const phase = listing ? 'list' : game?.phase ?? 'setup';
    const html = { setup: setupScreen, list: listScreen, ready: readyScreen, play: playScreen, review: reviewScreen, end: endScreen }[phase]();
    app.innerHTML = html;
    app.className = phase + (/ready|review|end/.test(phase) ? ' on' : '');
    let t = -1;
    if (/ready|play|review/.test(phase)) t = coop() ? game.turn % 2 : team();
    if (phase === 'end') t = coop() ? 0 : game.scores.indexOf(Math.max(...game.scores));
    document.body.className = t < 0 ? '' : `t${t}`;
    if (phase === 'setup') paintTotal();
    if (phase === 'list') paintList();
    if (phase === 'play') { paintClock(); fitWord(); }
    if (focus) { $('h1')?.focus({ preventScroll: true }); if (phase !== 'play') scrollTo(0, 0); }
    save();
  }

  const actions = {
    new: newGame, start: startTurn, pause, resume, next: nextTurn,
    setup() { game = null; lock?.release(); show(); },
    list() { listing = true; show(); },
    close() { listing = false; show(); },
    reset() { used.clear(); write('std-used', []); show(false); },
    quit(b) {
      if (b.dataset.sure) { game.phase = game.turn ? 'end' : 'setup'; if (!game.turn) game = null; show(); }
      else { b.dataset.sure = 1; b.textContent = 'Tap again to end the game'; }
    },
  };
  app.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.do) actions[b.dataset.do](b);
    else if (b.dataset.r) answer(b.dataset.r);
    else if (b.dataset.fix) {
      if (performance.now() - shownAt < 700) return;
      const l = game.log[b.dataset.fix];
      l.r = { got: 'skip', skip: 'buzz', buzz: 'got' }[l.r];
      show(false);
      $(`[data-fix="${b.dataset.fix}"]`).focus({ preventScroll: true });
    }
  });
  app.addEventListener('input', e => {
    const el = e.target;
    if (el.dataset.name) { set.names = set.names.map((n, i) => i === +el.dataset.name ? el.value : n); save(); }
    else if (el.id === 'find') paintList();
  });
  app.addEventListener('change', e => {
    const el = e.target;
    if (el.type === 'radio') {
      set[el.name] = el.name === 'mode' ? el.value : +el.value;
      show(false);
      document.getElementById(`${el.name}-${el.value}`).focus({ preventScroll: true });
    } else if (el.dataset.cat) {
      const c = cats[el.dataset.cat];
      set.off = el.checked ? set.off.filter(x => x !== c) : [...set.off, c];
      paintTotal(); save();
    } else if (el.id === 'pick') { cat = +el.value; paintList(); }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { if (game?.phase === 'play' && !game.paused) pause(); }
    else if (game && game.phase !== 'end') navigator.wakeLock?.request('screen').then(l => { lock = l; }, () => {});
  });
  addEventListener('resize', fitWord);

  fetch('words.txt').then(r => { if (!r.ok) throw r.status; return r.text(); }).then(text => {
    parse(text);
    if (!cards.length) throw 'empty';
    if (game?.phase === 'play') game.paused = true;
    document.fonts?.ready.then(fitWord);
    show(false);
  }).catch(() => {
    app.innerHTML = '<p class="loading">The words didn’t load. Check your connection and refresh the page.</p>';
  });
}

const API = "/mafia/api/games";
const NO_ONE = "none";
const PING_MS = 10_000;

const ROLES = {
  killer: {
    name: "Killer",
    plural: "Killers",
    was: "a Killer",
    does: "Every night, the Killers pick someone to murder. By day, look shocked.",
  },
  detective: {
    name: "Detective",
    plural: "Detectives",
    was: "the Detective",
    does: "Every night, investigate one person and find out if they are a Killer. Being right makes you a target.",
  },
  doctor: {
    name: "Doctor",
    plural: "Doctors",
    was: "the Doctor",
    does: "You lost your licence but kept the bag. Every night, pick one person. If the Killers come for them, you stitch them up.",
  },
  martyr: {
    name: "Martyr",
    plural: "Martyrs",
    was: "the Martyr",
    does: "You’ll do anything for the spotlight. Get the table to bury you and you win. Being murdered doesn’t count.",
  },
  guest: {
    name: "Guest",
    plural: "Guests",
    was: "a Guest",
    does: "You came for the food. Stay alive, accuse people loudly, and bury the Killers.",
  },
};

const OUT = { killed: "murdered", buried: "buried", left: "fled" };

const screen = document.querySelector("#screen");
const notice = document.querySelector("#notice");
const card = document.querySelector("#card");
const peek = document.querySelector("#peek");
const ribbon = document.querySelector(".ribbon");

let code = readCode();
let socket = null;
let retry = 0;
let view = null; // what the server says this player may see
let door = null; // set when connected but without a seat
let joinAs = null; // { name, lastWords }, sent once the connection opens
let hasPeeked = false;
let talkEndsAt = null;
let qr = "";
let problem = "";
let problemTimer = 0;
let offline = false;

// Storage can be blocked in some browsers. The game still works there, but a reload loses the seat.
const store = {
  get(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  },
  set(key, value) {
    try { localStorage.setItem(key, value); } catch { /* keep going without it */ }
  },
};

const token = store.get("mafia-token") ?? crypto.randomUUID();
store.set("mafia-token", token);

function readCode() {
  const value = new URLSearchParams(location.search).get("g")?.toUpperCase() ?? "";
  return /^[A-Z]{4}$/.test(value) ? value : null;
}

const link = () => `${location.origin}/mafia/?g=${code}`;

/* Connection */

function connect() {
  if (!code || (socket && socket.readyState <= WebSocket.OPEN)) return;
  const current = new WebSocket(`${location.origin.replace(/^http/, "ws")}${API}/${code}`);
  socket = current;
  current.heard = Date.now();
  current.onopen = () => {
    retry = 0;
    offline = false;
    current.send(JSON.stringify(joinAs ? { type: "join", token, ...joinAs } : { type: "hello", token }));
    joinAs = null;
    current.send("ping");
    render();
  };
  current.onmessage = ({ data }) => {
    current.heard = Date.now();
    if (data !== "pong") receive(JSON.parse(data));
  };
  current.onclose = ({ code: reason, reason: text }) => {
    if (socket !== current) return;
    socket = null;
    if (reason === 4004 || reason === 4008) {
      code = view = door = null;
      history.replaceState(null, "", "/mafia/");
      complain(text);
      return;
    }
    offline = true;
    render();
    setTimeout(connect, Math.min(8000, 500 * 2 ** retry++));
  };
}

/** Drop a connection that has gone quiet and start again at once. */
function reconnect() {
  const old = socket;
  socket = null;
  old?.close();
  offline = true;
  retry = 0;
  connect();
  render();
}

setInterval(() => {
  if (socket?.readyState !== WebSocket.OPEN) return;
  if (Date.now() - socket.heard > PING_MS * 2.5) reconnect();
  else socket.send("ping");
}, PING_MS);

// Phones freeze the page while locked, so check the connection as soon as it is back in view.
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return closeCard();
  if (!code) return;
  if (socket?.readyState === WebSocket.OPEN && Date.now() - socket.heard < PING_MS * 2) send({ type: "hello", token });
  else reconnect();
});

function send(message) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  else complain("Still reconnecting. Try again in a moment.");
}

function receive(message) {
  if (message.type === "error") return complain(message.message);
  if (message.type === "door") {
    door = message;
    view = null;
  } else {
    const before = view;
    view = message.game;
    door = null;
    talkEndsAt = view.talkLeft === null ? null : Date.now() + view.talkLeft;
    if (before && (before.phase !== view.phase || before.round !== view.round)) {
      if (view.phase === "roles" || view.phase === "lobby") hasPeeked = false;
      closeCard();
      scrollTo(0, 0);
      navigator.vibrate?.(200);
    }
  }
  render();
}

function complain(text) {
  problem = text;
  clearTimeout(problemTimer);
  problemTimer = setTimeout(() => { problem = ""; render(); }, 4000);
  render();
}

/* Drawing */

const esc = (text) =>
  String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const listNames = (names) => new Intl.ListFormat("en-GB").format(names);
const tile = (role) => `<svg class="tile" aria-hidden="true"><use href="#${role}"/></svg>`;
const byId = (id) => view.players.find((p) => p.id === id);
const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

function button(action, label, { plain = false, disabled = false, value = "" } = {}) {
  return `<button type="button" class="button${plain ? " plain" : ""}" data-action="${action}" data-value="${esc(value)}"${disabled ? " disabled" : ""}>${label}</button>`;
}

function render() {
  const phase = view?.phase;
  const html = view ? SCREENS[phase]() : door ? doorScreen() : code ? "<h1>Dead by Dessert</h1><p>Finding your table…</p>" : homeScreen();

  document.body.dataset.room = phase ?? "home";
  document.body.toggleAttribute("data-playing", Boolean(view) && !["lobby", "over"].includes(phase));
  const colour = getComputedStyle(document.body).getPropertyValue("--room").trim();
  document.querySelector('meta[name="theme-color"]').content = colour;

  notice.textContent = problem || (offline ? "Reconnecting…" : "");
  notice.hidden = !notice.textContent;

  // No way to wander off by accident once someone has a table.
  ribbon.hidden = Boolean(code) && phase !== "over";

  peek.hidden = !view?.me.role || phase === "over";
  if (peek.hidden) closeCard();
  else drawCard();

  draw(html);
}

/** Swap the screen only when it changed, keeping typed text, focus and open sections. */
function draw(html) {
  if (screen.dataset.html === html) return;
  const focused = document.activeElement;
  const focusKey = screen.contains(focused) ? [focused.dataset.action, focused.dataset.value, focused.id] : null;
  const typed = [...screen.querySelectorAll("input, select")].map((field) => [field.id, field.value]);
  const open = [...screen.querySelectorAll("details[open]")].map((d) => d.id);

  screen.dataset.html = html;
  screen.innerHTML = html;

  for (const [id, value] of typed) {
    const field = document.getElementById(id);
    if (!field) continue;
    if (field.tagName !== "SELECT" || [...field.options].some((o) => o.value === value)) field.value = value;
  }
  for (const id of open) document.getElementById(id)?.setAttribute("open", "");
  if (focusKey) {
    [...screen.querySelectorAll("button, input, select")]
      .find((el) => el.dataset.action === focusKey[0] && el.dataset.value === focusKey[1] && el.id === focusKey[2])
      ?.focus({ preventScroll: true });
  }
  tick();
}

const nameField = (label) => `
  <label for="name">${label}</label>
  <input id="name" name="name" maxlength="16" autocomplete="given-name" autocapitalize="words" enterkeyhint="go" required value="${esc(store.get("mafia-name") ?? "")}">`;

const wordsField = () => `
  <label for="words">Your last words, for when you die</label>
  <input id="words" name="words" maxlength="60" autocomplete="off" enterkeyhint="go" value="${esc(store.get("mafia-words") ?? "")}">`;

const RULES = `
  <details id="rules">
    <summary>How to play</summary>
    <p>A few people at this table are Killers, and only they know who. Everyone else has to work it out before they run out of friends.</p>
    <p><strong>At night</strong>, everyone picks a name on their own phone, so nobody can tell who is up to something. The Killers murder one person. The first night is safe.</p>
    <p><strong>By day</strong>, you argue. Then you vote, and bury someone alive.</p>
    <p><strong>If you die</strong>, you see everyone’s cards and get to haunt the living. The dead vote for one person each night, and that person spends the next day under a curse.</p>
    <p>The guests win when every Killer is buried. The Killers win when they are half of those left.</p>
    <ul class="roles">
      ${Object.entries(ROLES).map(([id, role]) => `<li>${tile(id)}<div><strong>${role.name}</strong>${role.does}</div></li>`).join("")}
    </ul>
  </details>`;

function homeScreen() {
  return `
    <h1>Dead by Dessert</h1>
    <p class="lead">Someone at this table is a murderer. Find out who before they get to you.</p>
    <form data-form="create">
      ${nameField("Your name")}
      ${wordsField()}
      <button class="button">Start a game</button>
    </form>
    <form data-form="code">
      <label for="code">Or join with a code</label>
      <input id="code" class="code" maxlength="4" autocomplete="off" autocapitalize="characters" spellcheck="false" required>
      <button class="button plain">Join</button>
    </form>
    ${RULES}`;
}

function doorScreen() {
  if (door.asking) {
    return `<h1>Waiting to be let in</h1><p>Ask the host to look at their phone and let you back in.</p>`;
  }
  if (!door.open) {
    return `
      <h1>This game has started</h1>
      <p>If you were already playing, type the same name to get your seat back.</p>
      <form data-form="join">${nameField("Your name in this game")}<button class="button">Ask to come back</button></form>`;
  }
  return `
    <h1>You’re invited to a murder</h1>
    <p class="lead">Possibly yours. Table ${code}.</p>
    <form data-form="join">${nameField("Your name")}${wordsField()}<button class="button">Join</button></form>
    ${RULES}`;
}

function people({ canRemove = false } = {}) {
  const rows = view.players
    .filter((p) => !p.out)
    .map((p) => {
      if (p.id === view.me.id) return `<li><span>${esc(p.name)}</span><small>you</small></li>`;
      const remove = canRemove ? `<button type="button" data-action="remove" data-value="${p.id}" aria-label="Remove ${esc(p.name)}">×</button>` : "";
      return `<li><span>${esc(p.name)}</span>${remove}</li>`;
    });
  return `<ul class="people">${rows.join("")}</ul>`;
}

function whoIsOut() {
  const rows = view.players
    .filter((p) => p.out)
    .map((p) => `<tr><th scope="row">${esc(p.name)}</th><td>${ROLES[p.role].name}, ${OUT[p.out]}</td></tr>`);
  return rows.length ? `<h2>No longer with us</h2><table class="tally">${rows.join("")}</table>` : "";
}

/** What the dead see: who is who, live, and someone to haunt. Only they get the roles from the server. */
function afterlife() {
  const alive = view.players.filter((p) => !p.out);
  const { haunt } = view.me;
  const haunting = view.me.canHaunt
    ? `<h2>Haunt someone</h2>
      <p>The dead’s favourite wakes up cursed. You can change your mind until morning.</p>
      <ul class="names">${alive.map((p) => `<li><button type="button" data-action="haunt" data-value="${p.id}" aria-pressed="${haunt === p.id}">${esc(p.name)}</button></li>`).join("")}</ul>`
    : "";
  const rows = alive
    .map((p) => `<tr><th scope="row">${esc(p.name)}</th><td>${ROLES[p.role].name}${p.pick && p.pick !== NO_ONE ? `, picking ${esc(byId(p.pick).name)}` : ""}</td></tr>`)
    .join("");
  return `${haunting}<h2>Who is who</h2><p>Only the dead can see this. Take it to the grave.</p><table class="tally">${rows}</table>`;
}

const lastWords = (person) => (person.lastWords ? `<blockquote><small>Last words</small>${esc(person.lastWords)}</blockquote>` : "");

function hostTools() {
  if (!view.isHost) {
    return view.hostOnline ? "" : `<h2>${esc(view.host)}’s phone is asleep</h2><p>${esc(view.host)} is the host. If they are away, you can run the game instead.</p>${button("takeOver", "Take over as host", { plain: true })}`;
  }
  const claims = view.claims
    .map((c) => `<h2>${esc(c.name)} wants to rejoin on another phone</h2>${button("allow", `Let ${esc(c.name)} back in`, { value: c.id })}${button("refuse", "Not them", { value: c.id, plain: true })}`)
    .join("");
  const waiting = ["roles", "night", "vote"].includes(view.phase)
    ? button("next", "Move on without waiting", { plain: true })
    : "";
  const others = view.players.filter((p) => !p.out);
  return `${claims}
    <details id="host">
      <summary>Host controls</summary>
      ${waiting}
      <label for="gone">Someone had to leave</label>
      <select id="gone"><option value="">Choose who</option>${others.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join("")}</select>
      ${button("gone", "Take them out of the game", { plain: true })}
    </details>`;
}

const hostStep = (label, waiting) =>
  view.isHost ? button("next", label) : `<p class="status">${esc(view.host)} is the host and will ${waiting}.</p>`;

function waitingLine() {
  const names = view.waitingFor.filter((name) => name !== view.me.name).map(esc);
  if (!names.length) return "";
  return names.length > 4 ? `Waiting for ${names.length} people.` : `Waiting for ${listNames(names)}.`;
}

function chooser(lockLabel) {
  const { pick, targets } = view.me;
  const options = targets
    .map((id) => {
      const name = id === NO_ONE ? "No one" : id === view.me.id ? "You" : esc(byId(id).name);
      const partners = view.phase === "night"
        ? view.players.filter((p) => p.id !== view.me.id && p.pick === id).map((p) => esc(p.name))
        : [];
      return `<li class="${id === NO_ONE ? "wide" : ""}"><button type="button" data-action="pick" data-value="${id}" aria-pressed="${pick?.target === id}"><span>${name}${partners.length ? `<small>${listNames(partners)}</small>` : ""}</span></button></li>`;
    })
    .join("");
  const status = pick?.locked ? `Locked in. ${waitingLine()}` : pick ? "Not final until you lock it in." : "";
  return `<ul class="names">${options}</ul>
    <p class="status" role="status">${status}</p>
    ${button("lock", pick?.locked ? "Locked in" : lockLabel, { disabled: !pick || pick.locked })}`;
}

function nightTask() {
  const { role } = view.me;
  if (role === "detective") return "Pick someone to investigate. The answer will be on your card in the morning.";
  if (view.quiet) return "Nobody dies tonight. Pick who you trust least. The top name is announced in the morning.";
  if (role === "killer") {
    const partners = view.players.some((p) => p.role === "killer" && !p.out && p.id !== view.me.id);
    return `Pick who dies.${partners ? " The other Killers’ picks show under the names. The most picked is murdered." : ""}`;
  }
  if (role === "doctor") return "Pick who to stitch up. You can’t pick the same person two nights running.";
  return "Pick who you trust least. The top name is announced in the morning.";
}

const outHeading = () => ({ killed: "You’re dead", buried: "You’re six feet under", left: "You’ve left the game" })[view.me.out];

const SCREENS = {
  lobby() {
    const count = view.players.length;
    const missing = view.minPlayers - count;
    return `
      <h1>${view.isHost ? "Gather your victims" : "You’re in"}</h1>
      <p>${view.isHost ? "Ask everyone to point their camera at this square, or send them the link." : "Pass it on. Anyone can scan this to join."}</p>
      <div class="invite">
        <div class="qr" role="img" aria-label="QR code to join">${qrFor(link())}</div>
        <p>Table code<strong>${view.code}</strong></p>
      </div>
      ${button("share", "Send the link", { plain: true })}
      <h2>${plural(count, "player")}</h2>
      ${people({ canRemove: view.isHost })}
      ${view.isHost
        ? button("start", missing > 0 ? `${plural(missing, "more player")} needed` : `Start with ${count}`, { disabled: missing > 0 })
        : `<p class="status">${esc(view.host)} will start the game.</p>${hostTools()}`}
      ${RULES}`;
  },

  roles() {
    const ready = view.me.pick?.locked;
    return `
      <h1>Your card is dealt</h1>
      <p class="lead">Hold the bar at the bottom of the screen to see it. Let go to hide it. Don’t let your neighbours look.</p>
      ${button("ready", ready ? "Ready" : "I’ve seen my card", { disabled: ready || !hasPeeked })}
      <p class="status" role="status">${ready ? waitingLine() : ""}</p>
      ${hostTools()}`;
  },

  night() {
    if (view.me.out) return `<h1>${outHeading()}</h1><p>It is night ${view.round}.</p>${afterlife()}${hostTools()}`;
    return `<h1>Night ${view.round}</h1><p>${nightTask()}</p>${chooser("Lock it in")}${hostTools()}`;
  },

  day() {
    const { fell, saved, whispers, haunted, quiet } = view.news;
    const you = fell?.id === view.me.id;
    const headline = fell
      ? you ? "You’re dead" : `${esc(fell.name)} is dead`
      : quiet ? "Everyone is still breathing" : "Nobody died";
    const detail = fell
      ? `${esc(fell.how)} ${you ? "You were" : "They were"} ${ROLES[fell.role].was}.`
      : quiet ? "The Killers spent the night getting to know each other. Tonight they start work."
      : saved ? "The Killers got to someone, but so did the Doctor. There was a lot of thread involved."
      : "The Killers couldn’t get it together.";
    const suspects = whispers.length ? `<p>Most suspected overnight: ${listNames(whispers.map(esc))}.</p>` : "";
    const curse = haunted
      ? `<div class="curse"><svg class="tile" aria-hidden="true"><use href="#skull"/></svg><p><strong>${esc(haunted.name)} is haunted</strong>Until the vote, they ${esc(haunted.curse)}.</p></div>`
      : "";
    return `
      <h1>${headline}</h1>
      <p class="lead">${detail}</p>${fell ? lastWords(fell) : ""}${suspects}${curse}
      <p class="timer" id="timer" role="timer"></p>
      <p>${view.me.out ? "Listen, but the dead don’t talk." : "Talk it over. Somebody here is lying."}</p>
      ${hostStep("Open the vote", "open the vote")}
      ${view.me.out ? afterlife() : `<h2>Still breathing</h2>${people()}`}
      ${whoIsOut()}
      ${hostTools()}`;
  },

  vote() {
    if (view.me.out) return `<h1>The table is voting</h1><p class="status">${waitingLine()}</p>${afterlife()}${hostTools()}`;
    return `<h1>Who do we bury?</h1><p>Votes stay hidden until everyone is done. If it’s a tie, nobody goes in the ground.</p>${chooser("Lock in my vote")}${hostTools()}`;
  },

  verdict() {
    const { sent, tie } = view.news;
    const you = sent?.id === view.me.id;
    const headline = sent ? you ? "You’ve been buried alive" : `${esc(sent.name)} is buried alive` : "Nobody gets buried";
    const was = sent && `${you ? "You were" : "They were"} ${ROLES[sent.role].was}`;
    const detail = !sent
      ? tie ? "The vote was tied. The hole was dug for nothing." : "The table chose mercy. We’ll see how that goes."
      : sent.role === "killer" ? `${was}. Good digging.`
      : sent.role === "martyr" ? `${was}, so this is exactly what ${you ? "you" : "they"} wanted. ${you ? "You win" : "They win"}. Everyone else plays on.`
      : `${was}. Oops.`;
    return `
      <h1>${headline}</h1>
      <p class="lead">${detail}</p>${sent ? lastWords(sent) : ""}
      ${hostStep("Start the next night", "start the next night")}
      ${tally()}
      ${view.me.out ? afterlife() : ""}
      ${hostTools()}`;
  },

  over() {
    const story = view.history
      .map((h) => {
        const who = h.name && `${esc(h.name)} (${ROLES[h.role].name})`;
        if (h.kind === "left") return `${who} fled.`;
        if (h.kind === "vote") return `Day ${h.round}: ${who ? `${who} was buried alive.` : "nobody was buried."}`;
        return `Night ${h.round}: ${who ? `${who} died. ${esc(h.how)}` : h.saved ? "the Doctor saved someone." : "nobody died."}`;
      })
      .map((line) => `<li>${line}</li>`)
      .join("");
    const guests = view.winner === "guests";
    const martyr = view.history.find((h) => h.kind === "vote" && h.role === "martyr");
    return `
      <h1>${guests ? "The guests survive" : "The Killers win"}</h1>
      <p class="lead">${guests ? "Every Killer has been dealt with. Some of you even made it to dessert." : "There aren’t enough of you left to stop them. Dessert is theirs."}${martyr ? ` ${esc(martyr.name)} the Martyr got buried, so they win too.` : ""}</p>
      ${view.isHost ? button("again", "Play again") : `<p class="status">${esc(view.host)} can start another game.</p>`}
      <h2>Who was who</h2>
      <table class="tally">${["killer", "detective", "doctor", "martyr", "guest"]
        .map((role) => [role, view.players.filter((p) => p.role === role)])
        .filter(([, players]) => players.length)
        .map(([role, players]) => `<tr><th scope="row">${players.length > 1 ? ROLES[role].plural : ROLES[role].name}</th><td>${listNames(players.map((p) => esc(p.name)))}</td></tr>`)
        .join("")}</table>
      <h2>What happened</h2>
      <ol class="story">${story}</ol>
      ${view.isHost ? "" : hostTools()}`;
  },
};

function tally() {
  const groups = new Map();
  for (const { from, to } of view.news.votes) {
    const key = to ?? "No one";
    groups.set(key, [...(groups.get(key) ?? []), esc(from)]);
  }
  const rows = [...groups]
    .sort((a, b) => b[1].length - a[1].length)
    .map(([to, from]) => `<tr><th scope="row">${esc(to)}, ${from.length}</th><td>${listNames(from)}</td></tr>`)
    .join("");
  return `<h2>How everyone voted</h2><table class="tally">${rows}</table>`;
}

function qrFor(text) {
  if (!qr) {
    import("./qr.js").then(({ renderSVG }) => {
      qr = renderSVG(text, { border: 1, blackColor: "#1a0b2e" });
      render();
    });
  }
  return qr;
}

function tick() {
  const timer = document.querySelector("#timer");
  if (!timer || talkEndsAt === null) return;
  const left = Math.max(0, Math.ceil((talkEndsAt - Date.now()) / 1000));
  timer.textContent = left ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` : "Time to vote";
}
setInterval(tick, 500);

/* The secret card */

function drawCard() {
  const { role, notes } = view.me;
  const partners = view.players.filter((p) => p.role === "killer" && p.id !== view.me.id);
  const extra = role === "killer"
    ? partners.length ? `<p>With you: ${listNames(partners.map((p) => esc(p.name)))}.</p>` : "<p>You work alone.</p>"
    : notes.length
      ? `<ul>${notes.map((n) => `<li>${esc(n.name)} ${n.killer ? "is a Killer" : "is not a Killer"}</li>`).join("")}</ul>`
      : "";
  const html = `${tile(role)}<h2>${ROLES[role].name}</h2><p>${ROLES[role].does}</p>${extra}`;
  if (card.dataset.html === html) return;
  card.dataset.html = html;
  card.innerHTML = html;
}

function openCard() {
  if (peek.hidden) return;
  card.hidden = false;
  peek.setAttribute("aria-expanded", "true");
  peek.textContent = "Let go to hide";
  if (!hasPeeked) {
    hasPeeked = true;
    render();
  }
}

function closeCard() {
  if (card.hidden) return;
  card.hidden = true;
  peek.setAttribute("aria-expanded", "false");
  peek.textContent = "Hold to see your card";
}

peek.addEventListener("pointerdown", (event) => {
  peek.setPointerCapture(event.pointerId);
  openCard();
});
for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) peek.addEventListener(type, closeCard);
peek.addEventListener("contextmenu", (event) => event.preventDefault());
// A click with no pointer comes from a keyboard or a screen reader, which can't hold, so it toggles.
peek.addEventListener("click", (event) => {
  if (event.detail !== 0) return;
  if (card.hidden) openCard();
  else closeCard();
});
addEventListener("blur", closeCard);

/* Input */

const ACTIONS = {
  pick: (target) => send({ type: "pick", target, locked: false, phase: view.phase, round: view.round }),
  lock: () => send({ type: "pick", target: view.me.pick.target, locked: true, phase: view.phase, round: view.round }),
  haunt: (target) => send({ type: "haunt", target }),
  ready: () => send({ type: "ready" }),
  start: () => send({ type: "start" }),
  next: () => send({ type: "next", phase: view.phase }),
  again: () => send({ type: "again" }),
  takeOver: () => send({ type: "takeOver" }),
  remove: (target) => send({ type: "remove", target }),
  allow: (target) => send({ type: "answerClaim", target, allow: true }),
  refuse: (target) => send({ type: "answerClaim", target, allow: false }),
  gone() {
    const target = document.querySelector("#gone").value;
    if (target) send({ type: "remove", target });
    else complain("Choose who had to leave.");
  },
  async share() {
    try {
      if (navigator.share) return await navigator.share({ title: "Dead by Dessert", url: link() });
      await navigator.clipboard.writeText(link());
      complain("Link copied.");
    } catch (error) {
      if (error.name !== "AbortError") complain(link());
    }
  },
};

screen.addEventListener("click", (event) => {
  const target = event.target.closest("[data-action]");
  if (target && !target.disabled) ACTIONS[target.dataset.action](target.dataset.value);
});

const FORMS = {
  async create(form) {
    const submit = form.querySelector("button");
    submit.disabled = true;
    try {
      const response = await fetch(API, { method: "POST" });
      if (!response.ok) throw new Error(`Status ${response.status}`);
      sit((await response.json()).code, seat(form));
    } catch {
      submit.disabled = false;
      complain("Couldn’t start a game. Check your signal and try again.");
    }
  },
  code(form) {
    const value = form.querySelector("#code").value.trim().toUpperCase();
    if (!/^[A-Z]{4}$/.test(value)) return complain("A code has four letters.");
    sit(value, null);
  },
  join(form) {
    send({ type: "join", token, ...seat(form) });
  },
};

/** What someone typed to join, remembered for next time. The form for getting a seat back has no last words. */
function seat(form) {
  const { name, words } = form.elements;
  store.set("mafia-name", name.value.trim());
  if (words) store.set("mafia-words", words.value.trim());
  return { name: name.value, lastWords: words?.value };
}

function sit(newCode, person) {
  code = newCode;
  qr = "";
  joinAs = person;
  history.replaceState(null, "", `?g=${code}`);
  connect();
  render();
}

screen.addEventListener("submit", (event) => {
  event.preventDefault();
  FORMS[event.target.dataset.form](event.target);
});

connect();
render();

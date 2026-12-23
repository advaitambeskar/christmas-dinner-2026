const API = "/mafia/api/games";
const NO_ONE = "none";
const PING_MS = 10_000;

const ROLES = {
  humbug: {
    name: "Humbug",
    plural: "Humbugs",
    tile: "on-red white-green",
    does: "Each night, the Humbugs together choose a guest to put in a food coma. By day, act innocent.",
  },
  snoop: {
    name: "Snoop",
    plural: "Snoops",
    tile: "on-green pink-red",
    does: "Each night, pick one person and find out if they are a Humbug.",
  },
  coffee: {
    name: "Coffee maker",
    plural: "Coffee makers",
    tile: "on-pink red-green",
    does: "Each night, pick one person to keep awake. If the Humbugs chose them too, they are safe.",
  },
  guest: {
    name: "Guest",
    plural: "Guests",
    tile: "on-pink green-red",
    does: "You have no special power. Listen, argue, and vote out the Humbugs.",
  },
};

const OUT = { coma: "food coma", washing: "washing up", left: "went home" };

const screen = document.querySelector("#screen");
const notice = document.querySelector("#notice");
const card = document.querySelector("#card");
const peek = document.querySelector("#peek");

let code = readCode();
let socket = null;
let retry = 0;
let view = null; // what the server says this player may see
let door = null; // set when connected but without a seat
let joinName = null; // sent once the connection opens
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

const token = store.get("humbug-token") ?? crypto.randomUUID();
store.set("humbug-token", token);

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
    current.send(JSON.stringify(joinName ? { type: "join", token, name: joinName } : { type: "hello", token }));
    joinName = null;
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
const tile = (role) => `<svg class="${ROLES[role].tile}" aria-hidden="true"><use href="#${role}"/></svg>`;
const byId = (id) => view.players.find((p) => p.id === id);
const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

function button(action, label, { plain = false, disabled = false, value = "" } = {}) {
  return `<button type="button" class="button${plain ? " plain" : ""}" data-action="${action}" data-value="${esc(value)}"${disabled ? " disabled" : ""}>${label}</button>`;
}

function render() {
  const phase = view?.phase;
  const html = view ? SCREENS[phase]() : door ? doorScreen() : code ? "<h1>Humbug</h1><p>Finding your table…</p>" : homeScreen();

  document.body.dataset.room = phase ?? "home";
  document.body.toggleAttribute("data-playing", Boolean(view) && !["lobby", "over"].includes(phase));
  const colour = getComputedStyle(document.body).getPropertyValue("--room").trim();
  document.querySelector('meta[name="theme-color"]').content = phase && phase !== "lobby" ? colour : "#d4213d";

  notice.textContent = problem || (offline ? "Reconnecting…" : "");
  notice.hidden = !notice.textContent;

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
  <input id="name" name="name" maxlength="16" autocomplete="given-name" autocapitalize="words" enterkeyhint="go" required value="${esc(store.get("humbug-name") ?? "")}">`;

const RULES = `
  <details id="rules">
    <summary>How to play</summary>
    <p>A few people at the table are secretly Humbugs, out to spoil dinner. Everyone else has to find them.</p>
    <p><strong>At night</strong>, everyone looks at their own phone and picks a name, so nobody can tell who is up to something. The Humbugs put one guest in a food coma. The first night is quiet.</p>
    <p><strong>By day</strong>, everyone talks. Then you all vote, and one person is sent to do the washing up.</p>
    <p>Whoever is out shows their card and stops playing. The guests win when every Humbug is out. The Humbugs win when they are half of those left.</p>
    <ul class="roles">
      ${Object.entries(ROLES).map(([id, role]) => `<li>${tile(id)}<div><strong>${role.name}</strong>${role.does}</div></li>`).join("")}
    </ul>
  </details>`;

function homeScreen() {
  return `
    <h1>Humbug</h1>
    <p>A game of secret roles for the Christmas table. Everyone plays on their own phone.</p>
    <form data-form="create">
      ${nameField("Your name")}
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
    <h1>You’re invited to play Humbug</h1>
    <p>Table ${code}</p>
    <form data-form="join">${nameField("Your name")}<button class="button">Join</button></form>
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
  return rows.length ? `<h2>Out</h2><table class="tally">${rows.join("")}</table>` : "";
}

/** Shown to everyone who is out. Only they get the roles from the server. */
function sofa() {
  const rows = view.players
    .filter((p) => !p.out)
    .map((p) => `<tr><th scope="row">${esc(p.name)}</th><td>${ROLES[p.role].name}${p.pick && p.pick !== NO_ONE ? `, picking ${esc(byId(p.pick).name)}` : ""}</td></tr>`)
    .join("");
  return `<h2>Who is who</h2><p>Only people who are out can see this. Don’t give it away.</p><table class="tally">${rows}</table>`;
}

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
  if (role === "snoop") return "Pick someone to snoop on. The answer will be on your card in the morning.";
  if (view.quiet) return "Nobody falls tonight. Pick who you trust least. The top name is announced in the morning.";
  if (role === "humbug") {
    const partners = view.players.some((p) => p.role === "humbug" && !p.out && p.id !== view.me.id);
    return `Pick who gets a fourth helping.${partners ? " The other Humbugs’ picks show under the names. The most picked falls." : ""}`;
  }
  if (role === "coffee") return "Pick who to keep awake. You can’t pick the same person two nights running.";
  return "Pick who you trust least. The top name is announced in the morning.";
}

const outHeading = () =>
  ({ coma: "You’re in a food coma", washing: "You’re on washing up", left: "You’ve left the game" })[view.me.out];

const SCREENS = {
  lobby() {
    const count = view.players.length;
    const missing = view.minPlayers - count;
    return `
      <h1>${view.isHost ? "Gather the table" : "You’re in"}</h1>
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
    if (view.me.out) return `<h1>${outHeading()}</h1><p>It is night ${view.round}.</p>${sofa()}${hostTools()}`;
    return `<h1>Night ${view.round}</h1><p>${nightTask()}</p>${chooser("Lock it in")}${hostTools()}`;
  },

  day() {
    const { fell, saved, whispers, quiet } = view.news;
    const headline = fell
      ? fell.id === view.me.id ? "You’re in a food coma" : `${esc(fell.name)} is in a food coma`
      : quiet ? "A quiet first night" : "Everyone made it to morning";
    const detail = fell
      ? `${fell.id === view.me.id ? "You were" : "They were"} a ${ROLES[fell.role].name}.`
      : saved ? "Someone was offered a fourth helping, but strong coffee kept them awake." : "Nobody was put to sleep.";
    const suspects = whispers.length ? `<p>Most suspected overnight: ${listNames(whispers.map(esc))}.</p>` : "";
    return `
      <h1>${headline}</h1>
      <p class="lead">${detail}</p>${suspects}
      <p class="timer" id="timer" role="timer"></p>
      <p>${view.me.out ? "Listen, but stay out of it." : "Talk it over. Who is a Humbug?"}</p>
      ${hostStep("Open the vote", "open the vote")}
      ${view.me.out ? sofa() : `<h2>Still in</h2>${people()}`}
      ${whoIsOut()}
      ${hostTools()}`;
  },

  vote() {
    if (view.me.out) return `<h1>The table is voting</h1><p class="status">${waitingLine()}</p>${sofa()}${hostTools()}`;
    return `<h1>Who does the washing up?</h1><p>Votes stay hidden until everyone is done. A tie sends no one.</p>${chooser("Lock in my vote")}${hostTools()}`;
  },

  verdict() {
    const { sent, tie } = view.news;
    const headline = sent
      ? sent.id === view.me.id ? "You’re on washing up" : `${esc(sent.name)} is on washing up`
      : "Nobody is sent away";
    const detail = sent
      ? `${sent.id === view.me.id ? "You were" : "They were"} a ${ROLES[sent.role].name}.`
      : tie ? "The vote was tied." : "The table chose no one.";
    return `
      <h1>${headline}</h1>
      <p class="lead">${detail}</p>
      ${hostStep("Start the next night", "start the next night")}
      ${tally()}
      ${view.me.out ? sofa() : ""}
      ${hostTools()}`;
  },

  over() {
    const story = view.history
      .map((h) => {
        const who = h.name && `${esc(h.name)} (${ROLES[h.role].name})`;
        if (h.kind === "left") return `${who} went home.`;
        if (h.kind === "vote") return `Day ${h.round}: ${who ? `${who} was sent to wash up.` : "nobody was sent away."}`;
        return `Night ${h.round}: ${who ? `${who} fell into a food coma.` : h.saved ? "coffee saved the Humbugs’ pick." : "nobody fell."}`;
      })
      .map((line) => `<li>${line}</li>`)
      .join("");
    const guests = view.winner === "guests";
    return `
      <h1>${guests ? "The guests win" : "The Humbugs win"}</h1>
      <p class="lead">${guests ? "Every Humbug has been found. Dinner is saved." : "There aren’t enough guests left to stop them."}</p>
      ${view.isHost ? button("again", "Play again") : `<p class="status">${esc(view.host)} can start another game.</p>`}
      <h2>Who was who</h2>
      <table class="tally">${["humbug", "snoop", "coffee", "guest"]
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
      qr = renderSVG(text, { border: 1, blackColor: "#4a0716" });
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
  const partners = view.players.filter((p) => p.role === "humbug" && p.id !== view.me.id);
  const extra = role === "humbug"
    ? partners.length ? `<p>With you: ${listNames(partners.map((p) => esc(p.name)))}.</p>` : "<p>You are the only Humbug.</p>"
    : notes.length
      ? `<ul>${notes.map((n) => `<li>${esc(n.name)} ${n.humbug ? "is a Humbug" : "is not a Humbug"}</li>`).join("")}</ul>`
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
      if (navigator.share) return await navigator.share({ title: "Humbug", url: link() });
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
      sit((await response.json()).code, form.elements.name.value);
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
    store.set("humbug-name", form.elements.name.value.trim());
    send({ type: "join", token, name: form.elements.name.value });
  },
};

function sit(newCode, name) {
  code = newCode;
  qr = "";
  joinName = name;
  if (name) store.set("humbug-name", name.trim());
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

import { DurableObject } from "cloudflare:workers";
import { act, coop, newGame, parse, teamOf, viewOf } from "../../docs/save-the-dinner/rules.js";

const KEEP_MS = 12 * 60 * 60 * 1000;
const MAX_CONNECTIONS = 60;
// Phones ping every 10 seconds. One that has missed three is asleep or gone, even if its connection looks open.
const SILENT_MS = 35 * 1000;

/** One game of Save the Dinner played on several phones, with one shared pile of used words. */
export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.game = ctx.storage.kv.get("game") ?? null;
    this.teams = ctx.storage.kv.get("teams") ?? {}; // phone token: team number
    this.cards = null;
    // Answered without waking the object, so phones can check their connection for free.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  create(settings) {
    if (this.game) return false;
    this.game = newGame(settings);
    this.save();
    return true;
  }

  save() {
    this.ctx.storage.kv.put("game", this.game);
    this.ctx.storage.kv.put("teams", this.teams);
    this.ctx.storage.setAlarm(Date.now() + KEEP_MS);
  }

  /** Forget the game once nobody has touched it for a while. */
  async alarm() {
    for (const socket of this.ctx.getWebSockets()) socket.close(4004, "This game has ended.");
    this.game = null;
    this.teams = {};
    await this.ctx.storage.deleteAll();
  }

  async fetch() {
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    if (!this.game) server.close(4004, "No game has that code.");
    else if (this.ctx.getWebSockets().length > MAX_CONNECTIONS) server.close(4008, "Too many phones are connected.");
    return new Response(null, { status: 101, webSocket: client });
  }

  /** The same words.txt the page reads, so there is one list to edit. */
  async loadCards() {
    if (this.cards) return;
    const response = await this.env.ASSETS.fetch("https://assets/save-the-dinner/words.txt");
    if (!response.ok) throw new Error(`words.txt answered ${response.status}`);
    this.cards = parse(await response.text()).cards;
  }

  async webSocketMessage(socket, data) {
    if (typeof data !== "string" || data.length > 4000) return;
    let message;
    try {
      message = JSON.parse(data);
    } catch {
      return;
    }
    if (!message || typeof message !== "object") return;
    await this.loadCards();
    if (!this.game) return;

    if (message.type === "hello") {
      const { token } = message;
      if (typeof token !== "string" || token.length < 20 || token.length > 60) return;
      // Phones are remembered by token, so a reload or a lost signal returns to the same team.
      socket.serializeAttachment({ token });
    } else {
      const token = tokenOf(socket);
      if (!token) return;
      if (message.type === "team") {
        if ([0, 1, 2, 3].includes(message.team)) this.teams[token] = message.team;
      } else if (this.may(token, message)) {
        act(this.game, message, { now: Date.now(), cards: this.cards, by: token });
      }
      this.save();
    }
    this.broadcast();
  }

  /** The team a phone is on, or null if it has not picked one that is playing. */
  teamFor(token) {
    const team = this.teams[token];
    return team < this.game.set.count ? team : null;
  }

  mayGive(token, online) {
    if (coop(this.game)) return true;
    const team = teamOf(this.game);
    // A team whose phones have all gone can borrow one.
    return this.teamFor(token) === team || ![...online].some((t) => this.teamFor(t) === team);
  }

  seesCard(token) {
    if (token === this.game.giver) return true;
    // The other teams see the card so they can listen for forbidden words.
    return !coop(this.game) && this.teamFor(token) !== null && this.teamFor(token) !== teamOf(this.game);
  }

  may(token, { type, r }) {
    if (type === "light") return this.mayGive(token, this.online());
    if (type === "answer") return token === this.game.giver || (r === "buzz" && this.seesCard(token));
    return true;
  }

  online(except) {
    const sockets = this.ctx.getWebSockets().filter((s) => {
      if (s === except || s.readyState !== WebSocket.OPEN) return false;
      const lastPing = this.ctx.getWebSocketAutoResponseTimestamp(s);
      return !lastPing || Date.now() - lastPing.getTime() < SILENT_MS;
    });
    return new Set(sockets.map(tokenOf).filter(Boolean));
  }

  broadcast(except) {
    const now = Date.now();
    const online = this.online(except);
    const phones = this.game.set.names.map((_, i) => [...online].filter((t) => this.teamFor(t) === i).length);
    for (const socket of this.ctx.getWebSockets()) {
      const token = tokenOf(socket);
      if (socket === except || socket.readyState !== WebSocket.OPEN || !token) continue;
      socket.send(JSON.stringify({
        ...viewOf(this.game, { now, seesCard: this.seesCard(token) }),
        phones,
        connected: online.size,
        team: this.teamFor(token),
        giving: token === this.game.giver,
        mayGive: this.mayGive(token, online),
      }));
    }
  }

  webSocketClose(socket) {
    if (this.game) this.broadcast(socket);
  }

  webSocketError(socket) {
    if (this.game) this.broadcast(socket);
  }
}

const tokenOf = (socket) => socket.deserializeAttachment()?.token;

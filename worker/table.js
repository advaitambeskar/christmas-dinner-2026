import { DurableObject } from "cloudflare:workers";
import { act, join, newGame, RuleError, viewFor } from "./game.js";

const KEEP_MS = 12 * 60 * 60 * 1000;
const MAX_CONNECTIONS = 60;
// Phones ping every 10 seconds. One that has missed three is asleep or gone, even if its connection looks open.
const SILENT_MS = 35 * 1000;

/** One game: its saved state and the phones connected to it. */
export class Table extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.game = ctx.storage.kv.get("game") ?? null;
    // Answered without waking the object, so phones can check their connection for free.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  create(code) {
    if (this.game) return false;
    this.game = newGame(code);
    this.save();
    return true;
  }

  save() {
    this.ctx.storage.kv.put("game", this.game);
    this.ctx.storage.setAlarm(Date.now() + KEEP_MS);
  }

  /** Forget the game, names included, once nobody has touched it for a while. */
  async alarm() {
    for (const socket of this.ctx.getWebSockets()) socket.close(4004, "This game has ended.");
    this.game = null;
    await this.ctx.storage.deleteAll();
  }

  fetch() {
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    if (!this.game) server.close(4004, "No game has that code.");
    else if (this.ctx.getWebSockets().length > MAX_CONNECTIONS) server.close(4008, "Too many phones are connected.");
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(socket, data) {
    if (!this.game || typeof data !== "string" || data.length > 1000) return;
    let message;
    try {
      message = JSON.parse(data);
    } catch {
      return;
    }
    if (!message || typeof message !== "object") return;

    try {
      this.handle(socket, message);
    } catch (error) {
      if (!(error instanceof RuleError)) throw error;
      socket.send(JSON.stringify({ type: "error", message: error.message }));
      return;
    }
    this.broadcast();
  }

  handle(socket, message) {
    if (message.type === "hello" || message.type === "join") {
      const token = message.token;
      if (typeof token !== "string" || token.length < 20 || token.length > 60) return;
      // Phones are remembered by token, so a reload or a lost signal returns to the same seat.
      socket.serializeAttachment({ token });
      if (message.type === "join" && !this.playerFor(socket)) {
        join(this.game, token, message.name, message.lastWords);
        this.save();
      }
      return;
    }
    const player = this.playerFor(socket);
    if (!player) return;
    act(this.game, player.id, message, { now: Date.now(), hostOnline: this.online().has(this.game.hostId) });
    this.save();
  }

  playerFor(socket) {
    const token = socket.deserializeAttachment()?.token;
    return token ? this.game.players.find((p) => p.token === token) : undefined;
  }

  online(except) {
    const sockets = this.ctx.getWebSockets().filter((s) => {
      if (s === except || s.readyState !== WebSocket.OPEN) return false;
      const lastPing = this.ctx.getWebSocketAutoResponseTimestamp(s);
      return !lastPing || Date.now() - lastPing.getTime() < SILENT_MS;
    });
    return new Set(sockets.map((s) => this.playerFor(s)?.id).filter(Boolean));
  }

  broadcast(except) {
    const context = { now: Date.now(), online: this.online(except) };
    for (const socket of this.ctx.getWebSockets()) {
      if (socket === except || socket.readyState !== WebSocket.OPEN) continue;
      const token = socket.deserializeAttachment()?.token;
      if (!token) continue;
      const player = this.playerFor(socket);
      const message = player
        ? { type: "game", game: viewFor(this.game, player.id, context) }
        : {
            type: "door",
            open: this.game.phase === "lobby",
            asking: this.game.claims.some((c) => c.token === token),
          };
      socket.send(JSON.stringify(message));
    }
  }

  webSocketClose(socket) {
    if (this.game) this.broadcast(socket);
  }

  webSocketError(socket) {
    if (this.game) this.broadcast(socket);
  }
}

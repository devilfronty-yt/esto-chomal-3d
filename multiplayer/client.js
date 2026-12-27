export class ChomalMultiplayerClient extends EventTarget {
  constructor({ apiBase, roomCode, playerId, token }) {
    super();
    this.apiBase = apiBase.replace(/\/$/, "");
    this.roomCode = roomCode;
    this.playerId = playerId;
    this.token = token;
    this.socket = null;
    this.closedByUser = false;
  }

  static async createRoom(apiBase, { playerCount = 4 } = {}) {
    const response = await fetch(`${apiBase.replace(/\/$/, "")}/api/rooms`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ playerCount })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "ROOM_CREATE_FAILED");
    return data;
  }

  static async joinRoom(apiBase, roomCode, displayName, sessionToken = "") {
    const response = await fetch(`${apiBase.replace(/\/$/, "")}/api/rooms/${encodeURIComponent(roomCode)}/join`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(sessionToken ? { authorization: `Bearer ${sessionToken}` } : {}) },
      body: JSON.stringify({ displayName })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "ROOM_JOIN_FAILED");
    return data;
  }

  async getSnapshot() {
    const response = await fetch(`${this.apiBase}/api/rooms/${encodeURIComponent(this.roomCode)}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "ROOM_SNAPSHOT_FAILED");
    return data;
  }

  connect() {
    if (this.socket && this.socket.readyState <= WebSocket.OPEN) return;
    this.closedByUser = false;
    const base = new URL(this.apiBase);
    base.protocol = base.protocol === "https:" ? "wss:" : "ws:";
    base.pathname = `${base.pathname.replace(/\/$/, "")}/api/rooms/${encodeURIComponent(this.roomCode)}/ws`;
    base.search = "";
    const socket = new WebSocket(base.toString());
    this.socket = socket;

    socket.addEventListener("open", () => {
      socket.send(JSON.stringify({ type: "auth", token: this.token }));
      this.dispatchEvent(new CustomEvent("connected"));
    });
    socket.addEventListener("message", (event) => {
      let packet;
      try { packet = JSON.parse(event.data); } catch {
        this.dispatchEvent(new CustomEvent("protocolerror", { detail: "INVALID_SERVER_JSON" }));
        return;
      }
      this.dispatchEvent(new CustomEvent(packet.type || "message", { detail: packet }));
    });
    socket.addEventListener("close", (event) => {
      this.dispatchEvent(new CustomEvent("disconnected", { detail: { code: event.code, reason: event.reason, intentional: this.closedByUser } }));
    });
    socket.addEventListener("error", () => this.dispatchEvent(new CustomEvent("connectionerror")));
    return socket;
  }

  send(packet) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) throw new Error("WEBSOCKET_NOT_CONNECTED");
    this.socket.send(JSON.stringify(packet));
  }

  setReady(ready) { this.send({ type: "ready", ready: Boolean(ready) }); }
  startGame() { this.send({ type: "start_game" }); }
  roll() { this.send({ type: "game_action", action: { type: "roll" } }); }
  move(tokenId, pair = false) { this.send({ type: "game_action", action: { type: "move", tokenId, pair } }); }
  ping() { this.send({ type: "ping" }); }

  disconnect() {
    this.closedByUser = true;
    if (this.socket) this.socket.close(1000, "Client left room");
    this.socket = null;
  }
}

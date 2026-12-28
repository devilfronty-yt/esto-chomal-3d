export class ChomalMultiplayerClient extends EventTarget {
  constructor({ apiBase, roomCode, playerId, token }) {
    super();
    this.apiBase = apiBase.replace(/\/$/, "");
    this.roomCode = roomCode;
    this.playerId = playerId;
    this.token = token;
    this.socket = null;
    this.closedByUser = false;
    this.snapshot = null;
    this.reconnectAttempts = 0;
    this.reconnectTimer = null;
    this.reconnectDeadline = 0;
    this.reconnectWindowMs = 60000;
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
    if (!this.reconnectDeadline) this.reconnectDeadline = Date.now() + this.reconnectWindowMs;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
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
      if (packet.snapshot) this.snapshot = packet.snapshot;
      if (packet.type === "error" && packet.code === "STALE_REVISION") {
        this.getSnapshot().then((snapshot) => {
          this.snapshot = snapshot;
          this.dispatchEvent(new CustomEvent("snapshot", { detail: snapshot }));
        }).catch(() => {});
      }
      if (packet.type === "error" && packet.code === "RECONNECT_EXPIRED") {
        this.reconnectDeadline = 0;
        if (this.socket === socket && socket.readyState < WebSocket.CLOSING) socket.close(4002, "Reconnect window expired");
        this.dispatchEvent(new CustomEvent("reconnectexpired"));
      }
      if (packet.type === "authenticated") {
        this.reconnectAttempts = 0;
        this.reconnectDeadline = 0;
        if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
      }
      this.dispatchEvent(new CustomEvent(packet.type || "message", { detail: packet }));
    });
    socket.addEventListener("close", (event) => {
      if (this.socket === socket) this.socket = null;
      const intentional = this.closedByUser;
      this.dispatchEvent(new CustomEvent("disconnected", { detail: { code: event.code, reason: event.reason, intentional } }));
      if (!intentional) {
        // A successful authentication clears the previous window. Start a fresh
        // grace window for every subsequent unexpected disconnect.
        if (!this.reconnectDeadline) this.reconnectDeadline = Date.now() + this.reconnectWindowMs;
        if (Date.now() < this.reconnectDeadline) this.scheduleReconnect();
        else this.dispatchEvent(new CustomEvent("reconnectexpired"));
      }
    });
    socket.addEventListener("error", () => this.dispatchEvent(new CustomEvent("connectionerror")));
    return socket;
  }

  send(packet) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) throw new Error("WEBSOCKET_NOT_CONNECTED");
    this.socket.send(JSON.stringify(packet));
  }

  scheduleReconnect() {
    if (this.reconnectTimer || this.closedByUser) return;
    const remaining = this.reconnectDeadline - Date.now();
    if (remaining <= 0) {
      this.dispatchEvent(new CustomEvent("reconnectexpired"));
      return;
    }
    const delay = Math.min(1000 * (2 ** this.reconnectAttempts), 8000, remaining);
    this.reconnectAttempts += 1;
    this.dispatchEvent(new CustomEvent("reconnecting", { detail: { attempt: this.reconnectAttempts, delay, remaining } }));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.closedByUser && Date.now() < this.reconnectDeadline) this.connect();
      else this.dispatchEvent(new CustomEvent("reconnectexpired"));
    }, delay);
  }

  setReady(ready) { this.send({ type: "ready", ready: Boolean(ready) }); }
  startGame() { this.send({ type: "start_game" }); }
  sendGameAction(action) {
    const revision = Number(this.snapshot?.state?.revision);
    if (!Number.isInteger(revision)) throw new Error("ROOM_REVISION_UNAVAILABLE");
    const actionId = crypto.randomUUID().replace(/-/g, "");
    this.send({ type: "game_action", actionId, expectedRevision: revision, action });
  }
  roll() { this.sendGameAction({ type: "roll" }); }
  move(tokenId, pair = false) { this.sendGameAction({ type: "move", tokenId, pair }); }
  ping() { this.send({ type: "ping" }); }

  disconnect() {
    this.closedByUser = true;
    this.reconnectDeadline = 0;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    if (this.socket) this.socket.close(1000, "Client left room");
    this.socket = null;
  }
}

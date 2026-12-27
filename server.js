const http = require("http");
const { WebSocketServer, WebSocket } = require("ws");

const PORT = process.env.PORT || 3000;
const server = http.createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ ok: true, service: "reefstrike-multiplayer" }));
  }
  res.writeHead(200, { "content-type": "text/plain" });
  res.end("Reefstrike multiplayer lobby server is online. WebSocket endpoint: /ws");
});

const wss = new WebSocketServer({ server, path: "/ws" });
const rooms = new Map();
const makeCode = () => Math.random().toString(36).slice(2, 8).toUpperCase();
const send = (ws, data) => {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data));
};
const roster = room => ({
  type: "roster",
  code: room.code,
  hostId: room.hostId,
  players: [...room.players.values()].map(p => ({
    id: p.id, name: p.name, team: p.team, slot: p.slot, host: p.id === room.hostId
  }))
});
function broadcast(room, data) {
  for (const p of room.players.values()) send(p.ws, data);
}
function leave(ws) {
  const room = rooms.get(ws.roomCode);
  if (!room) return;
  room.players.delete(ws.playerId);
  if (room.players.size === 0) rooms.delete(room.code);
  else {
    if (room.hostId === ws.playerId) room.hostId = room.players.keys().next().value;
    broadcast(room, roster(room));
  }
  ws.roomCode = null;
  ws.playerId = null;
}
wss.on("connection", ws => {
  ws.on("message", raw => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return send(ws, { type: "error", message: "Invalid message." }); }

    if (msg.type === "create") {
      leave(ws);
      let code = makeCode();
      while (rooms.has(code)) code = makeCode();
      const room = { code, hostId: null, players: new Map() };
      const id = cryptoId();
      room.hostId = id;
      room.players.set(id, { id, ws, name: cleanName(msg.name), team: "Blue", slot: 0 });
      rooms.set(code, room);
      ws.roomCode = code; ws.playerId = id;
      send(ws, { type: "joined", code, playerId: id });
      broadcast(room, roster(room));
      return;
    }

    if (msg.type === "join") {
      leave(ws);
      const code = String(msg.code || msg.roomCode || "").trim().toUpperCase();
      const room = rooms.get(code);
      if (!room) return send(ws, { type: "error", message: "Room not found." });
      if (room.players.size >= 8) return send(ws, { type: "error", message: "Room is full (8/8)." });
      const slot = [...room.players.values()].length;
      const id = cryptoId();
      room.players.set(id, { id, ws, name: cleanName(msg.name), team: slot < 4 ? "Blue" : "Red", slot });
      ws.roomCode = code; ws.playerId = id;
      send(ws, { type: "joined", code, playerId: id });
      broadcast(room, roster(room));
      return;
    }

    if (msg.type === "leave") { leave(ws); return; }
    const room = rooms.get(ws.roomCode);
    if (!room) return;
    if (msg.type === "chat") {
      const text = String(msg.text || "").slice(0, 160);
      broadcast(room, { type: "chat", playerId: ws.playerId, text });
    }
    // Reserved for authoritative gameplay synchronization in the next phase.
    if (msg.type === "input" || msg.type === "snapshot") {
      if (msg.type === "snapshot" && ws.playerId !== room.hostId) return;
      broadcast(room, { ...msg, playerId: ws.playerId });
    }
  });
  ws.on("close", () => leave(ws));
});
function cleanName(value) {
  return String(value || "Player").replace(/[^a-zA-Z0-9 _-]/g, "").trim().slice(0, 16) || "Player";
}
function cryptoId() { return Math.random().toString(36).slice(2) + Date.now().toString(36); }

server.listen(PORT, "0.0.0.0", () => console.log("Reefstrike server listening on " + PORT));

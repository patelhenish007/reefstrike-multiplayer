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
const DEFAULT_GAME_SETTINGS = { map: 0, puck: 0, mins: 5, mGrav: 1, mBall: 0, mPow: 0, mBoost: 0, items: 0 };
const cleanGameSettings = (value, current = DEFAULT_GAME_SETTINGS) => {
  const input = value && typeof value === "object" ? value : {};
  const pick = (key, allowed) => allowed.includes(Number(input[key])) ? Number(input[key]) : current[key];
  return {
    map: pick("map", [0, 2, 3, 4, 5]),
    puck: pick("puck", [0, 1]),
    mins: pick("mins", [2, 5]),
    mGrav: pick("mGrav", [0, 1, 2]),
    mBall: pick("mBall", [0, 1, 2]),
    mPow: pick("mPow", [0, 1, 2]),
    mBoost: pick("mBoost", [0, 1]),
    items: pick("items", [0, 1])
  };
};
const roster = room => ({
  type: "roster",
  code: room.code,
  hostId: room.hostId,
  matchSize: room.matchSize || 1,
  settings: room.gameSettings || DEFAULT_GAME_SETTINGS,
  players: [...room.players.values()].map(p => ({
    id: p.id, name: p.name, team: p.team, slot: p.slot, host: p.id === room.hostId
  }))
});
function broadcast(room, data) {
  for (const p of room.players.values()) send(p.ws, data);
}
function leave(ws) {
  const room = rooms.get(ws.roomCode);
  if (!room) { ws.roomCode = null; ws.playerId = null; return; }
  const wasHost = room.hostId === ws.playerId;
  if (room.started && wasHost) {
    broadcast(room, { type: "host_left", message: "The host left. This match has ended." });
    rooms.delete(room.code);
    for (const p of room.players.values()) { p.ws.roomCode = null; p.ws.playerId = null; }
    ws.roomCode = null; ws.playerId = null;
    return;
  }
  room.players.delete(ws.playerId);
  if (room.players.size === 0) rooms.delete(room.code);
  else {
    if (wasHost) room.hostId = room.players.keys().next().value;
    broadcast(room, room.started ? { ...roster(room), type: "player_left" } : roster(room));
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
      const room = { code, hostId: null, players: new Map(), matchSize: 2, gameSettings: { ...DEFAULT_GAME_SETTINGS }, started: false };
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
      if (room.players.size >= 12) return send(ws, { type: "error", message: "Room is full (12/12)." });
      if (room.started) return send(ws, { type: "error", message: "Match already started." });
      const slot = [...room.players.values()].length;
      const blueCount = [...room.players.values()].filter(p => p.team === "Blue").length;
      const redCount = [...room.players.values()].filter(p => p.team === "Red").length;
      const team = blueCount <= redCount ? "Blue" : "Red";
      const id = cryptoId();
      room.players.set(id, { id, ws, name: cleanName(msg.name), team, slot });
      ws.roomCode = code; ws.playerId = id;
      send(ws, { type: "joined", code, playerId: id });
      broadcast(room, roster(room));
      return;
    }

    if (msg.type === "team") {
      const room = rooms.get(ws.roomCode);
      if (!room || room.started) return;
      // Players may change only their own team. Host privileges are reserved for removing players.
      const targetId = ws.playerId;
      const target = room.players.get(targetId);
      if (!target) return;
      const team = msg.team === "Red" ? "Red" : "Blue";
      const count = [...room.players.values()].filter(p => p.team === team && p.id !== targetId).length;
      if (count >= 6) return send(ws, { type: "error", message: team + " team is full (6/6)." });
      target.team = team;
      broadcast(room, roster(room));
      return;
    }
    if (msg.type === "kick") {
      const room = rooms.get(ws.roomCode);
      if (!room || ws.playerId !== room.hostId || room.started) return;
      const target = room.players.get(String(msg.targetId || ""));
      if (!target || target.id === room.hostId) return;
      send(target.ws, { type: "kicked", message: "The host removed you from the room." });
      leave(target.ws);
      return;
    }
    if (msg.type === "settings") {
      const room = rooms.get(ws.roomCode);
      if (!room || ws.playerId !== room.hostId || room.started) return;
      if (msg.matchSize !== undefined) {
        const size = Number(msg.matchSize);
        if (![1,2,3,4,6].includes(size)) return send(ws, { type: "error", message: "Invalid match size." });
        room.matchSize = size;
      }
      if (msg.settings !== undefined) room.gameSettings = cleanGameSettings(msg.settings, room.gameSettings);
      broadcast(room, roster(room));
      return;
    }
    if (msg.type === "start") {
      const room = rooms.get(ws.roomCode);
      if (!room || ws.playerId !== room.hostId || room.started) return;
      const size = room.matchSize || 1;
      const blue = [...room.players.values()].filter(p => p.team === "Blue").length;
      const red = [...room.players.values()].filter(p => p.team === "Red").length;
      if (blue < 1 || red < 1) return send(ws, { type: "error", message: "A real player is required on both Blue and Red teams. No bots are added." });
      if (blue > size || red > size) return send(ws, { type: "error", message: "Too many players for the selected match size." });
      room.started = true;
      const teamSlots = { Blue: 0, Red: 0 };
      const players = [...room.players.values()].map(p => {
        const teamSlot = teamSlots[p.team]++;
        return { id: p.id, name: p.name, team: p.team, carIndex: teamSlot * 2 + (p.team === "Red" ? 1 : 0) };
      });
      broadcast(room, { type: "match_start", matchSize: size, settings: room.gameSettings || DEFAULT_GAME_SETTINGS, solo: room.players.size === 1, hostId: room.hostId, players });
      return;
    }
    if (msg.type === "leave") { leave(ws); return; }
    const room = rooms.get(ws.roomCode);
    if (!room) return;
    if (msg.type === "chat") {
      const text = String(msg.text || "").slice(0, 160);
      broadcast(room, { type: "chat", playerId: ws.playerId, text });
    }
    // Relay host-authoritative gameplay input and snapshots for the active match.
    if (msg.type === "input" || msg.type === "snapshot") {
      if (!room.started) return;
      if (msg.type === "snapshot" && ws.playerId !== room.hostId) return;
      if (msg.type === "input" && !room.players.has(ws.playerId)) return;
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

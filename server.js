//==============================================================
// DUCK CITY | LIVE MONITOR API V2
// Node.js + Express + WebSocket
// Receives server-observed Roblox player positions and broadcasts live.
//==============================================================
"use strict";

const express = require("express");
const helmet = require("helmet");
const path = require("path");
const crypto = require("crypto");
const http = require("http");
const { WebSocketServer, WebSocket } = require("ws");

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

app.disable("x-powered-by");
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "256kb" }));
app.use(express.static(path.join(__dirname, "public")));

const PORT = Number(process.env.PORT || 10000);
const ROBLOX_SECRET = process.env.ROBLOX_API_SECRET || "";
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || "";
const LIVE_TTL_MS = Math.max(5000, Number(process.env.LIVE_TTL_MS || 15000));
const TICKET_TTL_MS = 30_000;

const livePlayers = new Map();
const tickets = new Map();
const sockets = new Set();

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const aa = Buffer.from(a), bb = Buffer.from(b);
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
}
function robloxAuth(req, res, next) {
  if (!ROBLOX_SECRET || !safeEqual(req.get("x-roblox-secret"), ROBLOX_SECRET)) {
    return res.status(401).json({ error: "Unauthorized Roblox server" });
  }
  next();
}
function adminAuth(req, res, next) {
  const token = (req.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!ADMIN_TOKEN || !safeEqual(token, ADMIN_TOKEN)) {
    return res.status(401).json({ error: "Unauthorized admin" });
  }
  next();
}
function validPlayer(p) {
  return p && Number.isSafeInteger(Number(p.userId)) && Number(p.userId) > 0 &&
    typeof p.username === "string" && p.username.length > 0 && p.username.length <= 32 &&
    p.position && ["x","y","z"].every(k => Number.isFinite(Number(p.position[k]))) &&
    p.rotation && ["x","y","z"].every(k => Number.isFinite(Number(p.rotation[k])));
}
function publicPlayer(p) {
  return {
    userId:p.userId, username:p.username,
    position:p.position, rotation:p.rotation,
    speed:p.speed, health:p.health, maxHealth:p.maxHealth,
    team:p.team, displayName:p.displayName,
    lastSeen:p.lastSeen, sessionId:p.sessionId
  };
}
function broadcast(payload) {
  const message = JSON.stringify(payload);
  for (const ws of sockets) {
    if (ws.readyState === WebSocket.OPEN) ws.send(message);
  }
}
function snapshot() {
  return [...livePlayers.values()].map(publicPlayer);
}

// Health check for UptimeRobot. Live monitor does not require a database.
app.get("/api/health", (_req, res) => {
  res.status(200).json({
    ok:true, api:"online", mode:"live-monitor",
    onlinePlayers:livePlayers.size,
    websocket:"ready",
    timestamp:new Date().toISOString()
  });
});

// Roblox server sends a batch of current players. This is memory-only live state.
app.post("/api/roblox/positions", robloxAuth, (req, res) => {
  const samples = req.body?.samples;
  if (!Array.isArray(samples) || samples.length > 100 || !samples.every(validPlayer)) {
    return res.status(400).json({ error:"samples must be an array of up to 100 valid players" });
  }

  const now = Date.now();
  const updated = [];
  for (const s of samples) {
    const player = {
      userId:Number(s.userId),
      username:s.username,
      displayName:String(s.displayName || s.username).slice(0,32),
      position:{x:Number(s.position.x),y:Number(s.position.y),z:Number(s.position.z)},
      rotation:{x:Number(s.rotation.x),y:Number(s.rotation.y),z:Number(s.rotation.z)},
      speed:Number.isFinite(Number(s.speed)) ? Number(s.speed) : 0,
      health:Number.isFinite(Number(s.health)) ? Number(s.health) : null,
      maxHealth:Number.isFinite(Number(s.maxHealth)) ? Number(s.maxHealth) : null,
      team:String(s.team || "").slice(0,32),
      sessionId:String(s.sessionId || "").slice(0,128),
      lastSeen:now
    };
    livePlayers.set(player.userId, player);
    updated.push(publicPlayer(player));
  }

  broadcast({type:"players:update", players:updated, serverTime:now});
  res.status(202).json({ok:true,received:updated.length,onlinePlayers:livePlayers.size});
});

// Optional explicit leave notification from Roblox.
app.post("/api/roblox/player-left", robloxAuth, (req, res) => {
  const userId = Number(req.body?.userId);
  if (!Number.isSafeInteger(userId) || userId <= 0) {
    return res.status(400).json({error:"Invalid userId"});
  }
  const existed = livePlayers.delete(userId);
  if (existed) broadcast({type:"players:left",userId,serverTime:Date.now()});
  res.json({ok:true,removed:existed});
});

// One-time WebSocket ticket: avoids putting the long-lived admin token in the WS URL.
app.post("/api/live/ticket", adminAuth, (_req, res) => {
  const ticket = crypto.randomBytes(32).toString("hex");
  tickets.set(ticket, Date.now() + TICKET_TTL_MS);
  res.json({ticket,expiresIn:TICKET_TTL_MS});
});

app.get("/api/live/players", adminAuth, (_req, res) => {
  res.json({players:snapshot(),serverTime:Date.now(),ttlMs:LIVE_TTL_MS});
});

app.get("/api/live/stats", adminAuth, (_req, res) => {
  res.json({onlinePlayers:livePlayers.size,websocketClients:sockets.size,serverTime:Date.now()});
});

server.on("upgrade", (req, socket, head) => {
  let url;
  try { url = new URL(req.url, "http://localhost"); } catch { socket.destroy(); return; }
  if (url.pathname !== "/ws") { socket.destroy(); return; }

  const ticket = url.searchParams.get("ticket") || "";
  const expires = tickets.get(ticket);
  tickets.delete(ticket); // one-time use
  if (!expires || expires < Date.now()) { socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n"); socket.destroy(); return; }

  wss.handleUpgrade(req, socket, head, ws => wss.emit("connection", ws, req));
});

wss.on("connection", ws => {
  sockets.add(ws);
  ws.send(JSON.stringify({type:"snapshot",players:snapshot(),serverTime:Date.now()}));
  ws.on("close", () => sockets.delete(ws));
  ws.on("error", () => sockets.delete(ws));
});

// Expire disconnected/stale players so the list does not show ghosts.
setInterval(() => {
  const now = Date.now();
  const removed = [];
  for (const [userId, player] of livePlayers) {
    if (now - player.lastSeen > LIVE_TTL_MS) {
      livePlayers.delete(userId);
      removed.push(userId);
    }
  }
  if (removed.length) broadcast({type:"players:expired",userIds:removed,serverTime:now});
}, 2000).unref();

app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));

server.listen(PORT, () => console.log(`[DUCK CITY] Live Monitor listening on ${PORT}`));

function shutdown() {
  for (const ws of sockets) ws.close(1001, "Server shutting down");
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 8000).unref();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

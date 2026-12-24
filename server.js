const express = require("express");
const helmet = require("helmet");
const path = require("path");
const crypto = require("crypto");
const { Pool } = require("pg");

const app = express();
app.disable("x-powered-by");
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "256kb" }));
app.use(express.static(path.join(__dirname, "public")));

const PORT = Number(process.env.PORT || 10000);
const DATABASE_URL = process.env.DATABASE_URL;
const ROBLOX_SECRET = process.env.ROBLOX_API_SECRET;
const ADMIN_TOKEN = process.env.ADMIN_TOKEN;
const pool = DATABASE_URL ? new Pool({
  connectionString: DATABASE_URL,
  ssl: process.env.DATABASE_SSL === "false" ? false : { rejectUnauthorized: false },
  max: Number(process.env.DB_POOL_MAX || 5),
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
  keepAlive: true
}) : null;

pool?.on("error", (err) => console.error("[DB] Idle client error:", err.message));

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const aa = Buffer.from(a), bb = Buffer.from(b);
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
}
function requireDb(_req, res, next) {
  if (!pool) return res.status(503).json({ error: "Database is not configured" });
  next();
}
function robloxAuth(req, res, next) {
  if (!ROBLOX_SECRET || !safeEqual(req.get("x-roblox-secret"), ROBLOX_SECRET)) {
    return res.status(401).json({ error: "Unauthorized server request" });
  }
  next();
}
function adminAuth(req, res, next) {
  const supplied = (req.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!ADMIN_TOKEN || !safeEqual(supplied, ADMIN_TOKEN)) {
    return res.status(401).json({ error: "Unauthorized admin request" });
  }
  next();
}
function validTimestamp(value) {
  return value == null || (typeof value === "string" && value.length <= 40 && !Number.isNaN(Date.parse(value)));
}
function validPlayer(p) {
  return p && Number.isInteger(Number(p.userId)) && Number(p.userId) > 0 &&
    typeof p.username === "string" && p.username.length > 0 && p.username.length <= 32 &&
    p.position && ["x", "y", "z"].every(k => Number.isFinite(Number(p.position[k]))) &&
    p.rotation && ["x", "y", "z"].every(k => Number.isFinite(Number(p.rotation[k]))) &&
    validTimestamp(p.recordedAt);
}
function fail(res, error) {
  console.error("[API]", error?.message || error);
  return res.status(500).json({ error: "Internal server error" });
}
function adminName(body) {
  return String(body?.admin || "Admin").trim().slice(0, 64) || "Admin";
}

// UptimeRobot should monitor this endpoint. It verifies both the web process and DB.
app.get("/api/health", async (_req, res) => {
  if (!pool) return res.status(503).json({ ok: false, api: "online", database: "not_configured" });
  try {
    await pool.query("SELECT 1");
    return res.status(200).json({ ok: true, api: "online", database: "online", timestamp: new Date().toISOString() });
  } catch (error) {
    console.error("[HEALTH] Database check failed:", error.message);
    return res.status(503).json({ ok: false, api: "online", database: "offline" });
  }
});

// Roblox server only: batched, server-observed position samples.
app.post("/api/roblox/positions", robloxAuth, requireDb, async (req, res) => {
  const samples = req.body?.samples;
  if (!Array.isArray(samples) || samples.length < 1 || samples.length > 100 || !samples.every(validPlayer)) {
    return res.status(400).json({ error: "samples must contain 1–100 valid records" });
  }
  const values = [];
  const tuples = samples.map((s, i) => {
    const base = i * 10;
    values.push(Number(s.userId), s.username, Number(s.position.x), Number(s.position.y), Number(s.position.z),
      Number(s.rotation.x), Number(s.rotation.y), Number(s.rotation.z), s.recordedAt || new Date().toISOString(), s.sessionId || null);
    return `($${base + 1},$${base + 2},$${base + 3},$${base + 4},$${base + 5},$${base + 6},$${base + 7},$${base + 8},$${base + 9},$${base + 10})`;
  });
  try {
    await pool.query(`INSERT INTO player_positions
      (user_id, username, position_x, position_y, position_z, rotation_x, rotation_y, rotation_z, recorded_at, session_id)
      VALUES ${tuples.join(",")}`, values);
    res.status(201).json({ ok: true, saved: samples.length });
  } catch (error) { fail(res, error); }
});

// Roblox server only: server-observed events.
app.post("/api/roblox/events", robloxAuth, requireDb, async (req, res) => {
  const e = req.body;
  if (!e || typeof e.eventType !== "string" || !e.eventType.trim() || e.eventType.length > 64 ||
      !Number.isInteger(Number(e.userId)) || Number(e.userId) <= 0 || !validTimestamp(e.recordedAt)) {
    return res.status(400).json({ error: "Invalid event payload" });
  }
  try {
    const result = await pool.query(
      `INSERT INTO game_events (user_id, username, event_type, details, recorded_at, case_id)
       VALUES ($1,$2,$3,$4::jsonb,$5,$6) RETURNING id`,
      [Number(e.userId), String(e.username || "Unknown").slice(0, 32), e.eventType.trim(), JSON.stringify(e.details || {}),
        e.recordedAt || new Date().toISOString(), e.caseId || null]
    );
    res.status(201).json({ ok: true, id: result.rows[0].id });
  } catch (error) { fail(res, error); }
});

// Admin case management.
app.get("/api/cases", adminAuth, requireDb, async (_req, res) => {
  try {
    const result = await pool.query("SELECT * FROM cases ORDER BY created_at DESC LIMIT 200");
    res.json(result.rows);
  } catch (error) { fail(res, error); }
});
app.post("/api/cases", adminAuth, requireDb, async (req, res) => {
  const title = String(req.body?.title || "").trim().slice(0, 120);
  const description = String(req.body?.description || "").trim().slice(0, 2000);
  if (!title) return res.status(400).json({ error: "Case title is required" });
  try {
    const result = await pool.query(
      "INSERT INTO cases (title, description, status, created_by) VALUES ($1,$2,'Pending',$3) RETURNING *",
      [title, description, adminName(req.body)]
    );
    res.status(201).json(result.rows[0]);
  } catch (error) { fail(res, error); }
});
app.patch("/api/cases/:id/status", adminAuth, requireDb, async (req, res) => {
  const allowed = ["Pending", "Reviewing", "Confirmed", "Rejected"];
  if (!allowed.includes(req.body?.status)) return res.status(400).json({ error: "Invalid status" });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const updated = await client.query("UPDATE cases SET status=$1 WHERE id=$2 RETURNING *", [req.body.status, req.params.id]);
    if (!updated.rowCount) { await client.query("ROLLBACK"); return res.status(404).json({ error: "Case not found" }); }
    await client.query(
      `INSERT INTO admin_audit_logs (admin_name, action, target_type, target_id, details)
       VALUES ($1,'CASE_STATUS_CHANGED','case',$2,$3::jsonb)`,
      [adminName(req.body), req.params.id, JSON.stringify({ status: req.body.status })]
    );
    await client.query("COMMIT");
    res.json(updated.rows[0]);
  } catch (error) { await client.query("ROLLBACK").catch(() => {}); fail(res, error); }
  finally { client.release(); }
});
app.get("/api/cases/:id/evidence", adminAuth, requireDb, async (req, res) => {
  try {
    const result = await pool.query("SELECT * FROM evidence WHERE case_id=$1 ORDER BY created_at ASC", [req.params.id]);
    res.json(result.rows);
  } catch (error) { fail(res, error); }
});
app.post("/api/cases/:id/evidence", adminAuth, requireDb, async (req, res) => {
  const label = String(req.body?.label || "").trim().slice(0, 160);
  const description = String(req.body?.description || "").trim().slice(0, 2000);
  if (!label) return res.status(400).json({ error: "Evidence label is required" });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const inserted = await client.query(
      `INSERT INTO evidence (case_id, label, description, source, created_by)
       VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [req.params.id, label, description, String(req.body?.source || "Admin").slice(0, 64), adminName(req.body)]
    );
    await client.query(
      `INSERT INTO admin_audit_logs (admin_name, action, target_type, target_id, details)
       VALUES ($1,'EVIDENCE_CREATED','evidence',$2,$3::jsonb)`,
      [adminName(req.body), inserted.rows[0].id, JSON.stringify({ case_id: req.params.id, label })]
    );
    await client.query("COMMIT");
    res.status(201).json(inserted.rows[0]);
  } catch (error) { await client.query("ROLLBACK").catch(() => {}); fail(res, error); }
  finally { client.release(); }
});
app.get("/api/cases/:id/timeline", adminAuth, requireDb, async (req, res) => {
  const from = validTimestamp(req.query.from) && req.query.from ? req.query.from : "1970-01-01T00:00:00.000Z";
  const to = validTimestamp(req.query.to) && req.query.to ? req.query.to : new Date().toISOString();
  const userId = req.query.userId ? Number(req.query.userId) : null;
  if (userId !== null && (!Number.isSafeInteger(userId) || userId <= 0)) return res.status(400).json({ error: "Invalid userId" });
  try {
    const posParams = [from, to];
    let posSql = `SELECT * FROM player_positions WHERE recorded_at >= $1 AND recorded_at <= $2`;
    if (userId) { posParams.push(userId); posSql += ` AND user_id=$3`; }
    posSql += " ORDER BY recorded_at ASC LIMIT 10000";
    const [positions, events] = await Promise.all([
      pool.query(posSql, posParams),
      pool.query(`SELECT * FROM game_events WHERE case_id=$1 AND recorded_at >= $2 AND recorded_at <= $3
        ORDER BY recorded_at ASC LIMIT 2000`, [req.params.id, from, to])
    ]);
    res.json({ positions: positions.rows, events: events.rows });
  } catch (error) { fail(res, error); }
});
app.get("/api/admin/audit", adminAuth, requireDb, async (_req, res) => {
  try {
    const result = await pool.query("SELECT * FROM admin_audit_logs ORDER BY created_at DESC LIMIT 500");
    res.json(result.rows);
  } catch (error) { fail(res, error); }
});

app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
const server = app.listen(PORT, () => console.log(`DUCK CITY Evidence API listening on ${PORT}`));
async function shutdown(signal) {
  console.log(`[${signal}] Shutting down...`);
  server.close(async () => { if (pool) await pool.end(); process.exit(0); });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

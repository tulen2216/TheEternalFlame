const path = require("path");
const fs = require("fs");
const http = require("http");
const express = require("express");
const { Server } = require("socket.io");
const Database = require("better-sqlite3");
require("dotenv").config();

const PORT = Number(process.env.PORT || 3000);
const DECAY_RATE_PER_HOUR = Number(process.env.DECAY_RATE_PER_HOUR || 1.5);
const WAX_GAIN = Number(process.env.WAX_GAIN || 0.5);
const RESET_HOURS = Number(process.env.RESET_HOURS || 24);
const RATE_LIMIT_SECONDS = Number(process.env.RATE_LIMIT_SECONDS || 30);
const SYNC_INTERVAL_MS = Number(process.env.SYNC_INTERVAL_MS || 1000);

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

const dataDir = path.join(__dirname, "data");
fs.mkdirSync(dataDir, { recursive: true });
const db = new Database(path.join(dataDir, "flame.db"));

db.exec(`
CREATE TABLE IF NOT EXISTS state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  generation INTEGER NOT NULL,
  base_height REAL NOT NULL,
  last_update_ms INTEGER NOT NULL,
  is_dark_age INTEGER NOT NULL DEFAULT 0,
  dark_age_started_ms INTEGER
);

CREATE TABLE IF NOT EXISTS generation_history (
  generation INTEGER PRIMARY KEY,
  started_at_ms INTEGER NOT NULL,
  ended_at_ms INTEGER,
  duration_ms INTEGER
);

CREATE TABLE IF NOT EXISTS guardians (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  generation INTEGER NOT NULL,
  ip TEXT NOT NULL,
  nickname TEXT,
  contributed_at_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ip_cooldown (
  ip TEXT PRIMARY KEY,
  last_click_ms INTEGER NOT NULL
);
`);

const selectStateStmt = db.prepare("SELECT * FROM state WHERE id = 1");
const updateStateStmt = db.prepare(`
UPDATE state
SET generation = @generation,
    base_height = @base_height,
    last_update_ms = @last_update_ms,
    is_dark_age = @is_dark_age,
    dark_age_started_ms = @dark_age_started_ms
WHERE id = 1
`);
const insertHistoryStmt = db.prepare(`
INSERT OR IGNORE INTO generation_history (generation, started_at_ms)
VALUES (?, ?)
`);
const closeHistoryStmt = db.prepare(`
UPDATE generation_history
SET ended_at_ms = ?, duration_ms = ?
WHERE generation = ? AND ended_at_ms IS NULL
`);
const getLastClickStmt = db.prepare("SELECT last_click_ms FROM ip_cooldown WHERE ip = ?");
const upsertLastClickStmt = db.prepare(`
INSERT INTO ip_cooldown (ip, last_click_ms)
VALUES (?, ?)
ON CONFLICT(ip) DO UPDATE SET last_click_ms = excluded.last_click_ms
`);
const insertGuardianStmt = db.prepare(`
INSERT INTO guardians (generation, ip, nickname, contributed_at_ms)
VALUES (?, ?, ?, ?)
`);
const countGuardiansStmt = db.prepare(`
SELECT COUNT(DISTINCT ip) AS total FROM guardians WHERE generation = ?
`);
const firstGuardianStmt = db.prepare(`
SELECT nickname, ip, contributed_at_ms
FROM guardians
WHERE generation = ?
ORDER BY contributed_at_ms ASC
LIMIT 1
`);
const lastGuardianStmt = db.prepare(`
SELECT nickname, ip, contributed_at_ms
FROM guardians
WHERE generation = ?
ORDER BY contributed_at_ms DESC
LIMIT 1
`);

function initializeState() {
  const now = Date.now();
  const existing = selectStateStmt.get();
  if (!existing) {
    db.prepare(`
      INSERT INTO state (id, generation, base_height, last_update_ms, is_dark_age, dark_age_started_ms)
      VALUES (1, 1, 100, ?, 0, NULL)
    `).run(now);
    insertHistoryStmt.run(1, now);
  } else {
    insertHistoryStmt.run(existing.generation, existing.last_update_ms);
  }
}

function getClientIp(req) {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.length > 0) {
    return forwarded.split(",")[0].trim();
  }
  return req.socket.remoteAddress || "unknown";
}

function msToHms(ms) {
  const safe = Math.max(0, ms);
  const sec = Math.floor(safe / 1000);
  const h = String(Math.floor(sec / 3600)).padStart(2, "0");
  const m = String(Math.floor((sec % 3600) / 60)).padStart(2, "0");
  const s = String(sec % 60).padStart(2, "0");
  return `${h}:${m}:${s}`;
}

function computeHeight(baseHeight, lastUpdateMs, nowMs) {
  const elapsedMs = Math.max(0, nowMs - lastUpdateMs);
  const decayPerMs = DECAY_RATE_PER_HOUR / 3_600_000;
  return baseHeight - elapsedMs * decayPerMs;
}

function triggerDarkAge(state, nowMs) {
  const durationMs = Math.max(0, nowMs - state.last_update_ms);
  closeHistoryStmt.run(nowMs, durationMs, state.generation);
  const next = {
    generation: state.generation,
    base_height: 0,
    last_update_ms: nowMs,
    is_dark_age: 1,
    dark_age_started_ms: nowMs,
  };
  updateStateStmt.run(next);
  return next;
}

function resetGeneration(state, nowMs) {
  const nextGeneration = state.generation + 1;
  const next = {
    generation: nextGeneration,
    base_height: 100,
    last_update_ms: nowMs,
    is_dark_age: 0,
    dark_age_started_ms: null,
  };
  updateStateStmt.run(next);
  insertHistoryStmt.run(nextGeneration, nowMs);
  return next;
}

function buildSnapshot(state, nowMs) {
  const resetMs = RESET_HOURS * 3_600_000;
  const currentHeight = state.is_dark_age
    ? 0
    : Math.max(0, computeHeight(state.base_height, state.last_update_ms, nowMs));
  const survivalMs = nowMs - state.last_update_ms;
  const guardians = countGuardiansStmt.get(state.generation)?.total || 0;
  const firstGuardian = firstGuardianStmt.get(state.generation) || null;
  const lastGuardian = lastGuardianStmt.get(state.generation) || null;

  return {
    generation: state.generation,
    height: Number(currentHeight.toFixed(4)),
    isDarkAge: Boolean(state.is_dark_age),
    darkAgeCountdownMs: state.is_dark_age
      ? Math.max(0, resetMs - (nowMs - state.dark_age_started_ms))
      : 0,
    darkAgeCountdownText: state.is_dark_age
      ? msToHms(Math.max(0, resetMs - (nowMs - state.dark_age_started_ms)))
      : "00:00:00",
    survivalMs,
    survivalText: msToHms(survivalMs),
    config: {
      decayRatePerHour: DECAY_RATE_PER_HOUR,
      waxGain: WAX_GAIN,
      rateLimitSeconds: RATE_LIMIT_SECONDS,
      resetHours: RESET_HOURS,
    },
    guardians,
    firstGuardian,
    lastGuardian,
  };
}

function reconcileState() {
  const now = Date.now();
  let state = selectStateStmt.get();
  if (!state) {
    initializeState();
    state = selectStateStmt.get();
  }

  if (state.is_dark_age) {
    const resetMs = RESET_HOURS * 3_600_000;
    if (now - state.dark_age_started_ms >= resetMs) {
      state = resetGeneration(state, now);
    }
    return buildSnapshot(state, now);
  }

  const computedHeight = computeHeight(state.base_height, state.last_update_ms, now);
  if (computedHeight <= 0) {
    state = triggerDarkAge(state, now);
    return buildSnapshot(state, now);
  }

  return buildSnapshot(state, now);
}

const addWaxTransaction = db.transaction((ip, nickname) => {
  const now = Date.now();
  let state = selectStateStmt.get();
  if (!state) {
    initializeState();
    state = selectStateStmt.get();
  }

  if (state.is_dark_age) {
    return {
      ok: false,
      reason: "DARK_AGE",
      snapshot: buildSnapshot(state, now),
    };
  }

  const lastClick = getLastClickStmt.get(ip);
  if (lastClick) {
    const elapsed = now - lastClick.last_click_ms;
    const limitMs = RATE_LIMIT_SECONDS * 1000;
    if (elapsed < limitMs) {
      return {
        ok: false,
        reason: "RATE_LIMIT",
        retryAfterMs: limitMs - elapsed,
        snapshot: buildSnapshot(state, now),
      };
    }
  }

  const currentHeight = computeHeight(state.base_height, state.last_update_ms, now);
  if (currentHeight <= 0) {
    state = triggerDarkAge(state, now);
    return {
      ok: false,
      reason: "DARK_AGE",
      snapshot: buildSnapshot(state, now),
    };
  }

  const dynamicGain = currentHeight > 90 ? WAX_GAIN / 2 : WAX_GAIN;
  const nextHeight = Math.min(100, currentHeight + dynamicGain);

  const nextState = {
    generation: state.generation,
    base_height: nextHeight,
    last_update_ms: now,
    is_dark_age: 0,
    dark_age_started_ms: null,
  };
  updateStateStmt.run(nextState);
  upsertLastClickStmt.run(ip, now);
  insertGuardianStmt.run(state.generation, ip, nickname || null, now);

  return {
    ok: true,
    gain: Number(dynamicGain.toFixed(4)),
    snapshot: buildSnapshot(nextState, now),
  };
});

app.get("/api/state", (_req, res) => {
  const snapshot = reconcileState();
  res.json(snapshot);
});

app.post("/api/add-wax", (req, res) => {
  const ip = getClientIp(req);
  const nickname = typeof req.body?.nickname === "string" ? req.body.nickname.trim().slice(0, 32) : "";
  const result = addWaxTransaction(ip, nickname);

  if (!result.ok) {
    const status = result.reason === "RATE_LIMIT" ? 429 : 409;
    return res.status(status).json(result);
  }

  io.emit("sync_state", result.snapshot);
  return res.json(result);
});

io.on("connection", (socket) => {
  socket.emit("sync_state", reconcileState());
});

setInterval(() => {
  const snapshot = reconcileState();
  io.emit("sync_state", snapshot);
}, SYNC_INTERVAL_MS);

initializeState();

server.listen(PORT, () => {
  console.log(`The Eternal Flame server running: http://localhost:${PORT}`);
});

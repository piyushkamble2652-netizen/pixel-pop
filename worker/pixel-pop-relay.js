import { DurableObject } from "cloudflare:workers";

const ROOM_TTL_MS = 30 * 60 * 1000;
const HOST_GRACE_MS = 2 * 60 * 1000;
const ALARM_EXPIRE_MS = 29 * 60 * 1000;
const MAX_MSG_BYTES = 65536;
const MAX_PENDING_MSGS = 50;

const ROOM_CODE_RE = /^[A-Z0-9]{4}$/;
const PID_RE = /^[A-Za-z0-9_-]{3,48}$/;

const textEncoder = new TextEncoder();

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...CORS_HEADERS,
    },
  });
}

function safeParseJson(str) {
  if (typeof str !== "string" || !str) return null;
  try {
    return JSON.parse(str);
  } catch {
    return null;
  }
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/health") {
      return jsonResponse({ ok: true, service: "pixel-pop-relay" }, 200);
    }

    if (request.method === "GET" && url.pathname === "/ws") {
      const room = (url.searchParams.get("room") || "").trim().toUpperCase();
      const role = (url.searchParams.get("role") || "").trim().toLowerCase();
      const pid = (url.searchParams.get("pid") || "").trim();

      if (!ROOM_CODE_RE.test(room)) {
        return jsonResponse({ ok: false, error: "Invalid room code" }, 400);
      }
      if (role !== "host" && role !== "guest") {
        return jsonResponse({ ok: false, error: "Invalid role" }, 400);
      }
      if (!PID_RE.test(pid)) {
        return jsonResponse({ ok: false, error: "Invalid pid" }, 400);
      }

      const id = env.ROOMS.idFromName("room-" + room);
      const stub = env.ROOMS.get(id);
      return stub.fetch(request);
    }

    return jsonResponse({ ok: false, error: "Not found" }, 404);
  },
};

export class GameRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(
        `CREATE TABLE IF NOT EXISTS room_meta (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          host_id TEXT,
          active INTEGER,
          state_json TEXT,
          updated_at INTEGER
        )`
      );
      this.ctx.storage.sql.exec(
        `CREATE TABLE IF NOT EXISTS pending_msgs (
          seq INTEGER PRIMARY KEY AUTOINCREMENT,
          sender_id TEXT,
          payload TEXT,
          created_at INTEGER
        )`
      );
    });
    this.ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair("ping", "pong")
    );
  }

  getMeta() {
    const rows = this.ctx.storage.sql
      .exec("SELECT id, host_id, active, state_json, updated_at FROM room_meta WHERE id = 1")
      .toArray();
    return rows.length > 0 ? rows[0] : null;
  }

  getOpenSockets() {
    return this.ctx.getWebSockets();
  }

  getSocketsByRole(role) {
    return this.getOpenSockets().filter((ws) => {
      const att = this.getAttachment(ws);
      return att && att.role === role;
    });
  }

  getAttachment(ws) {
    try {
      return ws.deserializeAttachment() || null;
    } catch {
      return null;
    }
  }

  safeSend(ws, obj) {
    try {
      ws.send(typeof obj === "string" ? obj : JSON.stringify(obj));
    } catch {
      // Ignore send errors on closing sockets
    }
  }

  safeClose(ws, code, reason) {
    try {
      ws.close(code, reason);
    } catch {
      // Ignore close errors on already-closed sockets
    }
  }

  closeStaleByPid(pid) {
    const closed = new Set();
    for (const old of this.getOpenSockets()) {
      const att = this.getAttachment(old);
      if (att && att.pid === pid) {
        closed.add(old);
        this.safeClose(old, 4000, "REPLACED");
      }
    }
    return closed;
  }

  async fetch(request) {
    const upgradeHeader = request.headers.get("Upgrade") || "";
    if (upgradeHeader.toLowerCase() !== "websocket") {
      return jsonResponse({ ok: false, error: "Expected Upgrade: websocket" }, 426);
    }

    const url = new URL(request.url);
    const room = (url.searchParams.get("room") || "").trim().toUpperCase();
    const role = (url.searchParams.get("role") || "").trim().toLowerCase();
    const pid = (url.searchParams.get("pid") || "").trim();

    if (!ROOM_CODE_RE.test(room) || (role !== "host" && role !== "guest") || !PID_RE.test(pid)) {
      return jsonResponse({ ok: false, error: "Invalid parameters" }, 400);
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    const meta = this.getMeta();
    const now = Date.now();

    if (role === "host") {
      const metaFresh = meta && meta.active === 1 && (now - meta.updated_at) < ROOM_TTL_MS;
      const otherHost = metaFresh && meta.host_id !== pid;
      const hostRecentlyActive =
        Boolean(otherHost) &&
        (this.getSocketsByRole("host").length > 0 || (now - meta.updated_at) < HOST_GRACE_MS);

      if (otherHost && hostRecentlyActive) {
        this.ctx.acceptWebSocket(server);
        this.safeSend(server, {
          type: "ERROR",
          code: "ROOM_TAKEN",
          message: "Room code already in use",
        });
        this.safeClose(server, 4009, "ROOM_TAKEN");
        return new Response(null, { status: 101, webSocket: client });
      }

      this.closeStaleByPid(pid);

      const reconnected = Boolean(meta && meta.active === 1 && meta.host_id === pid);
      if (!reconnected) {
        this.ctx.storage.sql.exec("DELETE FROM pending_msgs");
      }

      this.ctx.storage.sql.exec(
        `INSERT INTO room_meta (id, host_id, active, state_json, updated_at)
         VALUES (1, ?, 1, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           host_id = excluded.host_id,
           active = 1,
           state_json = excluded.state_json,
           updated_at = excluded.updated_at`,
        pid,
        reconnected ? meta.state_json : null,
        now
      );

      await this.ctx.storage.setAlarm(now + ROOM_TTL_MS);

      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({ pid, role: "host", room });

      const state = reconnected ? safeParseJson(meta.state_json) : null;
      this.safeSend(server, {
        type: "ROOM_READY",
        room,
        pid,
        reconnected,
        state,
      });

      const pendingRows = this.ctx.storage.sql
        .exec("SELECT seq, sender_id, payload FROM pending_msgs ORDER BY seq ASC")
        .toArray();
      if (pendingRows.length > 0) {
        for (const row of pendingRows) {
          const parsed = safeParseJson(row.payload);
          if (parsed && typeof parsed === "object") {
            this.safeSend(server, {
              type: "CLIENT_MSG",
              from: row.sender_id,
              msg: parsed,
            });
          }
        }
        this.ctx.storage.sql.exec("DELETE FROM pending_msgs");
      }

      for (const guest of this.getSocketsByRole("guest")) {
        this.safeSend(guest, { type: "HOST_ONLINE" });
      }

      return new Response(null, { status: 101, webSocket: client });
    }

    // role === "guest"
    if (!meta || meta.active !== 1 || (now - meta.updated_at) > ROOM_TTL_MS) {
      this.ctx.acceptWebSocket(server);
      this.safeSend(server, {
        type: "ERROR",
        code: "NOT_FOUND",
        message: "Room " + room + " not found!",
      });
      this.safeClose(server, 4004, "NOT_FOUND");
      return new Response(null, { status: 101, webSocket: client });
    }

    const closed = this.closeStaleByPid(pid);
    const hostOnline = this.getSocketsByRole("host").some(
      (s) => s !== server && !closed.has(s) && (s.readyState === 1 || s.readyState === undefined)
    );

    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ pid, role: "guest", room });
    await this.ctx.storage.setAlarm(now + ROOM_TTL_MS);

    const state = safeParseJson(meta.state_json);
    this.safeSend(server, {
      type: "JOINED_RELAY",
      room,
      pid,
      hostOnline,
      state,
    });

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== "string") return;
    if (raw === "ping") return;
    if (raw.length > MAX_MSG_BYTES) return;
    if (textEncoder.encode(raw).byteLength > MAX_MSG_BYTES) return;

    const msg = safeParseJson(raw);
    if (!msg || typeof msg !== "object" || Array.isArray(msg)) return;

    const att = this.getAttachment(ws);
    if (!att) return;

    const now = Date.now();

    if (att.role === "host") {
      if (msg.type === "STATE") {
        const stateJson = msg.state !== undefined ? JSON.stringify(msg.state) : null;
        this.ctx.storage.sql.exec(
          "UPDATE room_meta SET state_json = ?, updated_at = ? WHERE id = 1",
          stateJson,
          now
        );
        await this.ctx.storage.setAlarm(now + ROOM_TTL_MS);
        for (const guest of this.getSocketsByRole("guest")) {
          this.safeSend(guest, raw);
        }
      } else if (msg.type === "FX" || msg.type === "DANGER") {
        for (const guest of this.getSocketsByRole("guest")) {
          this.safeSend(guest, raw);
        }
      } else if (msg.type === "CLOSE_ROOM") {
        this.ctx.storage.sql.exec(
          "UPDATE room_meta SET active = 0, state_json = NULL, updated_at = ? WHERE id = 1",
          now
        );
        this.ctx.storage.sql.exec("DELETE FROM pending_msgs");
        for (const guest of this.getSocketsByRole("guest")) {
          this.safeSend(guest, { type: "HOST_LEFT" });
          this.safeClose(guest, 1000, "ROOM_CLOSED");
        }
        await this.ctx.storage.deleteAlarm();
      }
      return;
    }

    if (att.role === "guest") {
      const hosts = this.getSocketsByRole("host");
      if (hosts.length > 0) {
        const envelope = JSON.stringify({
          type: "CLIENT_MSG",
          from: att.pid,
          msg,
        });
        for (const host of hosts) {
          this.safeSend(host, envelope);
        }
      } else if (msg.type === "JOIN" || msg.type === "CHAR") {
        const countRows = this.ctx.storage.sql
          .exec("SELECT COUNT(*) AS cnt FROM pending_msgs")
          .toArray();
        const cnt = countRows.length > 0 ? Number(countRows[0].cnt) : 0;
        if (cnt >= MAX_PENDING_MSGS) {
          this.ctx.storage.sql.exec(
            "DELETE FROM pending_msgs WHERE seq IN (SELECT seq FROM pending_msgs ORDER BY seq ASC LIMIT ?)",
            cnt - MAX_PENDING_MSGS + 1
          );
        }
        this.ctx.storage.sql.exec(
          "INSERT INTO pending_msgs (sender_id, payload, created_at) VALUES (?, ?, ?)",
          att.pid,
          raw,
          now
        );
      }
    }
  }

  async webSocketClose(ws, code, reason) {
    const att = this.getAttachment(ws);
    if (!att) return;

    const replaced = this.getOpenSockets().some((s) => {
      if (s === ws) return false;
      const sAtt = this.getAttachment(s);
      return sAtt && sAtt.pid === att.pid;
    });
    if (replaced) return;

    if (att.role === "guest") {
      for (const host of this.getSocketsByRole("host")) {
        this.safeSend(host, { type: "PEER_LEFT", pid: att.pid });
      }
      return;
    }

    if (att.role === "host") {
      const meta = this.getMeta();
      if (meta && meta.active === 1) {
        for (const guest of this.getSocketsByRole("guest")) {
          this.safeSend(guest, { type: "HOST_RECONNECTING" });
        }
      }
    }
  }

  async webSocketError(ws) {
    await this.webSocketClose(ws, 1011, "error");
  }

  async alarm() {
    const meta = this.getMeta();
    const now = Date.now();
    const open = this.getOpenSockets();

    if (
      open.length === 0 ||
      !meta ||
      meta.active !== 1 ||
      (now - meta.updated_at) >= ALARM_EXPIRE_MS
    ) {
      this.ctx.storage.sql.exec("DELETE FROM room_meta");
      this.ctx.storage.sql.exec("DELETE FROM pending_msgs");
      for (const ws of open) {
        this.safeClose(ws, 1001, "ROOM_EXPIRED");
      }
      return;
    }

    await this.ctx.storage.setAlarm(now + ROOM_TTL_MS);
  }
}

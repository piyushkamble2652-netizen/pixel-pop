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
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const JUDGE_TIERS = new Set(["common", "uncommon", "rare", "deep", "mythic"]);
const JUDGE_SYSTEM_PROMPT =
  "You are the strict-but-fair answer judge and semantic autocorrect engine for a Krillion / Puffer Party word trivia game. Given a prompt, a player's typed answer, and optional reference answers, return ONLY a valid JSON object: {\"ok\":boolean,\"canonical\":\"string\",\"tier\":\"common\"|\"uncommon\"|\"rare\"|\"deep\"|\"mythic\",\"corrected\":boolean}. Rules: (1) Accept genuinely valid real-world answers including global/Indian items, slang, informal phrasing, abbreviations, typos, or descriptive synonyms (e.g. 'water purifier mechanic' -> 'RO Technician', 'bttf' -> 'Back to the Future', 'ac guy' -> 'HVAC Technician', 'spidey' -> 'Spider-Man'). (2) If the answer means the same thing as an item in reference answers, set canonical to that exact reference spelling so duplicates are caught. (3) Strictly reject gibberish, wrong-category guesses, vague meta-words ('anything','something','thing','stuff'), or answers violating explicit prompt constraints (starting/ending letter, word count, exclusions). (4) Pick fair rarity tier: common (obvious top picks), uncommon (solid), rare (clever/specific), deep (niche), mythic (obscure gem).";

async function sha256Hex(str) {
  const buf = await crypto.subtle.digest("SHA-256", textEncoder.encode(str));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function parseJudgeJson(aiRes) {
  if (!aiRes) return null;
  if (typeof aiRes === "object") {
    if (aiRes.response && typeof aiRes.response === "object" && !Array.isArray(aiRes.response)) {
      return aiRes.response;
    }
    if (typeof aiRes.ok === "boolean") return aiRes;
  }
  const rawText = typeof aiRes === "string"
    ? aiRes
    : (typeof aiRes?.response === "string"
        ? aiRes.response
        : (typeof aiRes?.choices?.[0]?.message?.content === "string"
            ? aiRes.choices[0].message.content
            : ""));
  if (typeof rawText !== "string" || !rawText.trim()) return null;
  const cleaned = rawText
    .replace(/```(?:json)?/gi, "")
    .replace(/```/g, "")
    .trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  return safeParseJson(cleaned.slice(start, end + 1));
}

async function handleJudge(request, env, ctx) {
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return jsonResponse({ ok: false }, 200);
    }

    const { prompt, answer, usedCanonicals = [], sampleAnswers = [] } = body;
    if (typeof prompt !== "string" || typeof answer !== "string") {
      return jsonResponse({ ok: false }, 200);
    }

    const trimmedPrompt = prompt.trim();
    const trimmedAnswer = answer.trim();
    if (
      trimmedPrompt.length < 3 ||
      trimmedPrompt.length > 260 ||
      trimmedAnswer.length < 2 ||
      trimmedAnswer.length > 80
    ) {
      return jsonResponse({ ok: false }, 200);
    }

    if (
      !/[a-zA-Z0-9]{2}/.test(trimmedAnswer) ||
      /(.)\1{5,}/i.test(trimmedAnswer)
    ) {
      return jsonResponse({ ok: false }, 200);
    }

    const normPrompt = trimmedPrompt.toLowerCase().replace(/\s+/g, " ");
    const normAns = trimmedAnswer.toLowerCase().replace(/\s+/g, " ");
    const hexHash = await sha256Hex(normPrompt + "|" + normAns);
    const cacheUrl = "https://judge-cache.local/v1/" + hexHash;
    const cacheReq = new Request(cacheUrl, { method: "GET" });

    const cache = typeof caches !== "undefined" ? caches.default : null;
    if (cache) {
      const cached = await cache.match(cacheReq);
      if (cached) {
        const cachedBody = await cached.text();
        return new Response(cachedBody, {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "public, max-age=86400",
            ...CORS_HEADERS,
          },
        });
      }
    }

    if (!env.AI) {
      return jsonResponse({ ok: false, fallback: true }, 200);
    }

    const usedList = Array.isArray(usedCanonicals) ? usedCanonicals.slice(0, 15) : [];
    const sampleList = Array.isArray(sampleAnswers) ? sampleAnswers.slice(0, 20) : [];
    const refSet = new Set();
    for (const item of [...usedList, ...sampleList]) {
      if (typeof item === "string") {
        const s = item.trim();
        if (s && s.length <= 60) {
          refSet.add(s);
          if (refSet.size >= 30) break;
        }
      }
    }
    const refs = Array.from(refSet);

    const userContent =
      `Prompt: ${trimmedPrompt}\n` +
      `Answer: ${trimmedAnswer}` +
      (refs.length > 0 ? `\nReference answers: ${refs.join(", ")}` : "");

    const messages = [
      { role: "system", content: JUDGE_SYSTEM_PROMPT },
      { role: "user", content: userContent },
    ];

    let aiRes;
    try {
      aiRes = await env.AI.run("@cf/meta/llama-4-scout-17b-16e-instruct", {
        messages,
        temperature: 0,
        max_tokens: 96,
      });
    } catch {
      aiRes = await env.AI.run("@cf/meta/llama-3.3-70b-instruct-fp8-fast", {
        messages,
        temperature: 0,
        max_tokens: 96,
      });
    }

    const parsed = parseJudgeJson(aiRes);
    if (!parsed || typeof parsed !== "object" || typeof parsed.ok !== "boolean") {
      return jsonResponse({ ok: false, fallback: true }, 200);
    }

    let payload;
    if (parsed.ok === true) {
      const canonical = typeof parsed.canonical === "string" ? parsed.canonical.trim() : "";
      if (!canonical || canonical.length > 60) {
        return jsonResponse({ ok: false, fallback: true }, 200);
      }
      const tier =
        typeof parsed.tier === "string" && JUDGE_TIERS.has(parsed.tier)
          ? parsed.tier
          : "rare";
      const corrected = Boolean(parsed.corrected);
      payload = { ok: true, canonical, tier, corrected };
    } else {
      payload = { ok: false };
    }

    const resp = new Response(JSON.stringify(payload), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "public, max-age=86400",
        ...CORS_HEADERS,
      },
    });

    if (cache) {
      const putPromise = cache.put(cacheReq, resp.clone());
      if (ctx?.waitUntil) {
        ctx.waitUntil(putPromise);
      } else {
        await putPromise;
      }
    }

    return resp;
  } catch {
    return jsonResponse({ ok: false, fallback: true }, 200);
  }
}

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
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/health") {
      return jsonResponse({ ok: true, service: "pixel-pop-relay" }, 200);
    }

    if (request.method === "POST" && url.pathname === "/api/judge") {
      return handleJudge(request, env, ctx);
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

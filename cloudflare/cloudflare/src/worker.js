/**
 * 레퍼런스 키워드 추출기 — Cloudflare Worker (서버 쪽)
 *
 * 화면(public/)은 Cloudflare가 그대로 보여 주고, 이 Worker는 /api/* 요청만 맡는다.
 * 비밀 값(GEMINI_API_KEY, APP_PASSWORD, NAVER_*)은 여기에서만 쓰고 브라우저로 내보내지 않는다.
 * 무료 플랜의 CPU 한도(요청당 10ms)를 넘지 않도록, 무거운 일(HTML 분석·이미지 자르기)은 브라우저가 하고
 * Worker는 요청을 그대로 전달만 한다.
 *
 *   POST /api/login            비밀번호 확인 → 로그인 쿠키
 *   GET  /api/status           비밀번호·키 설정 여부, 로그인 여부
 *   POST /api/gemini?model=…   Gemini generateContent 호출 (요청 본문을 그대로 전달)
 *   GET  /api/fetch?url=…      상세페이지 HTML·이미지 가져오기
 *   GET  /api/naver?kind=…     네이버 검색 (API HUB → 예전 개발자센터 순서로 시도)
 *   POST /api/image?model=…    디자인 시안용 이미지 만들기 (Workers AI 무료 사용량 안에서)
 *   GET/POST/DELETE /api/history  팀이 함께 보는 실행 기록 (D1, 7일 보관)
 */

const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/models/";
const MODEL_RE = /^(gemini|gemma)-[a-z0-9.\-]{1,60}$/;
const NAVER_HUB = "https://naverapihub.apigw.ntruss.com/search/v1";
const NAVER_OLD = "https://openapi.naver.com/v1/search";
const NAVER_KINDS = new Set(["blog", "cafearticle", "webkr", "news", "shop"]);
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const MAX_FETCH_BYTES = 8_000_000;
const COOKIE = "lt_auth";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) {
      return env.ASSETS.fetch(request);
    }
    // 다른 사이트가 이 API를 몰래 쓰지 못하게: 우리 화면은 항상 이 헤더를 붙인다
    // (브라우저는 다른 사이트에서 이 헤더를 붙이려면 사전 확인을 거치는데, 여기서는 그 확인에 답하지 않는다)
    if (request.headers.get("X-App") !== "1") {
      return json({ error: "FORBIDDEN" }, 403);
    }
    try {
      if (url.pathname === "/api/login" && request.method === "POST") return await login(request, env);
      const authed = await isAuthed(request, env);
      if (url.pathname === "/api/status") {
        return json({
          needPassword: Boolean(pw(env)),
          authed,
          hasKey: Boolean(env.GEMINI_API_KEY),
          hasNaver: Boolean(env.NAVER_CLIENT_ID && env.NAVER_CLIENT_SECRET),
          // 구글 검색은 Gemini 유료 등급에서만 된다. 유료로 바꾼 경우에만 GOOGLE_SEARCH=on 을 넣는다.
          hasGoogleSearch: env.GOOGLE_SEARCH === "on",
        });
      }
      if (!authed) return json({ error: "AUTH" }, 401);
      if (url.pathname === "/api/gemini" && request.method === "POST") {
        const over = await overLimit(request, env, "g");
        if (over) return over;
        return await gemini(request, env, url);
      }
      if (url.pathname === "/api/fetch") return await proxyFetch(url, env);
      if (url.pathname === "/api/naver") return await naver(url, env);
      if (url.pathname === "/api/image" && request.method === "POST") {
        const over = await overLimit(request, env, "i");
        if (over) return over;
        return await image(request, env, url);
      }
      if (url.pathname === "/api/history") return await history(request, env, url);
      return json({ error: "NOT_FOUND" }, 404);
    } catch (e) {
      return json({ error: "SERVER", message: String(e && e.message ? e.message : e).slice(0, 300) }, 500);
    }
  },
};

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

// ------------------------------------------------------------------ 비밀번호 ----
async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function sameText(a, b) {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  if (ea.byteLength !== eb.byteLength) return false;
  return crypto.subtle.timingSafeEqual(ea, eb);
}

/** 비밀번호 화면을 쓸지 (팀 요청으로 끔. 다시 켜려면 true로 바꾸면 APP_PASSWORD가 다시 적용된다) */
const USE_PASSWORD = false;
const pw = (env) => (USE_PASSWORD ? env.APP_PASSWORD : "");

async function authToken(env) {
  return hmacHex(env.APP_PASSWORD, "lt-auth-v1");
}

async function isAuthed(request, env) {
  if (!pw(env)) return true; // 비밀번호를 쓰지 않으면 누구나 사용
  const cookie = request.headers.get("cookie") || "";
  const m = cookie.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([a-f0-9]{64})`));
  if (!m) return false;
  return sameText(m[1], await authToken(env));
}

async function login(request, env) {
  if (!pw(env)) return json({ ok: true });
  let body = {};
  try {
    body = await request.json();
  } catch {
    /* 빈 본문 */
  }
  const entered = String(body.password || "");
  // 길이가 달라도 시간이 같게 걸리도록 둘 다 같은 방식으로 해시해서 비교한다
  const ok = sameText(await hmacHex("lt-cmp", entered), await hmacHex("lt-cmp", env.APP_PASSWORD));
  if (!ok) return json({ ok: false, error: "WRONG_PASSWORD" }, 401);
  const token = await authToken(env);
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return json({ ok: true }, 200, {
    "set-cookie": `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${secure}`,
  });
}

// -------------------------------------------------------------- 사용량 제한 ----
// 비밀번호가 없으니, 링크가 밖으로 퍼져도 무료 AI 한도를 한 곳에서 다 써 버리지 않게 접속 주소(IP)별로 센다.
// 팀이 한 사무실(같은 IP)에서 함께 써도 넉넉한 수준으로 잡았다.
const LIMITS = {
  g: { tenMin: 150, day: 1500, name: "AI" }, // Gemini 호출 (카피 한 번에 5~10회 정도)
  i: { tenMin: 30, day: 200, name: "이미지 만들기" }, // 디자인 시안 이미지
};
let usageReady = false;
async function overLimit(request, env, kind) {
  const db = env.DB;
  if (!db) return null; // 저장소가 없으면 세지 않는다
  try {
    if (!usageReady) {
      await db.prepare("CREATE TABLE IF NOT EXISTS usage (k TEXT PRIMARY KEY, n INTEGER NOT NULL, exp INTEGER NOT NULL)").run();
      usageReady = true;
    }
    const ip = request.headers.get("cf-connecting-ip") || "local";
    const now = Date.now();
    const t10 = Math.floor(now / 600000);
    const day = Math.floor((now + 9 * 3600000) / 86400000); // 한국 날짜 기준
    const up = db.prepare("INSERT INTO usage (k, n, exp) VALUES (?, 1, ?) ON CONFLICT(k) DO UPDATE SET n = n + 1 RETURNING n");
    const [a, b] = await db.batch([up.bind(`${kind}:m:${ip}:${t10}`, (t10 + 1) * 600000), up.bind(`${kind}:d:${ip}:${day}`, (day + 1) * 86400000)]);
    const n10 = a.results[0].n, nDay = b.results[0].n;
    if (Math.random() < 0.02) await db.prepare("DELETE FROM usage WHERE exp < ?").bind(now).run();
    const L = LIMITS[kind];
    if (nDay > L.day) return limitResp(`오늘 이 곳에서 ${L.name}를 너무 많이 써서 잠시 막아 두었어요. 내일 다시 쓸 수 있어요.`);
    if (n10 > L.tenMin) return limitResp(`짧은 시간에 ${L.name}를 너무 많이 써서 잠시 쉬어요. 10분쯤 뒤에 다시 해 주세요.`);
  } catch {
    return null; // 세다가 문제가 생겨도 사용은 막지 않는다
  }
  return null;
}
const limitResp = (message) => json({ error: { code: 429, status: "TEAM_LIMIT", message } }, 429);

// ------------------------------------------------------------------ Gemini ----
async function gemini(request, env, url) {
  if (!env.GEMINI_API_KEY) {
    return json({ error: { code: 500, status: "NO_KEY", message: "GEMINI_API_KEY가 설정되지 않았어요" } }, 500);
  }
  const model = url.searchParams.get("model") || "";
  if (!MODEL_RE.test(model)) return json({ error: { code: 400, status: "BAD_MODEL", message: "model" } }, 400);
  // 본문을 읽지 않고 그대로 넘겨서 CPU를 거의 쓰지 않는다 (이미지가 들어 있어 몇 MB가 될 수 있다)
  // GEMINI_BASE_URL은 내 컴퓨터에서 가짜 서버로 시험할 때만 쓴다 (.dev.vars). 배포에서는 넣지 않는다
  const base = env.GEMINI_BASE_URL || GEMINI_BASE;
  const r = await fetch(`${base}${model}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
    body: request.body,
  });
  return new Response(r.body, {
    status: r.status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

// ------------------------------------------------------------ 이미지 만들기 ----
// 무료 Workers AI. 본문은 읽지 않고 그대로 넘겨서 Worker CPU를 거의 쓰지 않는다
//   model=klein  : FLUX.2 klein 4B. 브라우저가 만든 multipart(prompt, width, height, input_image_0…)를 그대로 전달 (제품 사진을 넣어 합성 가능)
//   model=schnell: FLUX.1 schnell. JSON {prompt, steps} (정사각형만, 더 저렴) — klein이 안 될 때 대신 쓴다
const IMAGE_MODELS = { klein: "@cf/black-forest-labs/flux-2-klein-4b", schnell: "@cf/black-forest-labs/flux-1-schnell" };
async function image(request, env, url) {
  if (!env.AI) return json({ error: "NO_AI", message: "Workers AI가 연결되지 않았어요" }, 500);
  const key = url.searchParams.get("model") || "klein";
  const model = IMAGE_MODELS[key];
  if (!model) return json({ error: "BAD_MODEL" }, 400);
  const len = Number(request.headers.get("content-length") || 0);
  if (len > 10_000_000) return json({ error: "TOO_BIG", message: "이미지가 너무 커요" }, 413);
  try {
    let out;
    if (key === "klein") {
      const contentType = request.headers.get("content-type") || "";
      if (!contentType.startsWith("multipart/form-data")) return json({ error: "BAD_BODY" }, 400);
      out = await env.AI.run(model, { multipart: { body: request.body, contentType } });
    } else {
      const body = await request.json();
      out = await env.AI.run(model, { prompt: String(body.prompt || "").slice(0, 2000), steps: Math.min(8, Math.max(1, Number(body.steps) || 4)) });
    }
    const b64 = out && typeof out.image === "string" ? out.image : "";
    if (!b64) return json({ error: "NO_IMAGE", message: "이미지를 받지 못했어요" }, 502);
    // 큰 문자열을 JSON.stringify 하지 않고 이어 붙여서 CPU를 아낀다 (base64에는 따옴표가 없다)
    return new Response('{"image":"' + b64 + '"}', { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
  } catch (e) {
    const msg = String(e && e.message ? e.message : e);
    const limit = /neuron|quota|limit|429|exceed|daily/i.test(msg);
    return json({ error: limit ? "LIMIT" : "AI_ERROR", message: msg.slice(0, 300) }, limit ? 429 : 502);
  }
}

// -------------------------------------------------------------- 실행 기록 ----
// 팀 공유 기록. D1(무료: 하루 쓰기 10만 번) 한 테이블에 저장하고 7일이 지나면 지운다
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
let historyReady = false;
async function historyTable(db) {
  if (historyReady) return;
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS history (id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT, sub TEXT, thumb TEXT, data TEXT, created INTEGER, updated INTEGER)"),
    db.prepare("CREATE INDEX IF NOT EXISTS history_updated ON history (updated)"),
  ]);
  // 목록 카드용 미리보기(카피 제목 몇 개·사는 이유 한 줄). 예전 표에는 칸이 없어서 한 번 더한다
  try {
    await db.prepare("ALTER TABLE history ADD COLUMN peek TEXT").run();
  } catch {
    /* 이미 있음 */
  }
  historyReady = true;
}
async function history(request, env, url) {
  const db = env.DB;
  if (!db) return json({ error: "NO_DB", message: "기록 저장소가 연결되지 않았어요" }, 501);
  await historyTable(db);
  const now = Date.now();
  const id = url.searchParams.get("id");
  if (request.method === "GET") {
    if (id) {
      const row = await db.prepare("SELECT * FROM history WHERE id = ? AND updated > ?").bind(id, now - KEEP_MS).first();
      return row ? json(row) : json({ error: "NOT_FOUND", message: "기록이 없거나 7일이 지나 지워졌어요" }, 404);
    }
    const kind = url.searchParams.get("kind");
    // 검색어가 있으면 제목·설명(브랜드명·제품명)에서 찾는다 (띄어쓰기로 나눈 낱말이 모두 들어간 것)
    const words = String(url.searchParams.get("q") || "").trim().slice(0, 60).split(/\s+/).filter(Boolean).slice(0, 5);
    const where = ["updated > ?"], args = [now - KEEP_MS];
    if (kind) where.push("kind = ?"), args.push(kind);
    for (const w of words) {
      where.push("(title || ' ' || IFNULL(sub, '')) LIKE ? ESCAPE '\\'");
      args.push("%" + w.replace(/[\\%_]/g, (c) => "\\" + c) + "%");
    }
    const q = db.prepare(`SELECT id, kind, title, sub, thumb, peek, created, updated FROM history WHERE ${where.join(" AND ")} ORDER BY updated DESC LIMIT 60`).bind(...args);
    const { results } = await q.all();
    return json({ items: results || [] }, 200, { "cache-control": "no-store" });
  }
  if (request.method === "DELETE") {
    if (!id) return json({ error: "BAD_ID" }, 400);
    await db.prepare("DELETE FROM history WHERE id = ?").bind(id).run();
    return json({ ok: true });
  }
  if (request.method === "POST") {
    const len = Number(request.headers.get("content-length") || 0);
    if (len > 1_800_000) return json({ error: "TOO_BIG", message: "기록이 너무 커요" }, 413);
    const b = await request.json();
    const kind = ["keyword", "copy"].includes(b.kind) ? b.kind : null;
    if (!kind) return json({ error: "BAD_KIND" }, 400);
    const rid = /^[A-Za-z0-9_-]{8,40}$/.test(String(b.id || "")) ? b.id : crypto.randomUUID().replace(/-/g, "");
    const data = typeof b.data === "string" ? b.data : JSON.stringify(b.data || {});
    const thumb = String(b.thumb || "").startsWith("data:image/") && String(b.thumb).length < 120_000 ? b.thumb : "";
    const peek = typeof b.peek === "string" && b.peek.length <= 2000 ? b.peek : "";
    await db.batch([
      db
        .prepare("INSERT INTO history (id, kind, title, sub, thumb, data, created, updated, peek) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET title = excluded.title, sub = excluded.sub, thumb = excluded.thumb, data = excluded.data, updated = excluded.updated, peek = excluded.peek")
        .bind(rid, kind, String(b.title || "").slice(0, 120), String(b.sub || "").slice(0, 200), thumb, data, now, now, peek),
      db.prepare("DELETE FROM history WHERE updated < ?").bind(now - KEEP_MS),
    ]);
    return json({ ok: true, id: rid });
  }
  return json({ error: "BAD_METHOD" }, 405);
}

// ------------------------------------------------------------- 상세페이지 ----
function isBlockedHost(hostname) {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) {
    const [a, b] = h.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  if (h.includes(":")) return true; // IPv6 주소를 직접 쓴 경우는 받지 않는다
  return false;
}

async function proxyFetch(url, env) {
  const target = url.searchParams.get("url") || "";
  const referer = url.searchParams.get("referer") || "";
  let t;
  try {
    t = new URL(target);
  } catch {
    return json({ error: "BAD_URL", message: "주소 형식이 올바르지 않아요" }, 400);
  }
  const devLocal = env.DEV_ALLOW_LOCAL === "1" && t.hostname === "127.0.0.1"; // 내 컴퓨터 시험용 (.dev.vars)
  if (!["http:", "https:"].includes(t.protocol) || (isBlockedHost(t.hostname) && !devLocal)) {
    return json({ error: "BAD_URL", message: "공개된 웹 주소만 읽을 수 있어요" }, 400);
  }
  const headers = {
    "User-Agent": UA,
    "Accept-Language": "ko-KR,ko;q=0.9,en;q=0.5",
    Accept: "text/html,application/xhtml+xml,image/avif,image/webp,*/*;q=0.8",
  };
  if (referer.startsWith("http")) headers.Referer = referer;
  let r;
  try {
    r = await fetch(t.toString(), { headers, redirect: "follow", cf: { cacheTtl: 600, cacheEverything: false } });
  } catch (e) {
    return json({ error: "FETCH_FAILED", message: String(e && e.message ? e.message : e).slice(0, 120) }, 502);
  }
  const len = Number(r.headers.get("content-length") || 0);
  if (len > MAX_FETCH_BYTES) {
    return json({ error: "TOO_BIG", message: "파일이 너무 커요" }, 413);
  }
  return new Response(r.body, {
    status: r.status,
    headers: {
      "content-type": r.headers.get("content-type") || "application/octet-stream",
      "x-final-url": r.url || t.toString(),
      "x-upstream-status": String(r.status),
      "cache-control": "no-store",
    },
  });
}

// ------------------------------------------------------------------ 네이버 ----
async function naver(url, env) {
  const id = env.NAVER_CLIENT_ID;
  const secret = env.NAVER_CLIENT_SECRET;
  if (!id || !secret) return json({ error: "NO_NAVER_KEY" }, 400);
  const kind = url.searchParams.get("kind") || "";
  const query = (url.searchParams.get("query") || "").slice(0, 200);
  const display = Math.min(Math.max(Number(url.searchParams.get("display") || 10), 1), 100);
  if (!NAVER_KINDS.has(kind) || !query) return json({ error: "BAD_REQUEST" }, 400);

  const params = new URLSearchParams({ query, display: String(display), start: "1", sort: "sim" });
  const hubParams = new URLSearchParams(params);
  hubParams.set("format", "json");
  const tries = [
    [`${NAVER_HUB}/${kind}?${hubParams}`, { "X-NCP-APIGW-API-KEY-ID": id, "X-NCP-APIGW-API-KEY": secret }],
    [`${NAVER_OLD}/${kind}.json?${params}`, { "X-Naver-Client-Id": id, "X-Naver-Client-Secret": secret }],
  ];
  let authFailed = false;
  for (const [u, headers] of tries) {
    let r;
    try {
      r = await fetch(u, { headers });
    } catch {
      continue;
    }
    if (r.status === 401 || r.status === 403) {
      authFailed = true;
      continue;
    }
    if (r.status === 404) continue;
    if (!r.ok) return json({ error: "NAVER_HTTP", message: `네이버 응답 코드 ${r.status}` }, 502);
    const data = await r.json();
    return json({ items: data.items || [] });
  }
  if (authFailed) {
    return json(
      { error: "NAVER_AUTH", message: "네이버 API 키가 올바르지 않거나, API HUB에서 검색 API 사용 신청이 안 되어 있어요" },
      400, // 401은 화면에서 '다시 로그인'으로 처리하므로 쓰지 않는다
    );
  }
  return json({ items: [] });
}

// 서버(Worker) 호출과 Gemini 모델 순환 — copy_engine.py의 call_json을 브라우저로 옮긴 것

let onAuthLost = () => {};
export function setAuthLostHandler(fn) {
  onAuthLost = fn;
}

export async function api(path, opts = {}) {
  const headers = { "X-App": "1", ...(opts.headers || {}) };
  const r = await fetch(path, { ...opts, headers, credentials: "same-origin" });
  if (r.status === 401 && path !== "/api/login") {
    onAuthLost();
    throw new Error("AUTH: 비밀번호를 다시 입력해 주세요");
  }
  return r;
}

export async function apiJson(path, opts) {
  const r = await api(path, opts);
  let data = null;
  try {
    data = await r.json();
  } catch {
    data = null;
  }
  return { ok: r.ok, status: r.status, data };
}

export const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

// ------------------------------------------------------------------ 모델 ----
// 무료 하루 한도 (AI Studio 사용량 화면, 2026-11-03 확인)
//   Flash-Lite 3.5 / 3.1 : 500회   Gemma 4 : 14,400회(분당 토큰 16K)   Flash 계열 : 각 20회
// 무료 등급 하루 한도(2026-12 AI Studio 기준): Flash 계열 각 20회, Flash-Lite 각 500회, Gemma 4 각 14,400회
// 앞 모델이 하루·분당 한도에 걸리면 자동으로 다음 모델로 넘어간다. 모델을 여러 개 이어 둘수록 한도에 덜 걸린다.
export const KEYWORD_CHAIN = ["gemini-3.6-flash", "gemini-3-flash-preview", "gemini-3.8-flash", "gemini-4-hydrogen", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
export const LITE_CHAIN = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemma-4-31b-it", "gemma-4-26b-a4b-it"];
// 카피 쓰기: Flash 4종(하루 약 80회) → Gemma 4(하루 28,800회, 1~2분 걸림) → Flash-Lite
export const WRITE_CHAIN = ["gemini-3-flash-preview", "gemini-3.6-flash", "gemini-3.8-flash", "gemini-4-hydrogen", "gemma-4-31b-it", "gemma-4-26b-a4b-it", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
export const SEARCH_CHAIN = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3-flash-preview", "gemini-3.6-flash"];
const REQUEST_TIMEOUT_MS = 90_000; // 이보다 오래 답이 없으면 다음 모델로 넘어간다 (구글이 붐빌 때 카피 쓰기가 60초를 넘기는 일이 있어 넉넉히)
const GEMMA_TIMEOUT_MS = 200_000; // Gemma는 느려서(카피 한 번에 1~2분) 더 기다린다

/** 무료 등급 하루 한도는 미국 서부 자정에 다시 채워진다 → 그 시각(초)을 돌려준다 */
function nextPacificMidnight() {
  const nowMs = Date.now();
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour12: false, hour: "numeric", minute: "numeric", second: "numeric" })
      .formatToParts(new Date(nowMs))
      .map((x) => [x.type, x.value]),
  );
  const passed = ((Number(parts.hour) % 24) * 3600 + Number(parts.minute) * 60 + Number(parts.second)) * 1000;
  return (nowMs - passed + 24 * 3600 * 1000) / 1000 + 60;
}

export class AllModelsFailed extends Error {
  constructor(tries, lastError = "") {
    super("ALL_MODELS_FAILED: " + tries.map(([m, k]) => `${m}:${k}`).join(", ") + (lastError ? ` | 마지막 오류: ${lastError}` : ""));
    this.tries = tries;
    this.lastError = lastError;
  }
}

// 한도에 걸린 모델은 잠시 건너뛴다 (이 탭 안에서 공유, 새로고침해도 유지)
const EXHAUSTED = loadMap("lt_exhausted");
const COOLDOWN = {};

function loadMap(k) {
  try {
    return JSON.parse(localStorage.getItem(k) || "{}");
  } catch {
    return {};
  }
}
function saveExhausted() {
  try {
    localStorage.setItem("lt_exhausted", JSON.stringify(EXHAUSTED));
  } catch {
    /* 저장 못 해도 동작에는 문제 없음 */
  }
}

const now = () => Date.now() / 1000;
const blocked = (slot) => (EXHAUSTED[slot] || 0) > now() || (COOLDOWN[slot] || 0) > now();

function classify(msg) {
  if (msg.includes("API_KEY_INVALID") || msg.includes("API key not valid")) return "fatal";
  if (msg.includes("NO_KEY")) return "fatal";
  if (msg.includes("PerDay")) return "day";
  if (msg.includes("RESOURCE_EXHAUSTED") || msg.includes("429")) return "minute";
  if (["UNAVAILABLE", "503", "500", "INTERNAL", "DEADLINE", "timed out", "Timeout", "TIMEOUT", "NETWORK"].some((k) => msg.includes(k))) return "busy";
  return "skip";
}

export function parseJsonLoose(text) {
  let t = (text || "").trim();
  t = t.replace(/^```(?:json)?\s*/s, "").replace(/\s*```$/s, "").trim();
  try {
    return JSON.parse(t);
  } catch (e) {
    const a = t.indexOf("{");
    const b = t.lastIndexOf("}");
    if (a !== -1 && b > a) return JSON.parse(t.slice(a, b + 1));
    throw e;
  }
}

function coerce(data, expect) {
  if (Array.isArray(data)) data = expect ? { [expect]: data } : { _list: data };
  if (!data || typeof data !== "object") throw new Error("BAD_SHAPE");
  if (expect && !(expect in data)) throw new Error("MISSING_KEY:" + expect);
  return data;
}

// parts: [{text}] 또는 [{image: base64, mime}]
function toGeminiParts(parts) {
  return parts.map((p) => (p.image ? { inlineData: { mimeType: p.mime || "image/jpeg", data: p.image } } : { text: p.text }));
}

async function geminiOnce(model, instruction, parts, tools) {
  const gemma = model.startsWith("gemma");
  const body = { contents: [{ role: "user", parts: [] }] };
  if (tools) {
    body.systemInstruction = { parts: [{ text: instruction }] };
    body.tools = tools;
    body.contents[0].parts = toGeminiParts(parts);
  } else if (gemma) {
    // Gemma는 시스템 지시문·JSON 모드가 없어서 본문 앞에 붙인다
    body.contents[0].parts = [{ text: instruction }, ...toGeminiParts(parts)];
  } else {
    body.systemInstruction = { parts: [{ text: instruction }] };
    body.generationConfig = { responseMimeType: "application/json" };
    body.contents[0].parts = toGeminiParts(parts);
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), gemma ? GEMMA_TIMEOUT_MS : REQUEST_TIMEOUT_MS);
  const t0 = performance.now();
  let r;
  try {
    r = await api(`/api/gemini?model=${encodeURIComponent(model)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
  } catch (e) {
    if (String(e.message).startsWith("AUTH")) throw e;
    throw new Error(e.name === "AbortError" ? "TIMEOUT: 답이 너무 오래 걸려요" : "NETWORK: " + e.message);
  } finally {
    clearTimeout(timer);
  }
  const raw = await r.text();
  if (r.status === 429 && raw.includes("TEAM_LIMIT")) {
    let m = "사용량이 많아 잠시 막아 두었어요.";
    try {
      m = JSON.parse(raw).error.message || m;
    } catch {
      /* 무시 */
    }
    throw new Error("LIMIT: " + m);
  }
  if (!r.ok) throw new Error(`HTTP ${r.status} ${raw.slice(0, 1200)}`);
  const res = JSON.parse(raw);
  const cand = (res.candidates || [])[0] || {};
  const text = ((cand.content && cand.content.parts) || [])
    .filter((p) => typeof p.text === "string" && !p.thought)
    .map((p) => p.text)
    .join("");
  const u = res.usageMetadata || {};
  const meta = {
    model,
    prompt_tokens: u.promptTokenCount ?? null,
    output_tokens: u.candidatesTokenCount ?? null,
    seconds: Math.round((performance.now() - t0) / 100) / 10,
  };
  if (!text.trim()) throw new Error("EMPTY_RESPONSE " + (cand.finishReason || ""));
  if (tools) {
    const gm = cand.groundingMetadata || {};
    const sources = [];
    for (const ch of gm.groundingChunks || []) {
      if (ch.web && ch.web.uri) sources.push({ title: String(ch.web.title || ""), uri: String(ch.web.uri) });
    }
    const failed = [];
    for (const m of (cand.urlContextMetadata || {}).urlMetadata || []) {
      if (!String(m.urlRetrievalStatus || "").includes("SUCCESS")) failed.push(String(m.retrievedUrl || ""));
    }
    const uniq = [...new Map(sources.map((s) => [s.uri, s])).values()];
    return [{ text: text.trim(), sources: uniq, url_failed: failed }, meta];
  }
  return [parseJsonLoose(text), meta];
}

/**
 * 모델을 차례로 시도한다. 한도(하루)·붐빔·분당 한도에 걸리면 다음 모델로 넘어간다.
 * tools를 주면(웹 검색 등) Gemini만 쓰고, 결과는 {text, sources, url_failed}.
 * onWait(초): 모든 모델이 잠시 막혀 기다릴 때 화면에 알리기 위한 콜백
 */
export async function callJson(chain, instruction, parts, { expect = null, tools = null, onWait = null, onNote = null } = {}) {
  if (tools) chain = chain.filter((m) => !m.startsWith("gemma"));
  const nImg = parts.filter((p) => p.image).length;
  const estTokens = parts.filter((p) => p.text).reduce((s, p) => s + p.text.length, 0) / 1.5 + nImg * 1100;
  const tries = [];
  const errors = {};
  let lastError = "";

  for (let round = 0; round < 3; round++) {
    let attempted = false;
    for (const m of chain) {
      const slot = tools ? `${m}+tools` : m; // 웹 검색 한도는 일반 호출과 따로 센다
      if (blocked(slot)) continue;
      if (m.startsWith("gemma") && estTokens > 11000) {
        // Gemma는 분당 토큰 한도가 16K
        tries.push([m, "too_big"]);
        continue;
      }
      attempted = true;
      if (m.startsWith("gemma") && onNote) onNote("빠른 AI의 오늘 무료 한도를 다 써서, 한도가 넉넉한 다른 AI(Gemma)로 쓰는 중이에요. 1~2분 걸려요.");
      try {
        let [data, meta] = await geminiOnce(m, instruction, parts, tools);
        data = coerce(data, expect);
        meta.tries = tries;
        return [data, meta];
      } catch (e) {
        const msg = String(e && e.message ? e.message : e);
        if (msg.startsWith("AUTH") || msg.startsWith("LIMIT")) throw e;
        let kind = e instanceof SyntaxError ? "skip" : classify(msg);
        tries.push([m, kind]);
        errors[m] = msg.slice(0, 1200);
        lastError = Object.entries(errors)
          .map(([k, v]) => `${k}: ${v}`)
          .join(" || ");
        if (kind === "minute" && (tools || msg.includes("limit: 0"))) kind = "day"; // 웹 검색 한도·무료 등급에 없는 기능은 기다려도 소용없다
        if (kind === "fatal") throw e;
        if (msg.includes("HTTP 404")) {
          EXHAUSTED[slot] = now() + 24 * 3600; // 없어진 모델은 하루 동안 건너뛴다
          saveExhausted();
          continue;
        }
        if (kind === "day") {
          EXHAUSTED[slot] = nextPacificMidnight(); // 하루 한도는 미국 서부 자정(한국 오후 4~5시)에 다시 채워진다
          saveExhausted();
        } else if (kind === "minute") COOLDOWN[slot] = now() + 25;
        else if (kind === "busy") COOLDOWN[slot] = now() + 8;
      }
    }
    const slots = chain.map((m) => (tools ? `${m}+tools` : m));
    const waits = slots
      .filter((x) => x in COOLDOWN && (EXHAUSTED[x] || 0) <= now() && COOLDOWN[x] > now())
      .map((x) => COOLDOWN[x] - now());
    if (!waits.length && !attempted) break;
    if (waits.length) {
      const w = Math.min(Math.max(Math.min(...waits), 1), 25);
      if (onWait) onWait(Math.round(w));
      await sleep(w * 1000);
    }
  }
  throw new AllModelsFailed(tries, lastError);
}

export function friendlyError(e) {
  if (e && String(e.message || "").startsWith("LIMIT: ")) return String(e.message).slice(7);
  if (e instanceof AllModelsFailed) {
    const kinds = e.tries.map(([, k]) => k);
    const has = (k) => kinds.includes(k);
    if (kinds.length && kinds.every((k) => k === "day" || k === "too_big")) {
      return "오늘 쓸 수 있는 무료 AI 한도를 다 썼어요. 매일 오후 4시(한국 시간, 11월 초~3월 초에는 오후 5시)에 다시 채워져요.";
    }
    if (kinds.length && kinds.every((k) => k === "skip") && (e.lastError.includes("NOT_FOUND") || e.lastError.includes("HTTP 404"))) {
      return "설정된 Gemini 모델을 쓸 수 없어요. Google이 모델을 종료했을 수 있어요. public/js/api.js의 모델 목록에 새 모델 이름을 넣어야 합니다.";
    }
    if (has("minute")) return "무료 AI의 1분 사용 한도에 걸렸어요. 1분쯤 뒤에 다시 눌러 주세요. (오늘 한도는 남아 있어요)";
    if (has("busy")) return "구글 AI 서버가 지금 붐벼요. 구글 쪽 일시적인 문제라 1~2분 뒤에 다시 누르면 돼요.";
    return "지금 쓸 수 있는 무료 AI가 모두 붐비거나 한도에 걸렸어요. 1~2분 뒤에 다시 눌러주세요.";
  }
  const s = String(e && e.message ? e.message : e);
  if (s.includes("API_KEY_INVALID") || s.includes("API key not valid")) {
    return "API 키가 올바르지 않아요. Cloudflare 대시보드의 GEMINI_API_KEY 값을 다시 확인해주세요.";
  }
  if (s.includes("NO_KEY")) return "GEMINI_API_KEY가 설정되지 않았어요. Cloudflare 대시보드 → Settings → Variables and Secrets에 등록해주세요.";
  if (s.startsWith("AUTH")) return "비밀번호를 다시 입력해 주세요.";
  return "문제가 생겼어요: " + s.slice(0, 160);
}

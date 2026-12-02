// 상세페이지 읽기 — copy_engine.py의 fetch_page를 브라우저로 옮긴 것.
// HTML·이미지는 Worker(/api/fetch)가 대신 받아 오고, 분석과 이미지 자르기는 이 브라우저에서 한다.
import { api } from "./api.js";

export const MAX_TILES = 16; // AI에 넘기는 이미지 조각 수 (조각 하나 ≈ 1,100토큰)

const SKIP_IMG = /(icon|logo|sprite|loading|blank|pixel|spacer|btn_|button|arrow|gnb|footer|header|\.svg|\.gif)/i;
const DETAIL = /(detail|desc|goods_?info|prd_?info|product_?info|상세)/i;
const NOT_DETAIL =
  /(review|related|recommend|banner|swiper|slide|event|coupon|popup|login|insta|sticker|thumb|best|ranking|footer|header|gnb|lnb|nav|menu|cart|basket|quick|share)/i;
const IMG_ATTRS = ["ec-data-src", "data-src", "data-original", "data-lazy-src", "data-lazy", "data-url", "data-echo", "src"];
const IMG_URL = /\.(jpe?g|png|webp)(\?|$)/i;
// 자동 읽기를 막아 두는 큰 쇼핑몰 — 두드리지 않고 웹 검색으로 자료를 모은다
export const BLOCKING_SITES = {
  "coupang.com": "쿠팡",
  "oliveyoung.co.kr": "올리브영",
  "musinsa.com": "무신사",
  "29cm.co.kr": "29CM",
  "smartstore.naver.com": "네이버 스마트스토어",
  "brand.naver.com": "네이버 브랜드스토어",
  "11st.co.kr": "11번가",
  "gmarket.co.kr": "G마켓",
  "auction.co.kr": "옥션",
};

export function siteName(url) {
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
  for (const [k, v] of Object.entries(BLOCKING_SITES)) if (host === k || host.endsWith("." + k)) return v;
  return "";
}

function abs(base, u) {
  try {
    return new URL(u, base).href;
  } catch {
    return "";
  }
}

// ------------------------------------------------------------- 가져오기 ----
async function proxied(url, referer, asBlob) {
  const q = new URLSearchParams({ url });
  if (referer) q.set("referer", referer);
  const r = await api(`/api/fetch?${q}`);
  const finalUrl = r.headers.get("x-final-url") || url;
  if (r.headers.get("content-type")?.startsWith("application/json") && !r.headers.get("x-upstream-status")) {
    const err = await r.json().catch(() => ({}));
    throw new Error(err.message || err.error || `응답 코드 ${r.status}`);
  }
  if (asBlob) return { status: r.status, blob: await r.blob(), finalUrl };
  const buf = await r.arrayBuffer();
  let html;
  try {
    html = new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    try {
      html = new TextDecoder("euc-kr").decode(buf); // cp949 페이지
    } catch {
      html = new TextDecoder("utf-8").decode(buf);
    }
  }
  return { status: r.status, html, finalUrl };
}

// ----------------------------------------------------------- 이미지 조각 ----
/** 긴 상세페이지 이미지를 글자가 읽히는 크기의 조각으로 자른다. 결과: [{image: base64, mime}] */
export async function tilesFromBlob(blob, maxW = 1000, tileH = 1500, overlap = 60) {
  let bmp;
  try {
    bmp = await createImageBitmap(blob);
  } catch {
    return [];
  }
  if (bmp.width < 300 || bmp.height < 150) return [];
  const scale = bmp.width > maxW ? maxW / bmp.width : 1;
  const w = Math.round(bmp.width * scale);
  const h = Math.round(bmp.height * scale);
  const out = [];
  let y = 0;
  while (y < h) {
    const ch = Math.min(tileH, h - y);
    if (ch >= 120) {
      const c = document.createElement("canvas");
      c.width = w;
      c.height = ch;
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, w, ch);
      ctx.drawImage(bmp, 0, y / scale, bmp.width, ch / scale, 0, 0, w, ch);
      const data = c.toDataURL("image/jpeg", 0.82).split(",")[1];
      out.push({ image: data, mime: "image/jpeg" });
    }
    if (y + tileH >= h) break;
    y += tileH - overlap;
  }
  bmp.close && bmp.close();
  return out;
}

/** 이미지를 AI에 보낼 수 있는 크기로 (긴 변 maxSide px, JPEG) */
export async function imageForAI(blob, maxSide = 2000) {
  const okType = ["image/jpeg", "image/png", "image/webp"].includes(blob.type);
  if (okType && blob.size < 3_500_000) {
    return { image: await blobToBase64(blob), mime: blob.type };
  }
  const bmp = await createImageBitmap(blob);
  const s = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * s);
  c.height = Math.round(bmp.height * s);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  return { image: c.toDataURL("image/jpeg", 0.88).split(",")[1], mime: "image/jpeg" };
}

export function blobToBase64(blob) {
  return new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result).split(",")[1]);
    fr.onerror = rej;
    fr.readAsDataURL(blob);
  });
}

/** 이미지를 6장씩 동시에 받아 순서대로 조각낸다. 조각이 충분히 모이면 멈춘다. → [tiles, more] */
export async function downloadTiles(urls, referer, maxTiles) {
  const one = async (u) => {
    try {
      const { status, blob } = await proxied(u, referer, true);
      return status < 400 ? await tilesFromBlob(blob) : [];
    } catch {
      return [];
    }
  };
  const tiles = [];
  for (let i = 0; i < urls.length; i += 6) {
    const got = await Promise.all(urls.slice(i, i + 6).map(one));
    for (const t of got) tiles.push(...t);
    if (tiles.length >= maxTiles) return [tiles.slice(0, maxTiles), i + 6 < urls.length || tiles.length > maxTiles];
  }
  return [tiles, false];
}

// ------------------------------------------------------------- HTML 분석 ----
function textOf(root) {
  // BeautifulSoup get_text("\n")처럼 글자 조각마다 줄을 바꾼다
  const doc = root.ownerDocument || root;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const out = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) out.push(n.data);
  return out.join("\n");
}
const linesOf = (root) =>
  textOf(root)
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);

function imgSrc(img) {
  for (const a of IMG_ATTRS) {
    const v = (img.getAttribute(a) || "").trim();
    if (v && !v.startsWith("data:")) return v;
  }
  return (img.getAttribute("srcset") || img.getAttribute("data-srcset") || "").trim().split(" ")[0];
}

/** 상세 영역 안에 깊이 들어 있을수록 높은 점수, 리뷰·배너·추천 영역 안이면 -1 */
function areaScore(el) {
  let score = 0;
  for (let p = el.parentElement; p; p = p.parentElement) {
    const tag = p.tagName.toLowerCase();
    if (tag === "html" || tag === "body") continue;
    const name = [p.id || "", ...(p.classList ? [...p.classList] : [])].join(" ").trim();
    if (!name) continue;
    if (NOT_DETAIL.test(name)) return -1;
    if (DETAIL.test(name)) score += 1;
  }
  return score;
}

function htmlImages(root, base, bonus = 0) {
  const out = [];
  for (const img of root.querySelectorAll("img")) {
    const w = String(img.getAttribute("width") || "").replace(/\D/g, "");
    if (w && Number(w) < 200) continue;
    const src = imgSrc(img);
    if (!src || SKIP_IMG.test(src)) continue;
    const score = areaScore(img);
    if (score >= 0) {
      const u = abs(base, src);
      if (u) out.push([score + bonus, u]);
    }
  }
  return out;
}

const parseHtml = (s) => new DOMParser().parseFromString(s, "text/html");

/** 페이지에 숨어 있는 데이터(JSON)에서 상세 설명 글과 이미지를 찾는다. (컬리·Next.js 쇼핑몰 등) */
function walkJson(o, path, base, texts, imgs, depth = 0) {
  if (depth > 40) return;
  if (Array.isArray(o)) {
    for (const v of o) walkJson(v, path, base, texts, imgs, depth + 1);
  } else if (o && typeof o === "object") {
    for (const [k, v] of Object.entries(o)) walkJson(v, `${path}.${k}`, base, texts, imgs, depth + 1);
  } else if (typeof o === "string") {
    if (NOT_DETAIL.test(path) || !DETAIL.test(path)) return;
    const s = o.trim();
    if (s[0] === "{" || s[0] === "[") {
      try {
        walkJson(JSON.parse(s), path, base, texts, imgs, depth + 1);
        return;
      } catch {
        /* 일반 글 */
      }
    }
    if (s.includes("<img") || s.includes("</p>") || s.includes("<br")) {
      const sub = parseHtml(s);
      imgs.push(...htmlImages(sub, base, 3));
      texts.push(...linesOf(sub.body || sub));
    } else if ((s.startsWith("http") || s.startsWith("//")) && IMG_URL.test(s)) {
      const u = abs(base, s);
      if (u) imgs.push([3, u]);
    } else if (s.length >= 10 && !s.startsWith("http") && !s.startsWith("//")) {
      texts.push(s);
    }
  }
}

/** window.__STATE__ = {...} 뒤의 JSON 한 덩어리만 잘라 낸다 (Python의 raw_decode 대신) */
function rawJsonAt(s, start) {
  const open = s[start];
  if (open !== "{" && open !== "[") return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{" || c === "[") depth++;
    else if (c === "}" || c === "]") {
      depth--;
      if (depth === 0) return s.slice(start, i + 1);
    }
  }
  return null;
}

function embeddedJson(doc) {
  const out = [];
  for (const sc of doc.querySelectorAll("script")) {
    const body = (sc.textContent || "").trim();
    if (!body) continue;
    const kind = (sc.getAttribute("type") || "").toLowerCase();
    try {
      if (kind.includes("json")) out.push(JSON.parse(body));
      else {
        const m = /window\.__[A-Z_]+__\s*=\s*/.exec(body);
        if (m) {
          const chunk = rawJsonAt(body, m.index + m[0].length);
          if (chunk) out.push(JSON.parse(chunk));
        }
      }
    } catch {
      /* 건너뜀 */
    }
  }
  return out;
}

/** schema.org Product 정보(제품명·브랜드·가격·설명)를 한 줄씩 */
function ldProduct(data) {
  const items = Array.isArray(data) ? data : data && typeof data === "object" ? data["@graph"] || [data] : [];
  const lines = [];
  for (const it of items) {
    if (!it || typeof it !== "object" || !String(it["@type"] || "").includes("Product")) continue;
    let brand = it.brand;
    if (brand && typeof brand === "object") brand = brand.name;
    let offers = it.offers;
    if (Array.isArray(offers)) offers = offers[0];
    const price = offers && typeof offers === "object" ? offers.price : null;
    lines.push(it.name ? `제품명: ${it.name}` : "", brand ? `브랜드: ${brand}` : "", price ? `가격: ${price}원` : "", String(it.description || ""));
  }
  return lines.filter(Boolean);
}

/** 결과: {ok, text, images:[tiles], notes} */
export async function fetchPage(url, maxTiles = MAX_TILES) {
  const notes = [];
  const site = siteName(url);
  if (site) return { ok: false, text: "", images: [], notes: [`${site}은(는) 직접 읽기를 막아 둔 사이트라 웹 검색으로 자료를 모았어요`] };
  let res;
  try {
    res = await proxied(url, null, false);
  } catch (e) {
    if (String(e.message).startsWith("AUTH")) throw e;
    return { ok: false, text: "", images: [], notes: [`링크를 열지 못했어요: ${String(e.message).slice(0, 80)}`] };
  }
  if (res.status >= 400) return { ok: false, text: "", images: [], notes: [`링크가 막혀 있어요 (응답 코드 ${res.status})`] };
  const final = res.finalUrl;
  const doc = parseHtml(res.html);

  const head = [];
  for (const sel of ["meta[property='og:title']", "meta[property='og:description']", "meta[name='description']"]) {
    const el = doc.querySelector(sel);
    if (el && el.getAttribute("content")) head.push(el.getAttribute("content").trim());
  }

  // 1) 숨은 데이터(JSON)에서 제품 정보·상세 설명
  const jsonTexts = [];
  let cands = [];
  for (const data of embeddedJson(doc)) {
    head.push(...ldProduct(data));
    walkJson(data, "", final, jsonTexts, cands);
  }

  // 2) <noscript> 안의 이미지 (지연 로딩 페이지는 진짜 주소가 여기 있다)
  for (const ns of doc.querySelectorAll("noscript")) {
    const s = areaScore(ns);
    if (s >= 0) cands.push(...htmlImages(parseHtml(ns.innerHTML), final, s));
  }

  // 3) 상세 설명을 따로 띄우는 iframe (같은 사이트 안, 최대 2개)
  const frames = [...doc.querySelectorAll("iframe")]
    .filter((f) => DETAIL.test([f.id || "", f.getAttribute("src") || ""].join(" ")))
    .slice(0, 2);
  for (const fr of frames) {
    try {
      const fu = abs(final, fr.getAttribute("src"));
      if (!fu || new URL(fu).hostname !== new URL(final).hostname) continue;
      const f = await proxied(fu, final, false);
      if (f.status < 400) {
        const fdoc = parseHtml(f.html);
        cands.push(...htmlImages(fdoc, f.finalUrl, 3));
        jsonTexts.push(...linesOf(fdoc.body || fdoc));
      }
    } catch {
      /* 건너뜀 */
    }
  }

  // 4) 본문 이미지 — 상세 영역 점수 순 (같은 점수면 페이지 순서)
  for (const t of doc.querySelectorAll("script,style,noscript,svg,iframe,form,header,footer,nav")) t.remove();
  cands.push(...htmlImages(doc, final));
  const lines = linesOf(doc.body || doc);
  const text = [...new Set([...head, ...jsonTexts, ...lines])].join("\n").slice(0, 20000);

  const order = cands.map((_, i) => i).sort((a, b) => cands[b][0] - cands[a][0] || a - b);
  const urls = [...new Set(order.map((i) => cands[i][1]))].slice(0, 40);
  const [tiles, more] = await downloadTiles(urls, final, maxTiles);
  if (more) notes.push(`상세 이미지가 길어서 앞부분 ${maxTiles}조각만 읽었어요`);

  if (text.length < 200 && !tiles.length) {
    return { ok: false, text, images: [], notes: [...notes, "페이지에서 읽을 내용이 거의 없어요 (막혀 있거나 화면을 JS로 그리는 페이지일 수 있어요)"] };
  }
  if (text.length < 200) notes.push("글자는 거의 없고 이미지 위주 페이지예요 — 이미지 속 글자를 AI가 읽어요");
  return { ok: true, text, images: tiles, notes };
}

// ------------------------------------------------------- 북마크 복사본 ----
export const CLIP_MARK = "[상세페이지 가져오기]";

/** 북마크로 복사한 내용이면 [페이지 주소, 본문 글, 이미지 주소 목록], 아니면 null */
export function parseClip(text) {
  const t = (text || "").trim();
  if (!t.startsWith(CLIP_MARK)) return null;
  const nl = t.indexOf("\n");
  const first = nl === -1 ? t : t.slice(0, nl);
  const rest = nl === -1 ? "" : t.slice(nl + 1);
  const pageUrl = first.slice(CLIP_MARK.length).trim();
  const idx = rest.indexOf("---이미지---");
  let body = idx === -1 ? rest : rest.slice(0, idx);
  const imgs = idx === -1 ? "" : rest.slice(idx + "---이미지---".length);
  body = body.replace("---본문---", "").trim();
  const urls = imgs
    .split("\n")
    .map((u) => u.trim())
    .filter((u) => u.startsWith("http://") || u.startsWith("https://"));
  return [pageUrl, body, [...new Set(urls)]];
}

/** 복사본의 '제목:' 줄에서 제품명만 (뒤에 붙는 쇼핑몰·카테고리 이름은 뗀다) */
export function titleFromClip(body) {
  for (const ln of (body || "").split("\n").slice(0, 3)) {
    if (ln.startsWith("제목:")) {
      let t = ln.slice(3).trim();
      for (const sep of [" | ", " : ", " - ", " – "]) t = t.split(sep)[0];
      return t.trim().slice(0, 80);
    }
  }
  return "";
}

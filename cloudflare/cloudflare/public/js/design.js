// 디자인 시안 편집기 — 카피 + 레퍼런스 배치로 광고 이미지 시안을 만든다.
// 글자는 브라우저가 직접 그리고(한글이 깨지지 않게), 배경·제품 합성만 무료 이미지 AI(Cloudflare Workers AI)를 쓴다.
import { api, apiJson } from "./api.js";

const SIZES = { "1:1": [1080, 1080], "4:5": [1080, 1350] };
/** 지금 시안 크기. "ref"면 레퍼런스 비율 그대로 (가로 1080) */
function dims() {
  if (st.size === "ref") return [1080, Math.round(Math.min(1920, Math.max(540, 1080 / (st.ratio || 1))) / 2) * 2];
  return SIZES[st.size];
}
const FONT = '"Pretendard Variable", Pretendard, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';
const FONT_CSS = "https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css";
const PILL_ROLES = new Set(["라벨", "혜택 배지", "CTA", "말풍선"]);

// 레퍼런스 배치를 못 읽었을 때 쓰는 기본 배치 (%) — 왼쪽 정렬 큰 제목 + 오른쪽 아래 큰 제품
//  [라벨][라벨]
//  메인 타이틀 (2줄, 크게)
//  서브 카피
//                 ( 할인 스티커 )
//  [CTA]         [   제품   ]
const DEFAULT_BOX = {
  라벨: [7, 6.5, 40, 5.2],
  소제목: [7, 12.5, 70, 4.6],
  "메인 타이틀": [7, 17.5, 86, 20],
  "서브 카피": [7, 39, 60, 4.8],
  "혜택 배지": [67, 41, 22, 15],
  말풍선: [8, 58, 30, 6.5],
  CTA: [7, 87, 38, 6.4],
  기타: [7, 80, 50, 4],
};
const DEFAULT_PRODUCT_BOX = [36, 44, 60, 52];
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

let st = null; // 편집 중인 시안
let dlg = null;
let fontReady = null;

function loadFont() {
  if (fontReady) return fontReady;
  if (!document.querySelector(`link[href="${FONT_CSS}"]`)) {
    const l = document.createElement("link");
    l.rel = "stylesheet";
    l.href = FONT_CSS;
    document.head.appendChild(l);
  }
  fontReady = Promise.race([
    Promise.all([document.fonts.load(`800 40px "Pretendard Variable"`, "광고가나다"), document.fonts.load(`500 40px "Pretendard Variable"`, "광고가나다")]),
    new Promise((r) => setTimeout(r, 4000)),
  ]).catch(() => {});
  return fontReady;
}

// ------------------------------------------------------------------ 색 ----
function hexToRgb(h) {
  const m = /^#?([0-9a-f]{6})$/i.exec(h || "");
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const rgbToHex = (r, g, b) => "#" + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("");
function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  let h = 0, s2 = 0;
  const l = (mx + mn) / 2;
  if (mx !== mn) {
    const d = mx - mn;
    s2 = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h /= 6;
  }
  return [h * 360, s2, l];
}
function hsl(h, s2, l) {
  h = ((h % 360) + 360) % 360 / 360;
  const f = (n) => {
    const k = (n + h * 12) % 12;
    const a = s2 * Math.min(l, 1 - l);
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return rgbToHex(f(0) * 255, f(8) * 255, f(4) * 255);
}
function luminance(h) {
  const c = hexToRgb(h);
  if (!c) return 1;
  const [r, g, b] = c.map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function shade(hex, dl) {
  const [h, s2, l] = rgbToHsl(hexToRgb(hex) || [240, 240, 240]);
  return hsl(h, s2, Math.max(0, Math.min(1, l + dl)));
}

/** 배경색 하나에서 시안 전체 색을 만든다: 글자색은 같은 색 계열의 아주 진한 색(그냥 검정보다 덜 딱딱하게), 강조는 같은 계열의 진한 색 */
function paletteFrom(base) {
  const [h, s2, l] = rgbToHsl(hexToRgb(base) || [232, 238, 246]);
  const dark = l < 0.45;
  return {
    base,
    ink: dark ? "#FFFFFF" : hsl(h, Math.min(0.45, s2 + 0.1), 0.13),
    soft: dark ? "rgba(255,255,255,.82)" : hsl(h, Math.min(0.3, s2), 0.3),
    accent: hsl(h, Math.max(0.55, Math.min(0.85, s2 + 0.35)), dark ? 0.62 : 0.4),
    marker: hsl((h + 40) % 360, 0.95, dark ? 0.55 : 0.68),
    sticker: "#FFE14A",
  };
}
const readableOn = (bg, ink = "#161616") => (luminance(bg) > 0.42 ? ink : "#FFFFFF");

/** 제품 사진의 대표 색(흰 배경은 빼고)으로 은은한 배경색을 만든다 */
function tintFromImage(bmp) {
  const c = document.createElement("canvas");
  c.width = c.height = 32;
  const x = c.getContext("2d");
  x.drawImage(bmp, 0, 0, 32, 32);
  const d = x.getImageData(0, 0, 32, 32).data;
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < d.length; i += 4) {
    const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
    if (mx > 235 && mn > 225) continue; // 흰 배경
    if (mx < 25) continue; // 검정
    const w = 1 + (mx - mn) / 40; // 색이 있는 픽셀에 무게
    r += d[i] * w; g += d[i + 1] * w; b += d[i + 2] * w; n += w;
  }
  if (!n) return null;
  const [h, s2] = rgbToHsl([r / n, g / n, b / n]);
  return hsl(h, Math.min(0.6, Math.max(0.38, s2)), 0.91);
}
/** 사진 네 귀퉁이가 밝은 단색이면(상세페이지의 흰 배경 컷) true */
function lightCorners(bmp) {
  const c = document.createElement("canvas");
  c.width = c.height = 24;
  const x = c.getContext("2d");
  x.drawImage(bmp, 0, 0, 24, 24);
  const px = [[0, 0], [23, 0], [0, 23], [23, 23], [12, 0], [0, 12]].map(([a, b2]) => x.getImageData(a, b2, 1, 1).data);
  return px.every((p) => Math.min(p[0], p[1], p[2]) > 225);
}

// --------------------------------------------------------------- 시안 만들기 ----
function slotsOf(copy) {
  if (copy.slots && copy.slots.length) return copy.slots.map((x) => ({ role: x.role, text: x.text, ri: x.ri }));
  const out = [];
  if (copy.label) out.push({ role: "라벨", text: copy.label });
  if (copy.promo) out.push({ role: "혜택 배지", text: copy.promo });
  if (copy.main_title) out.push({ role: "메인 타이틀", text: copy.main_title });
  if (copy.sub_copy) out.push({ role: "서브 카피", text: copy.sub_copy });
  if (copy.cta) out.push({ role: "CTA", text: copy.cta });
  return out;
}

/** 역할별 기본 모양: 글자색·배경은 팔레트에서. 레퍼런스에 색이 있으면 그 색 */
function styleFor(role, pal, d) {
  const S = {
    라벨: { bg: pal.ink, color: pal.base, bold: true },
    "혜택 배지": { bg: pal.sticker, color: "#1A1A1A", bold: true },
    말풍선: { bg: "#FFFFFF", color: "#1A1A1A", bold: false },
    CTA: { bg: pal.accent, color: readableOn(pal.accent), bold: true },
    소제목: { bg: "", color: pal.soft, bold: false },
    "메인 타이틀": { bg: "", color: pal.ink, bold: true },
    "서브 카피": { bg: "", color: pal.soft, bold: false },
    기타: { bg: "", color: pal.soft, bold: false },
  }[role] || { bg: "", color: pal.ink, bold: false };
  if (d) {
    if (d.bg) S.bg = d.bg;
    if (d.color) S.color = d.color;
    else if (S.bg) S.color = readableOn(S.bg);
    if (d.bold) S.bold = true;
  }
  return S;
}

function buildState({ copy, layout, brand, product, tiles, refImg }) {
  const L = layout || null;
  const hasRef = Boolean(L);
  const pal = paletteFrom((L && L.bg_color) || "#E6EEF5");
  const used = {};
  const layers = slotsOf(copy).map((x, i) => {
    const d = L && Number.isInteger(x.ri) && L.slots && L.slots[x.ri] ? L.slots[x.ri] : null;
    let box = d && d.box ? [...d.box] : null;
    if (!box) {
      // 같은 역할이 여러 번 나오면 옆이나 아래로
      const base = DEFAULT_BOX[x.role] || DEFAULT_BOX.기타;
      const k = (used[x.role] = (used[x.role] || 0) + 1) - 1;
      box = x.role === "라벨" ? [base[0] + k * 24, base[1], 22, base[3]] : [base[0], Math.min(92, base[1] + k * (base[3] + 3)), base[2], base[3]];
    }
    const sty = styleFor(x.role, pal, d);
    return {
      id: "t" + i,
      role: x.role,
      text: x.text,
      box,
      color: sty.color,
      bg: sty.bg,
      align: (d && d.align) || (hasRef ? "center" : "left"),
      bold: sty.bold,
      scale: 1,
    };
  });
  const ratio = L && L.ratio ? L.ratio : 1;
  return {
    size: L ? "ref" : "1:1",
    ratio,
    refImg: refImg || null,
    tone: null,
    brand,
    product,
    pal,
    hasRef,
    bg: { color: pal.base, img: null, prompt: (L && L.bg_prompt) || "", prev: null, userColor: Boolean(L && L.bg_color) },
    prod: { img: null, box: L && L.product_box ? [...L.product_box] : [...DEFAULT_PRODUCT_BOX], card: false, blend: true, hidden: false, desc: (L && L.product_desc) || "", from: "" },
    layers,
    sel: null,
    tiles: tiles || [],
    busy: "",
  };
}

/** 배경색이 바뀌면(제품 색으로 자동 등) 레퍼런스가 정하지 않은 글자색도 같이 맞춘다 */
function applyPalette(base) {
  const old = st.pal;
  const pal = paletteFrom(base);
  st.pal = pal;
  st.bg.color = base;
  for (const L of st.layers) {
    const before = styleFor(L.role, old, null);
    const after = styleFor(L.role, pal, null);
    if (L.color === before.color) L.color = after.color;
    if (L.bg === before.bg) L.bg = after.bg;
  }
}

// ------------------------------------------------------------------ 그리기 ----
const TRACK = { "메인 타이틀": -0.045, 소제목: -0.02, "서브 카피": -0.02, 라벨: -0.01, CTA: -0.015, "혜택 배지": -0.04, 말풍선: -0.02, 기타: -0.01 };
const LEAD = { "메인 타이틀": 1.12, 소제목: 1.3, "서브 카피": 1.35, 기타: 1.3 };
const WEIGHT = (L) => (L.role === "메인 타이틀" ? 900 : L.role === "혜택 배지" ? 900 : L.bold ? 750 : L.role === "서브 카피" || L.role === "소제목" ? 560 : 600);

function setFont(ctx, L, size) {
  ctx.font = `${WEIGHT(L)} ${size}px ${FONT}`;
  if ("letterSpacing" in ctx) ctx.letterSpacing = `${(TRACK[L.role] ?? -0.01) * size}px`;
}

function wrapLines(ctx, text, maxW) {
  const out = [];
  for (const para of String(text || "").split("\n")) {
    const words = para.split(" ");
    let line = "";
    for (const w of words) {
      const t = line ? line + " " + w : w;
      if (ctx.measureText(t).width <= maxW || !line) line = t;
      else {
        out.push(line);
        line = w;
      }
    }
    out.push(line);
  }
  return out.filter((l, i, a) => l !== "" || a.length === 1);
}

/** 칸 안에 들어가는 가장 큰 글자 크기와 줄을 정한다 */
function fitText(ctx, L, W, H) {
  const bw = (L.box[2] / 100) * W;
  const bh = (L.box[3] / 100) * H;
  const sticker = L.role === "혜택 배지" && L.bg;
  const pill = Boolean(L.bg) && !sticker;
  const lead = LEAD[L.role] || 1.2;
  const nl = String(L.text || "").split("\n").length;
  // 알약 모양 배지는 높이에 맞춰 글자를, 스티커는 원 안에
  const padY = pill ? bh * 0.24 : 0;
  const padX = pill ? bh * 0.42 : 0;
  const innerW = sticker ? Math.min(bw, bh) * 0.72 : bw - padX * 2;
  const innerH = sticker ? Math.min(bw, bh) * 0.62 : bh - padY * 2;
  let size = Math.max(12, Math.min(240, (innerH / (nl * lead)) * 1.02)) * L.scale;
  let lines = [];
  for (let i = 0; i < 50; i++) {
    setFont(ctx, L, size);
    lines = wrapLines(ctx, L.text, innerW);
    const widest = Math.max(...lines.map((l) => ctx.measureText(l).width), 1);
    const tall = lines.length * size * lead;
    if ((widest <= innerW + 1 && tall <= innerH * Math.max(1, L.scale) + 2) || size <= 12) break;
    size *= 0.94;
  }
  return { size, lines, lead, padX, padY, bw, bh, pill, sticker };
}

function roundRect(ctx, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawCover(ctx, img, x, y, w, h) {
  const s2 = Math.max(w / img.width, h / img.height);
  const iw = img.width * s2;
  const ih = img.height * s2;
  ctx.drawImage(img, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih);
}

/** 단색 대신 스튜디오 조명처럼: 위쪽은 살짝 밝게, 바닥은 살짝 진하게 */
function drawBackdrop(ctx, W, H, base) {
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, W, H);
  const g = ctx.createRadialGradient(W * 0.55, H * 0.32, 0, W * 0.55, H * 0.32, Math.max(W, H) * 0.75);
  g.addColorStop(0, shade(base, 0.06));
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  // 바닥 쪽으로 아주 천천히 진해지게 (띠가 보이지 않도록 넓게)
  const f = ctx.createLinearGradient(0, H * 0.45, 0, H);
  const [r, g2, b] = hexToRgb(shade(base, -0.12)) || [0, 0, 0];
  f.addColorStop(0, `rgba(${r},${g2},${b},0)`);
  f.addColorStop(1, `rgba(${r},${g2},${b},0.55)`);
  ctx.fillStyle = f;
  ctx.fillRect(0, H * 0.45, W, H * 0.55);
}

function drawProduct(ctx, W, H) {
  const p = st.prod;
  if (!p.img || p.hidden) return;
  const bx = (p.box[0] / 100) * W, by = (p.box[1] / 100) * H, bw = (p.box[2] / 100) * W, bh = (p.box[3] / 100) * H;
  const s2 = Math.min(bw / p.img.width, bh / p.img.height);
  const iw = p.img.width * s2, ih = p.img.height * s2;
  const ix = bx + (bw - iw) / 2, iy = by + (bh - ih);
  if (p.card) {
    // 누끼를 못 딴 연출컷은 둥근 사진으로
    const r = Math.min(iw, ih) * 0.06;
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,.18)";
    ctx.shadowBlur = 36;
    ctx.shadowOffsetY = 18;
    roundRect(ctx, ix, iy, iw, ih, r);
    ctx.fillStyle = "#fff";
    ctx.fill();
    ctx.restore();
    ctx.save();
    roundRect(ctx, ix, iy, iw, ih, r);
    ctx.clip();
    ctx.drawImage(p.img, ix, iy, iw, ih);
    ctx.restore();
    return;
  }
  // 누끼: 바닥에 닿는 짙은 그림자 + 모양을 따라가는 옅은 그림자
  ctx.save();
  const cy = iy + ih;
  const rx = iw * 0.48, ry = Math.max(6, ih * 0.035);
  const g = ctx.createRadialGradient(ix + iw / 2, cy, 0, ix + iw / 2, cy, rx);
  g.addColorStop(0, "rgba(0,0,0,.28)");
  g.addColorStop(0.6, "rgba(0,0,0,.10)");
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(ix + iw / 2, cy - ry * 0.2, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,.20)";
  ctx.shadowBlur = Math.max(18, iw * 0.06);
  ctx.shadowOffsetX = iw * 0.02;
  ctx.shadowOffsetY = ih * 0.025;
  ctx.drawImage(p.img, ix, iy, iw, ih);
  ctx.restore();
}

/** 한 줄을 그리면서 #단어 뒤에 형광펜 띠를 깐다 */
function drawLine(ctx, L, line, x, y, size, align) {
  const hasTag = L.role === "메인 타이틀" && line.includes("#");
  if (!hasTag) {
    ctx.textAlign = align;
    ctx.fillText(line, x, y);
    return;
  }
  // 왼쪽 정렬 기준으로 다시 계산
  const full = ctx.measureText(line).width;
  let left = align === "left" ? x : align === "right" ? x - full : x - full / 2;
  ctx.textAlign = "left";
  const parts = line.split(/(#[^\s#]+(?:\s[^\s#]{1,3})?)/).filter(Boolean);
  for (const part of parts) {
    const w = ctx.measureText(part).width;
    if (part.startsWith("#")) {
      ctx.save();
      ctx.fillStyle = st.pal.marker;
      ctx.globalAlpha = 0.9;
      ctx.fillRect(left - size * 0.06, y - size * 0.36, w + size * 0.12, size * 0.42);
      ctx.restore();
    }
    ctx.fillText(part, left, y);
    left += w;
  }
}

function drawLayer(ctx, L, W, H) {
  if (!String(L.text || "").trim()) return;
  const f = fitText(ctx, L, W, H);
  const bx = (L.box[0] / 100) * W, by = (L.box[1] / 100) * H;
  setFont(ctx, L, f.size);
  const lh = f.size * f.lead;
  const widest = Math.max(...f.lines.map((l) => ctx.measureText(l).width));
  const blockH = (f.lines.length - 1) * lh + f.size;
  let cx = bx + f.bw / 2;
  let top = by + (f.bh - blockH) / 2;

  if (f.sticker) {
    // 할인 스티커: 살짝 기울어진 원
    const d = Math.min(f.bw, f.bh);
    const ox = bx + f.bw / 2, oy = by + f.bh / 2;
    ctx.save();
    ctx.translate(ox, oy);
    ctx.rotate((-8 * Math.PI) / 180);
    ctx.shadowColor = "rgba(0,0,0,.15)";
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 8;
    ctx.fillStyle = L.bg;
    ctx.beginPath();
    ctx.arc(0, 0, d / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.fillStyle = L.color;
    ctx.textAlign = "center";
    let y = -blockH / 2 + f.size * 0.82;
    for (const line of f.lines) {
      ctx.fillText(line, 0, y);
      y += lh;
    }
    ctx.restore();
    return;
  }

  if (f.pill) {
    const w = Math.min(f.bw, widest + f.padX * 2);
    const h = blockH + f.padY * 2;
    const x = L.align === "left" ? bx : L.align === "right" ? bx + f.bw - w : bx + (f.bw - w) / 2;
    const y = by + (f.bh - h) / 2;
    ctx.save();
    if (L.role === "말풍선" || L.role === "CTA") {
      ctx.shadowColor = "rgba(0,0,0,.12)";
      ctx.shadowBlur = 16;
      ctx.shadowOffsetY = 6;
    }
    ctx.fillStyle = L.bg;
    roundRect(ctx, x, y, w, h, L.role === "라벨" ? h * 0.22 : h / 2);
    ctx.fill();
    if (L.role === "말풍선") {
      ctx.beginPath();
      ctx.moveTo(x + w * 0.2, y + h - 2);
      ctx.quadraticCurveTo(x + w * 0.16, y + h + h * 0.3, x + w * 0.08, y + h + h * 0.38);
      ctx.quadraticCurveTo(x + w * 0.3, y + h + h * 0.22, x + w * 0.36, y + h - 2);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
    cx = x + w / 2;
    top = y + f.padY;
    ctx.fillStyle = L.color;
    let ty = top + f.size * 0.84;
    for (const line of f.lines) {
      drawLine(ctx, L, line, cx, ty, f.size, "center");
      ty += lh;
    }
    return;
  }

  ctx.fillStyle = L.color;
  const tx = L.align === "left" ? bx : L.align === "right" ? bx + f.bw : bx + f.bw / 2;
  let ty = top + f.size * 0.84;
  for (const line of f.lines) {
    drawLine(ctx, L, line, tx, ty, f.size, L.align);
    ty += lh;
  }
}

/** 시안 전체를 canvas에 그린다. guides=true면 고른 칸 테두리도 (내려받기에는 안 그림) */
function render(canvas, guides = true) {
  const [W, H] = dims();
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (st.bg.img) drawCover(ctx, st.bg.img, 0, 0, W, H);
  else drawBackdrop(ctx, W, H, st.bg.color);
  drawProduct(ctx, W, H);
  ctx.textBaseline = "alphabetic";
  // 큰 글자(타이틀) 먼저, 배지·스티커는 위에
  const order = [...st.layers].sort((a, b) => (PILL_ROLES.has(a.role) ? 1 : 0) - (PILL_ROLES.has(b.role) ? 1 : 0));
  for (const L of order) drawLayer(ctx, L, W, H);
  if ("letterSpacing" in ctx) ctx.letterSpacing = "0px";

  if (guides && st.sel) {
    const box = st.sel === "prod" ? st.prod.box : (st.layers.find((l) => l.id === st.sel) || {}).box;
    if (box) {
      ctx.save();
      ctx.setLineDash([14, 10]);
      ctx.lineWidth = 4;
      ctx.strokeStyle = "#0E8069";
      ctx.strokeRect((box[0] / 100) * W, (box[1] / 100) * H, (box[2] / 100) * W, (box[3] / 100) * H);
      ctx.restore();
    }
  }
}

// --------------------------------------------------------------- 이미지 도구 ----
async function blobToBitmap(blob) {
  try {
    return await createImageBitmap(blob);
  } catch {
    return null;
  }
}
async function b64ToBitmap(b64) {
  const bin = atob(b64);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return blobToBitmap(new Blob([u]));
}
async function partToBitmap(part) {
  return part && part.image ? b64ToBitmap(part.image) : null;
}
async function cropBitmap(bmp, box) {
  const x = (box[0] / 100) * bmp.width, y = (box[1] / 100) * bmp.height;
  const w = Math.min(bmp.width - x, (box[2] / 100) * bmp.width), h = Math.min(bmp.height - y, (box[3] / 100) * bmp.height);
  if (w < 20 || h < 20) return bmp;
  return createImageBitmap(bmp, Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}
function bitmapToBlob(bmp, maxSide = 1024) {
  const s = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * s);
  c.height = Math.round(bmp.height * s);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((r) => c.toBlob(r, "image/png"));
}

/** 단색(밝은) 배경 제품 컷에서 배경을 지운다: 가장자리에서 시작해 배경색과 비슷한 픽셀만 투명하게 (무료, 브라우저 안에서) */
async function cutout(bmp) {
  const s2 = Math.min(1, 1200 / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * s2), h = Math.round(bmp.height * s2);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const x = c.getContext("2d", { willReadFrequently: true });
  x.drawImage(bmp, 0, 0, w, h);
  const img = x.getImageData(0, 0, w, h);
  const d = img.data;
  // 배경색 = 가장자리 픽셀의 평균
  let br = 0, bg2 = 0, bb = 0, n = 0;
  const edge = (i) => ((br += d[i]), (bg2 += d[i + 1]), (bb += d[i + 2]), n++);
  for (let i = 0; i < w; i++) edge(i * 4), edge(((h - 1) * w + i) * 4);
  for (let j = 0; j < h; j++) edge(j * w * 4), edge((j * w + w - 1) * 4);
  br /= n; bg2 /= n; bb /= n;
  // 가장자리 색이 고르지 않으면(연출컷) 오리지 않는다
  let spread = 0;
  for (let i = 0; i < w; i += 4) spread += Math.abs(d[i * 4] - br) + Math.abs(d[i * 4 + 1] - bg2) + Math.abs(d[i * 4 + 2] - bb);
  if (spread / (w / 4) > 45) return null;
  const tol = 38;
  const near = (p) => Math.abs(d[p] - br) + Math.abs(d[p + 1] - bg2) + Math.abs(d[p + 2] - bb) < tol * 2.2;
  const seen = new Uint8Array(w * h);
  const stack = [];
  for (let i = 0; i < w; i++) stack.push(i, (h - 1) * w + i);
  for (let j = 0; j < h; j++) stack.push(j * w, j * w + w - 1);
  while (stack.length) {
    const k = stack.pop();
    if (seen[k]) continue;
    seen[k] = 1;
    if (!near(k * 4)) continue;
    d[k * 4 + 3] = 0;
    const px = k % w, py = (k / w) | 0;
    if (px > 0) stack.push(k - 1);
    if (px < w - 1) stack.push(k + 1);
    if (py > 0) stack.push(k - w);
    if (py < h - 1) stack.push(k + w);
  }
  // 경계 부드럽게: 투명 픽셀 옆 픽셀은 반투명
  for (let k = 0; k < w * h; k++) {
    if (d[k * 4 + 3] === 0) continue;
    const px = k % w, py = (k / w) | 0;
    let t = 0;
    if (px > 0 && d[(k - 1) * 4 + 3] === 0) t++;
    if (px < w - 1 && d[(k + 1) * 4 + 3] === 0) t++;
    if (py > 0 && d[(k - w) * 4 + 3] === 0) t++;
    if (py < h - 1 && d[(k + w) * 4 + 3] === 0) t++;
    if (t) d[k * 4 + 3] = 255 - t * 50;
  }
  // 남은 제품 영역만 꼭 맞게 자른다
  let x0 = w, y0 = h, x1 = 0, y1 = 0, kept = 0;
  for (let k = 0; k < w * h; k++) {
    if (d[k * 4 + 3] > 40) {
      const px = k % w, py = (k / w) | 0;
      if (px < x0) x0 = px;
      if (px > x1) x1 = px;
      if (py < y0) y0 = py;
      if (py > y1) y1 = py;
      kept++;
    }
  }
  if (kept < w * h * 0.04 || kept > w * h * 0.97) return null; // 거의 다 지워졌거나 하나도 못 지웠으면 실패
  x.putImageData(img, 0, 0);
  return createImageBitmap(c, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
}

/** 무료 이미지 AI 호출. images가 있으면 합성(편집), 없으면 새로 그린다 */
async function aiImage(prompt, { w = 1024, h = 1024, images = [] } = {}) {
  const fd = new FormData();
  fd.append("prompt", prompt);
  fd.append("width", String(w));
  fd.append("height", String(h));
  images.forEach((b, i) => fd.append(`input_image_${i}`, b, `in${i}.png`));
  let r = await apiJson("/api/image?model=klein", { method: "POST", body: fd });
  if (!r.ok && r.status !== 429 && !images.length) {
    // 정사각형 전용 모델로 한 번 더
    r = await apiJson("/api/image?model=schnell", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt, steps: 4 }) });
  }
  if (!r.ok || !r.data || !r.data.image) {
    if (r.status === 429) throw new Error("오늘 무료 이미지 사용량을 다 썼어요. 매일 오전 9시에 다시 채워져요.");
    throw new Error("이미지를 만들지 못했어요" + (r.data && r.data.message ? ` (${String(r.data.message).slice(0, 120)})` : ""));
  }
  return b64ToBitmap(r.data.image);
}

/** AI 이미지 크기: 시안 비율에 맞춘 약 1메가픽셀 (16의 배수) */
function aiDims() {
  const [W, H] = dims();
  const k = Math.sqrt((1024 * 1024) / (W * H));
  return [Math.round((W * k) / 16) * 16, Math.round((H * k) / 16) * 16];
}

// ------------------------------------------------------------------ 편집기 화면 ----
function ensureDialog() {
  if (dlg) return dlg;
  dlg = document.createElement("dialog");
  dlg.id = "studio";
  dlg.className = "studio";
  dlg.innerHTML = `
  <div class="st-head"><b>🎨 디자인 시안</b><span class="st-sub">글자·배경·제품을 눌러서 바꾸고, 다 되면 내려받으세요</span><button type="button" class="st-x" id="st-close" aria-label="닫기">✕</button></div>
  <div class="st-main">
    <div class="st-stage"><div class="st-canvas-wrap"><canvas id="st-canvas" aria-label="디자인 시안 미리보기"></canvas></div>
      <p class="st-tip">글자나 제품을 눌러서 고르고, 끌어서 옮기세요. 복사한 이미지는 Ctrl+V로 넣을 수 있어요.</p>
      <p class="st-busy" id="st-busy" hidden></p>
    </div>
    <div class="st-panel" id="st-panel"></div>
  </div>
  <div class="st-foot"><button type="button" class="btn-primary" id="st-download">PNG로 내려받기</button></div>`;
  document.body.appendChild(dlg);
  $("st-close").onclick = () => dlg.close();
  $("st-download").onclick = download;
  wireCanvas($("st-canvas"));
  dlg.addEventListener("paste", onPaste);
  return dlg;
}

function redraw() {
  render($("st-canvas"), true);
}

function setBusy(msg) {
  st.busy = msg;
  const b = $("st-busy");
  b.hidden = !msg;
  b.textContent = msg ? "⏳ " + msg : "";
  for (const el of dlg.querySelectorAll("[data-ai]")) el.disabled = Boolean(msg);
}
function note(msg, bad = false) {
  const b = $("st-busy");
  b.hidden = !msg;
  b.textContent = msg;
  b.classList.toggle("bad", bad);
}

function panelHtml() {
  const L = st.layers.find((l) => l.id === st.sel);
  const sizeKeys = (st.refImg || st.hasRef ? ["ref"] : []).concat(Object.keys(SIZES));
  const sizeLabel = (k) => (k === "ref" ? "레퍼런스 비율" : k === "1:1" ? "1080×1080" : "1080×1350");
  let h = `<section class="st-sec"><h4>크기</h4><div class="st-seg">${sizeKeys
    .map((k) => `<button type="button" data-size="${k}" aria-pressed="${st.size === k}">${sizeLabel(k)}</button>`)
    .join("")}</div></section>`;
  if (L) {
    h += `<section class="st-sec st-edit"><h4>${esc(L.role)} <button type="button" class="btn-link inline" data-act="desel">닫기</button></h4>
      <textarea id="st-text" rows="${Math.min(4, String(L.text).split("\n").length + 1)}">${esc(L.text)}</textarea>
      <label class="st-row"><span>글자 크기</span><input type="range" id="st-scale" min="0.5" max="1.8" step="0.05" value="${L.scale}"></label>
      <div class="st-row"><span>글자색</span><input type="color" id="st-color" value="${L.color}"><span>배경</span><input type="color" id="st-bgc" value="${L.bg || "#ffffff"}"><label class="st-chk"><input type="checkbox" id="st-nobg" ${L.bg ? "" : "checked"}>없음</label></div>
      <div class="st-seg sm">${["left", "center", "right"].map((a) => `<button type="button" data-align="${a}" aria-pressed="${L.align === a}">${{ left: "왼쪽", center: "가운데", right: "오른쪽" }[a]}</button>`).join("")}</div>
    </section>`;
  }
  const p = st.prod;
  h += `<section class="st-sec${st.sel === "prod" ? " on" : ""}"><h4>제품 사진</h4>
    ${p.img ? `<p class="st-cap">${esc(p.from || "제품 사진")}${p.hidden ? " · 배경에 합성됨" : ""}</p>` : `<p class="st-cap">제품 사진이 없어요. 올리거나 붙여넣어 주세요.</p>`}
    <div class="st-btns"><button type="button" class="btn-ghost sm-btn" data-act="prod-up">사진 올리기</button>${st.tiles.length ? `<button type="button" class="btn-ghost sm-btn" data-act="prod-find" data-ai>상세페이지에서 찾기</button>` : ""}</div>
    ${p.img ? `<label class="st-row"><span>크기</span><input type="range" id="st-pscale" min="0.4" max="1.6" step="0.05" value="1"></label>
    <label class="st-chk"><input type="checkbox" id="st-card" ${p.card ? "checked" : ""}>사진 그대로 카드로 넣기</label>${p.card && !p.cut ? `<p class="st-cap">배경이 복잡한 사진이라 누끼를 따지 못했어요. 흰 배경 제품 사진을 넣으면 깔끔하게 오려져요.</p>` : ""}
    <div class="st-btns"><button type="button" class="btn-ghost sm-btn" data-act="blend" data-ai>AI로 배경에 자연스럽게 합성</button>${p.hidden ? `<button type="button" class="btn-link inline" data-act="unblend">합성 되돌리기</button>` : ""}</div>
    <p class="st-cap">합성은 AI가 다시 그려서 제품 글씨가 조금 바뀔 수 있어요. 꼭 확인하세요.</p>` : ""}
  </section>`;
  h += `<section class="st-sec"><h4>배경</h4>
    <div class="st-row"><span>배경색</span><input type="color" id="st-bgcolor" value="${st.bg.color}">${st.bg.img ? `<button type="button" class="btn-link inline" data-act="bg-clear">배경 이미지 빼기</button>` : ""}</div>
    <label class="st-lab" for="st-prompt">AI 배경 설명 (영어가 가장 잘 돼요)</label>
    <textarea id="st-prompt" rows="3" placeholder="예: soft pastel yellow studio backdrop, gentle shadows, minimal">${esc(st.bg.prompt)}</textarea>
    <div class="st-btns"><button type="button" class="btn-ghost sm-btn" data-act="bg-ai" data-ai>AI로 배경 만들기</button><button type="button" class="btn-ghost sm-btn" data-act="bg-up">배경 이미지 올리기</button></div>
    <p class="st-cap">AI 배경은 하루 약 70장까지 무료예요.</p>
  </section>`;
  h += `<section class="st-sec"><h4>글자 칸</h4><div class="st-layers">${st.layers
    .map((l) => `<button type="button" data-layer="${l.id}" aria-pressed="${st.sel === l.id}"><span>${esc(l.role)}</span>${esc(String(l.text).replace(/\n/g, " ").slice(0, 18))}</button>`)
    .join("")}</div></section>`;
  return h;
}

function renderPanel() {
  const P = $("st-panel");
  P.innerHTML = panelHtml();
  const L = st.layers.find((l) => l.id === st.sel);
  if (L) {
    $("st-text").oninput = (e) => ((L.text = e.target.value), redraw(), syncLayerList());
    $("st-scale").oninput = (e) => ((L.scale = Number(e.target.value)), redraw());
    $("st-color").oninput = (e) => ((L.color = e.target.value), redraw());
    $("st-bgc").oninput = (e) => ((L.bg = e.target.value), ($("st-nobg").checked = false), redraw());
    $("st-nobg").onchange = (e) => ((L.bg = e.target.checked ? "" : $("st-bgc").value), redraw());
  }
  const ps = $("st-pscale");
  if (ps) {
    const base = [...st.prod.box];
    ps.oninput = (e) => {
      const k = Number(e.target.value);
      const cx = base[0] + base[2] / 2, cy = base[1] + base[3] / 2;
      st.prod.box = [cx - (base[2] * k) / 2, cy - (base[3] * k) / 2, base[2] * k, base[3] * k];
      redraw();
    };
  }
  const card = $("st-card");
  if (card) card.onchange = (e) => ((st.prod.card = e.target.checked), redraw());
  $("st-bgcolor").oninput = (e) => ((st.bg.userColor = true), applyPalette(e.target.value), redraw());
  $("st-prompt").oninput = (e) => (st.bg.prompt = e.target.value);
  for (const el of P.querySelectorAll("[data-ai]")) el.disabled = Boolean(st.busy);
}
function syncLayerList() {
  const L = st.layers.find((l) => l.id === st.sel);
  const b = L && $("st-panel").querySelector(`[data-layer="${L.id}"]`);
  if (b) b.innerHTML = `<span>${esc(L.role)}</span>${esc(String(L.text).replace(/\n/g, " ").slice(0, 18))}`;
}

function select(id) {
  st.sel = id;
  renderPanel();
  redraw();
}

// 편집기 버튼들
async function onPanelClick(e) {
  const b = e.target.closest("button");
  if (!b || !dlg.contains(b)) return;
  if (b.dataset.size) {
    st.size = b.dataset.size;
    renderPanel();
    return redraw();
  }
  if (b.dataset.layer) return select(b.dataset.layer);
  if (b.dataset.align) {
    const L = st.layers.find((l) => l.id === st.sel);
    if (L) L.align = b.dataset.align;
    renderPanel();
    return redraw();
  }
  const act = b.dataset.act;
  if (!act) return;
  if (act === "desel") return select(null);
  if (act === "prod-up") return pickFile((f) => setProductFromBlob(f, "올린 사진"));
  if (act === "bg-up") return pickFile(async (f) => ((st.bg.img = await blobToBitmap(f)), renderPanel(), redraw()));
  if (act === "bg-clear") {
    st.bg.img = null;
    renderPanel();
    return redraw();
  }
  if (act === "prod-find") return findProduct();
  if (act === "bg-ai") return makeBackground();
  if (act === "blend") return blendProduct();
  if (act === "unblend") {
    if (st.bg.prev !== null) st.bg.img = st.bg.prev;
    st.bg.prev = null;
    st.prod.hidden = false;
    renderPanel();
    return redraw();
  }
}

function pickFile(cb) {
  const i = document.createElement("input");
  i.type = "file";
  i.accept = "image/png,image/jpeg,image/webp";
  i.onchange = () => i.files[0] && cb(i.files[0]);
  i.click();
}

async function setProductFromBlob(blob, from) {
  const bmp = await blobToBitmap(blob);
  if (!bmp) return note("이미지를 읽지 못했어요", true);
  await setProductImage(bmp, from);
  st.sel = "prod";
  renderPanel();
  redraw();
}

/** 제품 사진을 넣고, 흰 배경 컷인지 보고, 레퍼런스 색이 없으면 제품 색으로 배경을 맞춘다 */
async function setProductImage(bmp, from) {
  const cut = await cutout(bmp).catch(() => null);
  st.prod.img = cut || bmp;
  st.prod.cut = Boolean(cut);
  st.prod.card = !cut; // 누끼를 못 땄으면(연출컷) 둥근 사진으로
  st.prod.from = from + (cut ? " · 배경을 지웠어요" : "");
  st.prod.hidden = false;
  st.prod.lightBg = false;
  if (!st.bg.userColor && !st.bg.img && !(st.tone && st.tone.palette && st.tone.palette.length)) {
    const tint = tintFromImage(bmp);
    if (tint) applyPalette(tint);
  }
}

function onPaste(e) {
  const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith("image/"));
  if (!item) return;
  e.preventDefault();
  e.stopPropagation();
  const f = item.getAsFile();
  // 배경을 보고 있으면 배경으로, 그 밖에는 제품 사진으로
  if (document.activeElement && document.activeElement.id === "st-prompt") {
    blobToBitmap(f).then((b) => ((st.bg.img = b), renderPanel(), redraw()));
  } else setProductFromBlob(f, "붙여넣은 사진");
}

async function findProduct() {
  setBusy("상세페이지에서 제품 사진을 찾는 중…");
  try {
    const E = await import("./engine.js");
    const hit = await E.findProductShot(st.tiles);
    if (hit && (hit.palette.length || hit.mood)) applyTone(hit);
    if (!hit || hit.index < 0) throw new Error("마땅한 제품 사진을 찾지 못했어요. 사진을 올리거나 붙여넣어 주세요.");
    const bmp = await partToBitmap(st.tiles[hit.index]);
    await setProductImage(await cropBitmap(bmp, hit.box), "상세페이지에서 찾은 사진");
    setBusy("");
    renderPanel();
    redraw();
  } catch (err) {
    setBusy("");
    note(String(err.message || err), true);
  }
}

/** 상세페이지 톤앤매너(대표 색·분위기)를 시안에 반영한다. 레퍼런스가 색을 정했으면 배경색은 레퍼런스를 따른다 */
function applyTone(t) {
  st.tone = t;
  const pal = (t.palette || []).filter(Boolean);
  if (!st.bg.userColor && pal.length) {
    // 상세페이지 대표 배경색이 흰색에 가까우면 포인트색을 아주 연하게
    let base = pal[0];
    if (luminance(base) > 0.88 && pal[1]) {
      const [h2, s3] = rgbToHsl(hexToRgb(pal[1]));
      base = hsl(h2, Math.min(0.55, Math.max(0.3, s3)), 0.92);
    }
    applyPalette(base);
  }
  if (pal[1]) {
    // CTA·강조는 상세페이지 포인트색
    const old = st.pal.accent;
    st.pal.accent = pal[1];
    for (const L of st.layers) if (L.role === "CTA" && L.bg === old) ((L.bg = pal[1]), (L.color = readableOn(pal[1])));
  }
  renderPanel();
  redraw();
}

/** 배경 설명: 레퍼런스 분위기 + 상세페이지 톤앤매너 */
function bgPrompt() {
  const own = (st.bg.prompt || "").trim();
  const tone = st.tone ? `Color palette from the product's detail page: ${(st.tone.palette || []).join(", ")}. Mood: ${st.tone.mood || ""}.` : "";
  return [own || "clean advertising backdrop with soft natural light", tone].filter(Boolean).join(" ");
}

async function makeBackground() {
  setBusy("AI가 배경을 그리는 중… (10~30초)");
  try {
    const [w, h] = aiDims();
    const rules = "Background only for an advertisement. Leave clean empty space for text and the product. No text, no letters, no numbers, no logo, no watermark, no product, no packaging, no people, no stickers.";
    let images = [];
    let full;
    if (st.refImg && st.refImg.image) {
      // 레퍼런스 이미지를 분위기 참고용으로 같이 넘긴다 (문구·제품은 지우고 색감·조명·재질만)
      const b = await (await fetch(`data:${st.refImg.mime || "image/jpeg"};base64,${st.refImg.image}`)).blob();
      images = [await bitmapToBlob(await blobToBitmap(b), 1024)];
      full = `Use the first image only as a mood reference. Create a new, empty advertising background with a similar color mood, lighting, materials and depth as the first image. ${bgPrompt()} ${rules}`;
    } else full = `${bgPrompt()}. ${rules}`;
    st.bg.img = await aiImage(full, { w, h, images });
    st.prod.hidden = false;
    st.bg.prev = null;
    setBusy("");
    renderPanel();
    redraw();
  } catch (err) {
    setBusy("");
    note(String(err.message || err), true);
  }
}

async function blendProduct() {
  if (!st.prod.img) return;
  setBusy("AI가 제품을 배경에 합성하는 중… (20~40초)");
  try {
    const [w, h] = aiDims();
    // 글자 없이 배경만 그린 그림 + 제품 사진을 넣고, 제품을 그 자리에 자연스럽게 놓아 달라고 한다
    const c = document.createElement("canvas");
    const keep = st.layers;
    const prodWas = st.prod.hidden;
    st.layers = [];
    st.prod.hidden = true;
    render(c, false);
    st.layers = keep;
    st.prod.hidden = prodWas;
    const bgBlob = await new Promise((r) => c.toBlob(r, "image/png"));
    const prodBlob = await bitmapToBlob(st.prod.img);
    const b = st.prod.box;
    const where = `${b[1] + b[3] / 2 < 50 ? "upper" : "lower"} ${b[0] + b[2] / 2 < 40 ? "left" : b[0] + b[2] / 2 > 60 ? "right" : "center"} area`;
    const prompt = `Place the product from the first image into the scene of the second image, in the ${where}, about ${Math.round(b[2])}% of the image width. ${st.prod.desc ? st.prod.desc + ". " : ""}Match the lighting and add a soft natural shadow. Keep the product's shape, colors, label and printed text exactly the same. Keep the rest of the second image unchanged. Do not add any text.`;
    const out = await aiImage(prompt, { w, h, images: [prodBlob, bgBlob] });
    st.bg.prev = st.bg.img;
    st.bg.img = out;
    st.prod.hidden = true;
    setBusy("");
    renderPanel();
    redraw();
  } catch (err) {
    setBusy("");
    note(String(err.message || err), true);
  }
}

async function download() {
  const c = document.createElement("canvas");
  render(c, false);
  const blob = await new Promise((r) => c.toBlob(r, "image/png"));
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  const name = `광고시안 ${st.brand || ""} ${st.product || ""} ${dims().join("x")}`.replace(/[^\p{L}\p{N} ._-]/gu, "").replace(/\s+/g, " ").trim();
  a.download = name + ".png";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// 캔버스: 눌러서 고르기, 끌어서 옮기기
function wireCanvas(cv) {
  let drag = null;
  const pt = (e) => {
    const r = cv.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * 100, ((e.clientY - r.top) / r.height) * 100];
  };
  const hit = ([x, y]) => {
    for (let i = st.layers.length - 1; i >= 0; i--) {
      const b = st.layers[i].box;
      if (String(st.layers[i].text || "").trim() && x >= b[0] && x <= b[0] + b[2] && y >= b[1] && y <= b[1] + b[3]) return st.layers[i].id;
    }
    const p = st.prod.box;
    if (st.prod.img && !st.prod.hidden && x >= p[0] && x <= p[0] + p[2] && y >= p[1] && y <= p[1] + p[3]) return "prod";
    return null;
  };
  cv.addEventListener("pointerdown", (e) => {
    const p = pt(e);
    const id = hit(p);
    if (id !== st.sel) select(id);
    if (!id) return;
    const box = id === "prod" ? st.prod.box : st.layers.find((l) => l.id === id).box;
    drag = { box, start: p, orig: [...box] };
    cv.setPointerCapture(e.pointerId);
  });
  cv.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const [x, y] = pt(e);
    drag.box[0] = Math.max(-drag.box[2] / 2, Math.min(100 - drag.box[2] / 2, drag.orig[0] + x - drag.start[0]));
    drag.box[1] = Math.max(-drag.box[3] / 2, Math.min(100 - drag.box[3] / 2, drag.orig[1] + y - drag.start[1]));
    redraw();
  });
  const end = () => (drag = null);
  cv.addEventListener("pointerup", end);
  cv.addEventListener("pointercancel", end);
}

/** 편집기 열기 */
export async function openStudio(opts) {
  ensureDialog();
  st = buildState(opts);
  dlg.removeEventListener("click", onPanelClick);
  dlg.addEventListener("click", onPanelClick);
  renderPanel();
  dlg.showModal();
  await loadFont();
  redraw();
  // 상세페이지에서 제품 누끼와 톤앤매너를 찾고, 그다음 레퍼런스 분위기의 배경을 한 번 자동으로 그린다
  if (!st.prod.img && st.tiles.length) await findProduct();
  if (!st.bg.img && (st.refImg || st.tone)) makeBackground();
}

// 시험용
export const _test = { buildState, render, cutout, get state() { return st; } };

// 디자인 시안 편집기 — 카피 + 레퍼런스 배치로 광고 이미지 시안을 만든다.
// 글자는 브라우저가 직접 그리고(한글이 깨지지 않게), 배경·제품 합성만 무료 이미지 AI(Cloudflare Workers AI)를 쓴다.
import { api, apiJson } from "./api.js";

const SIZES = { "1:1": [1080, 1080], "4:5": [1080, 1350] };
const FONT = '"Pretendard Variable", Pretendard, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';
const FONT_CSS = "https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css";
const PILL_ROLES = new Set(["라벨", "혜택 배지", "CTA", "말풍선"]);

// 레퍼런스 배치를 못 읽었을 때 쓰는 기본 배치 (%, 위에서 아래로)
const DEFAULT_BOX = {
  라벨: [7, 6, 30, 6],
  "혜택 배지": [70, 6, 23, 8],
  소제목: [10, 15, 80, 5],
  "메인 타이틀": [8, 21, 84, 15],
  "서브 카피": [10, 37, 80, 5],
  말풍선: [62, 46, 30, 6],
  CTA: [28, 88, 44, 7],
  기타: [10, 82, 80, 4],
};
const DEFAULT_PRODUCT_BOX = [18, 45, 64, 40];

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
function luminance(h) {
  const c = hexToRgb(h);
  if (!c) return 1;
  const [r, g, b] = c.map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const readableOn = (bg) => (luminance(bg) > 0.45 ? "#111111" : "#FFFFFF");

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

function buildState({ copy, layout, brand, product, tiles }) {
  const L = layout || null;
  const bgColor = (L && L.bg_color) || "#F4F1EA";
  const accent = "#0E8069";
  const used = {};
  const layers = slotsOf(copy).map((x, i) => {
    const d = L && Number.isInteger(x.ri) && L.slots && L.slots[x.ri] ? L.slots[x.ri] : null;
    let box = d && d.box ? [...d.box] : null;
    if (!box) {
      // 같은 역할이 여러 번 나오면 조금씩 아래로
      const base = DEFAULT_BOX[x.role] || DEFAULT_BOX.기타;
      const k = (used[x.role] = (used[x.role] || 0) + 1) - 1;
      box = [base[0], Math.min(92, base[1] + k * (base[3] + 2)), base[2], base[3]];
    }
    const pill = PILL_ROLES.has(x.role);
    const bg = d && d.bg ? d.bg : pill ? (x.role === "혜택 배지" ? "#FFD84D" : x.role === "말풍선" ? "#FFFFFF" : x.role === "CTA" ? accent : "#111111") : "";
    const color = d && d.color ? d.color : bg ? readableOn(bg) : readableOn(bgColor);
    return {
      id: "t" + i,
      role: x.role,
      text: x.text,
      box,
      color,
      bg,
      align: (d && d.align) || (x.role === "라벨" ? "left" : "center"),
      bold: d ? d.bold || x.role === "메인 타이틀" : ["메인 타이틀", "혜택 배지", "CTA", "라벨"].includes(x.role),
      scale: 1,
    };
  });
  const ratio = L && L.ratio ? L.ratio : 1;
  return {
    size: ratio < 0.9 ? "4:5" : "1:1",
    brand,
    product,
    bg: { color: bgColor, img: null, prompt: (L && L.bg_prompt) || "", prev: null },
    prod: { img: null, box: L && L.product_box ? [...L.product_box] : [...DEFAULT_PRODUCT_BOX], card: true, hidden: false, desc: (L && L.product_desc) || "", from: "" },
    layers,
    sel: null,
    tiles: tiles || [],
    busy: "",
  };
}

// ------------------------------------------------------------------ 그리기 ----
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

/** 칸 안에 들어가는 글자 크기와 줄을 정한다 */
function fitText(ctx, L, W, H) {
  const bw = (L.box[2] / 100) * W;
  const bh = (L.box[3] / 100) * H;
  const pad = L.bg ? Math.min(bh * 0.28, 28) : 0;
  const weight = L.bold ? 800 : 500;
  const nl = String(L.text || "").split("\n").length;
  let size = Math.max(14, Math.min(220, ((bh - pad * 2) / nl) * 0.82)) * L.scale;
  let lines = [];
  for (let i = 0; i < 40; i++) {
    ctx.font = `${weight} ${size}px ${FONT}`;
    lines = wrapLines(ctx, L.text, bw - pad * 2);
    const widest = Math.max(...lines.map((l) => ctx.measureText(l).width), 1);
    const tall = lines.length * size * 1.22;
    if ((widest <= bw - pad * 2 + 1 && tall <= (bh - pad * 2) * L.scale + 2) || size <= 14) break;
    size *= 0.93;
  }
  return { size, lines, weight, pad, bw, bh };
}

function roundRect(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawCover(ctx, img, x, y, w, h) {
  const s = Math.max(w / img.width, h / img.height);
  const iw = img.width * s;
  const ih = img.height * s;
  ctx.drawImage(img, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih);
}

/** 시안 전체를 canvas에 그린다. guides=true면 고른 칸 테두리도 (내려받기에는 안 그림) */
function render(canvas, guides = true) {
  const [W, H] = SIZES[st.size];
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = st.bg.color;
  ctx.fillRect(0, 0, W, H);
  if (st.bg.img) drawCover(ctx, st.bg.img, 0, 0, W, H);

  // 제품 사진
  const p = st.prod;
  if (p.img && !p.hidden) {
    const bx = (p.box[0] / 100) * W, by = (p.box[1] / 100) * H, bw = (p.box[2] / 100) * W, bh = (p.box[3] / 100) * H;
    const s = Math.min(bw / p.img.width, bh / p.img.height);
    const iw = p.img.width * s, ih = p.img.height * s;
    const ix = bx + (bw - iw) / 2, iy = by + (bh - ih) / 2;
    if (p.card) {
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,.18)";
      ctx.shadowBlur = 40;
      ctx.shadowOffsetY = 14;
      roundRect(ctx, ix, iy, iw, ih, 28);
      ctx.fillStyle = "#fff";
      ctx.fill();
      ctx.restore();
      ctx.save();
      roundRect(ctx, ix, iy, iw, ih, 28);
      ctx.clip();
      ctx.drawImage(p.img, ix, iy, iw, ih);
      ctx.restore();
    } else ctx.drawImage(p.img, ix, iy, iw, ih);
  }

  // 글자
  ctx.textBaseline = "alphabetic";
  for (const L of st.layers) {
    if (!String(L.text || "").trim()) continue;
    const f = fitText(ctx, L, W, H);
    const bx = (L.box[0] / 100) * W, by = (L.box[1] / 100) * H;
    ctx.font = `${f.weight} ${f.size}px ${FONT}`;
    const lh = f.size * 1.22;
    const widest = Math.max(...f.lines.map((l) => ctx.measureText(l).width));
    const blockH = f.lines.length * lh;
    if (L.bg) {
      const w = Math.min(f.bw, widest + f.pad * 2.4);
      const h = blockH + f.pad * 1.6;
      const x = L.align === "left" ? bx : L.align === "right" ? bx + f.bw - w : bx + (f.bw - w) / 2;
      const y = by + (f.bh - h) / 2;
      ctx.fillStyle = L.bg;
      roundRect(ctx, x, y, w, h, L.role === "말풍선" ? h * 0.45 : L.role === "혜택 배지" ? h * 0.3 : h / 2);
      ctx.fill();
      if (L.role === "말풍선") {
        ctx.beginPath();
        ctx.moveTo(x + w * 0.22, y + h - 1);
        ctx.lineTo(x + w * 0.16, y + h + h * 0.32);
        ctx.lineTo(x + w * 0.36, y + h - 1);
        ctx.closePath();
        ctx.fill();
      }
    }
    ctx.fillStyle = L.color;
    ctx.textAlign = L.align;
    const tx = L.align === "left" ? bx + f.pad * 1.2 : L.align === "right" ? bx + f.bw - f.pad * 1.2 : bx + f.bw / 2;
    let y = by + (f.bh - blockH) / 2 + f.size * 0.95;
    for (const line of f.lines) {
      ctx.fillText(line, tx, y);
      y += lh;
    }
  }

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

function aiDims() {
  return st.size === "4:5" ? [896, 1120] : [1024, 1024];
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
  let h = `<section class="st-sec"><h4>크기</h4><div class="st-seg">${Object.keys(SIZES)
    .map((k) => `<button type="button" data-size="${k}" aria-pressed="${st.size === k}">${k === "1:1" ? "1080×1080" : "1080×1350"}</button>`)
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
    <label class="st-chk"><input type="checkbox" id="st-card" ${p.card ? "checked" : ""}>흰 카드에 담기</label>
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
  $("st-bgcolor").oninput = (e) => ((st.bg.color = e.target.value), redraw());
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
  st.prod.img = bmp;
  st.prod.from = from;
  st.prod.hidden = false;
  st.sel = "prod";
  renderPanel();
  redraw();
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
    if (!hit) throw new Error("마땅한 제품 사진을 찾지 못했어요. 사진을 올리거나 붙여넣어 주세요.");
    const bmp = await partToBitmap(st.tiles[hit.index]);
    st.prod.img = await cropBitmap(bmp, hit.box);
    st.prod.from = "상세페이지에서 찾은 사진";
    st.prod.hidden = false;
    setBusy("");
    renderPanel();
    redraw();
  } catch (err) {
    setBusy("");
    note(String(err.message || err), true);
  }
}

async function makeBackground() {
  const prompt = (st.bg.prompt || "").trim() || "soft clean studio backdrop with gentle light, minimal, pastel tone";
  setBusy("AI가 배경을 그리는 중… (10~30초)");
  try {
    const [w, h] = aiDims();
    const full = `${prompt}. Background only for an advertisement, leave clean empty space for text. No text, no letters, no logo, no watermark, no product, no packaging.`;
    st.bg.img = await aiImage(full, { w, h });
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
  const name = `광고시안 ${st.brand || ""} ${st.product || ""} ${st.size === "1:1" ? "1080x1080" : "1080x1350"}`.replace(/[^\p{L}\p{N} ._-]/gu, "").replace(/\s+/g, " ").trim();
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
  // 상세페이지 조각이 있으면 제품 사진을 자동으로 찾아 둔다
  if (!st.prod.img && st.tiles.length) findProduct();
}

// 시험용
export const _test = { buildState, render, get state() { return st; } };

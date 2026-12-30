// 화면 — app.py(파트 1)와 pages/2_카피_기획.py(파트 2)를 한 페이지로 옮긴 것
import { apiJson, setAuthLostHandler, friendlyError } from "./api.js";
import { fetchPage, downloadTiles, tilesFromBlob, imageForAI, parseClip, titleFromClip, MAX_TILES } from "./page.js";
import * as E from "./engine.js";
import { SAMPLE_KW, SAMPLE_COPY_INFO, SAMPLE_MATERIAL, SAMPLE_COPIES, SAMPLE_PICKS } from "./samples.js";

const $ = (id) => document.getElementById(id);
// 시험 기능(디자인 시안)은 주소에 ?beta=1 이 있을 때만 보인다
// 새 화면(잡플래닛 테마 · 시안 A · 사용법 안내 등)이 기본. ?old=1 이면 예전 화면, ?beta=1 이면 시안 비교 줄이 보인다
const QS = new URLSearchParams(location.search);
const BETA = !QS.has("old");
const LAB = QS.has("beta");
if (BETA) document.documentElement.classList.add("beta"); // beta.css 의 html.beta 규칙
else document.documentElement.classList.remove("beta", "jp");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const S = {
  status: { needPassword: false, authed: false, hasKey: true, hasNaver: false, hasGoogleSearch: false },
  pendingClip: null,
  kw: { mode: "image", file: null, result: null, history: [], last: null, running: false },
  copyRef: null, // 파트 1 → 파트 2로 넘기는 레퍼런스
  p2: {},
  cp: { refUpload: null, captures: [], running: false },
};

function toast(msg) {
  const t = document.createElement("div");
  t.className = "toast";
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 1800);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
  toast("복사했어요");
}

function copyBox(text, small = false) {
  const box = document.createElement("div");
  box.className = "copybox" + (small ? " sm" : "");
  box.textContent = text;
  const b = document.createElement("button");
  b.className = "cp";
  b.type = "button";
  b.textContent = "복사";
  b.onclick = () => copyText(text);
  box.appendChild(b);
  return box;
}

function renderSteps(el, labels, current) {
  el.innerHTML = labels
    .map((lbl, i) => {
      const st = i < current ? "done" : i === current ? "current" : "";
      return `<li class="${st}"><span class="n">${i < current ? "✓" : i + 1}</span>${esc(lbl)}</li>`;
    })
    .join("");
}

function showError(el, msg) {
  el.textContent = msg || "";
  el.hidden = !msg;
}

/** 파일 끌어다 놓기·눌러서 선택을 한 번에 연결 */
function wireDrop(drop, input, onFiles) {
  drop.addEventListener("click", (e) => {
    if (e.target.closest(".x, .del")) return;
    input.click();
  });
  drop.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      input.click();
    }
  });
  drop.addEventListener("dragover", (e) => {
    e.preventDefault();
    drop.classList.add("over");
  });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", (e) => {
    e.preventDefault();
    drop.classList.remove("over");
    const files = [...(e.dataTransfer.files || [])].filter((f) => f.type.startsWith("image/"));
    if (files.length) onFiles(files);
  });
  input.addEventListener("change", () => {
    const files = [...(input.files || [])];
    input.value = "";
    if (files.length) onFiles(files);
  });
}

// ================================================================ 라우팅 ====
function route() {
  const h = location.hash || "#home";
  if (S.status.needPassword && !S.status.authed) return show("gate");
  if (h === "#home") {
    show("home");
  } else if (h === "#copy") {
    show("copy");
    enterCopy();
    if (HIST.copy.items === null) loadHistory("copy");
  } else {
    show("keyword"); // #keyword, #kw-result 같은 화면 안 이동도 여기
    if (HIST.keyword.items === null) loadHistory("keyword");
  }
}

function show(view) {
  for (const v of ["gate", "home", "keyword", "copy"]) $(`view-${v}`).hidden = v !== view;
  $("kw-nav").hidden = view !== "keyword";
  $("kw-cta").hidden = view !== "keyword";
  $("copy-tag").hidden = view !== "copy";
  document.title = view === "copy" ? "광고 카피 만들기 · 광고 소재 도우미" : view === "keyword" ? "레퍼런스 키워드 찾기 · 광고 소재 도우미" : "광고 소재 도우미";
}

window.addEventListener("hashchange", () => {
  const h = location.hash;
  if (h === "#copy" || h === "#keyword" || h === "#home") window.scrollTo(0, 0);
  route();
});

// ================================================================ 비밀번호 ====
setAuthLostHandler(() => {
  S.status.authed = false;
  show("gate");
});

// 비밀번호 보기/숨기기 (눈 아이콘)
function setPwVisible(show) {
  $("gate-pw").type = show ? "text" : "password";
  const b = $("gate-pw-eye");
  b.setAttribute("aria-pressed", String(show));
  b.setAttribute("aria-label", show ? "비밀번호 숨기기" : "비밀번호 보기");
}
$("gate-pw-eye").addEventListener("click", () => {
  setPwVisible($("gate-pw").type === "password");
  $("gate-pw").focus();
});

$("gate-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("gate-err").hidden = true;
  const { ok } = await apiJson("/api/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: $("gate-pw").value }),
  });
  if (!ok) {
    $("gate-err").hidden = false;
    return;
  }
  $("gate-pw").value = "";
  setPwVisible(false);
  S.status.authed = true;
  if (S.pendingClip) {
    const c = S.pendingClip;
    S.pendingClip = null;
    applyClip(c);
  } else route();
  helperModalOnEntry(); // 비밀번호를 넣고 들어오자마자 설치 안내
});

// ============================================================ 파트 1 화면 ====
const KW_STEPS = ["레퍼런스 입력", "AI 분석", "결과 확인", "레퍼런스 검색"];

function kwHasInput() {
  return S.kw.mode === "image" ? Boolean(S.kw.file) : Boolean($("kw-txt-brief").value.trim() || $("kw-txt-product").value.trim());
}
function kwRefresh() {
  renderSteps($("kw-steps"), KW_STEPS, S.kw.result ? 3 : kwHasInput() ? 1 : 0);
  $("kw-steps").hidden = !(S.kw.running || S.kw.result); // 시작 전에는 진행 단계를 숨긴다
  $("kw-image-mode").hidden = S.kw.mode !== "image";
  $("kw-text-mode").hidden = S.kw.mode !== "text";
  const ready = kwHasInput();
  $("kw-run").disabled = S.kw.running || !ready;
  const hint = $("kw-run-hint");
  hint.hidden = S.kw.running || ready;
  hint.textContent = S.kw.mode === "image" ? "레퍼런스 이미지를 올리면 분석할 수 있어요." : "광고주 요청 문구나 제품을 적으면 분석할 수 있어요.";
}

for (const r of document.querySelectorAll('input[name="kw-mode"]')) {
  r.addEventListener("change", () => {
    S.kw.mode = r.value;
    showError($("kw-error"), "");
    kwRefresh();
  });
}
$("kw-txt-brief").addEventListener("input", kwRefresh);
$("kw-txt-product").addEventListener("input", kwRefresh);

function setKwFile(file) {
  S.kw.file = file;
  const drop = $("kw-drop");
  const prev = $("kw-preview");
  if (prev.src) URL.revokeObjectURL(prev.src);
  if (file) {
    drop.className = "drop done";
    drop.innerHTML = `<span class="ico">✓</span><span class="t">${esc(file.name || "붙여넣은 이미지")}</span><button class="x" type="button">다른 이미지로 바꾸기</button>${BETA ? '<button class="del" type="button">삭제</button>' : ""}`;
    prev.src = URL.createObjectURL(file);
    prev.hidden = false;
  } else {
    drop.className = "drop";
    prev.hidden = true;
    prev.removeAttribute("src");
  }
  kwRefresh();
}
wireDrop($("kw-drop"), $("kw-file"), (files) => setKwFile(files[0]));
$("kw-drop").addEventListener("click", (e) => {
  if (e.target.closest(".x")) $("kw-file").click();
  if (e.target.closest(".del")) setKwFile(null);
});
// 이미지 붙여넣기 (Ctrl+V) — 파트 1 화면에서만
document.addEventListener("paste", (e) => {
  if ($("view-keyword").hidden || S.kw.mode !== "image") return;
  const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith("image/"));
  if (item) setKwFile(item.getAsFile());
});

function kwLoading(note = "") {
  $("kw-loading").innerHTML =
    '<div class="lt-loading"><h3>레퍼런스를 분석하고 있어요</h3><ul>' +
    '<li class="done"><span class="dot">✓</span>레퍼런스 확인</li>' +
    (note ? `<li class="active"><span class="dot"></span>${esc(note)}</li>` : "") +
    '<li class="active"><span class="dot"></span>디자인 요소 분석 · 검색 키워드 생성 중</li>' +
    '<li><span class="dot"></span>결과 정리</li></ul></div>';
}

$("kw-run").addEventListener("click", async () => {
  showError($("kw-error"), "");
  let image = null, product, brief;
  if (S.kw.mode === "image") {
    if (!S.kw.file) return;
    product = $("kw-img-product").value.trim();
    brief = $("kw-img-extra").value.trim();
  } else {
    product = $("kw-txt-product").value.trim();
    brief = $("kw-txt-brief").value.trim();
    if (!product && !brief) return showError($("kw-error"), "제품이나 광고주 요청 문구를 입력해 주세요.");
  }
  const link = $("kw-link").value.trim();
  if (link && !/^https?:\/\//i.test(link)) return showError($("kw-error"), "상품 링크는 https:// 로 시작하는 주소를 넣어 주세요.");
  S.kw.running = true;
  kwRefresh();
  kwLoading();
  try {
    if (S.kw.mode === "image") image = await imageForAI(S.kw.file);
    // 상품 링크가 있으면 상세페이지부터 읽는다 (카피 기획으로 넘길 때 다시 쓴다)
    let detail = null;
    if (link) detail = await kwReadDetail(link);
    let brandGuess = "";
    if (detail) {
      const nm = namesFromCapture(detail);
      brandGuess = nm.brand || "";
      if (!product) product = nm.product || "";
    }
    kwLoading();
    const data = await E.analyzeKeywords(image, brief || null, product || null, (w) => kwLoading(`Gemini 서버가 붐벼서 ${w}초 뒤 다시 시도하는 중`), detail, BETA ? kwRefType() : "ad");
    // 페이지 제목이 쇼핑몰 이름뿐이라(예: '위틀스토어') 이름을 못 골랐으면, AI가 상세페이지에서 읽은 브랜드·제품명을 쓴다
    const pi = data.product_info || {};
    if (pi.name && (!product || SHOPISH.test(product))) product = cleanProductName(pi.name);
    if (pi.brand && (!brandGuess || SHOPISH.test(brandGuess) || BADGE_WORD.test(brandGuess))) brandGuess = pi.brand;
    if (brandGuess && product.startsWith(brandGuess + " ")) product = product.slice(brandGuess.length).trim();
    S.kw.result = data;
    S.kw.last = { image, product, brief };
    data._ref = { image, product, brief, link: link || "", brand: brandGuess };
    if (detail) S.kw.detail = { link, ...detail };
    renderKwResult();
    saveKwHistory(data); // 팀 공유 기록에 남긴다 (예시 결과는 남기지 않는다)
    setTimeout(() => $("kw-result").scrollIntoView({ behavior: "smooth" }), 50);
  } catch (e) {
    showError($("kw-error"), friendlyError(e));
  } finally {
    S.kw.running = false;
    $("kw-loading").innerHTML = "";
    kwRefresh();
  }
});

/** 키워드 찾기에서 상품 링크의 상세페이지 읽기: 도우미가 있으면 캡처, 없으면 서버로 읽기 */
async function kwReadDetail(link) {
  const box = $("kw-loading");
  const st = makeStatus(box, "상세페이지를 읽는 중…");
  try {
    if (copyMode() === "helper") {
      st.write("캡처 도우미가 상품 페이지를 여는 중… 열린 창에서 '📸 이 페이지 캡처하기'를 눌러 주세요");
      const h = await helperCapture({ brand: "", product: "", url: link }, st);
      const caps = await Promise.all(h.shots.map((u) => fetch(u).then((r) => r.blob())));
      const [, tiles] = await collectDirect("", null, caps);
      st.update(`상세페이지 캡처 ${h.shots.length}장 완료 — 키워드를 만드는 중…`, "complete");
      return { title: h.title || "", names: h.names || null, text: h.text || "", tiles: tiles.slice(0, 6), helper: h };
    }
    const [text, tiles, notes] = await collectDirect(link, null, []);
    if (!text && !tiles.length) {
      st.update("상세페이지를 읽지 못했어요 — 이미지만으로 분석할게요", "error");
      for (const n of notes) st.write("ℹ️ " + n);
      return null;
    }
    st.update("상세페이지를 읽었어요 — 키워드를 만드는 중…", "complete");
    return { title: "", text, tiles: tiles.slice(0, 6) };
  } catch (e) {
    st.update("상세페이지를 읽지 못했어요 — 이미지만으로 분석할게요", "error");
    st.write(String(e.message || e).slice(0, 200));
    return null;
  }
}

function resultCard(label, value, wide = false) {
  return `<div class="lt-card${wide ? " wide" : ""}"><div class="k">${esc(label)}</div><div class="v">${esc(value)}</div></div>`;
}

function chip(label, url, angle, broad) {
  const c = `<a class="lt-chip" href="${esc(url)}" target="_blank" rel="noopener"><span class="ang">${esc(angle)}</span>${esc(label)}<span class="arr">↗</span></a>`;
  if (!broad) return c;
  const [word, bu] = broad;
  return (
    `<span class="lt-chip-pair">${c}<a class="lt-chip-broad" href="${esc(bu)}" target="_blank" rel="noopener" ` +
    `title="검색 결과가 적으면 '${esc(word)}' 한 단어로만 다시 검색합니다"><b>${esc(word)}</b>만 검색 ↗</a></span>`
  );
}

function searchCard(kind, title, desc, groups, urlFn) {
  if (BETA) {
    // 베타: 분류(색감·무드…)별로 묶고, 칩은 옆으로 나란히
    const body = groups
      .map(([angle, kws]) => {
        // 메타: 'OO만 검색' 버튼 대신 핵심 단어(예: 세럼)를 바로 옆에 보통 키워드로 넣는다 (겹치면 한 번만)
        const seen = new Set();
        const cs = kws
          .flatMap((kw) => {
            const out = [];
            if (!seen.has(kw.label)) seen.add(kw.label), out.push(chip(kw.label, urlFn(kw.label), angle, null));
            const core = kind === "meta" && kw.label.split(/\s+/).length >= 2 ? E.coreWord(kw) : "";
            if (core && !seen.has(core)) seen.add(core), out.push(chip(core, urlFn(core), angle, null));
            return out;
          })
          .join("");
        return `<div class="kw-grp"><span class="kw-grp-t">${esc(angle)}</span><div class="lt-chips">${cs}</div></div>`;
      })
      .join("");
    return (
      `<div class="lt-kw-card kw-${kind}"><div class="lt-kw-head"><span class="badge ${kind}">${kind === "pin" ? "P" : "M"}</span><h3>${esc(title)}</h3></div>` +
      `<p class="lt-kw-desc">${esc(desc)}</p>${body}</div>`
    );
  }
  const chips = groups
    .flatMap(([angle, kws]) =>
      kws.map((kw) => {
        // 메타는 모든 단어가 광고 문구에 있어야 검색되므로, 2단어 이상이면 핵심 명사 하나로 다시 찾는 링크도 준다
        const broad = kind === "meta" && kw.label.split(/\s+/).length >= 2 ? [E.coreWord(kw), urlFn(E.coreWord(kw))] : null;
        return chip(kw.label, urlFn(kw.label), angle, broad);
      }),
    )
    .join("");
  return (
    `<div class="lt-kw-card kw-${kind}"><div class="lt-kw-head"><span class="badge ${kind}">${kind === "pin" ? "P" : "M"}</span><h3>${esc(title)}</h3></div>` +
    `<p class="lt-kw-desc">${esc(desc)}</p><div class="lt-chips">${chips}</div></div>`
  );
}

function renderKwResult() {
  const r = S.kw.result;
  $("kw-result-wrap").hidden = !r;
  if (BETA) setKwTab(r ? "result" : "");
  renderKwHistory();
  kwRefresh();
  if (!r) return;
  const note = $("kw-sample-note");
  note.innerHTML = "";
  if (r._sample) note.appendChild(sampleNote("예시 결과예요. 아기 낮잠이불 배너를 레퍼런스로 넣었을 때 이렇게 나와요. 키워드를 누르면 실제 검색 결과가 열려요.", () => {
    S.kw.result = null;
    renderKwResult();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }));
  $("kw-go-copy-wrap").hidden = Boolean(r._sample);
  const a = r.attributes || {};
  const cards = BETA
    ? [colorCard(a.colorPalette || ""), moodCard(a.mood || ""), resultCard("업종", a.industry || ""), resultCard("레이아웃", a.layout || "").replace('class="lt-card"', 'class="lt-card wide-2"')]
    : [resultCard("업종", a.industry || ""), resultCard("무드", a.mood || ""), resultCard("컬러", a.colorPalette || ""), resultCard("레이아웃", a.layout || "")];
  if (a.copyStyle) cards.push(resultCard("카피 · 타이포", a.copyStyle, true));
  $("kw-result-body").innerHTML =
    `<div class="lt-summary"><span class="k">${BETA ? "한 줄 요약" : "Analysis Summary"}</span><span class="v">${esc(r.summary || "")}</span></div>` +
    `<div class="lt-grid">${cards.join("")}</div>`;
  if (BETA) fillPalette(r);

  const kwEl = $("kw-keywords");
  kwEl.innerHTML =
    '<div class="lt-kw-grid">' +
    searchCard("pin", r._refType && r._refType !== "ad" ? `Pinterest에서 ${(E.REF_TYPES.find((t) => t[0] === r._refType) || [])[1] || ""} 찾기` : "Pinterest에서 검색", "색감·레이아웃·무드 같은 시각 스타일 기준 검색어입니다. 누르면 새 탭에서 검색 결과가 열립니다.", E.groupByAngle(r.keywords || [], E.PIN_ANGLE_ORDER), E.pinUrl) +
    (r._refType && r._refType !== "ad"
      ? ""
      : searchCard(
          "meta",
      "Meta 광고 라이브러리에서 검색",
      "실제 광고 문구에 쓰이는 업종·프로모션 단어입니다. 국내 집행 광고 기준입니다. 결과가 적으면 옆의 'OO만 검색'을 눌러 핵심 단어 하나로 다시 찾아보세요.",
      E.groupByAngle(r.metaKeywords || [], E.META_ANGLE_ORDER),
      E.metaUrl,
    )) +
    "</div>";
  const all = [...(r.keywords || []), ...(r.metaKeywords || [])].map((k) => k.label);
  if (all.length) {
    const gap = document.createElement("div");
    gap.className = "gap-24";
    const lab = document.createElement("div");
    lab.className = "lt-label";
    lab.textContent = "키워드 전체 복사";
    kwEl.append(gap, lab, copyBox(all.join(", ")));
  }
}

function renderKwHistory() {
  loadHistory("keyword");
}

$("kw-go-copy").addEventListener("click", () => {
  const r = S.kw.result;
  if (!r) return;
  const ref = r._ref || {};
  S.copyRef = { summary: r.summary || "", attributes: r.attributes || {}, image: ref.image || null, product: ref.product || "", brand: ref.brand || "", brief: ref.brief || "" };
  // 키워드 찾기에서 읽은 상세페이지를 카피 기획에서 다시 쓴다 (다시 캡처하지 않게)
  if (ref.link) {
    $("cp-link").value = ref.link;
    const d = S.kw.detail && S.kw.detail.link === ref.link ? S.kw.detail : null;
    if (d && d.helper) S.cp.helperCache = { key: `link|${ref.link}`, h: d.helper };
  }
  S.p2 = {}; // 새 레퍼런스로 파트 2를 처음부터
  $("cp-brand").value = "";
  $("cp-product").value = "";
  clearCopyOutputs();
  location.hash = "#copy";
});

// ============================================================ 파트 2 화면 ====
const CP_STEPS = ["자료 입력", "자료 조사·소구점", "카피 완성"];

/** 네이버 키나 유료 구글 검색이 있을 때만 브랜드·제품명으로 자동 조사한다 */
const autoSearch = () => Boolean(S.status.hasNaver || S.status.hasGoogleSearch);
/** 캡처 도우미(크롬 확장 프로그램)가 설치돼 있으면 이 페이지에 표시를 남긴다 */
const hasHelper = () => Boolean(document.documentElement.dataset.cpxHelper);
/** manual: 링크·캡처를 직접 / auto: 서버가 자동 조사 / helper: 도우미가 상품 찾기·캡처 */
const copyMode = () => (autoSearch() ? "auto" : hasHelper() ? "helper" : "manual");
function applyMode() {
  const mode = copyMode();
  if (document.body.dataset.mode !== mode) $("cp-direct").open = mode !== "helper"; // 도우미가 있으면 직접 넣는 칸은 접어 둔다
  document.body.dataset.mode = mode;
  cpRefresh();
}
/** 설치된 도우미가 예전 버전이면 '새 버전 있어요' 안내를 띄운다 */
const verNum = (v) => String(v || "0").split(".").map((x) => parseInt(x, 10) || 0);
const verLess = (a, b) => {
  const x = verNum(a), y = verNum(b);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0);
  return false;
};
let latestHelper = null;
async function checkHelperVersion() {
  const have = document.documentElement.dataset.cpxHelper;
  if (!have) return;
  if (!latestHelper) {
    try {
      const r = await fetch("/downloads/helper-version.json", { cache: "no-store" });
      latestHelper = (await r.json()).version;
    } catch {
      return;
    }
  }
  const old = verLess(have, latestHelper);
  for (const k of ["cp", "kw"]) {
    if (!$(`${k}-helper-update`)) continue;
    $(`${k}-helper-update`).hidden = !old;
    if (old) $(`${k}-helper-ver`).textContent = `(지금 ${have} → 새 버전 ${latestHelper})`;
  }
}
window.addEventListener("message", (e) => {
  if (e.source === window && e.data && e.data.source === "cpx-helper" && e.data.type === "pong") {
    applyMode();
    checkHelperVersion();
  }
});

/** 도우미에게 상품 찾기·캡처를 맡기고 결과(글자·캡처 이미지)를 받는다 */
function helperCapture(req, st) {
  return new Promise((resolve, reject) => {
    const id = "c" + Date.now();
    const fail = (m) => Object.assign(new Error(m), { helper: true });
    const stop = document.createElement("button");
    stop.type = "button";
    stop.className = "btn-ghost stop";
    stop.textContent = "멈추기";
    stop.onclick = () => window.postMessage({ source: "cp-app", type: "cancel", id }, location.origin);
    st.box.appendChild(stop);
    const cleanup = () => {
      window.removeEventListener("message", onMsg);
      clearTimeout(to);
      stop.remove();
      const a = st.box.querySelector(".pick-alert");
      if (a) a.remove();
    };
    const onMsg = (e) => {
      if (e.source !== window || e.origin !== location.origin) return;
      const d = e.data;
      if (!d || d.source !== "cpx-helper" || d.id !== id) return;
      if (d.type === "progress") {
        st.update(d.text);
        if (!d.text.startsWith("상세페이지를 캡처하는 중")) st.write(d.text);
        arm(); // 진행 소식이 오면 기다리는 시간을 다시 센다
        gotProgress = true;
        const old = st.box.querySelector(".pick-alert");
        const want = d.needLogin
          ? "👉 새로 열린 창에서 로그인(또는 보안 확인)을 끝낸 뒤, 상품 페이지에서 ‘📸 이 페이지 캡처하기’를 눌러 주세요."
          : d.needPick
            ? "👉 새로 열린 창에서 광고할 상품 페이지를 연 뒤, 오른쪽 위 안내 카드의 ‘📸 이 페이지 캡처하기’를 눌러 주세요. 누르기 전에는 캡처하지 않아요."
            : "";
        if (old && old.textContent !== want) old.remove();
        if (want && !st.box.querySelector(".pick-alert")) {
          const a = document.createElement("div");
          a.className = "pick-alert";
          a.textContent = want;
          st.box.insertBefore(a, st.box.querySelector("ul"));
        }
      } else if (d.type === "result") {
        // 도우미를 업데이트하면 끊긴 예전 연결이 '연결하지 못했어요'를 먼저 보낼 수 있다. 새 연결이 진행 중이면 무시한다
        if (!d.ok && /연결하지 못했어요/.test(d.error || "") && gotProgress) return;
        cleanup();
        if (d.ok) resolve(d);
        else reject(fail(d.error || "캡처하지 못했어요."));
      }
    };
    let to = 0;
    let gotProgress = false;
    const arm = () => {
      clearTimeout(to);
      to = setTimeout(() => {
        cleanup();
        reject(fail("캡처 도우미가 6분 동안 응답하지 않았어요."));
      }, 6 * 60 * 1000);
    };
    arm();
    window.addEventListener("message", onMsg);
    const msg = { source: "cp-app", type: "capture", id, ...req };
    if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname) && window.__cpxSearchUrl) msg.searchUrl = window.__cpxSearchUrl; // 로컬 시험용
    window.postMessage(msg, location.origin);
  });
}

function cpRefresh() {
  const p2 = S.p2;
  renderSteps($("cp-steps"), CP_STEPS, p2.copies ? 3 : p2.material ? 2 : 0);
  $("cp-steps").hidden = !(S.cp.running || p2.material);
  $("cp-prefilled").hidden = !p2.prefilled;
  renderRefSlot();
  const manual = $("cp-manual").value;
  const clip = parseClip(manual);
  $("cp-clip-note").hidden = !clip;
  if (clip) $("cp-clip-note").textContent = `✓ 가져오기 버튼으로 복사한 상세페이지예요 (이미지 ${clip[2].length}장). 위 링크 칸은 비워 둬도 돼요.`;
  $("cp-from-clip").hidden = !(p2.fromClip && clip);
  const product = $("cp-product").value.trim();
  const brand = $("cp-brand").value.trim();
  const find = $("cp-find");
  find.setAttribute("aria-disabled", product ? "false" : "true");
  find.href = product ? `https://search.shopping.naver.com/search/all?query=${encodeURIComponent(`${brand} ${product}`.trim())}` : "#";
  const hasMaterial = Boolean($("cp-link").value.trim() || clip || S.cp.captures.length || manual.trim());
  const link = $("cp-link").value.trim();
  const namesOk = Boolean((product && (brand || clip)) || (link && copyMode() === "helper"));
  const ageOk = !BETA || Boolean(document.querySelector("#cp-age [aria-pressed=true]")); // 타깃 연령대는 필수
  const ready = namesOk && ageOk && (copyMode() !== "manual" || hasMaterial);
  $("cp-run").disabled = S.cp.running || !ready;
  const hint = $("cp-run-hint");
  hint.hidden = S.cp.running || ready;
  hint.textContent = !namesOk
    ? !brand && !product ? "브랜드명과 제품명을 적으면 시작할 수 있어요." : !product ? "제품명을 적으면 시작할 수 있어요." : "브랜드명을 적으면 시작할 수 있어요."
    : !ageOk ? "타깃 연령대를 고르면 시작할 수 있어요."
    : "상품 페이지 링크를 붙여넣거나 상세페이지 캡처를 올리면 시작할 수 있어요.";
  $("cp-reset-wrap").hidden = !p2.material;
}
for (const id of ["cp-brand", "cp-product", "cp-manual", "cp-link"]) $(id).addEventListener("input", cpRefresh);
// 캡처 올리기 칸을 펼쳐서 보여 준다 (예전 '링크/캡처' 탭 자리)
function setCpTab(t) {
  if (t === "cap") $("cp-direct").open = true;
}

// 캡처 도우미 설치 안내 창 — 도우미 없는 컴퓨터에서 카피 기획에 처음 들어올 때 한 번
const MODAL_KEY = "cpx-helper-modal-seen";
const canInstallHelper = () => window.matchMedia("(pointer: fine) and (min-width: 900px)").matches;
function openHelperModal() {
  const m = $("helper-modal");
  if (!m.open) m.showModal();
}
function maybeShowHelperModal() {
  if (copyMode() !== "manual" || !canInstallHelper()) return;
  let seen = false;
  try {
    seen = localStorage.getItem(MODAL_KEY) === "1";
  } catch {
    /* 저장소를 못 쓰면 매번 보여 주지 않도록 그냥 넘어간다 */
    seen = true;
  }
  if (!seen) openHelperModal();
}
$("helper-modal").addEventListener("close", () => {
  try {
    localStorage.setItem(MODAL_KEY, "1");
  } catch {
    /* 무시 */
  }
});
$("helper-modal-go").addEventListener("click", () => $("helper-modal").close());
$("cp-helper-open").addEventListener("click", openHelperModal);
$("kw-helper-open")?.addEventListener("click", openHelperModal);

$("cp-bm-open").addEventListener("click", () => {
  $("cp-more").open = true;
  setTimeout(() => window.scrollTo({ top: $("cp-more").getBoundingClientRect().top + window.scrollY - 96, behavior: "smooth" }), 50);
});

// 참고할 광고 이미지: 키워드 찾기에서 가져온 것 또는 직접 올린 것. 바꾸기·빼기 가능
let refThumbUrl = "";
function setRefUpload(file) {
  if (refThumbUrl) URL.revokeObjectURL(refThumbUrl);
  refThumbUrl = file ? URL.createObjectURL(file) : "";
  S.cp.refUpload = file;
  if (S.copyRef) {
    // 키워드 찾기에서 가져온 레퍼런스를 다른 이미지로 바꾸거나 뺀다
    S.copyRef = null;
    S.p2.ref = null;
    S.p2.handoffDone = true;
    S.p2.handoffRunning = false;
    $("cp-status").innerHTML = "";
  }
  cpRefresh();
}
function renderRefSlot() {
  const ref = S.copyRef;
  const file = S.cp.refUpload;
  const has = Boolean(ref || file);
  $("cp-ref-drop").hidden = has;
  $("cp-ref-in").hidden = !has;
  if (!has) return;
  const img = ref ? (ref.image && ref.image.image ? `data:${ref.image.mime || "image/jpeg"};base64,${ref.image.image}` : "") : refThumbUrl;
  const title = ref ? "키워드 찾기에서 가져온 이미지" : file.name;
  const reading = ref && S.p2.handoffRunning ? " · 칸 구성을 읽는 중…" : "";
  if (BETA) {
    $("cp-ref-in").innerHTML = `<div class="ref-card">${img ? `<span class="ref-img-wrap"><img src="${img}" alt="참고할 광고 이미지"><button class="ref-x" type="button" data-ref="remove" aria-label="이미지 삭제" title="이미지 삭제">×</button></span>` : ""}<div class="ref-card-body"><b>${esc(title)}</b><span>이 이미지의 칸 구성(제목·배지·말풍선)과 글자 수를 따라 카피를 써요${reading}</span><div class="ref-card-act"><button class="btn-ghost sm-btn" type="button" data-ref="change">다른 이미지로 바꾸기</button><button class="btn-link inline" type="button" data-ref="remove">삭제</button></div><span class="ref-drop-hint t-desk">새 이미지를 여기로 끌어다 놓아도 바뀌어요</span></div></div>`;
    return;
  }
  $("cp-ref-in").innerHTML = `<div class="ref-card">${img ? `<img src="${img}" alt="참고할 광고 이미지">` : ""}<div class="ref-card-body"><b>${esc(title)}</b><span>이 이미지의 칸 구성(제목·배지·말풍선)과 글자 수를 따라 카피를 써요${reading}</span><div class="ref-card-act"><button class="btn-ghost sm-btn" type="button" data-ref="change">다른 이미지로 바꾸기</button><button class="btn-link inline" type="button" data-ref="remove">빼기</button></div></div></div>`;
}
$("cp-ref-in").addEventListener("click", (e) => {
  const b = e.target.closest("[data-ref]");
  if (!b) return;
  if (b.dataset.ref === "change") $("cp-ref-file").click();
  else setRefUpload(null);
});
wireDrop($("cp-ref-drop"), $("cp-ref-file"), (f) => setRefUpload(f[0]));
// 베타: 이미 넣은 이미지 카드 위로 새 이미지를 끌어다 놓으면 바뀐다
if (BETA) {
  const box = $("cp-ref-in");
  box.addEventListener("dragover", (e) => {
    e.preventDefault();
    box.classList.add("over");
  });
  box.addEventListener("dragleave", () => box.classList.remove("over"));
  box.addEventListener("drop", (e) => {
    e.preventDefault();
    box.classList.remove("over");
    const f = [...(e.dataTransfer.files || [])].find((x) => x.type.startsWith("image/"));
    if (f) setRefUpload(f);
  });
}

// 캡처 이미지 (여러 장)
function renderCaptures() {
  const el = $("cp-cap-thumbs");
  el.innerHTML = "";
  S.cp.captures.forEach((f, i) => {
    const img = document.createElement("img");
    img.src = URL.createObjectURL(f);
    img.title = `${f.name} — 눌러서 빼기`;
    img.style.cursor = "pointer";
    img.onclick = () => {
      S.cp.captures.splice(i, 1);
      renderCaptures();
    };
    el.appendChild(img);
  });
  const n = S.cp.captures.length;
  $("cp-cap-note").hidden = !n;
  $("cp-cap-note").textContent = `✓ 캡처 ${n}장을 올렸어요. 링크 없이 캡처만으로도 만들 수 있어요. (사진을 누르면 빠져요)`;
  $("cp-cap-drop").classList.remove("need");
  if (n) setCpTab("cap");
  cpRefresh();
}

// 카피 기획 화면에서 이미지를 붙여넣으면(Ctrl+V): 캡처 칸 위나 안에 있을 때는 상세페이지 캡처로, 그 밖에서는 참고할 광고 이미지로 넣는다
let cpPointer = null;
document.addEventListener("pointermove", (e) => (cpPointer = e.target), { passive: true });
document.addEventListener("paste", (e) => {
  if ($("view-copy").hidden) return;
  // 📋 북마크가 복사해 둔 상세페이지 글을 붙여넣으면 그대로 진행한다
  const txt = e.clipboardData ? e.clipboardData.getData("text/plain") : "";
  if (txt && parseClip(txt.slice(0, 200000))) {
    e.preventDefault();
    applyClip(txt.slice(0, 200000));
    return;
  }
  const files = [...(e.clipboardData?.items || [])].filter((i) => i.type.startsWith("image/")).map((i) => i.getAsFile()).filter(Boolean);
  if (!files.length) return;
  e.preventDefault();
  const dir = $("cp-direct");
  const inCap = dir.open && ((cpPointer && dir.contains(cpPointer)) || dir.contains(document.activeElement));
  if (!inCap) {
    setRefUpload(files[0]);
    toast("참고할 광고 이미지를 붙여넣었어요");
    return;
  }
  S.cp.captures.push(...files);
  renderCaptures();
  toast(`캡처 ${files.length}장을 붙여넣었어요`);
});
wireDrop($("cp-cap-drop"), $("cp-cap-file"), (files) => {
  S.cp.captures.push(...files);
  renderCaptures();
});

// 📋 북마크 버튼 — 이 사이트 주소로 만든다
const BOOKMARKLET_JS = String.raw`
(function(){
if(window.__cpRunning){return;} window.__cpRunning=1;
var APP='__APP__', MARK='[상세페이지 가져오기]', MAX=80, seen={}, urls=[];
var box=document.createElement('div');
box.style.cssText='position:fixed;top:16px;right:16px;z-index:2147483647;background:#111;color:#fff;padding:14px 18px;border-radius:12px;font:600 14px/1.5 sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.3);max-width:320px;';
document.body.appendChild(box);
function say(t){box.textContent=t;}
function bye(ms){setTimeout(function(){if(box.parentNode){box.parentNode.removeChild(box);} window.__cpRunning=0;},ms);}
say('상세페이지를 읽는 중… (3초)');
var bs=document.querySelectorAll('button,a,[role=button]');
for(var i=0;i<bs.length;i++){var t=(bs[i].innerText||'').replace(/\s+/g,' ').trim();
  if(t.length<25&&/(상세\s?정보\s?(펼쳐|더\s?보기)|상품\s?정보\s?(펼쳐|더\s?보기)|상세\s?설명\s?(펼쳐|더\s?보기)|펼쳐\s?보기)/.test(t)){try{bs[i].click();}catch(e){}}}
var SKIP=/(review|related|recommend|banner|swiper|slide|coupon|popup|sticker|ranking|header|footer|gnb|nav)/i;
function area(el){for(var p=el.parentElement;p&&p!==document.body;p=p.parentElement){
  var n=(p.id||'')+' '+(typeof p.className==='string'?p.className:''); if(SKIP.test(n)){return false;}} return true;}
function add(u){if(!u||u.indexOf('data:')===0){return;} try{u=new URL(u,location.href).href;}catch(e){return;} if(u===location.href){return;}
  if(/\.(svg|gif)(\?|$)/i.test(u)||/(icon|logo|sprite|blank|spacer|loading)/i.test(u)){return;}
  if(!seen[u]){seen[u]=1;urls.push(u);}}
function scan(doc){var imgs=doc.querySelectorAll('img');
  for(var i=0;i<imgs.length;i++){var m=imgs[i]; if(!area(m)){continue;}
    var w=m.naturalWidth||parseInt(m.getAttribute('width')||'0',10); if(w&&w<400){continue;}
    add(m.getAttribute('ec-data-src')||m.getAttribute('data-src')||m.getAttribute('data-original')||m.getAttribute('data-lazy-src')||m.getAttribute('data-lazy')||m.currentSrc||m.getAttribute('src'));}}
var t0=Date.now(), y0=window.scrollY;
function step(){window.scrollBy(0,Math.round(window.innerHeight*0.9));
  if(Date.now()-t0<3000&&(window.innerHeight+window.scrollY)<document.documentElement.scrollHeight-10){setTimeout(step,110);}else{setTimeout(finish,250);}}
function finish(){
  scan(document);
  var frs=document.querySelectorAll('iframe'); for(var f=0;f<frs.length;f++){try{scan(frs[f].contentDocument);}catch(e){}}
  window.scrollTo(0,y0);
  var text=(document.body.innerText||'').replace(/\n{3,}/g,'\n\n').slice(0,30000);
  var og=document.querySelector('meta[property="og:title"]');
  var title=(og&&og.content)||document.title;
  var out=MARK+' '+location.href+'\n제목: '+title+'\n---본문---\n'+text+'\n---이미지---\n'+urls.slice(0,MAX).join('\n');
  var ta=document.createElement('textarea'); ta.value=out; ta.style.cssText='position:fixed;top:0;left:0;opacity:0;';
  document.body.appendChild(ta); ta.select(); try{document.execCommand('copy');}catch(e){} document.body.removeChild(ta);
  var w=window.open(APP,'_blank');
  if(w){send(w,out);return;}
  say('');
  var b=document.createElement('button'); b.textContent='카피 기획으로 보내기 →';
  b.style.cssText='background:#12997C;color:#fff;border:0;border-radius:999px;padding:10px 18px;font:700 14px sans-serif;cursor:pointer;';
  b.onclick=function(){var w2=window.open(APP,'_blank'); if(w2){send(w2,out);}};
  box.appendChild(b);}
function send(w,out){
  say('카피 기획 화면으로 보내는 중… (앱이 열리면 자동으로 시작돼요)');
  var done=false, tries=0;
  function onMsg(e){if(e.data&&e.data.type==='copyclip-ack'){done=true; window.removeEventListener('message',onMsg);
    say('보냈어요! 카피 기획 탭에서 자동으로 진행돼요.'); bye(5000);}}
  window.addEventListener('message',onMsg);
  var iv=setInterval(function(){
    if(done){clearInterval(iv);return;}
    if(tries++>200||w.closed){clearInterval(iv); window.removeEventListener('message',onMsg);
      say('앱이 자료를 받지 못했어요. 내용은 복사해 두었으니 카피 기획 화면을 열고 Ctrl+V로 붙여넣어 주세요.'); bye(15000); return;}
    try{w.postMessage({type:'copyclip-v1',payload:out},'*');}catch(e){}},600);}
step();
})();
`;
function bookmarklet() {
  const app = `${location.origin}/#copy`;
  // 한 줄로 합쳐서 javascript: 주소로 만든다 (그래서 // 주석은 쓰지 않는다)
  const js = BOOKMARKLET_JS.trim().split("\n").map((l) => l.trim()).join(" ").replace("__APP__", app.replace(/'/g, "%27"));
  return "javascript:" + encodeURIComponent(js);
}
$("cp-bookmarklet").href = bookmarklet();
$("cp-bookmarklet").addEventListener("click", (e) => {
  e.preventDefault();
  toast("이 버튼은 누르는 게 아니라 브라우저 북마크바로 끌어다 놓는 버튼이에요.");
});

// 북마크가 보낸 상세페이지 받기 — 비밀번호 화면에서 도착해도 잃지 않게 먼저 받아 둔다
let lastClip = "";
window.addEventListener("message", (e) => {
  const d = e.data;
  if (!d || d.type !== "copyclip-v1" || typeof d.payload !== "string") return;
  try {
    if (e.source) e.source.postMessage({ type: "copyclip-ack" }, "*");
  } catch {
    /* 무시 */
  }
  if (lastClip === d.payload) return;
  lastClip = d.payload;
  const payload = d.payload.slice(0, 200000);
  if (!parseClip(payload)) return;
  if (S.status.needPassword && !S.status.authed) {
    S.pendingClip = payload;
    $("gate-lead").textContent = "공유받은 비밀번호를 입력해 주세요. 비밀번호를 넣으면 보내온 상세페이지로 바로 시작해요.";
    show("gate");
    return;
  }
  applyClip(payload);
});

function applyClip(payload) {
  const [, body] = parseClip(payload);
  $("cp-manual").value = payload;
  $("cp-link").value = "";
  if (!$("cp-product").value.trim()) $("cp-product").value = titleFromClip(body);
  S.p2.material = null;
  S.p2.copies = null;
  S.p2.fromClip = true;
  clearCopyOutputs();
  if (location.hash !== "#copy") location.hash = "#copy";
  show("copy");
  cpRefresh();
  if (!S.cp.running) runCopy();
}

// ---- 진행 상황 상자 (st.status 대신) ----
function makeStatus(container, label) {
  container.innerHTML = "";
  const box = document.createElement("div");
  box.className = "status";
  box.innerHTML = `<h3><span class="dot"></span><span class="lbl"></span></h3><ul></ul>`;
  box.querySelector(".lbl").textContent = label;
  container.appendChild(box);
  return {
    write(line) {
      const li = document.createElement("li");
      li.textContent = line;
      box.querySelector("ul").appendChild(li);
    },
    update(lbl, state) {
      box.querySelector(".lbl").textContent = lbl;
      box.classList.toggle("done", state === "complete");
      box.classList.toggle("error", state === "error");
    },
    box,
  };
}

function clearCopyOutputs() {
  for (const id of ["cp-status", "cp-material", "cp-copies", "cp-usage"]) $(id).innerHTML = "";
  $("cp-warn").hidden = true;
}

// 파트 1에서 넘어오면 레퍼런스 구조를 읽고, 비어 있는 칸에 제품명(없으면 이미지에 보이는 이름)을 채워 둔다
async function enterCopy() {
  cpRefresh();
  maybeShowHelperModal();
  const ref = S.copyRef;
  const p2 = S.p2;
  if (!ref || p2.handoffDone || p2.handoffRunning) return;
  p2.handoffRunning = true;
  const attrs = ref.attributes || {};
  const attrsText = [ref.summary || "", ...Object.entries(attrs).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`)].join("\n");
  // 상품 링크에서 읽은 브랜드명은 브랜드 칸에, 제품명 앞에 브랜드가 붙어 있으면 떼고 제품 칸에
  // 예전에 분석해 둔 기록처럼 '브랜드인증' 같은 쇼핑몰 배지 글자가 브랜드로 들어와 있으면 제품명에서 다시 고른다
  if (BADGE_WORD.test($("cp-brand").value.trim())) $("cp-brand").value = "";
  let refBrand = String(ref.brand || "").trim();
  if (BADGE_WORD.test(refBrand)) refBrand = ref.product ? namesFromTitle(ref.product).brand : "";
  if (refBrand && !$("cp-brand").value.trim()) $("cp-brand").value = refBrand;
  if (ref.product && !$("cp-product").value.trim()) {
    const b = $("cp-brand").value.trim();
    $("cp-product").value = cleanProductName(b && ref.product.startsWith(b + " ") ? ref.product.slice(b.length).trim() : ref.product);
  }
  const st = makeStatus($("cp-status"), "파트 1에서 가져온 레퍼런스를 읽는 중…");
  let doneRef;
  p2.refReady = new Promise((r) => (doneRef = r)); // 카피를 쓰기 전에 레퍼런스 읽기가 끝나길 기다릴 수 있게
  try {
    const [res, meta] = await E.referenceStructure(ref.image, attrsText);
    if (S.copyRef !== ref) return doneRef(); // 읽는 동안 다른 이미지로 바꿨으면 버린다
    p2.ref = res;
    (p2.usage = p2.usage || []).push(["레퍼런스 구조", meta]);
    // 레퍼런스는 대개 다른 브랜드 광고라, 이미지에 보이는 브랜드·제품명으로 칸을 채우지 않는다
    st.box.remove(); // 그사이 '만들기'를 눌렀으면 그 진행 표시는 지우지 않는다
  } catch (e) {
    st.update("레퍼런스를 읽지 못했어요", "error");
    st.write("레퍼런스 없이 진행하거나, 다시 시도해 주세요. (" + friendlyError(e) + ")");
  }
  p2.handoffDone = true;
  p2.handoffRunning = false;
  doneRef();
  cpRefresh();
}

function cpWarn(msg) {
  showError($("cp-warn"), msg);
}

const MAX_CAPTURE_TILES = 30; // 캡처 조각 하나 ≈ 세로 1,500px (가로 1,000px 기준)

/** 링크·북마크 복사본·캡처에서 글자와 이미지 조각을 모은다 (AI를 쓰지 않음) */
async function collectDirect(linkUrl, clip, captures) {
  let pageText = "";
  let tiles = [];
  const notes = [];
  if (clip) {
    // 📋 가져오기 버튼으로 복사한 내용 — 사용자 브라우저에서 읽은 것이라 링크보다 우선
    const [clipUrl, text, imgs] = clip;
    pageText = text;
    const [t, more] = await downloadTiles(imgs, clipUrl, MAX_TILES);
    tiles = t;
    if (more) notes.push(`상세 이미지가 길어서 앞부분 ${MAX_TILES}조각만 읽었어요`);
    if (imgs.length && !tiles.length) notes.push("붙여넣은 상세페이지의 이미지는 사이트가 막아서 받지 못했어요");
  } else if (linkUrl) {
    const pg = await fetchPage(linkUrl);
    notes.push(...pg.notes);
    if (pg.ok) {
      pageText = pg.text;
      tiles = [...pg.images];
    }
  }
  // 직접 올린 캡처를 먼저 읽는다. 긴 전체 캡처도 들어오도록 조각 수를 넉넉히 둔다.
  const capTiles = [];
  for (const f of captures) capTiles.push(...(await tilesFromBlob(f)));
  const limit = capTiles.length ? MAX_CAPTURE_TILES : MAX_TILES;
  const all = [...capTiles, ...tiles];
  if (capTiles.length > limit) notes.push(`캡처가 아주 길어서 위에서부터 약 ${Math.round((limit / capTiles.length) * 100)}%까지만 읽었어요. 중요한 부분만 잘라서 올리면 끝까지 반영돼요.`);
  return [pageText, all.slice(0, limit), notes];
}

async function makeCopies(st) {
  const p2 = S.p2;
  if (p2.handoffRunning && p2.refReady) {
    st.write("레퍼런스 칸 구성을 다 읽을 때까지 기다리는 중…");
    await p2.refReady;
  }
  const material = p2.material;
  const usage = [...(p2.usage || [])];
  let refStruct = (p2.ref || {}).structure;
  let refText = (p2.ref || {}).reference_text || "";
  let refLayout = (p2.ref || {}).layout || null;
  if (p2.refUpload) {
    st.write("레퍼런스의 구성만 읽는 중…");
    const [rr, rm] = await E.referenceStructure(p2.refUpload, "");
    refStruct = rr.structure;
    refText = rr.reference_text;
    refLayout = rr.layout || null;
    usage.push(["레퍼런스 구조", rm]);
  }
  st.write(`소구점 ${material.appeals.length}개로 카피를 쓰고, 먼저 테스트할 소재를 고르는 중…`);
  const [copies, meta, dropped, extra] = await E.generateCopies(
    p2.brand, p2.product, material.facts, material.appeals, refStruct || {}, material.material_text, refText, (S.copyRef || {}).brief || "",
    (w) => st.write(`AI가 붐벼서 ${w}초 기다렸다가 다시 시도해요`),
    (note) => st.write(note),
    BETA ? copyTarget() : "",
  );
  usage.push(["카피 작성", meta]);
  if (meta.audit) usage.push(["AI 검수", meta.audit]);
  Object.assign(p2, { copies, dropped, usage, copyError: null, picks: extra.picks, refApplied: extra.refApplied, refUsed: Boolean(refStruct && Object.keys(refStruct).length), refSlots: (refStruct && refStruct.slots) || null, refShown: refStruct && Object.keys(refStruct).length ? refShownInfo(p2) : null, refLayout });
  saveCopyHistory();
  // 완성되면 광고 카피 탭으로 자동으로 내려간다 (키워드 분석처럼)
  if (BETA) setTimeout(() => { const t = $("cp-tabs"); if (t && !t.hidden) scrollTo({ top: t.getBoundingClientRect().top + scrollY - 88, behavior: "smooth" }); }, 150); // 상단 메뉴 바로 아래에 탭이 오게
}

/** "[브랜드] 제품명 | 쇼핑몰" 같은 페이지 제목에서 브랜드명·제품명을 고른다 */
const SHOP_NAMES = /^(올리브영|oliveyoung|네이버|naver|스마트스토어|쇼핑|쿠팡|coupang|무신사|musinsa|29cm|지그재그|에이블리|컬리|마켓컬리|11번가|g마켓|지마켓|옥션|ssg|ssg\.com|롯데온|하이마트|공식몰|공식 ?스토어|official ?store|브랜드스토어)$/i;
/** 쇼핑몰 이름만 있는 제목 (예: "위틀스토어", "OO몰", "OO 공식몰") */
const SHOPISH = /^\S*(스토어|몰|샵|마켓|store|shop|mall|market)$|^\S+\s?(공식몰|공식 스토어|스토어)$/i;
const BADGE_WORD = /^(브랜드\s?인증|공식\s?인증|인증|로켓배송|로켓직구|로켓프레시|로켓그로스|판매자로켓|무료배송|무료반품|오늘출발|당일발송|해외직구|정품|공식|단독|특가|best|new|hot)$/i;
const PROMO_TAG = /(\d|\+|할인|특가|단독|증정|세트|기획|한정|무료|쿠폰|sale|event|best|new|핫딜|오늘)/i;
/** 제품명 뒤에 붙은 옵션(", 60ml, 1개", "50g x 2개", "1+1", "(200ml)")을 뗀다. 다 떼면 남는 게 없을 때는 그대로 둔다 */
const OPT_UNIT = "(?:fl\\.?\\s?oz\\.?|ml|l|g|kg|mg|oz|매입|매|개입|개|입|팩|병|ea|장|정|포|캡슐|구|세트|박스|box|p|롤|켤레|족)";
const OPT_ONE = `(?:\\d+(?:\\.\\d+)?\\s*${OPT_UNIT}(?:\\s*[x×*]\\s*\\d+\\s*${OPT_UNIT}?)?|\\d+\\s*[x×*]\\s*\\d+\\s*${OPT_UNIT}?|\\d\\+\\d|단품|본품|대용량)`;
const OPT_TAIL = new RegExp(`[\\s,/]*(?:${OPT_ONE}|[(\\[]\\s*${OPT_ONE}(?:\\s*[,/+]?\\s*${OPT_ONE})*\\s*[)\\]])\\s*$`, "i");
function cleanProductName(name) {
  const orig = String(name || "").replace(/\s+/g, " ").trim();
  let t = orig;
  for (let i = 0; i < 6 && OPT_TAIL.test(t); i++) t = t.replace(OPT_TAIL, "");
  t = t.replace(/[\s,/]+$/, "").trim();
  return t.length >= 2 ? t : orig;
}

/** 도우미 캡처 결과에서 브랜드명·제품명: 페이지 제목이 쓸 만하면 제목, 쇼핑몰 이름뿐이면 페이지에 적힌 이름(도우미 1.6.4+) */
function namesFromCapture(h) {
  const title = String((h && h.title) || "").trim();
  const pn = (h && h.names) || {};
  const pBrand = String(pn.brand || "").trim();
  let pName = String(pn.name || "").trim();
  if (pBrand && pName.startsWith(pBrand + " ")) pName = pName.slice(pBrand.length).trim();
  let brand = "", product = "";
  if (title && !SHOPISH.test(title)) ({ brand, product } = namesFromTitle(title));
  if ((!brand || SHOPISH.test(brand) || BADGE_WORD.test(brand)) && pBrand && !SHOPISH.test(pBrand)) brand = pBrand;
  if (!product && pName) product = cleanProductName(pName);
  if (brand && product.startsWith(brand + " ")) product = product.slice(brand.length).trim();
  return { brand, product };
}

/** "[브랜드] 제품명 | 쇼핑몰" 같은 페이지 제목에서 브랜드명·제품명을 고른다 (쇼핑몰 이름·행사 꼬리표는 뺀다) */
function namesFromTitle(title) {
  // 브랜드 자사몰: "[행사명] 제품명 - 브랜드" 처럼 제목 끝이 몰(브랜드) 이름이고 그 이름이 제품명 안에도 있으면 그게 브랜드
  const segs = String(title || "").split(/\s[|–—-]\s|\s\|\s?/).map((x) => x.replace(/\s+/g, " ").trim()).filter(Boolean);
  if (segs.length >= 2) {
    const site = segs[segs.length - 1];
    const body = segs.slice(0, -1).sort((a, b) => b.length - a.length)[0];
    const at = body.indexOf(site);
    if (site.length >= 2 && site.length <= 15 && !SHOP_NAMES.test(site) && !SHOPISH.test(site) && at !== -1) {
      const after = body.slice(at + site.length).replace(/^[\s\]】)]+/, "");
      let product = after.replace(/[\[【][^\]】]*[\]】]/g, " ").replace(/\s+/g, " ").trim();
      if (product.length < 3) product = body.replace(site, " ").replace(/[\[【][^\]】]*[\]】]/g, " ").replace(/\s+/g, " ").trim();
      if (product.length >= 2) return { brand: site, product: cleanProductName(product) };
    }
  }
  const parts = String(title || "")
    .split(/\s[|:·–—-]\s|\s\|\s?|\s:\s?/)
    .map((x) => x.replace(/\s+/g, " ").trim())
    .filter((x) => x && !SHOP_NAMES.test(x) && !/^.{0,12}(공식몰|스토어|store)$/i.test(x));
  let t = parts.sort((a, b) => b.length - a.length)[0] || "";
  // 앞의 [1+1]·[단독] 같은 행사 꼬리표는 떼고, [브랜드]는 브랜드로
  let brand = "";
  for (;;) {
    const m = t.match(/^[\[【(]([^\]】)]{1,20})[\]】)]\s*(.*)$/);
    if (!m) break;
    if (PROMO_TAG.test(m[1])) t = m[2];
    else {
      brand = m[1].trim();
      t = m[2];
      break;
    }
  }
  // 쿠팡 '브랜드인증'·'로켓배송' 같은 쇼핑몰 배지 글자가 제목 앞에 붙으면 뗀다
  for (;;) {
    const m = t.trim().match(/^(\S+)\s+(.*)$/);
    if (!m || !BADGE_WORD.test(m[1])) break;
    t = m[2];
  }
  t = t.trim();
  if (brand) return { brand, product: cleanProductName(t.startsWith(brand) ? t.slice(brand.length).trim() : t) };
  const words = t.split(" ");
  if (words.length < 2) return { brand: t, product: "" };
  return { brand: words[0], product: cleanProductName(words.slice(1).join(" ")) };
}

/** 결과에 보여 줄 레퍼런스 이미지와 출처 */
function refShownInfo(p2) {
  const part = (S.copyRef && S.copyRef.image) || p2.refUpload;
  const img = part && part.image ? `data:${part.mime || "image/jpeg"};base64,${part.image}` : "";
  return { img, from: S.copyRef ? "레퍼런스 키워드에서 분석한 이미지" : "직접 올린 이미지" };
}

async function runCopy() {
  if (S.cp.running) return;
  let brand = $("cp-brand").value.trim();
  let product = $("cp-product").value.trim();
  const link = $("cp-link").value.trim();
  const manual = $("cp-manual").value;
  const useWeb = autoSearch() && $("cp-web").checked;
  const clip = parseClip(manual);
  const captures = [...S.cp.captures];
  cpWarn("");
  if (!(product && (brand || clip)) && !(link && copyMode() === "helper")) return cpWarn(link ? "브랜드명과 제품명을 입력해주세요." : "브랜드명·제품명을 적거나 상품 링크를 넣어 주세요.");
  if (!useWeb && copyMode() !== "helper" && !(link || captures.length || manual.trim())) {
    return cpWarn(autoSearch() ? "웹 검색을 끄면 자료가 필요해요. 상세페이지 링크나 캡처 이미지를 넣어주세요." : "상품 페이지 링크를 붙여넣거나 상세페이지 캡처를 올려주세요.");
  }
  S.cp.running = true;
  const p2 = S.p2;
  const manualText = clip ? "" : manual.trim();
  let refUpload = null;
  try {
    if (S.cp.refUpload && !S.copyRef) refUpload = await imageForAI(S.cp.refUpload);
  } catch {
    refUpload = null;
  }
  // 같은 상품으로 다시 누르면(기록에서 불러온 뒤 포함) 이미 읽은 상세페이지 자료로 카피만 다시 쓴다.
  // 쿠팡처럼 같은 페이지를 짧은 시간에 다시 열면 막는 곳이 있어서, 상세페이지를 다시 열지 않는다
  const matKey = link ? `link|${link}` : `${brand}|${product}`;
  if (p2.material && (p2.material.appeals || []).length && p2.matKey === matKey && !captures.length && !manual.trim()) {
    Object.assign(p2, { copies: null, copyError: null, refUpload, sample: false });
    p2.usage = (p2.usage || []).filter((u) => u[0] === "레퍼런스 구조");
    clearCopyOutputs();
    cpRefresh();
    const st = makeStatus($("cp-status"), "카피를 다시 쓰는 중…");
    st.write("이미 읽은 상세페이지 자료로 카피만 다시 써요. 상세페이지는 다시 열지 않아요. (자료부터 새로 읽으려면 '처음부터 다시'를 눌러 주세요)");
    renderMaterial();
    try {
      await makeCopies(st);
      st.update("카피 완성", "complete");
    } catch (e) {
      p2.copyError = friendlyError(e);
      st.update("카피를 쓰지 못했어요", "error");
      st.write(p2.copyError);
    } finally {
      renderMaterial();
      renderCopies();
      renderUsage();
      S.cp.running = false;
      cpRefresh();
    }
    return;
  }
  Object.assign(p2, { material: null, copies: null, copyError: null, web: null, webError: null, brand, product, refUpload, linkFailed: false, sample: false, matKey: null });
  p2.usage = (p2.usage || []).filter((u) => u[0] === "레퍼런스 구조");
  clearCopyOutputs();
  cpRefresh();
  const notes = [];
  let web = null;
  const st = makeStatus($("cp-status"), "자료를 모으는 중…");
  const onWait = (w) => st.write(`AI가 붐벼서 ${w}초 기다렸다가 다시 시도해요`);
  try {
    // 링크 읽기와 웹 검색을 동시에 진행한다
    // 캡처 도우미: 링크·캡처·텍스트를 따로 넣지 않았으면 상품 찾기와 캡처를 도우미에게 맡긴다
    let helperText = "";
    let caps = captures;
    let fetchLink = link;
    if (copyMode() === "helper" && !clip && !captures.length && !manual.trim()) {
      const key = link ? `link|${link}` : `${brand}|${product}|`;
      let h = S.cp.helperCache && S.cp.helperCache.key === key ? S.cp.helperCache.h : null;
      if (h) st.write("방금 캡처한 상세페이지를 다시 써요");
      else {
        st.update("캡처 도우미가 상품을 찾는 중…");
        h = await helperCapture({ brand, product, url: link }, st);
        S.cp.helperCache = { key, h };
      }
      // 링크만 넣었으면 캡처한 페이지 제목에서 브랜드명·제품명을 채운다
      if (!product || !brand) {
        const nm = namesFromCapture(h);
        if ((!brand || BADGE_WORD.test(brand)) && nm.brand) $("cp-brand").value = brand = nm.brand;
        if (!product && nm.product) $("cp-product").value = product = nm.product;
        if (!product || !brand) {
          // 제목이 쇼핑몰 이름뿐이면 상세페이지를 읽은 뒤 AI가 찾은 이름으로 채운다
          p2.namesFromMaterial = { brand: !brand, product: !product };
          if (!product) product = brand || "상세페이지 속 제품";
        }
        Object.assign(p2, { brand, product });
        if (!p2.namesFromMaterial) st.write(`상품 페이지에서 브랜드명·제품명을 채웠어요: ${brand} / ${product}`);
      }
      caps = await Promise.all(h.shots.map((u) => fetch(u).then((r) => r.blob())));
      helperText = h.text || "";
      fetchLink = "";
      notes.push(`캡처 도우미가 읽은 페이지: ${h.title || h.url}`);
      if (h.truncated) notes.push("상세페이지가 아주 길어서 위에서부터 일부만 캡처했어요");
      const strip = document.createElement("div");
      strip.className = "shots";
      for (const u of h.shots.slice(0, 10)) {
        const img = document.createElement("img");
        img.src = u;
        img.alt = "캡처한 상세페이지";
        strip.appendChild(img);
      }
      st.box.appendChild(strip);
      st.write(`상세페이지 캡처 ${h.shots.length}장 완료`);
    }
    if (fetchLink || clip || caps.length) st.write("상세페이지를 읽는 중…");
    const direct = collectDirect(fetchLink, clip, caps);
    let found = {};
    if (useWeb) {
      const texts = [];
      const sources = [];
      if (S.status.hasNaver) {
        st.write("네이버에서 상품 페이지·블로그·카페를 찾는 중…");
        try {
          const nv = await E.naverResearch(brand, product);
          if (nv.text) {
            texts.push(nv.text);
            sources.push(...nv.sources);
          }
          found = nv;
          st.write(`네이버 검색 완료 — 상품 페이지 ${nv.pages.length}곳 읽음, 후기·글 ${nv.sources.length}개`);
        } catch (e) {
          if (String(e.message).startsWith("AUTH")) throw e;
          notes.push("네이버 검색을 하지 못했어요: " + String(e.message).slice(0, 120));
        }
      }
      if (S.status.hasGoogleSearch) {
        st.write("구글 검색으로 공식몰·후기를 찾는 중…");
        try {
        const [gw, wmeta] = await E.webResearch(brand, product, link || (clip ? clip[0] : ""), onWait);
        p2.usage.push(["구글 검색", wmeta]);
        texts.push(gw.text);
        sources.push(...(gw.sources || []));
        if (link && (gw.url_failed || []).includes(link)) notes.push("구글도 링크 본문은 열지 못해서, 검색 결과로 자료를 채웠어요");
      } catch (e) {
        const m = String(e.message);
        if (m.includes("API_KEY_INVALID") || m.includes("API key not valid") || m.includes("NO_KEY") || m.startsWith("AUTH")) throw e;
        p2.webError = (e.lastError || m).slice(0, 300);
        notes.push("구글 검색을 하지 못했어요. Gemini 유료 등급에서만 쓸 수 있어요.");
        }
      }
      if (texts.length) {
        web = { text: texts.join("\n\n"), sources, url_failed: [] };
        st.write(`자료 조사 완료 — 참고한 글·사이트 ${sources.length}곳`);
      }
    }
    let [pageText, tiles, dnotes] = await direct;
    notes.push(...dnotes);
    if (helperText) pageText = (helperText + "\n\n" + pageText).trim();
    if (found.page_text) {
      // 검색으로 찾아 읽은 공식몰·브랜드몰 상품 페이지
      pageText = (pageText + "\n\n" + found.page_text).trim();
      tiles = [...tiles, ...(found.images || [])].slice(0, MAX_TILES);
      notes.push("검색으로 찾은 상품 페이지를 자동으로 읽었어요: " + found.pages.join(", "));
    }
    const webText = (web || {}).text || "";
    if (!pageText && !tiles.length && !manualText && !webText) {
      st.update("자료를 모으지 못했어요", "error");
      p2.linkFailed = true;
      for (const n of notes) st.write("ℹ️ " + n);
      if (link && !useWeb) {
        cpWarn("이 쇼핑몰은 링크로 페이지를 읽지 못하게 막아 두었어요. 상세페이지를 캡처해서 '상세페이지 캡처 올리기' 칸에 올려 주세요. 긴 전체 캡처 한 장이어도 돼요.");
        setCpTab("cap");
        const drop = $("cp-cap-drop");
        drop.classList.add("need");
        setTimeout(() => window.scrollTo({ top: drop.getBoundingClientRect().top + window.scrollY - 140, behavior: "smooth" }), 100);
      } else if (!useWeb) {
        cpWarn("넣어 주신 자료에서 글자를 읽지 못했어요. 다른 캡처나 상품 페이지 링크로 다시 시도해 주세요.");
      } else {
        cpWarn("자료를 찾지 못했어요. 브랜드명·제품명을 정확히 적었는지 확인하거나, 아래 '자료를 직접 더 넣고 싶을 때'에 캡처를 올려주세요.");
      }
      return;
    }
    st.write(`글자 ${(pageText.length + manualText.length + webText.length).toLocaleString("ko-KR")}자, 이미지 조각 ${tiles.length}개 — 제품 사실과 소구점을 정리하는 중…`);
    p2.tiles = tiles.slice(0, 8); // 디자인 시안에서 제품 사진을 찾을 때 쓴다
    const [material, meta] = await E.analyzeMaterial(brand, product, pageText, manualText, tiles, webText, onWait);
    p2.usage.push(["자료 정리·소구점", meta]);
    if (p2.namesFromMaterial) {
      const pi = material.product_info || {};
      const want = p2.namesFromMaterial;
      p2.namesFromMaterial = null;
      if (want.brand && pi.brand) $("cp-brand").value = p2.brand = pi.brand;
      if (want.product && pi.name) {
        const b = p2.brand;
        $("cp-product").value = p2.product = cleanProductName(b && pi.name.startsWith(b + " ") ? pi.name.slice(b.length).trim() : pi.name);
      }
      if (pi.brand || pi.name) st.write(`상세페이지에서 브랜드명·제품명을 채웠어요: ${p2.brand} / ${p2.product}`);
    }
    Object.assign(p2, { material, notes, web, matKey });
    renderMaterial();
    if (!material.appeals.length) {
      st.update("소구점을 뽑지 못했어요", "error");
    } else {
      st.update("소구점 정리 완료 — 카피를 쓰는 중…");
      try {
        await makeCopies(st);
        st.update("카피 완성", "complete");
      } catch (e) {
        if (String(e.message).startsWith("AUTH")) throw e;
        p2.copyError = friendlyError(e);
        st.update("소구점까지 완료 — 카피는 다시 시도해주세요", "error");
      }
    }
    renderMaterial();
    renderCopies();
    renderUsage();
  } catch (e) {
    st.update("문제가 생겼어요", "error");
    if (e.helper) $("cp-direct").open = true;
    cpWarn(e.helper ? e.message + "\n상품 페이지 링크나 상세페이지 캡처를 직접 넣어서 다시 해도 돼요." : friendlyError(e));
  } finally {
    S.cp.running = false;
    cpRefresh();
  }
}
$("cp-run").addEventListener("click", runCopy);

function renderMaterial() {
  const p2 = S.p2;
  const m = p2.material;
  const el = $("cp-material");
  if (!m) {
    el.innerHTML = "";
    return;
  }
  let h = '<div class="gap-48"></div><div class="lt-section"><h2>핵심 구매 인사이트</h2><span class="cap">모은 자료에 적힌 내용만 근거로 삼았어요</span></div>';
  for (const n of p2.notes || []) h += `<p class="small-note">ℹ️ ${esc(n)}</p>`;
  if (m.insight) h += `<div class="insight"><p class="insight-text">${esc(m.insight)}</p></div>`;
  if (m.chains && m.chains.length) {
    h += `<details class="exp"><summary>소비자가 사는 이유 ${m.chains.length}가지 보기 (상황 → 문제 → 욕구 → 해결 → 결과)</summary><div class="body"><ul>`;
    for (const c of m.chains) h += `<li>${esc(c)}</li>`;
    h += "</ul></div></details>";
  }
  const web = p2.web || {};
  if (web.text) {
    h += `<details class="exp"><summary>자동 조사로 모은 자료 보기 (참고한 글·사이트 ${(web.sources || []).length}곳)</summary><div class="body">`;
    h += '<p class="small-note">AI가 검색 결과를 정리한 내용이에요. 중요한 수치·성분은 출처 사이트에서 한 번 더 확인하세요.</p>';
    h += `<div class="pre">${esc(web.text)}</div><ul>`;
    for (const s2 of web.sources || []) h += `<li><a href="${esc(s2.uri)}" target="_blank" rel="noopener">${esc(s2.title || s2.uri)}</a></li>`;
    h += "</ul></div></details>";
  }
  h += `<details class="exp"><summary>제품 사실 ${m.facts.length}개 보기</summary><div class="body"><ul>`;
  for (const f of m.facts) {
    h += `<li>${esc(f.fact)}<br><span class="small-note">${f.verified ? "✓ 인용 확인" : "⚠ 인용 미확인"} · ${esc(f.source || "출처 미확인")} · “${esc(f.quote)}”</span></li>`;
  }
  h += "</ul></div></details>";
  if (m.gaps.length) h += `<p class="small-note">자료에 없어서 카피에 못 쓰는 정보: ${esc(m.gaps.join(" · "))}</p>`;
  // 카피가 먼저 보이도록 소구점 상세는 접어 둔다 (카드마다 소구점 이름이 있어 정보는 빠지지 않는다)
  if (!m.appeals.length) h += '<div class="alert warn">소구점을 뽑지 못했어요. 자료를 더 넣고 다시 시도해주세요.</div>';
  else h += `<details class="exp"><summary>광고 소구점 ${m.appeals.length}개 자세히 보기 (구매 이유 · 소비자 욕구 · 근거)</summary><div class="body">`;
  h += '<ol class="appeals">';
  for (const a of m.appeals) {
    h += `<li><div class="ap-head"><b>${esc(a.name)}</b>${a.type ? `<span class="pill hook">${esc(a.type)}</span>` : ""}<span class="pill ${a.status === "확인됨" ? "ok" : "warn"}">${esc(a.status)}</span></div>`;
    h += `<p class="ap-why">${esc(a.buying_reason)}</p>`;
    if (a.desire || a.angle) h += `<p class="small-note">${a.desire ? `소비자 욕구: ${esc(a.desire)}` : ""}${a.desire && a.angle ? " · " : ""}${a.angle ? `광고 각도: ${esc(a.angle)}` : ""}</p>`;
    h += `<p class="small-note">근거: “${esc(a.quote)}” (${esc(a.source || "출처 미확인")})</p>`;
    for (const r of a.reasons) h += `<div class="warn-line">⚠ ${esc(r)}</div>`;
    h += "</li>";
  }
  h += "</ol>";
  if (m.appeals.length) h += "</div></details>";
  el.innerHTML = h;
  if (p2.copyError && m.appeals.length) {
    const err = document.createElement("div");
    err.className = "alert error";
    err.textContent = "카피를 쓰지 못했어요: " + p2.copyError;
    const btn = document.createElement("button");
    btn.className = "btn-primary";
    btn.style.marginTop = "16px";
    btn.textContent = "카피만 다시 만들기 →";
    btn.onclick = async () => {
      btn.disabled = true;
      const st = makeStatus($("cp-status"), "카피를 쓰는 중…");
      try {
        await makeCopies(st);
        st.update("카피 완성", "complete");
      } catch (e) {
        p2.copyError = friendlyError(e);
        st.update("카피를 쓰지 못했어요", "error");
      }
      renderMaterial();
      renderCopies();
      renderUsage();
      cpRefresh();
    };
    el.append(err, btn);
  }
}

/** 카피 카드 한 장 (최종 카피·대안 공용) */
/** 레퍼런스가 줄마다 굵기·색을 다르게 썼으면 미리보기도 줄마다 그렇게 보여 준다 */
function slotLinesHtml(x) {
  const L = S.p2 && S.p2.refLayout;
  const ls = L && Number.isInteger(x.ri) && L.slots && L.slots[x.ri] && L.slots[x.ri].line_styles;
  const lines = String(x.text || "").split("\n");
  if (!ls || ls.length < 2) return esc(x.text);
  return lines
    .map((t, i) => {
      const st = ls[Math.min(i, ls.length - 1)] || {};
      const color = st.color && st.color.toUpperCase() !== "#FFFFFF" ? `color:${st.color};` : "";
      return `<span class="ad-line" style="font-weight:${st.weight || 700};${color}">${esc(t)}</span>`;
    })
    .join("");
}

/** 레퍼런스에는 있는데 카피에서 비어 있는 혜택 배지 칸을 제자리에 끼워 넣는다 (미리보기 전용) */
function withPromoPlaceholders(slots) {
  const ref = S.p2 && S.p2.refSlots;
  if (!Array.isArray(ref) || !slots.every((x) => Number.isInteger(x.ri))) return slots;
  const used = new Set(slots.map((x) => x.ri));
  const ph = ref.map((r, ri) => (r && r.role === "혜택 배지" && !used.has(ri) ? { role: "혜택 배지", ph: true, ri } : null)).filter(Boolean);
  if (!ph.length) return slots;
  return [...slots, ...ph].sort((a, b) => a.ri - b.ri);
}

function copyCard(c, { pick = null, alt = false } = {}) {
  const card = document.createElement("div");
  card.className = "ad-copy" + (alt ? " alt" : "") + (pick ? " picked" : "");
  let h = '<div class="ad-meta">';
  if (pick) h += '<span class="pill first">먼저 테스트</span>';
  h += `<span class="pill hook">${esc(c.hook)}</span><span class="pill ${c.status === "확인됨" ? "ok" : "warn"}">${esc(c.status)}</span></div>`;
  h += '<div class="ad-preview">';
  if (c.slots && c.slots.length) {
    // 레퍼런스 칸 구성 그대로 위에서부터 그린다 (붙어 있는 라벨은 한 줄에)
    const shown = withPromoPlaceholders(c.slots);
    let i = 0;
    while (i < shown.length) {
      const x = shown[i];
      if (x.ph) {
        // 자료에 할인 정보가 없어 비운 혜택 배지 칸: 자리만 회색으로 (이어진 칸은 하나로)
        let n = 0;
        while (i < shown.length && shown[i].ph) { n++; i++; }
        h += `<div><span class="ad-ph" title="상세페이지에 할인·행사 정보가 없어 비워 둔 칸이에요. 디자인할 때 직접 넣어 주세요.">할인·행사 정보 자리${n > 1 ? ` (${n}칸)` : ""}</span></div>`;
        continue;
      }
      if (x.role === "라벨") {
        let row = "";
        while (i < shown.length && shown[i].role === "라벨" && !shown[i].ph) row += `<span class="ad-label">${esc(shown[i++].text)}</span>`;
        h += `<div class="ad-labels">${row}</div>`;
        continue;
      }
      const cls = { 소제목: "ad-eyebrow", "메인 타이틀": "ad-title", "서브 카피": "ad-sub", CTA: "ad-cta", 말풍선: "ad-bubble", "혜택 배지": "ad-promo", "수치 배지": "ad-promo ad-stat", 기타: "ad-etc" }[x.role] || "ad-etc";
      h += x.role === "CTA" ? `<div><span class="ad-cta">${esc(x.text)} →</span></div>` : `<div class="${cls}">${slotLinesHtml(x)}</div>`;
      i++;
    }
    h += "</div>";
  } else {
    if (c.label || c.promo) h += `<div class="ad-labels">${c.promo ? `<span class="ad-promo">${esc(c.promo)}</span>` : ""}${c.label ? `<span class="ad-label">${esc(c.label)}</span>` : ""}</div>`;
    h += `<div class="ad-title">${esc(c.main_title)}</div><div class="ad-sub">${esc(c.sub_copy)}</div><span class="ad-cta">${esc(c.cta)} →</span></div>`;
  }
  const li = (c.lenInfo || []).filter((x) => x.target != null);
  if (li.length) {
    const off = li.filter((x) => !x.ok).length;
    h += `<div class="len-row" title="공백을 뺀 글자 수예요. 레퍼런스 칸과 비슷할수록 디자인에 그대로 들어가요."><span class="len-k">글자 수 ${off ? `<b class="len-off">${off}칸 차이 있음</b>` : "레퍼런스와 비슷해요"}</span>${li
      .map((x) => `<span class="len-chip${x.ok ? "" : " off"}">${esc(x.role)} ${x.len}<small>/${x.target}자</small></span>`)
      .join("")}</div>`;
  }
  if (pick && pick.reason) h += `<p class="pick-why"><b>먼저 테스트하는 이유</b> ${esc(pick.reason)}</p>`;
  h += `<p class="small-note">근거: “${esc(c.evidence)}”</p>`;
  for (const r of c.reasons || []) h += `<div class="warn-line">⚠ ${esc(r)}</div>`;
  card.innerHTML = h;
  const tools = document.createElement("div");
  tools.className = "ad-tools";
  const cp = document.createElement("button");
  cp.type = "button";
  cp.className = "btn-ghost sm";
  cp.textContent = "복사";
  cp.onclick = () => copyText(E.formatCopy(c));
  tools.appendChild(cp);
  if (LAB && QS.has("studio")) {
    // 디자인 시안 만들기: 지금은 숨김 (다음에 다시). ?beta=1&studio=1 에서만 보인다
    const ds = document.createElement("button");
    ds.type = "button";
    ds.className = "btn-ghost sm design-btn";
    ds.textContent = "🎨 디자인 시안 만들기";
    ds.onclick = async () => {
      const D = await import("./design.js");
      const p2 = S.p2;
      D.openStudio({ copy: c, layout: p2.refLayout || null, brand: p2.brand, product: p2.product, tiles: p2.tiles || [] });
    };
    tools.appendChild(ds);
  }
  card.appendChild(tools);
  return card;
}

// 참고한 레퍼런스 이미지: 눌러서 크게/작게
$("cp-copies").addEventListener("click", (e) => {
  const t = e.target.closest(".ref-thumb");
  if (!t) return;
  const big = t.classList.toggle("big");
  t.setAttribute("aria-label", big ? "레퍼런스 이미지 작게 보기" : "참고한 레퍼런스 이미지 크게 보기");
});

function renderCopies() {
  const p2 = S.p2;
  const copies = p2.copies;
  const el = $("cp-copies");
  el.innerHTML = "";
  if (!copies) return;
  const picks = p2.picks || [];
  const nWarn = copies.filter((c) => c.status !== "확인됨").length;
  let h = `<div class="gap-48"></div><div class="lt-section"><h2>광고 카피</h2><span class="cap">소구점마다 1개 · 검증 필요 ${nWarn}개</span></div>`;
  if (p2.refUsed) {
    const rs = p2.refShown || {};
    h += `<div class="ref-used${rs.img ? " has-img" : ""}">`;
    if (rs.img) h += `<button class="ref-thumb" type="button" aria-label="참고한 레퍼런스 이미지 크게 보기"><img src="${rs.img}" alt="참고한 레퍼런스 이미지"></button>`;
    h += `<div class="ref-body"><b>참고한 레퍼런스</b>${rs.from ? `<span class="ref-from">${esc(rs.from)}</span>` : ""}<p>${esc(p2.refApplied || "레퍼런스의 구성·강조 방식을 반영했어요")}</p>`;
    if (p2.refSlots && p2.refSlots.length) h += `<div class="ref-slots">칸 구성: ${p2.refSlots.map((x) => `<span>${esc(x.role)} ${x.chars}자</span>`).join(" → ")}</div>`;
    h += "</div></div>";
  }
  if (picks.length) {
    h += '<div class="picks"><b>먼저 테스트할 2개</b><ol>';
    for (const pk of picks) h += `<li><b>${esc(pk.appeal)}</b> — ${esc(pk.reason)}</li>`;
    h += "</ol></div>";
  }
  if (p2.dropped) h += `<p class="small-note">레퍼런스 문구와 너무 비슷해서 ${p2.dropped}개는 자동으로 뺐어요.</p>`;
  h += '<p class="small-note">\'검증 필요\' 카피는 이유를 확인한 뒤 쓰세요. 이 표시는 걸러내는 보조 장치이니 최종 확인은 사람이 해주세요.</p>';
  el.innerHTML = h;
  // 먼저 테스트할 카피를 맨 앞에 (고른 순서대로), 나머지는 원래 순서
  const pickRank = (c) => {
    const k = picks.findIndex((p) => p.appeal === c.appeal);
    return k < 0 ? picks.length : k;
  };
  const ordered = copies.map((c, i) => [c, i]).sort((a, b) => pickRank(a[0]) - pickRank(b[0]) || a[1] - b[1]).map((x) => x[0]);
  ordered.forEach((c, i) => {
    const sec = document.createElement("section");
    sec.className = "ad-block";
    const head = document.createElement("div");
    head.className = "angle-heading";
    head.textContent = `${i + 1}. ${c.appeal}`;
    sec.appendChild(head);
    const pick = picks.find((p) => p.appeal === c.appeal) || null;
    const main = copyCard(c, { pick });
    if (BETA) {
      // 제목(소구점)을 카드 안 왼쪽 위로: 굵은 제목 + 회색 소구 방식, 오른쪽 위에 ★ 먼저 테스트
      const meta = main.querySelector(".ad-meta");
      if (meta) {
        const t = document.createElement("b");
        t.className = "ad-title";
        t.textContent = c.appeal;
        meta.prepend(t);
        head.hidden = true;
        // 도움말은 오른쪽 위 한 곳에만: 먼저 테스트면 그 옆 ⓘ(이유+근거), 아니면 같은 자리에 ⓘ만(근거)
        let first = meta.querySelector(".pill.first");
        const why = main.querySelector(".pick-why");
        const reason = why ? why.textContent.replace(/^먼저 테스트하는 이유\s*/, "").trim() : "";
        if (why) why.remove();
        const lines = [];
        if (first && reason) lines.push(`먼저 테스트하는 이유: ${reason}`);
        if (c.evidence) lines.push(`근거: “${c.evidence}”`);
        // 검증 필요 표시는 겉에서 빼고, 확인할 점만 도움말 맨 아래에 (수치·할인·1위 같은 걸 지어냈을 때)
        for (const r of (c.reasons || []).slice(0, 2)) lines.push(`확인 필요: ${r.replace(/^AI 검수:\s*/, "")}`);
        if (lines.length) {
          if (!first) {
            first = document.createElement("span");
            first.className = "pill first only-help";
            first.setAttribute("aria-label", "이 카피 도움말");
            meta.appendChild(first);
          }
          const tip = document.createElement("span");
          tip.className = "pick-tip";
          tip.setAttribute("role", "tooltip");
          tip.id = `pick-tip-${i}`;
          for (const [k, l] of lines.entries()) {
            if (k) tip.appendChild(document.createElement("br"));
            tip.appendChild(document.createTextNode(l));
          }
          first.classList.add("has-tip");
          first.tabIndex = 0;
          first.setAttribute("aria-describedby", tip.id);
          first.appendChild(tip);
        }
      }
    }
    sec.appendChild(main);
    // 새 화면에서는 대안 카피를 보여 주지 않는다 (품질이 낮아서). 최종 카피가 걸러질 때 대신 채우는 데만 쓴다
    if (!BETA && c.alts && c.alts.length) {
      const d = document.createElement("details");
      d.className = "exp";
      d.innerHTML = `<summary>다른 버전 ${c.alts.length}개 보기 (후킹 방식이 달라요)</summary>`;
      const body = document.createElement("div");
      body.className = "body alts";
      c.alts.forEach((x, j) => {
        const card = copyCard(x, { alt: true });
        const sw = document.createElement("button");
        sw.type = "button";
        sw.className = "btn-ghost sm";
        sw.textContent = "이걸로 바꾸기";
        sw.onclick = () => {
          // 대안을 최종으로 올리고, 원래 최종은 대안으로 내린다
          const { alts, ...main } = c;
          const next = { ...x, alts: alts.map((y, k) => (k === j ? main : y)) };
          copies[i] = next;
          renderCopies();
          toast("이 버전으로 바꿨어요");
        };
        card.querySelector(".ad-tools").appendChild(sw);
        body.appendChild(card);
      });
      d.appendChild(body);
      sec.appendChild(d);
    }
    el.appendChild(sec);
  });
  const gap = document.createElement("div");
  gap.className = "gap-16";
  const dl = document.createElement("button");
  dl.className = "btn-ghost cp-csv";
  dl.textContent = "엑셀(CSV)로 받기 — 대안 포함";
  dl.onclick = () => {
    const blob = new Blob([E.copiesToCsv(copies, picks)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "광고_카피.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  el.append(gap, dl);
  // 레퍼런스 이미지를 옆에 붙여 두고 스크롤해도 따라오게 (카피와 위치를 비교하며 볼 수 있게, 넓은 화면에서만)
  const rs = p2.refUsed ? p2.refShown || {} : {};
  if (rs.img) {
    const split = document.createElement("div");
    split.className = "cp-split";
    const main = document.createElement("div");
    main.className = "cp-main";
    while (el.firstChild) main.appendChild(el.firstChild);
    const aside = document.createElement("aside");
    aside.className = "cp-aside";
    aside.setAttribute("aria-label", "참고한 레퍼런스");
    aside.innerHTML =
      `<div class="cp-aside-in"><b>참고한 레퍼런스</b><img src="${rs.img}" alt="참고한 레퍼런스 이미지">` +
      (p2.refSlots && p2.refSlots.length
        ? BETA
          ? `<details class="cp-aside-fold"><summary>칸 구성 ${p2.refSlots.length}개</summary><ol class="cp-aside-slots">${p2.refSlots.map((x) => `<li>${esc(x.role)} <small>${x.chars}자${x.lines > 1 ? ` · ${x.lines}줄` : ""}</small></li>`).join("")}</ol></details>` // 접어 두고, 펼치면 원래 목록
          : `<ol class="cp-aside-slots">${p2.refSlots.map((x) => `<li>${esc(x.role)} <small>${x.chars}자${x.lines > 1 ? ` · ${x.lines}줄` : ""}</small></li>`).join("")}</ol>`
        : "") +
      "</div>";
    aside.querySelector("img").addEventListener("click", () => aside.classList.toggle("big")); // 작은 화면: 누르면 크게/작게
    split.append(main, aside);
    el.appendChild(split);
    // 카피 결과가 화면에 보일 때만 띄운다
    if (S.refObs) S.refObs.disconnect();
    S.refObs = new IntersectionObserver((es) => aside.classList.toggle("on", es[0].isIntersecting), { rootMargin: "-80px 0px -40% 0px" });
    S.refObs.observe(main);
  }
}

function renderUsage() {
  const usage = S.p2.usage || [];
  const el = $("cp-usage");
  if (!usage.length) {
    el.innerHTML = "";
    return;
  }
  let h = '<div class="gap-24"></div><details class="exp"><summary>사용한 AI와 시간</summary><div class="body"><ul>';
  for (const [label, m] of usage) {
    const skipped = (m.tries || []).map(([mm, k]) => `${mm}(${k})`).join(", ");
    h += `<li>${esc(label)}: <b>${esc(m.model)}</b> · ${m.seconds ?? "?"}초 · 토큰 ${m.prompt_tokens ?? "?"}→${m.output_tokens ?? "?"}${skipped ? ` · 건너뜀: ${esc(skipped)}` : ""}</li>`;
  }
  el.innerHTML = h + "</ul></div></details>";
}

// ================================================================ 팀 공유 기록 (7일) ====
const HIST = { keyword: { items: null, el: "kw-history-list", shown: 5 }, copy: { items: null, el: "cp-history-list", shown: 5 } };
const HIST_STEP = 5; // 베타: 기록은 5개씩 보여 주고 나머지는 '더보기'
let openHistId = ""; // 지금 열어 본 기록 (목록에서 표시)

/** 이미지 조각(base64)이나 data URL을 기록용 작은 썸네일(JPEG data URL)로 */
async function smallThumb(src, side = 180) {
  try {
    if (!src) return "";
    const url = typeof src === "string" ? src : `data:${src.mime || "image/jpeg"};base64,${src.image}`;
    const bmp = await createImageBitmap(await (await fetch(url)).blob());
    const k = Math.min(1, side / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * k);
    c.height = Math.round(bmp.height * k);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.7);
  } catch {
    return "";
  }
}

async function postHistory(body) {
  try {
    const r = await apiJson("/api/history", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (r.ok && r.data && r.data.id) return r.data.id;
  } catch {
    /* 기록 저장이 실패해도 결과 보기는 그대로 */
  }
  return null;
}

async function saveKwHistory(data) {
  const ref = data._ref || {};
  const thumb = await smallThumb(ref.image);
  const { _ref, ...result } = data;
  const id = await postHistory({
    kind: "keyword",
    title: data.summary || ref.product || "레퍼런스 분석",
    sub: [ref.product, ref.brief].filter(Boolean).join(" · ").slice(0, 120) || (ref.image ? "이미지 분석" : "글로 분석"),
    thumb,
    data: { result, ref },
  });
  if (id) data._historyId = id;
  loadHistory("keyword");
}

async function saveCopyHistory() {
  const p2 = S.p2;
  if (!p2 || p2.sample || !p2.copies || !p2.copies.length) return;
  const refPart = (S.copyRef && S.copyRef.image) || p2.refUpload || null;
  const thumb = await smallThumb(refPart || (p2.tiles && p2.tiles[0]));
  const refShown = p2.refShown ? { from: p2.refShown.from, img: await smallThumb(p2.refShown.img, 420) } : null;
  const keep = ["brand", "product", "material", "copies", "picks", "dropped", "notes", "refApplied", "refUsed", "refSlots", "refLayout", "link"];
  const data = {};
  for (const k of keep) if (p2[k] !== undefined) data[k] = p2[k];
  data.refShown = refShown;
  // 입력했던 내용도 남겨서, 기록을 열면 위쪽 입력칸까지 그대로 채운다
  data.input = {
    brand: $("cp-brand").value.trim(),
    product: $("cp-product").value.trim(),
    link: $("cp-link").value.trim(),
    brief: (S.copyRef && S.copyRef.brief) || "",
    refImage: refPart ? await smallThumb(refPart, 900) : "",
    refName: S.cp.refUpload && S.cp.refUpload.name ? S.cp.refUpload.name : "",
  };
  const id = await postHistory({
    id: p2.historyId,
    kind: "copy",
    title: [p2.brand, p2.product].filter(Boolean).join(" ") || "카피 기획",
    sub: `카피 ${p2.copies.length}세트` + (p2.refUsed ? " · 레퍼런스 구조 반영" : ""),
    thumb,
    data,
  });
  if (id) p2.historyId = id;
  loadHistory("copy");
}

function timeAgo(t) {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return "방금";
  if (m < 60) return `${m}분 전`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}시간 전`;
  return `${Math.round(h / 24)}일 전`;
}

async function loadHistory(kind) {
  const H = HIST[kind];
  const el = $(H.el);
  if (!el) return;
  const qEl = $(kind === "keyword" ? "kw-history-q" : "cp-history-q");
  const q = qEl ? qEl.value.trim() : "";
  const r = await apiJson(`/api/history?kind=${kind}` + (q ? `&q=${encodeURIComponent(q)}` : "")).catch(() => null);
  if (qEl && qEl.value.trim() !== q) return; // 그사이 검색어가 바뀌었으면 새 결과를 기다린다
  if (!r || !r.ok) {
    el.innerHTML = `<p class="lt-empty">${r && r.status === 501 ? "기록 저장소가 아직 연결되지 않았어요." : "기록을 불러오지 못했어요. 잠시 뒤 새로고침해 주세요."}</p>`;
    return;
  }
  H.items = r.data.items || [];
  if (BETA) {
    // 구역 제목 옆에 기록 개수 (검색 중이면 찾은 개수)
    const h2 = $(kind === "keyword" ? "kw-history" : "cp-history")?.nextElementSibling?.querySelector("h2");
    if (h2) {
      let c = h2.querySelector(".sec-count");
      if (!c) (c = document.createElement("b")), (c.className = "sec-count"), h2.appendChild(c);
      c.textContent = String(H.items.length);
    }
  }
  if (!H.items.length && q) {
    el.innerHTML = `<p class="lt-empty">‘${esc(q)}’에 맞는 기록이 없어요. 브랜드명이나 제품명의 한 단어만 넣어 보세요.</p>`;
    return;
  }
  if (!H.items.length) {
    el.innerHTML = `<p class="lt-empty">아직 기록이 없어요. ${kind === "keyword" ? "레퍼런스를 분석하면" : "카피를 만들면"} 여기에 쌓이고, 팀원 모두 7일 동안 볼 수 있어요.</p>`;
    return;
  }
  const list = BETA ? H.items.slice(0, H.shown) : H.items;
  el.innerHTML = list
    .map(
      (it) => `<div class="hist-item${it.id === openHistId ? " active" : ""}" data-id="${esc(it.id)}">
        <button type="button" class="hist-open" data-hist-open="${esc(it.id)}" data-kind="${kind}">
          ${it.thumb ? `<img src="${esc(it.thumb)}" alt="">` : `<span class="hist-noimg">${kind === "keyword" ? "Aa" : "✎"}</span>`}
          <span class="hist-txt"><b>${esc(it.title || "")}</b><span>${esc(it.sub || "")}</span></span>
          <span class="hist-time">${timeAgo(it.updated)}</span>
        </button>
        <button type="button" class="hist-del" data-hist-del="${esc(it.id)}" data-kind="${kind}" aria-label="이 기록 지우기">지우기</button>
      </div>`,
    )
    .join("");
  const rest = H.items.length - list.length;
  if (rest > 0) el.insertAdjacentHTML("beforeend", `<button type="button" class="hist-more" data-hist-more="${kind}">더보기 (${rest}개 더)</button>`);
}

// 기록 검색: 입력을 멈추면 0.3초 뒤에 찾는다
for (const [id, kind] of [["kw-history-q", "keyword"], ["cp-history-q", "copy"]]) {
  let t = null;
  if (!$(id)) continue; // 화면(HTML)이 예전 것으로 남아 있어도 나머지는 동작하게
  $(id).addEventListener("input", () => {
    clearTimeout(t);
    HIST[kind].shown = HIST_STEP;
    t = setTimeout(() => loadHistory(kind), 300);
  });
}

document.addEventListener("click", async (e) => {
  const more = e.target.closest("[data-hist-more]");
  if (more) {
    HIST[more.dataset.histMore].shown += HIST_STEP;
    return loadHistory(more.dataset.histMore);
  }
  const back = e.target.closest("[data-hist-back]");
  if (back) return $(back.dataset.histBack).scrollIntoView({ behavior: "smooth", block: "start" });
  const del = e.target.closest("[data-hist-del]");
  if (del) {
    // 한 번 더 눌러야 지워진다 (실수 방지)
    if (!del.classList.contains("confirm")) {
      del.classList.add("confirm");
      del.textContent = "정말 지울까요?";
      setTimeout(() => {
        if (del.isConnected) {
          del.classList.remove("confirm");
          del.textContent = "지우기";
        }
      }, 4000);
      return;
    }
    await apiJson(`/api/history?id=${encodeURIComponent(del.dataset.histDel)}`, { method: "DELETE" }).catch(() => null);
    toast("기록을 지웠어요");
    return loadHistory(del.dataset.kind);
  }
  const open = e.target.closest("[data-hist-open]");
  if (!open) return;
  const r = await apiJson(`/api/history?id=${encodeURIComponent(open.dataset.histOpen)}`).catch(() => null);
  if (!r || !r.ok) return toast(r && r.data && r.data.message ? r.data.message : "기록을 불러오지 못했어요");
  let data;
  try {
    data = JSON.parse(r.data.data || "{}");
  } catch {
    return toast("기록이 깨져서 열 수 없어요");
  }
  openHistId = r.data.id || open.dataset.histOpen;
  for (const it of document.querySelectorAll(".hist-item")) it.classList.toggle("active", it.dataset.id === openHistId);
  if (open.dataset.kind === "keyword") restoreKw(data, r.data);
  else restoreCopy(data, r.data);
});

/** data URL을 파일로 (기록에서 불러온 이미지를 입력칸에 다시 넣을 때) */
async function dataUrlToFile(url, name) {
  try {
    const b = await (await fetch(url)).blob();
    return new File([b], name || "기록 이미지.jpg", { type: b.type || "image/jpeg" });
  } catch {
    return null;
  }
}

async function restoreKw(data, row) {
  const result = data.result || {};
  const ref = data.ref || {};
  result._ref = ref;
  result._historyId = row.id;
  // 위쪽 입력칸도 그때 넣은 대로 채운다
  const mode = ref.image ? "image" : "text";
  S.kw.mode = mode;
  for (const r of document.querySelectorAll('input[name="kw-mode"]')) r.checked = r.value === mode;
  if (mode === "image") {
    const f = await dataUrlToFile(`data:${ref.image.mime || "image/jpeg"};base64,${ref.image.image}`, "기록에서 불러온 레퍼런스.jpg");
    setKwFile(f);
    $("kw-img-product").value = ref.product || "";
    $("kw-img-extra").value = ref.brief || "";
    if (ref.product || ref.brief) $("kw-more").open = true;
  } else {
    setKwFile(null);
    $("kw-txt-product").value = ref.product || "";
    $("kw-txt-brief").value = ref.brief || "";
  }
  $("kw-link").value = ref.link || "";
  kwRefresh();
  S.kw.result = result;
  renderKwResult();
  toast(`${timeAgo(row.updated)} 기록을 불러왔어요`);
  $("kw-result").scrollIntoView({ behavior: "smooth" });
}

async function restoreCopy(data, row) {
  if (S.cp.running) return toast("카피를 만드는 중이에요. 끝난 뒤에 열어 주세요.");
  S.copyRef = null;
  const input = data.input || {};
  const { input: _drop, ...rest } = data;
  S.p2 = { handoffDone: true, fromHistory: true, historyId: row.id, usage: [], notes: [], dropped: 0, ...rest };
  $("cp-brand").value = input.brand ?? data.brand ?? "";
  $("cp-product").value = input.product ?? data.product ?? "";
  $("cp-link").value = input.link || "";
  // 다시 누르면 상세페이지를 다시 열지 않고 저장된 자료로 카피만 다시 쓰게
  if (S.p2.material) S.p2.matKey = input.link ? `link|${input.link}` : `${$("cp-brand").value.trim()}|${$("cp-product").value.trim()}`;
  // 참고했던 광고 이미지도 다시 넣는다
  const refFile = input.refImage ? await dataUrlToFile(input.refImage, input.refName || "기록에서 불러온 레퍼런스.jpg") : null;
  S.cp.helperCache = null;
  setRefUpload(refFile);
  clearCopyOutputs();
  const n = document.createElement("div");
  n.className = "alert info sample-note";
  const ago = timeAgo(row.updated);
  n.textContent = `${ago === "방금" ? "방금" : ago + "에"} 만든 기록을 불러왔어요. 이 결과는 팀원 모두 볼 수 있어요.`;
  if (BETA) {
    // 기록 보기 중임을 분명히: 제목 + 목록으로 돌아가기 + 새로 만들기
    n.className = "alert info sample-note hist-view";
    n.innerHTML = `<b>기록 보기 · ${esc(row.title || $("cp-brand").value)}</b><span>${esc(ago === "방금" ? "방금" : ago + "에")} 만든 카피예요.</span><span class="hist-view-act"><button type="button" class="btn-ghost sm-btn" data-hist-back="cp-history">← 기록 목록으로</button><button type="button" class="btn-link inline" id="hist-new">새로 만들기</button></span>`;
    n.querySelector("#hist-new").addEventListener("click", () => {
      openHistId = "";
      resetCopy();
      loadHistory("copy");
    });
  }
  $("cp-status").appendChild(n);
  renderMaterial();
  renderCopies();
  cpRefresh();
  goView("#copy", $("cp-status"));
}

function resetCopy() {
  S.p2 = { handoffDone: true };
  S.copyRef = null;
  S.cp.refUpload = null;
  S.cp.captures = [];
  S.cp.helperCache = null;
  for (const id of ["cp-brand", "cp-product", "cp-link", "cp-manual"]) $(id).value = "";
  setRefUpload(null);
  renderCaptures();
  clearCopyOutputs();
  cpRefresh();
  window.scrollTo({ top: 0, behavior: "smooth" });
}
$("cp-reset").addEventListener("click", resetCopy);

// ============================================================ 예시 결과 ====
function sampleNote(text, onTry) {
  const box = document.createElement("div");
  box.className = "alert info sample-note";
  const t = document.createElement("span");
  t.textContent = text;
  const b = document.createElement("button");
  b.type = "button";
  b.className = "btn-ghost";
  b.textContent = "직접 해보기 →";
  b.onclick = onTry;
  box.append(t, b);
  return box;
}

function goView(hash, el) {
  if (location.hash !== hash) location.hash = hash;
  else route();
  // 위에 고정된 머리글에 가리지 않게 96px 위에서 멈춘다
  setTimeout(() => window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 96, behavior: "smooth" }), 150);
}

function loadKwSample() {
  if (S.kw.running) return;
  S.kw.result = { ...structuredClone(SAMPLE_KW), _sample: true };
  renderKwResult();
  goView("#keyword", $("kw-result"));
}

function loadCopySample() {
  if (S.cp.running) return;
  S.p2 = {
    handoffDone: true, sample: true, ...SAMPLE_COPY_INFO,
    material: structuredClone(SAMPLE_MATERIAL), copies: structuredClone(SAMPLE_COPIES), picks: structuredClone(SAMPLE_PICKS), dropped: 0, notes: [], usage: [],
  };
  clearCopyOutputs();
  $("cp-status").appendChild(
    sampleNote(`예시 결과예요. 가상의 브랜드 '${SAMPLE_COPY_INFO.brand}'의 '${SAMPLE_COPY_INFO.product}'로 만들면 이렇게 나와요.`, () => {
      resetCopy();
      setTimeout(() => $("cp-brand").focus(), 300);
    }),
  );
  renderMaterial();
  renderCopies();
  cpRefresh();
  goView("#copy", $("cp-status"));
}

document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-demo]");
  if (!b) return;
  if (BETA && typeof startTour === "function") {
    // 첫 화면에서 '예시 결과 보기': 그 화면으로 가서 사용법을 먼저 짚어 주고, 끝나면 아래에 예시 결과를 보여 준다
    const kind = b.dataset.demo === "kw" ? "keyword" : "copy";
    if (location.hash !== "#" + kind) location.hash = "#" + kind;
    else route();
    setTimeout(() => {
      window.scrollTo({ top: 0 });
      TOUR.onDone = kind === "keyword" ? loadKwSample : loadCopySample;
      TOUR.demo = true;
      startTour(kind);
    }, 350);
    return;
  }
  if (b.dataset.demo === "kw") loadKwSample();
  else loadCopySample();
});

// ================================================================ 시작 ====
async function boot() {
  kwRefresh();
  try {
    const { ok, data } = await apiJson("/api/status");
    if (ok && data) S.status = data;
  } catch {
    /* 서버에 못 닿아도 화면은 보여 준다 */
  }
  applyMode();
  checkHelperVersion(); // 도우미 신호가 화면보다 먼저 와서 놓쳤을 때를 대비해 시작할 때도 확인한다
  window.postMessage({ source: "cp-app", type: "ping" }, location.origin);
  // 화면을 연 뒤에 도우미를 설치·업데이트해도 새로고침 없이 알아채도록, 카피 화면에 있는 동안 가끔 확인한다
  setInterval(() => {
    if (location.hash === "#copy" && !S.cp.running) {
      window.postMessage({ source: "cp-app", type: "ping" }, location.origin);
      if (copyMode() !== document.body.dataset.mode) applyMode();
    }
  }, 2500);
  if (!S.status.hasKey) {
    const msg = "GEMINI_API_KEY가 설정되지 않았어요. Cloudflare 대시보드 → 이 Worker → Settings → Variables and Secrets에 등록해주세요.";
    showError($("kw-error"), msg);
    cpWarn(msg);
  }
  route();
  if (!location.hash) history.replaceState(null, "", "#home");
  helperModalOnEntry();
}

/** 사이트에 처음 들어오면(비밀번호 화면 뒤) 도우미가 없을 때 설치 안내를 한 번 띄운다. 도우미 신호를 잠깐 기다린 뒤 판단 */
function helperModalOnEntry() {
  setTimeout(() => {
    if (!$("view-gate").hidden) return; // 아직 비밀번호 화면이면 넣은 뒤에
    if (document.querySelector("dialog[open]")) return;
    maybeShowHelperModal();
  }, 1500);
}
boot();

// ============================================================ 베타 첫 화면 시안 (?beta=1) ====
// 시안 A(카드) · 시안 B(아이콘 탭) · 지금 화면을 위쪽 버튼으로 바꿔 본다. 고른 시안은 이 브라우저에 기억
function setHomeVersion(v) {
  try {
    localStorage.setItem("cpx-home", v);
  } catch {}
  $("home-classic").hidden = v !== "classic";
  $("home-a").hidden = v !== "a";
  $("home-b").hidden = v !== "b";
  for (const b of document.querySelectorAll("[data-home]")) b.setAttribute("aria-pressed", String(b.dataset.home === v));
}
if (BETA && $("home-switch")) {
  $("home-switch").hidden = !LAB;
  let v = "a";
  if (LAB)
    try {
      v = localStorage.getItem("cpx-home") || "a";
    } catch {}
  setHomeVersion(v);
  $("home-switch").addEventListener("click", (e) => {
    const b = e.target.closest("[data-home]");
    if (b) setHomeVersion(b.dataset.home);
  });
  $("home-b").addEventListener("click", (e) => {
    const t = e.target.closest("[data-hb]");
    if (!t) return;
    for (const x of document.querySelectorAll("[data-hb]")) x.setAttribute("aria-selected", String(x === t));
    for (const p of document.querySelectorAll("[data-hb-panel]")) p.hidden = p.dataset.hbPanel !== t.dataset.hb;
  });
}

// 베타: 도우미 상태(연결됨·설치 안내·업데이트 알림)는 입력 카드 바깥 위에 모은다
if (BETA) {
  for (const [run, ids] of [["kw-run", ["kw-helper-update", "kw-helper-bar"]], ["cp-run", ["cp-helper-update", "cp-helper-bar"]]]) {
    const card = $(run) && $(run).closest(".card");
    if (!card) continue;
    const out = document.createElement("div");
    out.className = "helper-out";
    card.before(out);
    const chip = card.querySelector(":scope > .helper-chip");
    if (chip) out.append(chip);
    for (const id of ids) if ($(id)) out.append($(id));
  }
}

// 베타 시안: 메뉴를 위쪽 탭 / 왼쪽 아이콘 메뉴 중에서 고른다 (이 브라우저에 기억)
function setNavStyle(v) {
  try {
    localStorage.setItem("cpx-nav", v);
  } catch {}
  const side = v === "side";
  $("side-nav").hidden = !side;
  document.body.classList.toggle("has-side", side);
  for (const b of document.querySelectorAll("[data-nav]")) b.setAttribute("aria-pressed", String(b.dataset.nav === v));
  markSideNav();
}
function markSideNav() {
  const h = location.hash || "#home";
  const cur = h === "#home" ? "home" : h === "#copy" ? "copy" : "keyword";
  for (const a of document.querySelectorAll("[data-side]")) {
    if (a.dataset.side === "history") continue;
    if (a.dataset.side === cur) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
}
if (BETA && $("side-nav")) {
  let v = LAB ? QS.get("nav") : "top";
  if (LAB)
    try {
      v = v || localStorage.getItem("cpx-nav");
    } catch {}
  setNavStyle(v === "side" ? "side" : "top");
  window.addEventListener("hashchange", markSideNav);
  $("home-switch").addEventListener("click", (e) => {
    const b = e.target.closest("[data-nav]");
    if (b) setNavStyle(b.dataset.nav);
  });
  // '기록': 지금 화면의 기록으로 (처음 화면이면 카피 기록)
  document.querySelector('[data-side="history"]').addEventListener("click", () => {
    const h = location.hash;
    if (h !== "#keyword" && h !== "#copy") location.hash = "#copy";
    setTimeout(() => $(location.hash === "#keyword" ? "kw-history" : "cp-history").scrollIntoView({ behavior: "smooth", block: "start" }), 60);
  });
}

// 베타: 디자인 테마 비교 (잡플래닛 / 당근). 기본은 잡플래닛, 이 브라우저에 기억
function setTheme(t) {
  try {
    localStorage.setItem("cpx-theme", t);
  } catch {}
  document.documentElement.classList.toggle("jp", t === "jp");
  for (const b of document.querySelectorAll("[data-theme]")) b.setAttribute("aria-pressed", String(b.dataset.theme === t));
}
if (BETA) {
  let t = LAB ? QS.get("theme") : "jp";
  if (LAB)
    try {
      t = t || localStorage.getItem("cpx-theme");
    } catch {}
  setTheme(t === "karrot" ? "karrot" : "jp");
  $("home-switch")?.addEventListener("click", (e) => {
    const b = e.target.closest("[data-theme]");
    if (b) setTheme(b.dataset.theme);
  });
}

// ============================================================ 베타: 사용법 (처음 한 번, 하나씩 가리키며) ====
const TOURS = {
  copy: [
    { el: () => $("cp-brand").closest(".row2"), t: "브랜드명·제품명을 넣어요", d: "이것만 넣어도 카피를 만들 수 있어요." },
    { el: () => $("cp-target"), t: "누구에게 보여 줄지 골라요", d: "연령대는 꼭 하나 이상 골라요. 그 사람들의 말투와 고민에 맞춰 카피를 써요." },
    { el: () => $("cp-link").closest(".field"), t: "상품 링크가 있으면 넣어요", d: "그 상세페이지를 바로 읽어서 더 정확해져요." },
    { el: () => $("cp-ref-up-wrap"), t: "참고할 광고가 있으면 올려요", d: "그 광고의 칸 구성과 글자 수에 맞춰 카피를 써요." },
    { el: () => $("cp-run"), t: "버튼을 누르면 시작해요", d: "상품 페이지가 열리면 📸 이 페이지 캡처하기만 누르세요. 카피 5개가 나와요." },
  ],
  keyword: [
    { el: () => $("kw-ref-type"), t: "찾을 레퍼런스를 골라요", d: "광고 배너, 상세페이지, 기획전처럼 보고 싶은 종류의 키워드만 나와요." },
    { el: () => ($("kw-drop").hidden ? $("kw-text-mode") : $("kw-drop")), t: "광고 이미지를 올려요", d: "끌어다 놓거나 복사해서 Ctrl+V 하면 돼요." },
    { el: () => $("kw-link").closest(".field"), t: "상품 링크가 있으면 넣어요", d: "상세페이지 내용도 키워드에 반영해요." },
    { el: () => $("kw-run"), t: "분석하기를 누르면 끝", d: "톤앤매너와 고른 종류의 검색 키워드가 나와요." },
  ],
};
const TOUR = { kind: "", i: 0, el: null, demo: false, onDone: null };
function tourSeen(kind) {
  try {
    return localStorage.getItem("cpx-tour-" + kind) === "1";
  } catch {
    return true;
  }
}
function startTour(kind) {
  if (!TOURS[kind]) return;
  TOUR.kind = kind;
  TOUR.i = 0;
  $("tour").hidden = false;
  document.addEventListener("keydown", tourKey);
  showTourStep();
}
function endTour() {
  const done = TOUR.onDone; // 예시 결과 보기로 시작한 안내면, 끝나거나 건너뛰면 예시 결과를 보여 준다
  TOUR.onDone = null;
  TOUR.demo = false;
  if (done) setTimeout(done, 120);
  try {
    localStorage.setItem("cpx-tour-" + TOUR.kind, "1");
  } catch {}
  $("tour").hidden = true;
  document.removeEventListener("keydown", tourKey);
  TOUR.kind = "";
}
function tourKey(e) {
  if (e.key === "Escape") endTour();
}
function showTourStep() {
  const steps = TOURS[TOUR.kind];
  const st = steps[TOUR.i];
  TOUR.el = st.el();
  $("tour-step").textContent = `${TOUR.i + 1} / ${steps.length}`;
  $("tour-title").textContent = st.t;
  $("tour-text").textContent = st.d;
  $("tour-next").textContent = TOUR.i === steps.length - 1 ? (TOUR.demo ? "예시 결과 보기" : "시작하기") : "다음";
  $("tour-skip").textContent = TOUR.demo ? "바로 결과 보기" : "건너뛰기";
  TOUR.el.scrollIntoView({ block: "center" });
  placeTour();
  $("tour-next").focus({ preventScroll: true });
}
function placeTour() {
  if (!TOUR.kind || !TOUR.el) return;
  const r = TOUR.el.getBoundingClientRect();
  const pad = 8;
  const spot = $("tour-spot");
  Object.assign(spot.style, { left: r.left - pad + "px", top: r.top - pad + "px", width: r.width + pad * 2 + "px", height: r.height + pad * 2 + "px" });
  const box = $("tour-box");
  const sideW = Math.min(300, r.left - pad - 40 - 16);
  const side = sideW >= 220; // 왼쪽 여백에 자리가 있으면 옆에 (PC)
  const bw = side ? sideW : Math.min(320, innerWidth - 32);
  box.style.width = bw + "px";
  const bh = box.offsetHeight;
  const line = $("tour-line");
  let bx, by;
  if (side) {
    bx = r.left - pad - 40 - bw;
    by = Math.max(16, Math.min(innerHeight - bh - 16, r.top + r.height / 2 - bh / 2));
    const y = Math.max(by + 20, Math.min(by + bh - 20, r.top + r.height / 2));
    line.hidden = false;
    $("tour-line-l").setAttribute("x1", bx + bw);
    $("tour-line-l").setAttribute("y1", y);
    $("tour-line-l").setAttribute("x2", r.left - pad);
    $("tour-line-l").setAttribute("y2", y);
    $("tour-line-c").setAttribute("cx", r.left - pad);
    $("tour-line-c").setAttribute("cy", y);
  } else {
    // 휴대폰·좁은 화면: 칸 아래(자리가 없으면 위)
    bx = Math.max(16, Math.min(innerWidth - bw - 16, r.left));
    by = r.bottom + pad + 12 + bh <= innerHeight ? r.bottom + pad + 12 : Math.max(16, r.top - pad - 12 - bh);
    line.hidden = true;
  }
  Object.assign(box.style, { left: bx + "px", top: by + "px" });
}
if (BETA && $("tour")) {
  $("tour-next").addEventListener("click", () => {
    if (TOUR.i < TOURS[TOUR.kind].length - 1) {
      TOUR.i++;
      showTourStep();
    } else endTour();
  });
  $("tour-skip").addEventListener("click", endTour);
  $("tour").addEventListener("click", (e) => {
    if (e.target === $("tour") || e.target === $("tour-spot")) endTour();
  });
  addEventListener("resize", placeTour);
  addEventListener("scroll", placeTour, { passive: true });
  // 상단 오른쪽 '사용법 보기': 지금 화면(레퍼런스 키워드·카피 만들기)에서만 보이고 그 화면의 사용법을 연다
  const topHelp = () => {
    const h = location.hash;
    const kind = h === "#copy" || h.startsWith("#cp") ? "copy" : h === "#keyword" || h.startsWith("#kw") ? "keyword" : "";
    $("top-help").hidden = !kind;
    if (kind) $("top-help").dataset.tour = kind;
    alignHelp();
  };
  // 오른쪽 끝을 본문 상자 오른쪽 끝에 맞춘다 (화면 폭이 바뀌어도)
  const alignHelp = () => {
    const btn = $("top-help");
    if (btn.hidden) return;
    btn.style.marginRight = "0px";
    const card = document.querySelector(`#view-${btn.dataset.tour} section.card`);
    if (!card || !card.offsetParent) return;
    const gap = btn.getBoundingClientRect().right - card.getBoundingClientRect().right;
    if (gap > 0) btn.style.marginRight = `${Math.round(gap)}px`;
  };
  const later = () => { requestAnimationFrame(topHelp); setTimeout(alignHelp, 150); };
  addEventListener("hashchange", later);
  addEventListener("resize", alignHelp);
  addEventListener("load", alignHelp);
  later();
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-tour]");
    if (b) startTour(b.dataset.tour);
  });
  // 처음 들어온 화면이면 자동으로 (설치 안내 창이 떠 있으면 닫힌 뒤에)
  const autoTour = () => {
    const h = location.hash;
    const kind = h === "#copy" ? "copy" : h === "#keyword" ? "keyword" : "";
    if (!kind || tourSeen(kind) || TOUR.kind) return;
    const open = document.querySelector("dialog[open]");
    if (open) return open.addEventListener("close", () => setTimeout(autoTour, 300), { once: true });
    if (!$(`view-${kind}`).hidden) startTour(kind);
  };
  addEventListener("hashchange", () => setTimeout(autoTour, 500));
  setTimeout(autoTour, 900);
  // 왼쪽 메뉴 시안은 쓰지 않는다 (설명서와 겹쳐서)
  if (typeof setNavStyle === "function") setNavStyle("top");
}

// ============================================================ 베타: 왼쪽 진행 상황 ====
// 입력할 때는 체크리스트(채우면 ✓), 만들기를 누르면 작업 단계, 끝나면 결과 요약·바로가기
function progItems() {
  const h = location.hash;
  if (h === "#copy") {
    const p2 = S.p2;
    if (S.cp.running || (p2.copies && (BETA || !p2.sample))) { // 베타: 예시 결과를 볼 때도 '완성됐어요'
      const st = p2.copies ? 3 : p2.material ? 2 : 0; // 자료를 읽으면 소구점까지 나온다
      const rows = [["상세페이지 읽기", "cp-status"], ["소구점 찾기", "cp-material"], ["카피 쓰기", "cp-copies"]].map(([t, go], i) => ({
        t,
        go,
        state: i < st ? "done" : i === st ? "now" : "",
      }));
      const n = (p2.copies || []).length;
      return { title: p2.copies ? "완성됐어요" : "만드는 중이에요", rows, foot: p2.copies ? `<button type="button" class="prog-go" data-go="cp-copies">카피 ${n}개 보러 가기 →</button>` : "" };
    }
    const names = Boolean($("cp-brand").value.trim() && $("cp-product").value.trim());
    const link = Boolean($("cp-link").value.trim());
    const ref = Boolean(S.cp.refUpload || S.copyRef);
    const ready = !$("cp-run").disabled;
    return {
      title: "카피 만들기",
      rows: [
        { t: "브랜드명·제품명", sub: "필수", state: names ? "done" : "now", go: "cp-brand" },
        { t: "타깃", sub: "필수", state: document.querySelector("#cp-age [aria-pressed=true]") ? "done" : names ? "now" : "", go: "cp-target" },
        { t: "상품 링크", sub: "선택", state: link ? "done" : "", go: "cp-link" },
        { t: "참고할 광고", sub: "선택", state: ref ? "done" : "", go: "cp-ref-up-wrap" },
        { t: ready ? "이제 만들 수 있어요" : "만들기", state: ready ? "ready" : "", go: "cp-run" },
      ],
      foot: "",
    };
  }
  if (h === "#keyword" || h.startsWith("#kw")) {
    const r = S.kw.result && (BETA || !S.kw.result._sample) ? S.kw.result : null;
    if (S.kw.running || r) {
      return {
        title: r ? "완성됐어요" : "분석하는 중이에요",
        rows: [
          { t: "레퍼런스 읽기", state: r ? "done" : "now", go: "kw-loading" },
          { t: "톤앤매너 정리", state: r ? "done" : "", go: "kw-result" },
          { t: "검색 키워드", state: r ? "done" : "", go: "kw-keywords" },
        ],
        foot: r ? '<button type="button" class="prog-go" data-go="kw-keywords">키워드 보러 가기 →</button>' : "",
      };
    }
    const input = kwHasInput();
    const ready = !$("kw-run").disabled;
    return {
      title: "레퍼런스 키워드",
      rows: [
        { t: "찾을 레퍼런스", sub: (document.querySelector("#kw-ref-type [aria-checked=true]") || {}).textContent || "광고 배너", state: "done", go: "kw-ref-type" },
        { t: S.kw.mode === "image" ? "광고 이미지" : "요청 문구", sub: "필수", state: input ? "done" : "now", go: S.kw.mode === "image" ? "kw-drop" : "kw-txt-brief" },
        { t: "상품 링크", sub: "선택", state: $("kw-link").value.trim() ? "done" : "", go: "kw-link" },
        { t: ready ? "이제 분석할 수 있어요" : "분석하기", state: ready ? "ready" : "", go: "kw-run" },
      ],
      foot: "",
    };
  }
  return null;
}
let progLast = "";
function renderProg() {
  const box = $("prog");
  const it = progItems();
  if (!it) {
    box.hidden = true;
    return;
  }
  const html =
    it.rows
      .map(
        (r, i) =>
          `<li class="${r.state}"><button type="button" data-go="${r.go}"><span class="pn">${r.state === "done" ? "✓" : i + 1}</span><span class="pt">${esc(r.t)}${r.sub ? `<em>${esc(r.sub)}</em>` : ""}</span></button></li>`,
      )
      .join("") + "|" + it.title + "|" + it.foot;
  box.hidden = false;
  if (html === progLast) return;
  progLast = html;
  const [list, title, foot] = html.split("|");
  $("prog-list").innerHTML = list;
  $("prog-title").textContent = title;
  $("prog-foot").innerHTML = foot;
}
if (BETA && $("prog")) {
  setInterval(renderProg, 400); // 입력·진행 상태를 따라 갱신 (가벼운 비교 후 바뀔 때만 다시 그림)
  $("prog").addEventListener("click", (e) => {
    const b = e.target.closest("[data-go]");
    const el = b && $(b.dataset.go);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    const f = el.matches("input, textarea, button") ? el : el.querySelector("input, textarea");
    if (f && !f.disabled) setTimeout(() => f.focus({ preventScroll: true }), 350);
  });
}

// ============================================================ 베타: 분석 결과를 팔레트로 ====
// 컬러: 레퍼런스 이미지에서 주요 색 5개를 직접 뽑아 색 칩으로 (이미지가 없으면 색 이름으로 짐작)
const COLOR_WORDS = [
  ["연핑크", "#F6C9D0"], ["핑크", "#F29BB0"], ["코랄", "#F48A72"], ["레드", "#D9363E"], ["빨강", "#D9363E"], ["버건디", "#7A1F2B"],
  ["오렌지", "#F28C28"], ["주황", "#F28C28"], ["옐로", "#F5D547"], ["노랑", "#F5D547"], ["머스타드", "#D4A72C"], ["크림", "#F5EBD7"],
  ["아이보리", "#F7F2E6"], ["베이지", "#E3D3BC"], ["브라운", "#8A5A3C"], ["갈색", "#8A5A3C"], ["카키", "#7C7A4F"], ["올리브", "#7A7F3A"],
  ["민트", "#BDE7D9"], ["그린", "#2FA36B"], ["초록", "#2FA36B"], ["스카이 블루", "#8CCBF0"], ["하늘", "#8CCBF0"], ["블루", "#2F6FE0"],
  ["파랑", "#2F6FE0"], ["네이비", "#1F2C56"], ["라벤더", "#C9B8F0"], ["퍼플", "#7B4FC9"], ["보라", "#7B4FC9"], ["화이트", "#FFFFFF"],
  ["흰", "#FFFFFF"], ["실버", "#C8CCD2"], ["그레이", "#9AA0A6"], ["회색", "#9AA0A6"], ["차콜", "#3A3D42"], ["블랙", "#1A1A1A"], ["검정", "#1A1A1A"], ["골드", "#C9A24A"],
];
function guessColors(text) {
  const t = String(text || "");
  const out = [];
  for (const [w, hex] of COLOR_WORDS) if (t.includes(w) && !out.includes(hex)) out.push(hex);
  return out.slice(0, 5);
}
function swatches(hexes) {
  return `<div class="sw-row">${hexes.map((h) => `<button type="button" class="sw" data-hex="${h}" title="${h} 복사" style="--c:${h}"><span class="sw-dot"></span><span class="sw-hex">${h.replace("#", "")}</span></button>`).join("")}</div>`;
}
function colorCard(text) {
  const g = guessColors(text);
  return `<div class="lt-card wide-2 color-card"><div class="k">컬러</div><div class="sw-wrap">${g.length ? swatches(g) : ""}</div><div class="v sw-text">${esc(text)}</div></div>`;
}
function moodCard(text) {
  if (BETA) {
    // 다른 칸과 같은 글 모양, 무드마다 한 줄씩
    const ws = String(text || "").split(/[,·、]|\s및\s/).map((x) => x.trim()).filter(Boolean);
    return `<div class="lt-card mood-card"><div class="k">무드</div>${ws.map((w) => `<div class="v">${esc(w)}</div>`).join("")}</div>`;
  }
  const words = String(text || "").split(/[,·、]|\s및\s/).map((x) => x.trim()).filter(Boolean);
  return `<div class="lt-card"><div class="k">무드</div><div class="mood-tags">${words.map((w) => `<span>${esc(w)}</span>`).join("")}</div></div>`;
}
/** 이미지에서 주요 색 뽑기: 64px로 줄여 색을 묶고, 많이 쓰인 순서로 서로 다른 색 5개 */
function paletteFromImage(src) {
  return new Promise((res) => {
    const img = new Image();
    img.onload = () => {
      const W = 64, H = Math.max(1, Math.round((64 * img.height) / img.width));
      const c = document.createElement("canvas");
      c.width = W;
      c.height = H;
      const x = c.getContext("2d", { willReadFrequently: true });
      x.drawImage(img, 0, 0, W, H);
      const d = x.getImageData(0, 0, W, H).data;
      const bins = new Map();
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] < 128) continue;
        const k = ((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3);
        const b = bins.get(k) || [0, 0, 0, 0];
        b[0] += d[i]; b[1] += d[i + 1]; b[2] += d[i + 2]; b[3]++;
        bins.set(k, b);
      }
      const cols = [...bins.values()].map((b) => [b[0] / b[3], b[1] / b[3], b[2] / b[3], b[3]]).sort((p, q) => q[3] - p[3]);
      const pick = [];
      for (const col of cols) {
        if (pick.every((p) => Math.hypot(p[0] - col[0], p[1] - col[1], p[2] - col[2]) > 48)) pick.push(col);
        if (pick.length === 5) break;
      }
      res(pick.map((p) => "#" + p.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, "0")).join("").toUpperCase()));
    };
    img.onerror = () => res([]);
    img.src = src;
  });
}
async function fillPalette(r) {
  const ref = r._ref || {};
  let src = "";
  if (ref.image && ref.image.image) src = `data:${ref.image.mime || "image/jpeg"};base64,${ref.image.image}`;
  else if (S.kw.mode === "image" && S.kw.file && !r._sample) src = URL.createObjectURL(S.kw.file);
  if (!src) return;
  const hexes = await paletteFromImage(src);
  const wrap = document.querySelector("#kw-result-body .color-card .sw-wrap");
  if (wrap && hexes.length) {
    wrap.innerHTML = swatches(hexes);
    wrap.closest(".color-card").querySelector(".k").textContent = "컬러 · 레퍼런스에서 뽑은 색";
  }
}
document.addEventListener("click", (e) => {
  const sw = e.target.closest(".sw[data-hex]");
  if (!sw) return;
  navigator.clipboard?.writeText(sw.dataset.hex).then(() => toast(`${sw.dataset.hex} 복사했어요`), () => {});
});

// 위쪽 메뉴: 세 가지 작업을 항상 보여 주고 지금 화면을 표시
function markTopTools() {
  const h = location.hash || "#home";
  const cur = h === "#copy" ? "copy" : h === "#home" ? "" : "keyword";
  for (const a of document.querySelectorAll("[data-top]")) {
    if (a.dataset.top === cur) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
}
if (BETA && $("top-tools")) {
  markTopTools();
  addEventListener("hashchange", markTopTools);
}

// 키워드 화면: '캡처 도우미 연결됨'을 탭(광고 이미지/요청 문구)과 같은 줄 오른쪽에
if (BETA) {
  const seg = document.querySelector("#view-keyword section.card .seg");
  const chip = seg && seg.closest(".card").querySelector(":scope > .helper-chip");
  if (seg && chip) {
    const row = document.createElement("div");
    row.className = "seg-row";
    seg.before(row);
    row.append(seg, chip);
  }
}

// 키워드 결과: 분석 결과 · 검색 키워드 · 분석 기록을 탭으로 (한 번에 하나만 보여서 스크롤이 짧다)
function setKwTab(t) {
  const v = $("view-keyword");
  if (!t) delete v.dataset.kwtab;
  else v.dataset.kwtab = t;
  for (const b of document.querySelectorAll("[data-kwtab]")) b.setAttribute("aria-selected", String(b.dataset.kwtab === t));
}
if (BETA && $("kw-tabs")) {
  $("kw-tabs").addEventListener("click", (e) => {
    const b = e.target.closest("[data-kwtab]");
    if (!b) return;
    setKwTab(b.dataset.kwtab);
    const top = $("kw-tabs").getBoundingClientRect().top + scrollY - 88;
    if (scrollY > top) window.scrollTo({ top, behavior: "smooth" });
  });
}

// 카피 결과도 탭으로: 광고 카피 · 구매 인사이트 · 카피 기록 (카피가 나오면 탭이 생기고 '광고 카피'가 먼저)
function setCpResultTab(t) {
  const v = $("view-copy");
  if (!t) delete v.dataset.cptab;
  else v.dataset.cptab = t;
  $("cp-tabs").hidden = !t;
  for (const b of document.querySelectorAll("[data-cptab]")) b.setAttribute("aria-selected", String(b.dataset.cptab === t));
}
if (BETA && $("cp-tabs")) {
  const sync = () => {
    const has = $("cp-copies").children.length > 0;
    const cur = $("view-copy").dataset.cptab;
    if (has && !cur) setCpResultTab("copies");
    if (!has && cur) setCpResultTab("");
  };
  new MutationObserver(sync).observe($("cp-copies"), { childList: true });
  sync();
  $("cp-tabs").addEventListener("click", (e) => {
    const b = e.target.closest("[data-cptab]");
    if (!b) return;
    setCpResultTab(b.dataset.cptab);
    const top = $("cp-tabs").getBoundingClientRect().top + scrollY - 88;
    if (scrollY > top) window.scrollTo({ top, behavior: "smooth" });
  });
}

// 카피 결과: '이 제품을 사는 이유'는 카피 아래 접힌 '제품 분석 보기'로 (누르면 사는 이유·제품 사실·소구점)
if (BETA) {
  const mat = $("cp-material");
  const cps = $("cp-copies");
  if (mat && cps) cps.after(mat); // 카피가 먼저 보이게 순서를 바꾼다
  const addToggle = () => {
    const ins = mat.querySelector(".insight");
    if (!ins || ins.querySelector(".ins-more")) return;
    mat.classList.remove("open");
    ins.insertAdjacentHTML("afterbegin", '<span class="ins-label">💡 이 제품을 사는 이유</span>');
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ins-more";
    b.textContent = "제품 분석 보기";
    b.setAttribute("aria-expanded", "false");
    b.onclick = () => {
      const open = mat.classList.toggle("open");
      b.textContent = "제품 분석 보기"; // 화살표 방향으로 열림·닫힘을 보여 준다
      b.setAttribute("aria-expanded", String(open));
    };
    ins.prepend(b);
  };
  new MutationObserver(addToggle).observe(mat, { childList: true });
}

// 오른쪽 참고 레퍼런스 이미지를 누르면 화면 가운데 크게 (넓은 화면)
if (BETA) {
  document.addEventListener("click", (e) => {
    const img = e.target.closest(".cp-aside-in img");
    if (!img || !matchMedia("(min-width:1300px)").matches) return;
    const z = document.createElement("div");
    z.className = "ref-zoom";
    z.setAttribute("role", "dialog");
    z.setAttribute("aria-label", "참고한 레퍼런스 크게 보기");
    z.innerHTML = `<img src="${img.src}" alt="참고한 레퍼런스 이미지">`;
    const close = () => { z.remove(); document.removeEventListener("keydown", onKey); };
    const onKey = (ev) => { if (ev.key === "Escape") close(); };
    z.onclick = close;
    document.addEventListener("keydown", onKey);
    document.body.appendChild(z);
  });
}

// 카피 만들기·레퍼런스 키워드에서 직접 입력을 시작했거나 결과가 있으면 '예시 결과 먼저 보기'를 숨긴다
if (BETA) {
  const watch = [
    ["view-copy", ["cp-brand", "cp-product", "cp-link"], ["cp-copies", "cp-material", "cp-ref-in", "cp-cap-thumbs"]],
    ["view-keyword", ["kw-img-product", "kw-img-extra", "kw-txt-product", "kw-txt-brief", "kw-link"], ["kw-result", "kw-preview"]],
  ];
  for (const [vid, fields, boxes] of watch) {
    const v = $(vid);
    if (!v) continue;
    const upd = () => {
      const typed = fields.some((id) => $(id) && $(id).value.trim());
      const filled = boxes.some((id) => {
        const b = $(id);
        if (!b || b.hidden || b.closest("[hidden]")) return false;
        return b.tagName === "IMG" ? !!b.getAttribute("src") : !!(b.querySelector("img") || b.children.length);
      });
      v.classList.toggle("working", !!(typed || filled));
    };
    v.addEventListener("input", upd);
    v.addEventListener("change", upd);
    for (const id of boxes) if ($(id)) new MutationObserver(upd).observe($(id), { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "src"] });
    upd();
  }
}

// 분석 결과의 긴 글: 두 줄이 되면 비슷한 길이로, 되도록 '~과/~고/~를' 같은 말 끝에서 줄을 바꾼다
if (BETA) {
  const GOOD_END = /(과|와|고|며|서|을|를|은|에|로|이|가|및|,|·)$/;
  const BAD_END = /(한|인|의|된|운|던|적|는)$/; // 꾸며 주는 말 뒤(예: "청량한 | 블루")에서는 되도록 안 끊는다
  const BAD_START = /^[,·)]/;
  const cv = document.createElement("canvas").getContext("2d");
  const breakNice = (e) => {
    if (e.dataset.raw == null) {
      if ([...e.children].some((c) => c.tagName !== "BR")) return; // 안에 다른 태그가 있으면 건드리지 않는다
      e.dataset.raw = [...e.childNodes].map((n) => (n.nodeName === "BR" ? " " : n.textContent)).join("").replace(/\s+/g, " ");
    }
    const t = e.dataset.raw.trim();
    e.textContent = t;
    const cs = getComputedStyle(e);
    // 글에 맞춰 크기가 정해지는 칩은 칩이 아니라 칩을 담은 칸의 폭을 기준으로 본다
    const chipLike = e.matches(".mood-tags span");
    const pcs = getComputedStyle(e.parentElement);
    const outer = chipLike ? e.parentElement.clientWidth - parseFloat(pcs.paddingLeft) - parseFloat(pcs.paddingRight) : e.clientWidth;
    const avail = outer - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - (chipLike ? parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth) : 0) - 1;
    if (!t || avail <= 0) return;
    cv.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const ls = parseFloat(cs.letterSpacing) || 0;
    const W = (s) => cv.measureText(s).width + ls * s.length;
    const total = W(t);
    if (total <= avail || total > avail * 1.95) return; // 한 줄이면 그대로, 세 줄 이상이면 브라우저 균형 줄바꿈에 맡긴다
    let best = null;
    for (let i = t.indexOf(" "); i > 0; i = t.indexOf(" ", i + 1)) {
      const a = t.slice(0, i), b = t.slice(i + 1);
      const wa = W(a), wb = W(b);
      if (wa > avail || wb > avail) continue;
      const score = Math.abs(wa - wb) / avail + (GOOD_END.test(a) ? 0 : BAD_END.test(a) ? 0.25 : 0.15) + (BAD_START.test(b) ? 1 : 0);
      if (!best || score < best.score) best = { a, b, score };
    }
    if (best) e.replaceChildren(best.a, document.createElement("br"), best.b);
  };
  const SEL = "#view-keyword .lt-summary .v, #view-keyword .lt-card .v, #view-keyword .mood-tags span";
  const run = () => document.querySelectorAll(SEL).forEach(breakNice);
  let tm = null;
  const later = () => {
    clearTimeout(tm);
    tm = setTimeout(run, 60);
  };
  const box = $("view-keyword");
  if (box) new MutationObserver((ms) => { if (ms.some((m) => ![...m.addedNodes].every((n) => n.nodeName === "BR" || n.nodeType === 3))) later(); }).observe(box, { childList: true, subtree: true });
  addEventListener("resize", () => {
    clearTimeout(tm);
    tm = setTimeout(run, 150);
  });
  if (document.fonts) document.fonts.ready.then(run);
}

// 결과 탭: 탭 옆에 개수(검색 키워드 14 · 분석 기록 5), 분석 결과 맨 아래 '검색 키워드 보기' 버튼
if (BETA) {
  const tabCount = (sel, n) => {
    const b = document.querySelector(sel);
    if (!b) return;
    let s = b.querySelector(".tab-n");
    if (!s) {
      s = document.createElement("span");
      s.className = "tab-n";
      b.appendChild(s);
    }
    s.textContent = n ? String(n) : "";
  };
  const histN = (blockId) => {
    const blk = $(blockId);
    if (!blk) return 0;
    const more = blk.querySelector(".hist-more");
    return blk.querySelectorAll(".hist-item").length + (more ? Number((more.textContent.match(/(\d+)개 더/) || [0, 0])[1]) : 0);
  };
  const recount = () => {
    tabCount('[data-kwtab="keywords"]', document.querySelectorAll("#kw-keywords .lt-chip").length);
    tabCount('[data-kwtab="history"]', histN("kw-hist-block"));
    tabCount('[data-cptab="copies"]', document.querySelectorAll("#cp-copies .ad-block").length);
    tabCount('[data-cptab="history"]', histN("cp-hist-block"));
  };
  let rt = null;
  const later = () => {
    clearTimeout(rt);
    rt = setTimeout(recount, 80);
  };
  for (const id of ["kw-keywords", "kw-hist-block", "cp-copies", "cp-hist-block"]) if ($(id)) new MutationObserver(later).observe($(id), { childList: true, subtree: true });
  recount();
  document.addEventListener("click", (e) => {
    const c = e.target.closest("[data-cptab-go]");
    if (c) {
      setCpResultTab(c.dataset.cptabGo);
      window.scrollTo({ top: $("cp-tabs").getBoundingClientRect().top + scrollY - 88, behavior: "smooth" });
      return;
    }
    const b = e.target.closest("[data-kwtab-go]");
    if (!b) return;
    setKwTab(b.dataset.kwtabGo);
    window.scrollTo({ top: $("kw-tabs").getBoundingClientRect().top + scrollY - 88, behavior: "smooth" });
  });
}

// 레퍼런스 키워드: 분석하기 전에 '찾을 레퍼런스' 종류를 고른다 (광고 배너·상세페이지·기획전·브랜드검색·썸네일·카드뉴스)
function kwRefType() {
  try {
    const v = localStorage.getItem("cpx-ref-type") || "ad";
    return E.REF_TYPES.some((t) => t[0] === v) ? v : "ad";
  } catch {
    return "ad";
  }
}
if (BETA) {
  const box = $("kw-ref-type");
  if (box) {
    const TIP = { ad: "메타·GFA·DA 이미지 광고", detail: "쇼핑몰 상품 상세 페이지", promo: "프로모션·이벤트 페이지", brand: "네이버 브랜드검색 상단 영역", thumb: "쇼핑몰 대표 이미지", card: "인스타 피드·캐러셀" };
    const draw = () => {
      const cur = kwRefType();
      box.innerHTML = E.REF_TYPES.map(([k, n]) => `<button type="button" role="radio" data-kwref="${k}" aria-checked="${k === cur}" title="${TIP[k] || ""}">${n}</button>`).join("");
    };
    draw();
    box.addEventListener("click", (e) => {
      const b = e.target.closest("[data-kwref]");
      if (!b) return;
      try {
        localStorage.setItem("cpx-ref-type", b.dataset.kwref);
      } catch {}
      draw();
      const nb = box.querySelector(`[data-kwref="${b.dataset.kwref}"]`);
      if (nb) nb.focus();
    });
  }
}

// 카피 타깃 — 연령대(여러 개, 필수)·성별·한 줄 메모
if (LAB) document.documentElement.classList.add("lab");
function copyTarget() {
  const ages = [...document.querySelectorAll("#cp-age [aria-pressed=true]")].map((b) => b.textContent);
  const g = document.querySelector("#cp-gender [aria-checked=true]");
  const gender = g && g.textContent !== "전체" ? g.textContent : "";
  const note = (($("cp-target-note") || {}).value || "").trim();
  const out = [];
  if (ages.length) out.push(`연령대: ${ages.join(", ")}`);
  if (gender) out.push(`성별: ${gender}`);
  if (note) out.push(`메모: ${note}`);
  return out.join(" / ");
}
if (BETA) {
  const age = $("cp-age");
  if (age) age.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (b) b.setAttribute("aria-pressed", String(b.getAttribute("aria-pressed") !== "true"));
    cpRefresh();
  });
  const gen = $("cp-gender");
  if (gen) gen.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    for (const x of gen.children) x.setAttribute("aria-checked", String(x === b));
  });
}

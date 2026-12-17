// 카피 기획 캡처 도우미 — 상품 찾기 → 상세페이지 펼치기·스크롤 → 전체 캡처 → 사이트로 보내기
// 모든 작업은 사용자의 크롬에서 일어난다 (서버로 보내는 것 없음). 결과는 요청한 카피 기획 탭으로만 돌려준다.

const CHUNK = 3000; // 캡처 한 장의 세로 길이(px)
const MAX_HEIGHT = 40000; // 너무 긴 페이지는 위에서부터 여기까지만
const MAX_WIDTH = 1400;
const PICK_TIMEOUT = 15 * 60 * 1000; // 사람이 상품을 고르고 캡처 버튼을 누를 때까지 기다리는 시간

let job = null;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function toApp(msg) {
  if (!job) return;
  chrome.tabs.sendMessage(job.appTabId, { to: "app", id: job.id, ...msg }).catch(() => {});
}
const progress = (text, extra = {}) => toApp({ type: "progress", text, ...extra });

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || msg.source !== "cp-app" || !sender.tab) return;
  if (msg.type === "cancel") {
    if (job && job.id === msg.id) job.cancelled = true;
    return;
  }
  if (msg.type !== "capture") return;
  if (job) {
    chrome.tabs.sendMessage(sender.tab.id, { to: "app", type: "result", id: msg.id, ok: false, error: "이미 다른 캡처가 진행 중이에요. 끝난 뒤에 다시 눌러 주세요." }).catch(() => {});
    return;
  }
  job = { id: msg.id, appTabId: sender.tab.id, appWinId: sender.tab.windowId, appUrl: sender.tab.url || "", winId: null, cancelled: false };
  runJob(msg).finally(() => {
    job = null;
  });
});


function checkCancel() {
  if (job && job.cancelled) throw new Error("CANCELLED");
}

async function runJob(msg) {
  const brand = String(msg.brand || "").trim();
  const product = String(msg.product || "").trim();
  let attachedTab = null;
  try {
    let firstTab;
    if (msg.url) {
      progress("상품 페이지를 여는 중…");
      firstTab = await openWindow(msg.url);
    } else {
      const local = /^http:\/\/(localhost|127\.0\.0\.1):8787\//.test(job.appUrl);
      const searchUrl = local && msg.searchUrl ? msg.searchUrl : `https://search.shopping.naver.com/search/all?query=${encodeURIComponent(`${brand} ${product}`.trim())}`;
      progress("네이버쇼핑에서 상품을 찾는 중…");
      firstTab = await openWindow(searchUrl);
      await chrome.scripting.executeScript({ target: { tabId: firstTab }, func: hideCoupang }).catch(() => {});
      await sleep(1500); // 검색 결과가 그려질 시간
      checkCancel();
      const [{ result: list = [] } = {}] = await chrome.scripting.executeScript({ target: { tabId: firstTab }, func: findCandidates }).catch(() => [{}]);
      const pick = choose(list || [], brand, product);
      if (pick) {
        progress(`‘${pick.title}’ 상품을 찾아서 열었어요.`);
        await chrome.tabs.update(firstTab, { url: pick.url });
        await waitLoaded(firstTab);
      }
    }
    checkCancel();
    // 사람이 '이 페이지 캡처하기'를 누를 때만 캡처한다 (목록을 보는 중이나 로그인 화면을 멋대로 찍지 않게)
    const productTabId = await waitCaptureClick();
    checkCancel();

    await chrome.scripting.executeScript({ target: { tabId: productTabId }, func: () => ["__cpx_bar"].forEach((i) => document.getElementById(i)?.remove()) }).catch(() => {});
    progress("상세정보를 펼치고 끝까지 스크롤하는 중…");
    const [{ result: info } = {}] = await chrome.scripting.executeScript({ target: { tabId: productTabId }, func: preparePage });
    checkCancel();

    const target = { tabId: productTabId };
    await chrome.debugger.attach(target, "1.3");
    attachedTab = target;
    const metrics = await chrome.debugger.sendCommand(target, "Page.getLayoutMetrics");
    const size = metrics.cssContentSize || metrics.contentSize;
    const width = Math.min(Math.ceil(size.width), MAX_WIDTH);
    const total = Math.min(Math.ceil(size.height), MAX_HEIGHT);
    const n = Math.max(1, Math.ceil(total / CHUNK));
    // 화면 크기를 페이지 전체 높이로 늘려 둔 뒤 구간별로 찍는다 (그냥 찍으면 첫 화면이 반복돼 찍힌다)
    await chrome.debugger.sendCommand(target, "Emulation.setDeviceMetricsOverride", { width, height: total, deviceScaleFactor: 1, mobile: false });
    await sleep(1200);
    const shots = [];
    for (let i = 0; i < n; i++) {
      checkCancel();
      progress(`상세페이지를 캡처하는 중… (${i + 1}/${n})`);
      const y = i * CHUNK;
      const h = Math.min(CHUNK, total - y);
      if (h < 50) break;
      const r = await chrome.debugger.sendCommand(target, "Page.captureScreenshot", {
        format: "jpeg",
        quality: 72,
        captureBeyondViewport: false,
        fromSurface: true,
        clip: { x: 0, y, width, height: h, scale: 1 },
      });
      shots.push("data:image/jpeg;base64," + r.data);
    }
    await chrome.debugger.sendCommand(target, "Emulation.clearDeviceMetricsOverride").catch(() => {});
    await chrome.debugger.detach(target).catch(() => {});
    attachedTab = null;

    toApp({
      type: "result",
      ok: true,
      url: info.url,
      title: info.title,
      names: info.names || null,
      text: info.text,
      shots,
      truncated: Math.ceil(size.height) > MAX_HEIGHT,
    });
  } catch (e) {
    const m = String((e && e.message) || e);
    let error = "캡처하지 못했어요: " + m.slice(0, 160);
    if (m === "CANCELLED") error = "캡처를 멈췄어요.";
    else if (m.startsWith("PICK_TIMEOUT")) error = "15분 동안 캡처 버튼을 누르지 않아서 멈췄어요. 다시 눌러 주세요.";
    else if (m.includes("Another debugger")) error = "개발자 도구(F12)가 열려 있으면 캡처할 수 없어요. 상품 창의 개발자 도구를 닫고 다시 눌러 주세요.";
    else if (m.includes("Cannot access") || m.includes("cannot be scripted")) error = "이 페이지는 크롬이 확장 프로그램 접근을 막아 두었어요. 캡처를 직접 올려 주세요.";
    toApp({ type: "result", ok: false, error });
  } finally {
    if (attachedTab) await chrome.debugger.detach(attachedTab).catch(() => {});
    if (job && job.winId) await chrome.windows.remove(job.winId).catch(() => {});
    if (job) {
      await chrome.tabs.update(job.appTabId, { active: true }).catch(() => {});
      await chrome.windows.update(job.appWinId, { focused: true }).catch(() => {});
    }
  }
}

/** 캡처용 창을 따로 열고 첫 탭이 다 열릴 때까지 기다린다 */
async function openWindow(url) {
  const win = await chrome.windows.create({ url, focused: true, type: "normal", width: 1280, height: 960 });
  job.winId = win.id;
  const tabId = win.tabs[0].id;
  await waitLoaded(tabId);
  return tabId;
}

/** 탭이 다 열리고(리다이렉트 끝) 주소가 잠시 안 바뀔 때까지 */
async function waitLoaded(tabId, timeout = 30000) {
  const t0 = Date.now();
  let lastUrl = "";
  let stable = 0;
  while (Date.now() - t0 < timeout) {
    checkCancel();
    const tab = await chrome.tabs.get(tabId);
    if (tab.status === "complete" && tab.url === lastUrl) {
      if (++stable >= 3) break;
    } else stable = 0;
    lastUrl = tab.url;
    await sleep(400);
  }
  await sleep(800);
}

/** 지금 탭이 로그인·보안 확인 화면인지 (주소 + 화면 내용으로 판단) */
const LOGIN_HOST = /^(nid\.naver\.com|accounts\.google\.com|accounts\.kakao\.com|login\.coupang\.com)$/i;
const LOGIN_PATH = /\/(login|signin|sign-in|member\/login|nidlogin[^/]*)(\/|\?|$|\.)|captcha|\/sorry\//i;
const isLoginUrl = (u) => {
  try {
    const x = new URL(u);
    return LOGIN_HOST.test(x.hostname) || LOGIN_PATH.test(x.pathname);
  } catch {
    return false;
  }
};
async function isBlocked(tabId) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab) return false;
  if (isLoginUrl(tab.url || "")) return true;
  const [{ result } = {}] = await chrome.scripting
    .executeScript({
      target: { tabId },
      func: () => {
        const txt = (document.body ? document.body.innerText : "").slice(0, 3000);
        const pw = [...document.querySelectorAll('input[type="password"]')].some((i) => i.offsetParent !== null);
        const short = txt.replace(/\s+/g, "").length < 1500; // 로그인·보안 화면은 글자가 적다
        const capFrame = [...document.querySelectorAll("iframe")].some((f) => /captcha|turnstile|challenges\.cloudflare|hcaptcha|recaptcha/i.test(f.src || ""));
        return capFrame || (pw && short) || (/보안\s?확인|자동\s?입력\s?방지|로봇이\s?아닙니다|사람입니다|사람인지\s?확인|not\s?a\s?robot|verify\s?you\s?are\s?human|captcha|접속이\s?일시적으로\s?제한|access\s?denied|don't\s?have\s?permission\s?to\s?access/i.test(txt) && short);
      },
    })
    .catch(() => [{}]);
  return Boolean(result);
}

/** 캡처용 창의 모든 탭 아래에 '이 페이지 캡처하기' 버튼을 띄우고, 누른 탭을 돌려준다 */
// 설치·업데이트 직후, 이미 열려 있는 사이트 탭에도 연결을 넣어 새로고침 없이 바로 쓰게 한다
chrome.runtime.onInstalled.addListener(async () => {
  const patterns = chrome.runtime.getManifest().content_scripts[0].matches;
  const tabs = await chrome.tabs.query({ url: patterns }).catch(() => []);
  for (const t of tabs) chrome.scripting.executeScript({ target: { tabId: t.id }, files: ["bridge.js"] }).catch(() => {});
});

function waitCaptureClick() {
  const winId = job.winId;
  const ask = "열린 창 오른쪽 위 안내를 따라 광고할 상품 페이지로 들어간 뒤 ‘📸 이 페이지 캡처하기’를 눌러 주세요. 누르기 전에는 캡처하지 않아요.";
  progress(ask, { needPick: true });
  chrome.windows.update(winId, { focused: true }).catch(() => {});
  const put = (tabId) => {
    chrome.scripting.executeScript({ target: { tabId }, func: showCaptureBar }).catch(() => {});
    chrome.scripting.executeScript({ target: { tabId }, func: hideCoupang }).catch(() => {});
  };
  chrome.tabs.query({ windowId: winId }).then((tabs) => tabs.forEach((t) => put(t.id)));
  return new Promise((resolve, reject) => {
    const done = (fn, v) => {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.runtime.onMessage.removeListener(onMsg);
      clearInterval(iv);
      clearTimeout(to);
      fn(v);
    };
    const onUpdated = (tabId, change, tab) => {
      if (change.status === "complete" && tab.windowId === winId) put(tabId);
    };
    const onMsg = (m, sender) => {
      if (!m || m.source !== "cpx-bar" || !sender.tab || sender.tab.windowId !== winId) return;
      const tabId = sender.tab.id;
      if (/\/catalog\//.test(new URL(sender.tab.url || "about:blank").pathname)) {
        chrome.scripting.executeScript({ target: { tabId }, func: barMessage, args: ["가격비교 페이지예요. 판매처를 하나 눌러 상품 페이지에서 다시 눌러 주세요."] }).catch(() => {});
        return;
      }
      isBlocked(tabId).then((blocked) => {
        if (blocked) {
          chrome.scripting.executeScript({ target: { tabId }, func: barMessage, args: ["로그인·보안 확인 화면이에요. 로그인을 마친 뒤 다시 눌러 주세요."] }).catch(() => {});
          progress("로그인(또는 보안 확인)이 필요해요. 열린 창에서 직접 끝낸 뒤 상품 페이지에서 캡처 버튼을 눌러 주세요.", { needLogin: true });
        } else done(resolve, tabId);
      });
    };
    let last = Date.now();
    const iv = setInterval(() => {
      if (job && job.cancelled) return done(reject, new Error("CANCELLED"));
      if (Date.now() - last > 60000) {
        last = Date.now();
        progress(ask, { needPick: true }); // 사이트가 기다리다 멈추지 않게 1분마다 알린다
      }
    }, 500);
    const to = setTimeout(() => done(reject, new Error("PICK_TIMEOUT")), PICK_TIMEOUT);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.runtime.onMessage.addListener(onMsg);
  });
}

/** 네이버쇼핑 검색·가격비교 화면에서 쿠팡 상품을 숨긴다 (쿠팡은 자동 캡처를 막아 두어서) */
function hideCoupang() {
  if (!/(^|\.)shopping\.naver\.com$/.test(location.hostname) && !/localhost|127\.0\.0\.1/.test(location.hostname)) return;
  if (window.__cpxHideCoupang) return;
  window.__cpxHideCoupang = true;
  let hidden = 0;
  const isMark = (x) => {
    if (x.tagName === "IMG") return (x.getAttribute("alt") || "").trim() === "쿠팡";
    if (x.tagName === "A" && /coupang\.com/.test(x.href)) return true;
    return !x.children.length && x.textContent.trim() === "쿠팡";
  };
  const sweep = () => {
    for (const x of document.querySelectorAll('img[alt="쿠팡"], a[href*="coupang.com"], span, em, a, div, td')) {
      if (!isMark(x)) continue;
      const card = x.closest("li") || x.closest("tr") || x.closest('[class*="item"]');
      if (!card || card.dataset.cpxHidden || card === document.body) continue;
      card.dataset.cpxHidden = "1";
      card.style.display = "none";
      hidden++;
    }
    if (hidden) {
      const f = document.getElementById("__cpx_bar")?.shadowRoot?.querySelector(".foot");
      if (f) {
        f.hidden = false;
        f.textContent = `쿠팡 상품 ${hidden}개는 접속이 자주 막혀서 숨겼어요. 쿠팡 링크를 직접 넣으면 캡처할 수 있어요.`;
      }
    }
  };
  sweep();
  let t = 0;
  new MutationObserver(() => {
    clearTimeout(t);
    t = setTimeout(sweep, 200);
  }).observe(document.documentElement, { childList: true, subtree: true });
}

/** 캡처용 창 오른쪽 위에 안내 카드를 띄운다. 페이지 종류(검색·가격비교·쿠팡·상품)에 따라 안내와 버튼이 바뀐다 */
function showCaptureBar() {
  const ID = "__cpx_bar";
  document.getElementById(ID)?.remove();
  document.getElementById("__cpx_banner")?.remove();
  const host = document.createElement("div");
  host.id = ID;
  host.style.cssText = "position:fixed;top:16px;right:16px;z-index:2147483647;all:initial;";
  host.style.setProperty("position", "fixed");
  host.style.setProperty("top", "16px");
  host.style.setProperty("right", "16px");
  host.style.setProperty("z-index", "2147483647");
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>
    :host{ all:initial; }
    .card{ box-sizing:border-box; width:320px; background:#fff; color:#1F1E1B; border-radius:16px; box-shadow:0 12px 32px rgba(0,0,0,.18), 0 0 0 1px rgba(0,0,0,.06);
      font-family:-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Pretendard","Malgun Gothic",sans-serif; overflow:hidden; }
    .head{ display:flex; align-items:center; justify-content:space-between; padding:12px 16px; background:#F4F3EE; font-size:13px; font-weight:700; color:#55534C; }
    .head .min{ border:0; background:none; font:inherit; color:#77756D; cursor:pointer; padding:2px 4px; border-radius:6px; }
    .head .min:hover{ background:#E6E4DC; }
    .body{ padding:16px 18px 18px; }
    .tag{ display:inline-block; font-size:12px; font-weight:700; padding:3px 9px; border-radius:999px; margin-bottom:8px; background:#E3F4EE; color:#0B6E59; }
    .title{ font-size:17px; font-weight:800; line-height:1.4; margin:0 0 6px; word-break:keep-all; }
    .desc{ font-size:14px; line-height:1.6; color:#4A4842; margin:0; word-break:keep-all; }
    .go{ display:block; width:100%; margin-top:14px; border:0; border-radius:12px; background:#0E8069; color:#fff; font:inherit; font-size:16px; font-weight:800; padding:14px 0; cursor:pointer; }
    .go:hover{ background:#0B6E59; }
    .go:focus-visible, .min:focus-visible{ outline:3px solid #8FD3BF; outline-offset:2px; }
    .msg{ margin:12px 0 0; font-size:13px; line-height:1.5; font-weight:600; color:#8A5A00; background:#FFF6E0; border-radius:10px; padding:9px 11px; }
    .foot{ margin:12px 0 0; font-size:12px; line-height:1.5; color:#77756D; }
    .warn .tag{ background:#FFF0D6; color:#8A5A00; }
    .stop .tag{ background:#FCE4E2; color:#A3261B; }
    .card.small .body{ display:none; }
    [hidden]{ display:none !important; }
  </style>
  <div class="card" role="dialog" aria-label="광고 소재 도우미 안내">
    <div class="head"><span>📋 광고 소재 도우미</span><button class="min" type="button" aria-expanded="true">접기</button></div>
    <div class="body">
      <span class="tag"></span>
      <p class="title"></p>
      <p class="desc"></p>
      <button class="go" type="button">📸 이 페이지 캡처하기</button>
      <p class="msg" hidden></p>
      <p class="foot" hidden></p>
    </div>
  </div>`;
  const $ = (s) => root.querySelector(s);
  const isVerify = () => {
    if ([...document.querySelectorAll("iframe")].some((f) => /captcha|turnstile|challenges\.cloudflare|hcaptcha|recaptcha/i.test(f.src || ""))) return true;
    const txt = (document.body ? document.body.innerText : "").slice(0, 3000);
    return txt.replace(/\s+/g, "").length < 1500 && /보안\s?확인|자동\s?입력\s?방지|로봇이\s?아닙니다|사람입니다|사람인지\s?확인|not\s?a\s?robot|verify\s?you\s?are\s?human|captcha/i.test(txt);
  };
  const isDenied = () => {
    const txt = (document.body ? document.body.innerText : "").slice(0, 3000);
    return txt.replace(/\s+/g, "").length < 1500 && /access\s?denied|don't\s?have\s?permission\s?to\s?access|접근이\s?거부|접속이\s?일시적으로\s?제한/i.test(txt);
  };
  const kind = () => {
    const h = location.hostname, path = location.pathname;
    if (isDenied()) return "denied";
    if (isVerify()) return "verify";
    const naverish = /(^|\.)shopping\.naver\.com$/.test(h) || /^(localhost|127\.0\.0\.1)$/.test(h);
    if (naverish && /\/catalog\//.test(path)) return "catalog";
    if (naverish && /\/(search|ns\/search)/.test(path)) return "search";
    return "product";
  };
  const STATES = {
    search: { cls: "", tag: "1단계 · 상품 고르기", title: "광고할 상품을 눌러 주세요", desc: "스마트스토어나 브랜드 공식몰 상품을 고르면 상세페이지가 가장 잘 나와요.", go: false },
    catalog: { cls: "warn", tag: "가격비교 페이지", title: "판매처를 하나 골라 주세요", desc: "여기는 여러 판매처를 모은 가격비교 페이지라 상세페이지가 다 나오지 않아요. 아래 판매처 목록에서 브랜드 공식몰이나 스마트스토어를 눌러 주세요.", go: false },
    denied: { cls: "stop", tag: "접속이 막힘", title: "사이트가 접속을 막았어요", desc: "새로고침하거나 잠시 뒤 다시 열어 보세요. 계속 막히면 같은 제품의 다른 판매처 링크를 쓰거나, 상세페이지 스크린샷을 올려 주세요.", go: false },
    verify: { cls: "warn", tag: "보안 확인", title: "‘사람입니다’를 직접 눌러 주세요", desc: "보안 확인은 도우미가 대신 누를 수 없어요. 확인을 마치면 이 안내가 저절로 바뀌고, 이어서 상품을 고르면 돼요. 창을 닫지 마세요.", go: false },
    product: { cls: "", tag: "2단계 · 캡처하기", title: "이 상품이 맞나요?", desc: "광고할 상품의 상세페이지가 맞으면 아래 버튼을 눌러 주세요. 누르기 전에는 다른 페이지를 둘러봐도 캡처하지 않아요.", go: true },
  };
  let shown = "";
  const render = () => {
    const k = kind();
    if (k === shown) return;
    shown = k;
    const st = STATES[k];
    $(".card").className = "card " + st.cls + ($(".card").classList.contains("small") ? " small" : "");
    $(".tag").textContent = st.tag;
    $(".title").textContent = st.title;
    $(".desc").textContent = st.desc;
    $(".go").hidden = !st.go;
    $(".msg").hidden = true;
  };
  $(".go").onclick = () => {
    $(".msg").hidden = false;
    $(".msg").textContent = "확인하는 중…";
    chrome.runtime.sendMessage({ source: "cpx-bar", type: "go" });
  };
  $(".min").onclick = () => {
    const small = $(".card").classList.toggle("small");
    $(".min").textContent = small ? "펼치기" : "접기";
    $(".min").setAttribute("aria-expanded", String(!small));
  };
  render();
  setInterval(render, 700); // 스마트스토어처럼 새로고침 없이 주소가 바뀌는 사이트 대비
  document.documentElement.appendChild(host);
}

/** 안내 카드에 짧은 알림을 띄운다 (예: 로그인 화면이에요) */
function barMessage(text) {
  const r = document.getElementById("__cpx_bar")?.shadowRoot;
  if (!r) return;
  const m = r.querySelector(".msg");
  m.hidden = false;
  m.textContent = text;
}

/** 브랜드명·제품명 단어가 모두 들어간 상품만 자동으로 고른다. 애매하면 null → 사람에게 묻는다 */
function choose(list, brand, product) {
  const compact = (s) => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  const words = `${brand} ${product}`.split(/\s+/).map(compact).filter(Boolean);
  if (!words.length) return null;
  const b = compact(brand);
  const scored = list
    .map((c) => {
      const t = compact(c.title);
      const hit = words.filter((w) => t.includes(w)).length;
      const store = /smartstore\.naver\.com|brand\.naver\.com/.test(c.url) ? 1 : 0;
      return { ...c, score: hit / words.length, brandOk: !b || t.includes(b), store };
    })
    .filter((c) => c.score === 1 && c.brandOk && !c.coupang && !/\/catalog\//.test(c.url))
    .sort((x, y) => Number(x.ad) - Number(y.ad) || y.store - x.store);
  return scored[0] || null;
}

// ---------------------------------------------------------------- 페이지 안에서 실행되는 함수들 ----
// (chrome.scripting으로 주입되므로 바깥 변수를 쓰지 않는다)

function findCandidates() {
  const out = [];
  const isCoupangCard = (el) => {
    const card = el && (el.closest("li") || el.closest('[class*="item"]'));
    if (!card) return false;
    return /coupang\.com/.test(card.innerHTML) || [...card.querySelectorAll("img[alt], span, a, em, div")].some((x) => (x.getAttribute("alt") || (x.children.length ? "" : x.textContent) || "").trim() === "쿠팡");
  };
  const seen = new Set();
  const add = (title, url, ad, coupang = false) => {
    title = String(title || "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
    if (title.length < 4 || !/^https?:/.test(url) || seen.has(url)) return;
    seen.add(url);
    out.push({ title: title.slice(0, 120), url, ad: Boolean(ad), coupang: Boolean(coupang) || /coupang\.com/.test(url) });
  };
  // 1) 페이지에 들어 있는 데이터(JSON)에서 상품 찾기 — 화면 모양이 바뀌어도 잘 버틴다
  const walk = (o, depth) => {
    if (!o || typeof o !== "object" || depth > 14) return;
    if (Array.isArray(o)) return o.forEach((x) => walk(x, depth + 1));
    const title = o.productTitle || o.productName;
    const url = o.crUrl || o.mallProductUrl || o.productUrl || o.mallPcUrl;
    const mall = String(o.mallName || o.mallNm || "") + " " + String(o.mallProductUrl || o.mallPcUrl || "");
    if (typeof title === "string" && typeof url === "string") add(title, url, o.adId || o.isAd, /쿠팡|coupang/i.test(mall));
    for (const k in o) walk(o[k], depth + 1);
  };
  for (const s of document.querySelectorAll('script#__NEXT_DATA__, script[type="application/json"]')) {
    try {
      walk(JSON.parse(s.textContent), 0);
    } catch {
      /* 무시 */
    }
  }
  // 2) 화면의 상품 링크에서 찾기
  const GOOD = /smartstore\.naver\.com|brand\.naver\.com|shopping\.naver\.com\/(catalog|window-products)|cr\d?\.shopping\.naver\.com|adcr\.naver\.com|\/product\//;
  for (const a of document.querySelectorAll("a[href]")) {
    if (!GOOD.test(a.href)) continue;
    const img = a.querySelector("img");
    const t = a.getAttribute("title") || (a.innerText || "").split("\n")[0] || (img && img.alt) || "";
    add(t, a.href, /adcr\.naver\.com/.test(a.href), isCoupangCard(a));
  }
  return out.slice(0, 100);
}

async function preparePage() {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clicked = new Set();
  // '상세정보 펼치기·더보기·전체 보기' 같은 버튼 누르기 (리뷰·문의 더보기는 누르지 않는다)
  const RE = /((상세|상품|제품|설명|이미지|정보)[^\n]{0,8}(펼치기|펼쳐|더\s?보기|전체\s?보기|자세히\s?보기|열기)|^(펼치기|펼쳐\s?보기|상세\s?보기|전체\s?보기)\s*[▼∨⌄+]?$)/;
  const SKIP = /(리뷰|후기|문의|Q\s?&\s?A|댓글|평점|쿠폰|혜택|배송|교환|반품)/;
  const TAB = /^(상세\s?정보|상품\s?정보|상품\s?상세|상세\s?설명|상품\s?설명)$/;
  const clickExpanders = () => {
    let n = 0;
    for (const b of document.querySelectorAll("button,a,[role=button],[role=tab],summary,span[onclick],div[onclick]")) {
      if (clicked.has(b) || !b.offsetParent) continue;
      const t = (b.innerText || b.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
      if (!t || t.length > 25 || SKIP.test(t) || !(RE.test(t) || TAB.test(t))) continue;
      const href = b.getAttribute && b.getAttribute("href");
      if (b.tagName === "A" && href && !href.startsWith("#") && !href.startsWith("javascript")) continue; // 다른 페이지로 가는 링크는 누르지 않는다
      clicked.add(b);
      try {
        b.click();
        n++;
      } catch {
        /* 무시 */
      }
    }
    return n;
  };
  // 높이를 줄여 접어 둔 상세 영역, 안쪽 스크롤 상자를 끝까지 펼친다
  const unclamp = () => {
    for (const el of document.querySelectorAll("div,section,article,ul,td")) {
      if (el.scrollHeight < el.clientHeight + 200 || !el.querySelector("img,iframe")) continue;
      const cs = getComputedStyle(el);
      if (!/(hidden|auto|scroll|clip)/.test(cs.overflowY) && cs.maxHeight === "none") continue;
      if (el === document.body || el === document.documentElement) continue;
      el.style.setProperty("max-height", "none", "important");
      el.style.setProperty("height", "auto", "important");
      el.style.setProperty("overflow", "visible", "important");
    }
  };
  // 늦게 불러오는 이미지를 바로 불러오게
  const eager = () => {
    for (const img of document.images) {
      img.loading = "eager";
      const lazy = img.dataset.src || img.dataset.original || img.dataset.lazySrc || img.dataset.lazy || img.getAttribute("ec-data-src");
      if (lazy && (!img.src || /data:image|blank|spacer|loading|placeholder/i.test(img.src))) img.src = lazy;
    }
  };
  // 같은 사이트 안의 상세 iframe은 내용 높이만큼 늘린다 (11번가·G마켓 등)
  const growFrames = () => {
    for (const f of document.querySelectorAll("iframe")) {
      try {
        const d = f.contentDocument;
        if (!d || !d.body) continue;
        const h = Math.max(d.documentElement.scrollHeight, d.body.scrollHeight);
        if (h > f.clientHeight + 50) f.style.setProperty("height", h + "px", "important");
        for (const img of d.images) img.loading = "eager";
      } catch {
        /* 다른 사이트 iframe은 건드릴 수 없다 */
      }
    }
  };
  const scrollToEnd = async (limit) => {
    const t0 = Date.now();
    while (Date.now() - t0 < limit) {
      window.scrollBy(0, Math.round(window.innerHeight * 0.9));
      await sleep(180);
      const h = document.documentElement.scrollHeight;
      if (window.innerHeight + window.scrollY >= h - 5) {
        await sleep(800);
        if (document.documentElement.scrollHeight === h) break;
      }
    }
  };

  // 펼치기 → 스크롤(늦게 생기는 버튼까지) 를 몇 번 반복한다
  for (let round = 0; round < 3; round++) {
    const n = clickExpanders();
    await sleep(n ? 1200 : 300);
    unclamp();
    eager();
    growFrames();
    await scrollToEnd(round === 0 ? 30000 : 15000);
    unclamp();
    growFrames();
    if (round > 0 && !clickExpanders()) break;
    await sleep(800);
  }
  eager();
  const t1 = Date.now();
  while (Date.now() - t1 < 8000 && [...document.images].some((i) => !i.complete && i.offsetParent)) await sleep(250);
  window.scrollTo(0, 0);
  await sleep(600);
  let frameText = "";
  for (const f of document.querySelectorAll("iframe")) {
    try {
      frameText += "\n" + (f.contentDocument.body.innerText || "");
    } catch {
      /* 무시 */
    }
  }
  // 페이지에 적힌 브랜드명·상품명 (제목이 쇼핑몰 이름뿐인 곳을 위해)
  const names = (() => {
    const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();
    let brand = "", name = "";
    // 1) 구조화 데이터 (JSON-LD Product)
    for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const walk = (o) => {
          if (!o || typeof o !== "object") return;
          if (Array.isArray(o)) return o.forEach(walk);
          if (o["@graph"]) walk(o["@graph"]);
          const t = [].concat(o["@type"] || []);
          if (t.includes("Product")) {
            name = name || clean(o.name);
            const b = o.brand;
            brand = brand || clean(typeof b === "string" ? b : b && b.name);
          }
        };
        walk(JSON.parse(s.textContent));
      } catch {
        /* 무시 */
      }
    }
    const meta = (sel) => clean((document.querySelector(sel) || {}).content);
    brand = brand || meta('meta[property="product:brand"]') || meta('meta[name="brand"]');
    const NOISE = /(로그인|회원가입|검색|장바구니|카트|쿠폰|배송|판매가|정가|할인|적립|리뷰|후기|공유|찜|구매하기|바로구매|선택|옵션|이벤트|랭킹|신상|매거진|카테고리|메뉴|홈)/;
    const skipArea = (el) => el.closest('header, nav, footer, [class*="gnb" i], [class*="menu" i], [class*="banner" i], [class*="header" i], [class*="footer" i], [class*="recommend" i], [class*="related" i]');
    const topOf = (el) => el.getBoundingClientRect().top + window.scrollY;
    // 2) 상품명: 페이지 위쪽에서 가장 크게 쓰인 짧은 글
    if (!name) {
      let best = null;
      for (const el of document.querySelectorAll("h1, h2, h3, p, div, span, strong, b, dt, dd")) {
        if (el.querySelector("img, input, button, ul, li, table")) continue;
        const raw = el.innerText || "";
        const t = clean(raw);
        if (t.length < 4 || t.length > 90 || raw.split("\n").filter((x) => x.trim()).length > 4) continue;
        const r = el.getBoundingClientRect();
        if (!r.width || r.width < 60 || topOf(el) > 1800) continue;
        if (NOISE.test(t) || /^[\d,.\s%원₩+]+$/.test(t) || /\d{1,3}(,\d{3})+\s*원?$/.test(t)) continue;
        if (skipArea(el)) continue;
        const cs = getComputedStyle(el);
        const score = (parseFloat(cs.fontSize) || 0) * ((parseInt(cs.fontWeight, 10) || 400) >= 600 ? 1.15 : 1) + (el.tagName === "H1" ? 6 : 0);
        if (!best || score > best.score + 0.01) best = { score, t, el };
      }
      if (best) name = best.t;
    }
    // 3) 브랜드: brand가 붙은 요소, 또는 '브랜드명 >' 줄
    if (!brand) {
      for (const el of document.querySelectorAll('[class*="brand" i], [id*="brand" i]')) {
        const raw = (el.innerText || "").trim();
        const t = clean(raw).replace(/\s*[>›〉]+$/, "");
        if (t.length >= 2 && t.length <= 24 && !raw.includes("\n") && topOf(el) < 2000 && !skipArea(el) && !NOISE.test(t)) {
          brand = t;
          break;
        }
      }
    }
    if (!brand) {
      const lines = (document.body.innerText || "").split("\n").map(clean).filter(Boolean).slice(0, 150);
      for (let i = 0; i < lines.length - 1; i++) {
        const m = lines[i].match(/^(.{2,24}?)\s*[>›〉]$/);
        if (m && !NOISE.test(m[1]) && (!name || name.includes(lines[i + 1].slice(0, 6)))) {
          brand = m[1];
          if (!name) name = lines[i + 1];
          break;
        }
      }
    }
    return { brand: brand.slice(0, 40), name: name.slice(0, 120) };
    })();
  const og = document.querySelector('meta[property="og:title"]');
  return {
    names,
    title: (og && og.content) || document.title,
    url: location.href,
    text: ((document.body.innerText || "") + frameText).replace(/\n{3,}/g, "\n\n").slice(0, 30000),
  };
}

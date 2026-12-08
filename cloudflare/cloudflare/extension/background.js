// 카피 기획 캡처 도우미 — 상품 찾기 → 상세페이지 펼치기·스크롤 → 전체 캡처 → 사이트로 보내기
// 모든 작업은 사용자의 크롬에서 일어난다 (서버로 보내는 것 없음). 결과는 요청한 카피 기획 탭으로만 돌려준다.

const CHUNK = 3000; // 캡처 한 장의 세로 길이(px)
const MAX_HEIGHT = 40000; // 너무 긴 페이지는 위에서부터 여기까지만
const MAX_WIDTH = 1400;
const PICK_TIMEOUT = 3 * 60 * 1000; // 사람이 상품을 고를 때 기다리는 시간
const LOGIN_TIMEOUT = 5 * 60 * 1000; // 사람이 로그인·보안 확인을 할 때 기다리는 시간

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
  job = { id: msg.id, appTabId: sender.tab.id, appWinId: sender.tab.windowId, appUrl: sender.tab.url || "", winId: null, cancelled: false, newTabs: [] };
  runJob(msg).finally(() => {
    job = null;
  });
});

// 캡처용 창에서 사람이 먼저 상품을 눌러 새 탭이 생기면 기억해 둔다 (안내가 뜨기 전에 눌러도 놓치지 않게)
chrome.tabs.onCreated.addListener((tab) => {
  if (job && job.winId && tab.windowId === job.winId) job.newTabs.push(tab.id);
});

function checkCancel() {
  if (job && job.cancelled) throw new Error("CANCELLED");
}

async function runJob(msg) {
  const brand = String(msg.brand || "").trim();
  const product = String(msg.product || "").trim();
  let attachedTab = null;
  try {
    let productTabId;
    if (msg.url) {
      progress("상품 페이지를 여는 중…");
      productTabId = await openWindow(msg.url);
    } else {
      const local = /^http:\/\/(localhost|127\.0\.0\.1):8787\//.test(job.appUrl);
      const searchUrl = local && msg.searchUrl ? msg.searchUrl : `https://search.shopping.naver.com/search/all?query=${encodeURIComponent(`${brand} ${product}`.trim())}`;
      progress("네이버쇼핑에서 상품을 찾는 중…");
      const searchTabId = await openWindow(searchUrl);
      await waitHuman(searchTabId);
      await sleep(1500); // 검색 결과가 그려질 시간
      checkCancel();
      const [{ result: list = [] } = {}] = await chrome.scripting.executeScript({ target: { tabId: searchTabId }, func: findCandidates });
      const pick = choose(list || [], brand, product);
      const searchMoved = await chrome.tabs.get(searchTabId).then((t) => new URL(t.url).pathname !== new URL(searchUrl).pathname).catch(() => false);
      if (job.newTabs.length || searchMoved) {
        // 사람이 이미 상품을 눌렀으면 그 상품으로 진행한다
        productTabId = job.newTabs.length ? job.newTabs[job.newTabs.length - 1] : searchTabId;
        progress("고른 상품 페이지를 여는 중…");
        await chrome.tabs.update(productTabId, { active: true });
        await waitLoaded(productTabId);
      } else if (pick) {
        progress(`‘${pick.title}’ 상품을 찾았어요. 상세페이지를 여는 중…`);
        await chrome.tabs.update(searchTabId, { url: pick.url });
        productTabId = searchTabId;
        await waitLoaded(productTabId);
      } else {
        const picked = waitUserPick(searchTabId, searchUrl); // 안내를 띄우기 전에 먼저 기다리기 시작한다
        progress("어떤 상품인지 확실하지 않아요. 열린 네이버쇼핑 창에서 광고할 상품을 한 번 눌러 주세요.", { needPick: true });
        await chrome.windows.update(job.winId, { focused: true });
        await chrome.scripting.executeScript({ target: { tabId: searchTabId }, func: showBanner, args: ["광고할 상품을 눌러 주세요 — 누르면 카피 기획 도우미가 이어서 캡처해요"] }).catch(() => {});
        productTabId = await picked;
        progress("상품 페이지를 여는 중…");
        await chrome.tabs.update(productTabId, { active: true });
        await waitLoaded(productTabId);
      }
    }
    checkCancel();
    await waitHuman(productTabId); // 로그인·보안 확인 화면이면 사람이 끝낼 때까지 기다린다 (그 화면을 캡처하지 않게)
    checkCancel();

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
      text: info.text,
      shots,
      truncated: Math.ceil(size.height) > MAX_HEIGHT,
    });
  } catch (e) {
    const m = String((e && e.message) || e);
    let error = "캡처하지 못했어요: " + m.slice(0, 160);
    if (m === "CANCELLED") error = "캡처를 멈췄어요.";
    else if (m.startsWith("LOGIN_TIMEOUT")) error = "5분 동안 로그인(보안 확인)이 끝나지 않아서 멈췄어요. 로그인한 뒤 다시 눌러 주세요.";
    else if (m.startsWith("PICK_TIMEOUT")) error = "3분 동안 상품을 고르지 않아서 멈췄어요. 다시 눌러 주세요.";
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
        return (pw && short) || /보안\s?확인|자동\s?입력\s?방지|로봇이\s?아닙니다|captcha|접속이\s?일시적으로\s?제한/i.test(txt) && short;
      },
    })
    .catch(() => [{}]);
  return Boolean(result);
}

/** 로그인·보안 확인 화면이면 안내하고, 사람이 끝내서 화면이 바뀔 때까지 기다린다 */
async function waitHuman(tabId) {
  if (!(await isBlocked(tabId))) return;
  progress("로그인(또는 보안 확인)이 필요해요. 열린 창에서 직접 해 주세요 — 끝나면 이어서 캡처해요.", { needLogin: true });
  await chrome.windows.update(job.winId, { focused: true }).catch(() => {});
  await chrome.tabs.update(tabId, { active: true }).catch(() => {});
  await chrome.scripting.executeScript({ target: { tabId }, func: showBanner, args: ["로그인(보안 확인)을 끝내 주세요 — 끝나면 카피 기획 도우미가 이어서 캡처해요"] }).catch(() => {});
  const t0 = Date.now();
  let lastPing = t0;
  while (true) {
    checkCancel();
    if (Date.now() - t0 > LOGIN_TIMEOUT) throw new Error("LOGIN_TIMEOUT");
    await sleep(1500);
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) throw new Error("창이 닫혔어요. 다시 눌러 주세요.");
    if (tab.status !== "complete") continue;
    if (!(await isBlocked(tabId))) break;
    if (Date.now() - lastPing > 60000) {
      lastPing = Date.now();
      progress("아직 로그인(보안 확인) 화면이에요. 끝나면 이어서 캡처해요.", { needLogin: true });
    }
  }
  progress("로그인이 끝났어요. 이어서 진행할게요…");
  await waitLoaded(tabId);
}

/** 사람이 검색 결과에서 상품을 누를 때까지 기다린다 (새 탭으로 열리거나, 같은 탭에서 이동) */
function waitUserPick(searchTabId, searchUrl) {
  const searchPath = new URL(searchUrl).pathname;
  return new Promise((resolve, reject) => {
    const done = (fn, v) => {
      chrome.tabs.onCreated.removeListener(onCreated);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      clearInterval(iv);
      clearTimeout(to);
      fn(v);
    };
    // 상품을 누르면 보통 새 탭이 열린다. 여는 탭 정보가 빠지는 경우가 있어 '캡처용 창에 새로 생긴 탭'도 받는다
    const onCreated = (tab) => {
      if (tab.openerTabId === searchTabId || (job && tab.windowId === job.winId)) done(resolve, tab.id);
    };
    const onUpdated = (tabId, change) => {
      if (tabId !== searchTabId || !change.url) return;
      try {
        if (new URL(change.url).pathname !== searchPath) done(resolve, searchTabId);
      } catch {
        /* 무시 */
      }
    };
    const iv = setInterval(() => {
      if (job && job.cancelled) done(reject, new Error("CANCELLED"));
    }, 500);
    const to = setTimeout(() => done(reject, new Error("PICK_TIMEOUT")), PICK_TIMEOUT);
    chrome.tabs.onCreated.addListener(onCreated);
    chrome.tabs.onUpdated.addListener(onUpdated);
  });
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
    .filter((c) => c.score === 1 && c.brandOk)
    .sort((x, y) => Number(x.ad) - Number(y.ad) || y.store - x.store);
  return scored[0] || null;
}

// ---------------------------------------------------------------- 페이지 안에서 실행되는 함수들 ----
// (chrome.scripting으로 주입되므로 바깥 변수를 쓰지 않는다)

function findCandidates() {
  const out = [];
  const seen = new Set();
  const add = (title, url, ad) => {
    title = String(title || "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
    if (title.length < 4 || !/^https?:/.test(url) || seen.has(url)) return;
    seen.add(url);
    out.push({ title: title.slice(0, 120), url, ad: Boolean(ad) });
  };
  // 1) 페이지에 들어 있는 데이터(JSON)에서 상품 찾기 — 화면 모양이 바뀌어도 잘 버틴다
  const walk = (o, depth) => {
    if (!o || typeof o !== "object" || depth > 14) return;
    if (Array.isArray(o)) return o.forEach((x) => walk(x, depth + 1));
    const title = o.productTitle || o.productName;
    const url = o.crUrl || o.mallProductUrl || o.productUrl || o.mallPcUrl;
    if (typeof title === "string" && typeof url === "string") add(title, url, o.adId || o.isAd);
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
    add(t, a.href, /adcr\.naver\.com/.test(a.href));
  }
  return out.slice(0, 100);
}

function showBanner(text) {
  const id = "__cpx_banner";
  if (document.getElementById(id)) return;
  const d = document.createElement("div");
  d.id = id;
  d.textContent = "📋 " + text;
  d.style.cssText =
    "position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#12997C;color:#fff;padding:14px 22px;border-radius:999px;font:700 15px/1.4 sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.25);";
  document.body.appendChild(d);
}

async function preparePage() {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // '상세정보 펼쳐보기' 같은 버튼 누르기
  const RE = /(상세\s?정보\s?(펼쳐|더\s?보기)|상품\s?정보\s?(펼쳐|더\s?보기)|상세\s?설명\s?(펼쳐|더\s?보기)|상세\s?이미지\s?더\s?보기|펼쳐\s?보기)/;
  for (const b of document.querySelectorAll("button,a,[role=button]")) {
    const t = (b.innerText || "").replace(/\s+/g, " ").trim();
    if (t.length < 25 && RE.test(t)) {
      const href = b.getAttribute && b.getAttribute("href");
      if (b.tagName === "A" && href && !href.startsWith("#") && !href.startsWith("javascript")) continue; // 다른 페이지로 가는 링크는 누르지 않는다
      try {
        b.click();
      } catch {
        /* 무시 */
      }
    }
  }
  await sleep(1000);
  // 아래쪽 이미지까지 불러오도록 끝까지 천천히 스크롤
  const t0 = Date.now();
  while (Date.now() - t0 < 20000) {
    window.scrollBy(0, Math.round(window.innerHeight * 0.85));
    await sleep(200);
    const h = document.documentElement.scrollHeight;
    if (window.innerHeight + window.scrollY >= h - 5) {
      await sleep(800);
      if (document.documentElement.scrollHeight === h) break;
    }
  }
  const t1 = Date.now();
  while (Date.now() - t1 < 6000 && [...document.images].some((i) => !i.complete)) await sleep(250);
  window.scrollTo(0, 0);
  await sleep(600);
  const og = document.querySelector('meta[property="og:title"]');
  return {
    title: (og && og.content) || document.title,
    url: location.href,
    text: (document.body.innerText || "").replace(/\n{3,}/g, "\n\n").slice(0, 30000),
  };
}

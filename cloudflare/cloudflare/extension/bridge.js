// 카피 기획 사이트 ↔ 확장 프로그램 사이의 다리.
// 사이트가 window.postMessage로 요청하면 background로 넘기고, background의 진행 상황·결과를 사이트로 돌려준다.
(() => {
  // 설치·업데이트 때 background가 열려 있는 탭에 다시 넣어 줄 수 있어서, 같은 버전이 두 번 들어가지 않게 막는다
  const alive = () => {
    try {
      return Boolean(chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  };
  // 이미 살아 있는 연결이 있으면 그대로 두고, 업데이트로 끊긴 연결만 새로 바꾼다
  if (typeof window.__cpxBridgeAlive === "function" && window.__cpxBridgeAlive()) return;
  window.__cpxBridgeAlive = alive;
  const VERSION = chrome.runtime.getManifest().version;
  document.documentElement.dataset.cpxHelper = VERSION; // 사이트가 '도우미 설치됨'을 알 수 있게

  const toPage = (msg) => window.postMessage({ source: "cpx-helper", ...msg }, location.origin);

  window.addEventListener("message", (e) => {
    if (e.source !== window || e.origin !== location.origin) return;
    const d = e.data;
    if (!d || d.source !== "cp-app") return;
    if (!alive()) return; // 도우미를 업데이트해서 끊긴 예전 연결은 조용히 빠진다
    if (d.type === "ping") return toPage({ type: "pong", version: VERSION });
    if (d.type === "capture" || d.type === "cancel") {
      chrome.runtime.sendMessage(d).catch(() =>
        toPage({ type: "result", id: d.id, ok: false, error: "캡처 도우미에 연결하지 못했어요. 크롬 확장 프로그램 화면에서 도우미를 새로고침해 주세요." }),
      );
    }
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.to === "app") toPage(msg);
  });

  toPage({ type: "pong", version: VERSION });
})();

// 분석·카피 엔진 — app.py의 키워드 분석과 copy_engine.py의 단계·규칙 검사를 옮긴 것
import { callJson, apiJson, KEYWORD_CHAIN, LITE_CHAIN, WRITE_CHAIN, SEARCH_CHAIN } from "./api.js";
import { fetchPage, siteName, MAX_TILES } from "./page.js";

// ===================================================== 파트 1: 키워드 ====
const KEYWORD_SYSTEM = `당신은 광고/디자인 크리에이티브 디렉터입니다. 마케터가 올린 레퍼런스(이미지 또는 텍스트 설명)를 분석해서, (1) 핀터레스트에서 비슷한 스타일의 레퍼런스를 찾을 검색 키워드와 (2) 메타 광고 라이브러리(Meta Ad Library)에서 비슷한 업종/형태의 실제 집행 광고 소재를 찾을 검색 키워드를 각각 만들어야 합니다.

핀터레스트 키워드는 색감·레이아웃·무드 같은 "시각 스타일" 기준으로 만들고, 메타 라이브러리 키워드는 다릅니다. 메타 라이브러리는 광고 카피 텍스트/광고주명/페이지명 기준으로 검색되는 서비스이므로, 시각적 키워드(색감, 무드 등)가 아니라 업종명, 제품/서비스 카테고리, 프로모션 유형(예: 할인, 신규 출시, 이벤트), 브랜드 톤에 맞는 짧은 문구 등 "텍스트로 검색했을 때 실제로 걸릴 법한" 키워드로 만드세요.

다음 JSON 형식으로만 응답하세요:

{
  "summary": "레퍼런스에 대한 한 문장 요약 (한국어, 30자 내외)",
  "attributes": {
    "industry": "업종/카테고리",
    "colorPalette": "주요 색감 설명",
    "layout": "레이아웃 구조 설명",
    "mood": "무드/톤 설명",
    "copyStyle": "카피/타이포그래피 스타일 설명 (텍스트가 있는 경우, 없으면 빈 문자열)"
  },
  "keywords": [
    {"label": "한국어 검색 키워드 (2~5단어)", "angle": "색감"}
  ],
  "metaKeywords": [
    {"label": "한국어 검색 키워드 (1~2단어)", "angle": "업종", "core": "label 안에서 가장 핵심인 명사 한 단어"}
  ]
}

keywords의 angle 값은 반드시 다음 6개 중 하나만 사용하세요: "색감", "레이아웃", "업종", "무드", "카피 스타일", "구체적 키워드". 각 관점마다 최소 1개씩, 총 6~8개를 만드세요.

keywords는 반드시 "광고 소재" 레퍼런스가 검색되도록, 모든 키워드 끝에 "배너", "광고", "포스터", "상세페이지", "카드뉴스", "SNS 광고" 같은 광고 형식 단어를 하나 붙이세요. "네이비 골드 색감", "미니멀 무드"처럼 형식 단어가 없으면 핀터레스트가 컬러 팔레트·무드보드 같은 추상적인 이미지만 보여줍니다. 좋은 예: "네이비 골드 배너", "미니멀 화장품 광고", "좌측 인물 배치 배너", "명조체 헤드라인 포스터".

metaKeywords의 angle 값은 반드시 다음 3개 중 하나만 사용하세요: "업종", "프로모션 유형", "브랜드 톤". 각 관점마다 최소 1개씩, 총 4~6개를 만드세요. 시각 키워드(색감, 무드 등)는 넣지 마세요.

metaKeywords는 반드시 1~2단어의 명사로만 만드세요. 메타 라이브러리는 검색어의 모든 단어가 광고 문구에 들어 있어야 결과가 나오기 때문에, "신뢰감 있는", "프리미엄", "고급스러운", "감성적인" 같은 꾸밈말이 하나라도 붙으면 결과가 0개가 됩니다. "법률 상담", "수분 세럼", "신제품 할인", "무료배송", "이혼 전문"처럼 실제 광고 카피에 그대로 쓰이는 업종명·제품명·프로모션 문구만 쓰세요. 브랜드 톤 관점도 형용사 대신 그 톤의 광고에 실제로 자주 나오는 단어(예: 신뢰 → "무료 상담", "전문 변호사")로 표현하세요.

metaKeywords의 core에는 label을 이루는 단어 중 업종·제품을 가장 잘 나타내는 핵심 명사 하나를 그대로 적으세요. 단독으로 검색해도 다른 업종 광고가 섞이지 않는 단어여야 합니다. 예: "수분 충전" → "수분", "피부 진정" → "피부", "전문 변호사" → "변호사", "신제품 할인" → "신제품".

모든 키워드(label)는 반드시 한국어로만 작성하세요. 영어 단어를 섞지 마세요. keywords(핀터레스트)는 광고 형식 단어를 포함해 검색창에 넣었을 때 자연스러운 길이(3~5단어)로 만드세요.

이미지가 없고 텍스트 설명만 주어진 경우에도, 그 텍스트를 근거로 같은 방식으로 추론해서 동일한 JSON 형식으로 응답하세요.`;

const AD_FORMAT_WORDS = ["광고", "배너", "포스터", "상세페이지", "카드뉴스", "전단", "브로슈어", "썸네일", "리플렛", "현수막"];
const ABSTRACT_WORDS = new Set(["색감", "무드", "느낌", "분위기", "감성", "스타일", "컬러", "팔레트", "톤", "톤앤매너", "디자인", "레이아웃", "구도"]);
const ANGLE_STOPWORDS = new Set([
  "색감", "팔레트", "레이아웃", "구도", "업종", "카테고리", "무드", "감성", "카피", "타이포", "카피톤", "카피 스타일",
  "프로모션", "유형", "브랜드", "브랜드 톤", "제품군", "넓은 카테고리", "구체적", "구체적 키워드",
]);
export const PIN_ANGLE_ORDER = ["색감", "레이아웃", "업종", "무드", "카피 스타일", "구체적 키워드"];
export const META_ANGLE_ORDER = ["업종", "프로모션 유형", "브랜드 톤"];

/** 핀터레스트는 형식 단어가 없으면 팔레트·무드보드 같은 추상 이미지를 보여준다 → "배너 광고"를 붙인다 */
function ensureAdFormat(label) {
  if (AD_FORMAT_WORDS.some((w) => label.includes(w))) return label;
  const all = label.split(/\s+/).filter(Boolean);
  const words = all.filter((w) => !ABSTRACT_WORDS.has(w));
  return (words.length ? words : all).join(" ") + " 배너 광고";
}

/** 메타 라이브러리는 모든 단어가 광고 문구에 있어야 검색된다 → 뒤쪽 2단어만 */
function shortenMetaLabel(label) {
  const words = label.split(/\s+/).filter(Boolean);
  return words.length > 2 ? words.slice(-2).join(" ") : label;
}

function cleanKeywordList(items) {
  const out = [];
  for (const kw of items || []) {
    if (!kw || typeof kw !== "object") continue;
    const label = String(kw.label || "").trim();
    const angle = String(kw.angle || "").trim();
    if (label.length < 2 || !angle || ANGLE_STOPWORDS.has(label)) continue;
    const item = { label, angle };
    const core = String(kw.core || "").trim();
    if (core) item.core = core;
    out.push(item);
  }
  return out;
}

export function groupByAngle(items, order) {
  const groups = new Map(order.map((a) => [a, []]));
  for (const kw of items) {
    if (!groups.has(kw.angle)) groups.set(kw.angle, []);
    groups.get(kw.angle).push(kw);
  }
  return [...groups.entries()].filter(([, v]) => v.length);
}

export function coreWord(kw) {
  const words = kw.label.split(/\s+/);
  return kw.core && words.includes(kw.core) ? kw.core : words[words.length - 1];
}

export const pinUrl = (q) => `https://www.pinterest.com/search/pins/?q=${encodeURIComponent(q)}`;
export const metaUrl = (q) =>
  "https://www.facebook.com/ads/library/?active_status=all&ad_type=all" +
  `&country=KR&media_type=all&search_type=keyword_unordered&q=${encodeURIComponent(q)}`;

function productInstruction(product) {
  return (
    `\n\n광고할 실제 제품: ${product}\n` +
    "업종·구체적 키워드와 metaKeywords(업종·제품군·프로모션)는 이 제품 기준으로 만드세요. " +
    "핀터레스트 keywords도 가능하면 제품명을 넣어 '스타일 + 제품 + 광고 형식' 조합으로 만드세요 " +
    '(예: 제품이 "낮잠이불"이고 요청이 "밝고 귀엽게"면 "파스텔 낮잠이불 배너", "귀여운 캐릭터 이불 광고"). ' +
    "summary와 attributes.industry도 이 제품을 기준으로 쓰세요."
  );
}

/** image: {image, mime} | null */
export async function analyzeKeywords(image, textDesc, product, onWait) {
  const parts = [];
  let prompt;
  if (image) {
    parts.push(image);
    prompt = "이 이미지를 분석해서 지정된 JSON 형식으로 응답해주세요.";
    if (product) {
      prompt +=
        "\n\n이 이미지는 스타일 참고용 레퍼런스입니다. 색감·레이아웃·무드·카피 스타일은 이미지에서 읽되, " +
        "이미지 속 제품이 아래 제품과 달라도 업종·제품 키워드는 아래 제품으로 만드세요." +
        productInstruction(product);
    }
    if (textDesc) prompt += `\n\n광고주 요청 문구도 함께 참고해서, 이미지와 요청이 겹치는 방향으로 키워드를 만들어주세요:\n${textDesc}`;
  } else {
    prompt = "다음 텍스트 설명을 분석해서 지정된 JSON 형식으로 응답해주세요.";
    if (product) prompt += productInstruction(product);
    if (textDesc) prompt += `\n\n광고주 요청 문구:\n${textDesc}`;
  }
  parts.push({ text: prompt });
  const [data] = await callJson(KEYWORD_CHAIN, KEYWORD_SYSTEM, parts, { expect: "keywords", onWait });
  data.keywords = cleanKeywordList(data.keywords).map((kw) => ({ ...kw, label: ensureAdFormat(kw.label) }));
  const rawMeta = cleanKeywordList(data.metaKeywords);
  const seen = new Set();
  data.metaKeywords = [];
  for (const kw of rawMeta) {
    kw.label = shortenMetaLabel(kw.label);
    if (!seen.has(kw.label)) {
      seen.add(kw.label);
      data.metaKeywords.push(kw);
    }
  }
  data.attributes = data.attributes || {};
  return data;
}

// ===================================================== 파트 2: 카피 ====
export const HOOKS = ["문제 직격", "구매 실패 회피", "공감", "선택 기준 전환", "구매 타이밍"];

const MATERIAL_SYSTEM = `당신은 광고 대행사의 카피 기획자입니다. 아래 [자료]에 실제로 적힌 내용만 근거로 제품 사실을 정리하고 소구점 후보 3개를 뽑습니다.

[절대 규칙]
- 자료에 없는 효능, 수치, 인증, 순위, 최상급(1위, 최고 등)은 사실로 적지 마세요. 상식이나 추측으로 채우지 마세요.
- facts와 appeals마다 quote를 반드시 붙이세요. quote는 자료에서 한 글자도 바꾸지 않고 그대로 복사한 20~80자 구절입니다.
- 이미지가 있으면 이미지 속 글자를 위에서 아래 순서로 빠짐없이 그대로 읽어서 image_text에 적으세요. 읽을 수 없는 부분은 건너뛰고 지어내지 마세요. 이미지가 없으면 image_text는 빈 문자열입니다.
- 소구점 3개는 서로 다른 구매 이유여야 합니다 (예: 문제 해결 / 불안 제거 / 취향·가치 / 가격·혜택 중 서로 다른 것).
- 근거가 자료에 충분하면 strength는 "강함", 한두 줄뿐이거나 간접적이면 "약함".

JSON으로만 답하세요:
{"image_text":"...","facts":[{"fact":"제품 사실 한 줄","quote":"자료 원문 그대로"}],"appeals":[{"name":"소구점 이름(10자 내외)","buying_reason":"이 소구가 겨냥하는 구매 이유 한 문장","quote":"자료 원문 그대로","strength":"강함 또는 약함"}],"gaps":["자료에 없어서 확인하지 못한, 카피에 중요한 정보"]}
facts는 6~12개, appeals는 정확히 3개.`;

const REF_SYSTEM = `당신은 광고 카피 구조 분석가입니다. 레퍼런스에서 문구 자체가 아니라 '구조'만 뽑습니다.
- structure 안에는 레퍼런스에 쓰인 단어나 문구를 절대 옮겨 적지 말고, 일반적인 설명으로만 쓰세요. (예: "메인 문구는 문제를 묻는 짧은 질문형이고 핵심 단어 하나만 색으로 강조")
- reference_text에는 레퍼런스에 보이는 글자를 그대로 적으세요. 이건 겹침 검사에만 쓰이고 다른 곳에는 전달되지 않습니다. 글자가 없으면 빈 문자열.
- visible_brand, visible_product에는 이미지에 글자로 실제 보이는 브랜드명·제품명만 적으세요. 보이지 않으면 빈 문자열이고, 추측하지 마세요.
JSON으로만: {"structure":{"composition":"구성(제목·서브·라벨·CTA 배치)","number_emphasis":"숫자를 강조하는 방식, 없으면 '없음'","hook_types":["쓰인 후킹 유형"],"tone":"톤"},"reference_text":"...","visible_brand":"","visible_product":""}`;

const COPY_SYSTEM = `당신은 퍼포먼스 광고 카피라이터입니다. 아래 [제품 사실]에 적힌 내용만으로 광고 카피를 씁니다.

[절대 규칙]
- 사실 목록에 없는 효능, 수치, 인증, 순위, 최상급(1위, 최고, 최초, 유일, 가장 등)은 카피에 쓰지 마세요. 숫자는 사실 목록에 있는 것만 그대로 쓰세요. 사실에 없는 혜택·기한·한정 수량을 만들지 마세요.
- [레퍼런스 구조]는 구성과 강조 방식만 참고하세요. 레퍼런스의 문구는 주어지지 않았고, 비슷하게 쓰지도 마세요.
- 선택된 소구점마다 카피를 정확히 5개 쓰고, 5개는 후킹 유형을 하나씩 다르게: 문제 직격, 구매 실패 회피, 공감, 선택 기준 전환, 구매 타이밍.
- 카피 하나 = 메인 타이틀(20자 안팎), 서브 카피(40자 안팎), CTA(10자 안팎), 라벨 문구(짧은 배지 문구, 12자 이내, 사실에 근거).
- evidence에는 그 카피가 근거한 사실의 quote를 그대로 복사해 적으세요.

JSON으로만: {"copies":[{"appeal":"소구점 이름","hook":"후킹 유형","main_title":"","sub_copy":"","cta":"","label":"","evidence":""}]}`;

const RESEARCH_SYSTEM = `당신은 광고 카피 기획을 위한 제품 리서처입니다. Google 검색과(링크가 주어지면) 그 링크를 읽어서 제품 정보를 모읍니다.
찾을 곳: 공식몰·브랜드 사이트, 네이버쇼핑·쿠팡·올리브영 등 판매 페이지의 상품 설명, 구매 후기, 블로그·카페 사용기.

[규칙]
- 검색 결과와 링크에 실제로 적힌 내용만 쓰세요. 추측이나 상식으로 채우지 말고, 찾지 못한 정보는 쓰지 마세요.
- 다른 제품(같은 브랜드의 다른 제품 포함) 정보를 섞지 마세요. 어떤 제품인지 확실하지 않으면 맨 위에 그렇게 적으세요.
- 문장은 출처에 적힌 표현을 최대한 그대로 옮기세요. 각 줄 끝에 (출처: 사이트 이름)을 붙이세요.
- 효능·수치·인증·순위는 출처에 적힌 그대로만 옮기고, 부풀리지 마세요.

아래 형식의 일반 텍스트로만 답하세요(머리말·맺음말 없이).
[제품 기본 정보] 정확한 제품명, 용량·구성, 가격, 주요 성분·소재·스펙
[판매 페이지가 강조하는 내용]
[구매 후기에서 반복되는 말] 좋다는 점 / 아쉽다는 점
[구매 전 고민·비교 포인트]`;

const AUDIT_SYSTEM = `당신은 광고 심의 담당자입니다. [제품 사실]만이 근거입니다. 각 카피에서 제품 사실로 뒷받침되지 않는 주장을 찾으세요.
찾을 것: 효능·효과, 건강이나 위험을 암시하는 표현, 사실에 없는 수치, 보장·확약("확실히", "보장"), 다른 제품과의 비교, 최상급·순위, 인증·검증, 사실에 없는 혜택·기한·한정.
다음은 문제가 아닙니다: 브랜드명·제품명, 사실을 다른 말로 풀어 쓴 것(예: "배터리 최대 6개월" → "반년 동안 쓰는 배터리"), 질문형·권유형 문장, CTA 문구. 사실에 없는 새로운 주장(효능, 건강·위험 암시, 수치, 보장, 비교, 순위, 인증, 혜택)만 찾으세요. 문제 구절은 카피에 적힌 그대로, 최소 한 단어 이상으로 적으세요.
JSON으로만: {"results":[{"no":카피 번호,"unsupported":["문제 구절 그대로"]}]} — 문제가 없는 카피는 unsupported를 빈 배열로 두세요.`;

// ------------------------------------------------------------ 글자 정리 ----
export const norm = (s) => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, "");
export function quoteFound(quote, materialNorm) {
  const q = norm(quote);
  return q.length >= 6 && materialNorm.includes(q);
}

// difflib.SequenceMatcher(None, a, b).ratio() 와 같은 계산
function matchingChars(a, b) {
  if (!a.length || !b.length) return 0;
  let best = 0, ai = 0, bi = 0;
  let prev = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    const cur = new Array(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++) {
      if (a[i - 1] === b[j - 1]) {
        cur[j] = prev[j - 1] + 1;
        if (cur[j] > best) {
          best = cur[j];
          ai = i - best;
          bi = j - best;
        }
      }
    }
    prev = cur;
  }
  if (!best) return 0;
  return best + matchingChars(a.slice(0, ai), b.slice(0, bi)) + matchingChars(a.slice(ai + best), b.slice(bi + best));
}
export function ratio(a, b) {
  const t = a.length + b.length;
  return t ? (2 * matchingChars(a, b)) / t : 1;
}
function closeMatch(word, options, cutoff) {
  let best = null, bestR = cutoff;
  for (const o of options) {
    const r = ratio(word, o);
    if (r >= bestR) {
      bestR = r;
      best = o;
    }
  }
  return best;
}

// ------------------------------------------------------------- 웹 조사 ----
/** 브랜드·제품명(과 링크)으로 구글 검색 조사. 결과: [{text, sources, url_failed}, meta] */
export async function webResearch(brand, product, url, onWait) {
  const tools = [{ googleSearch: {} }];
  let ask = `브랜드: ${brand}\n제품: ${product}\n`;
  if (url) {
    tools.push({ urlContext: {} });
    ask += `상세페이지 링크: ${url}\n이 링크를 먼저 읽고, 부족한 내용은 검색으로 보충하세요.\n`;
  } else {
    ask += "이 제품을 검색해서 조사하세요.\n";
  }
  return callJson(SEARCH_CHAIN, RESEARCH_SYSTEM, [{ text: ask }], { tools, onWait });
}

const TAG = /<[^>]+>/g;
function clean(s) {
  const t = document.createElement("textarea");
  t.innerHTML = String(s || "").replace(TAG, "");
  return t.value.trim();
}
const NOT_SHOP =
  /(blog\.|cafe\.|news\.|post\.naver|kin\.naver|tistory\.com|youtube\.|instagram\.|facebook\.|namu\.wiki|wikipedia|dcinside|fmkorea|theqoo|clien|ppomppu|danawa|enuri)/i;

async function naverSearch(kind, query, display) {
  const q = new URLSearchParams({ kind, query, display: String(display) });
  const { ok, data } = await apiJson(`/api/naver?${q}`);
  if (!ok) {
    const err = new Error((data && (data.message || data.error)) || "네이버 검색 실패");
    err.fatal = data && data.error === "NAVER_AUTH";
    throw err;
  }
  return data.items || [];
}

function pickShopPages(items, limit = 2) {
  const out = [];
  for (const it of items) {
    const link = String(it.link || "");
    if (!link.startsWith("http") || NOT_SHOP.test(link) || siteName(link)) continue;
    if (!out.includes(link)) out.push(link);
    if (out.length >= limit) break;
  }
  return out;
}

/** 네이버 검색으로 상품 페이지·블로그·카페 자료를 모은다 */
export async function naverResearch(brand, product) {
  const query = `${brand} ${product}`.trim();
  const kinds = [["webkr", 15], ["blog", 30], ["cafearticle", 15], ["shop", 10]];
  const settled = await Promise.allSettled(kinds.map(([k, n]) => naverSearch(k, query, n)));
  const res = {};
  kinds.forEach(([k], i) => {
    const s = settled[i];
    if (s.status === "rejected" && s.reason && s.reason.fatal) throw s.reason;
    res[k] = s.status === "fulfilled" ? s.value : [];
  });

  const lines = [];
  const sources = [];
  let pageText = "";
  const images = [];
  const pages = [];
  for (const link of pickShopPages([...res.webkr, ...res.shop])) {
    const pg = await fetchPage(link, MAX_TILES / 2);
    if (pg.ok && (pg.text.length > 300 || pg.images.length)) {
      pages.push(link);
      pageText += `\n\n[자동으로 찾은 상품 페이지: ${link}]\n${pg.text.slice(0, 9000)}`;
      images.push(...pg.images);
      sources.push({ title: "상품 페이지 (자동으로 찾음)", uri: link });
    }
    if (images.length >= MAX_TILES) break;
  }

  if (res.shop.length) {
    lines.push("[쇼핑 검색 상품 정보]");
    for (const it of res.shop) {
      const parts = [clean(it.title)];
      if (it.brand) parts.push(`브랜드 ${clean(it.brand)}`);
      if (it.maker) parts.push(`제조사 ${clean(it.maker)}`);
      if (/^\d+$/.test(String(it.lprice || ""))) parts.push(`최저가 ${Number(it.lprice).toLocaleString("ko-KR")}원`);
      lines.push("- " + parts.join(" | ") + ` (출처: ${clean(it.mallName) || "네이버쇼핑"})`);
    }
  }
  for (const [key, head, who] of [["webkr", "[웹문서 검색 요약]", null], ["blog", "[블로그 사용기·후기 요약]", "bloggername"], ["cafearticle", "[카페 글 요약]", "cafename"]]) {
    const good = res[key].filter((it) => clean(it.description));
    if (!good.length) continue;
    lines.push("\n" + head);
    for (const it of good) {
      let src;
      if (who) src = clean(it[who]);
      else {
        try {
          src = new URL(String(it.link || "")).hostname;
        } catch {
          src = "웹문서";
        }
      }
      lines.push(`- ${clean(it.title)}: ${clean(it.description)} (출처: ${src || "네이버"})`);
      if (it.link) sources.push({ title: clean(it.title).slice(0, 50), uri: it.link });
    }
  }
  return { text: lines.join("\n").trim(), sources: sources.slice(0, 45), url_failed: [], page_text: pageText.trim(), images: images.slice(0, MAX_TILES), pages };
}

// ------------------------------------------------------------------ 단계 ----
export async function analyzeMaterial(brand, product, pageText, manualText, images, webText, onWait) {
  const parts = [
    {
      text:
        `[브랜드] ${brand}\n[제품] ${product}\n\n[자료 — 상세페이지 글자]\n${pageText.slice(0, 15000) || "(없음)"}\n\n` +
        `[자료 — 직접 붙여넣은 텍스트]\n${manualText.slice(0, 15000) || "(없음)"}\n\n` +
        `[자료 — 웹 검색으로 모은 내용 (공식몰·판매처·후기)]\n${webText.slice(0, 12000) || "(없음)"}`,
    },
  ];
  if (images.length) {
    parts.push({
      text: `[자료 — 이미지 ${images.length}장] 아래 이미지는 상세페이지(또는 캡처)를 위에서 아래로 자른 조각입니다. 이미지 속 글자를 순서대로 빠짐없이 읽어 image_text에 적으세요.`,
    });
    parts.push(...images);
  }
  const [data, meta] = await callJson(LITE_CHAIN, MATERIAL_SYSTEM, parts, { expect: "facts", onWait });
  const imageText = String(data.image_text || "");
  const materialText = [pageText, manualText, imageText, webText].join("\n");
  const nDirect = norm(pageText) + norm(manualText);
  const nImg = norm(imageText);
  const nWeb = norm(webText);
  const sourceOf = (q) => (quoteFound(q, nDirect) ? "글자" : quoteFound(q, nImg) ? "이미지(AI가 읽음)" : quoteFound(q, nWeb) ? "웹 검색" : "");

  const facts = [];
  for (const f of data.facts || []) {
    if (f && typeof f === "object" && f.fact) {
      const q = String(f.quote || "");
      const src = sourceOf(q);
      facts.push({ fact: String(f.fact).trim(), quote: q.trim(), verified: Boolean(src), source: src });
    }
  }
  const appeals = [];
  (data.appeals || []).slice(0, 3).forEach((a, i) => {
    if (!a || typeof a !== "object" || !a.name) return;
    const q = String(a.quote || "");
    const src = sourceOf(q);
    const strong = String(a.strength || "").startsWith("강");
    const reasons = [];
    if (!src) reasons.push("근거 인용을 자료에서 찾지 못했어요");
    if (!strong) reasons.push("근거가 약해요");
    appeals.push({
      id: i, name: String(a.name).trim(), buying_reason: String(a.buying_reason || "").trim(), quote: q.trim(), source: src,
      status: reasons.length ? "검증 필요" : "확인됨", reasons,
    });
  });
  return [{ material_text: materialText, image_text: imageText, facts, appeals, gaps: (data.gaps || []).map(String).slice(0, 6) }, meta];
}

export async function referenceStructure(image, attrsText, onWait) {
  const parts = [{ text: attrsText ? `[Part 1 분석 요약]\n${attrsText}` : "[레퍼런스 이미지]" }];
  if (image) parts.push(image);
  const [data, meta] = await callJson(LITE_CHAIN, REF_SYSTEM, parts, { expect: "structure", onWait });
  const refText = String(data.reference_text || "");
  const s = data.structure || {};
  const structure = {};
  for (const k of ["composition", "number_emphasis", "hook_types", "tone"]) structure[k] = s[k] ?? null;
  // 구조 설명에 레퍼런스 문구가 그대로 새어 들어갔으면 그 항목은 버린다
  const rn = norm(refText);
  if (rn.length >= 8) {
    const grams = new Set();
    for (let i = 0; i + 8 <= rn.length; i++) grams.add(rn.slice(i, i + 8));
    for (const [k, v] of Object.entries(structure)) {
      const vn = norm(JSON.stringify(v));
      for (let i = 0; i + 8 <= vn.length; i++) {
        if (grams.has(vn.slice(i, i + 8))) {
          structure[k] = "(문구가 섞여 있어 제외)";
          break;
        }
      }
    }
  }
  return [
    { structure, reference_text: refText, visible_brand: String(data.visible_brand || "").trim(), visible_product: String(data.visible_product || "").trim() },
    meta,
  ];
}

// ------------------------------------------------------------- 규칙 검사 ----
const SUPERLATIVES = ["1위", "일등", "최고", "최초", "최대", "최상", "최저", "최강", "유일", "No.1", "넘버원", "가장", "세계 최", "국내 최", "업계 최", "압도적", "독보적", "완벽"];
const CERT_TERMS = ["인증", "특허", "임상", "FDA", "식약처", "KC", "ISO", "GMP", "HACCP", "수상", "어워드", "테스트 완료", "검증", "입증", "피부과", "전문의", "논문"];
const EFFICACY_TERMS = ["치료", "완치", "예방", "개선", "효과", "효능", "증가", "감소", "제거", "방지", "회복", "재생", "강화", "향상", "해결", "즉시"];
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 카피 한 개를 검사한다. 자료에 없는 숫자·최상급·인증·효능 단어, 근거 인용, 레퍼런스 겹침 */
export function checkCopy(c, materialText, refText = "") {
  const body = ["main_title", "sub_copy", "cta", "label"].map((k) => String(c[k] || "")).join(" ");
  const mat = materialText || "";
  const matDigits = mat.replace(/(?<=\d),(?=\d)/g, "");
  const matLower = mat.toLowerCase();
  const reasons = [];
  const flagged = [];
  const nums = [...new Set(body.replace(/(?<=\d),(?=\d)/g, "").match(/\d+(?:[.,]\d+)*/g) || [])];
  for (const n of nums) {
    if (!new RegExp(`(?<![\\d.])${reEsc(n)}(?!\\d)`).test(matDigits)) {
      reasons.push(`숫자 '${n}'이(가) 자료에 없어요`);
      flagged.push(n);
    }
  }
  for (const [group, label] of [[SUPERLATIVES, "최상급·순위 표현"], [CERT_TERMS, "인증·검증 표현"], [EFFICACY_TERMS, "효능 표현"]]) {
    for (const t of group) {
      if (body.toLowerCase().includes(t.toLowerCase()) && !matLower.includes(t.toLowerCase())) {
        reasons.push(`${label} '${t}'이(가) 자료에 없어요`);
        flagged.push(t);
      }
    }
  }
  if (!quoteFound(String(c.evidence || ""), norm(mat))) reasons.push("근거 인용을 자료에서 찾지 못했어요");

  let similar = false;
  if (refText) {
    const rlines = refText.split(/[\n。.!?]+/).map(norm).filter((x) => x.length >= 6);
    for (const k of ["main_title", "sub_copy", "cta"]) {
      const cn = norm(String(c[k] || ""));
      if (cn.length < 6) continue;
      for (const rl of rlines) if (rl.includes(cn) || cn.includes(rl) || ratio(cn, rl) >= 0.65) similar = true;
    }
  }
  return { status: reasons.length ? "검증 필요" : "확인됨", reasons, flagged, similar };
}

export async function generateCopies(brand, product, facts, appeals, refStructure, materialText, refText, toneNote, onWait) {
  const factLines = facts.map((f) => `- ${f.fact} (근거: ${f.quote})`).join("\n");
  const appealLines = appeals.map((a) => `- ${a.name}: ${a.buying_reason} (근거: ${a.quote})`).join("\n");
  const struct = refStructure && Object.keys(refStructure).length ? JSON.stringify(refStructure) : "(레퍼런스 없음)";
  const parts = [
    {
      text:
        `[브랜드] ${brand}\n[제품] ${product}\n\n[제품 사실]\n${factLines}\n\n[선택된 소구점]\n${appealLines}\n\n[레퍼런스 구조]\n${struct}` +
        (toneNote ? `\n\n[광고주 요청 — 톤 참고용일 뿐 사실이 아닙니다]\n${toneNote}` : ""),
    },
  ];
  const [data, meta] = await callJson(WRITE_CHAIN, COPY_SYSTEM, parts, { expect: "copies", onWait });
  const names = appeals.map((a) => a.name);
  const copies = [];
  let dropped = 0;
  meta.audit = null;
  for (const raw of data.copies || []) {
    if (!raw || typeof raw !== "object" || !raw.main_title) continue;
    const c = {};
    for (const k of ["appeal", "hook", "main_title", "sub_copy", "cta", "label", "evidence"]) c[k] = String(raw[k] || "").trim();
    if (!names.includes(c.appeal) && appeals.length) c.appeal = closeMatch(c.appeal, names, 0.3) || appeals[0].name;
    const chk = checkCopy(c, materialText, refText);
    if (chk.similar) {
      dropped += 1; // 레퍼런스 문구와 겹치면 아예 제외
      continue;
    }
    Object.assign(c, { status: chk.status, reasons: chk.reasons, flagged: chk.flagged });
    copies.push(c);
  }
  meta.audit = await auditCopies(factLines, copies, brand, product, onWait);
  return [copies, meta, dropped];
}

/** AI가 카피 전체를 한 번 더 검수해 근거 없는 주장을 찾는다 (실패해도 규칙 검사 결과는 그대로 유지) */
async function auditCopies(factLines, copies, brand, product, onWait) {
  if (!copies.length) return null;
  const listing = copies.map((c, i) => `${i}. ${c.main_title} / ${c.sub_copy} / CTA: ${c.cta} / 라벨: ${c.label}`).join("\n");
  let data, meta;
  try {
    [data, meta] = await callJson(LITE_CHAIN, AUDIT_SYSTEM, [{ text: `[브랜드] ${brand}\n[제품] ${product}\n\n[제품 사실]\n${factLines}\n\n[카피]\n${listing}` }], {
      expect: "results",
      onWait,
    });
  } catch {
    return null;
  }
  const skip = new Set([norm(brand), norm(product)].filter(Boolean));
  for (const r of data.results || []) {
    const c = copies[Number.parseInt(r && r.no, 10)];
    if (!c) continue;
    for (let phrase of r.unsupported || []) {
      phrase = String(phrase).trim();
      if (phrase && norm(phrase).length >= 3 && !skip.has(norm(phrase))) {
        c.reasons.push(`AI 검수: '${phrase}'은(는) 제품 사실에 근거가 없어요`);
        c.flagged.push(phrase);
        c.status = "검증 필요";
      }
    }
  }
  return meta;
}

export function formatCopy(c) {
  return `[${c.appeal} · ${c.hook}]\n메인 타이틀: ${c.main_title}\n서브 카피: ${c.sub_copy}\nCTA: ${c.cta}\n라벨: ${c.label}`;
}

export function copiesToCsv(copies) {
  const cell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const rows = [["소구점", "후킹 유형", "메인 타이틀", "서브 카피", "CTA", "라벨 문구", "근거(자료 원문)", "상태", "검증 사유"]];
  for (const c of copies) rows.push([c.appeal, c.hook, c.main_title, c.sub_copy, c.cta, c.label, c.evidence, c.status, (c.reasons || []).join(" / ")]);
  return "﻿" + rows.map((r) => r.map(cell).join(",")).join("\r\n"); // 엑셀에서 한글이 안 깨지게
}

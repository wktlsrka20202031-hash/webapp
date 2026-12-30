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

const AD_FORMAT_WORDS = ["광고", "배너", "포스터", "상세페이지", "카드뉴스", "전단", "브로슈어", "썸네일", "리플렛", "현수막", "기획전", "브랜드검색", "인스타 피드", "이벤트 페이지"];
const ABSTRACT_WORDS = new Set(["색감", "무드", "느낌", "분위기", "감성", "스타일", "컬러", "팔레트", "톤", "톤앤매너", "디자인", "레이아웃", "구도"]);
const ANGLE_STOPWORDS = new Set([
  "색감", "팔레트", "레이아웃", "구도", "업종", "카테고리", "무드", "감성", "카피", "타이포", "카피톤", "카피 스타일",
  "프로모션", "유형", "브랜드", "브랜드 톤", "제품군", "넓은 카테고리", "구체적", "구체적 키워드",
]);
export const PIN_ANGLE_ORDER = ["색감", "레이아웃", "업종", "무드", "카피 스타일", "구체적 키워드"];
export const META_ANGLE_ORDER = ["업종", "프로모션 유형", "브랜드 톤"];

/** 찾을 레퍼런스 종류: [키, 이름, 핀터레스트 검색어 끝에 붙일 형식 단어, AI에게 줄 안내] */
export const REF_TYPES = [
  ["ad", "광고 배너", "배너 광고",
    "메타(인스타·페이스북 피드 광고)·네이버 GFA·DA 배너 같은 '디지털 이미지 광고' 레퍼런스만 찾습니다. keywords는 모두 끝에 '배너 광고', '배너', 'SNS 광고' 중 하나를 붙이세요. '포스터', '상세페이지', '카드뉴스', '전단', '썸네일', '기획전' 같은 다른 형식 단어는 절대 쓰지 마세요(예: '네이비 골드 배너 광고', '좌측 인물 배치 배너', '미니멀 화장품 SNS 광고')."],
  ["detail", "상세페이지", "상세페이지",
    "쇼핑몰 '상세페이지' 레퍼런스를 찾습니다. keywords는 모두 끝에 '상세페이지'를 붙이세요. 레이아웃 관점은 상세페이지의 섹션 구성으로 만드세요(예: '후기 섹션 상세페이지', '성분 비교표 상세페이지', '사용법 단계 상세페이지', '인트로 감성컷 상세페이지')."],
  ["promo", "기획전", "기획전",
    "쇼핑몰 '기획전·이벤트 페이지' 레퍼런스를 찾습니다. keywords는 모두 끝에 '기획전' 또는 '이벤트 페이지'를 붙이세요. 레이아웃 관점은 기획전 구성으로 만드세요(예: '타임세일 상단 기획전', '쿠폰 존 이벤트 페이지', '카테고리 탭 기획전', '상품 그리드 기획전')."],
  ["brand", "브랜드검색", "브랜드검색",
    "네이버 '브랜드검색' 광고(브랜드명을 검색하면 맨 위에 크게 나오는 이미지·영상 영역) 레퍼런스를 찾습니다. keywords는 모두 끝에 '브랜드검색'을 붙이세요. 레이아웃 관점은 브랜드검색 구성으로 만드세요(예: '메인 이미지 서브 썸네일 브랜드검색', '동영상형 브랜드검색', '와이드 배너 브랜드검색')."],
  ["thumb", "썸네일", "썸네일",
    "쇼핑몰·스마트스토어 '대표 썸네일' 레퍼런스를 찾습니다. keywords는 모두 끝에 '썸네일'을 붙이세요. 레이아웃 관점은 썸네일 구도로 만드세요(예: '누끼 정면컷 썸네일', '연출컷 정사각 썸네일', '혜택 뱃지 썸네일')."],
  ["card", "카드뉴스·피드", "카드뉴스",
    "인스타그램 '카드뉴스·피드(넘겨 보는 캐러셀)' 레퍼런스를 찾습니다. keywords는 모두 끝에 '카드뉴스' 또는 '인스타 피드'를 붙이세요. 레이아웃 관점은 카드뉴스 구성으로 만드세요(예: '큰 제목 표지 카드뉴스', '체크리스트 카드뉴스', '비포애프터 인스타 피드')."],
];
const refTypeOf = (k) => REF_TYPES.find((t) => t[0] === k) || REF_TYPES[0];
/** 종류마다 키워드에 써도 되는 형식 단어. 다른 종류의 형식 단어(예: 광고 배너인데 '포스터')는 지운다 */
const REF_TYPE_WORDS = {
  ad: ["배너 광고", "SNS 광고", "광고", "배너"],
  detail: ["상세페이지"],
  promo: ["기획전", "이벤트 페이지"],
  brand: ["브랜드검색"],
  thumb: ["썸네일"],
  card: ["카드뉴스", "인스타 피드"],
};
const OTHER_FORMAT_WORDS = ["상세페이지", "이벤트 페이지", "인스타 피드", "브랜드검색", "카드뉴스", "포스터", "브로슈어", "리플렛", "현수막", "썸네일", "기획전", "전단지", "전단", "SNS 광고", "배너 광고", "배너", "광고"];
function fitRefType(label, key) {
  const ok = REF_TYPE_WORDS[key] || REF_TYPE_WORDS.ad;
  let out = String(label);
  for (const w of OTHER_FORMAT_WORDS) {
    if (ok.some((o) => o.includes(w) || w.includes(o))) continue;
    out = out.split(w).join(" ");
  }
  out = out.split(/\s+/).filter((t) => t && !/^(형|용|풍|스타일)$/.test(t)).join(" ");
  return out || String(label);
}

/** 그 종류의 형식 단어가 없으면 붙인다 */
function fitFormat(label, key, fmt) {
  const ok = REF_TYPE_WORDS[key] || REF_TYPE_WORDS.ad;
  return ok.some((w) => label.includes(w)) ? label : ensureAdFormat(label, fmt);
}

/** 핀터레스트는 형식 단어가 없으면 팔레트·무드보드 같은 추상 이미지를 보여준다 → 형식 단어(기본 "배너 광고")를 붙인다 */
function ensureAdFormat(label, fmt = "배너 광고") {
  if (AD_FORMAT_WORDS.some((w) => label.includes(w))) return label;
  const all = label.split(/\s+/).filter(Boolean);
  const words = all.filter((w) => !ABSTRACT_WORDS.has(w));
  return (words.length ? words : all).join(" ") + " " + fmt;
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
export async function analyzeKeywords(image, textDesc, product, onWait, detail = null, refType = "ad") {
  const rt = refTypeOf(refType);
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
  // 상품 상세페이지를 읽었으면: 업종·제품 키워드와 톤앤매너 판단에만 참고한다 (무드·레이아웃은 레퍼런스 기준)
  if (detail && (detail.text || (detail.tiles || []).length)) {
    prompt +=
      "\n\n[광고할 상품의 상세페이지] 아래 글과 이미지는 광고할 상품의 상세페이지입니다. 업종·제품 키워드는 이 상품 기준으로 만들고, " +
      "상세페이지의 색감·분위기(톤앤매너)도 키워드에 함께 반영하세요. 레퍼런스가 있으면 레이아웃·무드는 레퍼런스를 우선합니다." +
      (detail.title ? `\n상품명: ${detail.title}` : "") +
      (detail.text ? `\n상세페이지 글(일부):\n${String(detail.text).slice(0, 2500)}` : "");
    for (const t of (detail.tiles || []).slice(0, 3)) parts.push(t);
    prompt +=
      '\n\n[상품 이름] 응답 JSON에 "product_info": {"brand": "", "name": ""}도 넣으세요. 상세페이지 글·이미지에 적힌 광고할 상품의 브랜드명과 제품명입니다. ' +
      "쇼핑몰 이름(예: OO스토어, OO몰)이나 레퍼런스 이미지 속 다른 브랜드는 쓰지 마세요. 제품명에서 용량·수량·옵션은 빼고, 확실하지 않으면 빈 문자열로 두세요.";
  }
  // 찾을 레퍼런스 종류가 광고 배너가 아니면: 핀터레스트 검색어를 그 종류에 맞추고, 메타(광고만 있음)는 만들지 않는다
  // 메타 광고 라이브러리는 광고만 있으므로, 광고 배너가 아닐 때만 metaKeywords를 비우라고 한다
  if (rt[3]) prompt += `\n\n[찾을 레퍼런스 종류: ${rt[1]}] ${rt[3]}` + (rt[0] === "ad" ? " metaKeywords(메타 광고 라이브러리 검색어)는 평소대로 만드세요." : " 이 경우 metaKeywords는 빈 배열 []로 두세요.");
  parts.push({ text: prompt });
  const [data] = await callJson(KEYWORD_CHAIN, KEYWORD_SYSTEM, parts, { expect: "keywords", onWait });
  data.keywords = cleanKeywordList(data.keywords).map((kw) => ({ ...kw, label: fitFormat(fitRefType(kw.label, rt[0]), rt[0], rt[2]) }));
  if (rt[0] !== "ad") data.metaKeywords = [];
  data._refType = rt[0];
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
  const pi = data.product_info && typeof data.product_info === "object" ? data.product_info : {};
  data.product_info = { brand: String(pi.brand || "").trim().slice(0, 40), name: String(pi.name || "").trim().slice(0, 80) };
  return data;
}

// ===================================================== 파트 2: 카피 ====
export const HOOKS = ["문제 직격", "구매 실패 회피", "비교·도발", "공감", "구매 타이밍", "선택 기준 전환"];

const MATERIAL_SYSTEM = `당신은 한국 이커머스 브랜드의 퍼포먼스 마케팅 전략가입니다. 아래 [자료]에 실제로 적힌 내용만 근거로, 소비자가 이 제품을 사는 이유를 분석하고 Meta 이미지 광고에 쓸 소구점 5개를 고릅니다.

핵심 원칙: 제품을 먼저 팔려고 하지 말고, 소비자가 이 제품을 사게 된 이유부터 찾습니다. "어떤 기능이 있나"보다 "소비자는 왜 돈을 내고 그 기능을 원하나"를 먼저 봅니다.

[분석 순서]
1. facts — 자료에 적힌 제품 사실을 정리합니다.
2. chains — 구매 이유를 "상황 → 문제 → 욕구 → 제품의 해결 방식 → 기대 결과"로 2~4개 정리합니다. 서로 다른 구매 이유여야 합니다.
   예) 어린이집 낮잠이불을 알아봄 → 자주 세탁해야 해서 관리가 번거로움 → 세탁·건조가 편했으면 → 건조기 사용 가능한 낮잠이불 → 관리 부담 감소
3. appeals — 소구점 5개. 기능을 그대로 소구점으로 쓰지 말고 반드시 Feature → Benefit → Consumer Desire → Advertising Angle로 바꿉니다. Desire를 채울 수 없는 기능은 소비자가 돈을 낼 이유가 아니므로 뺍니다.
   예) 모달×인견 양면 → 계절과 상황에 따라 양면 활용 → 낮잠이불을 계절마다 새로 사고 싶지 않음 → "계절 바뀔 때마다 낮잠이불도 바꾸실 건가요?"
   - 유형: 문제 해결 / 현실적 불편 / 구매 타이밍 / 제품 USP / 편의성 / 사용 결과 / 경제성 / 비교·선택 기준 / 감정적 욕구 / 구매 실패 회피 / 후기에서 반복되는 만족 포인트
   - 5개는 각각 다른 구매 이유를 테스트해야 합니다. 같은 이야기를 표현만 바꿔 여러 개로 만들지 마세요. 다 고른 뒤 두 개가 같은 가설을 검증하고 있으면 하나를 다른 유형으로 바꾸세요.
   - 구매 후기가 있으면 "생각보다 좋았다"는 부분과 반복해서 칭찬하는 부분을 우선합니다. 상세페이지가 미는 점과 후기 만족 포인트가 어긋나면 후기를 따릅니다.
   - 소구점 이름은 소비자의 말로 짧게 씁니다. (나쁨: "편의성", "고품질 소재" / 좋음: "집 세탁기로 끝", "계절마다 안 사도 됨") 이름에도 자료에 없는 결과를 넣지 않습니다. (나쁨: "거부 없는 턱받이")
4. insight — 소비자가 이 제품을 찾는 가장 중요한 이유를 2~3문장으로.

[절대 규칙]
- 자료에 없는 효능, 수치, 인증, 순위, 최상급(1위, 최고 등)은 사실로 적지 마세요. 상식이나 추측으로 채우지 마세요. 욕구(desire)와 상황(chains)은 소비자 입장에서 추론해도 되지만, 제품이 해 주는 일은 자료에 있는 것만 씁니다.
- facts와 appeals마다 quote를 반드시 붙이세요. quote는 자료에서 한 글자도 바꾸지 않고 그대로 복사한 20~80자 구절입니다.
- 이미지가 있으면 이미지 속 글자를 위에서 아래 순서로 빠짐없이 그대로 읽어서 image_text에 적으세요. 읽을 수 없는 부분은 건너뛰고 지어내지 마세요. 이미지가 없으면 image_text는 빈 문자열입니다.
- 근거가 자료에 충분하면 strength는 "강함", 한두 줄뿐이거나 간접적이면 "약함".

JSON으로만 답하세요:
{"image_text":"...","facts":[{"fact":"제품 사실 한 줄","quote":"자료 원문 그대로"}],"insight":"...","chains":["상황 → 문제 → 욕구 → 해결 → 결과"],"appeals":[{"name":"소구점 이름(12자 안팎)","type":"유형","feature":"기능","benefit":"혜택","desire":"소비자 욕구","angle":"광고 각도 한 줄","buying_reason":"이 소구가 겨냥하는 구매 이유 한 문장","quote":"자료 원문 그대로","strength":"강함 또는 약함"}],"gaps":["자료에 없어서 확인하지 못한, 카피에 중요한 정보"],"product_info":{"brand":"자료에 적힌 상품 브랜드명 (쇼핑몰 이름 말고, 모르면 빈 문자열)","name":"자료에 적힌 제품명 (용량·수량·옵션 빼고, 모르면 빈 문자열)"}}
facts는 6~12개, appeals는 5개 (자료가 정말 부족하면 근거 있는 것만, 최소 3개).`;

const REF_SYSTEM = `당신은 광고 카피 구조 분석가입니다. 레퍼런스에서 문구 자체가 아니라 '구조'만 뽑습니다.
- structure 안에는 레퍼런스에 쓰인 단어나 문구를 절대 옮겨 적지 말고, 일반적인 설명으로만 쓰세요. (예: "메인 문구는 문제를 묻는 짧은 질문형이고 핵심 단어 하나만 색으로 강조")
- reference_text에는 레퍼런스에 보이는 글자를 그대로 적으세요. 이건 겹침 검사에만 쓰이고 다른 곳에는 전달되지 않습니다. 글자가 없으면 빈 문자열.
- visible_brand, visible_product에는 이미지에 글자로 실제 보이는 브랜드명·제품명만 적으세요. 보이지 않으면 빈 문자열이고, 추측하지 마세요.
- slots에는 광고 속 글자 칸을 빠짐없이, 위에서 아래(같은 줄이면 왼쪽에서 오른쪽) 순서로 적습니다. 최대 10칸.
  빼는 것은 로고, 제품 패키지에 인쇄된 글자, 작은 각주·법적 고지(예: "*24.08월 ○○ 평가")뿐입니다. 원형 배지, 띠 배너, 하단 버튼 바, 제품 옆 설명 상자도 모두 칸입니다.
  배지가 2개 나란히 있으면 2칸으로 적습니다. 한 배지 안에 작은 설명과 큰 숫자가 같이 있으면 한 칸으로 적고 text에 둘 다 적습니다.
  role은 다음 중 하나:
  "라벨"(제품 특징이나 제품명을 짧게 적은 배지·태그·설명 상자), "혜택 배지"(할인율·1+1·증정·무료배송처럼 가격·프로모션을 강조한 글자),
  "수치 배지"(만족도·테스트 결과처럼 숫자 성과를 크게 강조한 배지),
  "말풍선"(말풍선 모양 안의 짧은 한마디. 안에 가격·할인 말이 있어도 모양이 말풍선이면 "말풍선"), "소제목"(메인 타이틀 위나 아래의 작은 문구), "메인 타이틀"(가장 큰 문구),
  "서브 카피"(설명 문구), "CTA"(버튼 문구), "기타".
  text에는 그 칸에 보이는 글자를 그대로 적습니다(글자 수를 정확히 세는 데만 쓰고, 카피 작성에는 전달되지 않습니다). 줄이 바뀌면 \n을 넣습니다.
  chars는 그 칸의 글자 수(공백 제외), lines는 이미지에서 실제로 보이는 줄 수, style은 일반적인 설명입니다. (예: "핵심 명사 하나에 # 강조", "숫자를 크게 강조", "질문형", "감탄형 구어체")
  style에도 레퍼런스 문구를 옮겨 적지 마세요.
  디자인 시안을 만들 수 있게 칸마다 위치와 색도 적습니다(이미지가 없으면 생략):
  box는 [x, y, w, h]로, 이미지 왼쪽 위를 0, 오른쪽 아래를 100으로 본 그 칸 글자 영역의 위치와 크기(%)입니다.
  color는 글자색, bg는 글자 뒤 배지·말풍선·버튼의 배경색(없으면 ""), 모두 "#RRGGBB". align은 "left"/"center"/"right", bold는 굵은 글씨면 true.
  line_styles는 그 칸의 줄마다 글자 굵기와 색을 적은 배열입니다(줄 수만큼). weight는 "light"(가는 글씨)/"regular"/"bold"/"black"(아주 굵은 글씨), color는 "#RRGGBB".
  한 칸 안에서도 줄마다 굵기·색이 다를 수 있으니 줄마다 따로 정확히 보고 적으세요. (예: 첫 줄은 가늘고 회색, 둘째 줄은 굵은 검정, 셋째 줄은 굵은 분홍)
- layout: 이미지 전체 배치입니다(이미지가 없으면 null).
  ratio는 가로÷세로 비율(예: 1, 0.8). bg_color는 배경의 대표 색. bg_prompt는 글자·로고·제품을 뺀 배경만 묘사한 영어 문장(예: "soft pastel yellow studio backdrop with gentle shadows, minimal, clean"). 
  product_box는 제품(또는 주인공 사진)이 차지하는 위치 [x, y, w, h](%), 없으면 null. product_desc는 제품이 놓인 방식을 영어로 짧게(예: "product bottles grouped at bottom right on a table").
JSON으로만: {"structure":{"composition":"구성(제목·서브·라벨·CTA 배치)","number_emphasis":"숫자를 강조하는 방식, 없으면 '없음'","hook_types":["쓰인 후킹 유형"],"tone":"톤","slots":[{"role":"라벨","text":"","chars":6,"lines":1,"style":"","box":[5,5,30,6],"color":"#FFFFFF","bg":"#111111","align":"left","bold":true,"line_styles":[{"weight":"bold","color":"#FFFFFF"}]}]},"layout":{"ratio":1,"bg_color":"#FFF4CC","bg_prompt":"","product_box":[50,55,45,40],"product_desc":""},"reference_text":"...","visible_brand":"","visible_product":""}`;

export const SLOT_ROLES = ["라벨", "혜택 배지", "말풍선", "소제목", "메인 타이틀", "서브 카피", "CTA", "기타"];
// 레퍼런스 글자가 가격·할인이면 AI가 '수치 배지'·'라벨'로 잘못 붙여도 '혜택 배지'로 본다
// (예: 할인율 "52%", 가격 상자 "27,900원 13,260원" → 혜택 배지. 제품에 할인 정보가 없으면 빈칸으로 남는다)
// 말풍선은 가격 말이 들어 있어도 말풍선으로 둔다 (모양이 말풍선이면 카피도 말풍선 한마디로)
// 가격·할인·프로모션을 뜻하는 말 (혜택 배지에 들어갈 수 있는 것)
const PROMO_WORD = /\d+(\.\d+)?%|\d[\d,]*원|할인|세일|특가|쿠폰|증정|사은품|무료|\d\+\d|적립|최저가|타임딜|핫딜|이벤트|off|SALE/i;
export function roleByText(role, text) {
  const t = String(text || "").replace(/\s+/g, "");
  if (!t || role === "메인 타이틀" || role === "CTA") return role;
  const promo = /\d[\d,]*원|할인|세일|특가|쿠폰|증정|1\+1|무료배송|최저가|off/i.test(t);
  const stat = /만족|재구매|개선|효과|테스트|임상|판매|리뷰|평점|누적|위\b|명/.test(t);
  if (promo && !stat && ["수치 배지", "라벨", "기타"].includes(role)) return "혜택 배지";
  if (role === "수치 배지" && /^\d+(\.\d+)?%$/.test(t)) return "혜택 배지"; // 설명 없이 큰 % 하나 = 할인율
  return role;
}
function normRole(r) {
  r = String(r || "").replace(/\s+/g, "");
  if (/수치|만족|성과|통계|결과|stat/i.test(r)) return "수치 배지";
  if (/혜택|할인|프로모|가격|증정|1\+1|promo|price/i.test(r)) return "혜택 배지";
  if (/말풍선|말|bubble|speech/i.test(r)) return "말풍선";
  if (/라벨|배지|뱃지|태그|label|badge/i.test(r)) return "라벨";
  if (/소제목|부제|헤드|eyebrow/i.test(r)) return "소제목";
  if (/메인|타이틀|제목|title/i.test(r)) return "메인 타이틀";
  if (/서브|설명|본문|sub/i.test(r)) return "서브 카피";
  if (/cta|버튼/i.test(r)) return "CTA";
  return "기타";
}

const COPY_SYSTEM = `당신은 한국 이커머스 퍼포먼스 광고의 시니어 카피라이터입니다. Meta 피드 1:1 정사각 이미지 광고 카피를 씁니다.

[좋은 카피의 기준]
- 좋은 카피는 제품 장점을 설명하는 문장이 아니라, 소비자가 이미 갖고 있던 고민을 제품과 연결하는 문장입니다.
- 메인 타이틀은 이미지에서 가장 크게 보입니다. 1초 안에 이해돼야 하고, 제품 설명이 아니라 소비자의 생각을 멈추게 하는 문장이어야 합니다.
- 소비자가 실제로 쓰는 말로, 말을 거는 것처럼 씁니다. 광고 문어체·번역투는 쓰지 않습니다.

[형식]
- 메인 타이틀: 1~2줄. 2줄이면 줄바꿈 자리에 \\n을 넣습니다. 한 줄 16자 안팎, 전체 28자 이내.
- 서브 카피: 1줄, 32자 이내. 타이틀을 다시 설명하지 말고, 타이틀을 믿을 이유(제품 사실·USP)만 얹습니다.
- CTA: 16자 이내. 범용 문구 대신 소구와 연결합니다. (나쁨: "자세히 보기", "지금 구매하기" / 좋음: "사계절 낮잠이불 보러가기", "우리 아기 놀 거리 만나보기")
- 라벨: 이미지 위 배지 1개, 10자 이내, 제품 사실에 근거 (예: "건조기 OK", "3종 구성"). 마땅치 않으면 빈 문자열.
- promo(혜택 배지): 할인율·1+1·증정·무료배송·첫구매 혜택 같은 가격·프로모션 정보가 제품 사실에 **실제로 적혀 있을 때만** 8자 안팎으로 씁니다 (예: "~38%", "1+1", "첫구매 50%"). 사실에 없으면 반드시 빈 문자열이고, 혜택을 지어내거나 "특가", "이벤트"처럼 막연하게 쓰지 않습니다. 같은 혜택이면 5개 카피 모두에 같은 문구를 씁니다. 조건(첫구매·쿠폰·기간)이 있으면 함께 씁니다 (나쁨: 첫구매 할인인데 "20%"만).

[후킹 유형 — 소구점마다 가장 잘 맞는 것을 고르세요. 최종 카피 5개끼리는 유형이 최대한 겹치지 않게]
- 문제 직격 — "요즘 부쩍 안 자는 우리 아기, 뭘 해줘야 할까요?"
- 구매 실패 회피 — "사놓고 몇 번 쓰는 육아템 말고, 매일 손이 가는 걸로"
- 비교·도발 — "계절 바뀔 때마다 낮잠이불도 바꾸실 건가요?"
- 공감 — "하루 종일 놀아줄 순 없으니까, 혼자 노는 시간도 필요해요"
- 구매 타이밍 — "먹고 자던 시기는 끝! 이제 뭘 하고 놀아주죠?"
- 선택 기준 전환 — "첫 낮잠이불, 예쁜 것보다 먼저 볼 것"
(예시는 톤과 구조만 참고하세요. 문장을 가져다 쓰지 마세요.)

[절대 쓰지 말 것]
- 추상적 문구: 어떤 제품에도 붙는 문장. 예) "편안한 하루를 선물하세요", "우리 아이를 위한 특별한 선택", "일상을 바꾸는 OO", "OO의 새로운 기준"
- 광고 문어체·번역투: "~을 경험하세요", "~을 만나보세요"(CTA 제외), "완성하세요", "당신", "프리미엄", "특별한", "스마트한 선택"
- 설명적 문구: 이미지가 상세페이지처럼 보이게 특징을 길게 늘어놓는 문장
- 불친절한 짧은 카피: 맥락을 알아야 이해되는 문장. 예) "엄마 손, 해방." "육아가 달라진다." 짧음보다 즉각적인 이해가 우선입니다.
- 근거 없는 과장: 제품 사실에 없는 효능, 수치, 인증, 순위, 최상급(1위, 최고, 최초, 유일, 가장 등), 보장 표현("무조건", "확실히"), 사용 기간, 혜택·기한·한정 수량. 숫자는 제품 사실에 있는 것만 그대로 씁니다. 식품·화장품·치약·의약외품·의료기기·건강기능식품이면 "충치 예방", "면역력" 같은 질병 예방·치료 표현도 쓰지 않습니다.

[사실을 부풀리지 말 것 — 말투는 생생하게, 내용은 사실 그대로]
- 비유나 비교로 크기·무게·효과를 새로 만들지 않습니다. 사실에 있는 숫자와 표현을 그대로 씁니다. (나쁨: "달걀만큼 가벼운", "주먹만 한" / 좋음: "75g이라 가벼워요")
- 사실보다 센 단정을 하지 않습니다: "다", "모두", "전부", "절대", "~없도록", "완벽". (사실이 "흘린 음식을 받아줘요"라면 "흘린 음식을 받아줘요"까지만. "다 받아요", "국물까지" X)
- 사실에 없는 결과·느낌을 보장하지 않습니다: "거부 없는", "부담 없이", "푹 자요", "쑥쑥", "스며들지 않는".
- 가격 비교 근거가 없으면 "가성비", "저렴한", "아끼세요" 같은 가격 평가를 쓰지 않습니다.
- 과한 속어("지옥", "개꿀", "미쳤다")는 쓰지 않습니다.
- 구매 후기에 있는 표현은 써도 되지만, 후기에 적힌 범위 안에서만 씁니다. (예: 후기 "싱크대에서 쓱 헹구면 끝" → "싱크대에서 쓱 헹구면 끝")
- 소구점 이름에 붙은 유형 표시([...])는 appeal에 그대로 옮기지 말고 이름만 적습니다.

[레퍼런스 구조]
- 레퍼런스에서는 칸 구성(칸의 종류·순서·개수)과 칸별 글자 수·줄 수만 가져옵니다.
- 카피의 내용·후킹 방식·톤·말투·무드·문장 형식(질문형인지 등)은 레퍼런스를 따르지 않습니다. 레퍼런스가 없을 때와 똑같이 소구점과 아래 [만드는 방법]대로 쓰고, 그 카피를 칸과 글자 수에 맞춰 나눠 담습니다.
- 레퍼런스의 문구는 주어지지 않았습니다. 레퍼런스 문장을 흉내 내지 마세요.
- 레퍼런스 구조에 slots(글자 칸 구성)가 있으면, 최종 카피와 대안 모두 그 칸 구성을 그대로 따라 slots 배열로 냅니다. 칸의 순서·개수·역할을 똑같이 하고, 칸마다 글자 수(공백 제외)를 chars에 최대한 똑같이 맞춥니다. 디자인 칸에 그대로 들어가야 하므로 차이는 1~2자 이내여야 합니다. 줄 수(lines)도 맞춥니다. 글자 수를 맞추려고 띄어쓰기를 없애지 마세요. 띄어쓰기는 맞춤법대로 지키고, 낱말을 바꿔서 글자 수를 맞춥니다. (나쁨: "자극없이부드러워", "어느방향이나OK")
  예) 레퍼런스가 [라벨, 라벨, 소제목, 메인 타이틀, 서브 카피, CTA]면 6칸을 모두 채웁니다. 라벨이 2개면 서로 다른 제품 사실로 채웁니다.
  "혜택 배지"(할인율·1+1·증정 등)는 제품 사실에 그 혜택이 있을 때만 채웁니다. 없으면 그 칸의 text를 빈 문자열로 둡니다. 할인·증정·체험팩을 지어내면 안 됩니다. 혜택에 조건(첫구매·쿠폰·기간·회원)이 붙어 있으면 조건도 함께 씁니다. (좋음: "첫구매 20%" / 나쁨: 조건을 빼고 "20%"만)
  "말풍선"은 4~12자 안팎의 짧은 구어체 한마디입니다. (예: "이거면 돼요", "벌써 다 먹었어요?") 효능을 말하지 말고 감정·반응만 담습니다. "안 아파요", "안 울어요"처럼 아기의 감각·반응을 단정하지 않습니다(리뷰에 그 반응이 있을 때만 그 정도로). 판매처를 안내하는 말풍선에는 자료에 적힌 판매처 이름만 쓰고, 없으면 "공식몰"이라고만 씁니다. "OO몰"처럼 이름을 지어내지 않습니다.
  "소제목"은 메인 타이틀을 받쳐 주는 짧은 한 줄입니다. 메인 타이틀과 같은 말을 반복하지 않습니다.
  "수치 배지"는 제품 사실에 실제로 있는 숫자 성과(만족도·테스트 결과·판매량 등)만, 조건(조사 기관·기간)이 있으면 그 뜻을 살려 씁니다. 그런 숫자가 없으면 그 칸의 text를 빈 문자열로 둡니다. 숫자를 지어내면 안 됩니다.
  "라벨"이 레퍼런스에 있으면 빼지 말고 제품 사실(특징·제품명)로 채웁니다. 라벨이 여럿이면 서로 다른 사실로 채웁니다.
  줄 바꿈: 칸의 lines가 2 이상이면 정확히 그 줄 수만큼 \n으로 나눕니다. 의미 덩어리 사이에서만 끊고, 조사·꾸밈말과 꾸밈을 받는 말 사이에서는 끊지 않습니다. 줄마다 길이가 크게 차이 나지 않게 합니다.
    (좋음: "몸에는 왜\n아무거나 발라요?" / 나쁨: "샤워 후의 나른함\n이대로 쭉 가길\n바란 적 없나요?"처럼 lines보다 많이 나누거나, "이대로 쭉\n가길"처럼 말이 끊기는 곳)
  줄마다 강조: 칸에 line_emphasis가 있으면(예: ["가늘게", "굵게", "굵게·강조색"]) 줄마다 그 강조에 맞는 말을 놓습니다.
    "가늘게" 줄은 상황·대상을 여는 가벼운 말, "굵게" 줄은 핵심 메시지, "강조색" 줄에는 스크롤을 멈추게 할 가장 중요한 말(질문의 핵심, 문제, 혜택)을 둡니다.
    강조색 줄에 조사나 군더더기만 남지 않게 줄을 나눕니다. (좋음: "얼굴은 꼼꼼하게 챙기는데 / 몸에는 왜 / 아무거나 발라요?" — 셋째 줄이 핵심 질문 / 나쁨: 핵심 말이 가는 줄에 들어가고 강조색 줄에 "있나요?"만 남는 것)
  칸마다 그 자체로 끝나는 말이어야 합니다. 서브 카피·라벨이 메인 타이틀 문장의 뒷부분처럼 이어지지 않게 씁니다. (나쁨: 타이틀 "~바란 적 없나요?" 아래 서브 "목욕 후의 나른함을 오래도록 유지시켜줘요"처럼 같은 말을 이어 받기)
  칸에 "hash": true가 있으면(레퍼런스가 해시태그로 강조한 칸) 그 칸에서 짧은 핵심 명사 하나에만 #을 붙입니다. 자연스러운 위치에 한 번만 씁니다. #은 명사, 또는 "첫"·"찐" 같은 짧은 꾸밈말 앞에만 붙이고 동사·형용사 앞에는 붙이지 않습니다. (좋음: "우리 아이 #첫 칫솔", "엄마들의 #찐 육아템" / 나쁨: "#연약한잇몸 작은 입에도", "굴려도 다 #닦여요", "작은 입에 #딱맞춤", "#초미세모 가 정답"). 해시태그로 문장을 시작하지 말고 앞에 짧은 말을 둡니다 ("우리 아이 #첫 ○○"처럼).
  이때도 main_title·sub_copy·cta·label에는 해당 칸의 내용을 함께 적습니다(라벨이 여러 개면 label에는 첫 번째 라벨).
  slots가 없으면 slots 필드는 생략합니다.
- ref_applied에는 칸 구성과 글자 수를 어떻게 맞췄는지만 한 줄로 적습니다. 레퍼런스가 없으면 빈 문자열.

[만드는 방법]
1. 소구점마다 머릿속으로 후보를 여러 개 써 본 뒤, 가장 강한 1개를 최종 카피로, 서로 다른 방향의 대안 2개를 alts로 냅니다. 대안은 같은 소구점을 다른 후킹 유형으로 씁니다.
2. 출력하기 전에 모든 카피를 스스로 점검하고, 걸리면 고친 최종본만 냅니다.
   - 메인 타이틀만 읽고도 1초 안에 무슨 말인지 이해되는가?
   - 브랜드명을 지우면 경쟁사 광고로도 쓸 수 있는 문장인가? → 그렇다면 다시 씁니다.
   - 제품 사실에 없는 효능·수치를 슬쩍 넣지 않았는가?
   - 최종 카피 5개가 정말 서로 다른 구매 이유를 말하는가?
   - 문장이 중간에 끊기지 않았는가? 글자 수를 맞추려고 단어를 자르지 말고 더 짧은 문장으로 다시 씁니다. (나쁨: "부담 없는 부드러운 모")
   - 오탈자가 없는가? 특히 제품명(예: 칫솔/첫솔)을 자료와 똑같이 썼는가?
   - CTA 동사가 사실과 맞는가? 체험·무료·증정은 제품 사실에 있을 때만 씁니다. 없으면 "보러가기"를 씁니다.
3. test_picks — 최종 카피 중 Meta에서 가장 먼저 태울 2개를 고르고 이유를 한두 줄로 씁니다. 기준: Pain Point의 강도 / 메시지 이해 속도 / 제품 USP와의 연결 / 구매 의도와의 거리 / 이미지로 표현하기 쉬운지 / 스크롤을 멈추게 하는지. 두 개는 가능하면 서로 다른 가설(다른 후킹 유형)을 검증하도록 고릅니다.
- evidence에는 그 카피가 근거한 제품 사실의 quote를 그대로 복사해 적으세요.

JSON으로만: {"copies":[{"appeal":"소구점 이름","hook":"후킹 유형","main_title":"","sub_copy":"","cta":"","label":"","promo":"","slots":[{"role":"라벨","text":""}],"evidence":"","alts":[{"hook":"","main_title":"","sub_copy":"","cta":"","label":"","promo":"","slots":[{"role":"","text":""}],"evidence":""}]}],"test_picks":[{"appeal":"소구점 이름","reason":""}],"ref_applied":""}
copies는 소구점마다 1개씩, 소구점 순서대로.`;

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
/** 6글자 조각 중 자료에 있는 비율 (AI가 인용하며 '보호해줍니다'→'보호합니다'처럼 한두 글자 바꾼 경우를 위해) */
function gramHit(q, materialNorm) {
  const k = 6;
  let hit = 0, tot = 0;
  for (let i = 0; i + k <= q.length; i += 3) {
    tot += 1;
    if (materialNorm.includes(q.slice(i, i + k))) hit += 1;
  }
  return tot ? hit / tot : 0;
}
export function quoteFound(quote, materialNorm) {
  const q = norm(quote);
  if (q.length < 6) return false;
  if (materialNorm.includes(q)) return true;
  // 12글자 넘는 인용은 거의 그대로(80% 이상) 있으면 찾은 것으로 본다. 지어낸 문장은 조각이 거의 안 맞는다
  return q.length >= 12 && gramHit(q, materialNorm) >= 0.8;
}
/** AI가 조금 바꿔 쓴 근거를 제품 사실의 원문 인용으로 되돌린다 (보여 줄 때 정확한 원문이 나오게) */
export function snapQuote(quote, facts) {
  const q = norm(quote);
  if (q.length < 6) return quote;
  let best = null, score = 0;
  for (const f of facts || []) {
    const fq = String((f && f.quote) || "");
    const n = norm(fq);
    if (!n) continue;
    if (n.includes(q) || q.includes(n)) return n.length >= q.length ? quote : fq;
    const sc = gramHit(q, n);
    if (sc > score) [best, score] = [fq, sc];
  }
  return best && score >= 0.7 ? best : quote;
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
  (data.appeals || []).slice(0, 5).forEach((a, i) => {
    if (!a || typeof a !== "object" || !a.name) return;
    const q = String(a.quote || "");
    const src = sourceOf(q);
    const strong = String(a.strength || "").startsWith("강");
    const reasons = [];
    if (!src) reasons.push("근거 인용을 자료에서 찾지 못했어요");
    if (!strong) reasons.push("근거가 약해요");
    appeals.push({
      id: i, name: String(a.name).trim(), buying_reason: String(a.buying_reason || "").trim(), quote: q.trim(), source: src,
      type: String(a.type || "").trim(), feature: String(a.feature || "").trim(), benefit: String(a.benefit || "").trim(),
      desire: String(a.desire || "").trim(), angle: String(a.angle || "").trim(),
      status: reasons.length ? "검증 필요" : "확인됨", reasons,
    });
  });
  const insight = String(data.insight || "").trim();
  const chains = (data.chains || []).map((c) => String(c).trim()).filter(Boolean).slice(0, 4);
  const pi = data.product_info && typeof data.product_info === "object" ? data.product_info : {};
  const product_info = { brand: String(pi.brand || "").trim().slice(0, 40), name: String(pi.name || "").trim().slice(0, 80) };
  return [{ material_text: materialText, image_text: imageText, facts, appeals, insight, chains, gaps: (data.gaps || []).map(String).slice(0, 6), product_info }, meta];
}

export async function referenceStructure(image, attrsText, onWait) {
  const parts = [{ text: attrsText ? `[Part 1 분석 요약]\n${attrsText}` : "[레퍼런스 이미지]" }];
  if (image) parts.push(image);
  const [data, meta] = await callJson(LITE_CHAIN, REF_SYSTEM, parts, { expect: "structure", onWait });
  const refText = String(data.reference_text || "");
  const s = data.structure || {};
  const structure = {};
  for (const k of ["composition", "number_emphasis", "hook_types", "tone"]) structure[k] = s[k] ?? null;
  if (Array.isArray(s.slots)) {
    const slots = s.slots
      .filter((x) => x && typeof x === "object")
      .map((x) => {
        // 칸 글자를 받았으면 직접 센다 (AI가 어림한 숫자보다 정확). 글자 자체는 카피 작성에 넘기지 않는다
        const t = String(x.text || "").replace(/\\n/g, "\n");
        const counted = charCount(t);
        return {
        role: roleByText(normRole(x.role), t),
        chars: Math.min(40, Math.max(1, counted || Math.round(Number(x.chars) || 10))),
        lines: Math.min(3, Math.max(1, t ? t.split("\n").filter((l) => l.trim()).length : Math.round(Number(x.lines) || 1))),
        style: String(x.style || "").slice(0, 60),
        // 줄마다 강조 정도 (가늘게 / 굵게 / 굵게·강조색) — 카피를 줄마다 어떤 역할로 쓸지 정하는 데 쓴다
        line_emphasis: lineEmphasis(x),
        // 디자인 시안용 위치·색 (카피 작성에는 넘기지 않는다)
        design: designOfSlot(x),
        };
      })
      .slice(0, 8);
    if (slots.some((x) => x.role === "메인 타이틀")) structure.slots = slots; // 메인 타이틀 칸을 못 찾았으면 칸 구성은 쓰지 않는다
  }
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
  // 디자인 정보는 카피 작성 프롬프트로 가지 않게 structure 밖으로 뺀다
  const slotDesigns = (structure.slots || []).map((x) => x.design);
  if (structure.slots) structure.slots = structure.slots.map(({ design, ...rest }) => rest);
  return [
    {
      structure,
      reference_text: refText,
      visible_brand: String(data.visible_brand || "").trim(),
      visible_product: String(data.visible_product || "").trim(),
      layout: cleanLayout(data.layout, slotDesigns),
    },
    meta,
  ];
}

const HEX = /^#[0-9a-f]{6}$/i;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
function cleanBox(b) {
  if (!Array.isArray(b) || b.length !== 4) return null;
  const [x, y, w, h] = b.map(Number);
  if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) return null;
  return [clamp(x, 0, 98), clamp(y, 0, 98), clamp(w, 2, 100), clamp(h, 1.5, 100)];
}
const WEIGHTS = { light: 300, thin: 300, regular: 500, normal: 500, medium: 500, bold: 800, black: 900, heavy: 900 };
function cleanLineStyles(x) {
  return (Array.isArray(x.line_styles) ? x.line_styles : []).slice(0, 4).map((l) => ({
    weight: WEIGHTS[String((l && l.weight) || "").toLowerCase()] || 500,
    color: HEX.test(String((l && l.color) || "")) ? l.color : "",
  }));
}
/** 줄마다 '가늘게' / '굵게' / '굵게·강조색' (강조색 = 다른 줄과 다른 눈에 띄는 색) */
function lineEmphasis(x) {
  const ls = cleanLineStyles(x);
  if (ls.length < 2) return undefined;
  const colors = ls.map((l) => (l.color || "").toUpperCase());
  const neutral = (c) => {
    const m = /^#([0-9A-F]{2})([0-9A-F]{2})([0-9A-F]{2})$/.exec(c);
    if (!m) return true;
    const [r, g, b] = m.slice(1).map((h) => parseInt(h, 16));
    return Math.max(r, g, b) - Math.min(r, g, b) < 40; // 검정·회색·흰색
  };
  const out = ls.map((l, i) => {
    const w = l.weight <= 350 ? "가늘게" : l.weight >= 750 ? "굵게" : "보통";
    const accent = colors[i] && !neutral(colors[i]) && colors.filter((c) => c === colors[i]).length < ls.length;
    return accent ? `${w}·강조색` : w;
  });
  return out.every((e) => e === out[0]) ? undefined : out;
}
function designOfSlot(x) {
  return {
    line_styles: cleanLineStyles(x),
    box: cleanBox(x.box),
    color: HEX.test(String(x.color || "")) ? x.color : "",
    bg: HEX.test(String(x.bg || "")) ? x.bg : "",
    align: ["left", "center", "right"].includes(x.align) ? x.align : "",
    bold: x.bold === true || x.bold === "true",
  };
}
/** 레퍼런스의 배치·색 (디자인 시안용). 칸 위치를 못 읽었으면 null */
function cleanLayout(l, slotDesigns) {
  if (!l || typeof l !== "object") return null;
  if (!slotDesigns.some((d) => d && d.box)) return null;
  const ratio = Number(l.ratio);
  return {
    ratio: Number.isFinite(ratio) && ratio > 0.4 && ratio < 2.5 ? ratio : 1,
    bg_color: HEX.test(String(l.bg_color || "")) ? l.bg_color : "",
    bg_prompt: String(l.bg_prompt || "").slice(0, 400),
    product_box: cleanBox(l.product_box),
    product_desc: String(l.product_desc || "").slice(0, 200),
    slots: slotDesigns,
  };
}

const PRODUCT_FIND_SYSTEM = `상세페이지 이미지 조각들에서 광고에 쓸 제품 사진을 찾습니다.
제품(패키지·본품)이 크고 선명하게 나온 사진 영역 하나를 고르세요. 글자 설명이 많은 영역, 사람 얼굴만 있는 영역, 표·아이콘은 피합니다.
JSON으로만: {"index":0,"box":[x,y,w,h],"reason":""}
index는 조각 번호(0부터), box는 그 조각에서 제품 사진 영역의 위치(왼쪽 위 0, 오른쪽 아래 100, %). 마땅한 사진이 없으면 index를 -1로.`;

/** 상세페이지 조각에서 제품 사진 영역을 찾는다 (무료 가벼운 모델) */
export async function findProductShot(tiles, onWait) {
  const list = (tiles || []).slice(0, 8);
  if (!list.length) return null;
  const parts = [];
  list.forEach((t, i) => parts.push({ text: `[조각 ${i}]` }, t));
  const [data] = await callJson(LITE_CHAIN, PRODUCT_FIND_SYSTEM, parts, { expect: "index", onWait });
  const i = Number(data.index);
  const box = cleanBox(data.box);
  if (!Number.isInteger(i) || i < 0 || i >= list.length || !box) return null;
  return { index: i, box };
}

// ------------------------------------------------------------- 규칙 검사 ----
const SUPERLATIVES = ["1위", "일등", "최고", "최초", "최대", "최상", "최저", "최강", "유일", "No.1", "넘버원", "가장", "세계 최", "국내 최", "업계 최", "압도적", "독보적", "완벽"];
const CERT_TERMS = ["인증", "특허", "임상", "FDA", "식약처", "KC", "ISO", "GMP", "HACCP", "수상", "어워드", "테스트 완료", "검증", "입증", "피부과", "전문의", "논문", "무독성", "무해"];
const EFFICACY_TERMS = ["치료", "완치", "예방", "개선", "효과", "효능", "증가", "감소", "제거", "방지", "회복", "재생", "강화", "향상", "해결", "즉시", "보호"];
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 디자인용 글자 수: 공백·줄바꿈을 뺀 글자 수 */
export const charCount = (t) => String(t || "").replace(/\s/g, "").length;
/** 레퍼런스 칸 글자 수와 이 정도 차이까지는 맞는 것으로 본다 */
export const charTolerance = (target) => Math.max(1, Math.round(target * 0.15));

/** 혜택 문구의 할인율 옆에 자료 속 조건(첫구매·쿠폰·회원·앱)이 있는데 빠졌으면 앞에 붙인다 */
export function withPromoCondition(text, mat) {
  const t = String(text || "").trim();
  const pct = (t.match(/\d+\s*%/) || [])[0];
  if (!pct) return t;
  const near = String(mat || "").split(/\n/).filter((l) => l.replace(/\s/g, "").includes(pct.replace(/\s/g, "")));
  const cond = ["첫구매", "첫 구매", "쿠폰", "회원", "앱"].find((w) => near.some((l) => l.includes(w)));
  if (!cond || t.includes(cond) || t.includes(cond.replace(" ", ""))) return t;
  return `${cond.replace(" ", "")} ${t}`;
}

/** 카피 한 개를 검사한다. 자료에 없는 숫자·최상급·인증·효능 단어, 근거 인용, 레퍼런스 겹침 */
export function checkCopy(c, materialText, refText = "") {
  const body = ["main_title", "sub_copy", "cta", "label", "promo", "extra"].map((k) => String(c[k] || "")).join(" ");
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
  // 혜택 배지: 숫자 없는 혜택(무료배송·증정 등)도 자료에 그 말이 있어야 한다
  const promo = String(c.promo || "").trim();
  if (promo && !/\d/.test(promo)) {
    const words = ["무료배송", "무료", "증정", "사은품", "할인", "쿠폰", "특가", "첫구매", "적립", "세일"].filter((w) => promo.includes(w));
    const miss = words.filter((w) => !mat.includes(w));
    if (!words.length || miss.length) reasons.push(`혜택 배지 '${promo}'이(가) 자료에 없어요`);
  }
  // 혜택 배지에 할인 조건(첫구매·쿠폰 등)이 빠졌는지
  const promoAll = [promo, ...String(c.extra || "").split(" / ").filter((x) => x.startsWith("혜택 배지:")).map((x) => x.slice(6).trim())].filter(Boolean);
  for (const pr of promoAll) {
    const pct = (pr.match(/\d+\s*%/) || [])[0];
    if (!pct) continue;
    const near = mat.split(/\n/).filter((l) => l.replace(/\s/g, "").includes(pct.replace(/\s/g, "")));
    const conds = ["첫구매", "첫 구매", "쿠폰", "회원", "앱"].filter((w) => near.some((l) => l.includes(w)));
    if (conds.length && !conds.some((w) => pr.includes(w.replace(" ", "")) || pr.includes(w))) reasons.push(`혜택 배지 '${pr}'에 조건(${conds[0]})이 빠졌어요`);
  }
  // 해시태그는 명사 앞에만 (동사·형용사 끝말이면 어색함)
  for (const m of body.matchAll(/#([^\s#]+)/g)) {
    if (/(요|다|해|돼|어|춤|함|임)$/.test(m[1])) reasons.push(`해시태그 '#${m[1]}'이(가) 어색해요. 명사 앞에 붙여 주세요`);
  }
  if (/#[^\s#]+\s(가|이|는|은|을|를|로|으로|도)(\s|$)/.test(body)) reasons.push("해시태그 뒤에 조사가 떨어져 있어요 (예: '#초미세모 가')");
  // 판매처 이름(OO몰) 지어내기
  for (const m of body.matchAll(/([가-힣A-Za-z]+)\s?몰/g)) {
    const name = m[0].replace(/\s/g, "");
    if (!/^공식몰$/.test(name) && !mat.replace(/\s/g, "").includes(name)) reasons.push(`판매처 '${m[0]}'이(가) 자료에 없어요`);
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
    for (const k of ["main_title", "sub_copy", "cta", "extra"]) {
      const cn = norm(String(c[k] || ""));
      if (cn.length < 6) continue;
      for (const rl of rlines) if (rl.includes(cn) || cn.includes(rl) || ratio(cn, rl) >= 0.65) similar = true;
    }
  }
  return { status: reasons.length ? "검증 필요" : "확인됨", reasons, flagged, similar };
}

export async function generateCopies(brand, product, facts, appeals, refStructure, materialText, refText, toneNote, onWait, onNote, target = "") {
  const factLines = facts.map((f) => `- ${f.fact} (근거: ${f.quote})`).join("\n");
  const appealLines = appeals
    .map((a, i) => `${i + 1}. ${a.name}${a.type ? ` [${a.type}]` : ""} — 구매 이유: ${a.buying_reason}` + (a.desire ? ` / 소비자 욕구: ${a.desire}` : "") + (a.angle ? ` / 광고 각도: ${a.angle}` : "") + ` (근거: ${a.quote})`)
    .join("\n");
  // 레퍼런스에서는 칸 구성과 글자 수만 넘긴다. 톤·후킹·무드는 넘기지 않아 레퍼런스가 없을 때와 같은 카피 품질을 지킨다
  const struct = refStructure && Array.isArray(refStructure.slots) && refStructure.slots.length
    ? JSON.stringify({ slots: refStructure.slots.map((x) => ({ role: x.role, chars: x.chars, lines: x.lines, ...(x.line_emphasis ? { line_emphasis: x.line_emphasis } : {}), ...(/#/.test(x.style || "") ? { hash: true } : {}) })) })
    : "(레퍼런스 없음)";
  const parts = [
    {
      text:
        `[브랜드] ${brand}\n[제품] ${product}\n\n[제품 사실]\n${factLines}\n\n[소구점 — 순서대로 1개씩 카피를 쓰세요]\n${appealLines}\n\n[레퍼런스 구조]\n${struct}` +
        (toneNote ? `\n\n[광고주 요청 — 톤 참고용일 뿐 사실이 아닙니다]\n${toneNote}` : "") +
        // 타깃(실험): 누가 읽는지 알려 주고 말투·단어·고민 포인트만 맞추게 한다. 사실은 [제품 사실]에서만
        (target ? `\n\n[타깃 — 이 광고를 볼 사람입니다. 이 사람들의 말투·단어·고민 포인트에 맞춰 쓰세요. 타깃에 맞춘다고 [제품 사실]에 없는 내용을 만들지 마세요]\n${target}` : ""),
    },
  ];
  const [data, meta] = await callJson(WRITE_CHAIN, COPY_SYSTEM, parts, { expect: "copies", onWait, onNote });
  const names = appeals.map((a) => a.name);
  const FIELDS = ["hook", "main_title", "sub_copy", "cta", "label", "promo", "evidence"];
  const wantSlots = Boolean(refStructure && Array.isArray(refStructure.slots) && refStructure.slots.length);
  const clean = (raw) => {
    const c = {};
    for (const k of FIELDS) c[k] = String(raw[k] || "").replace(/\\n/g, "\n").trim();
    if (c.promo && !PROMO_WORD.test(c.promo.replace(/\s+/g, ""))) c.promo = "";
    c.evidence = snapQuote(c.evidence, facts); // 조금 바꿔 쓴 근거는 원문 인용으로
    if (wantSlots && Array.isArray(raw.slots)) {
      const slots = raw.slots
        .map((x, ri) => (x && String(x.text || "").trim() ? { role: normRole(x.role), text: String(x.text).replace(/\\n/g, "\n").trim(), ri } : null))
        // 수치 배지에 숫자가 없으면(사실에 수치가 없을 때 AI가 아무 말로 채운 것) 비운다
        // 혜택 배지 칸에 할인·가격·증정 말이 없으면(할인 정보가 없어 AI가 제품 설명으로 채운 것) 비운다 → 화면엔 '할인·행사 정보 자리'
        .map((x) => (x && x.role === "혜택 배지" && !PROMO_WORD.test(x.text.replace(/\s+/g, "")) ? null : x))
        // 숫자만 덩그러니 있는 수치 배지("51")도 무슨 숫자인지 알 수 없으니 비운다
        .map((x) => (x && x.role === "수치 배지" && (!/\d/.test(x.text) || /^[\d,.\s]+$/.test(x.text)) ? null : x))
        .filter(Boolean)
        .slice(0, 8);
      if (slots.length) {
        c.slots = slots;
        syncSlotFields(c);
      }
    }
    // 혜택 배지에 할인 조건(첫구매·쿠폰 등)이 빠졌으면 자료에 있는 조건을 붙인다 ("20%" → "첫구매 20%")
    const fix = (t) => withPromoCondition(t, materialText || "");
    if (c.promo) c.promo = fix(c.promo);
    if (c.slots) {
      for (const x of c.slots) if (x.role === "혜택 배지") x.text = fix(x.text);
      syncSlotFields(c);
    }
    return c;
  };
  let dropped = 0;
  /** 규칙 검사. 레퍼런스 문구와 겹치면 null(제외) */
  const checked = (c) => {
    const chk = checkCopy(c, materialText, refText);
    if (chk.similar) {
      dropped += 1;
      return null;
    }
    return Object.assign(c, { status: chk.status, reasons: chk.reasons, flagged: chk.flagged });
  };
  const rows = (data.copies || [])
    .filter((raw) => raw && typeof raw === "object")
    .map((raw) => ({ raw, c: raw.main_title ? clean(raw) : null, alts: (Array.isArray(raw.alts) ? raw.alts : []).filter((x) => x && x.main_title).map(clean) }));
  // 칸마다 레퍼런스 글자 수와 비교해 둔다 (결과 카드에 표시). 글자 수만 맞추려고 다시 쓰면 카피 품질이 떨어져서 고쳐 쓰지는 않는다
  if (wantSlots) for (const c of rows.flatMap((r) => [r.c, ...r.alts]).filter(Boolean)) c.lenInfo = slotLengthInfo(c, refStructure.slots);
  const copies = [];
  for (const { raw, c: c0, alts: alts0 } of rows) {
    let c = c0 && checked(c0);
    const alts = alts0.map(checked).filter(Boolean).slice(0, 2);
    if (!c) c = alts.shift(); // 최종 카피가 빠졌으면 대안을 올린다
    if (!c) continue;
    c.appeal = String(raw.appeal || "").replace(/\s*\[[^\]]*\]\s*$/, "").trim();
    if (!names.includes(c.appeal) && appeals.length) c.appeal = closeMatch(c.appeal, names, 0.3) || appeals[Math.min(copies.length, appeals.length - 1)].name;
    for (const x of alts) x.appeal = c.appeal;
    c.alts = alts;
    copies.push(c);
  }
  // 제목이 레퍼런스 칸보다 길면 그 제목만 한 번 더 줄인다 (실패하거나 여전히 길면 원래 제목 그대로)
  if (wantSlots) {
    try {
      const m2 = await fitTitles(copies.flatMap((c) => [c, ...c.alts]), refStructure.slots, materialText, refText, onWait);
      if (m2 && onNote) onNote("레퍼런스 칸에 맞춰 긴 제목을 줄였어요");
    } catch {
      /* 줄이기 실패는 무시: 원래 카피를 쓴다 */
    }
  }
  const picks = (data.test_picks || [])
    .filter((p) => p && p.appeal)
    .map((p) => {
      const a = String(p.appeal).replace(/\s*\[[^\]]*\]\s*$/, "").trim();
      return { appeal: copies.some((c) => c.appeal === a) ? a : closeMatch(a, copies.map((c) => c.appeal), 0.3) || a, reason: String(p.reason || "").trim() };
    })
    .slice(0, 2);
  // AI 검수는 쓰지 않음: 요약과 비교해 향·느낌 표현까지 잡는 오탐이 많았음. 원문 대조 규칙 검사(checkCopy)로 충분
  return [copies, meta, dropped, { picks, refApplied: String(data.ref_applied || "").trim() }];
}

/** AI가 카피 전체를 한 번 더 검수해 근거 없는 주장을 찾는다 (실패해도 규칙 검사 결과는 그대로 유지) */
/** slots(칸 구성)를 기본 필드(main_title 등)와 추가 칸(extra)에 맞춰 둔다 (복사·CSV·검수용) */
function syncSlotFields(c) {
  const first = {};
  const extra = [];
  for (const x of c.slots) {
    const key = { "메인 타이틀": "main_title", "서브 카피": "sub_copy", CTA: "cta", 라벨: "label", "혜택 배지": "promo" }[x.role];
    if (key && !first[key]) {
      first[key] = true;
      c[key] = x.text;
    } else extra.push(`${x.role}: ${x.text}`);
  }
  c.extra = extra.join(" / ");
}

const TITLE_FIT_SYSTEM = `광고 카피의 메인 타이틀이 디자인 칸보다 길어서 글자 수를 줄입니다.
- 각 타이틀을 target 글자 수(공백 제외)에 맞춰 다시 씁니다. 차이는 1자 이내여야 합니다.
- 줄 수는 lines와 같게 하고, 줄바꿈은 \\n으로 표시합니다. 줄 길이는 비슷하게 나눕니다.
- 같은 소구점·같은 후킹 방식(질문형이면 질문형, 비교형이면 비교형)·같은 말투를 지킵니다. 핵심 낱말을 남기고 군더더기를 뺍니다.
- 원래 타이틀에 없는 사실·숫자·효과를 새로 넣지 않습니다.
- 띄어쓰기는 맞춤법대로 지키고, 낱말을 자르지 않습니다. 문장이 중간에 끊기면 안 됩니다.
- 끝은 완결된 말로 맺습니다(질문·권유·명사형·감탄 등). '~라면', '~하면', '~하고', '~해서', '~는'처럼 뒤에 말이 더 와야 하는 형태로 끝내지 마세요. (나쁨: "바스락 소리에\\n깨는 아이라면" → 좋음: "바스락 소리에\\n깨는 아이에게")
- 원래 타이틀의 핵심 장면이나 질문은 살립니다. 줄이다 뜻이 약해질 바에는 다른 낱말로 바꿔 씁니다.
JSON으로만: {"results":[{"no":0,"text":"줄인 타이틀"}]}`;

/** 레퍼런스 칸보다 긴 메인 타이틀만 AI로 줄인다. 맞는 결과만 바꾸고 나머지는 그대로 둔다 */
async function fitTitles(list, refSlots, materialText, refText, onWait) {
  const jobs = [];
  for (const c of list) {
    for (const x of c.slots || []) {
      if (x.role !== "메인 타이틀") continue;
      const ref = refSlots[x.ri];
      if (!ref || ref.role !== x.role) continue;
      const len = charCount(x.text);
      if (len - ref.chars > charTolerance(ref.chars)) jobs.push({ c, x, target: ref.chars, lines: ref.lines || x.text.split("\n").length });
    }
  }
  if (!jobs.length) return null;
  const listing = jobs.map((j, i) => `${i}. target ${j.target}자, lines ${j.lines}줄, 소구점: ${j.c.appeal || ""}, 후킹: ${j.c.hook || ""}\n원래: ${j.x.text.replace(/\n/g, "\\n")}`).join("\n\n");
  const [data, meta] = await callJson(WRITE_CHAIN, TITLE_FIT_SYSTEM, [{ text: `[줄일 타이틀]\n${listing}` }], { expect: "results", onWait });
  for (const r of data.results || []) {
    const j = jobs[Number.parseInt(r && r.no, 10)];
    if (!j) continue;
    const text = String(r.text || "").replace(/\\n/g, "\n").trim();
    if (!text || Math.abs(charCount(text) - j.target) > charTolerance(j.target)) continue; // 여전히 길거나 너무 짧으면 그대로
    if (/(라면|하면|으면|하고|해서|는|은|을|를|의)$/.test(text.replace(/[\s.!?…~]+$/, ""))) continue; // 말이 끝나지 않았으면 그대로
    const old = j.x.text;
    j.x.text = text;
    syncSlotFields(j.c);
    const chk = checkCopy(j.c, materialText, refText);
    if (chk.similar || (chk.status !== j.c.status && j.c.status !== "검증 필요")) {
      j.x.text = old; // 근거 확인을 못 넘으면 원래대로
      syncSlotFields(j.c);
      continue;
    }
    j.c.titleFitFrom = old;
  }
  for (const j of jobs) j.c.lenInfo = slotLengthInfo(j.c, refSlots);
  return meta;
}

/** 칸마다 [역할, 지금 글자 수, 레퍼런스 글자 수] */
export function slotLengthInfo(c, refSlots) {
  return (c.slots || []).map((x) => {
    const ref = refSlots[x.ri];
    const target = ref && ref.role === x.role ? ref.chars : null;
    return { role: x.role, len: charCount(x.text), target, ok: target == null || Math.abs(charCount(x.text) - target) <= charTolerance(target) };
  });
}

async function auditCopies(factLines, copies, brand, product, onWait) {
  if (!copies.length) return null;
  const listing = copies.map((c, i) => `${i}. ${c.main_title} / ${c.sub_copy} / CTA: ${c.cta} / 라벨: ${c.label}` + (c.promo ? ` / 혜택 배지: ${c.promo}` : "") + (c.extra ? ` / ${c.extra}` : "")).join("\n");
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
  if (c.slots && c.slots.length) {
    return `[${c.appeal} · ${c.hook}]\n` + c.slots.map((x) => `${x.role}: ${x.role === "CTA" ? `[ ${x.text} → ]` : x.text.replace(/\n/g, " / ")}`).join("\n");
  }
  const t = String(c.main_title || "").replace(/\n/g, " / ");
  return `[${c.appeal} · ${c.hook}]\n메인 타이틀: ${t}\n서브 카피: ${c.sub_copy}\nCTA: [ ${c.cta} → ]` + (c.label ? `\n라벨: ${c.label}` : "") + (c.promo ? `\n혜택 배지: ${c.promo}` : "");
}

export function copiesToCsv(copies, picks = []) {
  const cell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const pickOf = (c) => (picks.find((p) => p.appeal === c.appeal) || {}).reason || "";
  const rows = [["소구점", "구분", "후킹 유형", "메인 타이틀", "서브 카피", "CTA", "라벨 문구", "혜택 배지", "추가 칸(소제목·라벨 등)", "근거(자료 원문)", "상태", "검증 사유", "우선 테스트 이유"]];
  const row = (c, kind, pick) => [c.appeal, kind, c.hook, String(c.main_title || "").replace(/\n/g, " "), c.sub_copy, c.cta, c.label, c.promo || "", c.extra || "", c.evidence, c.status, (c.reasons || []).join(" / "), pick];
  for (const c of copies) {
    rows.push(row(c, "최종", pickOf(c)));
    (c.alts || []).forEach((x, i) => rows.push(row(x, `대안 ${i + 1}`, "")));
  }
  return "\ufeff" + rows.map((r) => r.map(cell).join(",")).join("\r\n"); // 엑셀에서 한글이 안 깨지게
}

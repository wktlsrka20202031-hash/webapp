# 광고 소재 도우미 — Cloudflare 버전

Streamlit 없이 Cloudflare Workers(무료)에서 돌아가는 버전입니다. 기능은 기존 앱과 같습니다.
- 파트 1: 레퍼런스 이미지·요청 문구 → 핀터레스트·메타 광고 라이브러리 검색 키워드
- 파트 2: 브랜드·제품명 → 자료 조사 → 구매 인사이트 → 소구점 5개 → 소구점별 카피(대안 2개 포함) → 먼저 테스트할 2개 (검증 필요 표시, CSV 받기)
  카피 기준은 metacopy 스킬(Feature→Benefit→Desire→Angle, 피해야 할 카피, 자기 점검)을 따른다 — `public/js/engine.js`의 MATERIAL_SYSTEM·COPY_SYSTEM

배포하면 `https://ad-creative-helper.<내계정>.workers.dev` 주소가 생깁니다.

## 배포 (GitHub 연결, 명령어 없이)

1. 이 `cloudflare` 폴더를 GitHub 저장소(`webapp`)에 올립니다.
2. Cloudflare 대시보드 → **Workers & Pages** → **Create** → **Import a repository** → `webapp` 저장소 선택
3. 설정 화면에서
   - **Root directory**(경로): `cloudflare`
   - Deploy command: `npx wrangler deploy` (기본값 그대로)
4. **Deploy**를 누릅니다.
5. 만들어진 Worker → **Settings → Variables and Secrets** → **Add** 에서 *Secret*으로 넣습니다.
   - `GEMINI_API_KEY` (필수) — Streamlit Secrets에 넣었던 값 그대로
   - `APP_PASSWORD` (선택) — 넣으면 팀 비밀번호 화면이 생겨요
   - `NAVER_CLIENT_ID`, `NAVER_CLIENT_SECRET` (선택) — 네이버 자동 조사
   - `GOOGLE_SEARCH` = `on` (선택) — Gemini 키를 **유료 등급**으로 바꾼 경우에만. 무료 키는 구글 검색을 쓸 수 없어요.

   네이버 키도 `GOOGLE_SEARCH`도 없으면, 카피 기획은 '네이버쇼핑에서 찾기 → 상품 페이지 링크 붙여넣기(또는 📋 버튼)' 순서로 동작해요. 돈이 들지 않아요.
6. 다시 배포(Deployments → 최신 배포 → Retry 또는 GitHub에 아무 변경이나 push)하면 끝.

이후 GitHub에 push할 때마다 자동으로 다시 배포됩니다.

## 캡처 도우미 (크롬 확장 프로그램)
`extension/` 폴더. 설치하면 카피 기획에서 브랜드명·제품명만 넣어도 네이버쇼핑에서 상품을 찾아 상세페이지를 펼치고 전체 캡처해서 카피까지 만들어요. 돈이 들지 않아요.
- 사용자 안내: 사이트의 `/helper.html`
- 확장 프로그램을 고치면 `python3 extension/build-zip.py`로 `public/downloads/copy-capture-helper.zip`을 다시 만들어 함께 올리세요.
- 사이트 주소가 바뀌면 `extension/manifest.json`의 `content_scripts.matches`도 바꿔야 해요.

## 내 도메인 연결 (선택)
Worker → **Settings → Domains & Routes → Add → Custom domain** 에서 Cloudflare에 등록된 도메인을 고르면 됩니다.

## 명령어로 배포하고 싶을 때
```bash
cd cloudflare
npm install
npx wrangler login
npx wrangler deploy
npx wrangler secret put GEMINI_API_KEY
```

## 내 컴퓨터에서 시험
`.dev.vars.example`을 `.dev.vars`로 복사해 키를 넣고 `npx wrangler dev` → http://localhost:8787

## 기존 앱과 달라진 점
- 기밀 모드(이 컴퓨터의 Ollama AI)는 클라우드에서는 쓸 수 없어 뺐습니다.
- 📋 북마크 버튼은 새 주소로 다시 끌어다 놓아야 합니다 (카피 기획 화면에 있음).
- 네이버 검색의 하루 3,000회 자체 제한은 없습니다. 한 번 실행에 4회 쓰므로 팀 사용량에서는 무료 한도(25,000회)에 닿기 어렵습니다.
- Gemini 모델 이름을 바꿀 때는 `public/js/api.js`의 모델 목록을 고칩니다.
- 무료 한도: Flash 계열 각 하루 20회, Flash-Lite 각 500회, Gemma 4 각 14,400회(2026-12 기준, AI Studio → Rate limit에서 확인). 카피 쓰기는 Flash 4종 → Gemma 4 → Flash-Lite 순서로 넘어가서 사실상 한도에 걸리지 않아요. 대신 Gemma로 넘어가면 1~2분 걸려요.

## 구조
- `src/worker.js` — 서버: 비밀 키 보관, Gemini 호출 전달, 상세페이지·네이버 검색 대신 가져오기, 비밀번호
- `public/` — 화면 (HTML·CSS·JS). 페이지 분석·이미지 자르기는 무료 한도를 넘지 않게 브라우저에서 합니다.

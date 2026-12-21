# 배포 가이드 — 어디서든 열리는 HTML 주소 만들기

이 프로젝트(`입찰·제안서류 로컬 검토기`)는 백엔드 서버나 외부 API 키가 필요 없는 **100% 정적 웹 문서**입니다.  
업로드한 한글(`.hwp`, `.hwpx`) 및 `.pdf` 파일은 모두 사용자의 브라우저 안에서만 분석되므로 **회사·입찰 보안 문서가 외부 서버로 전송되지 않습니다.**

---

## 방법 1. Netlify Drop (가장 빠름 · 약 1분)

1. [https://app.netlify.com/drop](https://app.netlify.com/drop) 에 접속합니다. (무료 회원가입)
2. 이 프로젝트 폴더(`제안서류 검토기`) 전체를 브라우저 화면에 드래그 앤 드롭합니다.
3. 몇 초 후 `https://무작위이름.netlify.app` 형태의 **HTTPS 주소**가 생성됩니다.
4. 팀원에게 이 주소만 공유하면 PC·노트북·모바일 어디서든 바로 열어 사용할 수 있습니다.
5. (선택) Site Settings → Change site name 에서 원하는 영문 주소로 변경할 수 있습니다.

---

## 방법 2. GitHub Pages (영구 무료 주소)

1. [https://github.com](https://github.com) 에서 새 저장소(Repository)를 생성합니다. (예: `bid-review`)
2. 저장소에 이 폴더의 모든 파일(`index.html`, `css/`, `js/`, `DEPLOY.md`)을 업로드합니다.
3. 저장소 상단 **Settings** → 왼쪽 메뉴 **Pages** 이동
4. **Source**: `Deploy from a branch` / **Branch**: `main`, `/ (root)` 선택 후 **Save**
5. 1~2분 뒤 `https://<본인아이디>.github.io/bid-review/` 주소로 접속할 수 있습니다.

---

## 방법 3. Cloudflare Pages (빠른 글로벌 CDN)

1. Cloudflare 대시보드 → **Workers & Pages** → **Create** → **Pages** → **Upload assets**
2. 프로젝트 이름을 입력하고 이 폴더의 파일을 업로드하면 `https://<프로젝트명>.pages.dev` 주소가 즉시 발급됩니다.

---

## 로컬 PC에서 바로 실행하기

- **방법 A**: 폴더 안의 `index.html` 파일을 Chrome / Edge 브라우저로 더블클릭하여 엽니다. (ES 모듈이 아닌 일반 스크립트 구조라 `file://` 환경에서도 그대로 동작합니다.)
- **방법 B**: VS Code의 **Live Server** 확장으로 열거나, 터미널에서 아래 명령 실행 후 `http://localhost:8000` 접속:
  ```powershell
  python -m http.server 8000
  ```

---

## 참고 사항 (브라우저 로컬 분석 특성)

- **지원 파일**: `.hwp` (한글 5.0), `.hwpx`, `.pdf` (텍스트 PDF · 사전 OCR 처리 PDF · 스캔 이미지 PDF), `.txt`
- **스캔 이미지 PDF (로컬 OCR 지원)**: 사업자등록증·인감증명서처럼 텍스트 레이어가 없는 스캔 이미지 PDF도 내장 **로컬 OCR(`Tesseract.js`, 한글+영문)**이 브라우저 안에서 직접 글자를 읽어 검토합니다. 업로드한 파일은 외부 서버로 전송되지 않습니다.
  - 상단의 **스캔 PDF 업로드 시 자동 로컬 OCR 실행** 체크를 켜두면 업로드 직후 스캔 페이지를 자동으로 판독합니다.
  - 파일 목록의 **스캔 OCR** 버튼 또는 **원문 & 스캔 뷰어 → 이 PDF 스캔 OCR 실행** 버튼으로 개별 실행할 수도 있습니다.
  - 최초 OCR 실행 시 한글·영문 언어 데이터(`traineddata`)를 한 번 내려받으므로 인터넷 연결이 필요하며, 도장·손글씨·저해상도 숫자는 **PDF 화면(스캔 확인)**에서 최종 육안 확인하세요.
- **최초 1회 인터넷 연결 필요**: `pdf.js`, `JSZip`, `CFB`, `pako`, `tesseract.js` 파싱 라이브러리를 CDN에서 불러오므로 인터넷이 연결된 환경에서 열어야 `.hwp`/`.hwpx`/`.pdf` 파싱 및 OCR이 작동합니다.
- **엑셀 내보내기**: `엑셀(CSV) 내보내기` 파일은 UTF-8 BOM을 포함해 Windows Microsoft Excel에서 한글 깨짐 없이 바로 열립니다.

/**
 * window.BidReview.CriteriaExtractor
 * 공고문 → 기타서류 검토 기준 추출
 * 제안요청서(RFP) → 정량제안서 5대 영역(목차·참여인력·실적·경영현황·기타) 기준 추출
 */
(function (global) {
  'use strict';

  global.BidReview = global.BidReview || {};

  let itemSeq = 1;
  function makeId(prefix) {
    itemSeq += 1;
    return `${prefix || 'crit'}_${itemSeq}`;
  }

  function normalizeSpace(s) {
    return String(s || '').replace(/\s+/g, ' ').trim();
  }

  function extractSnippet(text, index, radius) {
    if (!text || index < 0) return '';
    const r = radius || 85;
    const start = Math.max(0, index - Math.floor(r * 0.45));
    const end = Math.min(text.length, index + Math.ceil(r * 0.85));
    let snippet = text.slice(start, end).replace(/\s+/g, ' ').trim();
    if (start > 0) snippet = '…' + snippet;
    if (end < text.length) snippet = snippet + '…';
    return snippet;
  }

  function parseKoreanDate(str) {
    if (!str) return null;
    const s = String(str);
    let m = s.match(/(20\d{2})\s*[.\-\/년]\s*(\d{1,2})\s*[.\-\/월]\s*(\d{1,2})\s*일?/);
    if (!m) return null;
    const year = parseInt(m[1], 10);
    const month = parseInt(m[2], 10);
    const day = parseInt(m[3], 10);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const dt = new Date(year, month - 1, day);
    if (dt.getFullYear() !== year || dt.getMonth() !== month - 1 || dt.getDate() !== day) return null;
    const pad = function (n) { return String(n).padStart(2, '0'); };
    return {
      year,
      month,
      day,
      iso: `${year}-${pad(month)}-${pad(day)}`,
      timestamp: dt.getTime(),
      raw: m[0]
    };
  }

  function extractAllDates(text) {
    const out = [];
    if (!text) return out;
    const re = /(20\d{2})\s*[.\-\/년]\s*(\d{1,2})\s*[.\-\/월]\s*(\d{1,2})\s*일?/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      const parsed = parseKoreanDate(m[0]);
      if (parsed) {
        out.push(Object.assign({}, parsed, {
          index: m.index,
          context: extractSnippet(text, m.index, 60)
        }));
      }
    }
    return out;
  }

  function combineDocsText(docs) {
    return (docs || [])
      .map(function (d) { return d && d.text ? d.text : ''; })
      .filter(Boolean)
      .join('\n\n');
  }

  function firstMatchGroup(text, regexList) {
    for (let i = 0; i < regexList.length; i += 1) {
      const m = text.match(regexList[i]);
      if (m && m[1]) {
        const val = normalizeSpace(m[1]).replace(/^[:"'\s\-]+|[:"'\s\-]+$/g, '');
        if (val && val.length >= 2) return val;
      }
    }
    return '';
  }

  function extractSectionSlice(text, headingPatterns, maxLen) {
    const limit = maxLen || 3500;
    for (let i = 0; i < headingPatterns.length; i += 1) {
      const re = headingPatterns[i];
      const m = text.match(re);
      if (m && typeof m.index === 'number') {
        return text.slice(m.index, m.index + limit);
      }
    }
    return '';
  }

  function extractLineAt(text, index) {
    if (!text || index < 0) return '';
    const lineStart = text.lastIndexOf('\n', index) + 1;
    const lineEnd = text.indexOf('\n', index);
    return text.slice(lineStart, lineEnd >= 0 ? lineEnd : text.length).trim();
  }

  const flexKoreanRegexCache = new Map();

  function toFlexKoreanRegex(term) {
    const clean = String(term || '').trim();
    if (!clean) return null;
    const key = clean.replace(/\s+/g, '');
    if (!key) return null;
    const cached = flexKoreanRegexCache.get(key);
    if (cached) return cached;
    // Escape regex metacharacters and allow flexible whitespace between Korean chars
    const chars = Array.from(key);
    const parts = chars.map(function (ch) {
      return ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    });
    const re = new RegExp(parts.join('\\s*'), 'i');
    if (flexKoreanRegexCache.size < 4000) flexKoreanRegexCache.set(key, re);
    return re;
  }

  function findFirstKeyword(text, keywords) {
    if (!text) return null;
    const lower = text.toLowerCase();
    for (let i = 0; i < keywords.length; i += 1) {
      const kw = keywords[i];
      if (!kw) continue;
      let idx = lower.indexOf(kw.toLowerCase());
      if (idx < 0) {
        const flexRe = toFlexKoreanRegex(kw);
        if (flexRe) {
          const fm = text.match(flexRe);
          if (fm && typeof fm.index === 'number') idx = fm.index;
        }
      }
      if (idx >= 0) {
        return {
          keyword: kw,
          index: idx,
          line: extractLineAt(text, idx),
          snippet: extractSnippet(text, idx, 90)
        };
      }
    }
    return null;
  }

  function parseValidityMonthsFromText(snippet) {
    if (!snippet) return null;
    const m = snippet.match(/(\d{1,2})\s*개월\s*이내/);
    if (m) return parseInt(m[1], 10);
    const mDays = snippet.match(/(\d{1,3})\s*일\s*이내/);
    if (mDays) {
      const days = parseInt(mDays[1], 10);
      if (days >= 25 && days <= 35) return 1;
      if (days >= 80 && days <= 95) return 3;
    }
    return null;
  }

  function parseCopiesFromText(snippet) {
    if (!snippet) return '';
    const m = snippet.match(/(\d{1,2})\s*부/);
    return m ? `${m[1]}부` : '';
  }

  function detectDocumentAttributes(contextText, globalDocSection) {
    const combined = (contextText || '') + ' ' + (globalDocSection || '').slice(0, 600);
    const localValidity = parseValidityMonthsFromText(contextText);
    const localCopies = parseCopiesFromText(contextText);
    const requiresOriginalStamp = /원본\s*대조필/.test(contextText || '') || /사본.*원본\s*대조필/.test(combined);
    const requiresSeal = /(법인\s*인감|사용\s*인감|인감\s*날인|직인\s*날인)/.test(contextText || '');
    return {
      validityMonths: localValidity,
      copies: localCopies,
      requiresOriginalStamp,
      requiresSeal
    };
  }

  const NOTICE_DOC_TEMPLATES = [
    // 기본 입찰참가 서류 (6종)
    {
      key: 'bid_application',
      name: '입찰참가신청서',
      group: 'basic',
      defaultRequired: '필수',
      keywords: ['입찰참가신청서', '입찰 참가신청서', '입찰참가 신청서'],
      signatures: ['입찰참가신청서', '귀 기관의 입찰', '입찰에 참가하고자'],
      alwaysRecommended: true,
      noteHint: '공고번호·공고명·업체정보 기재 및 인감 날인 확인'
    },
    {
      key: 'business_reg',
      name: '사업자등록증',
      group: 'basic',
      defaultRequired: '필수',
      keywords: ['사업자등록증', '사업자등록증명', '사업자등록증명원'],
      signatures: ['사업자등록증', '등록번호', '개업연월일', '법인등록번호'],
      alwaysRecommended: true,
      noteHint: '사본 제출 시 원본대조필 날인 여부 확인'
    },
    {
      key: 'corp_registry',
      name: '법인등기부등본',
      group: 'basic',
      defaultRequired: '필수',
      keywords: ['법인등기부등본', '등기사항전부증명서', '법인등기사항전부증명서', '법인등기부'],
      signatures: ['등기사항전부증명서', '법인등기부등본', '임원에 관한 사항', '본점'],
      alwaysRecommended: true,
      defaultValidityCheck: true,
      noteHint: '말소사항 포함/제외 및 유효기간(통상 3개월 이내) 확인'
    },
    {
      key: 'seal_cert',
      name: '인감증명서',
      group: 'basic',
      defaultRequired: '필수',
      keywords: ['인감증명서', '법인인감증명서', '개인인감증명서'],
      signatures: ['인감증명서', '법인인감증명서', '인감신고'],
      alwaysRecommended: true,
      defaultValidityCheck: true,
      noteHint: '공고일 기준 발급 유효기간(통상 3개월 이내) 및 선명도 확인'
    },
    {
      key: 'seal_usage',
      name: '사용인감계',
      group: 'basic',
      defaultRequired: '조건부',
      keywords: ['사용인감계'],
      signatures: ['사용인감계', '사용인감을', '위 인감은'],
      alwaysRecommended: true,
      noteHint: '사용인감 사용 시 필수 제출 (법인인감·사용인감 모두 날인)'
    },
    {
      key: 'g2b_cert',
      name: '경쟁입찰참가자격등록증',
      group: 'basic',
      defaultRequired: '필수',
      keywords: ['경쟁입찰참가자격등록증', '입찰참가자격등록증', '나라장터 경쟁입찰참가자격'],
      signatures: ['경쟁입찰참가자격등록증', '조달청', '입찰참가자격등록', '나라장터'],
      alwaysRecommended: true,
      noteHint: '나라장터 출력본, 공고 요구 업종코드 등록 여부 확인'
    },

    // 입찰대리인 재직여부 확인서류 (4종)
    {
      key: 'poa',
      name: '위임장',
      group: 'agent',
      defaultRequired: '조건부',
      keywords: ['위임장'],
      signatures: ['위임장', '수임인', '위임인', '대리인으로 선임'],
      alwaysRecommended: false,
      noteHint: '입찰대리인 방문 제출/참석 시 필수'
    },
    {
      key: 'employment_cert',
      name: '재직증명서',
      group: 'agent',
      defaultRequired: '조건부',
      keywords: ['재직증명서'],
      signatures: ['재직증명서', '재직하고 있음을 증명', '소속/직위'],
      alwaysRecommended: false,
      noteHint: '입찰대리인 재직 확인용 (발급일 및 직인 확인)'
    },
    {
      key: 'id_card',
      name: '신분증 (사본)',
      group: 'agent',
      defaultRequired: '조건부',
      keywords: ['신분증', '신분증 사본', '신분증명서', '주민등록증', '운전면허증', '자동차운전면허증', '여권', '모바일 신분증'],
      signatures: ['주민등록증', '운전면허증', '자동차운전면허증', '여권', 'PASSPORT', 'DRIVER', '경찰청장', '구청장', '외교부장관'],
      alwaysRecommended: false,
      noteHint: '한국 표준 신분증(주민등록증·운전면허증·여권·모바일신분증 등) 사본, 주민번호 뒷자리 마스킹 확인'
    },
    {
      key: 'insurance_4',
      name: '4대보험가입증명서',
      group: 'agent',
      defaultRequired: '조건부',
      keywords: ['4대보험', '4대사회보험', '사대보험', '가입자명부', '자격득실확인서', '국민연금 가입', '건강보험 자격'],
      signatures: ['4대사회보험', '4대보험', '사업장가입자명부', '건강보험자격득실', '국민연금', '고용보험'],
      alwaysRecommended: false,
      noteHint: '입찰대리인 재직 입증용 (국민연금·건강·고용·산재보험 중 공고문 지정 서류)'
    },

    // 입찰참가자격 증명 및 기타 서류
    {
      key: 'sw_cert',
      name: '소프트웨어사업자 신고확인서',
      group: 'qualification',
      defaultRequired: '필수',
      keywords: ['소프트웨어사업자', 'SW사업자', '소프트웨어 사업자', '1468', '컴퓨터관련서비스사업'],
      signatures: ['소프트웨어사업자', '소프트웨어산업', '1468', '컴퓨터관련서비스사업'],
      alwaysRecommended: false,
      noteHint: '업종코드(예: 1468) 및 유효기간 확인'
    },
    {
      key: 'direct_prod',
      name: '직접생산확인증명서',
      group: 'qualification',
      defaultRequired: '필수',
      keywords: ['직접생산확인증명서', '직접생산확인'],
      signatures: ['직접생산확인증명서', '중소기업제품 공공구매', '세부품명'],
      alwaysRecommended: false,
      noteHint: '세부품명번호 및 입찰마감일 기준 유효기간 확인'
    },
    {
      key: 'sme_cert',
      name: '중소기업·소상공인 확인서',
      group: 'qualification',
      defaultRequired: '필수',
      keywords: ['중소기업확인서', '중소기업 확인서', '소상공인확인서', '중·소기업·소상공인', '중소기업·소상공인'],
      signatures: ['중소기업 확인서', '중·소기업·소상공인', '소상공인 확인서'],
      alwaysRecommended: false,
      noteHint: '공공기관 입찰용 유효기간 내 발급본 확인'
    },
    {
      key: 'integrity_pledge',
      name: '청렴계약이행서약서',
      group: 'qualification',
      defaultRequired: '필수',
      keywords: ['청렴계약이행서약서', '청렴계약 이행서약서', '청렴서약서', '청렴계약이행각서'],
      signatures: ['청렴계약', '청렴서약서', '금품·향응'],
      alwaysRecommended: false,
      noteHint: '업체명·대표자명 기재 및 인감 날인 확인'
    },
    {
      key: 'security_pledge',
      name: '보안서약서 (보안각서)',
      group: 'qualification',
      defaultRequired: '필수',
      keywords: ['보안서약서', '보안각서', '비밀유지서약서', '보안 서약서'],
      signatures: ['보안서약서', '보안각서', '비밀유지', '기밀누설'],
      alwaysRecommended: false,
      noteHint: '공고문 지정 별지 서식 사용 및 날인 확인'
    },
    {
      key: 'general_pledge',
      name: '서약서 / 확약서',
      group: 'qualification',
      defaultRequired: '필수',
      keywords: ['입찰서약서', '서약서', '확약서', '행정처분확인서'],
      signatures: ['서약서', '확약서', '이의제기하지'],
      alwaysRecommended: false,
      noteHint: '공고문 첨부 별지 서약서 양식 여부 확인'
    },
    {
      key: 'privacy_consent',
      name: '개인정보 수집·이용 동의서',
      group: 'qualification',
      defaultRequired: '필수',
      keywords: ['개인정보 수집', '개인정보 동의서', '개인정보수집이용동의서'],
      signatures: ['개인정보 수집', '동의함', '개인정보 보호법'],
      alwaysRecommended: false,
      noteHint: '동의 체크 및 서명/날인 누락 여부 확인'
    },
    {
      key: 'tax_cert',
      name: '국세·지방세 완납증명서',
      group: 'qualification',
      defaultRequired: '필수',
      keywords: ['국세완납증명서', '지방세완납증명서', '납세증명서', '완납증명서'],
      signatures: ['납세증명서', '국세완납', '지방세완납', '체납액 없음'],
      alwaysRecommended: false,
      defaultValidityCheck: true,
      noteHint: '유효기간 만료 전 발급본 제출 확인'
    },
    {
      key: 'jv_agreement',
      name: '공동수급표준협정서 / 합의각서',
      group: 'qualification',
      defaultRequired: '조건부',
      keywords: ['공동수급표준협정서', '공동수급협정서', '합의각서'],
      signatures: ['공동수급표준협정서', '합의각서', '출자비율'],
      alwaysRecommended: false,
      noteHint: '공동수급체 구성 시 필수 제출'
    },
    {
      key: 'power_of_attorney_seal',
      name: '정량적 평가자료 / 실적증명 등 별도 확인서',
      group: 'qualification',
      defaultRequired: '조건부',
      keywords: ['중소기업제품 구매', '여성기업확인서', '장애인기업확인서', '신용평가등급확인서'],
      signatures: ['여성기업확인서', '장애인기업확인서', '신용평가등급확인서'],
      alwaysRecommended: false,
      noteHint: '입찰참가자격/우대사항 증빙 해당 시 첨부'
    }
  ];

  const META_LABEL_BOUNDARY_RE = /(?:[ \t]{2,}|\s*\|\s*|\s+)(?=(?:공\s*고\s*번\s*호|공\s*고\s*명|사\s*업\s*명|용\s*역\s*명|과\s*업\s*명|건\s*명|수\s*요\s*기\s*관|발\s*주\s*기\s*관|공\s*고\s*기\s*관|주\s*관\s*기\s*관|발\s*주\s*처|수\s*요\s*처|공\s*고\s*일\s*자?|입\s*찰\s*공\s*고\s*일|제\s*출\s*마\s*감|입\s*찰\s*마\s*감|마\s*감\s*일\s*시|제\s*출\s*기\s*한|접\s*수\s*기\s*한|제\s*출\s*일\s*시|사\s*업\s*예\s*산|추\s*정\s*가\s*격|기\s*초\s*금\s*액|사\s*업\s*비|예\s*산\s*액|사\s*업\s*기\s*간|용\s*역\s*기\s*간|계\s*약\s*방\s*법|낙\s*찰\s*자\s*결\s*정|입\s*찰\s*방\s*식|입\s*찰\s*방\s*법|공\s*동\s*수\s*급|입\s*찰\s*구\s*분|공\s*고\s*구\s*분|계\s*약\s*구\s*분|진\s*행\s*상\s*태|구\s*분|담\s*당\s*자|부\s*서\s*명|납\s*품\s*장\s*소|참\s*가\s*자\s*격|비\s*고|내\s*용)\s*[:：|]?)/;

  const NEXT_LINE_IS_LABEL_RE = /^\s*(?:\d+[.\)]|[가-하]\.|[①-⑮]|[■□●○▪▫◆◇▶▷◦•ㆍ◈❖‣※\-·*]|\|)?\s*(?:공\s*고\s*번\s*호|공\s*고\s*명|사\s*업\s*명|용\s*역\s*명|과\s*업\s*명|건\s*명|수\s*요\s*기\s*관|발\s*주\s*기\s*관|공\s*고\s*기\s*관|주\s*관\s*기\s*관|발\s*주\s*처|수\s*요\s*처|공\s*고\s*일|제\s*출\s*마\s*감|입\s*찰\s*마\s*감|마\s*감\s*일\s*시|제\s*출\s*기\s*한|접\s*수\s*기\s*한|사\s*업\s*예\s*산|추\s*정\s*가\s*격|기\s*초\s*금\s*액|계\s*약\s*방\s*법|낙\s*찰\s*자\s*결\s*정|입\s*찰\s*방\s*식|입\s*찰\s*방\s*법|공\s*동\s*수\s*급|입\s*찰\s*구\s*분|공\s*고\s*구\s*분|진\s*행\s*상\s*태|구\s*분|담\s*당\s*자|부\s*서\s*명|납\s*품\s*장\s*소|참\s*가\s*자\s*격|비\s*고)\b/;

  const LEGAL_ACT_RE = /(?:에\s*관한\s*법률|시행령|시행규칙|계약예규|법률\s*제\s*\d+|대통령령|행정안전부\s*예규|기획재정부\s*예규|고시\s*제|훈령\s*제)/;
  const BAD_PROJECT_START_RE = /^(?:은|는|이|가|을|를|의|에|과|와|및|등|또는|확인|기재|참조|참고|별도|아래|상동|해당|본\s*입찰|다음|각\s*호|관련|제출|작성|유의|※)/;
  const BAD_PROJECT_END_RE = /(?:한다|합니다|바랍니다|하여야|요함|제출함|기재함|확인함|않는다|없다|있다|됨|임)\.?$/;
  const HEADER_NOISE_WORD_RE = /^(?:입찰구분|진행상태|공고구분|계약구분|구분|비고|내용|담당자|부서명|금액|예산|기간|일시|방법|장소|입찰방법|사업예산|추정가격|수요기관|발주기관|공고번호|공고일|마감일시)$/;
  const PROJECT_NOUN_RE = /(?:용역|사업|구축|고도화|개발|유지보수|유지관리|운영|구매|설치|제작|연구|컨설팅|설계|계획|조사|강화|조성|정비|활성화|관리|시스템|플랫폼|포털|공사|물품|위탁|대행|교육)/;
  const BOILERPLATE_PROJECT_RE = /^(?:나라장터|국가종합전자조달|전자입찰|협상에의한계약|제한경쟁|일반경쟁|총액입찰|적격심사|직접입찰|별첨|붙임|참조|공고서참조|제안요청서참조|해당없음|미정|상동|용역입찰공고|입찰공고문?|공고문(?:\(안\))?|긴급입찰|국제입찰|재공고|제안요청서)$/;
  const FIELD_BULLET_PREFIX = '(?:\\d+[.\\)]|[가-하][.\\)]|[①-⑮]|[■□●○▪▫◆◇▶▷◦•ㆍ◈❖‣※❍❏❐❑❒❚❙❘･\\-·*]|[\\uE000-\\uF8FF]|[\\uD800-\\uDBFF][\\uDC00-\\uDFFF]|\\|)?';

  function hasProjectNoun(val) {
    return !!val && PROJECT_NOUN_RE.test(String(val));
  }

  function stripAppendixFormsSection(text) {
    if (!text) return '';
    const s = String(text);
    const patterns = [
      /(?:^|\n)\s*(?:[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]\.?\s*)?(?:관\s*련\s*서\s*식|별\s*지\s*서\s*식|제\s*출\s*서\s*식|붙\s*임\s*서\s*식|서\s*식\s*목\s*록)\b/g,
      /(?:^|\n)\s*[\[【]\s*서식\s*1\s*[\]】]/g
    ];
    let earliestIdx = -1;
    for (let i = 0; i < patterns.length; i += 1) {
      const re = patterns[i];
      let m;
      while ((m = re.exec(s)) !== null) {
        if (m.index >= 500 && (earliestIdx < 0 || m.index < earliestIdx)) {
          earliestIdx = m.index;
          break;
        }
      }
    }
    return earliestIdx >= 500 ? s.slice(0, earliestIdx) : s;
  }

  function collapseAgencySpaces(val) {
    if (!val) return '';
    // Preserve 2+ horizontal spaces across distinct words when collapsing single-char spaced Hangul
    let s = String(val).replace(/[ \t]{2,}/g, ' \uE001 ');
    s = s.replace(/\s+/g, ' ').trim();
    s = s.replace(/(^|[ \uE001])([가-힣](?: [가-힣]){2,})(?=$|[ \uE001])/g, function (_, pre, run) {
      return pre + run.replace(/ /g, '');
    });
    s = s.replace(/\s*\uE001\s*/g, ' ');
    s = normalizeSpace(s);
    s = s.replace(/한\s*국\s*농\s*어\s*촌\s*공\s*사/g, '한국농어촌공사');
    s = s.replace(/([가-힣]{2,6})\s+([가-힣])(공사|공단|진흥원|연구원|교육청|대학교|지사|본부)/g, '$1$2$3');
    return normalizeSpace(s);
  }

  function isValidAgencyName(val) {
    if (!val) return false;
    const s = collapseAgencySpaces(val);
    if (s.length < 2 || s.length > 55) return false;
    if (/(?:의\s+|을\s+|를\s+|하는\s|하여\s|경우|따라|이용하기|곤란한|기재하|제출하|확인하)/.test(s)) return false;
    if (/(?:ㅇㅇ|○○|OO|00시|00군|00도|YYYY|PM\s*명시)/i.test(s)) return false;
    if (/^(?:비\s*고|담\s*당\s*자|사\s*업\s*담\s*당|참\s*여\s*기\s*간|계\s*약\s*금\s*액|용\s*역\s*기\s*간|사\s*업\s*기\s*간|연\s*락\s*처|작\s*성\s*방\s*법)/.test(s)) return false;
    const compact = s.replace(/\s+/g, '');
    if (/^(?:담당자|제출서류|제안요청서|공고문|협상에의한계약|나라장터|국가종합전자조달|입찰참가자|제안사|입찰사|발주기관|수요기관|추진부서|해당없음|미정|비고|비고\(PM명시\)|사업담당자|참여기간|계약금액|용역금액|용역기간|사업기간|구분|내용|연락처|성명|직위|금액|예산|합계|소계|특이사항|작성방법|예시)$/.test(compact)) return false;
    return true;
  }

  function stripProjectNamePrefix(val) {
    if (!val) return '';
    let s = normalizeSpace(val).replace(/^[❍○●■□▪▫◆◇▶▷◦•ㆍ◈❖‣※\-–—·\s]+/, '').trim();
    const explicitPrefixRe = /^(?:(?:공고문|입찰\s*공고문?|제안\s*요청서)\s*)?(?:입찰\s*)?(?:공\s*고\s*명|공\s*고\s*제\s*목|사\s*업\s*명|사\s*업\s*건\s*명|용\s*역\s*명|용\s*역\s*건\s*명|과\s*업\s*명|계\s*약\s*건\s*명|입\s*찰\s*건\s*명|건\s*명|공\s*사\s*명|물\s*품\s*명)\s*[:：;]\s*/;
    for (let i = 0; i < 3; i += 1) {
      const next = normalizeSpace(s.replace(explicitPrefixRe, ''));
      if (next !== s && next.length >= 2) {
        s = next;
        continue;
      }
      const generic = s.match(/^[^:：;\n()]{1,20}[:：;]\s*(.+)$/);
      if (generic && generic[1]) {
        const after = normalizeSpace(generic[1]);
        if (isValidProjectName(after) && hasProjectNoun(after)) {
          s = after;
          continue;
        }
      }
      break;
    }
    return s;
  }

  function isValidProjectName(val) {
    if (!val) return false;
    const s = normalizeSpace(val);
    if (s.length < 4 || s.length > 95) return false;
    if (LEGAL_ACT_RE.test(s)) return false;
    if (BAD_PROJECT_START_RE.test(s)) return false;
    if (BAD_PROJECT_END_RE.test(s)) return false;
    const compact = s.replace(/\s+/g, '');
    if (BOILERPLATE_PROJECT_RE.test(compact)) return false;
    if (HEADER_NOISE_WORD_RE.test(compact)) return false;
    if (/^[\d.,\s~\-원부건일시년월()]+$/.test(s)) return false;
    if (/(?:참조하시기|확인하시기|제출하여야|기재하여야|유의하시기|문의하시기|방문하여|접속하여|별도\s*안내|공고\s*참조|따릅니다)/.test(s)) return false;
    if (/(?:원본대조필|전자입찰서|e-발주시스템|홈페이지|전화번호|팩스번호|이메일|@)/i.test(s)) return false;
    if (/^(?:단,|참고|예시|문의)/.test(s)) return false;
    // Reject table-header noise like "입찰구분 진행상태" or "구분 내용 비고"
    const words = s.split(/[\s,·\/|]+/).filter(Boolean);
    if (words.length >= 1 && words.every(function (w) { return HEADER_NOISE_WORD_RE.test(w.replace(/\s+/g, '')); })) return false;
    // Reject comma-separated label lists like "사업명, 사업기간 등을 기재"
    if (/등을\s*(?:기재|작성|제출|명시|확인)/.test(s)) return false;
    if (/^(?:사업명|공고명|용역명|사업기간|수요기관)\s*[,·]/.test(s)) return false;
    return true;
  }

  function extractDeadlineEndFromValue(raw) {
    if (!raw) return '';
    let s = normalizeSpace(raw);
    const leftYearMatch = s.match(/(20\d{2})\s*[.\-\/년]/);
    // If value is a period/range like "2026. 12. 15.(화) 10:00 ~ 2026. 12. 24.(목) 14:00까지", take ONLY the closing side
    const rangeSplit = s.split(/\s*(?:~|∼|–|부터|\s-\s)\s*/);
    if (rangeSplit.length >= 2) {
      const right = rangeSplit[rangeSplit.length - 1].trim();
      if (/20\d{2}\s*[.\-\/년]\s*\d{1,2}\s*[.\-\/월]\s*\d{1,2}/.test(right)) {
        s = right;
      } else if (/^\d{1,2}\s*[.\-\/월]\s*\d{1,2}/.test(right) && leftYearMatch) {
        s = leftYearMatch[1] + '. ' + right;
      }
    }
    // Strip trailing prose like "까지", "한함", "이전", "(기한 엄수)"
    s = s.replace(/\s*(?:까지|이내|이전|한함|마감)\s*(?:\([^)]{0,20}\))?\s*$/g, '').trim();
    s = s.replace(/\s*[,.;]+$/g, '').trim();
    return s;
  }

  function extractDurationValue(text) {
    const bodyText = stripAppendixFormsSection(text);
    const durationValidator = function (v) {
      if (!v || v.length < 2) return false;
      if (/YYYY|MM\.DD|0000|00년|00월|00일|OO|○○|ㅇㅇ/i.test(v)) return false;
      if (/^(?:비고|발주기관|발주처|계약금액|용역금액|참여율|누적|합계|소계|구분|담당업무)/.test(v.replace(/\s+/g, ''))) return false;
      if (!/(?:개월|일|년|계약|착수|20\d{2}|~|∼|부터|까지)/.test(v)) return false;
      if (/^(?:은|는|이|가|을|를|내|중)\b/.test(v)) return false;
      if (/(?:한다|합니다|하여야|않는다)\.?$/.test(v)) return false;
      return true;
    };

    const specificLabels = [
      '사\\s*업\\s*기\\s*간',
      '용\\s*역\\s*기\\s*간',
      '과\\s*업\\s*기\\s*간',
      '수\\s*행\\s*기\\s*간',
      '계\\s*약\\s*기\\s*간',
      '추\\s*진\\s*기\\s*간',
      '구\\s*축\\s*기\\s*간',
      '개\\s*발\\s*기\\s*간',
      '이\\s*행\\s*기\\s*간',
      '유\\s*지\\s*(?:보\\s*수|관\\s*리)\\s*기\\s*간',
      '납\\s*품\\s*기\\s*한'
    ];
    const genericLabels = ['기\\s*간'];

    let val = extractFieldValue(bodyText, specificLabels, {
      minLen: 2,
      maxLen: 75,
      validator: durationValidator,
      allowSingleSpace: true,
      searchScopeLen: 3500
    });
    if (val) return val;

    const topSlice = bodyText.slice(0, 4500);
    const proseMatch = topSlice.match(/((?:(?:총차|전체|금차)\s*[:：]\s*)?(?:계약\s*(?:체결)?일|착수일|계약일)\s*로부터\s*[^\n,;]{2,45}(?:개월간|개월|일간|일|까지))/);
    if (proseMatch && proseMatch[1]) {
      const pv = cleanFieldValue(proseMatch[1], 75);
      if (durationValidator(pv)) return pv;
    }

    const dateSpanMatch = topSlice.match(/(?:사업|용역|과업|계약)\s*기간[^\n]{0,12}?(20\d{2}\s*[.\-\/년]\s*\d{1,2}\s*[.\-\/월]\s*\d{1,2}[^\n]{3,35})/);
    if (dateSpanMatch && dateSpanMatch[1]) {
      const dv = cleanFieldValue(dateSpanMatch[1], 75);
      if (durationValidator(dv)) return dv;
    }

    val = extractFieldValue(bodyText.slice(0, 3500), genericLabels, {
      minLen: 2,
      maxLen: 75,
      validator: durationValidator,
      allowSingleSpace: true
    });
    if (val) return val;

    return '';
  }

  function cleanFieldValue(raw, maxLen) {
    if (!raw) return '';
    let val = String(raw).split(META_LABEL_BOUNDARY_RE)[0];
    val = val.split('|')[0];
    val = normalizeSpace(val).replace(/^[❍○●■□▪▫◆◇▶▷◦•ㆍ◈❖‣※:"'：\-–—·\s]+|[:"'：\-–—·\s]+$/g, '');
    if (maxLen && val.length > maxLen) val = val.slice(0, maxLen).trim();
    return val;
  }

  function extractFieldValue(text, labelSources, options) {
    const opts = options || {};
    const requireDate = !!opts.requireDate;
    const minLen = opts.minLen || 2;
    const maxLen = opts.maxLen || 95;
    const validator = typeof opts.validator === 'function' ? opts.validator : null;
    const postClean = typeof opts.postClean === 'function' ? opts.postClean : null;
    const joinContinuationLine = !!opts.joinContinuationLine;
    const allowSingleSpace = opts.allowSingleSpace !== false;
    const dateCheckRe = /20\d{2}\s*[.\-\/년]\s*\d{1,2}\s*[.\-\/월]\s*\d{1,2}/;
    const badSingleSpaceStartRe = /^(?:은|는|이|가|을|를|의|에|과|와|및|등|으로|로)\b/;
    const contBulletStartRe = /^(?:\d+[.\)]|[가-하][.\)]|[①-⑮]|[■□●○▪▫◆◇▶▷◦•ㆍ◈❖‣※❍\-·*]|\||\[)/;
    const contProjEndRe = /(?:용역|사업|구축|고도화|개발|유지보수|운영|구매|설치|제작|연구|컨설팅)(?:\([^)]{1,12}\))?$/;
    const optParen = '(?:\\s*\\([^)\\n]{1,20}\\))?';

    const scopedText = opts.searchScopeLen ? text.slice(0, opts.searchScopeLen) : text;
    const textsToSearch = opts.searchScopeLen && scopedText.length < text.length ? [scopedText, text] : [text];

    function finalizeVal(raw) {
      let val = cleanFieldValue(raw, maxLen);
      if (postClean && val) val = postClean(val);
      return val;
    }

    function acceptVal(val, fromSingleSpace) {
      if (!val || val.length < minLen) return false;
      if (requireDate && !dateCheckRe.test(val)) return false;
      if (fromSingleSpace && badSingleSpaceStartRe.test(val)) return false;
      if (validator && !validator(val)) return false;
      return true;
    }

    function shouldJoinNextLine(baseVal, nextLine) {
      if (!nextLine || nextLine.length > 45) return false;
      if (NEXT_LINE_IS_LABEL_RE.test(nextLine)) return false;
      if (contBulletStartRe.test(nextLine)) return false;
      const openParens = (baseVal.match(/\(/g) || []).length;
      const closeParens = (baseVal.match(/\)/g) || []).length;
      if (openParens > closeParens) return true;
      if (!hasProjectNoun(baseVal) && hasProjectNoun(nextLine)) return true;
      if (contProjEndRe.test(nextLine)) return true;
      return false;
    }

    function tryMatchWithContinuation(rawVal, nextLineCandidate, fromSingleSpace) {
      const baseVal = finalizeVal(rawVal);
      if (joinContinuationLine && nextLineCandidate) {
        const nextTrim = String(nextLineCandidate).trim();
        if (shouldJoinNextLine(baseVal, nextTrim)) {
          const joined = finalizeVal(baseVal + ' ' + nextTrim);
          if (acceptVal(joined, fromSingleSpace)) return joined;
        }
      }
      if (acceptVal(baseVal, fromSingleSpace)) return baseVal;
      return '';
    }

    function getNextLineAt(src, matchEnd) {
      const nlIdx = src.indexOf('\n', matchEnd);
      if (nlIdx < 0) return '';
      // Ensure match ended on this same line
      const between = src.slice(matchEnd, nlIdx);
      if (between.trim().length > 0 && between.indexOf('|') >= 0) return '';
      let pos = nlIdx + 1;
      for (let skip = 0; skip < 2 && pos < src.length; skip += 1) {
        const endNl = src.indexOf('\n', pos);
        const line = endNl >= 0 ? src.slice(pos, endNl) : src.slice(pos);
        if (line.trim()) return line.trim();
        if (endNl < 0) break;
        pos = endNl + 1;
      }
      return '';
    }

    for (let ti = 0; ti < textsToSearch.length; ti += 1) {
      const targetText = textsToSearch[ti];

      // Pass 1: Explicit delimiter (colon, pipe, tab, or 2+ horizontal spaces) — iterate ALL matches
      for (let i = 0; i < labelSources.length; i += 1) {
        const label = labelSources[i] + optParen;
        const explicitRe = new RegExp(
          '(?:^|\\n)[ \\t]*' + FIELD_BULLET_PREFIX + '[ \\t]*' +
          '(?:' + label + ')[ \\t]*(?:[:：\\|]|\\t|[ ]{2,})[ \\t]*([^\\n]{' + minLen + ',130})',
          'gi'
        );
        let m;
        while ((m = explicitRe.exec(targetText)) !== null) {
          if (m[1]) {
            const nextLine = joinContinuationLine ? getNextLineAt(targetText, m.index + m[0].length) : '';
            const hit = tryMatchWithContinuation(m[1], nextLine, false);
            if (hit) return hit;
          }
          if (explicitRe.lastIndex === m.index) explicitRe.lastIndex += 1;
        }
        // Mid-line 2-column table match (e.g. "사업명 ...   발주기관  한국디지털원")
        const midColRe = new RegExp(
          '(?:[ \\t]{2,}|\\t|\\|)[ \\t]*(?:' + label + ')[ \\t]*(?:[:：\\|]|\\t|[ ]{2,})[ \\t]*([^\\n]{' + minLen + ',130})',
          'gi'
        );
        let mc;
        while ((mc = midColRe.exec(targetText)) !== null) {
          if (mc[1]) {
            const hit = tryMatchWithContinuation(mc[1], '', false);
            if (hit) return hit;
          }
          if (midColRe.lastIndex === mc.index) midColRe.lastIndex += 1;
        }
        // Inline mid-line label with explicit colon or pipe (e.g. "A | 사업명: B")
        const inlineColonRe = new RegExp('(?:' + label + ')[ \\t]*[:：\\|][ \\t]*([^\\n]{' + minLen + ',130})', 'gi');
        let m2;
        while ((m2 = inlineColonRe.exec(targetText)) !== null) {
          if (m2[1]) {
            const nextLine = joinContinuationLine ? getNextLineAt(targetText, m2.index + m2[0].length) : '';
            const hit = tryMatchWithContinuation(m2[1], nextLine, false);
            if (hit) return hit;
          }
          if (inlineColonRe.lastIndex === m2.index) inlineColonRe.lastIndex += 1;
        }
      }

      // Pass 2: Wrapped next-line match (PDF table cell label on its own line)
      const lines = targetText.split('\n');
      for (let i = 0; i < labelSources.length; i += 1) {
        const labelRe = new RegExp(
          '^\\s*' + FIELD_BULLET_PREFIX + '\\s*(?:' + labelSources[i] + optParen + ')\\s*[:：\\|]?\\s*$',
          'i'
        );
        for (let li = 0; li < lines.length - 1; li += 1) {
          if (!labelRe.test(lines[li])) continue;
          for (let k = li + 1; k <= Math.min(li + 2, lines.length - 1); k += 1) {
            const nextLine = lines[k].trim();
            if (!nextLine) continue;
            if (NEXT_LINE_IS_LABEL_RE.test(nextLine)) break;
            let contLine = '';
            if (joinContinuationLine && k + 1 < lines.length) {
              for (let k2 = k + 1; k2 <= Math.min(k + 2, lines.length - 1); k2 += 1) {
                if (lines[k2].trim()) { contLine = lines[k2].trim(); break; }
              }
            }
            const hit = tryMatchWithContinuation(nextLine, contLine, false);
            if (hit) return hit;
            break;
          }
        }
      }

      // Pass 3: Single-space fallback (rejects particle-led prose like "사업명은 ...")
      if (allowSingleSpace) {
        for (let i = 0; i < labelSources.length; i += 1) {
          const label = labelSources[i] + optParen;
          const singleRe = new RegExp(
            '(?:^|\\n)[ \\t]*' + FIELD_BULLET_PREFIX + '[ \\t]*' +
            '(?:' + label + ')[ ]+([^\\n]{' + minLen + ',130})',
            'gi'
          );
          let m3;
          while ((m3 = singleRe.exec(targetText)) !== null) {
            if (m3[1]) {
              const nextLine = joinContinuationLine ? getNextLineAt(targetText, m3.index + m3[0].length) : '';
              const hit = tryMatchWithContinuation(m3[1], nextLine, true);
              if (hit) return hit;
            }
            if (singleRe.lastIndex === m3.index) singleRe.lastIndex += 1;
          }
        }
      }
    }
    return '';
  }

  function extractCoverAndBodyAgency(text, projectName) {
    const bodyText = stripAppendixFormsSection(text);
    const primaryLabels = [
      '발\\s*주\\s*기\\s*관',
      '수\\s*요\\s*기\\s*관',
      '주\\s*관\\s*기\\s*관',
      '발\\s*주\\s*처',
      '수\\s*요\\s*처',
      '시\\s*행\\s*기\\s*관',
      '계\\s*약\\s*기\\s*관',
      '공\\s*고\\s*기\\s*관'
    ];
    let agency = extractFieldValue(bodyText, primaryLabels, {
      minLen: 2,
      maxLen: 55,
      validator: isValidAgencyName,
      searchScopeLen: 3000
    });
    if (agency) return collapseAgencySpaces(agency);

    // Cover-page detector (single-line or 2-line org + branch, spaced Hangul supported)
    const projCompact = String(projectName || '').replace(/\s+/g, '');
    const coverLines = text.slice(0, 1500).split('\n')
      .map(function (l) { return l.trim(); })
      .filter(function (l) { return l && !/^\[\d+쪽[^\]]*\]$/.test(l); })
      .slice(0, 22);
    const coverOrgRe = /^(?:한국[가-힣]{2,14}(?:공사|공단|원|진흥원|연구원|은행|협회|재단)|[가-힣]{2,12}(?:공사|공단|지사|본부|시청|군청|구청|도청|교육청|연구원|진흥원|위원회|대학교|재단|협회|청|부|처|원|시|군|구))(?:\s+[가-힣]{2,14}(?:지사|본부|센터|사업단|청|부|과))?$/;
    const parentOrgEndRe = /(?:공사|공단|청|부|처|원|시|군|구|본부|대학교|연구원|진흥원)$/;
    const branchEndRe = /(?:지사|본부|센터|사업단|청|부|과|실|팀)$/;
    for (let i = 0; i < coverLines.length; i += 1) {
      const collapsed = collapseAgencySpaces(coverLines[i]);
      const compact = collapsed.replace(/\s+/g, '');
      if (collapsed.length >= 3 && collapsed.length <= 40) {
        const isSkipped = (projCompact && (compact === projCompact || compact.indexOf(projCompact) >= 0))
          || /제안\s*요청서|과업\s*지시서|목\s*차|입찰\s*공고/.test(collapsed)
          || /^20\d{2}[.\s년\d월일\-]+$/.test(collapsed)
          || /^(?:[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]|\d+)[.\s)]/.test(collapsed);
        if (!isSkipped && i + 1 < coverLines.length && parentOrgEndRe.test(collapsed)) {
          const nextCollapsed = collapseAgencySpaces(coverLines[i + 1]);
          if (nextCollapsed.length >= 2 && nextCollapsed.length <= 20 && branchEndRe.test(nextCollapsed)
            && !/제안\s*요청서|과업\s*지시서|목\s*차|입찰\s*공고/.test(nextCollapsed)) {
            const combined = normalizeSpace(collapsed + ' ' + nextCollapsed);
            if (coverOrgRe.test(combined) && isValidAgencyName(combined)) {
              return combined;
            }
          }
        }
        if (!isSkipped && coverOrgRe.test(collapsed) && isValidAgencyName(collapsed)) {
          return collapsed;
        }
      }
    }

    // Secondary department labels (strip trailing sub-department when org+branch precedes it)
    const deptRaw = extractFieldValue(bodyText, [
      '추\\s*진\\s*부\\s*서',
      '발\\s*주\\s*부\\s*서',
      '담\\s*당\\s*부\\s*서',
      '계\\s*약\\s*부\\s*서'
    ], { minLen: 2, maxLen: 60, validator: isValidAgencyName, searchScopeLen: 4000 });
    if (deptRaw) {
      let cleaned = collapseAgencySpaces(deptRaw);
      if (/(?:공사|공단|지사|본부|시청|군청|구청|도청)/.test(cleaned)) {
        cleaned = cleaned.replace(/\s+[가-힣]{2,10}(?:사업부|관리부|지원부|기획부|부|과|팀)$/, '').trim();
      }
      if (isValidAgencyName(cleaned)) return cleaned;
    }

    // Body/footer public org & recipient fallback
    const bodyNormalized = collapseAgencySpaces(bodyText.slice(0, 10000));
    const pubOrgMatch = bodyNormalized.match(/(?:한국[가-힣]{2,12}(?:공사|공단|진흥원|연구원)|농어촌공사)(?:\s+[가-힣]{2,14}(?:지사|본부|센터|사업단))?/);
    if (pubOrgMatch && pubOrgMatch[0]) {
      let cand = normalizeSpace(pubOrgMatch[0]);
      if (/^농어촌공사/.test(cand) && /한\s*국\s*농\s*어\s*촌\s*공\s*사/.test(text)) {
        cand = '한국' + cand;
      }
      if (isValidAgencyName(cand)) return cand;
    }

    const recNormalized = collapseAgencySpaces(text);
    const recMatch = recNormalized.match(/([가-힣]{2,20}(?:공사|공단|시청|군청|구청|도청|교육청|연구원|진흥원)(?:\s+[가-힣]{2,14}(?:지사|본부|센터|사업단))?)(?:장)?\s*(?:귀하|귀중|\([가-힣]{2,10}(?:부|과|팀)\)\s*(?:로|에)\s*제출)/);
    if (recMatch && recMatch[1]) {
      let cand = normalizeSpace(recMatch[1]);
      if (/^농어촌공사/.test(cand) && /한\s*국\s*농\s*어\s*촌\s*공\s*사/.test(text)) {
        cand = '한국' + cand;
      }
      if (isValidAgencyName(cand)) return cand;
    }
    return '';
  }

  function extractNoticeMetadata(text, docs) {
    const noticeNumber = firstMatchGroup(text, [
      /공\s*고\s*번\s*호\s*[:：\|\s]*([A-Za-z0-9제\-_]+호?(?:\s*-\s*[A-Za-z0-9]+)*)/,
      /(R\d{2}[A-Z]{2}\d{6,10}(?:\s*-\s*\d{2,3})?)/,
      /(제\s*20\d{2}\s*-\s*\d{1,5}\s*호)/,
      /(20\d{4,6}\s*-\s*\d{2,6}\s*-\s*\d{2})/
    ]);

    const bidOverviewSlice = extractSectionSlice(text, [
      /(?:1\s*[.\)]\s*)?입찰에\s*부치는\s*사항/,
      /입찰\s*개요/,
      /사업\s*개요/,
      /용역\s*개요/
    ], 1800);

    const noticeProjLabels = [
      '입\\s*찰\\s*공\\s*고\\s*명',
      '입\\s*찰\\s*건\\s*명',
      '공\\s*고\\s*명',
      '공\\s*고\\s*제\\s*목',
      '용\\s*역\\s*명',
      '사\\s*업\\s*명',
      '용\\s*역\\s*건\\s*명',
      '사\\s*업\\s*건\\s*명',
      '계\\s*약\\s*건\\s*명',
      '과\\s*업\\s*명',
      '건\\s*명',
      '공\\s*사\\s*명',
      '물\\s*품\\s*명',
      '품\\s*명'
    ];
    const strictProjValidator = function (v) { return isValidProjectName(v) && hasProjectNoun(v); };

    // Pass A: Inside "1. 입찰에 부치는 사항" / overview section, requiring a real project noun
    let projectName = bidOverviewSlice
      ? extractFieldValue(bidOverviewSlice, noticeProjLabels, {
          minLen: 4,
          maxLen: 95,
          validator: strictProjValidator,
          postClean: stripProjectNamePrefix,
          joinContinuationLine: true
        })
      : '';

    // Pass B: Full text (top 3000 chars prioritized), requiring a real project noun
    if (!projectName) {
      projectName = extractFieldValue(text, noticeProjLabels, {
        minLen: 4,
        maxLen: 95,
        validator: strictProjValidator,
        searchScopeLen: 3000,
        postClean: stripProjectNamePrefix,
        joinContinuationLine: true
      });
    }

    // Pass C: Quoted project title in top 1500 chars
    if (!projectName) {
      const topSlice = text.slice(0, 1500);
      const quotedAll = topSlice.match(/[「『“"]([^」』”"\n]{4,80}(?:용역|사업|구축|고도화|개발|유지보수|운영|구매|설치|제작|연구|컨설팅|시스템|플랫폼)[^」』”"\n]{0,30})[」』”"]/g) || [];
      for (let i = 0; i < quotedAll.length; i += 1) {
        const inner = stripProjectNamePrefix(normalizeSpace(quotedAll[i].slice(1, -1)));
        if (strictProjValidator(inner)) {
          projectName = inner;
          break;
        }
      }
      // Pass D: Standalone title line ending with project noun (strip trailing (협상)/(긴급))
      if (!projectName) {
        const topLines = topSlice.split('\n').map(function (l) {
          return stripProjectNamePrefix(normalizeSpace(l).replace(/\s*\((?:협상|긴급|재공고|제한|일반)\)\s*$/, '').trim());
        });
        const candidateLine = topLines.find(function (l) {
          if (!strictProjValidator(l)) return false;
          if (/^(?:\d+[.\)]|[가-하]\.)/.test(l)) return false;
          return /(?:용역|사업|구축|고도화|개발|유지보수|운영|구매|설치|제작|연구|컨설팅)$/.test(l);
        });
        if (candidateLine) projectName = candidateLine;
      }
    }

    // Pass F (prioritized before relaxed Pass E): Strict filename fallback when body yielded no project noun
    if (!projectName && docs && docs.length && docs[0] && docs[0].fileName) {
      const cleanedFile = normalizeSpace(
        String(docs[0].fileName)
          .replace(/\.[A-Za-z0-9]{2,5}$/, '')
          .replace(/^(?:붙임\s*\d+[.\s_\-]*)?(?:입찰\s*)?공고문?(?:\s*\(안\))?[\s_\-]+/, '')
          .replace(/(?:\s*\((?:협상|긴급|수정본?|최종|안|\d+)\))+$/, '')
      );
      if (strictProjValidator(cleanedFile)) {
        projectName = cleanedFile;
      }
    }

    // Pass E: Relaxed fallback (without requiring project noun)
    if (!projectName && bidOverviewSlice) {
      projectName = extractFieldValue(bidOverviewSlice, noticeProjLabels, {
        minLen: 4,
        maxLen: 95,
        validator: isValidProjectName,
        postClean: stripProjectNamePrefix
      });
    }
    if (!projectName) {
      projectName = extractFieldValue(text, noticeProjLabels, {
        minLen: 4,
        maxLen: 95,
        validator: isValidProjectName,
        searchScopeLen: 3000,
        postClean: stripProjectNamePrefix
      });
    }
    if (projectName) projectName = stripProjectNamePrefix(projectName);

    let agency = extractFieldValue(text, [
      '수\\s*요\\s*기\\s*관',
      '발\\s*주\\s*기\\s*관',
      '공\\s*고\\s*기\\s*관',
      '주\\s*관\\s*기\\s*관',
      '발\\s*주\\s*처',
      '수\\s*요\\s*처',
      '시\\s*행\\s*기\\s*관',
      '계\\s*약\\s*기\\s*관',
      '발\\s*주\\s*부\\s*서'
    ], { minLen: 2, maxLen: 55, validator: isValidAgencyName });

    if (!agency) {
      const topHeaderAgency = text.slice(0, 600).match(/([가-힣A-Za-z0-9()·]{2,25})\s*(?:입찰\s*)?공고\s*제?\s*20\d{2}/);
      if (topHeaderAgency && topHeaderAgency[1] && !/^(?:용역|물품|공사|일반|제한|긴급|재)$/.test(topHeaderAgency[1])) {
        const cand = collapseAgencySpaces(topHeaderAgency[1]);
        if (isValidAgencyName(cand)) agency = cand;
      }
    }
    if (!agency) {
      const tailSlice = text.slice(Math.max(0, text.length - 700));
      const signer = tailSlice.match(/([가-힣]{2,22}(?:원장|청장|시장|구청장|군수|도지사|총장|이사장|사장|본부장|계약담당관|재무관|분임재무관))/);
      if (signer && signer[1]) {
        agency = collapseAgencySpaces(signer[1]).replace(/(?:원장|청장|시장|구청장|군수|도지사|총장|이사장|사장|본부장|계약담당관|재무관|분임재무관)$/, function (suf) {
          if (/원장$/.test(suf)) return '원';
          if (/청장$/.test(suf)) return '청';
          if (/이사장$|사장$|본부장$|계약담당관$|재무관$|분임재무관$/.test(suf)) return '';
          if (/시장$/.test(suf)) return '시';
          if (/구청장$/.test(suf)) return '구';
          if (/군수$/.test(suf)) return '군';
          if (/도지사$/.test(suf)) return '도';
          if (/총장$/.test(suf)) return '대학교';
          return '';
        }).trim() || collapseAgencySpaces(signer[1]);
      }
    }
    if (!agency) {
      agency = extractCoverAndBodyAgency(text, projectName);
    }
    agency = collapseAgencySpaces(agency);

    const noticeDateRaw = extractFieldValue(text, [
      '공\\s*고\\s*일\\s*자',
      '공\\s*고\\s*일',
      '입\\s*찰\\s*공\\s*고\\s*일'
    ], { minLen: 6, maxLen: 30, requireDate: true });
    let noticeDate = parseKoreanDate(noticeDateRaw);
    if (!noticeDate) {
      const allDates = extractAllDates(text);
      const datedHint = allDates.find(function (d) {
        return /공고일|작성일/.test(d.context);
      });
      if (datedHint) {
        noticeDate = datedHint;
      } else if (allDates.length) {
        noticeDate = allDates[0];
      }
    }

    // Pass 1: Explicit closing date-time (마감일시/기한) labels
    let deadlineRaw = extractFieldValue(text, [
      '제\\s*출\\s*마\\s*감\\s*일\\s*시',
      '입\\s*찰\\s*마\\s*감\\s*일\\s*시',
      '전\\s*자\\s*입\\s*찰\\s*서\\s*마\\s*감\\s*일\\s*시',
      '입\\s*찰\\s*서\\s*제\\s*출\\s*마\\s*감(?:\\s*일\\s*시)?',
      '제\\s*안\\s*서\\s*제\\s*출\\s*마\\s*감(?:\\s*일\\s*시)?',
      '입\\s*찰\\s*참\\s*가\\s*(?:등\\s*록|신\\s*청)\\s*마\\s*감(?:\\s*일\\s*시)?',
      '서\\s*류\\s*제\\s*출\\s*마\\s*감(?:\\s*일\\s*시)?',
      '제\\s*출\\s*기\\s*한',
      '마\\s*감\\s*일\\s*시',
      '접\\s*수\\s*마\\s*감(?:\\s*일\\s*시)?',
      '접\\s*수\\s*기\\s*한',
      '마\\s*감\\s*일'
    ], { minLen: 6, maxLen: 80, requireDate: true });

    // Pass 2: Period labels fallback (extract ONLY closing date-time from range!)
    if (!deadlineRaw) {
      deadlineRaw = extractFieldValue(text, [
        '제\\s*안\\s*서\\s*제\\s*출\\s*(?:일\\s*시|기\\s*간|기\\s*한)',
        '입\\s*찰\\s*서\\s*제\\s*출\\s*(?:일\\s*시|기\\s*간|기\\s*한)',
        '서\\s*류\\s*제\\s*출\\s*(?:일\\s*시|기\\s*간|기\\s*한)',
        '접\\s*수\\s*기\\s*간',
        '제\\s*출\\s*일\\s*시',
        '제\\s*출\\s*기\\s*간'
      ], { minLen: 6, maxLen: 90, requireDate: true });
    }

    if (!deadlineRaw) {
      const deadlineLines = text.split('\n');
      for (let i = 0; i < deadlineLines.length; i += 1) {
        const l = normalizeSpace(deadlineLines[i]);
        if (/(?:마감|제출|접수)/.test(l) && /20\d{2}\s*[.\-\/년]\s*\d{1,2}\s*[.\-\/월]\s*\d{1,2}/.test(l) && /\d{1,2}\s*[:시]\s*\d{0,2}/.test(l)) {
          const dm = l.match(/(20\d{2}\s*[.\-\/년]\s*\d{1,2}\s*[.\-\/월]\s*\d{1,2}[^\n]{0,60})/);
          if (dm && dm[1]) {
            deadlineRaw = cleanFieldValue(dm[1], 80);
            break;
          }
        }
      }
    }

    const deadline = extractDeadlineEndFromValue(deadlineRaw);

    const budget = extractFieldValue(text, [
      '사\\s*업\\s*예\\s*산',
      '추\\s*정\\s*가\\s*격',
      '기\\s*초\\s*금\\s*액',
      '사\\s*업\\s*비',
      '예\\s*산\\s*액',
      '배\\s*정\\s*예\\s*산'
    ], { minLen: 3, maxLen: 50 });

    const duration = extractDurationValue(text);

    let contractMethod = extractFieldValue(text, [
      '계\\s*약\\s*방\\s*법',
      '낙\\s*찰\\s*자\\s*결\\s*정\\s*방\\s*법',
      '입\\s*찰\\s*방\\s*식'
    ], { minLen: 3, maxLen: 65 });

    if (!contractMethod) {
      const cmMatch = text.match(/(?:제한경쟁입찰|일반경쟁입찰|지명경쟁입찰|수의계약)(?:\s*\([^)\n]{2,25}\))?|협상에\s*의한\s*계약|적격심사|총액입찰/);
      if (cmMatch) contractMethod = normalizeSpace(cmMatch[0]);
    }

    let jointVentureAllowed = '미명시';
    if (/공동수급.*(?:불허|불가|허용하지\s*않)/.test(text)) jointVentureAllowed = '불가 (단독이행)';
    else if (/공동수급.*(?:허용|가능|공동이행|분담이행)/.test(text)) jointVentureAllowed = '허용';

    return {
      noticeNumber,
      projectName,
      agency,
      noticeDate,
      deadline,
      budget,
      duration,
      contractMethod,
      jointVentureAllowed
    };
  }

  function extractIndustryCodes(text) {
    const codes = [];
    const seen = new Set();
    const re = /업종\s*코드\s*[\(\[]?\s*(\d{4})\s*[\)\]]?/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      if (!seen.has(m[1])) {
        seen.add(m[1]);
        codes.push({ code: m[1], snippet: extractSnippet(text, m.index, 65) });
      }
    }
    return codes;
  }

  const MAJOR_SECTION_STOP_RE = /^\s*(?:\d+\.|[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]\.|제\s*\d+\s*조)\s+\S/;
  const PEER_LETTER_STOP_RE = /^\s*[가-하]\.\s*\S/;
  const NON_OTHER_DOCS_HEADING_RE = /^\s*(?:[가-하]\.|[①-⑮]|\(\d+\)|\d+[.\)]|[■□●○▪▫◆◇▶▷\-·*]|\|)?\s*(?:정량(?:적)?\s*(?:제안서|평가(?:자료|서류))|정성(?:적)?\s*(?:제안서|평가(?:자료|서류))|기술\s*제안서|가격\s*(?:제안서|입찰서)|발표\s*자료|제안서\s*(?:작성|평가|제출\s*방법|효력)|입찰\s*참가\s*자격|입찰\s*보증금|입찰의?\s*무효|협상\s*(?:대상자|절차|기준)|낙찰자\s*결정|계약\s*체결|청렴\s*계약|유의\s*사항|제출\s*(?:방법|장소|처)|문\s*의\s*처|기타\s*(?:사항|안내))(?:\s|$|[:：\|\(\[])/;

  function sliceLinesFromHeading(lines, startIdx, startedWithLetter, excludeSubBlocks) {
    const collected = [lines[startIdx]];
    let totalLen = lines[startIdx].length;
    let skippingNestedProposal = false;

    for (let i = startIdx + 1; i < lines.length; i += 1) {
      const line = lines[i];
      const trimmed = line.trim();
      if (!trimmed) {
        if (totalLen > 120 && skippingNestedProposal) {
          skippingNestedProposal = false;
        }
        collected.push(line);
        totalLen += line.length + 1;
        continue;
      }

      if (MAJOR_SECTION_STOP_RE.test(trimmed)) break;
      if (startedWithLetter && PEER_LETTER_STOP_RE.test(trimmed)) break;
      if (NON_OTHER_DOCS_HEADING_RE.test(trimmed)) {
        if (excludeSubBlocks && /(?:정량|정성|기술\s*제안서|가격\s*(?:제안서|입찰서)|발표\s*자료)/.test(trimmed)) {
          skippingNestedProposal = true;
          continue;
        }
        break;
      }
      if (skippingNestedProposal) {
        if (/^\s*(?:[가-하]\.|[①-⑮]|\d+[.\)])\s*(?:기타\s*(?:제출\s*)?서류|입찰\s*참가)/.test(trimmed)) {
          skippingNestedProposal = false;
        } else {
          continue;
        }
      }

      collected.push(line);
      totalLen += line.length + 1;
      if (totalLen >= 2000) break;
    }

    return collected.join('\n').trim();
  }

  function extractOtherDocsSection(text) {
    if (!text) return { found: false, mode: 'not_found', title: '', text: '' };
    const lines = text.split('\n');

    // Priority 1: Explicit "기타서류" / "기타 제출서류" heading or table-row label
    const explicitStartRe = /^\s*(?:[가-하]\.|[①-⑮]|\(\d+\)|\d+[.\)]|[■□●○▪▫◆◇▶▷\-·*]|\|)?\s*기\s*타\s*(?:제\s*출\s*)?서\s*류(?:\s|$|[:：\|\(\[])/;
    const explicitInHeadingRe = /^\s*(?:\d+[.\)]|[가-하]\.|[■□●○])\s*(?:제출|구비)\s*서류\s*[\(\[]?[^\n\)\]]*기\s*타\s*(?:제\s*출\s*)?서\s*류/;
    const proseSkipRe = /기타\s*(?:제출\s*)?서류(?:는|를|의|에\s*대한|제출\s*시\s*유의|반환|보관|미제출|누락)/;

    for (let i = 0; i < lines.length; i += 1) {
      const trimmed = lines[i].trim();
      if (!trimmed) continue;
      if (proseSkipRe.test(trimmed) && !explicitStartRe.test(trimmed) && !explicitInHeadingRe.test(trimmed)) continue;

      if (explicitStartRe.test(trimmed) || explicitInHeadingRe.test(trimmed)) {
        const startedWithLetter = /^\s*[가-하]\./.test(trimmed);
        const sliced = sliceLinesFromHeading(lines, i, startedWithLetter, false);
        // Strip prose warning line if it only contained a passing sentence
        if (sliced.length >= 10) {
          return {
            found: true,
            mode: 'other_docs_explicit',
            title: normalizeSpace(trimmed).slice(0, 80),
            text: sliced
          };
        }
      }
    }

    // Priority 2: Fallback ONLY when 공고문 has no explicit "기타서류" heading
    const fallbackPatterns = [
      /^\s*(?:\d+[.\)]|[가-하]\.|[①-⑮]|[■□●○\-·*]|\|)?\s*입찰\s*참가\s*(?:신청|등록)?\s*서류(?:\s|$|[:：\|\(\[])/,
      /^\s*(?:\d+[.\)]|[가-하]\.|[①-⑮]|[■□●○\-·*]|\|)?\s*(?:제\s*출|구\s*비)\s*서\s*류(?:\s|$|[:：\|\(\[])/
    ];
    for (let p = 0; p < fallbackPatterns.length; p += 1) {
      for (let i = 0; i < lines.length; i += 1) {
        const trimmed = lines[i].trim();
        if (!trimmed) continue;
        if (fallbackPatterns[p].test(trimmed)) {
          const startedWithLetter = /^\s*[가-하]\./.test(trimmed);
          const sliced = sliceLinesFromHeading(lines, i, startedWithLetter, true);
          if (sliced.length >= 10) {
            return {
              found: true,
              mode: 'fallback_submit_docs',
              title: normalizeSpace(trimmed).slice(0, 80),
              text: sliced
            };
          }
        }
      }
    }

    return { found: false, mode: 'not_found', title: '', text: '' };
  }

  function extractDynamicDocMentions(docSection, existingItems) {
    if (!docSection) return [];
    const existingNames = existingItems.map(function (it) { return it.name; }).join(' ') + ' ' +
      existingItems.map(function (it) { return (it.keywords || []).join(' '); }).join(' ');

    const dynamic = [];
    const seen = new Set();
    const re = /([가-힣A-Za-z0-9·]{2,14}(?:등록증|신고확인서|확인증명서|확인서|증명서|각서|서약서|확약서|동의서|신청서))/g;
    let m;
    const stopWords = new Set(['신고확인서', '확인증명서', '확인서', '증명서', '등록증', '각서', '서약서', '확약서', '동의서', '신청서', '자격확인서', '관련서류', '제출서류', '구비서류', '기타증명서', '해당확인서', '발급확인서']);

    while ((m = re.exec(docSection)) !== null) {
      const name = m[1].replace(/^(?:및|또는|등|기타|각)\s*/, '').trim();
      if (name.length < 4 || stopWords.has(name) || seen.has(name)) continue;
      if (existingNames.indexOf(name) >= 0) continue;
      if (/^(법인|개인|인감|사업자|중소기업|소상공인|재직|납세|완납|직접생산|청렴|보안|입찰참가)/.test(name)) continue;
      seen.add(name);
      const snippet = extractSnippet(docSection, m.index, 80);
      const attrs = detectDocumentAttributes(extractLineAt(docSection, m.index) || snippet, docSection);
      dynamic.push({
        id: makeId('notice_dyn'),
        key: `dyn_${name}`,
        name,
        group: 'qualification',
        required: /해당\s*시|조건부|경우/.test(snippet) ? '조건부' : '필수',
        detectedInNotice: true,
        enabled: true,
        copies: attrs.copies,
        validityMonths: attrs.validityMonths,
        requiresOriginalStamp: attrs.requiresOriginalStamp,
        requiresSeal: attrs.requiresSeal,
        conditionNote: '공고문 기타서류 항목에서 자동 감지된 추가 서류',
        evidence: snippet,
        keywords: [name],
        signatures: [name]
      });
    }
    return dynamic.slice(0, 8);
  }

  function extractQualificationRules(text) {
    const slice = extractSectionSlice(text, [
      /(?:\d+[.\)]?\s*)?입찰\s*참가\s*자격/,
      /참가\s*자격\s*요건/
    ], 1800);
    if (!slice) return [];
    const lines = slice.split(/\n+/)
      .map(function (l) { return normalizeSpace(l); })
      .filter(function (l) { return l.length >= 10 && l.length <= 220; });
    return lines.slice(0, 8);
  }

  function extractNoticeCriteria(docs) {
    const text = combineDocsText(docs);
    const metadata = extractNoticeMetadata(text, docs);
    const otherDocsSection = extractOtherDocsSection(text);
    const docSection = otherDocsSection.found ? otherDocsSection.text : '';

    // Check global validity phrase strictly within the 기타서류 section
    let globalValidityMonths = null;
    if (docSection) {
      const globalValidityMatch = docSection.match(/(?:공고일\s*기준|발급일\s*기준|최근)\s*(\d{1,2})\s*개월\s*이내/);
      if (globalValidityMatch) {
        globalValidityMonths = parseInt(globalValidityMatch[1], 10);
      }
    }

    const items = [];
    // STRICT: Only match documents actually listed inside the isolated 기타서류 section!
    // Never fall back to the full 공고문 text (to avoid pulling 정량제안서/입찰참가자격/청렴계약 docs).
    if (docSection) {
      for (let i = 0; i < NOTICE_DOC_TEMPLATES.length; i += 1) {
        const tpl = NOTICE_DOC_TEMPLATES[i];
        if (tpl.key === 'power_of_attorney_seal') continue;

        const hit = findFirstKeyword(docSection, tpl.keywords);
        if (!hit) continue;

        const evidence = hit.snippet;
        const attrSource = hit.line || evidence;
        const attrs = detectDocumentAttributes(attrSource, docSection);
        let validityMonths = attrs.validityMonths;
        if (validityMonths == null && tpl.defaultValidityCheck && globalValidityMonths) {
          validityMonths = globalValidityMonths;
        }

        let required = tpl.defaultRequired;
        if (evidence) {
          if (/대리인|위임|해당\s*시|사용인감\s*사용\s*시|공동수급\s*시|경우/.test(evidence) && tpl.group !== 'basic') {
            required = '조건부';
          } else if (/대리인.*(?:위임장|재직증명서|신분증|4대보험)/.test(docSection) && tpl.group === 'agent') {
            required = '조건부';
          }
        }

        const conditionParts = [];
        if (validityMonths) conditionParts.push(`공고일 기준 ${validityMonths}개월 이내 발급`);
        if (attrs.copies) conditionParts.push(`${attrs.copies} 제출`);
        if (attrs.requiresOriginalStamp) conditionParts.push('사본 원본대조필');
        if (attrs.requiresSeal) conditionParts.push('인감 날인');
        if (!conditionParts.length && tpl.noteHint) conditionParts.push(tpl.noteHint);

        items.push({
          id: makeId('notice'),
          key: tpl.key,
          name: tpl.name,
          group: tpl.group,
          required,
          detectedInNotice: true,
          enabled: true,
          copies: attrs.copies || '',
          validityMonths: validityMonths || null,
          requiresOriginalStamp: attrs.requiresOriginalStamp,
          requiresSeal: attrs.requiresSeal,
          conditionNote: conditionParts.join(' · '),
          evidence: evidence,
          keywords: tpl.keywords.slice(),
          signatures: tpl.signatures.slice()
        });
      }

      const dynamicItems = extractDynamicDocMentions(docSection, items);
      for (let i = 0; i < dynamicItems.length; i += 1) {
        items.push(dynamicItems[i]);
      }
    }

    const industryCodes = extractIndustryCodes(text);
    const qualificationRules = extractQualificationRules(text);

    return {
      sourceFiles: (docs || []).map(function (d) { return d.fileName; }),
      extractedAt: new Date().toISOString(),
      metadata,
      items,
      otherDocsSection,
      industryCodes,
      qualificationRules,
      globalValidityMonths,
      hasContent: text.length > 0
    };
  }

  function extractScoreNear(text, keywordRegex) {
    const m = text.match(keywordRegex);
    if (!m) return null;
    const windowText = text.slice(m.index, m.index + 160);
    const sm = windowText.match(/(\d{1,2}(?:\.\d)?)\s*점/);
    return sm ? parseFloat(sm[1]) : null;
  }

  function extractRfpForms(text) {
    const forms = [];
    const seen = new Set();
    const re = /[\[\(【<《『「]?\s*(별지\s*제?\s*\d+\s*호\s*(?:서식)?|서식\s*제?\s*\d+\s*호?)\s*[\]\)】>》』」]?\s*[:：\-\s]*([^\n]{2,50})/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      const lineStart = text.lastIndexOf('\n', m.index - 1) + 1;
      const beforeOnLine = text.slice(lineStart, m.index).trim();
      if (beforeOnLine && !/^(?:\d+[.\)]|[가-하][.\)]|[①-⑮]|[■□●○▪▫◆◇▶▷◦•ㆍ◈❖‣※❍\-·*]|\||붙임\s*\d*[.\s]*|첨부\s*\d*[.\s]*)$/.test(beforeOnLine)) {
        continue;
      }
      const label = normalizeSpace(m[1]);
      let title = normalizeSpace(m[2])
        .replace(/^[\[\]\(\)【】<>《》『』「」:：\-–—·\s]+|[\[\]\(\)【】<>《》『』「」:：\-–—·\s]+$/g, '')
        .trim();
      if (/\)$/.test(title) && (title.match(/\(/g) || []).length < (title.match(/\)/g) || []).length) {
        title = title.slice(0, -1).trim();
      }
      if (/^(?:[☑□]|정성제안서|발표자료)/.test(title)) continue;
      if (/^[\d\s.,\-–—]+$/.test(title)) continue;
      if (/^(?:미제출|제출\s*시|제출하지|작성\s*(?:방법|요령|대상|시)|참조|참고|인정\s*불가|해당\s*없음|생략|별첨|붙임|식별번호|평가번호|에\s*(?:의거|따라|대한)|의\s*경우|을\s*통해|를\s*통해)/.test(title)) continue;
      if (/(?:미제출\s*시|인정\s*불가|제출하여야|작성하여야|기재하여야|감점|제외됨|평가에서\s*제외)/.test(title)) continue;
      const numMatch = label.match(/\d+(?:\s*-\s*\d+)?/);
      const isByeolji = /별지/.test(label);
      const key = numMatch
        ? (isByeolji ? '별지' : '서식') + numMatch[0].replace(/\s+/g, '')
        : label.replace(/[\s제호서식]/g, '');
      if (seen.has(key) || title.length < 2) continue;
      seen.add(key);
      forms.push({
        label,
        title: title.slice(0, 45),
        snippet: extractSnippet(text, m.index, 80)
      });
    }
    return forms.slice(0, 20);
  }

  function parseKoreanYearMonthEnd(str) {
    if (!str) return null;
    const m = String(str).match(/(20\d{2})\s*[.\-\/년]\s*(\d{1,2})\s*월?(?!\s*[.\-\/일]?\s*\d)/);
    if (!m) return null;
    const year = parseInt(m[1], 10);
    const month = parseInt(m[2], 10);
    if (month < 1 || month > 12) return null;
    // Last day of that month
    const dt = new Date(year, month, 0);
    const pad = function (n) { return String(n).padStart(2, '0'); };
    return {
      year: dt.getFullYear(),
      month: dt.getMonth() + 1,
      day: dt.getDate(),
      iso: `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`,
      timestamp: dt.getTime(),
      raw: m[0],
      isMonthOnly: true
    };
  }

  function extractQuantEvalSection(text) {
    if (!text) return { found: false, title: '', text: '' };
    const lines = text.split('\n');
    const startRe = /^\s*(?:\d+[.\)]|[가-하]\.|[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]\.|[①-⑮]|[■□●○\-·*]|\|)?\s*(?:정량(?:적)?\s*평가(?:\s*기준|\s*항목|\s*지표|\s*방법)?|계량\s*평가|객관적\s*지표)(?:\s|$|[:：\|\(\[])/;
    const stopRe = /^\s*(?:\d+[.\)]|[가-하]\.|[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]\.|[①-⑮]|[■□●○\-·*]|\|)?\s*(?:정성(?:적)?\s*평가|정성(?:적)?\s*제안서|가격\s*평가|협상\s*(?:대상자|절차|기준)|계약\s*체결|유의\s*사항|제안서\s*(?:작성\s*요령|효력)|별지\s*서식)(?:\s|$|[:：\|\(\[])/;

    for (let i = 0; i < lines.length; i += 1) {
      const trimmed = lines[i].trim();
      if (!trimmed || !startRe.test(trimmed)) continue;
      // Avoid table-of-contents lines ending with page number dots
      if (/\.{3,}\s*\d+\s*$/.test(trimmed)) continue;

      const collected = [lines[i]];
      let totalLen = lines[i].length;
      for (let j = i + 1; j < lines.length; j += 1) {
        const nextTrim = lines[j].trim();
        if (nextTrim && stopRe.test(nextTrim)) break;
        collected.push(lines[j]);
        totalLen += lines[j].length + 1;
        if (totalLen >= 3500) break;
      }
      const slice = collected.join('\n').trim();
      if (slice.length >= 25) {
        return {
          found: true,
          title: normalizeSpace(trimmed).slice(0, 80),
          text: slice
        };
      }
    }
    return { found: false, title: '', text: '' };
  }

  function extractQuantPageLimit(text) {
    const lines = (text || '').split('\n');
    const otherPageLimits = [];
    const seenOther = new Set();
    let maxPages = null;
    let explicitNoLimit = false;
    let pageLimitEvidence = '';
    let pageLimitNote = '';

    // STRICT: must name 정량제안서 / 정량적 제안서 / 정량평가자료 explicitly
    const quantRe = /정량(?:적)?\s*(?:제안서|평가\s*(?:자료|서류)|지표\s*(?:제안서|서류))/;
    const otherTypeRe = /(발표\s*자료|발표\s*용|발표|제안\s*설명|PT|PPT|파워포인트|프리젠테이션|프레젠테이션|슬라이드|정성(?:적)?|기술\s*제안서|요약서|요약본|제안\s*요약|본문|이력서|이력사항|서식|별지)/i;
    const noLimitRe = /(?:분량\s*|쪽수\s*|페이지\s*|별도\s*)?(?:제한\s*없음|제한없음|분량\s*자유|자유\s*분량|해당\s*없음)/;
    const numLimitRe = /(\d{1,3})\s*(?:쪽|페이지|매|p)\s*(?:이내|내외|미만|이하)/i;

    for (let i = 0; i < lines.length; i += 1) {
      const line = normalizeSpace(lines[i]);
      if (!line) continue;

      const quantMatch = line.match(quantRe);
      const hasQuant = !!quantMatch;
      const otherMatch = line.match(otherTypeRe);
      const numMatch = line.match(numLimitRe);

      // Collect non-정량 page limits (발표자료/PPT/정성제안서/요약서) separately as reference only
      if (otherMatch && numMatch) {
        const label = `${otherMatch[1].replace(/\s+/g, '')} ${numMatch[0]}`;
        if (!seenOther.has(label)) {
          seenOther.add(label);
          otherPageLimits.push(label);
        }
      }

      // Check explicit "정량제안서 ... 제한 없음" on same line OR wrapped onto next line
      const nextLine = i + 1 < lines.length ? normalizeSpace(lines[i + 1]) : '';
      if (hasQuant && (noLimitRe.test(line) || (!otherMatch && nextLine && !otherTypeRe.test(nextLine) && noLimitRe.test(nextLine)))) {
        explicitNoLimit = true;
        maxPages = null;
        pageLimitNote = '제한 없음';
        pageLimitEvidence = line.slice(0, 120);
        continue;
      }

      // STRICT: Only accept numeric limit if NOT explicitNoLimit, line explicitly names 정량제안서,
      // does NOT contain any other doc type (발표/PPT/정성/이력서/서식/본문/요약),
      // number appears AFTER 정량제안서, and number >= 5 (prevents 1~2p form instructions).
      if (!explicitNoLimit && hasQuant && !otherMatch && numMatch && maxPages == null) {
        const qIdx = quantMatch.index || 0;
        const nIdx = numMatch.index || 0;
        const nVal = parseInt(numMatch[1], 10);
        if (nIdx > qIdx && nVal >= 5) {
          maxPages = nVal;
          pageLimitEvidence = line.slice(0, 120);
        }
      }
    }

    return {
      maxPages,
      pageLimitNote: pageLimitNote || (maxPages ? `${maxPages}쪽 이내` : '제한 없음 (또는 미명시)'),
      pageLimitEvidence,
      otherPageLimits
    };
  }

  function extractRfpCriteria(docs) {
    const text = combineDocsText(docs);
    const quantSection = extractQuantEvalSection(text);
    const evalText = quantSection.found ? quantSection.text : text;

    let projectName = extractFieldValue(text, [
      '사\\s*업\\s*건\\s*명',
      '용\\s*역\\s*건\\s*명',
      '사\\s*업\\s*명',
      '용\\s*역\\s*명',
      '과\\s*업\\s*명',
      '입\\s*찰\\s*공\\s*고\\s*명',
      '공\\s*고\\s*명',
      '공\\s*고\\s*제\\s*목',
      '건\\s*명'
    ], { minLen: 4, maxLen: 95, validator: isValidProjectName, searchScopeLen: 2500 });
    if (!projectName) {
      const topSlice = text.slice(0, 1200);
      const quotedAll = topSlice.match(/[「『“"]([^」』”"\n]{4,80}(?:용역|사업|구축|고도화|개발|유지보수|운영|구매|설치|제작|연구|컨설팅|시스템|플랫폼)[^」』”"\n]{0,30})[」』”"]/g) || [];
      for (let i = 0; i < quotedAll.length; i += 1) {
        const inner = normalizeSpace(quotedAll[i].slice(1, -1));
        if (isValidProjectName(inner)) { projectName = inner; break; }
      }
    }
    if (projectName) projectName = stripProjectNamePrefix(projectName);

    let agency = extractCoverAndBodyAgency(text, projectName);

    const budget = extractFieldValue(text, [
      '사\\s*업\\s*예\\s*산',
      '소\\s*요\\s*예\\s*산',
      '추\\s*정\\s*가\\s*격',
      '기\\s*초\\s*금\\s*액',
      '사\\s*업\\s*비',
      '배\\s*정\\s*예\\s*산'
    ], { minLen: 3, maxLen: 50 });

    const duration = extractDurationValue(text);

    const quantScoreMatch = evalText.match(/정량(?:적|평가)?\s*(?:평가|부문|제안서)?[^\n]{0,20}?(\d{1,2})\s*점/)
      || text.match(/정량(?:적|평가)?\s*(?:평가|부문|제안서)?[^\n]{0,20}?(\d{1,2})\s*점/);
    const quantTotalScore = quantScoreMatch ? parseFloat(quantScoreMatch[1]) : null;

    // 1. 목차 및 작성형식 (toc) — STRICT page limit detection (excludes 발표자료/정성제안서!)
    const pageLimitInfo = extractQuantPageLimit(text);
    const maxPages = pageLimitInfo.maxPages;

    const paperSizeMatch = text.match(/(A4|A3|B4)\s*(?:규격|용지|크기)?/i);
    const paperSize = paperSizeMatch ? paperSizeMatch[1].toUpperCase() : '';
    const separateRule = /정량.*정성.*분리|별도\s*(?:제출|작성|편철|제본)/.test(text);
    const blindRule = /익명|업체명\s*(?:기재\s*금지|삭제|미표기)|회사명\s*(?:표기\s*금지|삭제)/.test(text);

    const items = [];

    // TOC items
    const tocCandidates = [
      { title: '표지 및 목차', kw: ['표지', '목차'], always: true },
      { title: '일반현황 및 연혁', kw: ['일반현황', '회사연혁', '일반 현황'], always: true },
      { title: '참여인력 현황', kw: ['참여인력', '투입인력', '조직 및 인원', '기술인력', '사업수행조직'], always: true },
      { title: '유사용역 수행실적', kw: ['수행실적', '사업실적', '주요사업실적', '유사실적', '유사사업'], always: true },
      { title: '경영상태 (경영실태/자기평가서/신용평가)', kw: ['경영상태', '경영실태', '자기평가서', '신용평가', '재무현황', '경영현황'], always: true },
      { title: '신인도 및 기타 서식', kw: ['신인도', '행정처분', '서약서', '별지'], always: false }
    ];

    for (let i = 0; i < tocCandidates.length; i += 1) {
      const c = tocCandidates[i];
      const hit = findFirstKeyword(text, c.kw);
      if (!hit && !c.always) continue;
      items.push({
        id: makeId('rfp_toc'),
        category: 'toc',
        title: `목차 포함: ${c.title}`,
        requirement: hit ? `제안요청서에 명시된 구성 항목 (${c.title})` : '정량제안서 기본 권장 목차 구성',
        requiredLevel: hit || c.always ? '필수' : '조건부',
        enabled: true,
        checkType: 'keyword',
        params: { keywords: c.kw },
        evidence: hit ? hit.snippet : '기본 정량제안서 표준 구성'
      });
    }

    if (maxPages) {
      items.push({
        id: makeId('rfp_toc'),
        category: 'toc',
        title: `제출 분량 제한 (${maxPages}쪽 이내)`,
        requirement: `정량제안서 전체 페이지 수가 ${maxPages}쪽 이내여야 합니다.`,
        requiredLevel: '필수',
        enabled: true,
        checkType: 'page_limit',
        params: { maxPages },
        evidence: pageLimitInfo.pageLimitEvidence || ''
      });
    }

    if (separateRule) {
      const sepHit = findFirstKeyword(text, ['분리', '별도 제출', '별도 편철']);
      items.push({
        id: makeId('rfp_toc'),
        category: 'toc',
        title: '정량·정성 제안서 분리 제출',
        requirement: '정량적 평가자료와 정성적 제안서를 분리하여 편철/제출해야 합니다.',
        requiredLevel: '필수',
        enabled: true,
        checkType: 'manual_note',
        params: { keywords: ['정량', '정량적'] },
        evidence: sepHit ? sepHit.snippet : ''
      });
    }

    // 2. 참여인력 (personnel)
    const personnelScore = extractScoreNear(evalText, /(?:참여인력|투입인력|기술인력|전문인력)/)
      || extractScoreNear(text, /(?:참여인력|투입인력|기술인력|전문인력)/);
    const pmHit = findFirstKeyword(evalText, ['PM', '사업책임자', '프로젝트 매니저', '특급기술자', '특급'])
      || findFirstKeyword(text, ['PM', '사업책임자', '프로젝트 매니저', '특급기술자', '특급']);
    const personnelSection = extractSectionSlice(evalText, [/(?:참여인력|투입인력|인력\s*구성|기술인력)/], 1800);
    const personnelDocDefs = [
      {
        title: '참여인력 총괄표 (조직도/투입계획)',
        kw: ['참여인력 총괄', '투입인력 총괄', '참여기술자 총괄', '인력 총괄표', '투입인력 현황', '참여인력 현황', '참여기술자 현황', '인력투입계획', '참여인력 편성', '참여인력 구성', '사업수행조직', '조직도', '투입계획', '보유인력 현황', '총괄표'],
        always: true,
        checkType: 'personnel_org_chart'
      },
      {
        title: '참여인력 이력사항',
        kw: ['이력사항', '개인별 이력', '참여인력 이력', '기술자 이력', '인력이력'],
        always: true,
        checkType: 'personnel_resumes'
      },
      { title: '재직증명서 (공고일 기준 재직 확인)', kw: ['재직증명서'], always: false },
      { title: '4대보험 가입내역 확인서', kw: ['4대보험', '4대사회보험', '건강보험자격득실', '국민연금', '가입내역서', '가입증명서', '사업장가입자명부'], always: false },
      { title: '경력증명서', kw: ['경력증명서', '소프트웨어기술자 경력', 'SW기술자 경력', '경력확인서'], always: false },
      { title: '자격증 사본', kw: ['자격증', '기술사', '정보처리기사', '감리사', '자격확인서'], always: false },
      {
        title: '학력증명서 (졸업증명서)',
        kw: [
          '졸업증명서', '졸업증명', '졸업장', '학력증명서', '학위수여증명서', '학위수여증명',
          '학위증명서', '학위증명', '학위수여', '학위기', '최종학력증명서', '졸업예정증명서',
          '수료증명서', '수료증명', '학위번호', '졸업번호', '졸업일자', '학위수여일',
          '학사학위', '석사학위', '박사학위', '학위를 수여함', '학위를 수여',
          '졸업하였음을 증명', '졸업함을 증명', '졸업하였음을', '수료하였음을 증명',
          'CERTIFICATE OF GRADUATION', 'DEGREE CERTIFICATE', 'CERTIFICATE OF DEGREE',
          'DIPLOMA', 'BACHELOR', 'MASTER'
        ],
        always: false
      }
    ];

    for (let i = 0; i < personnelDocDefs.length; i += 1) {
      const pd = personnelDocDefs[i];
      const hit = findFirstKeyword(personnelSection, pd.kw) || findFirstKeyword(evalText, pd.kw) || findFirstKeyword(text, pd.kw);
      if (!hit && !pd.always) continue;
      items.push({
        id: makeId('rfp_per'),
        category: 'personnel',
        title: pd.title,
        requirement: hit
          ? (pd.checkType === 'personnel_org_chart'
            ? '참여인력 총괄표(조직도) 이미지 첨부 및 조직도 내 부서명/팀명 기재 여부를 확인합니다.'
            : (pd.checkType === 'personnel_resumes'
              ? '조직 및 인원현황(1. 제안업체의 조직 및 인원 현황, 확인 불가 시 자기평가서 ②수행조직 및 수행인력) 기준 참여인원의 이력사항 기재 및 일치 여부를 확인합니다.'
              : '제안요청서 참여인력 평가/증빙 요구 서류'))
          : (pd.checkType === 'personnel_org_chart'
            ? '참여인력 총괄표(조직도) 이미지 첨부 및 조직도 내 부서명/팀명 기재 여부를 확인합니다.'
            : (pd.checkType === 'personnel_resumes'
              ? '조직 및 인원현황(1. 제안업체의 조직 및 인원 현황, 확인 불가 시 자기평가서 ②수행조직 및 수행인력) 기준 참여인원의 이력사항 기재 및 일치 여부를 확인합니다.'
              : '참여인력 기본 필수 구성')),
        requiredLevel: pd.title.indexOf('학력') >= 0 ? '조건부' : '필수',
        enabled: true,
        checkType: pd.checkType || 'keyword',
        params: { keywords: pd.kw },
        evidence: hit ? hit.snippet : ''
      });
    }

    if (pmHit) {
      items.push({
        id: makeId('rfp_per'),
        category: 'personnel',
        title: 'PM / 기술등급 요건 기재 확인',
        requirement: '제안요청서에서 요구하는 사업책임자(PM) 및 특급·고급 등 기술등급이 명확히 기재되어야 합니다.',
        requiredLevel: '필수',
        enabled: true,
        checkType: 'personnel_grade',
        params: { keywords: ['PM', '사업책임자', '특급', '고급', '중급', '초급'] },
        evidence: pmHit.snippet
      });
    }

    // Dedicated deep 참여인력 content & evidence attachment audit
    const requiredEvidenceTypes = [
      { key: 'employment', label: '재직증명서', kw: ['재직증명서'] },
      { key: 'insurance', label: '4대보험가입증명서', kw: ['4대보험', '4대사회보험', '건강보험자격득실', '국민연금', '가입내역서', '가입증명서', '사업장가입자명부'] },
      { key: 'career', label: '경력증명서', kw: ['경력증명서', '소프트웨어기술자 경력', 'SW기술자 경력', '경력확인서'] },
      { key: 'license', label: '자격증 사본', kw: ['자격증', '기술사', '정보처리기사', '감리사'] },
      {
        key: 'education',
        label: '학력증명서',
        kw: [
          '졸업증명서', '졸업증명', '졸업장', '학력증명서', '학위수여증명서', '학위수여증명',
          '학위증명서', '학위증명', '학위수여', '학위기', '최종학력증명서', '졸업예정증명서',
          '수료증명서', '수료증명', '학위번호', '졸업번호', '졸업일자', '학위수여일',
          '학사학위', '석사학위', '박사학위', '학위를 수여함', '학위를 수여',
          '졸업하였음을 증명', '졸업함을 증명', '졸업하였음을', '수료하였음을 증명',
          'CERTIFICATE OF GRADUATION', 'DEGREE CERTIFICATE', 'CERTIFICATE OF DEGREE',
          'DIPLOMA', 'BACHELOR', 'MASTER'
        ]
      }
    ].map(function (ev) {
      const hit = findFirstKeyword(personnelSection, ev.kw) || findFirstKeyword(evalText, ev.kw) || findFirstKeyword(text, ev.kw);
      return {
        key: ev.key,
        label: ev.label,
        kw: ev.kw,
        required: !!hit
      };
    });

    items.push({
      id: makeId('rfp_per_audit'),
      category: 'personnel',
      title: '참여인력 내용 입력 및 증빙 첨부 정밀 점검',
      requirement: '참여인력 명단·기술등급/경력·투입률 입력 여부, 경력기간 유효성, 중복 참여용역, 인원별 증빙서류(목차 제외 실제 첨부) 현황을 종합 점검합니다.',
      requiredLevel: '필수',
      enabled: true,
      checkType: 'personnel_audit',
      params: { requiredEvidences: requiredEvidenceTypes },
      evidence: '목차 언급은 제외하고 실제 본문·첨부 파일 기준으로 검증'
    });

    const keyProjHit = findFirstKeyword(evalText, ['핵심투입인력', '핵심투입인력(PM)', 'PM 유사사업', '핵심인력', '주요인력', '유사사업 수행실적', '유사용역 수행실적', '투입인력 수행실적', '참여인력 유사사업'])
      || findFirstKeyword(text, ['핵심투입인력', '핵심투입인력(PM)', 'PM 유사사업', '핵심인력', '주요인력', '유사사업 수행실적']);
    items.push({
      id: makeId('rfp_key_proj'),
      category: 'personnel',
      title: '핵심투입인력 유사사업 수행실적 및 증빙 확인',
      requirement: '핵심투입인력(PM·PL·팀장 등)의 유사사업 수행용역 목록과 각 용역별 실적/경력 증빙서류 첨부 여부를 확인합니다.',
      requiredLevel: keyProjHit ? '필수' : '조건부',
      enabled: true,
      checkType: 'key_personnel_projects',
      params: {},
      evidence: keyProjHit ? keyProjHit.snippet : '핵심투입인력(PM) 유사사업 수행실적 전용 페이지 및 (최종완료) 증빙 점검'
    });

    // 3. 실적 (performance)
    const performanceScore = extractScoreNear(evalText, /(?:수행실적|유사실적|사업실적)/)
      || extractScoreNear(text, /(?:수행실적|유사실적|사업실적)/);

    // Isolate 수행실적/유사용역 subsection inside evalText and skip 신인도/행정처분/재무 lines!
    const perfSubSection = extractSectionSlice(evalText, [
      /(?:유\s*사\s*(?:사\s*업|용\s*역)\s*)?수\s*행\s*실\s*적/,
      /사\s*업\s*실\s*적/,
      /기\s*술\s*수\s*행\s*실\s*적/
    ], 1600);
    const nonPerfNoiseRe = /(?:부정당|제재|행정처분|신인도|벌점|지체상금|재무제표|결산|매출액|신용평가)/;
    const perfLineHintRe = /(?:실적|유사|완료|종료|준공|용역|사업)/;

    const periodPatterns = [
      /(?:제출\s*마감일|입찰\s*마감일|접수\s*마감일|공고일|기준일)[^\n]{0,35}?(\d{1,2})\s*년\s*(?:이내|간)/,
      /최근\s*(\d{1,2})\s*년\s*(?:이내|간)?[^\n]{0,35}(?:실적|완료|종료|준공|사업|용역)/,
      /(?:실적|수행실적|유사실적)[^\n]{0,45}(?:최근\s*)?(\d{1,2})\s*년\s*(?:이내|간)/,
      /(\d{1,2})\s*년\s*이내[^\n]{0,35}(?:완료|종료|준공|실적)/
    ];

    function scanPerfPeriodLines(srcText, inPerfSub) {
      if (!srcText) return null;
      const lines = srcText.split('\n');
      for (let pi = 0; pi < periodPatterns.length; pi += 1) {
        const re = periodPatterns[pi];
        for (let li = 0; li < lines.length; li += 1) {
          const ln = lines[li];
          if (!ln || nonPerfNoiseRe.test(ln)) continue;
          if (!inPerfSub && !perfLineHintRe.test(ln)) continue;
          const lm = ln.match(re);
          if (lm) {
            return {
              years: parseInt(lm[1], 10),
              snippet: normalizeSpace(ln).slice(0, 140)
            };
          }
        }
      }
      return null;
    }

    const perfPeriodHit = scanPerfPeriodLines(perfSubSection, true)
      || scanPerfPeriodLines(evalText, false)
      || (evalText !== text ? scanPerfPeriodLines(text, false) : null);

    const recentYears = perfPeriodHit ? perfPeriodHit.years : null;
    const recentSnippet = perfPeriodHit ? perfPeriodHit.snippet : '';
    let periodBase = 'deadline';
    if (recentSnippet) {
      if (/마감일/.test(recentSnippet)) periodBase = 'deadline';
      else if (/공고일/.test(recentSnippet)) periodBase = 'noticeDate';
    }
    const baseLabel = periodBase === 'deadline' ? '제출마감일' : '공고일';

    const amountThresholdMatch = evalText.match(/(?:추정가격|사업예산|사업비)\s*(?:대비\s*)?(\d{2,3}\s*%)/)
      || evalText.match(/(?:단일\s*건|건당)\s*([0-9,\.]+\s*(?:억|천만|백만)?원\s*이상)/)
      || text.match(/(?:추정가격|사업예산|사업비)\s*(?:대비\s*)?(\d{2,3}\s*%)/)
      || text.match(/(?:단일\s*건|건당)\s*([0-9,\.]+\s*(?:억|천만|백만)?원\s*이상)/);

    const perfDocDefs = [
      { title: '주요사업실적 목록 (총괄표)', kw: ['최근 5개년간 관련 사업실적', '관련 사업실적', '주요사업실적', '사업실적 현황', '수행실적 총괄', '유사용역 수행실적', '수행실적'], always: true },
      { title: '용역이행실적증명서', kw: ['용역수행 실적증명서', '용역수행실적증명서', '용역이행실적증명서', '용역실적증명서', '실적증명서', '이행실적증명서', '수행실적증명서'], always: true },
      { title: '계약서 사본 / 세금계산서', kw: ['계약서', '세금계산서'], always: false, checkType: 'perf_fallback_proof' }
    ];

    for (let i = 0; i < perfDocDefs.length; i += 1) {
      const pf = perfDocDefs[i];
      const hit = findFirstKeyword(evalText, pf.kw) || findFirstKeyword(text, pf.kw);
      if (!hit && !pf.always) continue;
      const isFallback = pf.checkType === 'perf_fallback_proof';
      items.push({
        id: makeId('rfp_perf'),
        category: 'performance',
        title: pf.title,
        requirement: isFallback
          ? '유사사업 실적 중 실적증명서가 미첨부된 경우 대체 증빙(계약서 사본·세금계산서) 첨부 여부 확인'
          : (hit ? '제안요청서 실적 평가 증빙 서류' : '실적 평가 기본 증빙 서류'),
        requiredLevel: isFallback ? '조건부' : '필수',
        enabled: true,
        checkType: pf.checkType || 'keyword',
        params: { keywords: pf.kw },
        evidence: hit ? hit.snippet : ''
      });
    }

    if (recentYears) {
      items.push({
        id: makeId('rfp_perf'),
        category: 'performance',
        title: `실적 인정기간 기준 (${baseLabel} 기준 ${recentYears}년 이내)`,
        requirement: `${baseLabel}로부터 각 실적의 종료일(완료일)이 ${recentYears}년 이내여야 합니다.${amountThresholdMatch ? ` (금액 기준: ${amountThresholdMatch[1]})` : ''}`,
        requiredLevel: '필수',
        enabled: true,
        checkType: 'performance_period',
        params: { recentYears, periodBase },
        evidence: recentSnippet
      });
    }

    // 4. 경영현황 (financial)
    const financialScore = extractScoreNear(evalText, /(?:경영상태|신용평가|경영현황)/)
      || extractScoreNear(text, /(?:경영상태|신용평가|경영현황)/);
    const creditHit = findFirstKeyword(evalText, ['신용평가등급확인서', '신용평가등급', '기업신용평가'])
      || findFirstKeyword(text, ['신용평가등급확인서', '신용평가등급', '기업신용평가']);
    const finValidityRequired = /유효기간\s*내|공고일\s*이전.*평가/.test(evalText || text);

    items.push({
      id: makeId('rfp_fin'),
      category: 'financial',
      title: '신용평가등급확인서',
      requirement: finValidityRequired
        ? '공고일 이전 평가되고 유효기간 내에 있는 공공기관 제출용 신용평가등급확인서'
        : '공공기관 입찰용 신용평가등급확인서 제출 및 유효기간 확인',
      requiredLevel: '필수',
      enabled: true,
      checkType: 'credit_rating',
      params: { keywords: ['신용평가등급확인서', '신용평가등급', '기업신용평가', '회사채', '기업어음'] },
      evidence: creditHit ? creditHit.snippet : '정량평가 경영상태 기본 필수 서류'
    });

    const finOverviewHit = findFirstKeyword(text, ['일반현황 및 연혁', '자본금 및 매출액', '재무현황', '경영현황', '경영실태', '자기평가서']);
    items.push({
      id: makeId('rfp_fin'),
      category: 'financial',
      title: '일반현황 및 재무/매출 현황표',
      requirement: '회사 일반현황, 연혁, 자본금 및 최근 매출액(재무현황·경영실태/자기평가서) 기재',
      requiredLevel: '필수',
      enabled: true,
      checkType: 'keyword',
      params: { keywords: ['일반현황', '자본금', '매출액', '재무현황', '재무제표', '경영실태', '자기평가서'] },
      evidence: finOverviewHit ? finOverviewHit.snippet : ''
    });

    // 5. 기타 (etc) — 신인도, 가점, 별지서식
    const etcScore = extractScoreNear(evalText, /(?:신인도|행정처분|가점)/)
      || extractScoreNear(text, /(?:신인도|행정처분|가점)/);
    const etcFixedDefs = [
      { title: '행정처분확인서 / 신인도 증빙', kw: ['행정처분확인서', '부정당업자', '제재처분', '신인도'], matchKw: ['행정처분확인서', '행정처분 확인서', '부정당업자', '제재처분 확인서', '부정당업자 제재'] },
      { title: '청렴·보안·입찰 관련 서약서', kw: ['서약서', '보안서약서', '청렴서약서', '확약서'] },
      { title: '가점 증빙서류 (여성/장애인/사회적/가족친화/중소기업)', kw: ['여성기업', '장애인기업', '사회적기업', '가족친화', '가점', '인증서'], matchKw: ['여성기업확인서', '장애인기업확인서', '사회적기업 인증서', '가족친화인증서', '중소기업확인서'] }
    ];

    for (let i = 0; i < etcFixedDefs.length; i += 1) {
      const ed = etcFixedDefs[i];
      const hit = findFirstKeyword(evalText, ed.kw) || findFirstKeyword(text, ed.kw);
      if (!hit) continue;
      items.push({
        id: makeId('rfp_etc'),
        category: 'etc',
        title: ed.title,
        requirement: '제안요청서 신인도/기타 항목 증빙 확인',
        requiredLevel: ed.title.indexOf('가점') >= 0 ? '조건부' : '필수',
        enabled: true,
        checkType: 'keyword',
        params: { keywords: ed.matchKw || ed.kw },
        evidence: hit.snippet
      });
    }

    const forms = extractRfpForms(text);
    const noisyFirstWords = new Set(['최근', '평가', '관련', '제출', '기타', '일반', '주요']);
    for (let i = 0; i < forms.length; i += 1) {
      const f = forms[i];
      if (/일반현황|인력|실적|경영|신용|재무|신인도|행정처분|서약|확약|동의|참가|자본금|매출|자기평가|경영실태|자문|녹취|녹음|조사서/.test(f.title)) {
        const kwSet = new Set();
        const addKw = function (val) {
          const clean = normalizeSpace(val);
          if (clean && clean.length >= 2) kwSet.add(clean);
        };
        addKw(f.label);
        const fullClean = normalizeSpace(f.title.replace(/[①-⑮]/g, ' ').replace(/[()]/g, ' '));
        addKw(fullClean);
        const baseBeforeParen = normalizeSpace(f.title.split('(')[0].replace(/[①-⑮]/g, ''));
        addKw(baseBeforeParen);
        const parenMatches = f.title.match(/\(([^)]+)\)/g) || [];
        parenMatches.forEach(function (pm) {
          const innerCore = normalizeSpace(pm.slice(1, -1).replace(/[①-⑮]/g, '').replace(/^\d+\s*[.\)]\s*/, ''));
          addKw(innerCore);
        });
        const firstWord = f.title.split(' ')[0];
        if (firstWord && firstWord.length >= 3 && !noisyFirstWords.has(firstWord)) {
          addKw(firstWord);
        }

        // Domain-aware synonyms for real Korean bid forms
        if (/녹취|녹음/.test(f.title)) {
          ['평가 녹취동의서', '평가 녹음동의서', '평가 녹음 동의서', '녹음 동의서', '녹취 동의서', '녹음동의서', '녹취동의서', '제안서 평가 음성정보', '녹취실시'].forEach(addKw);
        }
        if (/실적\s*증명/.test(f.title)) {
          ['용역수행 실적증명서', '용역수행실적증명서', '용역이행실적증명서', '용역실적증명서', '실적증명서', '이행실적증명서', '수행실적증명서', '실적증명'].forEach(addKw);
        }
        if (/최근\s*\d+\s*개?\s*년|관련\s*사업\s*실적|주요\s*사업\s*실적/.test(f.title)) {
          ['최근 5개년간 관련 사업실적', '최근 5년간 관련 사업실적', '관련 사업실적', '주요사업실적', '유사용역 수행실적', '사업실적'].forEach(addKw);
        }
        if (/이력\s*사항/.test(f.title)) {
          ['참여인력 이력사항', '이력사항', '개인별 이력', '참여인력 이력', '해당분야 근무경력'].forEach(addKw);
        }
        if (/자문\s*수행|자문.*조사서/.test(f.title)) {
          ['자문수행현황 조사서', '자문·연구', '자문연구', '수행(위촉)현황 조사서', '수행(위촉) 조사서'].forEach(addKw);
        }

        items.push({
          id: makeId('rfp_form'),
          category: 'etc',
          title: `[${f.label}] ${f.title}`,
          requirement: `제안요청서 지정 별지서식(${f.label}) 작성 및 첨부 여부 확인`,
          requiredLevel: '필수',
          enabled: true,
          checkType: 'keyword',
          params: { keywords: Array.from(kwSet) },
          evidence: f.snippet
        });
      }
    }

    return {
      sourceFiles: (docs || []).map(function (d) { return d.fileName; }),
      extractedAt: new Date().toISOString(),
      metadata: {
        projectName,
        agency,
        budget,
        duration,
        quantTotalScore,
        maxPages,
        pageLimitNote: pageLimitInfo.pageLimitNote,
        otherPageLimits: pageLimitInfo.otherPageLimits,
        paperSize,
        separateRule,
        blindRule,
        recentYears,
        periodBase,
        amountThreshold: amountThresholdMatch ? amountThresholdMatch[1] : '',
        scores: {
          personnel: personnelScore,
          performance: performanceScore,
          financial: financialScore,
          etc: etcScore
        }
      },
      quantSection,
      forms,
      items,
      hasContent: text.length > 0
    };
  }

  global.BidReview.CriteriaExtractor = {
    parseKoreanDate,
    parseKoreanYearMonthEnd,
    toFlexKoreanRegex,
    extractAllDates,
    extractSnippet,
    extractNoticeCriteria,
    extractRfpCriteria
  };
})(window);

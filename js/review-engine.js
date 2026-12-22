/**
 * window.BidReview.ReviewEngine
 * 공고문 기준 ↔ 기타서류(입찰참가신청서 등)
 * 제안요청서 기준 ↔ 정량제안서 (목차·참여인력·실적·경영현황·기타)
 * 자동 대조 및 이해하기 쉬운 오류 설명 엔진
 */
(function (global) {
  'use strict';

  global.BidReview = global.BidReview || {};

  function getUtils() {
    return global.BidReview.CriteriaExtractor;
  }

  function stripTocBlock(text) {
    if (!text) return '';
    const lines = text.split('\n');
    const out = [];
    let inToc = false;
    let tocLineCount = 0;
    let tocCharCount = 0;
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const trimmed = line.trim();
      if (!inToc && /^(?:\[\d+쪽(?:\s*·\s*OCR)?\]\s*)?(?:\d+[.\)]?\s*)?목\s*차\s*$/.test(trimmed)) {
        inToc = true;
        tocLineCount = 0;
        tocCharCount = 0;
        continue;
      }
      if (inToc) {
        // Immediately end TOC on any page-break marker so later pages are never swallowed
        if (/^\[\d+쪽(?:\s*·\s*OCR)?\]/.test(trimmed)) {
          inToc = false;
          out.push(line);
          continue;
        }
        if (!trimmed && tocLineCount > 0) {
          inToc = false;
          continue;
        }
        // If we hit a real heading/form marker, TOC ended
        if (/^\[?\s*별지\s*제?\s*\d+\s*호/.test(trimmed) || /^표\s*지\s*$/.test(trimmed)) {
          inToc = false;
          out.push(line);
          continue;
        }
        tocLineCount += 1;
        tocCharCount += trimmed.length;
        if (tocLineCount >= 22 || tocCharCount >= 750 || trimmed.length > 75) {
          inToc = false;
          if (trimmed.length > 75) out.push(line);
        }
        continue;
      }
      out.push(line);
    }
    return out.join('\n');
  }

  const KOREAN_SURNAMES_1 = new Set([
    '김','이','박','최','정','강','조','윤','장','임','한','오','서','신','권','황','안','송','전','홍',
    '유','고','문','양','손','배','백','허','남','심','노','하','곽','성','차','주','우','구','나','민',
    '진','지','엄','채','원','천','방','공','현','함','변','염','여','추','도','소','석','선','설','마',
    '길','연','위','표','명','기','반','왕','금','옥','육','인','맹','제','모','탁','국','어','은','편',
    '용','예','경','봉','사','부','가','복','태','목','형','계','피','두','감','음','빈','동','온','호',
    '범','좌','팽','승','간','상','시','갈','단','견','당','화','창','풍','판','류','라','리','로'
  ]);
  const KOREAN_SURNAMES_2 = new Set([
    '남궁','황보','제갈','사공','선우','서문','독고','동방','어금','망절','황목'
  ]);

  const NAME_STOPWORDS = new Set([
    '성명', '이름', '직책', '직위', '등급', '경력', '학력', '소속', '부서', '비고', '참여', '투입',
    '인력', '총괄', '목차', '표지', '일반', '현황', '연혁', '실적', '경영', '신용', '기타', '서식',
    '별지', '사업', '용역', '과업', '계약', '기관', '회사', '업체', '대표', '이사', '부장', '차장',
    '과장', '대리', '사원', '팀장', '실장', '본부', '책임', '선임', '수석', '특급', '고급', '중급',
    '초급', '기술', '개발', '분석', '설계', '운영', '관리', '지원', '검토', '확인', '증명', '첨부',
    '재직', '가입', '자격', '졸업', '정보', '포털', '구축', '고도', '스마트', '공공', '행정', '대한',
    '솔루션', '한국', '미정', '해당', '없음', '공란', '작성', '요망', '기간', '금액', '비율', '단위',
    '합계', '평균', '항목', '내용', '구분', '번호', '일자', '완료', '종료', '시작', '발급', '유효',
    '제안', '정량', '정성', '평가', '기준', '점수', '배점', '가점', '서류', '사본', '원본', '인감',
    '법인', '개인', '위임', '신분', '청렴', '보안', '서약', '확약', '동의', '신청', '등록', '신고',
    '사업관리', '총괄관리', '품질관리', '기술지원', '시스템', '인프라', '클라우드', '프론트', '백엔드',
    '데이터', '네트웍', '네트워크', '디자인', '퍼블리', '테스트', '테스터', '컨설팅', '아키텍', '상주',
    '비상주', '정규직', '계약직', '프리랜', '협력사', '주사업', '전임', '겸임', '공통', '응용', '전산',
    '통신', '안정화', '고도화', '유지보', '유지관', '기획', '팀원', '담당', '분야', '업무', '역할',
    '임무', '직급', '연령', '나이', '성별', '출생', '전공', '학과', '학사', '석사', '박사', '고졸',
    '수행', '예정', '이상', '이하', '이내', '미만', '초과', '포함', '제외', '재무', '매출', '자본',
    '임원', '직원', '본사', '지사', '신규', '기존', '변경', '수정', '삭제', '추가', '보완', '교체',
    '최종', '중간', '착수', '준공', '현재', '최근', '이전', '이후', '전체', '일부', '통합', '표준',
    '체계', '전략', '방안', '절차', '일정', '산출', '성과', '결과', '효과', '안전', '재난', '민원',
    '정부', '발주', '수요', '주관', '시행', '연구', '교육', '홍보', '영업', '구매', '설치', '제작',
    '납품', '검수', '하자', '주민', '운전', '면허', '여권', '등기', '국세', '지방', '완납', '중소',
    '소상', '여성', '장애', '사회', '가족', '친화', '인증', '특허', '장비', '시설', '환경', '도구',
    '언어', '서버', '화면', '기능', '성능', '백업', '복구', '점검', '로그', '통계', '보고', '회의',
    '협의', '조정', '승인', '결재', '통보', '안내', '문의', '연락', '주소', '전화', '메일', '소계',
    '단가', '연봉', '급여', '고용', '근무', '입사', '퇴사', '파견', '출장', '보험', '연금', '건강',
    '산재', '득실', '수료', '이수', '취득', '발행', '교부', '열람', '출력', '복사', '스캔', '분리',
    '익명', '가격', '종합', '단독', '공동', '분담', '출자', '지분', '구성', '회원', '응찰', '투찰',
    '개찰', '낙찰', '긴급', '제한', '지명', '수의', '총액', '적격', '심사'
  ]);

  function isLikelyKoreanName(cand, opts) {
    const o = opts || {};
    if (!cand || !/^[가-힣]{2,4}$/.test(cand)) return false;
    if (NAME_STOPWORDS.has(cand)) return false;
    if (/(?:관리|개발|분석|설계|운영|품질|보안|기획|지원|총괄|사업|용역|시스템|플랫폼|포털|데이터|인프라|클라우드|프론트|백엔드|디자인|테스트|컨설팅|상주|정규|계약|협력|전임|겸임|직급|직책|직위|등급|경력|학력|자격|증명|확인|현황|이력|목록|내역|계획|합계|부서|팀장|실장|본부|센터|파트|그룹|부문|기관|회사|업체|공단|공사|대학|학교|전공|학과|졸업|재직|가입|보험|이상|이하|미만|초과|포함|제외|기준|방식|방법|구분|유형|항목|내용|비고|기타|해당|없음|미정|공란|작성|기재|서식|별지|원본|사본|서명|날인|서|표|증|부|원|청|시|군|구|도|팀|과|실|처)$/.test(cand)) return false;
    if (cand.length === 3) {
      return KOREAN_SURNAMES_1.has(cand[0]);
    }
    if (cand.length === 4) {
      if (KOREAN_SURNAMES_2.has(cand.slice(0, 2))) return true;
      return !!(o.fromLabel && KOREAN_SURNAMES_1.has(cand[0]));
    }
    // 2-char name: strictly require explicit 성명/이름 label context
    return !!(o.fromLabel && KOREAN_SURNAMES_1.has(cand[0]));
  }

  function parseStartOrEndYM(raw, isEnd) {
    if (!raw) return null;
    const s = String(raw).trim();
    if (/(?:현재|재직중|진행중|금일|오늘)/.test(s)) {
      const now = new Date();
      return { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate(), idx: now.getFullYear() * 12 + (now.getMonth() + 1), raw: s, valid: true };
    }
    const m = s.match(/(19\d{2}|20\d{2})\s*[.\-\/년]\s*(\d{1,2})(?:\s*[.\-\/월]\s*(\d{1,2})\s*일?)?/);
    if (!m) return null;
    const year = parseInt(m[1], 10);
    const month = parseInt(m[2], 10);
    const day = m[3] ? parseInt(m[3], 10) : (isEnd ? 28 : 1);
    const curYear = new Date().getFullYear();
    if (month < 1 || month > 12 || year < 1970 || year > curYear + 2) {
      return { year, month, day, idx: -1, raw: m[0], valid: false };
    }
    if (m[3] && (day < 1 || day > 31)) {
      return { year, month, day, idx: -1, raw: m[0], valid: false };
    }
    return {
      year,
      month,
      day,
      idx: year * 12 + month,
      dayKey: year * 10000 + month * 100 + day,
      raw: m[0],
      valid: true
    };
  }

  const EDUCATION_KEYWORDS = [
    '졸업증명서', '졸업증명', '졸업장', '학력증명서', '학위수여증명서', '학위증명서',
    '학위기', '최종학력증명서', '졸업예정증명서', '졸업하였음을 증명', '학위를 수여',
    'CERTIFICATE OF GRADUATION', 'DIPLOMA'
  ];

  function hasEducationEvidenceText(text) {
    if (!text) return false;
    const utils = getUtils();
    for (let i = 0; i < EDUCATION_KEYWORDS.length; i += 1) {
      const kw = EDUCATION_KEYWORDS[i];
      if (text.toLowerCase().indexOf(kw.toLowerCase()) >= 0) return kw;
      if (utils && typeof utils.toFlexKoreanRegex === 'function') {
        const re = utils.toFlexKoreanRegex(kw);
        if (re && re.test(text)) return kw;
      }
    }
    // Combo check: 대학교/대학원/UNIVERSITY + 졸업/학위/총장 on same page (outside TOC/이력사항 header)
    const header = text.slice(0, 140);
    const isResumeHeader = /(?:참\s*여\s*인\s*력\s*이\s*력|개\s*인\s*별\s*이\s*력|이\s*력\s*사\s*항)/.test(header);
    if (!isResumeHeader) {
      const hasUniv = /(?:대\s*학\s*교|대\s*학\s*원|UNIVERSITY)/i.test(text);
      const hasGrad = /(?:졸\s*업|학\s*위|총\s*장)/i.test(text);
      if (hasUniv && hasGrad) return '졸업/학위 문구(대학교·총장 등)';
    }
    return '';
  }

  function getDocPagesNormalized(doc) {
    if (!doc) return [];
    const rawPages = Array.isArray(doc.pages) && doc.pages.length
      ? doc.pages
      : [{ pageNumber: 1, text: doc.text || '', hasEmbeddedImage: false }];
    return rawPages.map(function (pg) {
      return {
        doc,
        fileName: doc.fileName || '',
        pageNumber: pg.pageNumber || 1,
        text: stripTocBlock(pg.text || ''),
        hasEmbeddedImage: !!pg.hasEmbeddedImage,
        isScanned: !!pg.isScanned,
        ocrApplied: !!pg.ocrApplied
      };
    });
  }

  function extractPersonResumeBlocks(combinedBody, people) {
    const blocks = {};
    if (!combinedBody || !people || !people.length) return blocks;
    const normBody = combinedBody.replace(/([가-힣])[ \t]([가-힣])[ \t]([가-힣])(?=[ \t\|\n]|$)/g, '$1$2$3');
    const startSearch = normBody.search(/(?:이\s*력\s*사\s*항|개\s*인\s*별\s*이\s*력|참\s*여\s*인\s*력\s*이\s*력|상\s*세\s*경\s*력)/);
    const baseText = startSearch >= 0 ? normBody.slice(startSearch) : normBody;
    const majorStopRe = /\n\s*(?:\[?\s*별지\s*제?\s*(?:[4-9]|\d{2})\s*호|주요사업실적|유사용역\s*수행실적\s*총괄|용역이행실적증명서|실적증명서|이행실적증명서|수행실적증명서|경영상태|신용평가등급확인서|행정처분확인서|재\s*직\s*증\s*명\s*서|4\s*대\s*(?:사회\s*)?보험|사\s*업\s*장\s*가\s*입\s*자\s*명\s*부|경\s*력\s*증\s*명\s*서|자\s*격\s*증\s*사\s*본|졸\s*업\s*증\s*명\s*서|학\s*력\s*증\s*명\s*서|학\s*위\s*수\s*여\s*증\s*명\s*서)/;

    // Collect anchor positions for each person (prefer heading/label style like "성명: 홍길동")
    const anchors = people.map(function (p) {
      const labelRe = new RegExp('(?:성\\s*명|이\\s*름)\\s*[:：\\|\\n]?\\s*' + p.name);
      const lm = baseText.match(labelRe);
      let pos = lm ? lm.index : baseText.indexOf(p.name);
      // Fallback: search full body if not found after resume header
      if (pos < 0) {
        const lm2 = normBody.match(labelRe);
        if (lm2) {
          return { name: p.name, text: normBody, pos: lm2.index };
        }
        return { name: p.name, text: normBody, pos: normBody.indexOf(p.name) };
      }
      return { name: p.name, text: baseText, pos };
    }).filter(function (a) { return a.pos >= 0; });

    // Group by text reference and sort by position
    anchors.sort(function (a, b) { return a.pos - b.pos; });
    for (let i = 0; i < anchors.length; i += 1) {
      const cur = anchors[i];
      let endPos = Math.min(cur.text.length, cur.pos + 4000);
      for (let j = i + 1; j < anchors.length; j += 1) {
        if (anchors[j].text === cur.text && anchors[j].pos > cur.pos + 20) {
          endPos = Math.min(endPos, anchors[j].pos);
          break;
        }
      }
      let slice = cur.text.slice(cur.pos, endPos);
      const stopM = slice.slice(40).match(majorStopRe);
      if (stopM) slice = slice.slice(0, 40 + stopM.index);
      blocks[cur.name] = slice;
    }
    return blocks;
  }

  function formatMonthsKo(months) {
    if (!months || months <= 0) return '0개월';
    const y = Math.floor(months / 12);
    const mo = months % 12;
    if (y > 0) return `${y}년 ${mo}개월`;
    return `${mo}개월`;
  }

  function validatePersonCareerPeriods(personBlock) {
    const issues = [];
    const text = String(personBlock || '');
    const tok = '(?:(?:19|20)\\d{2}\\s*[.\\-\\/년]\\s*\\d{1,2}(?:\\s*[.\\-\\/월]\\s*\\d{1,2}\\s*일?|\\s*월?)?|현재|재직중|진행중)';
    const rangeRe = new RegExp('((?:19|20)\\d{2}\\s*[.\\-\\/년]\\s*\\d{1,2}(?:\\s*[.\\-\\/월]\\s*\\d{1,2}\\s*일?|\\s*월?)?)\\s*(?:~|∼|–|부터|\\s-\\s)\\s*(' + tok + ')', 'g');

    const validRanges = [];
    let rawRangeCount = 0;
    let firstRangeIndex = -1;
    let m;
    while ((m = rangeRe.exec(text)) !== null) {
      if (firstRangeIndex < 0) firstRangeIndex = m.index;
      rawRangeCount += 1;
      const start = parseStartOrEndYM(m[1], false);
      const end = parseStartOrEndYM(m[2], true);
      const rawPair = `${m[1].trim()} ~ ${m[2].trim()}`;
      if (!start || !start.valid || !end || !end.valid) {
        issues.push(`비정상 날짜 표기: ${rawPair}`);
        continue;
      }
      if ((start.dayKey && end.dayKey && start.dayKey > end.dayKey) || start.idx > end.idx) {
        issues.push(`기간 역전 오류: ${rawPair} (시작일이 종료일보다 늦음)`);
        continue;
      }
      const sIdx = start.idx;
      const eIdx = Math.max(start.idx + 1, end.idx + 1);
      validRanges.push([sIdx, eIdx]);
    }

    // Raw sum (before merging overlaps) and merged non-overlapping sum
    let rawSumMonths = 0;
    validRanges.forEach(function (iv) {
      rawSumMonths += Math.max(0, iv[1] - iv[0]);
    });

    let mergedMonths = 0;
    if (validRanges.length) {
      const sorted = validRanges.slice().sort(function (a, b) { return a[0] - b[0]; });
      const merged = [sorted[0].slice()];
      for (let i = 1; i < sorted.length; i += 1) {
        const prev = merged[merged.length - 1];
        const cur = sorted[i];
        if (cur[0] <= prev[1]) prev[1] = Math.max(prev[1], cur[1]);
        else merged.push(cur.slice());
      }
      merged.forEach(function (iv) { mergedMonths += Math.max(0, iv[1] - iv[0]); });
    }

    // Split into top header slice (before first career date range) and body slice
    const topSlice = firstRangeIndex >= 0 ? text.slice(0, firstRangeIndex) : text.slice(0, 400);

    // Extract stated total career from topSlice (supports N년 M개월, N년, AND standalone N개월 e.g. 126개월)
    let topStatedMonths = null;
    let statedText = '';
    const statedYM = topSlice.match(/(?:총\s*)?(?:경\s*력(?:\s*기\s*간)?|근\s*무\s*기\s*간|참\s*여\s*기\s*간)\s*[:：\|]?\s*(\d{1,2})\s*년(?:\s*(\d{1,2})\s*개월)?/);
    if (statedYM) {
      const sy = parseInt(statedYM[1], 10);
      const sm = statedYM[2] ? parseInt(statedYM[2], 10) : 0;
      topStatedMonths = sy * 12 + sm;
      statedText = `${sy}년 ${sm}개월`;
    } else {
      const statedMon = topSlice.match(/(?:총\s*)?(?:경\s*력(?:\s*기\s*간)?|근\s*무\s*기\s*간|참\s*여\s*기\s*간)\s*[:：\|]?\s*(\d{1,3})\s*개월/);
      if (statedMon) {
        topStatedMonths = parseInt(statedMon[1], 10);
        statedText = `${topStatedMonths}개월`;
      } else {
        const gradeLineMatch = topSlice.match(/(?:특급|고급|중급|초급)[^\n]{0,25}?(\d{1,2})\s*년(?:\s*(\d{1,2})\s*개월)?/);
        if (gradeLineMatch) {
          const sy = parseInt(gradeLineMatch[1], 10);
          const sm = gradeLineMatch[2] ? parseInt(gradeLineMatch[2], 10) : 0;
          topStatedMonths = sy * 12 + sm;
          statedText = `${sy}년 ${sm}개월`;
        }
      }
    }

    const rawSumText = rawSumMonths > 0 ? formatMonthsKo(rawSumMonths) : '';
    const mergedYearsText = mergedMonths > 0 ? formatMonthsKo(mergedMonths) : '';

    let status = 'ok';
    const hasFatal = issues.some(function (s) { return /역전|비정상/.test(s); });
    if (hasFatal) {
      status = 'fail';
    } else if (rawRangeCount === 0 && topStatedMonths == null) {
      issues.push('경력기간 미기재');
      status = 'warn';
    } else if (topStatedMonths != null && validRanges.length > 0) {
      const diffRaw = Math.abs(topStatedMonths - rawSumMonths);
      const diffMerged = Math.abs(topStatedMonths - mergedMonths);
      if (Math.min(diffRaw, diffMerged) <= 2) {
        status = 'ok';
      } else {
        status = 'fail';
        const dedupNote = mergedMonths !== rawSumMonths ? ` / 중복제외 ${mergedYearsText}` : '';
        issues.push(`경력기간 상이: 페이지 상단(${statedText}) ≠ 이력 합계(${rawSumText}${dedupNote})`);
      }
    }

    let summary = '';
    if (status === 'fail') {
      summary = issues[0];
    } else if (topStatedMonths != null && validRanges.length > 0) {
      const dedupNote = mergedMonths !== rawSumMonths ? ` · 중복제외 ${mergedYearsText}` : '';
      summary = `일치 (상단 ${statedText} / 합계 ${rawSumText}${dedupNote})`;
    } else if (rawSumText) {
      summary = `합산 ${rawSumText} (${validRanges.length}건 · 상단 기재 미감지)`;
    } else if (statedText) {
      summary = `상단 ${statedText} (상세 이력 기간 미감지)`;
    } else {
      summary = '경력기간 미기재';
    }

    return {
      status,
      summary,
      rangeCount: rawRangeCount,
      rawSumMonths,
      rawSumText,
      mergedMonths,
      mergedYearsText,
      topStatedMonths,
      statedYears: statedText,
      issues
    };
  }

  function normalizeProjectTitleKey(title) {
    return String(title || '')
      .replace(/^\s*(?:\d+[.\)]|[가-하]\.|[①-⑮]|[\-·•*])\s*/, '')
      .replace(/(?:19|20)\d{2}[.\-\/년]\s*\d{1,2}(?:[.\-\/월]\s*\d{1,2}일?)?\s*(?:~|∼|–|-|부터)\s*(?:(?:19|20)\d{2}[.\-\/년]\s*\d{1,2}(?:[.\-\/월]\s*\d{1,2}일?)?|현재)/g, '')
      .replace(/[\[\]().,:：·\-_/]/g, '')
      .replace(/\s+/g, '')
      .toLowerCase();
  }

  function jaccardSimilarity(a, b) {
    const ta = new Set(coreTokens(a));
    const tb = new Set(coreTokens(b));
    if (!ta.size || !tb.size) return 0;
    let inter = 0;
    ta.forEach(function (t) { if (tb.has(t)) inter += 1; });
    const union = ta.size + tb.size - inter;
    return union > 0 ? inter / union : 0;
  }

  function strictDupTitleKey(title) {
    // Preserve years (2023년/2024년), phases (1차/2차/1단계), and action nouns (구축/고도화/유지보수/운영)
    return String(title || '')
      .replace(/^\s*(?:\d+[.\)]|[가-하]\.|[①-⑮]|[\-·•*])\s*/, '')
      .replace(/(?:19|20)\d{2}[.\-\/년]\s*\d{1,2}(?:[.\-\/월]\s*\d{1,2}일?)?\s*(?:~|∼|–|-|부터)\s*(?:(?:19|20)\d{2}[.\-\/년]\s*\d{1,2}(?:[.\-\/월]\s*\d{1,2}일?)?|현재)/g, '')
      .replace(/[\[\]().,:：·\-_/]/g, '')
      .replace(/\s+/g, '')
      .toLowerCase();
  }

  function parsePeriodSpan(periodStr) {
    if (!periodStr) return null;
    const m = String(periodStr).match(/((?:19|20)\d{2}\s*[.\-\/년]\s*\d{1,2}(?:\s*[.\-\/월]\s*\d{1,2}\s*일?|\s*월?)?)\s*(?:~|∼|–|부터|\s-\s)\s*((?:19|20)\d{2}\s*[.\-\/년]\s*\d{1,2}(?:\s*[.\-\/월]\s*\d{1,2}\s*일?|\s*월?)?|현재|재직중|진행중)/);
    if (!m) return null;
    const s = parseStartOrEndYM(m[1], false);
    const e = parseStartOrEndYM(m[2], true);
    if (!s || !s.valid || !e || !e.valid || s.idx > e.idx) return null;
    return { sIdx: s.idx, eIdx: e.idx };
  }

  function extractPersonProjectsAndDuplicates(personBlock) {
    const lines = String(personBlock || '').split('\n');
    const projects = [];
    const projKeywordRe = /(?:용역|사업|구축|고도화|개발|유지보수|유지관리|운영|시스템|플랫폼|포털|개편|컨설팅|설계|고도화)/;
    const periodRe = /((?:19|20)\d{2}\s*[.\-\/년]\s*\d{1,2}(?:\s*[.\-\/월]\s*\d{1,2}\s*일?)?\s*(?:~|∼|–|부터|\s-\s)\s*(?:(?:19|20)\d{2}\s*[.\-\/년]\s*\d{1,2}(?:\s*[.\-\/월]\s*\d{1,2}\s*일?)?|현재|재직중|진행중))/;
    const skipLineRe = /^(?:성\s*명|이\s*름|소\s*속|직\s*위|직\s*책|기술\s*등급|자\s*격\s*증|학\s*력|재직증명서|경력증명서|4대보험|개인별\s*이력|참여인력\s*이력|\[?\s*별지|목\s*차|※)/;

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i].trim();
      if (!line || line.length < 5 || skipLineRe.test(line)) continue;
      if (/(?:증명서|확인서|가입자명부|자격증)\s*(?:첨부|사본|확인)?\s*$/.test(line) && !periodRe.test(line)) continue;

      const pMatch = line.match(periodRe);
      if (!pMatch && !projKeywordRe.test(line)) continue;
      // Ignore pure summary header lines like "PM 홍길동 부장 (특급기술자, 경력 14년)"
      if (/(?:특급|고급|중급|초급)기술자/.test(line) && !pMatch && !/(?:구축|개발|유지보수|포털|플랫폼|시스템)/.test(line)) continue;

      const parts = line.split(/\s*\|\s*/).map(function (s) { return s.trim(); }).filter(Boolean);
      let title = parts[0] || line;
      let period = pMatch ? pMatch[1].trim() : '';
      let client = '';

      if (parts.length >= 2) {
        // Identify which column is title, period, client
        title = parts.find(function (p) { return projKeywordRe.test(p) && !periodRe.test(p); }) || parts[0];
        const clientCand = parts.find(function (p) {
          return p !== title && !periodRe.test(p) && /(?:원|청|부|시|구|군|공사|공단|대학교|은행|재단|협회|센터|연구소|진흥원|한국|국립|서울|경기|부산)$/.test(p);
        });
        if (clientCand) client = clientCand;
      } else {
        title = line.replace(periodRe, '').replace(/\([^)]*(?:억|만|%|담당|PM|PL)[^)]*\)/g, '').trim();
      }
      title = title.replace(/^\s*(?:\d+[.\)]|[가-하]\.|[①-⑮]|[\-·•*])\s*/, '').replace(/[|:：,\-]+$/g, '').trim();
      if (title.length < 4 || /^(?:유사\s*사업|수행\s*실적|참여\s*용역|담당\s*업무|주요\s*경력)/.test(title)) continue;
      // Filter out project-name header lines referencing the bid itself
      if (/정량\s*(?:적\s*)?제안서/.test(title)) continue;

      projects.push({ title: title.slice(0, 60), period, client, rawLine: line });
    }

    // Strict duplicate detection: exact normalized title match AND non-disjoint periods
    const clusters = [];
    for (let i = 0; i < projects.length; i += 1) {
      const p = projects[i];
      const norm = strictDupTitleKey(p.title);
      if (norm.length < 4) continue;
      const span = parsePeriodSpan(p.period);
      let matched = null;
      for (let c = 0; c < clusters.length; c += 1) {
        if (clusters[c].norm !== norm) continue;
        // If both have valid disjoint periods, treat as separate annual/renewal contracts
        if (span && clusters[c].spans.length > 0) {
          const allDisjoint = clusters[c].spans.every(function (cs) {
            return span.eIdx < cs.sIdx || cs.eIdx < span.sIdx;
          });
          if (allDisjoint) continue;
        }
        matched = clusters[c];
        break;
      }
      if (matched) {
        matched.count += 1;
        if (span) matched.spans.push(span);
      } else {
        clusters.push({ title: p.title, norm, count: 1, spans: span ? [span] : [] });
      }
    }

    const duplicates = clusters
      .filter(function (c) { return c.count >= 2; })
      .map(function (c) { return { title: c.title, count: c.count }; });

    return { projects, duplicates };
  }

  function analyzeKeyPersonnelProjects(docs, people) {
    const bodyTexts = (docs || []).map(function (d) {
      return { doc: d, body: stripTocBlock(d.text || '') };
    });
    const entries = [];
    const seenMap = new Map();
    const matchedPages = [];
    const seenMatchedPage = new Set();

    function pushKeyProj(personName, proj, isFinalCompleted) {
      const cleanTitle = String(proj.title || '')
        .replace(/\(\s*(?:최\s*종\s*완\s*료|진\s*행\s*중|완\s*료\s*예\s*정|완\s*료)\s*\)/g, '')
        .replace(/최\s*종\s*완\s*료/g, '')
        .trim();
      const norm = normalizeProjectTitleKey(cleanTitle);
      if (norm.length < 4) return;
      const key = `${personName || '미지정'}|${norm}`;
      if (seenMap.has(key)) {
        if (isFinalCompleted) seenMap.get(key).isFinalCompleted = true;
        return;
      }
      if (entries.length >= 10) return;
      const rec = {
        personName: personName || '핵심인력(PM)',
        projectName: cleanTitle || proj.title,
        period: proj.period || '',
        client: proj.client || '',
        isFinalCompleted: !!isFinalCompleted
      };
      seenMap.set(key, rec);
      entries.push(rec);
    }

    const kpDedicatedHeadingRe = /(?:(?:핵\s*심\s*(?:투\s*입|참\s*여)?\s*인\s*력|주\s*요\s*(?:투\s*입|참\s*여)\s*인\s*력|사\s*업\s*책\s*임\s*자|핵\s*심\s*인\s*력|\(\s*PM\s*\))[^\n]{0,30}(?:유\s*사\s*(?:사\s*업|용\s*역)|수\s*행\s*실\s*적)|(?:^|\n)\s*(?:\d+[.\)]|[가-하]\.|[■□●○▪▫\-·*])?\s*PM\s*(?:유\s*사\s*(?:사\s*업|용\s*역)|수\s*행\s*실\s*적))/i;
    const isResumePageRe = /(?:참\s*여\s*인\s*력\s*이\s*력|개\s*인\s*별\s*이\s*력|기\s*술\s*자\s*이\s*력|이\s*력\s*사\s*항)/;
    const hasResumeBioFieldsRe = /(?:생\s*년\s*월\s*일|최\s*종\s*학\s*력|학\s*교\s*명|본\s*사\s*업\s*참\s*여\s*임\s*무)/;
    const isCertPageRe = /^\s*(?:\[?\s*별지[^\n]*\n)?[^\n]{0,40}(?:용\s*역\s*이\s*행\s*실\s*적\s*증\s*명\s*서|실\s*적\s*증\s*명\s*서|경\s*력\s*증\s*명\s*서|재\s*직\s*증\s*명\s*서|4\s*대\s*(?:사회\s*)?보험|졸\s*업\s*증\s*명\s*서|신\s*용\s*평\s*가\s*등\s*급\s*확\s*인\s*서)/;
    const kpSliceStopRe = /\n\s*(?:\[\d+쪽|참\s*여\s*인\s*력\s*이\s*력|개\s*인\s*별\s*이\s*력|이\s*력\s*사\s*항|경\s*력\s*사\s*항|용\s*역\s*이\s*행\s*실\s*적\s*증\s*명\s*서|실\s*적\s*증\s*명\s*서|경\s*영\s*상\s*태|경\s*영\s*실\s*태|신용평가등급확인서|행정처분확인서|\[?\s*별지\s*제?\s*(?:[4-9]|\d{2})\s*호)/;

    function parseKpLines(kpLines) {
      for (let i = 1; i < kpLines.length; i += 1) {
        if (entries.length >= 10) break;
        const ln = kpLines[i].trim();
        if (!ln) continue;
        // Support 2-line wrapped PDF table rows (date range or status tag on next line)
        let rowText = ln;
        if (i + 1 < kpLines.length) {
          const nxt = kpLines[i + 1].trim();
          const hasDateOrTag = /(?:19|20)\d{2}[.\-\/년]\s*\d{1,2}\s*(?:~|∼|–|-|부터)/.test(nxt) || /(?:최\s*종\s*완\s*료|진\s*행\s*중|완\s*료\s*예\s*정)/.test(nxt);
          const hasNewProj = /(?:용역|사업|구축|개발|유지보수|고도화|플랫폼|포털|시스템)/.test(nxt);
          if (nxt && hasDateOrTag && !hasNewProj) {
            rowText = `${ln} | ${nxt}`;
            i += 1;
          }
        }
        const isFinalCompleted = /최\s*종\s*완\s*료/.test(rowText);
        const hitPerson = (people || []).find(function (p) { return rowText.indexOf(p.name) >= 0; });
        const extracted = extractPersonProjectsAndDuplicates(rowText);
        extracted.projects.forEach(function (pr) {
          pushKeyProj(hitPerson ? hitPerson.name : '핵심인력(PM)', pr, isFinalCompleted);
        });
      }
    }

    (docs || []).forEach(function (doc) {
      const hasMultiPages = Array.isArray(doc.pages) && doc.pages.length > 1;
      if (hasMultiPages) {
        const docPages = getDocPagesNormalized(doc);
        docPages.forEach(function (pg) {
          if (entries.length >= 10 || !pg.text) return;
          if (isCertPageRe.test(pg.text.slice(0, 200))) return;
          const head350 = pg.text.slice(0, 350);
          const first8Lines = pg.text.split('\n').map(function (l) { return l.trim(); }).filter(Boolean).slice(0, 8).join('\n');
          const hasHeading = kpDedicatedHeadingRe.test(head350) || kpDedicatedHeadingRe.test(first8Lines);
          if (!hasHeading) return;
          // Exclude resume pages strictly
          if (isResumePageRe.test(pg.text.slice(0, 250))) return;
          if (hasResumeBioFieldsRe.test(pg.text.slice(0, 450)) && !kpDedicatedHeadingRe.test(pg.text.slice(0, 180))) return;

          const hm = pg.text.match(kpDedicatedHeadingRe);
          let kpSlice = pg.text.slice(hm ? hm.index : 0, (hm ? hm.index : 0) + 2500);
          const stopM = kpSlice.slice(30).match(kpSliceStopRe);
          if (stopM) kpSlice = kpSlice.slice(0, 30 + stopM.index);

          if (!seenMatchedPage.has(pg.pageNumber)) {
            seenMatchedPage.add(pg.pageNumber);
            matchedPages.push(pg.pageNumber);
          }
          parseKpLines(kpSlice.split('\n'));
        });
      } else {
        // Single-page / virtual docs (HWP or test docs): strictly slice dedicated heading outside 이력사항
        const body = stripTocBlock(doc.text || '');
        const kpGlobalRe = new RegExp(kpDedicatedHeadingRe.source, 'gi');
        let kh;
        while ((kh = kpGlobalRe.exec(body)) !== null && entries.length < 10) {
          // Skip if heading sits inside an 이력사항 block
          const prevCtx = body.slice(Math.max(0, kh.index - 220), kh.index);
          if (isResumePageRe.test(prevCtx) && !/(?:총\s*괄\s*표|참\s*여\s*인\s*력\s*현\s*황|\[\d+쪽)/.test(prevCtx.slice(-120))) {
            continue;
          }
          let kpSlice = body.slice(kh.index, kh.index + 2500);
          const stopM = kpSlice.slice(30).match(kpSliceStopRe);
          if (stopM) kpSlice = kpSlice.slice(0, 30 + stopM.index);
          parseKpLines(kpSlice.split('\n'));
        }
      }
    });

    // If ANY project in the dedicated section carries (최종완료), ONLY require/verify those!
    const hasFinalCompletedFilter = entries.some(function (e) { return e.isFinalCompleted; });

    // Cross-check evidence attachment for required projects
    const evMarkers = ['용역이행실적증명서', '실적증명서', '이행실적증명서', '수행실적증명서', 'SW기술자 경력확인서', '소프트웨어기술자 경력확인서', '경력확인서', '경력증명서', '참여확인서', '이행확인서', '계약서'];
    const checkedEntries = entries.map(function (entry) {
      if (hasFinalCompletedFilter && !entry.isFinalCompleted) {
        return Object.assign({}, entry, {
          excluded: true,
          evidenceFound: false,
          evidenceType: '',
          evidenceDetail: '증빙 제외 (최종완료 아님)'
        });
      }

      const tokens = coreTokens(entry.projectName);
      const minNeeded = tokens.length <= 1 ? tokens.length : Math.max(2, Math.ceil(tokens.length * 0.5));
      let evidenceFound = false;
      let evidenceType = '';
      let evidenceDetail = '';

      // A. Filename check
      for (let i = 0; i < bodyTexts.length && !evidenceFound; i += 1) {
        const fn = bodyTexts[i].doc.fileName || '';
        const fnEv = evMarkers.find(function (em) { return fn.replace(/\s+/g, '').indexOf(em.replace(/\s+/g, '')) >= 0; });
        if (!fnEv) continue;
        const matchedToks = tokens.filter(function (t) { return fn.indexOf(t) >= 0; });
        if (tokens.length && matchedToks.length >= minNeeded) {
          evidenceFound = true;
          evidenceType = fnEv;
          evidenceDetail = `파일명 일치: ${fn}`;
        }
      }

      // B. Body check around evidence certificate markers (strictly forward)
      for (let i = 0; i < bodyTexts.length && !evidenceFound; i += 1) {
        const txt = bodyTexts[i].body;
        for (let emi = 0; emi < evMarkers.length && !evidenceFound; emi += 1) {
          const marker = evMarkers[emi];
          let pos = txt.indexOf(marker);
          while (pos >= 0 && !evidenceFound) {
            const winStart = pos;
            const winEnd = Math.min(txt.length, pos + 450);
            const win = txt.slice(winStart, winEnd);
            if (/유사사업\s*수행실적\s*(?:총괄|목록)/.test(win.slice(0, 80)) && marker === '실적증명서') {
              pos = txt.indexOf(marker, pos + marker.length);
              continue;
            }
            const matchedToks = tokens.filter(function (t) { return win.indexOf(t) >= 0; });
            if (tokens.length && matchedToks.length >= minNeeded) {
              evidenceFound = true;
              evidenceType = marker;
              evidenceDetail = `${bodyTexts[i].doc.fileName}: ${matchedToks.join(', ')} 확인`;
            }
            pos = txt.indexOf(marker, pos + marker.length);
          }
        }
      }

      return Object.assign({}, entry, { excluded: false, evidenceFound, evidenceType, evidenceDetail });
    });

    const requiredEntries = checkedEntries.filter(function (e) { return !e.excluded; });
    const verifiedCount = requiredEntries.filter(function (e) { return e.evidenceFound; }).length;
    return {
      entries: checkedEntries,
      matchedPages,
      totalCount: requiredEntries.length,
      allEntriesCount: checkedEntries.length,
      excludedCount: checkedEntries.length - requiredEntries.length,
      hasFinalCompletedFilter,
      verifiedCount,
      missingCount: requiredEntries.length - verifiedCount
    };
  }

  function collapseSpacedKoreanCell(cell) {
    let s = String(cell || '').trim();
    if (!s) return '';
    s = s.replace(/([가-힣A-Za-z0-9])\s*([\/·])\s*([가-힣A-Za-z0-9])/g, '$1$2$3');
    const parts = s.split(/\s+/);
    if (parts.length >= 2) {
      const shortCount = parts.filter(function (p) { return p.length === 1; }).length;
      if (shortCount / parts.length >= 0.5) {
        s = parts.join('');
      } else {
        s = s.replace(/([가-힣0-9])\s+(본부|부|팀|실|센터|파트|그룹|부문|단|반)(?=$|[\s\|\]\)\/,·\-:：>→])/g, '$1$2');
      }
    }
    return s;
  }

  function analyzePersonnelOrgChart(docs) {
    const allPages = [];
    (docs || []).forEach(function (d) {
      getDocPagesNormalized(d).forEach(function (pg) { allPages.push(pg); });
    });

    const orgPageRe = /(?:참\s*여\s*인\s*력\s*총\s*괄|투\s*입\s*인\s*력\s*총\s*괄|인\s*력\s*총\s*괄\s*표?|조\s*직\s*도|사\s*업\s*수\s*행\s*조\s*직|사\s*업\s*수\s*행\s*체\s*계|추\s*진\s*조\s*직|조\s*직\s*구\s*성|조\s*직\s*및\s*인\s*원|인\s*력\s*구\s*성|인\s*력\s*편\s*성|투\s*입\s*계\s*획|인\s*력\s*투\s*입\s*계\s*획)/;
    const matchedPages = allPages.filter(function (pg) {
      return pg.text && orgPageRe.test(pg.text);
    });

    const hasOrgPage = matchedPages.length > 0;
    const hasOrgImage = matchedPages.some(function (pg) { return pg.hasEmbeddedImage; });
    const ocrApplied = matchedPages.some(function (pg) { return pg.ocrApplied; });

    const teamStopWords = new Set([
      '1부', '2부', '3부', '각부', '일부', '첨부', '세부', '여부', '정부', '내부', '외부',
      '사실', '실적', '명부', '등기부', '현실', '부실', '성실', '확실', '충실', '분실',
      '유실', '실무', '실시', '실행', '과실', '손실', '실명', '실제', '실정', '전부',
      '부분', '부서', '부서명', '팀명', '본점', '제출부', '원본', '사본', '동부', '서부',
      '남부', '북부', '해당부', '납부', '배부', '교부', '지출부', '수행실적', '유사실적',
      '투입실적', '보유실적', '재직사실', '가입자명부', '총괄표', '조직도', '투입계획',
      '소속부서', '담당부서', '관련부서', '인력부', '결과', '성과', '효과', '통과', '초과',
      '경과', '학과', '과업', '과제', '해당과', '부과', '분과', '인력총괄표', '사업수행조직'
    ]);

    const teamNames = [];
    const seenTeams = new Set();
    const teamRe = /(?:^|[\s\|\[\(\,:：>→])([가-힣A-Za-z0-9\/·]{1,16}(?:본부|사업부|개발부|관리부|운영부|기획부|지원부|기술부|영업부|연구부|부문|그룹|팀|실|센터|파트|추진단|자문단|사업단|지원단|전담단|개발단|지원반|운영반|전담반|연구소|부|과)|PMO|TFT|QA\/QC|QA|QC)(?=$|[\s\|\]\),:：>→])/g;
    const pureSuffixRe = /^(?:본부|팀|실|센터|파트|그룹|부문|단|반)$/;

    matchedPages.forEach(function (pg) {
      const rawLines = pg.text.split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
      // Merge wrapped 2-line org box labels (e.g. "품질관리\n팀" or "...  PMO  품질관리\n팀" -> "품질관리팀")
      const mergedLines = [];
      for (let i = 0; i < rawLines.length; i += 1) {
        const cur = rawLines[i];
        const nxt = i + 1 < rawLines.length ? rawLines[i + 1] : '';
        if (nxt && pureSuffixRe.test(nxt)) {
          const curCells = cur.split(/(?:[ \t]{2,}|\t|\|)/);
          const lastCell = (curCells[curCells.length - 1] || '').trim();
          if (/^[가-힣A-Za-z0-9\/·\s]{2,14}$/.test(lastCell)) {
            curCells[curCells.length - 1] = collapseSpacedKoreanCell(lastCell) + nxt;
            mergedLines.push(curCells.join('  '));
            i += 1;
            continue;
          }
        }
        mergedLines.push(cur);
      }

      const cellStreamParts = [];
      mergedLines.forEach(function (line) {
        const cells = line.split(/(?:[ \t]{2,}|\t|\||,|;)/);
        cells.forEach(function (c) {
          const cleaned = collapseSpacedKoreanCell(c);
          if (cleaned) cellStreamParts.push(cleaned);
        });
      });
      const streamText = cellStreamParts.join('  ');

      let tm;
      teamRe.lastIndex = 0;
      while ((tm = teamRe.exec(streamText)) !== null) {
        const cand = tm[1].trim();
        if (!cand || seenTeams.has(cand) || teamStopWords.has(cand)) continue;
        if (/^\d+(?:부|팀|실|센터|파트|과)$/.test(cand)) continue;
        if (/^(?:PMO|TFT|QA\/QC|QA|QC)$/.test(cand)) {
          seenTeams.add(cand);
          teamNames.push(cand);
          continue;
        }
        if (cand.length < 2) continue;
        if (/[부실과]$/.test(cand) && cand.length < 3) continue;
        if (/(?:사실|실적|명부|등기부|일부|각부|첨부|세부|여부|정부|내부|외부|전부|현실|부실|실무|실시|실행|과실|손실|결과|성과|효과|통과|초과|경과|학과|과업|과제)$/.test(cand)) continue;
        if (/(?:부서명|팀명|수행부|담당부|제출부)$/.test(cand)) continue;
        seenTeams.add(cand);
        teamNames.push(cand);
      }
    });

    const combinedMatchedText = matchedPages.map(function (pg) { return pg.text; }).join('\n');
    const hasTextOrgStructure = /(?:PM|사업책임자|총괄책임자)/.test(combinedMatchedText) && /(?:본부|팀|실|센터|파트|그룹|부문|단|반|PMO|역할|담당)/.test(combinedMatchedText);

    return {
      hasOrgPage,
      matchedPages: matchedPages.map(function (pg) {
        return {
          fileName: pg.fileName,
          pageNumber: pg.pageNumber,
          hasEmbeddedImage: pg.hasEmbeddedImage,
          ocrApplied: pg.ocrApplied
        };
      }),
      hasOrgImage,
      ocrApplied,
      hasTextOrgStructure,
      teamNames: teamNames.slice(0, 20)
    };
  }

  function detectKoreanIdCard(docs, refDate) {
    const list = docs || [];
    const curRef = refDate || formatDateToday();
    // Valid YYMMDD + [1-4] + 6 digits (excluding 법인등록번호 context!)
    const unmaskedRrnRe = /(?:^|[^\d])(\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]))\s*-\s*([1-4]\d{6})(?!\d)/;
    const maskedRrnRe = /(?:^|[^\d])(\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]))\s*-\s*([1-4]?[\*•●xX#]{5,7})/;
    const licenseNoRe = /(?:^|[^\d])(?:\d{2}|서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주)\s*-\s*\d{2}\s*-\s*\d{6}\s*-\s*\d{2}(?!\d)/;
    const passportNoRe = /\b[MSRG]\d{3}[A-Z]\d{4}\b|\bM\d{8}\b/;

    function checkRrnMasking(text) {
      let rrnStatus = 'none';
      const maskedHit = text.match(maskedRrnRe);
      if (maskedHit) rrnStatus = 'masked';
      let idx = 0;
      const reGlobal = new RegExp(unmaskedRrnRe.source, 'g');
      let m;
      while ((m = reGlobal.exec(text)) !== null) {
        const ctx = text.slice(Math.max(0, m.index - 25), Math.min(text.length, m.index + 40));
        if (/법인\s*등록|사업자\s*등록/.test(ctx)) continue;
        rrnStatus = 'unmasked';
        break;
      }
      return rrnStatus;
    }

    function checkExpiry(text) {
      const m = text.match(/(?:기간\s*만료일|만료일|Date\s*of\s*expiry|갱신기간)[^\n\d]{0,30}(?:20\d{2}[.\-\/년]\s*\d{1,2}[.\-\/월]\s*\d{1,2}\s*일?\s*(?:~|∼|-)\s*)?(20\d{2}\s*[.\-\/년]\s*\d{1,2}\s*[.\-\/월]\s*\d{1,2}\s*일?)/i);
      if (!m) return null;
      const utils = getUtils();
      const dt = utils.parseKoreanDate(m[1]);
      if (dt && dt.timestamp < curRef.timestamp) return dt;
      return null;
    }

    for (let i = 0; i < list.length; i += 1) {
      const doc = list[i];
      const text = doc.text || '';
      const fname = doc.fileName || '';
      let idType = '';

      if (/주\s*민\s*등\s*[록륙독]\s*증/.test(text) || (checkRrnMasking(text) !== 'none' && /(?:특별시장|광역시장|자치시장|시장|구청장|군수)/.test(text))) {
        idType = '주민등록증';
      } else if (/(?:자\s*동\s*차\s*)?운\s*전\s*면\s*허/.test(text) || /DRIVER'?S?\s*LICENSE/i.test(text) || licenseNoRe.test(text) || (/(?:1\s*종\s*보\s*통|2\s*종\s*보\s*통|1\s*종\s*대\s*형|적\s*성\s*검\s*사|면\s*허\s*번\s*호|식\s*별\s*번\s*호)/.test(text) && /(?:경찰청장|도로교통공단)/.test(text))) {
        idType = '자동차운전면허증';
      } else if (/P<KOR/i.test(text) || (/(?:여\s*권|PASSPORT)/i.test(text) && /(?:대\s*한\s*민\s*국|REPUBLIC\s*OF\s*KOREA|외교부장관|\bKOR\b)/i.test(text)) || passportNoRe.test(text)) {
        idType = '대한민국 여권';
      } else if (/모\s*바\s*일\s*(?:신\s*분\s*증|운\s*전\s*면\s*허\s*증|주\s*민\s*등\s*록\s*증)/.test(text)) {
        idType = '모바일 신분증';
      } else if (/외\s*국\s*인\s*등\s*록\s*증/.test(text)) {
        idType = '외국인등록증';
      } else if (/공\s*무\s*원\s*증/.test(text)) {
        idType = '공무원증';
      } else if (/국\s*가\s*유\s*공\s*자\s*증|장\s*애\s*인\s*등\s*록\s*증/.test(text)) {
        idType = '국가유공자증/장애인등록증';
      } else if ((doc.pages || []).some(function (pg) { return pg.hasEmbeddedImage && /신\s*분\s*증/.test(pg.text || ''); })) {
        idType = '신분증 사본 (이미지 첨부 확인)';
      } else if (/(?:신분증|주민등록증|운전면허증|여권|면허증|idcard)/i.test(fname.replace(/\s+/g, ''))) {
        idType = '신분증 사본 (파일명 확인)';
      }

      if (idType) {
        const rrnStatus = checkRrnMasking(text);
        const expiredDate = checkExpiry(text);
        return {
          found: true,
          idType,
          rrnStatus,
          expiredDate,
          fileName: fname,
          evidence: `한국 표준 신분증(${idType}) 감지 — 파일: ${fname}`
        };
      }
    }
    return { found: false, idType: '', rrnStatus: 'none', expiredDate: null, fileName: '', evidence: '' };
  }

  function analyzePersonnelSection(docs, requiredEvidenceTypes) {
    const bodyTexts = (docs || []).map(function (d) {
      return { doc: d, body: stripTocBlock(d.text || '') };
    });
    const combinedBody = bodyTexts.map(function (x) { return x.body; }).join('\n\n');

    // Focus area for participant table / resumes (whitespace-tolerant, trimmed before evidence pages!)
    const pIdx = combinedBody.search(/(?:참\s*여\s*인\s*력\s*(?:총\s*괄|현\s*황|편\s*성|구\s*성)|투\s*입\s*인\s*력\s*(?:총\s*괄|현\s*황)|인\s*력\s*총\s*괄|조\s*직\s*도|투\s*입\s*계\s*획|참\s*여\s*인\s*력|이\s*력\s*사\s*항)/);
    let pSlice = pIdx >= 0 ? combinedBody.slice(pIdx, pIdx + 8500) : combinedBody;
    const evCutMatch = pSlice.slice(120).match(/\n\s*(?:재\s*직\s*증\s*명\s*서|4\s*대\s*(?:사회\s*)?보험|사\s*업\s*장\s*가\s*입\s*자\s*명\s*부|경\s*력\s*증\s*명\s*서|자\s*격\s*증\s*사\s*본|졸\s*업\s*증\s*명\s*서|학\s*력\s*증\s*명\s*서|학\s*위\s*수\s*여\s*증\s*명\s*서|신용평가등급확인서|용역이행실적증명서|실적증명서)/);
    if (evCutMatch) pSlice = pSlice.slice(0, 120 + evCutMatch.index);

    // 1. Extract participant names across ALL normalized pages (not limited to first 8,500 chars)
    const peopleMap = new Map();
    function addPerson(name, roleHint, opts) {
      if (!isLikelyKoreanName(name, opts)) return;
      if (!peopleMap.has(name)) {
        peopleMap.set(name, { name, roleHint: roleHint || '' });
      } else if (roleHint && !peopleMap.get(name).roleHint) {
        peopleMap.get(name).roleHint = roleHint;
      }
    }

    // Collapse spaced 3-char Korean names ("홍 길 동" -> "홍길동") for table parsing
    const pSliceNorm = pSlice.replace(/([가-힣])[ \t]([가-힣])[ \t]([가-힣])(?=[ \t\|\n]|$)/g, '$1$2$3');

    // Track per-person career stated in summary table ("총괄표 기재 경력")
    const summaryCareerMap = {};
    function recordSummaryCareer(name, line) {
      if (!name || !line) return;
      const cm = line.match(/(\d{1,2})\s*년(?:\s*(\d{1,2})\s*개월)?/);
      if (cm) {
        const y = parseInt(cm[1], 10);
        const mo = cm[2] ? parseInt(cm[2], 10) : 0;
        if (y >= 1 && y <= 45) {
          summaryCareerMap[name] = {
            months: y * 12 + mo,
            text: mo > 0 ? `${y}년 ${mo}개월` : `${y}년`
          };
        }
      }
    }

    const skipNameCertPageRe = /^\s*(?:\[?\s*별지[^\n]*\n)?[^\n]{0,40}(?:신용평가등급확인서|용역이행실적증명서|실적증명서|행정처분확인서)/;
    const allPagesForNames = [];
    (docs || []).forEach(function (d) {
      getDocPagesNormalized(d).forEach(function (pg) { allPagesForNames.push(pg); });
    });

    // Priority 1 (Authoritative): explicit 성명/이름 labels, wrapped cells, & table column mapping
    const nameInlineLabelRe = /(?:성\s*명|이\s*름)\s*[:：\|\t]?\s*([가-힣]{2,4})(?=\s|$|[,/\|(]|부장|차장|과장|대리|사원|이사|팀장|수석|책임|선임|주임)/g;
    const nameOnlyHeaderRe = /^\s*(?:성\s*명|이\s*름)\s*[:：\|]?\s*$/;
    let m;

    allPagesForNames.forEach(function (pg) {
      if (!pg.text || skipNameCertPageRe.test(pg.text.slice(0, 200))) return;
      const pageNorm = pg.text.replace(/([가-힣])[ \t]([가-힣])[ \t]([가-힣])(?=[ \t\|\n]|$)/g, '$1$2$3');

      // 1A. Inline "성명: 홍길동"
      nameInlineLabelRe.lastIndex = 0;
      while ((m = nameInlineLabelRe.exec(pageNorm)) !== null) {
        addPerson(m[1], '', { fromLabel: true });
      }

      // 1B. Wrapped next-line "성명\n박민수"
      const pgLines = pageNorm.split('\n');
      for (let li = 0; li < pgLines.length - 1; li += 1) {
        if (nameOnlyHeaderRe.test(pgLines[li])) {
          for (let k = li + 1; k <= Math.min(li + 2, pgLines.length - 1); k += 1) {
            const nxt = pgLines[k].trim();
            if (!nxt) continue;
            const tokM = nxt.match(/^([가-힣]{2,4})(?:\s|$)/);
            if (tokM) addPerson(tokM[1], '', { fromLabel: true });
            break;
          }
        }
      }

      // 1C. Table header column mapping (line has column "성명" or "이름")
      for (let li = 0; li < pgLines.length - 1; li += 1) {
        const line = pgLines[li].trim();
        if (!line) continue;
        const sepRe = line.indexOf('|') >= 0 ? /\s*\|\s*/ : (line.indexOf('\t') >= 0 ? /\t+/ : /[ ]{2,}/);
        const headers = line.split(sepRe).map(function (c) { return c.trim(); });
        if (headers.length < 2) continue;
        const nameColIdx = headers.findIndex(function (h) { return /^(?:성\s*명|이\s*름)$/.test(h); });
        if (nameColIdx < 0) continue;
        for (let r = li + 1; r < pgLines.length; r += 1) {
          const rowLine = pgLines[r].trim();
          if (!rowLine) break;
          if (/^(?:\[?\s*별지|※|참여인력\s*이력|핵심투입인력|신용평가|실적증명서|경영상태)/.test(rowLine)) break;
          const cols = rowLine.split(sepRe).map(function (c) { return c.trim(); });
          if (cols.length <= nameColIdx) continue;
          const rawCell = cols[nameColIdx].replace(/\s+(?:부장|차장|과장|대리|사원|주임|이사|상무|전무|대표이사|수석|책임|선임|연구원|특급|고급|중급|초급).*$/, '').trim();
          const roleHint = (cols.find(function (c) { return /^(?:PM|사업책임자|PL|개발팀장|분석팀장|설계팀장|팀장)$/i.test(c); }) || '');
          if (/^[가-힣]{2,4}$/.test(rawCell)) {
            addPerson(rawCell, roleHint, { fromLabel: true });
            if (/(?:특급|고급|중급|초급|\d{1,3}\s*%)/.test(rowLine)) recordSummaryCareer(rawCell, rowLine);
          }
        }
      }
    });

    // Priority 2 (Safe 총괄표 / role extraction — NEVER grab column 1 randomly)
    const roleNameRe = /(?:PM|사업책임자|PL|개발팀장|분석팀장|설계팀장|팀장)\s*(?:\([^)]{0,10}\))?\s*[:：\|]?\s*([가-힣]{2,4})(?=\s|$|[,/\|(]|부장|차장|과장|대리|사원|이사|특급|고급|중급|초급|\d{2,4}[.\-])/g;
    while ((m = roleNameRe.exec(pSliceNorm)) !== null) {
      const prefix = m[0].split(/[:：\|\s]/)[0];
      addPerson(m[1], prefix);
      const lnStart = pSliceNorm.lastIndexOf('\n', m.index) + 1;
      const lnEnd = pSliceNorm.indexOf('\n', m.index);
      const rowLn = pSliceNorm.slice(lnStart, lnEnd >= 0 ? lnEnd : pSliceNorm.length);
      if (/(?:특급|고급|중급|초급|\d{1,3}\s*%)/.test(rowLn)) recordSummaryCareer(m[1], rowLn);
    }

    // Name-immediately-before-rank/grade matcher (e.g. "| 사업관리 | 홍길동 부장 | 특급기술자 |")
    const nameBeforeRankRe = /(?:^|[\s\|])([가-힣]{3,4})\s+(?:부장|차장|과장|대리|사원|주임|이사|상무|전무|대표이사|수석|책임|선임|연구원|특급기술자|고급기술자|중급기술자|초급기술자)(?=\s|$|[,/\|(])/g;
    while ((m = nameBeforeRankRe.exec(pSliceNorm)) !== null) {
      addPerson(m[1], '');
      const lnStart = pSliceNorm.lastIndexOf('\n', m.index) + 1;
      const lnEnd = pSliceNorm.indexOf('\n', m.index);
      const rowLn = pSliceNorm.slice(lnStart, lnEnd >= 0 ? lnEnd : pSliceNorm.length);
      if (/(?:특급|고급|중급|초급|\d{1,3}\s*%)/.test(rowLn)) recordSummaryCareer(m[1], rowLn);
    }
    const people = Array.from(peopleMap.values()).slice(0, 25);

    // 2. Content completeness checks (whitespace-tolerant!)
    const placeholderMatches = [];
    const phRe = /(작성\s*요망|기재\s*요망|미\s*정|TBD|OOO|○○○|00년|공\s*란|\(기재\)|\(입력\))/gi;
    while ((m = phRe.exec(pSliceNorm)) !== null) {
      const val = m[1].replace(/\s+/g, '');
      if (placeholderMatches.indexOf(val) < 0) placeholderMatches.push(val);
    }

    const contentChecks = [
      { key: 'summaryTable', label: '총괄표', ok: /(?:참\s*여\s*인\s*력\s*총\s*괄|투\s*입\s*인\s*력\s*총\s*괄|참\s*여\s*기\s*술\s*자\s*총\s*괄|인\s*력\s*총\s*괄\s*표|투\s*입\s*인\s*력\s*현\s*황|참\s*여\s*인\s*력\s*현\s*황|인\s*력\s*투\s*입\s*계\s*획|사\s*업\s*수\s*행\s*조\s*직|조\s*직\s*도|투\s*입\s*계\s*획|총\s*괄\s*표)/.test(combinedBody) },
      { key: 'resume', label: '이력사항', ok: /(?:이\s*력\s*사\s*항|개\s*인\s*별\s*이\s*력|참\s*여\s*인\s*력\s*이\s*력|경\s*력\s*사\s*항|기\s*술\s*자\s*이\s*력)/.test(combinedBody) },
      { key: 'pmRole', label: 'PM/담당역할', ok: /(?:PM|사\s*업\s*책\s*임\s*자|프로젝트\s*매니저|담\s*당\s*업\s*무|수\s*행\s*역\s*할|투\s*입\s*분\s*야)/.test(pSliceNorm) },
      { key: 'gradeExp', label: '기술등급/경력', ok: /(?:특\s*급|고\s*급|중\s*급|초\s*급)/.test(pSliceNorm) || /경\s*력\s*[:：]?\s*\d{1,2}\s*년/.test(pSliceNorm) },
      { key: 'allocation', label: '참여율/투입기간', ok: /(?:참\s*여\s*율|투\s*입\s*률|\d{1,3}\s*%|투\s*입\s*기\s*간|\d{1,2}\s*개월|\d+(?:\.\d+)?\s*M\/?M)/i.test(pSliceNorm) }
    ];

    // Collect per-page texts for bundle detection (재직증명서 + 4대보험 가입자명부) & graduation certs
    const allPages = [];
    (docs || []).forEach(function (d) {
      getDocPagesNormalized(d).forEach(function (pg) { allPages.push(pg); });
    });
    const employmentRe = /재\s*직\s*증\s*명\s*서/;
    const insuranceRe = /(?:4\s*대\s*(?:사회\s*)?보험|건강보험\s*자격득실|국민연금|가입내역서|가입증명서|사업장\s*가입자\s*명부)/;
    const employmentPages = allPages.filter(function (pg) { return employmentRe.test(pg.text); });
    const insurancePages = allPages.filter(function (pg) { return insuranceRe.test(pg.text); });
    const isEmploymentBundled = employmentPages.length > 0 && insurancePages.length > 0 && employmentPages.some(function (ep) {
      return insurancePages.some(function (ip) {
        return ep.fileName === ip.fileName && Math.abs(ep.pageNumber - ip.pageNumber) <= 3;
      });
    });
    const empBundleText = employmentPages.map(function (pg) { return pg.text; }).join('\n');
    const insBundleText = insurancePages.map(function (pg) { return pg.text; }).join('\n');
    const anyPersonNamedInEmpPages = people.some(function (p) { return empBundleText.indexOf(p.name) >= 0; });

    // 3. Evidence attachment checks (TOC stripped + whitespace-tolerant!)
    const evTypes = (requiredEvidenceTypes && requiredEvidenceTypes.length)
      ? requiredEvidenceTypes
      : [
          { key: 'employment', label: '재직증명서', kw: ['재직증명서'], required: true },
          { key: 'insurance', label: '4대보험가입증명서', kw: ['4대보험', '4대사회보험', '건강보험자격득실', '국민연금', '가입내역서', '가입증명서', '사업장가입자명부'], required: true },
          { key: 'career', label: '경력증명서', kw: ['경력증명서', '소프트웨어기술자 경력', 'SW기술자 경력', '경력확인서'], required: true },
          { key: 'license', label: '자격증 사본', kw: ['자격증', '기술사', '정보처리기사', '감리사'], required: true },
          { key: 'education', label: '학력증명서', kw: EDUCATION_KEYWORDS.slice(), required: false }
        ];

    const utilsRef = getUtils();
    const evidenceSummary = evTypes.map(function (ev) {
      const matchedFiles = [];
      let occurrenceCount = 0;
      const isCollective = ev.key === 'insurance';
      const isBundledWithInsurance = ev.key === 'employment' && isEmploymentBundled;

      for (let i = 0; i < bodyTexts.length; i += 1) {
        const { doc, body } = bodyTexts[i];
        const fname = (doc.fileName || '').toLowerCase();
        const fileHit = ev.kw.some(function (k) {
          const kn = k.toLowerCase().replace(/\s+/g, '');
          return kn.length >= 2 && fname.replace(/\s+/g, '').indexOf(kn) >= 0;
        });

        let localHits = 0;
        const seenPositions = [];
        for (let k = 0; k < ev.kw.length; k += 1) {
          const term = ev.kw[k];
          const flexRe = (utilsRef && typeof utilsRef.toFlexKoreanRegex === 'function')
            ? new RegExp(utilsRef.toFlexKoreanRegex(term).source, 'gi')
            : new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
          let fm;
          while ((fm = flexRe.exec(body)) !== null) {
            const pos = fm.index;
            if (!seenPositions.some(function (p) { return Math.abs(p - pos) < 120; })) {
              seenPositions.push(pos);
              localHits += 1;
            }
          }
        }

        // Extra graduation certificate combo detection per page
        if (ev.key === 'education' && localHits === 0) {
          const docPages = getDocPagesNormalized(doc);
          docPages.forEach(function (pg) {
            if (hasEducationEvidenceText(pg.text)) localHits += 1;
          });
        }

        if (fileHit || localHits > 0) {
          matchedFiles.push(doc.fileName);
          occurrenceCount += Math.max(fileHit ? 1 : 0, localHits);
        }
      }

      const attached = occurrenceCount > 0;
      let status = attached ? 'ok' : (ev.required ? 'missing' : 'optional');
      if (attached && !isCollective && !isBundledWithInsurance && people.length >= 2 && occurrenceCount < people.length) {
        status = 'partial';
      }

      return {
        key: ev.key,
        label: ev.label,
        kw: ev.kw,
        required: !!ev.required,
        attached,
        isCollective,
        isBundledWithInsurance,
        occurrenceCount,
        matchedFiles,
        status
      };
    });

    // 4. Per-person resume block, missing fields, career period check, duplicate project check & proximity evidence matrix
    const resumeBlocks = extractPersonResumeBlocks(combinedBody, people);

    const perPersonMatrix = people.map(function (person) {
      const evidences = {};
      evidenceSummary.forEach(function (ev) {
        let hasForPerson = bodyTexts.some(function (bt) {
          const fn = (bt.doc.fileName || '');
          if (fn.indexOf(person.name) < 0) return false;
          return ev.kw.some(function (k) { return fn.replace(/\s+/g, '').indexOf(k.replace(/\s+/g, '')) >= 0; });
        });

        // For employment bundle (재직증명서 + 4대보험 가입자명부), check across bundle pages & insurance roster!
        if (!hasForPerson && ev.key === 'employment') {
          if (empBundleText.indexOf(person.name) >= 0) {
            hasForPerson = true;
          } else if (ev.isBundledWithInsurance && (insBundleText.indexOf(person.name) >= 0 || !anyPersonNamedInEmpPages)) {
            hasForPerson = true;
          }
        }

        if (!hasForPerson) {
          for (let bi = 0; bi < bodyTexts.length && !hasForPerson; bi += 1) {
            const txt = bodyTexts[bi].body;
            let nPos = txt.indexOf(person.name);
            while (nPos >= 0 && !hasForPerson) {
              const nearStart = Math.max(0, nPos - 180);
              const nearEnd = Math.min(txt.length, nPos + 350);
              const nearSlice = txt.slice(nearStart, nearEnd);
              const kwHit = ev.kw.find(function (k) {
                if (nearSlice.toLowerCase().indexOf(k.toLowerCase()) >= 0) return true;
                if (utilsRef && typeof utilsRef.toFlexKoreanRegex === 'function') {
                  const rx = utilsRef.toFlexKoreanRegex(k);
                  return !!(rx && rx.test(nearSlice));
                }
                return false;
              });
              if (kwHit) {
                let kwLocalIdx = nearSlice.toLowerCase().indexOf(kwHit.toLowerCase());
                if (kwLocalIdx < 0 && utilsRef && typeof utilsRef.toFlexKoreanRegex === 'function') {
                  const rxm = nearSlice.match(utilsRef.toFlexKoreanRegex(kwHit));
                  kwLocalIdx = rxm ? rxm.index : 0;
                }
                const myLocalIdx = nPos - nearStart;
                const between = myLocalIdx <= kwLocalIdx
                  ? nearSlice.slice(myLocalIdx + person.name.length, kwLocalIdx)
                  : nearSlice.slice(kwLocalIdx + kwHit.length, myLocalIdx);
                const otherPersonBetween = people.some(function (op) {
                  return op.name !== person.name && between.indexOf(op.name) >= 0;
                });
                if (!otherPersonBetween) hasForPerson = true;
              }
              nPos = txt.indexOf(person.name, nPos + person.name.length);
            }
          }
        }
        if (!hasForPerson && ev.isCollective && ev.attached) {
          hasForPerson = true;
        }
        evidences[ev.key] = hasForPerson;
      });

      const pBlock = resumeBlocks[person.name] || '';
      const careerCheck = validatePersonCareerPeriods(pBlock);
      const projInfo = extractPersonProjectsAndDuplicates(pBlock);

      // Cross-section career consistency check: 총괄표 기재 경력 vs 이력사항 상단 기재 경력
      const sumC = summaryCareerMap[person.name] || null;
      const resC = careerCheck.topStatedMonths != null
        ? { months: careerCheck.topStatedMonths, text: careerCheck.statedYears }
        : null;
      if (sumC && resC && Math.abs(sumC.months - resC.months) >= 1) {
        careerCheck.status = 'fail';
        careerCheck.issues.unshift(`경력기간 상이: 총괄표(${sumC.text}) ≠ 이력사항(${resC.text})`);
        careerCheck.summary = careerCheck.issues[0];
      }

      // Per-person content & evidence shortcomings (기술등급/경력/참여율은 이력사항 블록에서만 검사!)
      const missingFields = [];
      if (!/(?:특급|고급|중급|초급)/.test(pBlock) && !/경\s*력(?:\s*기\s*간)?\s*[:：]?\s*\d{1,3}\s*(?:년|개월)/.test(pBlock)) {
        missingFields.push('기술등급/경력 미기재');
      }
      if (!/(?:참여율|투입률|\d{1,3}\s*%|투입\s*기간|\d{1,2}\s*개월|\d+(?:\.\d+)?\s*M\/?M)/i.test(pBlock) && !new RegExp(person.name + '[^\\n]{0,60}\\d{1,3}\\s*%').test(pSlice)) {
        missingFields.push('참여율/투입기간 미기재');
      }
      if (/(?:미\s*정|작성\s*요망|TBD|OOO|공\s*란)/i.test(pBlock)) {
        missingFields.push('미정/공란 표기 존재');
      }

      const missingEvidences = evidenceSummary
        .filter(function (ev) { return ev.required && !evidences[ev.key]; })
        .map(function (ev) { return ev.label; });

      const shortcomings = [];
      missingEvidences.forEach(function (lbl) { shortcomings.push(`${lbl} 미확인`); });
      missingFields.forEach(function (mf) { shortcomings.push(mf); });
      if (careerCheck.status === 'fail') shortcomings.push(careerCheck.issues[0]);
      else if (careerCheck.status === 'warn' && careerCheck.issues.length) shortcomings.push(careerCheck.issues[0]);
      projInfo.duplicates.forEach(function (dup) {
        shortcomings.push(`중복 용역: ${dup.title} (${dup.count}회)`);
      });

      return {
        name: person.name,
        roleHint: person.roleHint,
        evidences,
        missingFields,
        missingEvidences,
        shortcomings,
        careerCheck,
        projects: projInfo.projects,
        duplicateProjects: projInfo.duplicates
      };
    });

    // Refine partial status using perPersonMatrix coverage when people are detected
    if (people.length >= 2) {
      evidenceSummary.forEach(function (ev) {
        if (!ev.attached || ev.isCollective) return;
        const coveredCount = perPersonMatrix.filter(function (pm) { return pm.evidences[ev.key]; }).length;
        ev.coveredCount = coveredCount;
        ev.peopleCount = people.length;
        if (coveredCount === people.length) {
          ev.status = 'ok';
        } else if (ev.isBundledWithInsurance && !anyPersonNamedInEmpPages) {
          ev.status = 'ok';
        } else if (ev.occurrenceCount < people.length || (coveredCount > 0 && coveredCount < people.length)) {
          ev.status = 'partial';
        }
      });
    }

    return {
      people,
      contentChecks,
      blankPlaceholders: placeholderMatches,
      evidenceSummary,
      perPersonMatrix
    };
  }

  function subtractYears(dateObj, years) {
    const targetYear = dateObj.year - years;
    const targetMonth = dateObj.month;
    const maxDay = new Date(targetYear, targetMonth, 0).getDate();
    const safeDay = Math.min(dateObj.day, maxDay);
    const dt = new Date(targetYear, targetMonth - 1, safeDay);
    const pad = function (n) { return String(n).padStart(2, '0'); };
    return {
      year: targetYear,
      month: targetMonth,
      day: safeDay,
      iso: `${targetYear}-${pad(targetMonth)}-${pad(safeDay)}`,
      timestamp: dt.getTime()
    };
  }

  function parseFlexibleEndDate(raw, utils) {
    const full = utils.parseKoreanDate(raw);
    if (full) return full;
    if (typeof utils.parseKoreanYearMonthEnd === 'function') {
      return utils.parseKoreanYearMonthEnd(raw);
    }
    return null;
  }

  function extractPerformanceEndDates(perfSlice, utils) {
    const entries = [];
    const seen = new Set();
    const lines = String(perfSlice || '').split('\n');
    const dateToken = '20\\d{2}\\s*[.\\-\\/년]\\s*\\d{1,2}(?:\\s*[.\\-\\/월]\\s*\\d{1,2}\\s*일?|\\s*월?)';
    const rangeRe = new RegExp('(' + dateToken + ')\\s*(?:~|∼|–|-|부터)\\s*(' + dateToken + ')', 'g');
    const explicitEndRe = new RegExp('(?:종료일|완료일|준공일|이행완료일|납품일|사업종료)\\s*[:：]?\\s*(' + dateToken + ')', 'g');
    const singleFullRe = /20\d{2}\s*[.\-\/년]\s*\d{1,2}\s*[.\-\/월]\s*\d{1,2}\s*일?/g;

    function pushEntry(dateObj, line) {
      if (!dateObj) return;
      const preview = line.trim().slice(0, 65);
      const key = `${dateObj.iso}|${preview}`;
      if (seen.has(key)) return;
      seen.add(key);
      entries.push({ dateObj, linePreview: preview });
    }

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i].trim();
      if (!line) continue;
      if (/^(?:발급일|발행일|작성일|공고일|유효기간|만료일|제출일)/.test(line)) continue;
      if (/(?:유효기간|만료일|발급일|발행일)\s*[:：]/.test(line)) continue;

      let matchedOnLine = false;

      // Priority 1: Date range "START ~ END" -> take ONLY the END date!
      rangeRe.lastIndex = 0;
      let rm;
      while ((rm = rangeRe.exec(line)) !== null) {
        const endDt = parseFlexibleEndDate(rm[2], utils);
        if (endDt) {
          pushEntry(endDt, line);
          matchedOnLine = true;
        }
      }
      if (matchedOnLine) continue;

      // Priority 2: Explicit completion/end date label
      explicitEndRe.lastIndex = 0;
      let em;
      while ((em = explicitEndRe.exec(line)) !== null) {
        const endDt = parseFlexibleEndDate(em[1], utils);
        if (endDt) {
          pushEntry(endDt, line);
          matchedOnLine = true;
        }
      }
      if (matchedOnLine) continue;

      // Priority 3: Single full date on a project line (ignore lines without project hints if it's purely a header)
      const fullMatches = line.match(singleFullRe);
      if (fullMatches && fullMatches.length && !/공고일|기준일|제출마감/.test(line)) {
        const lastDt = utils.parseKoreanDate(fullMatches[fullMatches.length - 1]);
        if (lastDt) pushEntry(lastDt, line);
      }
    }

    return entries;
  }

  function addMonths(dateObj, months) {
    const d = new Date(dateObj.year, dateObj.month - 1 - months, dateObj.day);
    const pad = function (n) { return String(n).padStart(2, '0'); };
    return {
      year: d.getFullYear(),
      month: d.getMonth() + 1,
      day: d.getDate(),
      iso: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
      timestamp: d.getTime()
    };
  }

  function formatDateToday() {
    const now = new Date();
    const pad = function (n) { return String(n).padStart(2, '0'); };
    return {
      year: now.getFullYear(),
      month: now.getMonth() + 1,
      day: now.getDate(),
      iso: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
      timestamp: new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
    };
  }

  function getScannedInfo(docs) {
    const scannedFiles = [];
    let totalScannedPages = 0;
    (docs || []).forEach(function (d) {
      if (d && d.hasScannedContent) {
        scannedFiles.push({ fileName: d.fileName, pages: d.scannedPages || [] });
        totalScannedPages += (d.scannedPages || []).length;
      }
    });
    return {
      hasScanned: scannedFiles.length > 0,
      scannedFiles,
      totalScannedPages
    };
  }

  function findPageMarkerBefore(text, idx) {
    if (!text || idx < 0) return '';
    const prefix = text.slice(0, idx);
    const matches = prefix.match(/\[(\d+)쪽(?:\s*·\s*OCR)?\]/g);
    return matches && matches.length ? matches[matches.length - 1] : '';
  }

  function matchAcrossDocs(docs, keywords, signatures) {
    const kws = (keywords || []).filter(Boolean);
    const sigs = (signatures || []).filter(Boolean);
    const utils = getUtils();

    // 1. Filename match (highest confidence)
    for (let i = 0; i < docs.length; i += 1) {
      const doc = docs[i];
      const fname = (doc.fileName || '').toLowerCase();
      for (let k = 0; k < kws.length; k += 1) {
        const kw = kws[k].toLowerCase().replace(/\s+/g, '');
        if (kw.length >= 2 && fname.replace(/\s+/g, '').indexOf(kw) >= 0) {
          return {
            found: true,
            matchType: 'filename',
            doc,
            keyword: kws[k],
            index: -1,
            evidence: `파일명 일치: "${doc.fileName}"`
          };
        }
      }
    }

    // 2. Body text match (exact first, then whitespace-tolerant Korean PDF/OCR match)
    const combinedTerms = kws.concat(sigs);
    for (let i = 0; i < docs.length; i += 1) {
      const doc = docs[i];
      const text = doc.text || '';
      const lower = text.toLowerCase();
      for (let k = 0; k < combinedTerms.length; k += 1) {
        const term = combinedTerms[k];
        if (!term || term.length < 2) continue;
        let idx = lower.indexOf(term.toLowerCase());
        if (idx < 0 && utils && typeof utils.toFlexKoreanRegex === 'function') {
          const flexRe = utils.toFlexKoreanRegex(term);
          if (flexRe) {
            const fm = text.match(flexRe);
            if (fm && typeof fm.index === 'number') idx = fm.index;
          }
        }
        if (idx >= 0) {
          const pgMark = findPageMarkerBefore(text, idx);
          return {
            found: true,
            matchType: k < kws.length ? 'keyword' : 'signature',
            doc,
            keyword: term,
            index: idx,
            evidence: `${doc.fileName}${pgMark ? ` ${pgMark}` : ''}: ${utils.extractSnippet(text, idx, 100)}`
          };
        }
      }
    }

    return { found: false, matchType: 'none', doc: null, keyword: '', index: -1, evidence: '' };
  }

  function extractLocalDocumentDates(doc, anchorIndex, utils) {
    const text = doc.text || '';
    if (!text) return [];
    let slice = text;
    let sliceOffset = 0;
    if (anchorIndex >= 0) {
      // Bound strictly within the current document block (do not cross blank lines into neighbor docs)
      const prevBlank = text.lastIndexOf('\n\n', anchorIndex);
      const start = prevBlank >= 0 ? Math.max(prevBlank + 2, anchorIndex - 80) : Math.max(0, anchorIndex - 80);
      let end = Math.min(text.length, anchorIndex + 380);
      const nextBlank = text.indexOf('\n\n', anchorIndex + 10);
      if (nextBlank > anchorIndex && nextBlank < end) {
        end = nextBlank;
      }
      slice = text.slice(start, end);
      sliceOffset = start;
    }
    const localAnchor = anchorIndex >= 0 ? anchorIndex - sliceOffset : 0;
    return utils.extractAllDates(slice).map(function (d) {
      const lineStart = slice.lastIndexOf('\n', d.index) + 1;
      const lineEndIdx = slice.indexOf('\n', d.index);
      const lineText = slice.slice(lineStart, lineEndIdx >= 0 ? lineEndIdx : slice.length);
      return Object.assign({}, d, {
        lineText,
        distance: Math.abs(d.index - localAnchor)
      });
    });
  }

  function extractNoticeNumbersFromText(text) {
    const out = [];
    const seen = new Set();
    const patterns = [
      /20\d{4,6}\s*-\s*\d{2,6}\s*-\s*\d{2}/g,
      /R\d{2}[A-Z]{2}\d{6,10}(?:\s*-\s*\d{2,3})?/g,
      /제\s*20\d{2}\s*-\s*\d{1,5}\s*호/g
    ];
    for (let p = 0; p < patterns.length; p += 1) {
      let m;
      while ((m = patterns[p].exec(text)) !== null) {
        const norm = m[0].replace(/\s+/g, '');
        if (!seen.has(norm)) {
          seen.add(norm);
          out.push({ raw: m[0].trim(), norm });
        }
      }
    }
    return out;
  }

  function coreTokens(str) {
    return String(str || '')
      .replace(/[^\uAC00-\uD7A3A-Za-z0-9\s]/g, ' ')
      .split(/\s+/)
      .map(function (t) { return t.trim(); })
      .filter(function (t) {
        return t.length >= 2 && !/^(용역|사업|구축|고도화|개발|추진|20\d{2}|년|제|및|등|건)$/.test(t);
      });
  }

  /**
   * 공고문 기준 ↔ 기타서류 검토
   */
  function reviewOtherDocs(noticeCriteria, submittedDocs) {
    const utils = getUtils();
    const docs = submittedDocs || [];
    const results = [];
    if (!noticeCriteria || !noticeCriteria.hasContent) {
      return {
        results: [],
        summary: { total: 0, pass: 0, fail: 0, warn: 0, na: 0, scorePct: 0 },
        scannedInfo: getScannedInfo(docs)
      };
    }

    const scannedInfo = getScannedInfo(docs);
    const fullSubmittedText = docs.map(function (d) { return d.text || ''; }).join('\n\n');
    const meta = noticeCriteria.metadata || {};
    const refDate = meta.noticeDate || formatDateToday();
    const enabledItems = (noticeCriteria.items || []).filter(function (it) { return it.enabled !== false; });

    // --- Check 1: 전역 교차 검증 (공고번호 / 공고명 / 수요기관) ---
    if (meta.noticeNumber) {
      const targetNorm = meta.noticeNumber.replace(/\s+/g, '');
      const foundExact = fullSubmittedText.replace(/\s+/g, '').indexOf(targetNorm) >= 0;
      const otherNums = extractNoticeNumbersFromText(fullSubmittedText);
      const mismatchedNums = otherNums.filter(function (o) {
        return o.norm !== targetNorm && targetNorm.indexOf(o.norm) < 0 && o.norm.indexOf(targetNorm) < 0;
      });

      if (foundExact && mismatchedNums.length === 0) {
        results.push({
          id: 'cross_notice_no',
          docScope: 'other',
          group: 'cross',
          groupLabel: '교차검증',
          title: '공고번호 일치 여부',
          required: '필수',
          status: 'pass',
          criterionSummary: `공고문 기준 공고번호: ${meta.noticeNumber}`,
          finding: `제출된 기타서류에서 공고번호(${meta.noticeNumber})가 정확히 일치함을 확인했습니다.`,
          actionGuide: '조치 불필요',
          evidence: `기준: ${meta.noticeNumber} ↔ 제출서류 일치`
        });
      } else if (!foundExact && mismatchedNums.length > 0) {
        results.push({
          id: 'cross_notice_no',
          docScope: 'other',
          group: 'cross',
          groupLabel: '교차검증',
          title: '공고번호 일치 여부',
          required: '필수',
          status: 'fail',
          criterionSummary: `공고문 기준 공고번호: ${meta.noticeNumber}`,
          finding: `기준 공고번호(${meta.noticeNumber})는 보이지 않고, 다른 번호(${mismatchedNums.map(function (x) { return x.raw; }).join(', ')})가 기재되어 있습니다. 이전 입찰 서류에서 복사·붙여넣기한 오기일 수 있습니다!`,
          actionGuide: `입찰참가신청서 및 서약서의 공고번호를 "${meta.noticeNumber}"(으)로 즉시 수정하세요.`,
          evidence: `감지된 번호: ${mismatchedNums.map(function (x) { return x.raw; }).join(', ')}`
        });
      } else if (foundExact && mismatchedNums.length > 0) {
        results.push({
          id: 'cross_notice_no',
          docScope: 'other',
          group: 'cross',
          groupLabel: '교차검증',
          title: '공고번호 일치 여부',
          required: '필수',
          status: 'warn',
          criterionSummary: `공고문 기준 공고번호: ${meta.noticeNumber}`,
          finding: `기준 공고번호는 확인되었으나 다른 공고번호 형태(${mismatchedNums.map(function (x) { return x.raw; }).join(', ')})도 함께 발견되었습니다.`,
          actionGuide: '문서 내 다른 사업 번호가 섞여 있지 않은지 확인하세요.',
          evidence: `추가 감지 번호: ${mismatchedNums.map(function (x) { return x.raw; }).join(', ')}`
        });
      } else {
        results.push({
          id: 'cross_notice_no',
          docScope: 'other',
          group: 'cross',
          groupLabel: '교차검증',
          title: '공고번호 일치 여부',
          required: '필수',
          status: scannedInfo.hasScanned ? 'warn' : 'fail',
          criterionSummary: `공고문 기준 공고번호: ${meta.noticeNumber}`,
          finding: scannedInfo.hasScanned
            ? `텍스트에서 기준 공고번호(${meta.noticeNumber})가 감지되지 않았습니다. 스캔본 내 기재 여부를 확인하세요.`
            : `제출된 기타서류에서 기준 공고번호(${meta.noticeNumber})를 찾지 못했습니다.`,
          actionGuide: `입찰참가신청서에 공고번호 "${meta.noticeNumber}"가 정확히 기재되었는지 확인하세요.`,
          evidence: ''
        });
      }
    }

    if (meta.projectName) {
      const tokens = coreTokens(meta.projectName);
      const hitTokens = tokens.filter(function (t) { return fullSubmittedText.indexOf(t) >= 0; });
      const ratio = tokens.length ? hitTokens.length / tokens.length : 1;

      if (ratio >= 0.7) {
        results.push({
          id: 'cross_project_name',
          docScope: 'other',
          group: 'cross',
          groupLabel: '교차검증',
          title: '공고명(사업명) 일치 여부',
          required: '필수',
          status: 'pass',
          criterionSummary: `공고문 사업명: ${meta.projectName}`,
          finding: `제출서류에 사업명 핵심 키워드(${hitTokens.join(', ')})가 일치하게 기재되어 있습니다.`,
          actionGuide: '조치 불필요',
          evidence: `일치 키워드 ${hitTokens.length}/${tokens.length}개`
        });
      } else {
        results.push({
          id: 'cross_project_name',
          docScope: 'other',
          group: 'cross',
          groupLabel: '교차검증',
          title: '공고명(사업명) 일치 여부',
          required: '필수',
          status: scannedInfo.hasScanned ? 'warn' : 'fail',
          criterionSummary: `공고문 사업명: ${meta.projectName}`,
          finding: `제출서류에서 기준 사업명 핵심어 중 ${tokens.length - hitTokens.length}개가 확인되지 않았습니다. 오타 또는 타 사업명 기재 여부를 점검하세요.`,
          actionGuide: `입찰참가신청서·위임장·서약서의 사업명을 "${meta.projectName}"(으)로 정확히 맞춰주세요.`,
          evidence: `누락 추정 키워드: ${tokens.filter(function (t) { return hitTokens.indexOf(t) < 0; }).join(', ')}`
        });
      }
    }

    if (meta.agency) {
      const agencyClean = meta.agency.replace(/\s+/g, '');
      const agencyFound = fullSubmittedText.replace(/\s+/g, '').indexOf(agencyClean) >= 0;
      results.push({
        id: 'cross_agency',
        docScope: 'other',
        group: 'cross',
        groupLabel: '교차검증',
        title: '발주/수요기관명 일치 여부',
        required: '필수',
        status: agencyFound ? 'pass' : 'warn',
        criterionSummary: `공고문 기준 기관명: ${meta.agency}`,
        finding: agencyFound
          ? `제출서류에 발주/수요기관명("${meta.agency}")이 정확히 기재되어 있습니다.`
          : `텍스트에서 "${meta.agency}" 표기를 확인하지 못했습니다. 수신처(귀중)가 정확한지 확인하세요.`,
        actionGuide: agencyFound ? '조치 불필요' : `입찰참가신청서·위임장 수신처가 "${meta.agency}"인지 확인하세요.`,
        evidence: agencyFound ? `기관명 일치: ${meta.agency}` : ''
      });
    }

    // --- Check 2: 개별 서류 존재 여부 및 발급 유효기간 검증 ---
    const groupLabels = {
      basic: '기본 입찰참가 서류',
      agent: '입찰대리인 확인서류',
      qualification: '입찰참가자격·기타 서류'
    };
    const matchedAgentKeys = [];
    const missingAgentNames = [];

    for (let i = 0; i < enabledItems.length; i += 1) {
      const item = enabledItems[i];
      if (item.key === 'id_card') {
        const idCheck = detectKoreanIdCard(docs, refDate);
        let status = 'pass';
        let finding = '';
        let actionGuide = '조치 불필요';
        if (idCheck.found) {
          if (item.group === 'agent') matchedAgentKeys.push(item.key);
          if (idCheck.expiredDate) {
            status = 'fail';
            finding = `한국 신분증(${idCheck.idType})이 확인되었으나 유효기간(${idCheck.expiredDate.iso})이 기준일(${refDate.iso}) 기준으로 만료되었습니다.`;
            actionGuide = '유효기간이 남아 있는 신분증(주민등록증·운전면허증·유효한 여권 등)으로 교체하세요.';
          } else if (idCheck.rrnStatus === 'unmasked') {
            status = 'warn';
            finding = `한국 표준 신분증(${idCheck.idType})이 확인되었으나, 주민등록번호 뒷자리가 마스킹되지 않았습니다.`;
            actionGuide = '개인정보 보호를 위해 주민등록번호 뒷자리(6~7자리)를 가림(마스킹) 처리하여 제출하는 것을 권장합니다.';
          } else {
            const maskNote = idCheck.rrnStatus === 'masked' ? ' · 주민등록번호 뒷자리 마스킹 확인' : '';
            finding = `한국 표준 신분증(${idCheck.idType}) 사본이 확인되었습니다.${maskNote}`;
          }
        } else {
          if (item.group === 'agent') missingAgentNames.push(item.name);
          if (item.required === '필수') {
            status = scannedInfo.hasScanned ? 'warn' : 'fail';
            finding = scannedInfo.hasScanned
              ? '텍스트에서 한국 신분증(주민등록증·운전면허증·여권 등)을 찾지 못했습니다. 스캔 페이지에 포함되어 있을 수 있습니다.'
              : '공고문 요구 한국 신분증 사본이 업로드된 기타서류에서 확인되지 않았습니다.';
            actionGuide = '주민등록증·자동차운전면허증·대한민국 여권·모바일신분증 등 사본을 첨부하세요.';
          } else {
            status = 'warn';
            finding = '조건부 서류 "신분증 (사본)"이 텍스트에서 확인되지 않았습니다. (입찰대리인 제출 시 필수)';
            actionGuide = item.conditionNote || '대리인 제출 시 한국 표준 신분증 사본을 첨부하세요.';
          }
        }
        results.push({
          id: `other_${item.id}`,
          docScope: 'other',
          group: item.group,
          groupLabel: groupLabels[item.group] || '기타',
          title: item.name,
          required: item.required,
          status,
          criterionSummary: item.conditionNote || '한국 표준 신분증(주민등록증·운전면허증·여권 등) 사본 확인',
          finding,
          actionGuide,
          evidence: idCheck.evidence || item.evidence || ''
        });
        continue;
      }

      const match = matchAcrossDocs(docs, item.keywords, item.signatures);
      let status = 'pass';
      let finding = '';
      let actionGuide = '조치 불필요';
      const noteParts = [];

      if (match.found) {
        finding = `제출서류에서 "${item.name}" 항목이 확인되었습니다.`;
        if (item.group === 'agent') matchedAgentKeys.push(item.key);

        // 유효기간 체크 (공고일 기준 N개월 이내 발급)
        if (item.validityMonths && match.doc) {
          const dates = extractLocalDocumentDates(match.doc, match.index, utils);
          const minDate = addMonths(refDate, item.validityMonths);

          // 같은 줄 기준 유효기간/만료일/개업연월일/설립일/생년월일 제외, 발급일/발행일/작성일 명시 우선
          const filteredDates = dates.filter(function (d) {
            return !/유효기간|만료일|개업연월일|개업일|설립일|생년월일/.test(d.lineText || d.context);
          });
          const explicitIssueDates = filteredDates.filter(function (d) {
            return /발급일|발행일|발급|발행|작성일/.test(d.lineText || '');
          });
          const pool = explicitIssueDates.length ? explicitIssueDates : filteredDates;
          const candidate = pool.length
            ? pool.reduce(function (a, b) { return a.distance <= b.distance ? a : b; })
            : null;

          if (candidate) {
            if (candidate.timestamp < minDate.timestamp) {
              status = 'fail';
              finding = `"${item.name}"는 공고일(${refDate.iso}) 기준 ${item.validityMonths}개월 이내(${minDate.iso} 이후) 발급본이어야 하나, 감지된 발급일이 ${candidate.iso}로 유효기간을 초과했습니다.`;
              actionGuide = `"${item.name}"를 ${minDate.iso} 이후 발급된 최신 서류로 재발급 받아 교체하세요.`;
            } else {
              noteParts.push(`발급일(${candidate.iso}) 유효기간 충족 (${minDate.iso} 이후)`);
            }
          } else {
            status = 'warn';
            finding = `"${item.name}"는 확인되었으나 텍스트에서 발급일자를 읽지 못했습니다. 유효기간(${item.validityMonths}개월 이내, ${minDate.iso} 이후)을 육안 확인하세요.`;
            actionGuide = '서류 하단/우측 발급일자가 유효기간 내인지 직접 확인하세요.';
          }
        }

        if (item.requiresOriginalStamp) {
          noteParts.push('사본 제출 시 원본대조필 날인 육안 확인');
        }
        if (item.requiresSeal) {
          noteParts.push('법인인감/사용인감 날인 육안 확인');
        }
        if (noteParts.length && status === 'pass') {
          finding += ` (${noteParts.join(' · ')})`;
        } else if (noteParts.length && status !== 'fail') {
          actionGuide = noteParts.join(' · ');
        }
      } else {
        if (item.group === 'agent') missingAgentNames.push(item.name);

        if (item.required === '필수') {
          if (scannedInfo.hasScanned) {
            status = 'warn';
            finding = `텍스트에서 "${item.name}"를 찾지 못했습니다. 스캔 이미지 PDF(${scannedInfo.totalScannedPages}쪽) 안에 포함되어 있을 수 있습니다.`;
            actionGuide = `스캔 뷰어에서 "${item.name}"가 실제 첨부되었는지 확인하고, 누락됐다면 추가하세요.`;
          } else {
            status = 'fail';
            finding = `공고문에서 요구하는 필수 서류 "${item.name}"가 업로드된 기타서류에서 확인되지 않았습니다.`;
            actionGuide = `"${item.name}"를 준비하여 기타서류에 반드시 포함하세요.${item.validityMonths ? ` (공고일 기준 ${item.validityMonths}개월 이내 발급)` : ''}`;
          }
        } else {
          status = 'warn';
          finding = `조건부 서류 "${item.name}"가 텍스트에서 확인되지 않았습니다. (해당 조건에 해당하면 필수 제출)`;
          actionGuide = `${item.conditionNote || '해당 여부를 확인 후 필요 시 첨부하세요.'}`;
        }
      }

      results.push({
        id: `other_${item.id}`,
        docScope: 'other',
        group: item.group,
        groupLabel: groupLabels[item.group] || '기타',
        title: item.name,
        required: item.required,
        status,
        criterionSummary: item.conditionNote || (item.detectedInNotice ? '공고문 명시 서류' : '기본 권고 서류'),
        finding,
        actionGuide,
        evidence: match.evidence || item.evidence || ''
      });
    }

    // --- Check 3: 입찰대리인 서류 세트 완결성 검사 ---
    const poaIncluded = matchedAgentKeys.indexOf('poa') >= 0;
    if (poaIncluded && missingAgentNames.length > 0) {
      results.push({
        id: 'cross_agent_bundle',
        docScope: 'other',
        group: 'cross',
        groupLabel: '교차검증',
        title: '입찰대리인 서류 세트 완결성',
        required: '조건부',
        status: scannedInfo.hasScanned ? 'warn' : 'fail',
        criterionSummary: '위임장 제출 시 공고문 요구 대리인 재직증빙 서류 일괄 첨부 필요',
        finding: `위임장이 제출되어 대리인 참가로 보이나, 공고문 기준 대리인 서류 중 [${missingAgentNames.join(', ')}]가 확인되지 않았습니다.`,
        actionGuide: `입찰대리인 제출 시 누락된 [${missingAgentNames.join(', ')}]를 함께 첨부하세요.`,
        evidence: `미감지 대리인 서류: ${missingAgentNames.join(', ')}`
      });
    }

    return {
      results,
      summary: computeSummary(results),
      scannedInfo
    };
  }

  /**
   * 제안요청서 기준 ↔ 정량제안서 5대 영역 검토
   */
  function reviewQuantitativeProposal(rfpCriteria, submittedDocs, noticeCriteria) {
    const utils = getUtils();
    const docs = submittedDocs || [];
    const results = [];
    if (!rfpCriteria || !rfpCriteria.hasContent) {
      return {
        results: [],
        summary: { total: 0, pass: 0, fail: 0, warn: 0, na: 0, scorePct: 0 },
        scannedInfo: getScannedInfo(docs)
      };
    }

    const scannedInfo = getScannedInfo(docs);
    const fullText = docs.map(function (d) { return d.text || ''; }).join('\n\n');
    const totalPages = docs.reduce(function (acc, d) { return acc + (d.pageCount || 1); }, 0);
    const refDate = (noticeCriteria && noticeCriteria.metadata && noticeCriteria.metadata.noticeDate)
      || formatDateToday();

    const catLabels = {
      toc: '목차',
      personnel: '참여인력',
      performance: '실적',
      financial: '경영현황',
      etc: '기타'
    };

    // 사업명 교차 일치 확인 (정량제안서 표지 복붙 오류 방지)
    const rfpProject = (rfpCriteria.metadata && rfpCriteria.metadata.projectName)
      || (noticeCriteria && noticeCriteria.metadata && noticeCriteria.metadata.projectName)
      || '';
    if (rfpProject) {
      const tokens = coreTokens(rfpProject);
      const hitTokens = tokens.filter(function (t) { return fullText.indexOf(t) >= 0; });
      const ratio = tokens.length ? hitTokens.length / tokens.length : 1;
      results.push({
        id: 'quant_cross_project',
        docScope: 'quant',
        group: 'toc',
        groupLabel: '목차',
        title: '표지·본문 사업명 일치 여부',
        required: '필수',
        status: ratio >= 0.65 ? 'pass' : (scannedInfo.hasScanned ? 'warn' : 'fail'),
        criterionSummary: `제안요청서 사업명: ${rfpProject}`,
        finding: ratio >= 0.65
          ? `정량제안서 내 사업명 핵심 키워드(${hitTokens.join(', ')})가 일치합니다.`
          : `정량제안서에서 사업명 핵심어 중 ${tokens.length - hitTokens.length}개가 확인되지 않았습니다. 표지/머리글 사업명 오기 여부를 확인하세요.`,
        actionGuide: ratio >= 0.65 ? '조치 불필요' : `표지 및 본문 머리글의 사업명을 "${rfpProject}"(으)로 수정하세요.`,
        evidence: `일치 키워드 ${hitTokens.length}/${tokens.length}개`
      });
    }

    const enabledItems = (rfpCriteria.items || []).filter(function (it) { return it.enabled !== false; });

    for (let i = 0; i < enabledItems.length; i += 1) {
      const item = enabledItems[i];
      const cat = item.category || 'etc';
      const params = item.params || {};
      let status = 'pass';
      let finding = '';
      let actionGuide = '조치 불필요';
      let evidence = '';

      if (item.checkType === 'page_limit') {
        const limit = params.maxPages || 0;
        if (totalPages > limit) {
          status = 'fail';
          finding = `업로드된 정량제안서 총 분량(${totalPages}쪽)이 제안요청서 제한(${limit}쪽 이내)을 ${totalPages - limit}쪽 초과했습니다.`;
          actionGuide = `불필요한 여백/중복 증빙을 정리하여 ${limit}쪽 이내로 축소하세요. (※ 별첨/증빙 제외 여부도 제안요청서 확인)`;
        } else {
          status = 'pass';
          finding = `총 분량 ${totalPages}쪽으로 제한 기준(${limit}쪽 이내)을 충족합니다.`;
        }
        evidence = `기준: ${limit}쪽 이내 / 제출: ${totalPages}쪽`;
      } else if (item.checkType === 'performance_period') {
        const recentYears = params.recentYears || 5;
        const noticeMeta = (noticeCriteria && noticeCriteria.metadata) || {};
        const deadlineDate = noticeMeta.deadline ? utils.parseKoreanDate(noticeMeta.deadline) : null;
        const noticeDate = noticeMeta.noticeDate || null;

        let baseDate = null;
        let baseLabel = '제출마감일';
        if (params.periodBase === 'noticeDate' && noticeDate) {
          baseDate = noticeDate;
          baseLabel = '공고일';
        } else if (deadlineDate) {
          baseDate = deadlineDate;
          baseLabel = '제출마감일';
        } else if (noticeDate) {
          baseDate = noticeDate;
          baseLabel = '공고일';
        } else {
          baseDate = refDate;
          baseLabel = '기준일(오늘)';
        }

        const cutoffDate = subtractYears(baseDate, recentYears);
        const perfIdx = fullText.search(/(?:주요사업실적|유사용역\s*수행실적|수행실적\s*총괄|사업실적\s*현황|수행실적)/);
        if (perfIdx < 0) {
          status = scannedInfo.hasScanned ? 'warn' : 'fail';
          finding = '정량제안서에서 사업실적 표를 찾지 못해 실적 인정기간을 검증할 수 없습니다.';
          actionGuide = `${baseLabel}(${baseDate.iso})로부터 종료일 기준 ${recentYears}년 이내(${cutoffDate.iso} 이후 종료) 유사용역 수행실적표를 추가하세요.`;
        } else {
          const perfSlice = fullText.slice(perfIdx, perfIdx + 3000);
          const endEntries = extractPerformanceEndDates(perfSlice, utils);

          if (endEntries.length > 0) {
            const expired = endEntries.filter(function (e) { return e.dateObj.timestamp < cutoffDate.timestamp; });
            const valid = endEntries.filter(function (e) { return e.dateObj.timestamp >= cutoffDate.timestamp; });

            if (expired.length > 0) {
              status = 'fail';
              const expList = expired.map(function (e) { return e.dateObj.iso; }).join(', ');
              finding = `${baseLabel}(${baseDate.iso})로부터 종료일 기준 ${recentYears}년 이내(${cutoffDate.iso} 이후 종료) 실적만 인정되나, 종료일이 기준일 이전인 실적(${expList})이 감지되었습니다.`;
              actionGuide = `해당 종료일(${expList})의 실적이 제외 대상인지 확인하고, 삭제하거나 ${cutoffDate.iso} 이후 종료된 실적으로 교체하세요.`;
              evidence = `종료일 감지: ${endEntries.map(function (e) { return e.dateObj.iso; }).join(', ')} / 기준: ${cutoffDate.iso} 이후`;
            } else {
              status = 'pass';
              finding = `실적 영역에서 감지된 모든 실적 종료일(${valid.map(function (e) { return e.dateObj.iso; }).join(', ')})이 ${baseLabel}(${baseDate.iso}) 기준 ${recentYears}년 이내(${cutoffDate.iso} 이후 종료) 조건을 충족합니다.`;
              evidence = `종료일 감지: ${valid.map(function (e) { return e.dateObj.iso; }).join(', ')} / 기준: ${cutoffDate.iso} 이후`;
            }
          } else {
            // Fallback: year-only scan when month/day dates are absent
            const years = [];
            const outYears = [];
            const seenY = new Set();
            const yearRe = /\b(20[12]\d)\s*(?:년|[.\-\/])/g;
            let ym;
            while ((ym = yearRe.exec(perfSlice)) !== null) {
              const y = parseInt(ym[1], 10);
              if (!seenY.has(y)) {
                seenY.add(y);
                years.push(y);
                if (y < cutoffDate.year) outYears.push(y);
              }
            }
            if (outYears.length > 0) {
              status = 'warn';
              finding = `정확한 월·일 종료일을 판독하지 못했으나, ${baseLabel}(${baseDate.iso}) 기준 ${recentYears}년(${cutoffDate.iso} 이후 종료) 이전 연도(${outYears.sort().join(', ')}년)가 포함되어 있습니다.`;
              actionGuide = `각 실적의 정확한 종료일(완료일)이 ${cutoffDate.iso} 이후인지 육안으로 확인하세요.`;
              evidence = `감지 연도: ${years.sort().join(', ')}년`;
            } else {
              status = 'warn';
              finding = `실적 영역은 확인되었으나 각 실적의 종료일(완료일)을 자동 판독하지 못했습니다. ${baseLabel}(${baseDate.iso}) 기준 ${recentYears}년 이내(${cutoffDate.iso} 이후) 여부를 확인하세요.`;
              actionGuide = `각 실적의 준공/완료일이 ${cutoffDate.iso} 이후인지 실적증명서와 대조 확인하세요.`;
            }
          }
        }
      } else if (item.checkType === 'credit_rating') {
        // Scan ALL occurrences across all docs/pages (skip TOC!) and prefer the actual certificate page with grade + expiry date
        const creditKeywords = (params.keywords || ['신용평가등급확인서', '기업신용평가등급확인서', '신용평가등급'])
          .concat(['나이스디앤비', 'NICE', '이크레더블', '한국평가데이터', 'KoDATA', '한국기업데이터', 'SCI평가정보']);
        const candidates = [];
        for (let di = 0; di < docs.length; di += 1) {
          const doc = docs[di];
          const body = stripTocBlock(doc.text || '');
          const seenPos = [];
          for (let ki = 0; ki < creditKeywords.length; ki += 1) {
            const kw = creditKeywords[ki];
            const flexRe = (utils && typeof utils.toFlexKoreanRegex === 'function')
              ? new RegExp(utils.toFlexKoreanRegex(kw).source, 'gi')
              : new RegExp(kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
            let cm;
            while ((cm = flexRe.exec(body)) !== null) {
              const pos = cm.index;
              if (seenPos.some(function (p) { return Math.abs(p - pos) < 150; })) continue;
              seenPos.push(pos);
              const slice = body.slice(Math.max(0, pos - 80), Math.min(body.length, pos + 1100));
              const gradeMatch = slice.match(/\b(AAA|AA[+\-0]?|A[+\-0]?|BBB[+\-0]?|BB[+\-0]?|B[+\-0]?|CCC[+\-0]?|CC|C|D)\b/);
              const gradeStr = gradeMatch ? gradeMatch[1] : '';

              let expiryDate = null;
              // Range like "2025.05.12 ~ 2026.05.11" (handles OCR spaces like "2026 . 05 . 11")
              const rangeMatch = slice.match(/(20\d{2}\s*[.\-\/년]\s*\d{1,2}\s*[.\-\/월]\s*\d{1,2}\s*일?)\s*(?:~|∼|–|-|부터)\s*(20\d{2}\s*[.\-\/년]\s*\d{1,2}\s*[.\-\/월]\s*\d{1,2}\s*일?)/);
              if (rangeMatch) {
                expiryDate = utils.parseKoreanDate(rangeMatch[2]);
              }
              if (!expiryDate) {
                // Single expiry date, including wrapped next-line "유효기간\n2026.05.11"
                const validUntilMatch = slice.match(/(?:유\s*효\s*기\s*간|만\s*료\s*일|유\s*효\s*기\s*한)[\s\S]{0,45}?(20\d{2}\s*[.\-\/년]\s*\d{1,2}\s*[.\-\/월]\s*\d{1,2}\s*일?)/);
                if (validUntilMatch) expiryDate = utils.parseKoreanDate(validUntilMatch[1]);
              }
              if (!expiryDate) {
                const nearDates = utils.extractAllDates(slice);
                const expHint = nearDates.find(function (d) { return /유효|만료|까지/.test(d.context); });
                if (expHint) expiryDate = expHint;
              }

              const pgMark = findPageMarkerBefore(body, pos);
              candidates.push({
                doc,
                pos,
                pgMark,
                gradeStr,
                expiryDate,
                score: (expiryDate ? 10 : 0) + (gradeStr ? 3 : 0) + (/확인서|평가기관/.test(slice) ? 2 : 0),
                evidence: `${doc.fileName}${pgMark ? ` ${pgMark}` : ''}: ${utils.extractSnippet(body, pos, 100)}`
              });
            }
          }
        }

        // Also allow filename-only match if body yielded nothing
        const fnFallback = !candidates.length ? matchAcrossDocs(docs, ['신용평가등급확인서', '신용평가'], []) : null;
        if (!candidates.length && (!fnFallback || !fnFallback.found)) {
          status = scannedInfo.hasScanned ? 'warn' : 'fail';
          finding = scannedInfo.hasScanned
            ? '텍스트에서 신용평가등급확인서를 찾지 못했습니다. 스캔/삽입 이미지 페이지에 포함되어 있을 수 있습니다.'
            : '정량제안서에서 신용평가등급확인서가 확인되지 않았습니다.';
          actionGuide = '공공기관 제출용 신용평가등급확인서(공고일 이전 평가, 유효기간 내)를 반드시 첨부하세요.';
        } else {
          candidates.sort(function (a, b) { return b.score - a.score; });
          const best = candidates[0] || { gradeStr: '', expiryDate: null, evidence: fnFallback.evidence };
          const gradeStr = best.gradeStr;
          const expiryDate = best.expiryDate;

          if (expiryDate && expiryDate.timestamp < refDate.timestamp) {
            status = 'fail';
            finding = `신용평가등급확인서${gradeStr ? `(등급: ${gradeStr})` : ''}의 유효기간(${expiryDate.iso})이 기준일(${refDate.iso})보다 이전으로 만료되었습니다!`;
            actionGuide = '입찰참가자격 및 경영상태 점수를 인정받으려면 유효기간이 남아 있는 최신 신용평가등급확인서로 즉시 교체하세요.';
          } else if (expiryDate) {
            status = 'pass';
            finding = `신용평가등급확인서 확인됨${gradeStr ? ` (등급: ${gradeStr})` : ''}, 유효기간(${expiryDate.iso})이 기준일(${refDate.iso}) 기준으로 유효합니다.`;
          } else {
            status = 'warn';
            finding = `신용평가등급확인서는 확인되었으나${gradeStr ? ` (등급: ${gradeStr})` : ''} 유효기간 만료일을 자동 판독하지 못했습니다. (이미지 삽입본인 경우 '스캔 OCR' 실행 권장)`;
            actionGuide = `유효기간이 기준일(${refDate.iso}) 이후인지, 공공기관 제출용인지 직접 확인하세요.`;
          }
          evidence = best.evidence;
        }
      } else if (item.checkType === 'personnel_audit') {
        const audit = analyzePersonnelSection(docs, params.requiredEvidences);
        const missingContent = audit.contentChecks.filter(function (c) { return !c.ok; }).map(function (c) { return c.label; });
        const missingEv = audit.evidenceSummary.filter(function (e) { return e.required && !e.attached; }).map(function (e) { return e.label; });
        const partialEv = audit.evidenceSummary.filter(function (e) { return e.required && e.status === 'partial'; }).map(function (e) { return `${e.label}(${e.occurrenceCount}건/${audit.people.length}명)`; });
        const hasPlaceholders = audit.blankPlaceholders.length > 0;
        const careerErrorPeople = audit.perPersonMatrix.filter(function (pm) { return pm.careerCheck && pm.careerCheck.status === 'fail'; });
        const dupProjectPeople = audit.perPersonMatrix.filter(function (pm) { return pm.duplicateProjects && pm.duplicateProjects.length > 0; });

        const parts = [];
        parts.push(audit.people.length
          ? `감지 인원 ${audit.people.length}명(${audit.people.map(function (p) { return p.name; }).join(', ')})`
          : '감지 인원명 없음(표 스캔 또는 자유형식 확인 필요)');
        if (missingContent.length) parts.push(`내용 미확인: ${missingContent.join(', ')}`);
        if (hasPlaceholders) parts.push(`미기재 표기 감지: ${audit.blankPlaceholders.join(', ')}`);
        if (missingEv.length) parts.push(`필수 증빙 미첨부: ${missingEv.join(', ')}`);
        if (partialEv.length) parts.push(`증빙 수량 부족 의심: ${partialEv.join(', ')}`);
        if (careerErrorPeople.length) {
          parts.push(`경력기간 오류: ${careerErrorPeople.map(function (pm) { return `${pm.name}(${pm.careerCheck.issues[0]})`; }).join(', ')}`);
        }
        if (dupProjectPeople.length) {
          parts.push(`중복 참여용역: ${dupProjectPeople.map(function (pm) { return `${pm.name}(${pm.duplicateProjects.map(function (d) { return d.title; }).join(', ')})`; }).join(', ')}`);
        }

        if ((missingEv.length > 0 && !scannedInfo.hasScanned) || careerErrorPeople.length > 0 || dupProjectPeople.length > 0) {
          status = 'fail';
          finding = parts.join(' · ');
          const acts = [];
          if (missingEv.length) acts.push(`누락된 증빙(${missingEv.join(', ')})을 실제 본문/별첨으로 첨부하세요(목차 기재만으로는 불인정)`);
          if (careerErrorPeople.length) acts.push('경력기간 역전·비정상 날짜 오류를 수정하세요');
          if (dupProjectPeople.length) acts.push('중복 기재된 참여용역을 정리하세요');
          actionGuide = acts.join(' · ');
        } else if (missingEv.length > 0 && scannedInfo.hasScanned) {
          status = 'warn';
          finding = parts.join(' · ') + ' (스캔 PDF 포함)';
          actionGuide = `스캔 페이지에 [${missingEv.join(', ')}]가 포함되어 있는지 OCR 실행 또는 스캔 뷰어로 확인하세요.`;
        } else if (partialEv.length > 0 || missingContent.length > 0 || hasPlaceholders || audit.people.length === 0) {
          status = 'warn';
          finding = parts.join(' · ');
          const acts = [];
          if (hasPlaceholders) acts.push(`공란/미정 표기(${audit.blankPlaceholders.join(', ')})를 실제 값으로 채우세요`);
          if (partialEv.length) acts.push(`인원 수 대비 부족한 증빙(${partialEv.join(', ')}) 누락 인원을 확인하세요`);
          if (missingContent.length) acts.push(`내용 누락 항목(${missingContent.join(', ')})을 보완하세요`);
          if (!audit.people.length) acts.push('총괄표에 성명·직책·등급이 텍스트로 기재되었는지 확인하세요');
          actionGuide = acts.join(' · ');
        } else {
          status = 'pass';
          finding = `${parts.join(' · ')} — 주요 내용·경력기간·중복여부 및 요구 증빙이 모두 확인되었습니다.`;
          actionGuide = '인원별 증빙 서류의 성명·발급일·직인 일치 여부를 최종 육안 확인하세요.';
        }

        evidence = `내용 ${audit.contentChecks.filter(function (c) { return c.ok; }).length}/${audit.contentChecks.length} 충족 · 증빙 ${audit.evidenceSummary.filter(function (e) { return e.attached; }).length}/${audit.evidenceSummary.length}종 감지`;
        results.push({
          id: `quant_${item.id}`,
          docScope: 'quant',
          group: cat,
          groupLabel: catLabels[cat] || '기타',
          title: item.title,
          required: item.requiredLevel || '필수',
          status,
          criterionSummary: item.requirement,
          finding,
          actionGuide,
          evidence,
          details: { personnelAudit: audit, hasScanned: scannedInfo.hasScanned }
        });
        continue;
      } else if (item.checkType === 'personnel_org_chart') {
        const orgResult = analyzePersonnelOrgChart(docs);
        const pageDesc = orgResult.matchedPages.length
          ? orgResult.matchedPages.map(function (p) { return `${p.pageNumber}쪽`; }).join(', ')
          : '';
        if (!orgResult.hasOrgPage) {
          status = scannedInfo.hasScanned ? 'warn' : 'fail';
          finding = scannedInfo.hasScanned
            ? '텍스트에서 참여인력 총괄표(조직도) 페이지를 찾지 못했습니다. 스캔/이미지 페이지 여부를 확인하세요.'
            : '정량제안서에서 참여인력 총괄표(조직도/투입계획) 페이지를 찾지 못했습니다.';
          actionGuide = '조직도 이미지(부서명·팀명 포함)가 들어간 참여인력 총괄표 페이지를 첨부하세요.';
        } else if ((orgResult.hasOrgImage || orgResult.hasTextOrgStructure) && orgResult.teamNames.length >= 1) {
          status = 'pass';
          finding = `총괄표/조직도(${pageDesc}) 확인됨 · ${orgResult.hasOrgImage ? '조직도 이미지 감지' : '텍스트 조직 구조 감지'} · 부서/팀명(${orgResult.teamNames.slice(0, 6).join(', ')}) 확인.`;
          evidence = `${pageDesc} · 이미지 ${orgResult.hasOrgImage ? 'O' : 'X'} · 팀/부서 ${orgResult.teamNames.length}개`;
        } else if (orgResult.hasOrgImage && orgResult.teamNames.length === 0) {
          status = 'warn';
          finding = `총괄표/조직도(${pageDesc})에 조직도 이미지는 감지되었으나, 부서명/팀명 텍스트가 판독되지 않았습니다.`;
          actionGuide = orgResult.ocrApplied
            ? 'OCR 실행 후에도 부서명/팀명이 판독되지 않았습니다. 스캔 뷰어에서 조직도 이미지를 직접 확인하세요.'
            : '이미지 안의 부서명/팀명을 판독하려면 \'스캔 OCR\' 실행(또는 자동 로컬 OCR 활성화)을 권장합니다.';
          evidence = `${pageDesc} · 이미지 O · 팀/부서 텍스트 미감지`;
        } else {
          status = 'fail';
          finding = `총괄표/조직도(${pageDesc}) 페이지는 있으나 조직도 이미지와 부서명/팀명이 모두 감지되지 않았습니다.`;
          actionGuide = '부서명/팀명이 표시된 조직도 이미지를 참여인력 총괄표 페이지에 삽입하세요.';
          evidence = `${pageDesc} · 이미지 X · 팀/부서 미감지`;
        }
        results.push({
          id: `quant_${item.id}`,
          docScope: 'quant',
          group: cat,
          groupLabel: catLabels[cat] || '기타',
          title: item.title,
          required: item.requiredLevel || '필수',
          status,
          criterionSummary: item.requirement,
          finding,
          actionGuide,
          evidence,
          details: { orgChart: orgResult, hasScanned: scannedInfo.hasScanned }
        });
        continue;
      } else if (item.checkType === 'key_personnel_projects') {
        const auditForPeople = analyzePersonnelSection(docs, null);
        const kpResult = analyzeKeyPersonnelProjects(docs, auditForPeople.people);
        const finalNote = kpResult.hasFinalCompletedFilter ? ' (최종완료 기준)' : '';
        if (kpResult.totalCount === 0) {
          status = 'warn';
          finding = kpResult.allEntriesCount > 0
            ? '유사사업 수행실적 표에서 (최종완료)로 표시된 용역이 없습니다.'
            : '전용 핵심투입인력 유사사업 수행실적 페이지에서 용역 행을 자동 감지하지 못했습니다.';
          actionGuide = '핵심투입인력 유사사업 수행실적 페이지에 (최종완료) 용역과 증빙서류를 확인하세요.';
        } else if (kpResult.missingCount === 0) {
          status = 'pass';
          const exclNote = kpResult.excludedCount > 0 ? ` · 증빙 제외 ${kpResult.excludedCount}건` : '';
          finding = `핵심투입인력 유사사업${finalNote} ${kpResult.totalCount}건 모두 증빙서류(${kpResult.entries.filter(function (e) { return !e.excluded && e.evidenceType; }).map(function (e) { return e.evidenceType; }).join(', ')})가 확인되었습니다.${exclNote}`;
        } else {
          const missNames = kpResult.entries.filter(function (e) { return !e.excluded && !e.evidenceFound; }).map(function (e) { return `"${e.projectName}"`; });
          status = scannedInfo.hasScanned ? 'warn' : 'fail';
          finding = `핵심투입인력 유사사업${finalNote} ${kpResult.totalCount}건 중 ${kpResult.missingCount}건(${missNames.join(', ')})의 실적/경력 증빙이 확인되지 않았습니다.`;
          actionGuide = `증빙 미확인 용역(${missNames.join(', ')})에 대한 실적증명서·경력확인서·계약서 등을 첨부하세요.`;
        }
        evidence = `유사사업${finalNote} ${kpResult.totalCount}건 중 증빙 확인 ${kpResult.verifiedCount}건${kpResult.excludedCount > 0 ? ` (제외 ${kpResult.excludedCount}건)` : ''}`;
        results.push({
          id: `quant_${item.id}`,
          docScope: 'quant',
          group: cat,
          groupLabel: catLabels[cat] || '기타',
          title: item.title,
          required: item.requiredLevel || '조건부',
          status,
          criterionSummary: item.requirement,
          finding,
          actionGuide,
          evidence,
          details: { keyPersonnelProjects: kpResult, hasScanned: scannedInfo.hasScanned }
        });
        continue;
      } else if (item.checkType === 'personnel_grade') {
        const gradeFound = [];
        ['PM', '사업책임자', '특급', '고급', '중급', '초급'].forEach(function (g) {
          if (fullText.indexOf(g) >= 0) gradeFound.push(g);
        });
        if (gradeFound.length > 0) {
          status = 'pass';
          finding = `참여인력 영역에서 직책/기술등급 표기(${gradeFound.join(', ')})가 확인되었습니다.`;
          evidence = `감지 등급/직책: ${gradeFound.join(', ')}`;
        } else {
          status = scannedInfo.hasScanned ? 'warn' : 'fail';
          finding = '참여인력의 PM 지정 또는 기술등급(특급·고급·중급·초급) 표기를 찾지 못했습니다.';
          actionGuide = '제안요청서 평가기준에 맞춰 PM과 투입인력별 기술등급·경력을 명시하세요.';
        }
      } else if (item.checkType === 'manual_note') {
        status = 'warn';
        finding = '문서 분리 편철·제본 형식 등 육안/파일구성 확인이 필요한 항목입니다.';
        actionGuide = item.requirement;
        evidence = item.evidence || '';
      } else {
        // Strip TOC block for personnel evidence docs so TOC-only mentions do not falsely pass
        const effectiveDocs = (cat === 'personnel' && /재직|4대보험|경력증명서|자격증|학력|졸업/.test(item.title))
          ? docs.map(function (d) { return Object.assign({}, d, { text: stripTocBlock(d.text || '') }); })
          : docs;
        let match = matchAcrossDocs(effectiveDocs, params.keywords || [item.title], []);
        if (!match.found && cat === 'personnel' && /학력|졸업/.test(item.title)) {
          for (let di = 0; di < effectiveDocs.length && !match.found; di += 1) {
            const pgList = getDocPagesNormalized(effectiveDocs[di]);
            for (let pi = 0; pi < pgList.length; pi += 1) {
              const eduHit = hasEducationEvidenceText(pgList[pi].text);
              if (eduHit) {
                match = {
                  found: true,
                  matchType: 'education_combo',
                  doc: effectiveDocs[di],
                  keyword: eduHit,
                  index: 0,
                  evidence: `${effectiveDocs[di].fileName} [${pgList[pi].pageNumber}쪽]: ${eduHit}`
                };
                break;
              }
            }
          }
        }
        if (match.found) {
          status = 'pass';
          finding = `정량제안서에서 "${item.title}" 관련 내용이 확인되었습니다.`;
          evidence = match.evidence;
        } else {
          if (item.requiredLevel === '필수') {
            if (scannedInfo.hasScanned) {
              status = 'warn';
              finding = `텍스트에서 "${item.title}"를 찾지 못했습니다. 스캔 이미지 PDF 페이지(${scannedInfo.totalScannedPages}쪽) 내 포함 여부를 확인하세요.`;
              actionGuide = `스캔 뷰어에서 "${item.title}" 첨부 여부를 확인하고 누락 시 보완하세요.`;
            } else {
              status = 'fail';
              finding = `제안요청서 기준 필수 항목 "${item.title}"가 정량제안서에서 확인되지 않았습니다.`;
              actionGuide = `제안요청서 기준에 따라 "${item.title}" 내용을 작성·첨부하세요.`;
            }
          } else {
            status = 'warn';
            finding = `조건부/선택 항목 "${item.title}"가 텍스트에서 확인되지 않았습니다.`;
            actionGuide = '해당 사항이 있을 경우 증빙서류를 첨부하세요.';
          }
        }
      }

      results.push({
        id: `quant_${item.id}`,
        docScope: 'quant',
        group: cat,
        groupLabel: catLabels[cat] || '기타',
        title: item.title,
        required: item.requiredLevel || '필수',
        status,
        criterionSummary: item.requirement,
        finding,
        actionGuide,
        evidence: evidence || item.evidence || ''
      });
    }

    return {
      results,
      summary: computeSummary(results),
      scannedInfo
    };
  }

  function applyOverrides(results, overridesMap) {
    const map = overridesMap || {};
    return (results || []).map(function (row) {
      const ov = map[row.id];
      if (!ov) return row;
      return Object.assign({}, row, {
        autoStatus: row.status,
        status: ov.status || row.status,
        memo: ov.memo || '',
        isOverridden: !!ov.status && ov.status !== row.status
      });
    });
  }

  function computeSummary(results) {
    const list = results || [];
    let pass = 0;
    let fail = 0;
    let warn = 0;
    let na = 0;
    let manualOverrides = 0;
    for (let i = 0; i < list.length; i += 1) {
      const r = list[i];
      if (r.isOverridden) manualOverrides += 1;
      if (r.status === 'pass') pass += 1;
      else if (r.status === 'fail') fail += 1;
      else if (r.status === 'warn') warn += 1;
      else if (r.status === 'na') na += 1;
    }
    const denominator = Math.max(1, pass + fail + warn);
    const scorePct = list.length ? Math.round((pass / denominator) * 100) : 0;
    return {
      total: list.length,
      pass,
      fail,
      warn,
      na,
      manualOverrides,
      scorePct
    };
  }

  function buildDiscrepancies(allResults) {
    const severityOrder = { fail: 0, warn: 1 };
    return (allResults || [])
      .filter(function (r) { return r.status === 'fail' || r.status === 'warn'; })
      .sort(function (a, b) {
        const sa = severityOrder[a.status] != null ? severityOrder[a.status] : 9;
        const sb = severityOrder[b.status] != null ? severityOrder[b.status] : 9;
        if (sa !== sb) return sa - sb;
        // 필수 항목 우선
        const ra = a.required === '필수' ? 0 : 1;
        const rb = b.required === '필수' ? 0 : 1;
        return ra - rb;
      });
  }

  function generateCsvContent(otherResults, quantResults) {
    const header = ['검토구분', '영역/그룹', '항목명', '구분(필수/조건부)', '검토결과', '수동보정여부', '기준내용', '검토결과설명(어긋난내용)', '조치방법', '발견근거', '메모'];
    const statusText = { pass: '적합', fail: '부적합(어긋남)', warn: '확인필요', na: '해당없음' };
    const esc = function (v) {
      const s = String(v == null ? '' : v).replace(/\r?\n/g, ' ');
      return '"' + s.replace(/"/g, '""') + '"';
    };
    const rows = [header.map(esc).join(',')];
    const all = (otherResults || []).concat(quantResults || []);
    for (let i = 0; i < all.length; i += 1) {
      const r = all[i];
      rows.push([
        r.docScope === 'other' ? '기타서류(공고문 기준)' : '정량제안서(RFP 기준)',
        r.groupLabel,
        r.title,
        r.required,
        statusText[r.status] || r.status,
        r.isOverridden ? '수동변경' : '자동검토',
        r.criterionSummary,
        r.finding,
        r.actionGuide,
        r.evidence,
        r.memo || ''
      ].map(esc).join(','));
    }
    // UTF-8 BOM 포함 → Windows Microsoft Excel에서 한글 깨짐 방지
    return '\uFEFF' + rows.join('\r\n');
  }

  global.BidReview.ReviewEngine = {
    reviewOtherDocs,
    reviewQuantitativeProposal,
    applyOverrides,
    computeSummary,
    buildDiscrepancies,
    generateCsvContent
  };
})(window);

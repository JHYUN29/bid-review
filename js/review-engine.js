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
      if (!inToc && /^(?:\[\d+쪽(?:\s*·\s*OCR)?\]\s*)?(?:[\-–—=•·■□◆◇<\[【\(]+\s*)?(?:\d+[.\)]?\s*)?목\s*차(?:\s*[\-–—=•·■□◆◇>\]】\)]+)?\s*$/.test(trimmed)) {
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
        if (tocLineCount >= 55 || tocCharCount >= 1800 || trimmed.length > 90) {
          inToc = false;
          if (trimmed.length > 90) out.push(line);
        }
        continue;
      }
      out.push(line);
    }
    return out.join('\n');
  }

  function isTocPage(rawText) {
    if (!rawText) return false;
    const t = String(rawText).trim();
    const firstLine = (t.split('\n').map(function (l) { return l.trim(); }).find(Boolean) || '');
    if (/^(?:\[\d+쪽(?:\s*·\s*OCR)?\]\s*)?(?:[\-–—=•·■□◆◇<\[【\(]+\s*)?(?:\d+[.\)]?\s*)?목\s*차(?:\s*[\-–—=•·■□◆◇>\]】\)]+)?\s*$/.test(firstLine)) {
      return true;
    }
    const hasRomanSections = /[ⅠI]\s*\./.test(t) && /[ⅡII]\s*\./.test(t) && /[ⅢIII]\s*\./.test(t);
    if (hasRomanSections && !FLEX_DATE_RANGE_RE.test(t) && !/구\s*분\s*\|\s*성\s*명/.test(t)) {
      return true;
    }
    return false;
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

  const DATE_TOK_SRC = '(?:(?:19|20)?\\d{2}\\s*[.\\/년]\\s*\\d{1,2}(?:\\s*[.\\/월]\\s*\\d{1,2}\\s*\\.?\\s*일?|\\s*\\.?\\s*월?)?|\\d{4}-\\d{1,2}(?:-\\d{1,2})?)';
  const DATE_END_TOK_SRC = '(?:' + DATE_TOK_SRC + '|현재|재직중|진행중)';
  const FLEX_DATE_RANGE_SRC = '(' + DATE_TOK_SRC + ')\\s*(?:(?:~|∼|–|부터)\\s*(?:\\/\\s*)?|-\\s*(?:\\/\\s*)?)(' + DATE_END_TOK_SRC + ')';
  const FLEX_DATE_RANGE_RE = new RegExp(FLEX_DATE_RANGE_SRC);

  function parseStartOrEndYM(raw, isEnd) {
    if (!raw) return null;
    const s = String(raw).trim();
    if (/(?:현재|재직중|진행중|금일|오늘)/.test(s)) {
      const now = new Date();
      return { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate(), idx: now.getFullYear() * 12 + (now.getMonth() + 1), raw: s, valid: true };
    }
    const m = s.match(/(19\d{2}|20\d{2}|\d{2})\s*[.\-\/년]\s*(\d{1,2})(?:\s*[.\-\/월]\s*(\d{1,2})\s*\.?\s*일?)?/);
    if (!m) return null;
    let year = parseInt(m[1], 10);
    if (m[1].length === 2) {
      year = year >= 70 ? 1900 + year : 2000 + year;
    }
    const month = parseInt(m[2], 10);
    const day = m[3] ? parseInt(m[3], 10) : (isEnd ? 28 : 1);
    const curYear = new Date().getFullYear();
    if (month < 1 || month > 12 || year < 1970 || year > curYear + 5) {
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

  function cleanTableCell(val) {
    return String(val || '')
      .replace(/[ \t]+\/[ \t]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function collapseKoreanSpaces(str) {
    let s = String(str || '').trim();
    if (!s) return '';
    // Collapse 2-4 spaced single Korean syllables e.g. "김 영 상" -> "김영상", "이 사" -> "이사"
    s = s.replace(/([가-힣])(?:[ \t]+([가-힣])){1,3}(?=$|[\s\|,\/\(\)\d])/g, function (match) {
      const parts = match.trim().split(/[ \t]+/);
      if (parts.length >= 2 && parts.every(function (p) { return p.length === 1; })) {
        return parts.join('');
      }
      return match;
    });
    return s;
  }

  function normalizeSpacedNamesInText(text) {
    if (!text) return '';
    return String(text).replace(/(^|[\s\|\t\n])([가-힣])[ \t]+([가-힣])[ \t]+([가-힣])(?=$|[\s\|\t\n,\(\)])/g, '$1$2$3$4');
  }

  function joinCellLinesLocal(lines) {
    const parsers = global.BidReview && global.BidReview.Parsers;
    if (parsers && typeof parsers.joinWrappedCellLines === 'function') {
      return parsers.joinWrappedCellLines(lines);
    }
    const clean = [];
    for (let i = 0; i < (lines || []).length; i += 1) {
      const stripped = String(lines[i] || '')
        .replace(/^[|│┃¦]+|[|│┃¦]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (stripped) clean.push(stripped);
    }
    if (!clean.length) return '';
    if (clean.length === 1) return clean[0];
    if (clean.every(function (l) { return /^[가-힣]$/.test(l); })) return clean.join('');
    let acc = clean[0];
    for (let i = 1; i < clean.length; i += 1) {
      const next = clean[i];
      if (/[-([·\/]$/.test(acc) || /^[)\],.%~]/.test(next)) {
        acc += next;
      } else if (/^[가-힣][)\]]?$/.test(next) && /[가-힣]$/.test(acc)) {
        acc += next;
      } else {
        acc += ' ' + next;
      }
    }
    return acc.replace(/\s+/g, ' ').trim();
  }

  /**
   * 벡터 PDF / 캔버스 OCR에서 추출된 구조화 격자 표(pg.tables)에서 열 헤더를 매핑해 행 객체를 반환한다.
   * fullRowTexts가 병합 셀(rowSpan)을 이미 반영하고 각 셀 내부 줄바꿈이 이어져 있으므로 열 밀림이 발생하지 않는다.
   */
  function extractTableRowsFromGridTables(tables, colSpecs, opts) {
    const o = opts || {};
    if (!Array.isArray(tables) || !tables.length || !Array.isArray(colSpecs) || !colSpecs.length) {
      return { matched: false, rows: [] };
    }
    const minCols = o.minMatchedCols || 3;

    for (let ti = 0; ti < tables.length; ti += 1) {
      const tbl = tables[ti];
      if (!tbl || !Array.isArray(tbl.rows) || tbl.rows.length < 2) continue;

      const maxHeaderScan = Math.min(tbl.rows.length, 4);
      let bestHeader = null;

      for (let startR = 0; startR < maxHeaderScan; startR += 1) {
        for (let span = 1; span <= 3 && startR + span <= tbl.rows.length; span += 1) {
          const matched = {};
          let matchCount = 0;
          for (let r = startR; r < startR + span; r += 1) {
            const row = tbl.rows[r];
            const cells = Array.isArray(row.cells) ? row.cells : [];
            for (let ci = 0; ci < cells.length; ci += 1) {
              const cell = cells[ci];
              const txtNoSpace = String(cell.text || '').replace(/\s+/g, '');
              if (!txtNoSpace) continue;
              for (let si = 0; si < colSpecs.length; si += 1) {
                const spec = colSpecs[si];
                if (!matched[spec.key] && spec.headerRe.test(txtNoSpace)) {
                  // 병합 헤더가 여러 열을 덮으면 하위 행의 단일 열 헤더가 우선되도록 colSpan===1일 때만 즉시 확정
                  const isSingleCol = cell.c0 === cell.c1;
                  if (isSingleCol) {
                    matched[spec.key] = cell.c0;
                    matchCount += 1;
                    break;
                  }
                }
              }
            }
          }
          if (matchCount >= minCols) {
            if (!bestHeader || matchCount > bestHeader.matchCount) {
              bestHeader = { matchCount, matched, headerEndRow: startR + span - 1 };
            }
          }
        }
      }

      if (!bestHeader) continue;

      const colKeys = Object.keys(bestHeader.matched);
      const rows = [];
      for (let r = bestHeader.headerEndRow + 1; r < tbl.rows.length; r += 1) {
        const rowObj = tbl.rows[r];
        const full = Array.isArray(rowObj.fullRowTexts) ? rowObj.fullRowTexts : [];
        const rawParts = full.map(function (t) { return cleanTableCell(t || ''); }).filter(Boolean);
        if (!rawParts.length) continue;
        const firstNonEmpty = rawParts[0];
        if (/^(?:계|합\s*계|소\s*계)(?:\s|$|\d+\s*명|\d+\s*건)/.test(firstNonEmpty)) break;
        if (o.stopHeadingRe && o.stopHeadingRe.test(rawParts.join(' '))) break;

        const outRow = {};
        colKeys.forEach(function (k) {
          const cIdx = bestHeader.matched[k];
          outRow[k] = cleanTableCell(full[cIdx] || '');
        });
        outRow._rawRowText = rawParts.join(' | ');
        rows.push(outRow);
      }
      if (rows.length > 0) {
        return { matched: true, rows };
      }
    }
    return { matched: false, rows: [] };
  }

  function extractTableRowsFromPdfItems(pdfItems, colSpecs, opts) {
    const o = opts || {};
    if (!Array.isArray(pdfItems) || !pdfItems.length || !Array.isArray(colSpecs) || !colSpecs.length) {
      return { matched: false, rows: [] };
    }

    // 1. Group items into visual lines (y desc, x asc)
    const items = pdfItems.filter(function (it) { return it && typeof it.str === 'string' && it.str.trim().length > 0; })
      .map(function (it) {
        const x = typeof it.x === 'number' ? it.x : 0;
        const y = typeof it.y === 'number' ? it.y : 0;
        const w = typeof it.w === 'number' ? it.w : 0;
        const h = typeof it.h === 'number' ? it.h : 10;
        return { str: it.str, x, y, w, h, cx: x + w / 2 };
      });
    if (!items.length) return { matched: false, rows: [] };

    items.sort(function (a, b) {
      if (Math.abs(a.y - b.y) > 3.5) return b.y - a.y;
      return a.x - b.x;
    });

    const lines = [];
    let curLine = [items[0]];
    let curY = items[0].y;
    for (let i = 1; i < items.length; i += 1) {
      const it = items[i];
      if (Math.abs(it.y - curY) <= 3.5) {
        curLine.push(it);
      } else {
        lines.push({ y: curY, items: curLine.slice().sort(function (a, b) { return a.x - b.x; }) });
        curLine = [it];
        curY = it.y;
      }
    }
    if (curLine.length) {
      lines.push({ y: curY, items: curLine.slice().sort(function (a, b) { return a.x - b.x; }) });
    }

    function lineTextOf(ln) {
      return ln.items.map(function (it) { return it.str; }).join(' ');
    }

    // Optional start heading cutoff
    let startLineIdx = 0;
    if (o.startHeadingRe) {
      for (let i = 0; i < lines.length; i += 1) {
        if (o.startHeadingRe.test(lineTextOf(lines[i]))) {
          startLineIdx = i + 1;
          break;
        }
      }
    }

    // Helper: merge adjacent items on same line within ~14px X-gap into header token chunks
    function mergeLineClusters(lineItems) {
      const clusters = [];
      let cur = null;
      for (let i = 0; i < lineItems.length; i += 1) {
        const it = lineItems[i];
        if (!cur) {
          cur = { items: [it], minX: it.x, maxX: it.x + it.w, y: it.y };
        } else {
          const gap = it.x - cur.maxX;
          const prevStr = (cur.items[cur.items.length - 1].str || '').trim();
          const curStr = (it.str || '').trim();
          const isSpacedKoreanHeader = /^[가-힣]$/.test(prevStr) && /^[가-힣]$/.test(curStr);
          if (gap <= 6 || (gap <= 14 && isSpacedKoreanHeader)) {
            cur.items.push(it);
            cur.maxX = Math.max(cur.maxX, it.x + it.w);
          } else {
            cur.str = cur.items.map(function (t) { return t.str; }).join('');
            cur.cx = (cur.minX + cur.maxX) / 2;
            clusters.push(cur);
            cur = { items: [it], minX: it.x, maxX: it.x + it.w, y: it.y };
          }
        }
      }
      if (cur) {
        cur.str = cur.items.map(function (t) { return t.str; }).join('');
        cur.cx = (cur.minX + cur.maxX) / 2;
        clusters.push(cur);
      }
      return clusters;
    }

    // 2. Find header band (1 to 3 consecutive visual lines) with >= minMatchedCols distinct colSpecs
    const minCols = o.minMatchedCols || 3;
    let bestBand = null;
    for (let i = startLineIdx; i < lines.length; i += 1) {
      if (o.stopHeadingRe && o.stopHeadingRe.test(lineTextOf(lines[i]))) break;
      const winLines = lines.slice(i, Math.min(lines.length, i + 3));
      const allClusters = [];
      winLines.forEach(function (ln) {
        mergeLineClusters(ln.items).forEach(function (cl) {
          allClusters.push({ str: cl.str.replace(/\s+/g, ''), cx: cl.cx, y: cl.y });
        });
      });

      const matched = {};
      let matchCount = 0;
      for (let ci = 0; ci < colSpecs.length; ci += 1) {
        const spec = colSpecs[ci];
        for (let ki = 0; ki < allClusters.length; ki += 1) {
          const cl = allClusters[ki];
          if (spec.headerRe.test(cl.str)) {
            if (!matched[spec.key]) {
              matched[spec.key] = { key: spec.key, cx: cl.cx, y: cl.y };
              matchCount += 1;
            }
            break;
          }
        }
      }
      if (matchCount >= minCols) {
        if (!bestBand || matchCount > bestBand.matchCount) {
          const headerBottomY = Math.min.apply(null, Object.keys(matched).map(function (k) { return matched[k].y; }));
          bestBand = { matchCount, matched, headerBottomY, lineIdx: i };
          if (matchCount === colSpecs.length) break;
        }
      }
    }

    if (!bestBand) return { matched: false, rows: [] };

    // 3. Sort matched columns by cx ascending
    const cols = Object.keys(bestBand.matched).map(function (k) { return bestBand.matched[k]; });
    cols.sort(function (a, b) { return a.cx - b.cx; });

    // 4. Determine body stop Y
    let stopY = -Infinity;
    for (let i = bestBand.lineIdx + 1; i < lines.length; i += 1) {
      const ln = lines[i];
      if (ln.y >= bestBand.headerBottomY - 2) continue;
      const lt = lineTextOf(ln).trim();
      if (o.stopHeadingRe && o.stopHeadingRe.test(lt)) {
        stopY = ln.y;
        break;
      }
      if (/^(?:계|합\s*계|소\s*계)\s*(?:$|\d+\s*명|\d+\s*건)/.test(lt)) {
        stopY = ln.y;
        break;
      }
    }

    // 4B. Collect raw body items & find whitespace-valley column boundaries (prevents midpoint cuts into wide left-aligned columns!)
    const rawBodyItems = [];
    for (let i = 0; i < items.length; i += 1) {
      const it = items[i];
      if (it.y >= bestBand.headerBottomY - 2) continue;
      if (stopY !== -Infinity && it.y <= stopY + 1) continue;
      rawBodyItems.push(it);
    }
    if (!rawBodyItems.length) return { matched: true, rows: [] };

    const dividers = [];
    const binSize = 2;
    for (let idx = 1; idx < cols.length; idx += 1) {
      const leftX = cols[idx - 1].cx;
      const rightX = cols[idx].cx;
      const midX = (leftX + rightX) / 2;
      const spanW = rightX - leftX;
      if (spanW < 12) {
        dividers.push(midX);
        continue;
      }
      const nBins = Math.ceil(spanW / binSize);
      const occ = new Int32Array(nBins);
      for (let bi = 0; bi < rawBodyItems.length; bi += 1) {
        const it = rawBodyItems[bi];
        const ix1 = it.x;
        const ix2 = it.x + Math.max(2, it.w);
        if (ix2 <= leftX || ix1 >= rightX) continue;
        const bStart = Math.max(0, Math.floor((ix1 - leftX) / binSize));
        const bEnd = Math.min(nBins - 1, Math.floor((ix2 - leftX) / binSize));
        for (let b = bStart; b <= bEnd; b += 1) occ[b] += 1;
      }

      // Find widest zero-occupancy valley strictly inside [leftX, rightX]
      let bestZeroStart = -1;
      let bestZeroLen = 0;
      let curStart = -1;
      let curLen = 0;
      for (let b = 1; b < nBins - 1; b += 1) {
        if (occ[b] === 0) {
          if (curStart < 0) curStart = b;
          curLen += 1;
          if (curLen > bestZeroLen) {
            bestZeroLen = curLen;
            bestZeroStart = curStart;
          }
        } else {
          curStart = -1;
          curLen = 0;
        }
      }
      if (bestZeroLen >= 2) {
        dividers.push(leftX + (bestZeroStart + bestZeroLen / 2) * binSize);
      } else {
        // Fallback to minimum-occupancy bin closest to midpoint
        let minOcc = Infinity;
        let bestBin = Math.floor(nBins / 2);
        for (let b = 1; b < nBins - 1; b += 1) {
          if (occ[b] < minOcc || (occ[b] === minOcc && Math.abs(b - nBins / 2) < Math.abs(bestBin - nBins / 2))) {
            minOcc = occ[b];
            bestBin = b;
          }
        }
        dividers.push(minOcc === 0 ? (leftX + (bestBin + 0.5) * binSize) : midX);
      }
    }

    const colBounds = cols.map(function (col, idx) {
      const minX = idx === 0 ? -Infinity : dividers[idx - 1];
      const maxX = idx === cols.length - 1 ? Infinity : dividers[idx];
      return { key: col.key, cx: col.cx, minX, maxX };
    });

    // 5. Assign body items to column (keep wide left-aligned items in their starting column!)
    const bodyItems = [];
    for (let i = 0; i < rawBodyItems.length; i += 1) {
      const it = rawBodyItems[i];
      let colKey = colBounds[colBounds.length - 1].key;
      let assigned = false;
      // If item spans more than half of the column containing its left edge, anchor by left edge x
      for (let b = 0; b < colBounds.length; b += 1) {
        const cb = colBounds[b];
        if (it.x >= cb.minX && it.x < cb.maxX) {
          const finiteW = (isFinite(cb.minX) && isFinite(cb.maxX)) ? (cb.maxX - cb.minX) : 0;
          if (finiteW > 0 && it.w > finiteW * 0.5) {
            colKey = cb.key;
            assigned = true;
          }
          break;
        }
      }
      if (!assigned) {
        for (let b = 0; b < colBounds.length; b += 1) {
          if (it.cx >= colBounds[b].minX && it.cx < colBounds[b].maxX) {
            colKey = colBounds[b].key;
            break;
          }
        }
      }
      bodyItems.push(Object.assign({}, it, { colKey }));
    }

    // 6. Pick anchor column with the most valid row anchors
    const anchorKeys = Array.isArray(o.anchorKeys) && o.anchorKeys.length
      ? o.anchorKeys
      : cols.map(function (c) { return c.key; });

    function isValidAnchorValue(key, txt) {
      const clean = collapseKoreanSpaces(txt).replace(/\s+/g, '');
      if (!clean) return false;
      if (key === 'name') {
        const bare = clean.replace(/\([가나다라]\)$/, '');
        return isLikelyKoreanName(bare, { fromLabel: true });
      }
      if (key === 'category') {
        return /^(?:국내|국외|해외)$/.test(clean);
      }
      if (key === 'period') {
        return /(?:19|20)?\d{2}\.\d{1,2}(?:\.\d{1,2})?\.?\s*~/.test(txt);
      }
      if (key === 'grade') {
        return /^(?:가|나|다|라|특급|고급|중급|초급)$/.test(clean);
      }
      if (key === 'rate') {
        return /^(?:\d{1,3}%?)$/.test(clean);
      }
      if (key === 'score') {
        return /^\d{1,3}(?:\(\d+\))?$/.test(clean);
      }
      return clean.length >= 1;
    }

    let bestAnchors = [];
    for (let ai = 0; ai < anchorKeys.length; ai += 1) {
      const aKey = anchorKeys[ai];
      const colItems = bodyItems.filter(function (it) { return it.colKey === aKey; });
      if (!colItems.length) continue;
      colItems.sort(function (a, b) {
        if (Math.abs(a.y - b.y) > 6) return b.y - a.y;
        return a.x - b.x;
      });
      const clusters = [];
      let curCl = [colItems[0]];
      for (let k = 1; k < colItems.length; k += 1) {
        if (Math.abs(colItems[k].y - curCl[curCl.length - 1].y) <= 6) {
          curCl.push(colItems[k]);
        } else {
          clusters.push(curCl);
          curCl = [colItems[k]];
        }
      }
      if (curCl.length) clusters.push(curCl);

      const candYs = [];
      clusters.forEach(function (cl) {
        const txt = cl.map(function (t) { return t.str; }).join(' ');
        if (isValidAnchorValue(aKey, txt)) {
          const avgY = cl.reduce(function (acc, t) { return acc + t.y; }, 0) / cl.length;
          candYs.push(avgY);
        }
      });
      if (candYs.length > bestAnchors.length) {
        bestAnchors = candYs;
      }
    }

    if (!bestAnchors.length) return { matched: true, rows: [] };
    bestAnchors.sort(function (a, b) { return b - a; });

    // Compute median gap between anchors to cap first/last row Voronoi extent
    let maxHalfH = 45;
    if (bestAnchors.length >= 2) {
      const gaps = [];
      for (let i = 1; i < bestAnchors.length; i += 1) {
        gaps.push(bestAnchors[i - 1] - bestAnchors[i]);
      }
      gaps.sort(function (a, b) { return a - b; });
      const medianGap = gaps[Math.floor(gaps.length / 2)];
      maxHalfH = Math.max(18, Math.min(80, medianGap * 0.65));
    }

    // 7. Assign each body item to nearest anchor Y (Voronoi)
    const rowBuckets = bestAnchors.map(function () { return {}; });
    bodyItems.forEach(function (it) {
      let bestIdx = 0;
      let bestDist = Math.abs(it.y - bestAnchors[0]);
      for (let r = 1; r < bestAnchors.length; r += 1) {
        const d = Math.abs(it.y - bestAnchors[r]);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = r;
        }
      }
      if ((bestIdx === 0 || bestIdx === bestAnchors.length - 1) && bestDist > maxHalfH) return;
      const b = rowBuckets[bestIdx];
      if (!b[it.colKey]) b[it.colKey] = [];
      b[it.colKey].push(it);
    });

    // 8. Join items inside each cell cleanly (y desc, x asc)
    const rows = rowBuckets.map(function (bucket) {
      const row = {};
      const allRowParts = [];
      colBounds.forEach(function (cb) {
        const cellItems = bucket[cb.key] || [];
        if (!cellItems.length) {
          row[cb.key] = '';
          return;
        }
        cellItems.sort(function (a, b) {
          if (Math.abs(a.y - b.y) > 3.5) return b.y - a.y;
          return a.x - b.x;
        });
        const cellLines = [];
        let curLineStr = '';
        for (let i = 0; i < cellItems.length; i += 1) {
          const cur = cellItems[i];
          if (i === 0) {
            curLineStr = cur.str;
          } else {
            const prev = cellItems[i - 1];
            if (Math.abs(cur.y - prev.y) > 3.5) {
              if (curLineStr.trim()) cellLines.push(curLineStr.trim());
              curLineStr = cur.str;
            } else {
              const gap = cur.x - (prev.x + prev.w);
              curLineStr += (gap > 2 && !curLineStr.endsWith(' ') && !cur.str.startsWith(' ')) ? (' ' + cur.str) : cur.str;
            }
          }
        }
        if (curLineStr.trim()) cellLines.push(curLineStr.trim());
        const cleaned = joinCellLinesLocal(cellLines);
        row[cb.key] = cleaned;
        if (cleaned) allRowParts.push(cleaned);
      });
      row._rawRowText = allRowParts.join(' | ');
      return row;
    }).filter(function (r) { return !!r._rawRowText; });

    return { matched: true, rows };
  }

  const EDUCATION_KEYWORDS = [
    '졸업증명서', '졸업증명', '졸업장', '학력증명서', '학위수여증명서', '학위수여증명',
    '학위증명서', '학위증명', '학위수여', '학위기', '최종학력증명서', '졸업예정증명서',
    '수료증명서', '수료증명', '학위번호', '졸업번호', '졸업일자', '학위수여일',
    '학사학위', '석사학위', '박사학위', '학위를 수여함', '학위를 수여',
    '졸업하였음을 증명', '졸업함을 증명', '졸업하였음을', '수료하였음을 증명',
    'CERTIFICATE OF GRADUATION', 'DEGREE CERTIFICATE', 'CERTIFICATE OF DEGREE',
    'DIPLOMA', 'BACHELOR', 'MASTER'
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
    // Combo check: 대학교/대학원/대학/UNIVERSITY/COLLEGE + 졸업/학위/수료/총장/학장 on same page (outside TOC/이력사항/조직표)
    const header = text.slice(0, 180);
    const isNonCertHeader = /(?:참\s*여\s*인\s*력\s*이\s*력|개\s*인\s*별\s*이\s*력|이\s*력\s*사\s*항|조\s*직\s*및\s*인\s*원|자\s*기\s*평\s*가\s*서|참\s*여\s*인\s*력\s*총\s*괄)/.test(header);
    if (!isNonCertHeader) {
      const hasUniv = /(?:대\s*학\s*교|대\s*학\s*원|대\s*학|UNIVERSITY|COLLEGE)/i.test(text);
      const hasGrad = /(?:졸\s*업|학\s*위|수\s*료|총\s*장|학\s*장|증명합니다|수여함)/i.test(text);
      if (hasUniv && hasGrad) return '졸업/학위 문구(대학교·총장 등)';
    }
    return '';
  }

  function pageHasPersonName(pageText, name) {
    if (!pageText || !name) return false;
    if (pageText.indexOf(name) >= 0) return true;
    const spaced = name.split('').map(function (c) {
      return c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }).join('\\s*');
    return new RegExp(spaced).test(pageText);
  }

  function isSummaryOnlyPersonnelPage(pageText) {
    if (!pageText) return false;
    const head = pageText.slice(0, 220);
    const isSummary = /(?:참\s*여\s*인\s*력\s*이\s*력|개\s*인\s*별\s*이\s*력|이\s*력\s*사\s*항|조\s*직\s*및\s*인\s*원|자\s*기\s*평\s*가\s*서|참\s*여\s*인\s*력\s*총\s*괄|수\s*행\s*사\s*업\s*현\s*황)/.test(head);
    if (!isSummary) return false;
    const hasExplicitCert = /(?:졸\s*업\s*증\s*명|학\s*위\s*증\s*명|학\s*위\s*수\s*여\s*증\s*명|학\s*력\s*증\s*명|학\s*위\s*기|졸\s*업\s*장|수\s*료\s*증\s*명|경\s*력\s*증\s*명|경\s*력\s*확\s*인\s*서|재\s*직\s*증\s*명|사\s*업\s*장\s*가\s*입\s*자\s*명\s*부)/.test(pageText);
    return !hasExplicitCert;
  }

  function extractCareerCertPeriodForPerson(allPages, personName, people, utils) {
    const careerRe = /(?:경\s*력\s*증\s*명\s*서|경\s*력\s*확\s*인\s*서|SW\s*기\s*술\s*자\s*경\s*력|소\s*프\s*트\s*웨\s*어\s*기\s*술\s*자\s*경\s*력)/i;
    const matchedSlices = [];

    for (let pi = 0; pi < (allPages || []).length; pi += 1) {
      const pg = allPages[pi];
      const txt = pg.text || '';
      if (!txt || isSummaryOnlyPersonnelPage(txt)) continue;
      if (!careerRe.test(txt)) continue;
      if (!pageHasPersonName(txt, personName)) continue;

      const normTxt = normalizeSpacedNamesInText(txt);
      const otherNames = (people || []).filter(function (op) {
        return op.name !== personName && normTxt.indexOf(op.name) >= 0;
      });
      if (otherNames.length === 0) {
        matchedSlices.push(normTxt);
      } else {
        const idx = normTxt.indexOf(personName);
        if (idx >= 0) {
          let start = 0;
          let end = normTxt.length;
          otherNames.forEach(function (op) {
            let oPos = normTxt.indexOf(op.name);
            while (oPos >= 0) {
              if (oPos < idx && oPos > start) start = oPos;
              if (oPos > idx && oPos < end) end = oPos;
              oPos = normTxt.indexOf(op.name, oPos + op.name.length);
            }
          });
          matchedSlices.push(normTxt.slice(start, end));
        }
      }
    }

    if (!matchedSlices.length) {
      return { found: false, totalMonths: 0, text: '' };
    }

    const exclLineRe = /(?:발급일|발행일|작성일|생년월일|주민등록번호|공고일|유효기간|만료일)/;
    const explicitDurRe = /(?:총\s*경\s*력|총\s*근\s*무|근\s*무\s*기\s*간|재\s*직\s*기\s*간|경\s*력\s*기\s*간|합\s*계)(?:\s*기\s*간)?\s*[:：|\(]?\s*(?:(\d{1,2})\s*년(?:\s*(\d{1,2})\s*개월)?|(\d{1,3})\s*개월)/g;
    const now = new Date();
    const curAbs = now.getFullYear() * 12 + (now.getMonth() + 1);
    const certRangeRe = /(20\d{2}|19\d{2})\s*[.\-\/년]\s*(\d{1,2})(?:\s*[.\-\/월]\s*\d{1,2}\s*\.?\s*일?)?\s*(?:~|∼|〜|–|—|−|-|부터)\s*(?:(20\d{2}|19\d{2})\s*[.\-\/년]\s*(\d{1,2})(?:\s*[.\-\/월]\s*\d{1,2}\s*\.?\s*일?)?|(현\s*재|재\s*직\s*중|금\s*일|계\s*속))/g;

    let explicitMaxMonths = 0;
    const intervals = [];

    for (let si = 0; si < matchedSlices.length; si += 1) {
      const cleanLines = matchedSlices[si].split(/\r?\n/).filter(function (l) {
        return l.trim() && !exclLineRe.test(l);
      });
      const cleanText = cleanLines.join('\n');

      explicitDurRe.lastIndex = 0;
      let dm;
      while ((dm = explicitDurRe.exec(cleanText)) !== null) {
        let mo = 0;
        if (dm[1]) mo = parseInt(dm[1], 10) * 12 + (dm[2] ? parseInt(dm[2], 10) : 0);
        else if (dm[3]) mo = parseInt(dm[3], 10);
        if (mo > 0 && mo <= 600 && mo > explicitMaxMonths) explicitMaxMonths = mo;
      }

      certRangeRe.lastIndex = 0;
      let rm;
      while ((rm = certRangeRe.exec(cleanText)) !== null) {
        const sy = parseInt(rm[1], 10);
        const sm = parseInt(rm[2], 10);
        if (sm < 1 || sm > 12) continue;
        const startAbs = sy * 12 + sm;
        let endAbs = -1;
        if (rm[3] && rm[4]) {
          const ey = parseInt(rm[3], 10);
          const em = parseInt(rm[4], 10);
          if (em < 1 || em > 12) continue;
          endAbs = ey * 12 + em;
        } else if (rm[5]) {
          endAbs = curAbs;
        }
        if (endAbs >= startAbs && (endAbs - startAbs + 1) <= 600) {
          intervals.push([startAbs, endAbs]);
        }
      }
    }

    if (explicitMaxMonths > 0) {
      return { found: true, totalMonths: explicitMaxMonths, text: formatMonthsKo(explicitMaxMonths) };
    }
    if (intervals.length > 0) {
      intervals.sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
      const merged = [intervals[0].slice()];
      for (let ii = 1; ii < intervals.length; ii += 1) {
        const cur = intervals[ii];
        const prev = merged[merged.length - 1];
        if (cur[0] <= prev[1] + 1) {
          if (cur[1] > prev[1]) prev[1] = cur[1];
        } else {
          merged.push(cur.slice());
        }
      }
      const total = merged.reduce(function (sum, iv) { return sum + (iv[1] - iv[0] + 1); }, 0);
      if (total > 0) {
        return { found: true, totalMonths: total, text: formatMonthsKo(total) };
      }
    }
    return { found: true, totalMonths: 0, text: '' };
  }

  const docPagesNormCache = new WeakMap();

  function getDocPagesNormalized(doc) {
    if (!doc) return [];
    const rawPages = Array.isArray(doc.pages) && doc.pages.length
      ? doc.pages
      : [{ pageNumber: 1, text: doc.text || '', hasEmbeddedImage: false }];
    const firstLen = rawPages[0] && rawPages[0].text ? rawPages[0].text.length : 0;
    const lastPage = rawPages[rawPages.length - 1];
    const lastLen = lastPage && lastPage.text ? lastPage.text.length : 0;
    const sig = `${(doc.text || '').length}|${rawPages.length}|${doc.ocrApplied ? 1 : 0}|${(doc.ocrPages && doc.ocrPages.length) || 0}|${firstLen}|${lastLen}`;
    const cached = docPagesNormCache.get(doc);
    if (cached && cached.sig === sig) {
      return cached.pages;
    }
    const pages = rawPages.map(function (pg) {
      return {
        doc,
        fileName: doc.fileName || '',
        pageNumber: pg.pageNumber || 1,
        rawText: pg.text || '',
        text: stripTocBlock(pg.text || ''),
        hasEmbeddedImage: !!pg.hasEmbeddedImage,
        isScanned: !!pg.isScanned,
        ocrApplied: !!pg.ocrApplied,
        pdfItems: Array.isArray(pg.pdfItems) ? pg.pdfItems : null,
        tables: Array.isArray(pg.tables) ? pg.tables : null
      };
    });
    docPagesNormCache.set(doc, { sig, pages });
    return pages;
  }

  function extractPersonResumeBlocks(combinedBody, people) {
    const blocks = {};
    if (!combinedBody || !people || !people.length) return blocks;
    const normBody = normalizeSpacedNamesInText(combinedBody);
    let startSearch = normBody.search(/(?:참\s*여\s*인\s*력\s*이\s*력|개\s*인\s*별\s*이\s*력|기\s*술\s*자\s*이\s*력|이\s*력\s*사\s*항|상\s*세\s*경\s*력)/);
    let hasResumeHeader = startSearch >= 0;
    if (startSearch < 0) {
      const org2M = normBody.match(/2\s*[.\)]\s*사\s*업\s*수\s*행\s*조\s*직/);
      if (org2M) {
        startSearch = org2M.index + org2M[0].length;
        hasResumeHeader = true;
      }
    }
    const baseText = startSearch >= 0 ? normBody.slice(startSearch) : normBody;
    const majorStopRe = /\n\s*(?:\[?\s*별지\s*제?\s*(?:[4-9]|\d{2})\s*호|자\s*기\s*평\s*가\s*서|사\s*업\s*책\s*임\s*자\s*\(\s*PM\s*\)\s*수\s*행\s*사\s*업|확\s*인\s*[·‧ㆍ]?\s*서\s*약|주요사업실적|유사용역\s*수행실적\s*총괄|용역이행실적증명서|실적증명서|이행실적증명서|수행실적증명서|경영상태|신용평가등급확인서|행정처분확인서|재\s*직\s*증\s*명\s*서|4\s*대\s*(?:사회\s*)?보험|사\s*업\s*장\s*가\s*입\s*자\s*명\s*부|경\s*력\s*증\s*명\s*서|자\s*격\s*증\s*사\s*본|졸\s*업\s*증\s*명\s*서|학\s*력\s*증\s*명\s*서|학\s*위\s*수\s*여\s*증\s*명\s*서)/;

    // Collect anchor positions ONLY inside the resume section when an 이력사항 heading exists
    const anchors = people.map(function (p) {
      const labelRe = new RegExp('(?:성\\s*명|이\\s*름)\\s*[:：\\|\\t\\n]?\\s*' + p.name + '(?:\\s*\\([가나다라]\\))?');
      const lm = baseText.match(labelRe);
      if (lm) {
        return { name: p.name, text: baseText, pos: lm.index };
      }
      if (hasResumeHeader) {
        // Strictly do not fall back before the resume section heading!
        return null;
      }
      const pos = baseText.indexOf(p.name);
      return pos >= 0 ? { name: p.name, text: baseText, pos } : null;
    }).filter(Boolean);

    anchors.sort(function (a, b) { return a.pos - b.pos; });
    for (let i = 0; i < anchors.length; i += 1) {
      const cur = anchors[i];
      let endPos = Math.min(cur.text.length, cur.pos + 20000);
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
    const rangeRe = new RegExp(FLEX_DATE_RANGE_SRC, 'g');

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
    const topSlice = firstRangeIndex >= 0 ? text.slice(0, firstRangeIndex) : text.slice(0, 450);

    // Extract top stated work career ("해당분야 근무경력 | 16년 11개월") and cumulative ("참여기간 (과업참여누적) | 203개월")
    let topWorkMonths = null;
    let topWorkText = '';
    const statedYM = topSlice.match(/(?:해당\s*분야\s*)?(?:총\s*)?(?:근\s*무\s*경\s*력|경\s*력(?:\s*기\s*간)?)\s*[:：\|]?\s*(\d{1,2})\s*년(?:\s*(\d{1,2})\s*개월)?/);
    if (statedYM) {
      const sy = parseInt(statedYM[1], 10);
      const sm = statedYM[2] ? parseInt(statedYM[2], 10) : 0;
      topWorkMonths = sy * 12 + sm;
      topWorkText = `${sy}년 ${sm}개월`;
    } else {
      const statedMon = topSlice.match(/(?:해당\s*분야\s*)?(?:총\s*)?(?:근\s*무\s*경\s*력|경\s*력(?:\s*기\s*간)?)\s*[:：\|]?\s*(\d{1,3})\s*개월/);
      if (statedMon) {
        topWorkMonths = parseInt(statedMon[1], 10);
        topWorkText = `${topWorkMonths}개월`;
      } else {
        const gradeLineMatch = topSlice.match(/(?:특급|고급|중급|초급)[^\n]{0,25}?(\d{1,2})\s*년(?:\s*(\d{1,2})\s*개월)?/);
        if (gradeLineMatch) {
          const sy = parseInt(gradeLineMatch[1], 10);
          const sm = gradeLineMatch[2] ? parseInt(gradeLineMatch[2], 10) : 0;
          topWorkMonths = sy * 12 + sm;
          topWorkText = `${sy}년 ${sm}개월`;
        }
      }
    }

    let topCumulMonths = null;
    const cumulMatch = topSlice.match(/참\s*여\s*기\s*간\s*\(?\s*과\s*업\s*참\s*여\s*누\s*적\s*\)?\s*[:：\|]?\s*(\d{1,3})\s*개월/);
    if (cumulMatch) {
      topCumulMonths = parseInt(cumulMatch[1], 10);
    }

    let topStatedMonths = topWorkMonths != null ? topWorkMonths : topCumulMonths;
    let statedText = topWorkText || (topCumulMonths != null ? `${topCumulMonths}개월` : '');

    // Extract explicit per-row "누적 참여기간 (개월)" sum from career lines after the header
    let explicitRowMonthsSum = 0;
    let explicitRowCount = 0;
    let statedTableSum = null;
    const bodyLines = text.split('\n');
    const rowRangeRe = new RegExp(FLEX_DATE_RANGE_SRC);
    for (let li = 0; li < bodyLines.length; li += 1) {
      const ln = bodyLines[li].trim();
      if (!ln) continue;
      if (/^합\s*계(?:\s|$|\|)/.test(ln)) {
        const hm = ln.match(/(\d{1,3})/);
        if (hm) statedTableSum = parseInt(hm[1], 10);
        continue;
      }
      if (/참\s*여\s*기\s*간\s*중\s*복/.test(ln)) continue;
      const rm = ln.match(rowRangeRe);
      if (!rm) continue;
      const afterRange = ln.slice(rm.index + rm[0].length);
      const mm = afterRange.match(/(?:^|[\s\|,])(\d{1,3})\s*개월(?=$|[\s\|,])/);
      if (mm) {
        const val = parseInt(mm[1], 10);
        if (val > 0 && val <= 360) {
          explicitRowMonthsSum += val;
          explicitRowCount += 1;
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
    } else if (topWorkMonths != null && explicitRowCount >= 2) {
      if (Math.abs(topWorkMonths - explicitRowMonthsSum) > 2) {
        status = 'fail';
        issues.push(`경력기간 상이: 상단 근무경력(${formatMonthsKo(topWorkMonths)}=${topWorkMonths}개월) ≠ 이력 누적 합계(${formatMonthsKo(explicitRowMonthsSum)}=${explicitRowMonthsSum}개월)`);
      } else if (topCumulMonths != null && Math.abs(topWorkMonths - topCumulMonths) > 2) {
        status = 'fail';
        issues.push(`경력기간 상이: 상단 근무경력(${formatMonthsKo(topWorkMonths)}=${topWorkMonths}개월) ≠ 상단 누적참여기간(${topCumulMonths}개월)`);
      } else if (statedTableSum != null && Math.abs(topWorkMonths - statedTableSum) > 2) {
        status = 'fail';
        issues.push(`경력기간 상이: 상단 근무경력(${formatMonthsKo(topWorkMonths)}=${topWorkMonths}개월) ≠ 표 합계(${statedTableSum}개월)`);
      } else {
        status = 'ok';
      }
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
    } else if (topWorkMonths != null && explicitRowCount >= 2) {
      summary = `일치 (상단 ${formatMonthsKo(topWorkMonths)} / 이력 누적 ${explicitRowMonthsSum}개월)`;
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
      explicitRowMonthsSum,
      explicitRowCount,
      topWorkMonths,
      topCumulMonths,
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
      .replace(new RegExp(FLEX_DATE_RANGE_SRC, 'g'), '')
      .replace(/[\[\]().,:：·\-_/]/g, '')
      .replace(/\s+/g, '')
      .toLowerCase();
  }

  function parsePeriodSpan(periodStr) {
    if (!periodStr) return null;
    const m = String(periodStr).match(FLEX_DATE_RANGE_RE);
    if (!m) return null;
    const s = parseStartOrEndYM(m[1], false);
    const e = parseStartOrEndYM(m[2], true);
    if (!s || !s.valid || !e || !e.valid || s.idx > e.idx) return null;
    return { sIdx: s.idx, eIdx: e.idx };
  }

  function extractPersonProjectsAndDuplicates(personBlock) {
    const lines = String(personBlock || '').split('\n');
    const projects = [];
    const projKeywordRe = /(?:용역|사업|구축|고도화|개발|유지보수|유지관리|운영|시스템|플랫폼|포털|개편|컨설팅|설계|계획|매입|연구|교육|제작|정비|조사)/;
    const periodRe = new RegExp('(' + FLEX_DATE_RANGE_SRC + ')');
    const skipLineRe = /^(?:성\s*명|이\s*름|소\s*속|직\s*위|직\s*책|기술\s*등급|자\s*격\s*증|학\s*력|재직증명서|경력증명서|4대보험|개인별\s*이력|참여인력\s*이력|본\s*용\s*역\s*참\s*여|합\s*계|경\s*력\s*$|사\s*업\s*명\s*\||\[?\s*별지|목\s*차|※)/;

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
      let period = pMatch ? cleanTableCell(pMatch[1]) : '';
      let client = '';

      if (parts.length >= 2) {
        // Identify which column is title, period, client
        title = parts.find(function (p) { return projKeywordRe.test(p) && !periodRe.test(p); }) || parts[0];
        const clientCand = parts.find(function (p) {
          return p !== title && !periodRe.test(p) && /(?:원|청|부|시|구|군|공사|공단|대학교|은행|재단|협회|센터|연구소|진흥원|한국|국립|서울|경기|부산|지사|본부)$/.test(p);
        });
        if (clientCand) client = clientCand;
      } else {
        title = line.replace(periodRe, '').replace(/\([^)]*(?:억|만|%|담당|PM|PL)[^)]*\)/g, '').trim();
      }
      title = cleanTableCell(title).replace(/^\s*(?:\d+[.\)]|[가-하]\.|[①-⑮]|[\-·•*])\s*/, '').replace(/[|:：,\-]+$/g, '').trim();
      if (title.length < 4 || /^(?:유사\s*사업|수행\s*실적|참여\s*용역|담당\s*업무|주요\s*경력|참여\s*기간\s*중복)/.test(title)) continue;
      // Filter out project-name header lines referencing the bid itself
      if (/정량\s*(?:적\s*)?(?:제안서|보고서)/.test(title)) continue;

      projects.push({ title: title.slice(0, 60), period, client, rawLine: line });
    }

    // Strict duplicate detection: exact normalized title match AND overlapping periods (boundary-touching allowed)
    const clusters = [];
    for (let i = 0; i < projects.length; i += 1) {
      const p = projects[i];
      const norm = strictDupTitleKey(p.title);
      if (norm.length < 4) continue;
      const span = parsePeriodSpan(p.period);
      let matched = null;
      for (let c = 0; c < clusters.length; c += 1) {
        if (clusters[c].norm !== norm) continue;
        // If both have valid disjoint or boundary-touching consecutive periods, treat as separate contracts
        if (span && clusters[c].spans.length > 0) {
          const allDisjoint = clusters[c].spans.every(function (cs) {
            return span.eIdx <= cs.sIdx || cs.eIdx <= span.sIdx;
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

    function isKpHeadingOrNoiseTitle(title) {
      if (!title) return true;
      const compact = String(title).replace(/\s+/g, '');
      if (compact.length < 4) return true;
      if (/(?:핵심(?:투입|참여)?인력|주요(?:투입|참여)?인력|사업책임자)(?:\([^)]{0,12}\))?.*(?:유사|수행실적)/i.test(compact)) return true;
      if (/^(?:유사(?:사업|용역)수행실적|수행실적총괄|사업실적총괄|참여인력유사|PM유사)/i.test(compact)) return true;
      if (/유사사업수행|핵심투입인력|참여인력이력|^서식\d+/i.test(compact)) return true;
      return false;
    }

    function pushKeyProj(personName, proj, isFinalCompleted) {
      const rawTitle = String(proj.title || '');
      const hadOcrTag = /\[OCR\s*추출\]/i.test(rawTitle);
      const cleanTitle = cleanTableCell(rawTitle
        .replace(/\[OCR\s*추출\]/gi, '')
        .replace(/\[\d+쪽[^\]]*\]/g, '')
        .replace(/\(\s*(?:최\s*종[\s\/·]*완\s*료|진\s*행\s*중|완\s*료\s*예\s*정|완\s*료)\s*\)/g, '')
        .replace(/최\s*종[\s\/·]*완\s*료/g, ''));
      if (isKpHeadingOrNoiseTitle(cleanTitle)) return;
      const periodClean = cleanTableCell(proj.period || '');
      const clientClean = cleanTableCell(proj.client || '');
      if (hadOcrTag && !periodClean && !clientClean && (!personName || personName === '핵심인력(PM)')) return;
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
        period: periodClean,
        client: clientClean,
        isFinalCompleted: !!isFinalCompleted
      };
      seenMap.set(key, rec);
      entries.push(rec);
    }

    const kpDedicatedHeadingRe = /(?:(?:핵\s*심\s*(?:투\s*입|참\s*여)?\s*인\s*력|주\s*요\s*(?:투\s*입|참\s*여)\s*인\s*력|사\s*업\s*책\s*임\s*자|핵\s*심\s*인\s*력|\(\s*PM\s*\))[^\n]{0,30}(?:유\s*사\s*(?:사\s*업|용\s*역)|수\s*행\s*실\s*적)|(?:^|\n)\s*(?:\d+[.\)]|[가-하]\.|[■□●○▪▫\-·*])?\s*PM\s*(?:유\s*사\s*(?:사\s*업|용\s*역)|수\s*행\s*실\s*적))/i;
    const isResumePageRe = /(?:참\s*여\s*인\s*력\s*이\s*력|개\s*인\s*별\s*이\s*력|기\s*술\s*자\s*이\s*력|이\s*력\s*사\s*항)/;
    const isResumeContPageRe = /(?:누\s*적\s*참\s*여\s*기\s*간|참\s*여\s*기\s*간\s*중\s*복|해\s*당\s*분\s*야\s*근\s*무\s*경\s*력|본\s*용\s*역\s*참\s*여\s*임\s*무)/;
    const hasResumeBioFieldsRe = /(?:생\s*년\s*월\s*일|최\s*종\s*학\s*력|학\s*교\s*명|본\s*사\s*업\s*참\s*여\s*임\s*무)/;
    const isCertPageRe = /^\s*(?:\[?\s*별지[^\n]*\n)?[^\n]{0,40}(?:용\s*역\s*(?:이\s*행|수\s*행)?\s*실\s*적\s*증\s*명\s*서|실\s*적\s*증\s*명\s*서|경\s*력\s*증\s*명\s*서|재\s*직\s*증\s*명\s*서|4\s*대\s*(?:사회\s*)?보험|졸\s*업\s*증\s*명\s*서|신\s*용\s*평\s*가\s*등\s*급\s*확\s*인\s*서)/;
    const kpSliceStopRe = /\n\s*(?:\[\d+쪽|조\s*직\s*및\s*인\s*원|1\s*[.\)]\s*제\s*안\s*업\s*체|2\s*[.\)]\s*사\s*업\s*수\s*행|자\s*기\s*평\s*가\s*서|사\s*업\s*책\s*임\s*자\s*\(\s*PM\s*\)\s*수\s*행\s*사\s*업|참\s*여\s*인\s*력\s*이\s*력|개\s*인\s*별\s*이\s*력|이\s*력\s*사\s*항|경\s*력\s*사\s*항|용\s*역\s*(?:이\s*행|수\s*행)?\s*실\s*적\s*증\s*명\s*서|실\s*적\s*증\s*명\s*서|경\s*영\s*상\s*태|경\s*영\s*실\s*태|신\s*용\s*평\s*가|행\s*정\s*처\s*분\s*확\s*인\s*서|\[?\s*별지\s*제?\s*(?:[4-9]|\d{2})\s*호)/;
    const finalCompletedRe = /최\s*종[\s\/·]*완\s*료/;

    const kpColSpecs = [
      { key: 'category', headerRe: /^구분$/ },
      { key: 'name', headerRe: /^(?:성명|이름)$/ },
      { key: 'project', headerRe: /(?:용역명|사업명|과업명)/ },
      { key: 'duty', headerRe: /(?:수행.*업무|담당업무)/ },
      { key: 'period', headerRe: /(?:투입기간|수행기간|사업기간|참여기간|기간)/ },
      { key: 'client', headerRe: /(?:발주처|발주기관)/ },
      { key: 'contact', headerRe: /(?:담당자|연락처)/ },
      { key: 'note', headerRe: /(?:비고|완료|상태)/ }
    ];

    function normalizeKpPeriod(raw) {
      const cleaned = cleanTableCell(raw);
      const rm = cleaned.match(FLEX_DATE_RANGE_RE);
      return rm ? rm[0].replace(/\s+/g, ' ').trim() : cleaned;
    }

    function resolvePersonFromText(txt) {
      const collapsed = collapseKoreanSpaces(cleanTableCell(txt));
      const hit = (people || []).find(function (p) { return collapsed.indexOf(p.name) >= 0; });
      if (hit) return hit.name;
      const bare = collapsed.replace(/\([가나다라]\)$/, '').replace(/\s+/g, '');
      if (isLikelyKoreanName(bare, { fromLabel: true })) return bare;
      return '핵심인력(PM)';
    }

    function parseKpFromPipeLines(lines) {
      let headerIdx = -1;
      let colMap = null;
      for (let i = 0; i < lines.length; i += 1) {
        const ln = lines[i].trim();
        if (ln.indexOf('|') < 0) continue;
        const cells = ln.split(/\s*\|\s*/).map(function (c) { return c.replace(/\s+/g, '').trim(); });
        const projIdx = cells.findIndex(function (c) { return /(?:용역명|사업명|과업명)/.test(c); });
        if (projIdx >= 0 && cells.length >= 3) {
          headerIdx = i;
          colMap = {
            nameIdx: cells.findIndex(function (c) { return /^(?:성명|이름)$/.test(c); }),
            projIdx,
            periodIdx: cells.findIndex(function (c) { return /(?:투입기간|수행기간|사업기간|기간)/.test(c); }),
            clientIdx: cells.findIndex(function (c) { return /(?:발주처|발주기관)/.test(c); }),
            noteIdx: cells.findIndex(function (c) { return /(?:비고|상태|완료여부)/.test(c); })
          };
          break;
        }
      }

      if (headerIdx >= 0 && colMap) {
        for (let i = headerIdx + 1; i < lines.length && entries.length < 10; i += 1) {
          const ln = lines[i].trim();
          if (!ln || ln.indexOf('|') < 0) continue;
          const cells = ln.split(/\s*\|\s*/).map(function (c) { return c.trim(); });
          if (cells.length <= colMap.projIdx) continue;
          const rawProj = cleanTableCell(cells[colMap.projIdx]);
          if (!rawProj || /^(?:용\s*역\s*명|사\s*업\s*명|소\s*계|합\s*계|유\s*사\s*사\s*업)/.test(rawProj)) continue;
          const personName = colMap.nameIdx >= 0 && cells[colMap.nameIdx]
            ? resolvePersonFromText(cells[colMap.nameIdx])
            : resolvePersonFromText(ln);
          const period = colMap.periodIdx >= 0 ? normalizeKpPeriod(cells[colMap.periodIdx] || '') : '';
          const client = colMap.clientIdx >= 0 ? cleanTableCell(cells[colMap.clientIdx] || '') : '';
          const noteText = colMap.noteIdx >= 0 ? (cells[colMap.noteIdx] || '') : '';
          const isFinalCompleted = finalCompletedRe.test(noteText + ' ' + rawProj + ' ' + ln);
          pushKeyProj(personName, { title: rawProj, period, client }, isFinalCompleted);
        }
        return entries.length;
      }

      // Headerless pipe rows (e.g. "홍길동 | 스마트 민원포털 구축 사업 | 2022.01 ~ 2023.12 | 행정안전부 | (최종완료)")
      for (let i = 1; i < lines.length && entries.length < 10; i += 1) {
        const ln = lines[i].trim();
        if (!ln || ln.indexOf('|') < 0) continue;
        const cells = ln.split(/\s*\|\s*/).map(function (c) { return cleanTableCell(c); }).filter(Boolean);
        if (cells.length < 2) continue;
        if (/^(?:유사\s*사업|구분|성명|용역명|사업명)/.test(cells[0].replace(/\s+/g, ''))) continue;
        const isFinalCompleted = finalCompletedRe.test(ln);
        const periodCell = cells.find(function (c) { return FLEX_DATE_RANGE_RE.test(c); }) || '';
        const personCell = cells.find(function (c) {
          return (people || []).some(function (p) { return p.name === c; }) || isLikelyKoreanName(c, { fromLabel: true });
        }) || '';
        const projCell = cells.find(function (c) {
          return c !== periodCell && c !== personCell && /(?:용역|사업|구축|고도화|개발|유지보수|유지관리|운영|시스템|플랫폼|포털|개편|컨설팅|설계|계획)/.test(c);
        }) || '';
        const clientCell = cells.find(function (c) {
          return c !== periodCell && c !== personCell && c !== projCell && !/최종|진행중|국내|국외/.test(c) && /(?:원|청|부|시|구|군|공사|공단|대학교|은행|재단|협회|센터|연구소|진흥원|본부|지사)$/.test(c);
        }) || '';
        if (!projCell) continue;
        pushKeyProj(personCell || '핵심인력(PM)', {
          title: projCell,
          period: periodCell ? normalizeKpPeriod(periodCell) : '',
          client: clientCell
        }, isFinalCompleted);
      }
      return entries.length;
    }

    function parseKpFromPlainLines(kpLines) {
      // Merge up to 3 wrapped continuation lines per project row (handles "(최종\n완료)", "18.06.11.~\n18.12.07.")
      const mergedRows = [];
      const rowStartRe = /^(?:국내|국외|해외)\b/;
      for (let i = 1; i < kpLines.length; i += 1) {
        const ln = kpLines[i].trim();
        if (!ln) continue;
        if (/\[OCR\s*추출\]/i.test(ln)) continue;
        if (kpDedicatedHeadingRe.test(ln)) continue;
        if (/^(?:핵\s*심\s*(?:투\s*입|참\s*여)?\s*인\s*력|유\s*사\s*(?:사\s*업|용\s*역)\s*수\s*행)/.test(ln)) continue;
        if (/^(?:유\s*사\s*사\s*업\s*수\s*행\s*실\s*적|구\s*분\s+성\s*명)/.test(ln)) continue;
        const isCont = mergedRows.length > 0 && !rowStartRe.test(ln) && (
          /^(?:완료\)?|진행중\)?|최종|\(최종|\(진행)/.test(ln) ||
          /^(?:19|20)?\d{2}\.\d{1,2}(?:\.\d{1,2})?\.?$/.test(ln) ||
          /^\(\d{2,3}-\d{3,4}-\d{4}\)$/.test(ln) ||
          (!FLEX_DATE_RANGE_RE.test(ln) && !/(?:국내|국외|해외)/.test(ln) && ln.length <= 24)
        );
        if (isCont && mergedRows[mergedRows.length - 1]._merges < 3) {
          mergedRows[mergedRows.length - 1].text += ' ' + ln;
          mergedRows[mergedRows.length - 1]._merges += 1;
        } else {
          mergedRows.push({ text: ln, _merges: 0 });
        }
      }

      for (let i = 0; i < mergedRows.length && entries.length < 10; i += 1) {
        const rowText = mergedRows[i].text;
        const isFinalCompleted = finalCompletedRe.test(rowText);
        const hitPerson = (people || []).find(function (p) { return rowText.indexOf(p.name) >= 0; });
        const hasRowPrefix = rowStartRe.test(rowText);
        const extracted = extractPersonProjectsAndDuplicates(rowText);
        extracted.projects.forEach(function (pr) {
          if (isKpHeadingOrNoiseTitle(pr.title)) return;
          pushKeyProj(hitPerson ? hitPerson.name : '핵심인력(PM)', pr, isFinalCompleted);
        });
      }
    }

    function parseKpSlice(kpSlice) {
      const kpLines = kpSlice.split('\n');
      const hasPipe = kpLines.some(function (l) { return l.indexOf('|') >= 0; });
      const before = entries.length;
      if (hasPipe) {
        parseKpFromPipeLines(kpLines);
      }
      if (entries.length === before) {
        parseKpFromPlainLines(kpLines);
      }
    }

    (docs || []).forEach(function (doc) {
      const hasMultiPages = Array.isArray(doc.pages) && doc.pages.length > 1;
      if (hasMultiPages) {
        const docPages = getDocPagesNormalized(doc);
        docPages.forEach(function (pg) {
          if (entries.length >= 10 || !pg.text) return;
          if (isTocPage(pg.rawText)) return;
          if (isCertPageRe.test(pg.text.slice(0, 220))) return;
          const head300 = pg.text.slice(0, 300);
          const first6Lines = pg.text.split('\n').map(function (l) { return l.trim(); }).filter(Boolean).slice(0, 6).join('\n');
          const hasHeading = kpDedicatedHeadingRe.test(head300) || kpDedicatedHeadingRe.test(first6Lines);
          if (!hasHeading) return;
          // Exclude company-only recent performance pages without dedicated PM/핵심투입인력 heading
          if (/최\s*근\s*\d+\s*개?\s*년\s*간\s*관\s*련\s*사\s*업\s*실\s*적/.test(head300) && !/핵\s*심\s*(?:투\s*입|참\s*여)?\s*인\s*력|PM\s*유\s*사\s*사\s*업/i.test(head300)) {
            return;
          }
          // Exclude resume & resume continuation pages strictly
          if (isResumePageRe.test(pg.text.slice(0, 250)) || isResumeContPageRe.test(pg.text.slice(0, 450))) return;
          if (hasResumeBioFieldsRe.test(pg.text.slice(0, 450)) && !kpDedicatedHeadingRe.test(pg.text.slice(0, 180))) return;

          // Reject divider pages (간지) with no table structure or row data
          const withoutHeading = pg.text
            .replace(new RegExp(kpDedicatedHeadingRe.source, 'gi'), '')
            .replace(/(?:핵\s*심\s*(?:투\s*입|참\s*여)?\s*인\s*력[^\n]{0,25}(?:유\s*사|수\s*행\s*실\s*적)?)/gi, '')
            .replace(/\[OCR\s*추출\]/gi, '')
            .replace(/\[\d+쪽[^\]]*\]/g, '')
            .replace(/\s+/g, '');
          const hasRichPdfItems = pg.pdfItems && pg.pdfItems.length >= 15;
          const hasTableOrRowEvidence = (pg.tables && pg.tables.length > 0)
            || hasRichPdfItems
            || pg.text.indexOf('|') >= 0
            || /(?:용\s*역\s*명|사\s*업\s*명|투\s*입\s*기\s*간|발\s*주\s*처|담\s*당\s*업\s*무|구\s*분\s+성\s*명)/.test(pg.text)
            || FLEX_DATE_RANGE_RE.test(pg.text)
            || /(?:^|\n)\s*(?:국내|국외|해외)\b/.test(pg.text);
          if (!hasTableOrRowEvidence) return;
          if (withoutHeading.length < 30 && !hasRichPdfItems) return;

          const hm = pg.text.match(kpDedicatedHeadingRe);
          let kpSlice = pg.text.slice(hm ? hm.index : 0, (hm ? hm.index : 0) + 4000);
          const stopM = kpSlice.slice(30).match(kpSliceStopRe);
          if (stopM) kpSlice = kpSlice.slice(0, 30 + stopM.index);

          if (!seenMatchedPage.has(pg.pageNumber)) {
            seenMatchedPage.add(pg.pageNumber);
            matchedPages.push(pg.pageNumber);
          }

          // Path A0: Exact structured grid tables from PDF vector borders or grid-guided OCR (rowSpan/colSpan preserved!)
          if (pg.tables && pg.tables.length > 0) {
            const gTbl = extractTableRowsFromGridTables(pg.tables, kpColSpecs, {
              minMatchedCols: 3,
              stopHeadingRe: /(?:조\s*직\s*및\s*인\s*원|1\s*[.\)]\s*제\s*안\s*업\s*체|참\s*여\s*인\s*력\s*이\s*력|자\s*기\s*평\s*가\s*서)/
            });
            if (gTbl.matched && gTbl.rows.length > 0) {
              gTbl.rows.forEach(function (row) {
                if (entries.length >= 10) return;
                const projTitle = cleanTableCell(row.project || '');
                if (!projTitle || projTitle.length < 4 || /^(?:용역명|사업명|소계|합계)/.test(projTitle.replace(/\s+/g, ''))) return;
                const pName = row.name ? resolvePersonFromText(row.name) : resolvePersonFromText(row._rawRowText || '');
                const period = normalizeKpPeriod(row.period || '');
                const client = cleanTableCell(row.client || '');
                const isFinalCompleted = finalCompletedRe.test((row.note || '') + ' ' + projTitle + ' ' + (row._rawRowText || ''));
                pushKeyProj(pName, { title: projTitle, period, client }, isFinalCompleted);
              });
              if (entries.length > 0) return;
            }
          }

          // Path A: PDF geometric X/Y table reconstruction when pdfItems are available
          if (pg.pdfItems && pg.pdfItems.length > 0) {
            const tbl = extractTableRowsFromPdfItems(pg.pdfItems, kpColSpecs, {
              anchorKeys: ['name', 'category', 'period'],
              minMatchedCols: 3,
              startHeadingRe: kpDedicatedHeadingRe,
              stopHeadingRe: /(?:조\s*직\s*및\s*인\s*원|1\s*[.\)]\s*제\s*안\s*업\s*체|참\s*여\s*인\s*력\s*이\s*력|자\s*기\s*평\s*가\s*서)/
            });
            if (tbl.matched && tbl.rows.length > 0) {
              tbl.rows.forEach(function (row) {
                if (entries.length >= 10) return;
                const projTitle = cleanTableCell(row.project || '');
                if (!projTitle || projTitle.length < 4 || /^(?:용역명|사업명|소계|합계)/.test(projTitle.replace(/\s+/g, ''))) return;
                const pName = row.name ? resolvePersonFromText(row.name) : resolvePersonFromText(row._rawRowText || '');
                const period = normalizeKpPeriod(row.period || '');
                const client = cleanTableCell(row.client || '');
                const isFinalCompleted = finalCompletedRe.test((row.note || '') + ' ' + projTitle + ' ' + (row._rawRowText || ''));
                pushKeyProj(pName, { title: projTitle, period, client }, isFinalCompleted);
              });
              return;
            }
          }

          // Path B / C: HWPX pipe table or plain/OCR text
          parseKpSlice(kpSlice);
        });
      } else {
        // Single-page / virtual docs (HWP / HWPX / test docs): strictly slice dedicated heading outside 이력사항 & TOC
        const body = stripTocBlock(doc.text || '');
        const kpGlobalRe = new RegExp(kpDedicatedHeadingRe.source, 'gi');
        let kh;
        while ((kh = kpGlobalRe.exec(body)) !== null && entries.length < 10) {
          const prevCtx = body.slice(Math.max(0, kh.index - 220), kh.index);
          if (isResumePageRe.test(prevCtx) && !/(?:총\s*괄\s*표|참\s*여\s*인\s*력\s*현\s*황|\[\d+쪽)/.test(prevCtx.slice(-120))) {
            continue;
          }
          let kpSlice = body.slice(kh.index, kh.index + 4000);
          const stopM = kpSlice.slice(30).match(kpSliceStopRe);
          if (stopM) kpSlice = kpSlice.slice(0, 30 + stopM.index);
          // Skip TOC-style single-line mentions with no table content
          const afterHeading = kpSlice.slice(kh[0].length).replace(/\s+/g, '');
          if (afterHeading.length < 30) continue;
          const beforeCount = entries.length;
          parseKpSlice(kpSlice);
          if (entries.length > beforeCount && !seenMatchedPage.has(1)) {
            seenMatchedPage.add(1);
            matchedPages.push(1);
          }
        }
      }
    });

    // If ANY project in the dedicated section carries (최종완료), ONLY require/verify those!
    const hasFinalCompletedFilter = entries.some(function (e) { return e.isFinalCompleted; });

    // Cross-check evidence attachment for required projects
    const evMarkers = ['용역수행실적증명서', '용역이행실적증명서', '용역실적증명서', '실적증명서', '이행실적증명서', '수행실적증명서', 'SW기술자 경력확인서', '소프트웨어기술자 경력확인서', '경력확인서', '경력증명서', '참여확인서', '이행확인서', '계약서'];
    const utilsForEv = getUtils();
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

      // B. Body check around evidence certificate markers (whitespace-tolerant, forward 800 chars, skip summary table)
      for (let i = 0; i < bodyTexts.length && !evidenceFound; i += 1) {
        const txt = bodyTexts[i].body;
        for (let emi = 0; emi < evMarkers.length && !evidenceFound; emi += 1) {
          const marker = evMarkers[emi];
          const markerRe = (utilsForEv && typeof utilsForEv.toFlexKoreanRegex === 'function')
            ? new RegExp(utilsForEv.toFlexKoreanRegex(marker).source, 'gi')
            : new RegExp(marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
          let mm;
          while ((mm = markerRe.exec(txt)) !== null && !evidenceFound) {
            const pos = mm.index;
            let prevStart = Math.max(0, pos - 120);
            const rawPrev = txt.slice(prevStart, pos);
            const lastPgIdx = rawPrev.lastIndexOf('쪽]');
            const prevSlice = lastPgIdx >= 0 ? rawPrev.slice(lastPgIdx + 2) : rawPrev;
            const win = txt.slice(pos, Math.min(txt.length, pos + 800));
            // Do not match inside the summary table itself or TOC lines on the same page
            if (/(?:유사사업\s*수행실적\s*(?:총괄|목록)|핵심투입인력)/.test(prevSlice) && /실적증명서/.test(marker)) {
              continue;
            }
            if (/유사사업\s*수행실적\s*(?:총괄|목록)/.test(win.slice(0, 80)) && marker === '실적증명서') {
              continue;
            }
            const winNoSpace = win.replace(/\s+/g, '');
            const matchedToks = tokens.filter(function (t) { return win.indexOf(t) >= 0 || winNoSpace.indexOf(t) >= 0; });
            if (tokens.length && matchedToks.length >= minNeeded) {
              evidenceFound = true;
              evidenceType = marker;
              evidenceDetail = `${bodyTexts[i].doc.fileName}: ${matchedToks.join(', ')} 확인`;
            }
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

  function analyzePersonnelOrgChart(docs, people) {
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

    // Build participant name set to prevent names (e.g. "이채은 분과") from being misread as teams
    const personNameSet = new Set();
    (people || []).forEach(function (p) {
      if (p && p.name) personNameSet.add(String(p.name).replace(/\s+/g, ''));
    });
    const inlineRankNameRe = /(?:대표|이사|실장|팀장|부장|차장|과장|대리|사원|주임|연구원|책임|선임)\s+([가-힣]{2,4})\s*\([가나다라]\)/g;
    const labeledNameRe = /(?:성\s*명|이\s*름)\s*[:：|]?\s*([가-힣]{2,4})(?=\s*(?:\([가나다라]\)|[|\n]|$))/g;
    matchedPages.forEach(function (pg) {
      let m;
      inlineRankNameRe.lastIndex = 0;
      while ((m = inlineRankNameRe.exec(pg.text)) !== null) personNameSet.add(m[1]);
      labeledNameRe.lastIndex = 0;
      while ((m = labeledNameRe.exec(pg.text)) !== null) {
        if (!NAME_STOPWORDS.has(m[1])) personNameSet.add(m[1]);
      }
    });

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

    const academicMajorRe = /(?:학과|학부|전공|어과|문과|이과|예과|본과|교과|공과|농과|의과|약과|법과|경영과|경제과|간호과|디자인과|건축과|조경과|회화과|조소과|음악과|미술과|체육과|교육과|지리과|물리과|화학과|생물과|수학과|통계과|전자과|기계과|토목과|산림과|원예과|관광과|식품과|영양과|아동과|국문과|영문과|중문과|일문과|불문과|독문과|사학과|철학과|컴공과)$/;
    const univMajorStripRe = /[가-힣A-Za-z]+(?:대학교|대학원|여자대학교|과학기술원|공과대학|전문대학|대학)\s*(?:\([^)\n]{1,35}\)|[가-힣]{1,14}(?:학과|학부|전공|어과|문과|공과|농과|과))/g;
    const univCtxRe = /(?:대학교|대학원|졸업|학사|석사|박사|수료|전공)/;
    const personRankCellRe = /^(?:대표|이사|실장|팀장|부장|차장|과장|대리|사원|주임|연구원|책임|선임)\s+[가-힣]{2,4}(?:\s*\([가나다라]\))?$/;
    const skipHeaderColRe = /(?:성명|이름|직위|직책|연령|담당업무|자격증|최종학력|학력|전공|등급|참여율|투입률|비고|연락처)/;
    const deptHeaderColRe = /(?:분야|부서|팀|소속|구분|분과|조직)/;

    const teamNames = [];
    const seenTeams = new Set();
    // Single horizontal space allowed before "분과" ONLY within the same cell (never across cell boundaries!)
    const teamRe = /(?:^|[\s\|\[\(\,:：>→])([가-힣A-Za-z0-9\/·]{1,16}(?:본부|사업부|개발부|관리부|운영부|기획부|지원부|기술부|영업부|연구부|부문|그룹|팀|실|센터|파트|추진단|자문단|사업단|지원단|전담단|개발단|지원반|운영반|전담반|연구소|분과|부|과)|[가-힣A-Za-z0-9\/·]{2,16}[ ]분과|PMO|TFT|QA\/QC|QA|QC)(?=$|[\s\|\]\),:：>→])/g;
    const pureSuffixRe = /^(?:본부|팀|실|센터|파트|그룹|부문|단|반)$/;

    function scanCellForTeams(rawCell) {
      const cleanedRaw = collapseSpacedKoreanCell(String(rawCell || ''));
      if (!cleanedRaw) return;
      if (personRankCellRe.test(cleanedRaw.trim())) return;
      const strippedCell = cleanedRaw.replace(univMajorStripRe, ' ').trim();
      if (!strippedCell) return;
      const isUnivContext = univCtxRe.test(cleanedRaw);

      let tm;
      teamRe.lastIndex = 0;
      while ((tm = teamRe.exec(strippedCell)) !== null) {
        const cand = tm[1].trim();
        const compact = cand.replace(/\s+/g, '');
        if (!cand || seenTeams.has(cand) || teamStopWords.has(cand) || teamStopWords.has(compact)) continue;
        if (/^\d+(?:부|팀|실|센터|파트|과)$/.test(compact)) continue;
        if (/^(?:PMO|TFT|QA\/QC|QA|QC)$/.test(cand)) {
          seenTeams.add(cand);
          teamNames.push(cand);
          continue;
        }
        if (cand.length < 2) continue;
        if (/[부실과]$/.test(cand) && cand.length < 3) continue;
        if (academicMajorRe.test(compact)) continue;
        if (isUnivContext && /(?:과|부|학부|학과)$/.test(compact)) continue;
        if (/(?:사실|실적|명부|등기부|일부|각부|첨부|세부|여부|정부|내부|외부|전부|현실|부실|실무|실시|실행|과실|손실|결과|성과|효과|통과|초과|경과|학과|과업|과제)$/.test(compact)) continue;
        if (/(?:부서명|팀명|수행부|담당부|제출부)$/.test(compact)) continue;
        // Reject participant names combined with department suffix (e.g. "이채은 분과", "김영상 팀")
        const stem = cand.replace(/\s*(?:분과|본부|사업부|부문|그룹|팀|실|센터|파트|단|반|부|과)$/, '').replace(/\s+/g, '');
        if (personNameSet.has(compact) || personNameSet.has(stem)) continue;
        let containsRosterName = false;
        personNameSet.forEach(function (nm) {
          if (nm.length >= 2 && compact.indexOf(nm) >= 0) containsRosterName = true;
        });
        if (containsRosterName) continue;
        if (stem.length >= 3 && isLikelyKoreanName(stem)) continue;

        seenTeams.add(cand);
        teamNames.push(cand);
      }
    }

    function getGridRowStrings(rowObj) {
      if (!rowObj) return [];
      if (Array.isArray(rowObj)) {
        return rowObj.map(function (c) {
          if (typeof c === 'string') return c;
          if (c && typeof c.text === 'string') return c.text;
          return String(c || '');
        });
      }
      if (Array.isArray(rowObj.fullRowTexts)) {
        return rowObj.fullRowTexts.map(function (t) { return String(t || ''); });
      }
      if (Array.isArray(rowObj.cells)) {
        return rowObj.cells.map(function (c) { return String((c && c.text) || ''); });
      }
      return [];
    }

    function collectFromGridTable(tbl) {
      if (!tbl || !Array.isArray(tbl.rows) || !tbl.rows.length) return;
      // Check if table has a personnel roster header (성명/학력/전공/등급/참여율)
      let headerRowIdx = -1;
      let keepCols = null;
      for (let ri = 0; ri < Math.min(3, tbl.rows.length); ri += 1) {
        const cells = getGridRowStrings(tbl.rows[ri]).map(function (c) { return String(c || '').replace(/\s+/g, ''); });
        const hasPersonOrMajor = cells.some(function (c) { return /(?:성명|최종학력|학력|전공|참여율|자격증)/.test(c); });
        if (hasPersonOrMajor) {
          headerRowIdx = ri;
          keepCols = [];
          cells.forEach(function (c, ci) {
            if (deptHeaderColRe.test(c) && !skipHeaderColRe.test(c)) keepCols.push(ci);
          });
          if (!keepCols.length && cells.length && !skipHeaderColRe.test(cells[0])) keepCols.push(0);
          break;
        }
      }
      if (headerRowIdx >= 0 && keepCols) {
        for (let ri = headerRowIdx + 1; ri < tbl.rows.length; ri += 1) {
          const row = getGridRowStrings(tbl.rows[ri]);
          keepCols.forEach(function (ci) {
            if (row[ci]) scanCellForTeams(row[ci]);
          });
        }
      } else {
        // Org chart grid: prioritize top rows and leftmost column cells
        for (let ri = 0; ri < tbl.rows.length; ri += 1) {
          const row = getGridRowStrings(tbl.rows[ri]);
          row.forEach(function (cell) {
            if (cell) scanCellForTeams(cell);
          });
        }
      }
    }

    matchedPages.forEach(function (pg) {
      // Structured grid tables: inspect ONLY left/dept columns when roster header exists
      if (pg.tables && pg.tables.length > 0) {
        pg.tables.forEach(collectFromGridTable);
      }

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

      let pipeKeepCols = null;
      mergedLines.forEach(function (line) {
        if (line.indexOf('|') >= 0) {
          const rawCells = line.split(/\s*\|\s*/).map(function (c) { return c.trim(); });
          // Remove empty leading/trailing cells produced by leading/trailing '|'
          const cells = rawCells.filter(function (c, idx) {
            if ((idx === 0 || idx === rawCells.length - 1) && !c) return false;
            return true;
          });
          const compactCells = cells.map(function (c) { return c.replace(/\s+/g, ''); });
          const isHeaderRow = compactCells.some(function (c) { return /(?:성명|최종학력|학력|전공|참여율|자격증)/.test(c); });
          if (isHeaderRow) {
            pipeKeepCols = [];
            compactCells.forEach(function (c, ci) {
              if (deptHeaderColRe.test(c) && !skipHeaderColRe.test(c)) pipeKeepCols.push(ci);
            });
            if (!pipeKeepCols.length && compactCells.length && !skipHeaderColRe.test(compactCells[0])) pipeKeepCols.push(0);
            return;
          }
          if (pipeKeepCols && pipeKeepCols.length) {
            pipeKeepCols.forEach(function (ci) {
              if (cells[ci]) scanCellForTeams(cells[ci]);
            });
            return;
          }
          // Non-roster pipe row: scan each cell individually (never merge across cells!)
          cells.forEach(scanCellForTeams);
          return;
        }
        // Reset pipe table state on non-pipe line
        pipeKeepCols = null;
        const cells = line.split(/(?:[ \t]{2,}|\t|,|;)/);
        cells.forEach(scanCellForTeams);
      });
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

  function parseOrgPersonnelTable(docs) {
    const startRe = /(?:1\s*[.\)]\s*)?제\s*안\s*업\s*체\s*의\s*조\s*직\s*및\s*인\s*원\s*현\s*황/;
    const stopRe = /(?:2\s*[.\)]\s*사\s*업\s*수\s*행\s*조\s*직|참\s*여\s*인\s*력\s*이\s*력|개\s*인\s*별\s*이\s*력|이\s*력\s*사\s*항|자\s*기\s*평\s*가\s*서|핵\s*심\s*투\s*입\s*인\s*력)/;
    const colSpecs = [
      { key: 'division', headerRe: /분야/ },
      { key: 'name', headerRe: /^(?:성명|이름)$/ },
      { key: 'position', headerRe: /(?:직위|직책)/ },
      { key: 'duty', headerRe: /(?:담당업무|업무분야|업무)/ },
      { key: 'license', headerRe: /자격증/ },
      { key: 'education', headerRe: /(?:최종학력|학력)/ },
      { key: 'grade', headerRe: /등급/ },
      { key: 'rate', headerRe: /(?:참여율|투입률)/ }
    ];

    const out = [];
    const seen = new Set();

    function pushOrgPerson(rec) {
      const bareName = collapseKoreanSpaces(cleanTableCell(rec.name || '')).replace(/\([가나다라]\)$/, '').replace(/\s+/g, '');
      if (!isLikelyKoreanName(bareName, { fromLabel: true })) return;
      if (seen.has(bareName)) return;
      seen.add(bareName);
      const pos = collapseKoreanSpaces(cleanTableCell(rec.position || '')).replace(/\s+/g, '');
      const duty = cleanTableCell(rec.duty || '');
      const gradeRaw = cleanTableCell(rec.grade || '').replace(/\s+/g, '');
      const gradeM = gradeRaw.match(/(가|나|다|라|특급|고급|중급|초급)/);
      const rateRaw = cleanTableCell(rec.rate || '');
      const rateM = rateRaw.match(/(\d{1,3})/);
      const rateNum = rateM ? parseInt(rateM[1], 10) : null;
      const roleHint = (/(?:총괄|PM|사업책임)/i.test(rec.division || '') || /사업\s*총괄|과업\s*총괄|PM/i.test(duty)) ? 'PM' : (pos || '');
      out.push({
        name: bareName,
        roleHint,
        division: cleanTableCell(rec.division || ''),
        position: pos,
        duty,
        license: cleanTableCell(rec.license || ''),
        education: cleanTableCell(rec.education || ''),
        grade: gradeM ? gradeM[1] : '',
        participationRate: (rateNum != null && rateNum >= 1 && rateNum <= 100) ? rateNum : null,
        selfEvalCareerMonths: null,
        selfEvalCareerText: ''
      });
    }

    (docs || []).forEach(function (doc) {
      const pages = getDocPagesNormalized(doc);
      const isMultiPage = pages.length > 1;
      pages.forEach(function (pg) {
        if ((isMultiPage && isTocPage(pg.rawText)) || !pg.text) return;
        const sm = pg.text.match(startRe);
        if (!sm) return;

        // Path A0: Exact structured grid tables (PDF vector borders or grid-guided OCR)
        if (pg.tables && pg.tables.length > 0) {
          const gTbl = extractTableRowsFromGridTables(pg.tables, colSpecs, {
            minMatchedCols: 3,
            stopHeadingRe: stopRe
          });
          if (gTbl.matched && gTbl.rows.length > 0) {
            gTbl.rows.forEach(function (r) { pushOrgPerson(r); });
            if (out.length > 0) return;
          }
        }

        // Path A: PDF geometric table reconstruction
        if (pg.pdfItems && pg.pdfItems.length > 0) {
          const tbl = extractTableRowsFromPdfItems(pg.pdfItems, colSpecs, {
            anchorKeys: ['name', 'rate', 'grade'],
            minMatchedCols: 3,
            startHeadingRe: startRe,
            stopHeadingRe: stopRe
          });
          if (tbl.matched && tbl.rows.length > 0) {
            tbl.rows.forEach(function (r) { pushOrgPerson(r); });
            if (out.length > 0) return;
          }
        }

        // Path B: Text / HWPX pipe or whitespace table (handles rowSpan shift on 분야!)
        let slice = pg.text.slice(sm.index + sm[0].length);
        const stopM = slice.match(stopRe);
        if (stopM) slice = slice.slice(0, stopM.index);
        slice = normalizeSpacedNamesInText(slice);

        const lines = slice.split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
        let headerIdx = -1;
        let headers = [];
        let sepRe = /\s*\|\s*/;
        for (let i = 0; i < lines.length; i += 1) {
          const ln = lines[i];
          const testSep = ln.indexOf('|') >= 0 ? /\s*\|\s*/ : (ln.indexOf('\t') >= 0 ? /\t+/ : /[ ]{2,}/);
          const cols = ln.split(testSep).map(function (c) { return c.replace(/\s+/g, '').trim(); });
          if (cols.length >= 3 && cols.some(function (c) { return /^(?:성명|이름)$/.test(c); })) {
            headerIdx = i;
            headers = cols;
            sepRe = testSep;
            break;
          }
        }

        if (headerIdx >= 0) {
          const divIdx = headers.findIndex(function (h) { return /분야/.test(h); });
          const nameIdx = headers.findIndex(function (h) { return /^(?:성명|이름)$/.test(h); });
          const posIdx = headers.findIndex(function (h) { return /(?:직위|직책)/.test(h); });
          const dutyIdx = headers.findIndex(function (h) { return /(?:담당업무|업무분야|업무)/.test(h); });
          const licIdx = headers.findIndex(function (h) { return /자격증/.test(h); });
          const eduIdx = headers.findIndex(function (h) { return /(?:최종학력|학력)/.test(h); });
          const gradeIdx = headers.findIndex(function (h) { return /등급/.test(h); });
          const rateIdx = headers.findIndex(function (h) { return /(?:참여율|투입률)/.test(h); });
          let lastDivision = '';

          for (let i = headerIdx + 1; i < lines.length; i += 1) {
            const rowLn = lines[i];
            if (stopRe.test(rowLn) || /^(?:계|합\s*계|소\s*계)(?:\s|$|\|)/.test(rowLn)) break;
            const cols = rowLn.split(sepRe).map(function (c) { return c.trim(); });
            if (cols.length < 2) continue;

            // Handle vertical rowSpan omission (e.g. 분야 omitted on continuation rows -> shift columns left)
            let shift = 0;
            if (cols.length < headers.length) {
              const candShift = headers.length - cols.length;
              const shiftedIdx = nameIdx - candShift;
              if (shiftedIdx >= 0 && shiftedIdx < cols.length) {
                const cand = collapseKoreanSpaces(cols[shiftedIdx]).replace(/\([가나다라]\)$/, '').replace(/\s+/g, '');
                if (isLikelyKoreanName(cand, { fromLabel: true })) {
                  shift = candShift;
                }
              }
            }
            const getCol = function (idx) {
              const adj = idx - shift;
              return (idx >= 0 && adj >= 0 && adj < cols.length) ? cols[adj] : '';
            };
            const curDiv = shift === 0 ? cleanTableCell(getCol(divIdx)) : lastDivision;
            if (shift === 0 && curDiv) lastDivision = curDiv;

            pushOrgPerson({
              division: curDiv,
              name: getCol(nameIdx),
              position: getCol(posIdx),
              duty: getCol(dutyIdx),
              license: getCol(licIdx),
              education: getCol(eduIdx),
              grade: getCol(gradeIdx),
              rate: getCol(rateIdx)
            });
          }
        }

        // Fallback plain-text scan inside the section if table header wasn't pipe-delimited
        if (out.length === 0) {
          const plainRe = /(?:^|[\s\|])([가-힣]{2,4})\s+(이\s*사|실\s*장|팀\s*장|대\s*표|대\s*리|부\s*장|차\s*장|과\s*장|사\s*원|주\s*임|수\s*석|책\s*임|선\s*임|연\s*구\s*원)(?=\s|$|\|)/g;
          let pm;
          while ((pm = plainRe.exec(slice)) !== null) {
            const lnStart = slice.lastIndexOf('\n', pm.index) + 1;
            const lnEnd = slice.indexOf('\n', pm.index);
            const rowLn = slice.slice(lnStart, lnEnd >= 0 ? lnEnd : slice.length);
            const gm = rowLn.match(/\s(가|나|다|라|특급|고급|중급|초급)\s+(\d{1,3})\s*%?\s*$/);
            pushOrgPerson({
              division: '',
              name: pm[1],
              position: pm[2],
              duty: rowLn,
              grade: gm ? gm[1] : '',
              rate: gm ? gm[2] : ''
            });
          }
        }
      });
    });

    return out;
  }

  function parseSelfEvalPersonnelTable(docs) {
    const startRe = /자\s*기\s*평\s*가\s*서\s*(?:\(\s*(?:②|2)?\s*수\s*행\s*조\s*직|[^\n]{0,20}수\s*행\s*조\s*직)/;
    const stopRe = /(?:평\s*가\s*결\s*과|사\s*업\s*책\s*임\s*자\s*\(\s*PM\s*\)\s*수\s*행\s*사\s*업|확\s*인\s*[·‧ㆍ]?\s*서\s*약|계\s*\|?\s*\d+\s*명)/;
    const colSpecs = [
      { key: 'name', headerRe: /^(?:성명|이름)$/ },
      { key: 'duty', headerRe: /(?:업무분야|업무)/ },
      { key: 'eduBase', headerRe: /학력기준/ },
      { key: 'career', headerRe: /(?:종사기간|경력)/ },
      { key: 'grade', headerRe: /등급/ },
      { key: 'score', headerRe: /(?:적용|계수)/ },
      { key: 'note', headerRe: /비고/ }
    ];

    const out = [];
    const seen = new Set();

    function pushSelfEvalPerson(rec) {
      const bareName = collapseKoreanSpaces(cleanTableCell(rec.name || '')).replace(/\([가나다라]\)$/, '').replace(/\s+/g, '');
      if (!isLikelyKoreanName(bareName, { fromLabel: true })) return;
      if (seen.has(bareName)) return;
      seen.add(bareName);
      const careerTxt = cleanTableCell(rec.career || '');
      let careerMonths = null;
      const cm = careerTxt.match(/(\d{1,2})\s*년(?:\s*(\d{1,2})\s*개월)?/);
      if (cm) careerMonths = parseInt(cm[1], 10) * 12 + (cm[2] ? parseInt(cm[2], 10) : 0);
      const gradeRaw = cleanTableCell(rec.grade || '').replace(/\s+/g, '');
      const gradeM = gradeRaw.match(/(가|나|다|라|특급|고급|중급|초급)/);
      const note = cleanTableCell(rec.note || '');
      const roleHint = /사업\s*책임/.test(note) ? 'PM' : (/분야별\s*책임/.test(note) ? '분야별책임' : '');
      out.push({
        name: bareName,
        roleHint,
        division: '',
        position: '',
        duty: cleanTableCell(rec.duty || ''),
        license: '',
        education: '',
        grade: gradeM ? gradeM[1] : '',
        participationRate: null,
        selfEvalCareerMonths: careerMonths,
        selfEvalCareerText: careerTxt
      });
    }

    (docs || []).forEach(function (doc) {
      const pages = getDocPagesNormalized(doc);
      const isMultiPage = pages.length > 1;
      pages.forEach(function (pg) {
        if ((isMultiPage && isTocPage(pg.rawText)) || !pg.text) return;
        const sm = pg.text.match(startRe);
        if (!sm) return;

        // Path A0: Exact structured grid tables (PDF vector borders or grid-guided OCR)
        if (pg.tables && pg.tables.length > 0) {
          const gTbl = extractTableRowsFromGridTables(pg.tables, colSpecs, {
            minMatchedCols: 3,
            stopHeadingRe: stopRe
          });
          if (gTbl.matched && gTbl.rows.length > 0) {
            gTbl.rows.forEach(function (r) { pushSelfEvalPerson(r); });
            if (out.length > 0) return;
          }
        }

        // Path A: PDF geometric table reconstruction
        if (pg.pdfItems && pg.pdfItems.length > 0) {
          const tbl = extractTableRowsFromPdfItems(pg.pdfItems, colSpecs, {
            anchorKeys: ['name', 'grade', 'score'],
            minMatchedCols: 3,
            startHeadingRe: startRe,
            stopHeadingRe: stopRe
          });
          if (tbl.matched && tbl.rows.length > 0) {
            tbl.rows.forEach(function (r) { pushSelfEvalPerson(r); });
            if (out.length > 0) return;
          }
        }

        // Path B: Text / HWPX rows (collapse spaced names like "김 영 상" -> "김영상"!)
        let slice = pg.text.slice(sm.index + sm[0].length);
        const stopM = slice.match(stopRe);
        if (stopM) slice = slice.slice(0, stopM.index);
        slice = normalizeSpacedNamesInText(slice);

        const lines = slice.split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
        for (let i = 0; i < lines.length; i += 1) {
          const ln = lines[i];
          if (/(?:성\s*명|해\s*당\s*자\s*격|학\s*력\s*기\s*준|입\s*찰\s*사\s*명)/.test(ln)) continue;
          if (/^(?:계|합\s*계)\s*(?:\||$|\d+\s*명)/.test(ln)) break;
          const sepRe = ln.indexOf('|') >= 0 ? /\s*\|\s*/ : (ln.indexOf('\t') >= 0 ? /\t+/ : /[ ]{2,}/);
          const cols = ln.split(sepRe).map(function (c) { return c.trim(); });
          if (cols.length < 3) continue;
          const nameCand = collapseKoreanSpaces(cols[0]).replace(/\s+/g, '');
          if (!isLikelyKoreanName(nameCand, { fromLabel: true })) continue;
          const careerCell = cols.find(function (c, ci) { return ci >= 2 && /\d{1,2}\s*년\s*\d{1,2}\s*개월/.test(c); }) || '';
          const gradeCell = cols.find(function (c, ci) { return ci >= 2 && /^(?:가|나|다|라|특급|고급|중급|초급)$/.test(c.replace(/\s+/g, '')); }) || '';
          const noteCell = cols[cols.length - 1] || '';
          pushSelfEvalPerson({
            name: nameCand,
            duty: cols[1] || '',
            career: careerCell,
            grade: gradeCell,
            note: noteCell
          });
        }
      });
    });

    return out;
  }

  function extractAuthoritativePersonnelRoster(docs) {
    const orgPeople = parseOrgPersonnelTable(docs);
    const selfEvalPeople = parseSelfEvalPersonnelTable(docs);
    const selfEvalMap = {};
    selfEvalPeople.forEach(function (sp) { selfEvalMap[sp.name] = sp; });

    if (orgPeople.length > 0) {
      const merged = orgPeople.map(function (op) {
        const sp = selfEvalMap[op.name];
        if (!sp) return op;
        return Object.assign({}, op, {
          roleHint: op.roleHint || sp.roleHint || '',
          selfEvalCareerMonths: sp.selfEvalCareerMonths,
          selfEvalCareerText: sp.selfEvalCareerText
        });
      });
      return {
        source: '1. 제안업체의 조직 및 인원 현황',
        sourceKey: 'org_table',
        people: merged,
        selfEvalMap
      };
    }

    if (selfEvalPeople.length > 0) {
      return {
        source: '자기평가서(②수행조직 및 수행인력)',
        sourceKey: 'self_eval',
        people: selfEvalPeople,
        selfEvalMap
      };
    }

    return {
      source: '참여인력 총괄표/이력사항',
      sourceKey: 'legacy',
      people: [],
      selfEvalMap
    };
  }

  function analyzePersonnelSection(docs, requiredEvidenceTypes) {
    const bodyTexts = (docs || []).map(function (d) {
      return { doc: d, body: stripTocBlock(d.text || '') };
    });
    const combinedBody = bodyTexts.map(function (x) { return x.body; }).join('\n\n');

    // Focus area for participant table / resumes (whitespace-tolerant, trimmed before evidence pages!)
    const pIdx = combinedBody.search(/(?:참\s*여\s*인\s*력\s*(?:총\s*괄|현\s*황|편\s*성|구\s*성)|투\s*입\s*인\s*력\s*(?:총\s*괄|현\s*황)|인\s*력\s*총\s*괄|조\s*직\s*도|조\s*직\s*및\s*인\s*원|투\s*입\s*계\s*획|참\s*여\s*인\s*력|이\s*력\s*사\s*항)/);
    let pSlice = pIdx >= 0 ? combinedBody.slice(pIdx, pIdx + 8500) : combinedBody;
    const evCutMatch = pSlice.slice(120).match(/\n\s*(?:재\s*직\s*증\s*명\s*서|4\s*대\s*(?:사회\s*)?보험|사\s*업\s*장\s*가\s*입\s*자\s*명\s*부|경\s*력\s*증\s*명\s*서|자\s*격\s*증\s*사\s*본|졸\s*업\s*증\s*명\s*서|학\s*력\s*증\s*명\s*서|학\s*위\s*수\s*여\s*증\s*명\s*서|신용평가등급확인서|용역이행실적증명서|실적증명서)/);
    if (evCutMatch) pSlice = pSlice.slice(0, 120 + evCutMatch.index);

    // Collapse spaced 3-char Korean names ("홍 길 동" -> "홍길동") for table parsing
    const pSliceNorm = normalizeSpacedNamesInText(pSlice);

    // 1. Authoritative personnel roster: Priority 1 (1. 제안업체의 조직 및 인원 현황) -> Priority 2 (자기평가서 ②수행조직 및 수행인력) -> Priority 3 (legacy fallback)
    const roster = extractAuthoritativePersonnelRoster(docs);
    const summaryCareerMap = {};
    let people = roster.people.slice(0, 25);

    if (roster.sourceKey === 'legacy') {
      const peopleMap = new Map();
      function addPerson(name, roleHint, opts) {
        if (!isLikelyKoreanName(name, opts)) return;
        if (!peopleMap.has(name)) {
          peopleMap.set(name, { name, roleHint: roleHint || '' });
        } else if (roleHint && !peopleMap.get(name).roleHint) {
          peopleMap.get(name).roleHint = roleHint;
        }
      }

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

      const skipNameCertPageRe = /^\s*(?:\[?\s*별지[^\n]*\n)?[^\n]{0,60}(?:신용평가등급확인서|용역이행실적증명서|용역수행실적증명서|실적증명서|행정처분확인서|유사\s*사업\s*수행\s*실적|핵심\s*투입\s*인력|최근\s*\d+\s*개?\s*년\s*간\s*관련\s*사업\s*실적|재\s*직\s*증\s*명\s*서|4\s*대\s*(?:사회\s*)?보험|사\s*업\s*장\s*가\s*입\s*자\s*명\s*부|사\s*업\s*책\s*임\s*자\s*\(\s*PM\s*\)\s*수\s*행\s*사\s*업)/;
      const allPagesForNames = [];
      (docs || []).forEach(function (d) {
        const pgs = getDocPagesNormalized(d);
        const isMulti = pgs.length > 1;
        pgs.forEach(function (pg) { allPagesForNames.push({ pg, isMultiPage: isMulti }); });
      });

      const nameInlineLabelRe = /(?:성\s*명|이\s*름)\s*[:：\|\t]?\s*([가-힣]{2,4})(?=\s|$|[,/\|(]|부장|차장|과장|대리|사원|이사|팀장|수석|책임|선임|주임)/g;
      const nameOnlyHeaderRe = /^\s*(?:성\s*명|이\s*름)\s*[:：\|]?\s*$/;
      let m;

      allPagesForNames.forEach(function (entry) {
        const pg = entry.pg;
        if (!pg.text || (entry.isMultiPage && isTocPage(pg.rawText)) || skipNameCertPageRe.test(pg.text.slice(0, 240))) return;
        const pageNorm = normalizeSpacedNamesInText(pg.text);

        nameInlineLabelRe.lastIndex = 0;
        while ((m = nameInlineLabelRe.exec(pageNorm)) !== null) {
          addPerson(m[1], '', { fromLabel: true });
        }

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

      const roleNameRe = /(?:PM|사업책임자|PL|개발팀장|분석팀장|설계팀장|팀장)\s*(?:\([^)]{0,10}\))?\s*[:：\|]?\s*([가-힣]{2,4})(?=\s|$|[,/\|(]|부장|차장|과장|대리|사원|이사|특급|고급|중급|초급|\d{2,4}[.\-])/g;
      while ((m = roleNameRe.exec(pSliceNorm)) !== null) {
        const prefix = m[0].split(/[:：\|\s]/)[0];
        addPerson(m[1], prefix);
        const lnStart = pSliceNorm.lastIndexOf('\n', m.index) + 1;
        const lnEnd = pSliceNorm.indexOf('\n', m.index);
        const rowLn = pSliceNorm.slice(lnStart, lnEnd >= 0 ? lnEnd : pSliceNorm.length);
        if (/(?:특급|고급|중급|초급|\d{1,3}\s*%)/.test(rowLn)) recordSummaryCareer(m[1], rowLn);
      }

      const nameBeforeRankRe = /(?:^|[\s\|])([가-힣]{3,4})\s+(?:부장|차장|과장|대리|사원|주임|이사|상무|전무|대표이사|수석|책임|선임|연구원|특급기술자|고급기술자|중급기술자|초급기술자)(?=\s|$|[,/\|(])/g;
      while ((m = nameBeforeRankRe.exec(pSliceNorm)) !== null) {
        addPerson(m[1], '');
        const lnStart = pSliceNorm.lastIndexOf('\n', m.index) + 1;
        const lnEnd = pSliceNorm.indexOf('\n', m.index);
        const rowLn = pSliceNorm.slice(lnStart, lnEnd >= 0 ? lnEnd : pSliceNorm.length);
        if (/(?:특급|고급|중급|초급|\d{1,3}\s*%)/.test(rowLn)) recordSummaryCareer(m[1], rowLn);
      }
      people = Array.from(peopleMap.values()).slice(0, 25);
    }

    // 2. Content completeness checks (whitespace-tolerant!)
    let m;
    const placeholderMatches = [];
    const phRe = /(작성\s*요망|기재\s*요망|미\s*정|TBD|OOO|○○○|00년|공\s*란|\(기재\)|\(입력\))/gi;
    while ((m = phRe.exec(pSliceNorm)) !== null) {
      const val = m[1].replace(/\s+/g, '');
      if (placeholderMatches.indexOf(val) < 0) placeholderMatches.push(val);
    }

    const contentChecks = [
      { key: 'summaryTable', label: '총괄표', ok: /(?:참\s*여\s*인\s*력\s*총\s*괄|투\s*입\s*인\s*력\s*총\s*괄|참\s*여\s*기\s*술\s*자\s*총\s*괄|인\s*력\s*총\s*괄\s*표|투\s*입\s*인\s*력\s*현\s*황|참\s*여\s*인\s*력\s*현\s*황|조\s*직\s*및\s*인\s*원|제\s*안\s*업\s*체\s*의\s*조\s*직|인\s*력\s*투\s*입\s*계\s*획|사\s*업\s*수\s*행\s*조\s*직|조\s*직\s*도|투\s*입\s*계\s*획|총\s*괄\s*표)/.test(combinedBody) },
      { key: 'resume', label: '이력사항', ok: /(?:이\s*력\s*사\s*항|개\s*인\s*별\s*이\s*력|참\s*여\s*인\s*력\s*이\s*력|경\s*력\s*사\s*항|기\s*술\s*자\s*이\s*력)/.test(combinedBody) },
      { key: 'pmRole', label: 'PM/담당역할', ok: /(?:PM|사\s*업\s*책\s*임\s*자|프로젝트\s*매니저|담\s*당\s*업\s*무|수\s*행\s*역\s*할|투\s*입\s*분\s*야|과\s*업\s*총\s*괄|사\s*업\s*총\s*괄|총\s*괄\s*책\s*임\s*자)/.test(pSliceNorm) },
      { key: 'gradeExp', label: '기술등급/경력', ok: /(?:특\s*급|고\s*급|중\s*급|초\s*급|\([가나다라]\)|등급\s*[:：\|]?\s*[가나다라])/.test(pSliceNorm) || /(?:근\s*무\s*)?경\s*력\s*[:：\|]?\s*\d{1,2}\s*년/.test(pSliceNorm) },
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

        // Count every non-summary education certificate page (졸업증명서/학위증명서/학위수여증명서 등)
        if (ev.key === 'education') {
          let eduPageHits = 0;
          const docPages = getDocPagesNormalized(doc);
          docPages.forEach(function (pg) {
            if (isSummaryOnlyPersonnelPage(pg.text)) return;
            if (hasEducationEvidenceText(pg.text)) eduPageHits += 1;
          });
          if (eduPageHits > localHits) localHits = eduPageHits;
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

    // Pre-compute normalized full-doc bodies, non-summary pages, and compiled evidence keywords ONCE
    const normalizedBodies = bodyTexts.map(function (bt) {
      return normalizeSpacedNamesInText(bt.body);
    });
    const isMultiPageAll = allPages.length > 1;
    const preparedPages = [];
    for (let pi = 0; pi < allPages.length; pi += 1) {
      const pg = allPages[pi];
      const pgText = pg.text || '';
      if (!pgText) continue;
      if (isMultiPageAll && isTocPage(pg.rawText || pgText)) continue;
      if (isSummaryOnlyPersonnelPage(pgText)) continue;
      const matchedNames = [];
      for (let ni = 0; ni < people.length; ni += 1) {
        if (pageHasPersonName(pgText, people[ni].name)) {
          matchedNames.push(people[ni].name);
        }
      }
      if (!matchedNames.length) continue;
      preparedPages.push({
        pgText,
        lowerText: pgText.toLowerCase(),
        normText: null,
        matchedNames,
        nameSet: new Set(matchedNames),
        eduHit: undefined
      });
    }
    const evKwPrepared = {};
    evidenceSummary.forEach(function (ev) {
      evKwPrepared[ev.key] = ev.kw.map(function (k) {
        const lower = String(k || '').toLowerCase();
        const flexRe = (utilsRef && typeof utilsRef.toFlexKoreanRegex === 'function')
          ? utilsRef.toFlexKoreanRegex(k)
          : null;
        return { raw: k, lower, noSpace: lower.replace(/\s+/g, ''), flexRe };
      });
    });

    const perPersonMatrix = people.map(function (person) {
      const evidences = {};
      evidenceSummary.forEach(function (ev) {
        const kwList = evKwPrepared[ev.key] || [];
        let hasForPerson = bodyTexts.some(function (bt) {
          const fn = (bt.doc.fileName || '');
          if (fn.indexOf(person.name) < 0) return false;
          const fnNoSpace = fn.replace(/\s+/g, '').toLowerCase();
          return kwList.some(function (k) { return k.noSpace && fnNoSpace.indexOf(k.noSpace) >= 0; });
        });

        // For employment bundle (재직증명서 + 4대보험 가입자명부), check across bundle pages & insurance roster!
        if (!hasForPerson && ev.key === 'employment') {
          if (empBundleText.indexOf(person.name) >= 0) {
            hasForPerson = true;
          } else if (ev.isBundledWithInsurance && (insBundleText.indexOf(person.name) >= 0 || !anyPersonNamedInEmpPages)) {
            hasForPerson = true;
          }
        }

        // Page-level match across pre-filtered non-summary pages containing this person
        if (!hasForPerson && (ev.key === 'education' || ev.key === 'career' || ev.key === 'license' || ev.key === 'employment')) {
          for (let pi = 0; pi < preparedPages.length && !hasForPerson; pi += 1) {
            const pp = preparedPages[pi];
            if (!pp.nameSet.has(person.name)) continue;

            let kwFoundOnPage = false;
            let kwHitStr = '';
            if (ev.key === 'education') {
              if (pp.eduHit === undefined) {
                pp.eduHit = hasEducationEvidenceText(pp.pgText);
              }
              if (pp.eduHit) {
                kwFoundOnPage = true;
                kwHitStr = pp.eduHit;
              }
            }
            if (!kwFoundOnPage) {
              for (let ki = 0; ki < kwList.length; ki += 1) {
                const kwObj = kwList[ki];
                if (pp.lowerText.indexOf(kwObj.lower) >= 0) {
                  kwFoundOnPage = true;
                  kwHitStr = kwObj.raw;
                  break;
                }
                if (kwObj.flexRe) {
                  const rxm = pp.pgText.match(kwObj.flexRe);
                  if (rxm) {
                    kwFoundOnPage = true;
                    kwHitStr = rxm[0];
                    break;
                  }
                }
              }
            }
            if (!kwFoundOnPage) continue;

            if (ev.key === 'employment' || ev.key === 'education') {
              if (ev.key === 'employment' || pp.matchedNames.length === 1) {
                hasForPerson = true;
                break;
              }
            }
            if (pp.matchedNames.length === 1) {
              hasForPerson = true;
            } else {
              if (pp.normText === null) {
                pp.normText = normalizeSpacedNamesInText(pp.pgText);
              }
              const normPg = pp.normText;
              const myPos = normPg.indexOf(person.name);
              const kwPos = normPg.toLowerCase().indexOf(kwHitStr.toLowerCase());
              if (myPos >= 0 && kwPos >= 0) {
                const between = myPos <= kwPos
                  ? normPg.slice(myPos + person.name.length, kwPos)
                  : normPg.slice(kwPos + kwHitStr.length, myPos);
                const blocked = pp.matchedNames.some(function (opName) {
                  return opName !== person.name && between.indexOf(opName) >= 0;
                });
                if (!blocked) hasForPerson = true;
              } else {
                hasForPerson = true;
              }
            }
          }
        }

        if (!hasForPerson) {
          for (let bi = 0; bi < normalizedBodies.length && !hasForPerson; bi += 1) {
            const txt = normalizedBodies[bi];
            let nPos = txt.indexOf(person.name);
            while (nPos >= 0 && !hasForPerson) {
              const nearStart = Math.max(0, nPos - 550);
              const nearEnd = Math.min(txt.length, nPos + 650);
              const nearSlice = txt.slice(nearStart, nearEnd);
              const nearLower = nearSlice.toLowerCase();
              const kwHitObj = kwList.find(function (kwObj) {
                if (nearLower.indexOf(kwObj.lower) >= 0) return true;
                if (kwObj.flexRe && kwObj.flexRe.test(nearSlice)) return true;
                return false;
              });
              if (kwHitObj) {
                let kwLocalIdx = nearLower.indexOf(kwHitObj.lower);
                if (kwLocalIdx < 0 && kwHitObj.flexRe) {
                  const rxm = nearSlice.match(kwHitObj.flexRe);
                  kwLocalIdx = rxm ? rxm.index : 0;
                }
                const myLocalIdx = nPos - nearStart;
                const between = myLocalIdx <= kwLocalIdx
                  ? nearSlice.slice(myLocalIdx + person.name.length, kwLocalIdx)
                  : nearSlice.slice(kwLocalIdx + kwHitObj.raw.length, myLocalIdx);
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
      const hasResume = !!(pBlock && pBlock.length >= 25);
      const careerCheck = hasResume
        ? validatePersonCareerPeriods(pBlock)
        : { status: 'warn', summary: '이력사항 미확인', rangeCount: 0, rawSumMonths: 0, rawSumText: '', mergedMonths: 0, mergedYearsText: '', topStatedMonths: null, statedYears: '', issues: ['이력사항 누락(미기재)'] };
      const projInfo = hasResume ? extractPersonProjectsAndDuplicates(pBlock) : { projects: [], duplicates: [] };

      // Cross-check resume fields against authoritative roster (1. 제안업체의 조직 및 인원 현황 / 자기평가서 ②수행조직 및 수행인력)
      const rosterMismatches = [];
      if (!hasResume) {
        if (roster.sourceKey !== 'legacy') {
          rosterMismatches.push('이력사항 누락(미기재)');
        }
      } else if (roster.sourceKey !== 'legacy') {
        const resHeader = pBlock.slice(0, 550);
        const resGradeMatch = resHeader.match(new RegExp(person.name + '\\s*\\(\\s*([가나다라]|특급|고급|중급|초급)\\s*\\)'))
          || resHeader.match(/등\s*급\s*[:：\|]?\s*([가나다라]|특급|고급|중급|초급)/);
        const resGrade = resGradeMatch ? resGradeMatch[1] : '';
        if (person.grade && resGrade && person.grade !== resGrade) {
          rosterMismatches.push(`등급 상이(기준 ${person.grade} ≠ 이력사항 ${resGrade})`);
        }
        const resRateMatch = resHeader.match(/참\s*여\s*율\s*[:：\|]?\s*(\d{1,3})\s*%?/);
        const resRate = resRateMatch ? parseInt(resRateMatch[1], 10) : null;
        if (person.participationRate != null && resRate != null && person.participationRate !== resRate) {
          rosterMismatches.push(`참여율 상이(기준 ${person.participationRate}% ≠ 이력사항 ${resRate}%)`);
        }
        const resPosMatch = resHeader.match(/직\s*(?:위|책)\s*[:：\|]?\s*([가-힣][가-힣 \t]{0,5}?)(?=\s*(?:[\|\n]|연\s*령|소\s*속|학\s*력|자\s*격|참\s*여|$))/);
        const resPos = resPosMatch ? resPosMatch[1].replace(/\s+/g, '') : '';
        if (person.position && resPos && person.position.replace(/\s+/g, '') !== resPos) {
          rosterMismatches.push(`직위 상이(기준 ${person.position} ≠ 이력사항 ${resPos})`);
        }
      }

      // Cross-section career consistency check: 총괄표 기재 경력 vs 이력사항 상단 기재 경력
      const sumC = summaryCareerMap[person.name] || (person.selfEvalCareerMonths != null ? { months: person.selfEvalCareerMonths, text: person.selfEvalCareerText } : null);
      const resC = careerCheck.topStatedMonths != null
        ? { months: careerCheck.topStatedMonths, text: careerCheck.statedYears }
        : null;
      if (hasResume && sumC && resC && Math.abs(sumC.months - resC.months) >= 1) {
        careerCheck.status = 'fail';
        careerCheck.issues.unshift(`경력기간 상이: 기준표(${sumC.text}) ≠ 이력사항(${resC.text})`);
        careerCheck.summary = careerCheck.issues[0];
      }

      // Per-person content & evidence shortcomings (기술등급/경력/참여율은 이력사항 블록에서만 검사!)
      const missingFields = [];
      if (hasResume) {
        if (!/(?:특급|고급|중급|초급|\([가나다라]\)|등급\s*[:：\|]?\s*[가나다라])/.test(pBlock) && !/(?:근\s*무\s*)?경\s*력(?:\s*기\s*간)?\s*[:：\|]?\s*\d{1,3}\s*(?:년|개월)/.test(pBlock)) {
          missingFields.push('기술등급/경력 미기재');
        }
        if (!/(?:참여율|투입률|\d{1,3}\s*%|투입\s*기간|\d{1,2}\s*개월|\d+(?:\.\d+)?\s*M\/?M)/i.test(pBlock) && !new RegExp(person.name + '[^\\n]{0,60}\\d{1,3}\\s*%').test(pSlice)) {
          missingFields.push('참여율/투입기간 미기재');
        }
        if (/(?:미\s*정|작성\s*요망|TBD|OOO|공\s*란)/i.test(pBlock)) {
          missingFields.push('미정/공란 표기 존재');
        }
      }

      const missingEvidences = evidenceSummary
        .filter(function (ev) { return ev.required && !evidences[ev.key]; })
        .map(function (ev) { return ev.label; });

      // 경력증명서 기간 vs 이력사항 경력기간 대조 (상이할 경우 부적합이 아닌 확인필요 warn!)
      const certInfo = extractCareerCertPeriodForPerson(allPages, person.name, people, utilsRef);
      const statedMonths = careerCheck.topStatedMonths != null
        ? careerCheck.topStatedMonths
        : (careerCheck.mergedMonths > 0 ? careerCheck.mergedMonths : null);
      const statedText = careerCheck.topStatedMonths != null
        ? (careerCheck.statedYears || formatMonthsKo(careerCheck.topStatedMonths))
        : (careerCheck.mergedMonths > 0 ? (careerCheck.mergedYearsText || formatMonthsKo(careerCheck.mergedMonths)) : '');
      let careerCertComparison = { status: 'none', certMonths: null, certText: '', statedMonths, statedText, message: '' };
      if (hasResume && certInfo.found && certInfo.totalMonths > 0 && statedMonths != null) {
        if (Math.abs(certInfo.totalMonths - statedMonths) >= 1) {
          careerCertComparison = {
            status: 'warn',
            certMonths: certInfo.totalMonths,
            certText: certInfo.text,
            statedMonths,
            statedText,
            message: `경력증명서(${certInfo.text}) ≠ 기재 경력기간(${statedText})`
          };
        } else {
          careerCertComparison = {
            status: 'ok',
            certMonths: certInfo.totalMonths,
            certText: certInfo.text,
            statedMonths,
            statedText,
            message: `경력증명서(${certInfo.text}) 일치`
          };
        }
      }

      const shortcomings = [];
      const softWarnings = [];
      rosterMismatches.forEach(function (rm) { shortcomings.push(rm); });
      missingEvidences.forEach(function (lbl) { shortcomings.push(`${lbl} 미확인`); });
      missingFields.forEach(function (mf) { shortcomings.push(mf); });
      if (hasResume && careerCheck.status === 'fail') shortcomings.push(careerCheck.issues[0]);
      else if (hasResume && careerCheck.status === 'warn' && careerCheck.issues.length) shortcomings.push(careerCheck.issues[0]);
      if (careerCertComparison.status === 'warn') {
        softWarnings.push(`경력증명서(${careerCertComparison.certText}) ≠ 경력기간(${careerCertComparison.statedText}) 확인필요`);
      }
      projInfo.duplicates.forEach(function (dup) {
        shortcomings.push(`중복 용역: ${dup.title} (${dup.count}회)`);
      });

      return {
        name: person.name,
        roleHint: person.roleHint,
        hasResume,
        rosterMismatches,
        evidences,
        missingFields,
        missingEvidences,
        shortcomings,
        softWarnings,
        careerCheck,
        careerCertComparison,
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

    const withResumeCount = perPersonMatrix.filter(function (pm) { return pm.hasResume; }).length;
    const resumeCheckSummary = {
      rosterSource: roster.source,
      rosterSourceKey: roster.sourceKey,
      total: people.length,
      withResume: withResumeCount,
      missingNames: perPersonMatrix.filter(function (pm) { return !pm.hasResume; }).map(function (pm) { return pm.name; }),
      mismatchedPeople: perPersonMatrix.filter(function (pm) { return pm.hasResume && pm.rosterMismatches.length > 0; }).map(function (pm) { return { name: pm.name, issues: pm.rosterMismatches }; })
    };

    return {
      rosterSource: roster.source,
      rosterSourceKey: roster.sourceKey,
      resumeCheckSummary,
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
    let s = String(raw || '').trim()
      .replace(/^['‘’\s]+|['‘’\s]+$/g, '')
      .replace(/[,;|]+$/g, '')
      .trim();
    const twoDigitFull = s.match(/^(\d{2})\s*[.\-\/]\s*(\d{1,2})\s*[.\-\/]\s*(\d{1,2})\s*\.?\s*$/);
    if (twoDigitFull) {
      const yy = parseInt(twoDigitFull[1], 10);
      const yyyy = yy >= 70 ? (1900 + yy) : (2000 + yy);
      s = `${yyyy}.${twoDigitFull[2]}.${twoDigitFull[3]}`;
    } else {
      const twoDigitYM = s.match(/^(\d{2})\s*[.\-\/]\s*(\d{1,2})\s*\.?\s*$/);
      if (twoDigitYM) {
        const yy = parseInt(twoDigitYM[1], 10);
        const yyyy = yy >= 70 ? (1900 + yy) : (2000 + yy);
        s = `${yyyy}.${twoDigitYM[2]}`;
      }
    }
    const full = utils.parseKoreanDate(s);
    if (full) return full;
    if (typeof utils.parseKoreanYearMonthEnd === 'function') {
      return utils.parseKoreanYearMonthEnd(s);
    }
    return null;
  }

  function repairOcrDateTokens(text) {
    return String(text || '').replace(/\b(20\d{2})\s*([.,\-\/])\s*([0-9lIOo]{1,2})\s*([.,\-\/])\s*([0-9lIOo]{1,2})\b/g, function (_, y, s1, m, s2, d) {
      const fixNum = function (v) { return v.replace(/[lI]/g, '1').replace(/[Oo]/g, '0'); };
      const sep1 = s1 === ',' ? '.' : s1;
      const sep2 = s2 === ',' ? '.' : s2;
      return y + sep1 + fixNum(m) + sep2 + fixNum(d);
    });
  }

  function normalizeSplitDateRanges(text, dateToken) {
    let s = String(text || '');
    const optNote = '(?:\\s*\\([^)\\n]{1,10}\\))?';
    const sep = '(?:~|∼|〜|–|—|−|-|부터)';
    // 1) "START (금) ~\nEND"
    s = s.replace(new RegExp('(' + dateToken + ')' + optNote + '[ \\t]*' + sep + '[ \\t]*\\r?\\n[ \\t]*(?:\\|[ \\t]*)?(' + dateToken + ')', 'g'), '$1 ~ $2');
    // 2) "START (금)\n~ END"
    s = s.replace(new RegExp('(' + dateToken + ')' + optNote + '[ \\t]*\\r?\\n[ \\t]*(?:\\|[ \\t]*)?' + sep + '[ \\t]*(?:\\|[ \\t]*)?(' + dateToken + ')', 'g'), '$1 ~ $2');
    // 3) "START (금)\n~\nEND"
    s = s.replace(new RegExp('(' + dateToken + ')' + optNote + '[ \\t]*\\r?\\n[ \\t]*(?:\\|[ \\t]*)?' + sep + '[ \\t]*\\r?\\n[ \\t]*(?:\\|[ \\t]*)?(' + dateToken + ')', 'g'), '$1 ~ $2');
    return s;
  }

  function extractPerformanceEndDates(perfSlice, utils, opts) {
    const o = opts || {};
    const allowBareSingleDate = o.allowBareSingleDate !== false;
    const entries = [];
    const seen = new Set();
    const dateToken = '(?:20\\d{2}\\s*[.\\-\\/년]\\s*\\d{1,2}(?:\\s*[.\\-\\/월]\\s*\\d{1,2}\\s*\\.?\\s*일?|\\s*\\.?\\s*월?)|[\'‘’]?\\d{2}\\s*[.\\-\\/]\\s*\\d{1,2}(?:\\s*[.\\-\\/]\\s*\\d{1,2}\\s*\\.?|\\s*\\.?))';
    const optNote = '(?:\\s*\\([^)\\n]{1,10}\\))?';
    const afterRangeFollowRe = /^\s*(?:\([^)\n]{1,10}\))?\s*(?:\|\s*)?(?:~|∼|〜|–|—|−|부터|-(?=\s*['‘’]?\d))/;
    const repaired = repairOcrDateTokens(perfSlice);
    const normalized = normalizeSplitDateRanges(repaired, dateToken);
    const lines = normalized.split(/\r?\n/);
    const rangeRe = new RegExp('(' + dateToken + ')' + optNote + '\\s*(?:\\|\\s*)?(?:(?:~|∼|〜|–|—|−|부터)\\s*(?:\\|\\s*)?(?:\\/\\s*)?|-(?=\\s*[\'‘’]?\\d)\\s*(?:\\|\\s*)?(?:\\/\\s*)?)(' + dateToken + ')', 'g');
    const explicitEndRe = new RegExp('(?:이행\\s*완료\\s*일자?|용역\\s*완료\\s*일자?|사업\\s*완료\\s*일자?|납품\\s*완료\\s*일자?|준공\\s*년?월?일자?|완료\\s*일자?|종료\\s*일자?|납품\\s*일자?|사업\\s*종료)\\s*[:：|\\s]*(' + dateToken + ')', 'g');
    const bareEndLabelRe = /^\s*(?:\|?\s*)?(?:이행\s*완료\s*일자?|용역\s*완료\s*일자?|사업\s*완료\s*일자?|납품\s*완료\s*일자?|준공\s*년?월?일자?|완료\s*일자?|종료\s*일자?|납품\s*일자?|사업\s*종료)\s*[:：|]?\s*$/;
    const periodLabelRe = /(?:계약|용역\s*진행|사업\s*진행|진행|용역|이행|사업|수행|과업)\s*기간/;
    const barePeriodLabelRe = /^\s*(?:\|?\s*)?(?:계약|용역\s*진행|사업\s*진행|진행|용역|이행|사업|수행|과업)\s*기간\s*[:：|]?\s*$/;
    const trailingRangeRe = new RegExp('(' + dateToken + ')' + optNote + '\\s*(?:~|∼|〜|–|—|−|-|부터)\\s*$');
    const unfinishedRangeOnLineRe = new RegExp('(' + dateToken + ')' + optNote + '\\s*(?:~|∼|〜|–|—|−|부터)');
    const leadingSepDateRe = new RegExp('^\\s*(?:\\|\\s*)?(?:~|∼|〜|–|—|−|-|부터)\\s*(?:\\|\\s*)?(' + dateToken + ')');
    const leadingDateRe = new RegExp('^\\s*(?:\\|\\s*)?(' + dateToken + ')');
    const inlineExcludedSingleRe = new RegExp('(?:계약\\s*(?:체결)?\\s*일자?|계약\\s*년월일|착수\\s*일자?|시작\\s*일자?|발급\\s*일자?|발행\\s*일자?|작성\\s*일자?)\\s*[:：|]?\\s*' + dateToken + '(?!\\s*(?:\\|\\s*)?(?:~|∼|〜|–|—|−|-|부터))', 'g');
    const singleFullRe = /(?:20\d{2}\s*[.\-\/년]\s*\d{1,2}\s*[.\-\/월]\s*\d{1,2}\s*\.?\s*일?|['‘’]?\b\d{2}\s*[.\-\/]\s*\d{1,2}\s*[.\-\/]\s*\d{1,2}\s*\.?)/g;
    const anyDateRe = new RegExp(dateToken, 'g');
    const pureExcludedStartRe = /^(?:\|?\s*)?(?:발급일|발급일자|발행일|발행일자|작성일|작성일자|공고일|유효기간|만료일|제출일|계약체결일|계약체결일자|계약년월일|계약일자|계약일(?:\s*[:：|]|$)|착수일|착수일자|시작일|시작일자|생년월일|설립일)/;

    function pushEntry(dateObj, line) {
      if (!dateObj) return;
      const preview = String(line || '').trim().slice(0, 65);
      const key = `${dateObj.iso}|${preview}`;
      if (seen.has(key)) return;
      seen.add(key);
      entries.push({ dateObj, linePreview: preview });
    }

    function nextNonEmptyIndex(fromIdx) {
      for (let k = fromIdx + 1; k <= Math.min(fromIdx + 2, lines.length - 1); k += 1) {
        if (lines[k].trim()) return k;
      }
      return -1;
    }

    function pickLatestDateObj(matches) {
      let best = null;
      for (let mi = 0; mi < matches.length; mi += 1) {
        const dt = parseFlexibleEndDate(matches[mi], utils);
        if (dt && (!best || dt.timestamp >= best.timestamp)) best = dt;
      }
      return best;
    }

    for (let i = 0; i < lines.length; i += 1) {
      const rawLine = lines[i].trim();
      if (!rawLine) continue;

      // Strip inline single contract/start/issue dates so combined multi-column rows keep their period range
      const line = rawLine.replace(inlineExcludedSingleRe, ' ').trim();
      if (!line) continue;

      rangeRe.lastIndex = 0;
      const hasRangeOnLine = rangeRe.test(line);
      rangeRe.lastIndex = 0;
      explicitEndRe.lastIndex = 0;
      const hasExplicitEndOnLine = explicitEndRe.test(line);
      explicitEndRe.lastIndex = 0;

      if (!hasRangeOnLine && !hasExplicitEndOnLine) {
        if (pureExcludedStartRe.test(line)) continue;
        if (/(?:유효기간|만료일|발급일자?|발행일자?|작성일자?|계약\s*(?:체결)?\s*일자?|착수\s*일자?|시작\s*일자?)\s*[:：|]/.test(line) && !periodLabelRe.test(line)) continue;
      }

      let matchedOnLine = false;

      // Priority 0a: 2-line wrapped date range (e.g. "2020.07.06. ~\n2022.12.20.")
      if (trailingRangeRe.test(line)) {
        const ni = nextNonEmptyIndex(i);
        if (ni > i) {
          const nextLine = lines[ni].trim();
          const lm = nextLine.match(leadingDateRe);
          if (lm && lm[1]) {
            const endDt = parseFlexibleEndDate(lm[1], utils);
            if (endDt) {
              pushEntry(endDt, line + ' ' + nextLine);
              i = ni;
              continue;
            }
          }
        }
        continue;
      }

      // Priority 0b: Bare completion/period label on its own line -> inspect next line(s)
      if (bareEndLabelRe.test(line) || barePeriodLabelRe.test(line)) {
        const ni = nextNonEmptyIndex(i);
        if (ni > i) {
          const nextLine = lines[ni].trim();
          rangeRe.lastIndex = 0;
          const rmNext = rangeRe.exec(nextLine);
          if (rmNext && rmNext[2]) {
            const endDt = parseFlexibleEndDate(rmNext[2], utils);
            if (endDt) {
              pushEntry(endDt, line + ' ' + nextLine);
              i = ni;
              continue;
            }
          }
          if (trailingRangeRe.test(nextLine) || unfinishedRangeOnLineRe.test(nextLine)) {
            const ni2 = nextNonEmptyIndex(ni);
            if (ni2 > ni) {
              const nextLine2 = lines[ni2].trim();
              const lm2 = nextLine2.match(leadingDateRe);
              if (lm2 && lm2[1]) {
                const endDt = parseFlexibleEndDate(lm2[1], utils);
                if (endDt) {
                  pushEntry(endDt, line + ' ' + nextLine + ' ' + nextLine2);
                  i = ni2;
                  continue;
                }
              }
            }
          }
          if (barePeriodLabelRe.test(line)) {
            // OCR may drop '~' between two dates on same line OR across 2 consecutive lines
            const fmNext = nextLine.match(singleFullRe);
            if (fmNext && fmNext.length >= 2) {
              const endDt = pickLatestDateObj(fmNext);
              if (endDt) {
                pushEntry(endDt, line + ' ' + nextLine);
                i = ni;
                continue;
              }
            }
            const ni2 = nextNonEmptyIndex(ni);
            if (ni2 > ni) {
              const nextLine2 = lines[ni2].trim();
              const dm1 = nextLine.match(anyDateRe);
              const dm2 = nextLine2.match(anyDateRe);
              if (dm1 && dm1.length && dm2 && dm2.length && !pureExcludedStartRe.test(nextLine2)) {
                const endDt = parseFlexibleEndDate(dm2[dm2.length - 1], utils);
                if (endDt) {
                  pushEntry(endDt, line + ' ' + nextLine + ' ' + nextLine2);
                  i = ni2;
                  continue;
                }
              }
            }
          }
          if (bareEndLabelRe.test(line)) {
            const fmNext = nextLine.match(singleFullRe);
            if (fmNext && fmNext.length) {
              const endDt = pickLatestDateObj(fmNext);
              if (endDt) {
                pushEntry(endDt, line + ' ' + nextLine);
                i = ni;
                continue;
              }
            }
          }
        }
        continue;
      }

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

      // Priority 1b: Table-wrapped unfinished range (e.g. "2019.06.14 | 2019.06.14 ~ | 262,000,000\n| 2023.12.20 |")
      if (unfinishedRangeOnLineRe.test(line)) {
        let foundCont = false;
        for (let k = i + 1; k <= Math.min(i + 2, lines.length - 1); k += 1) {
          const contLine = lines[k].trim();
          if (!contLine) continue;
          if (pureExcludedStartRe.test(contLine)) break;
          const cm = contLine.match(leadingDateRe);
          if (cm && cm[1]) {
            const endDt = parseFlexibleEndDate(cm[1], utils);
            if (endDt) {
              pushEntry(endDt, line + ' ' + contLine);
              i = k;
              foundCont = true;
              break;
            }
          }
        }
        // Never fall through and pick the start date before '~'
        if (foundCont) continue;
        continue;
      }

      // Priority 2: Explicit completion/end date label (ignore if followed by range separator — it's a start date!)
      explicitEndRe.lastIndex = 0;
      let em;
      while ((em = explicitEndRe.exec(line)) !== null) {
        const afterEm = line.slice(em.index + em[0].length);
        if (afterRangeFollowRe.test(afterEm)) continue;
        const endDt = parseFlexibleEndDate(em[1], utils);
        if (endDt) {
          pushEntry(endDt, line);
          matchedOnLine = true;
        }
      }
      if (matchedOnLine) continue;

      // Priority 2b: Period label line with 2+ dates where OCR dropped '~' -> take ONLY the last/latest date
      if (periodLabelRe.test(line)) {
        const pMatches = line.match(singleFullRe);
        if (pMatches && pMatches.length >= 2) {
          const endDt = pickLatestDateObj(pMatches);
          if (endDt) {
            pushEntry(endDt, line);
            continue;
          }
        }
        // Also check next non-empty line if this period line only had the start date
        if (pMatches && pMatches.length === 1) {
          const ni = nextNonEmptyIndex(i);
          if (ni > i) {
            const nextLine = lines[ni].trim();
            if (!pureExcludedStartRe.test(nextLine)) {
              const nm = nextLine.match(leadingSepDateRe) || nextLine.match(leadingDateRe);
              if (nm && nm[1]) {
                const endDt = parseFlexibleEndDate(nm[1], utils);
                if (endDt) {
                  pushEntry(endDt, line + ' ' + nextLine);
                  i = ni;
                  continue;
                }
              }
            }
          }
        }
        continue;
      }

      // Priority 3: Single full date fallback (only when allowed; never pick start date of a split range)
      if (!allowBareSingleDate) continue;
      const niPeek = nextNonEmptyIndex(i);
      if (niPeek > i) {
        const peekLine = lines[niPeek].trim();
        const sepM = peekLine.match(leadingSepDateRe);
        if (sepM && sepM[1]) {
          const endDt = parseFlexibleEndDate(sepM[1], utils);
          if (endDt) {
            pushEntry(endDt, line + ' ' + peekLine);
            i = niPeek;
            continue;
          }
        }
      }

      const validSingleMatches = [];
      if (!/계약일|착수일|시작일|발급일|발행일|작성일|증명함|공고일|기준일|제출마감/.test(line)) {
        singleFullRe.lastIndex = 0;
        let sm;
        while ((sm = singleFullRe.exec(line)) !== null) {
          const afterSm = line.slice(sm.index + sm[0].length);
          if (afterRangeFollowRe.test(afterSm)) continue;
          validSingleMatches.push(sm[0]);
        }
      }
      if (validSingleMatches.length) {
        const lastDt = pickLatestDateObj(validSingleMatches);
        if (lastDt) pushEntry(lastDt, line);
      }
    }

    return entries;
  }

  function extractCertPageEndDates(docs, utils) {
    const entries = [];
    const seen = new Set();
    const certTitleRe = /(?:용\s*역\s*(?:수\s*행|이\s*행|완\s*료)?\s*실\s*적\s*증\s*명\s*서|일\s*반\s*용\s*역\s*이\s*행\s*실\s*적\s*증\s*명\s*서|실\s*적\s*증\s*명\s*서|실\s*적\s*확\s*인\s*서)/;
    const certBodyRe = /(?:계약기간|용역\s*진행\s*기간|사업\s*진행\s*기간|진행\s*기간|용역기간|이행기간|사업기간|수행기간|과업기간|준공일|완료일|이행완료|발급기관|위\s*사실을\s*증명|계약금액|용역명|신청인)/;
    const certFooterRe = /(?:위\s*사실을\s*증명|증\s*명\s*서\s*발\s*급\s*기\s*관|발\s*급\s*기\s*관\s*[:：]|발\s*급\s*일\s*자?\s*[:：|])/;
    const singleContractDateRe = /(?:계약\s*(?:체결)?\s*일자?|계약\s*년월일|착수\s*일자?|시작\s*일자?)\s*[:：|]?\s*(?:20\d{2}\s*[.\-\/년]\s*\d{1,2}\s*[.\-\/월]\s*\d{1,2}\s*\.?\s*일?|['‘’]?\d{2}\s*[.\-\/]\s*\d{1,2}\s*[.\-\/]\s*\d{1,2}\s*\.?)(?!\s*(?:\|\s*)?(?:~|∼|〜|–|—|−|-|부터))/g;
    const projTitleRe = /(?:용\s*역\s*명|사\s*업\s*명|건\s*명)\s*[:：|]\s*([^\n|]{2,60})/;

    let totalPageCount = 0;
    for (let di = 0; di < (docs || []).length; di += 1) {
      const d = docs[di];
      totalPageCount += (d.pages && d.pages.length) ? d.pages.length : 1;
    }
    const multiPageMode = totalPageCount > 1;

    for (let di = 0; di < (docs || []).length; di += 1) {
      const doc = docs[di];
      const pageList = (doc.pages && doc.pages.length)
        ? doc.pages.map(function (p, idx) { return { pageNum: p.pageNumber || p.pageNum || (idx + 1), text: p.text || '' }; })
        : String(doc.text || '').split(/(?=\[\d+쪽[^\]]*\])/).filter(Boolean).map(function (chunk, idx) {
            const pm = chunk.match(/^\[(\d+)쪽/);
            return { pageNum: pm ? parseInt(pm[1], 10) : (idx + 1), text: chunk };
          });

      for (let pi = 0; pi < pageList.length; pi += 1) {
        const pg = pageList[pi];
        const rawText = String(pg.text || '');
        if (!rawText) continue;
        if (multiPageMode && isTocPage(rawText)) continue;
        if (!certTitleRe.test(rawText) || !certBodyRe.test(rawText)) continue;

        let certBody = rawText;
        const fm = certFooterRe.exec(certBody);
        if (fm && fm.index >= 15) {
          certBody = certBody.slice(0, fm.index);
        }
        certBody = certBody.replace(singleContractDateRe, ' ');

        const titleM = rawText.match(projTitleRe);
        const projectTitle = titleM && titleM[1] ? titleM[1].trim().slice(0, 45) : '';

        // Strict pass first: ONLY explicit completion labels, ranges (END date only), or period-labeled date pairs
        let found = extractPerformanceEndDates(certBody, utils, { allowBareSingleDate: false });
        // Fallback ONLY if OCR obliterated both period label and range symbol: keep ONLY the latest date on the page
        if (!found.length) {
          const fallback = extractPerformanceEndDates(certBody, utils, { allowBareSingleDate: true });
          if (fallback.length) {
            const latest = fallback.reduce(function (a, b) { return a.dateObj.timestamp >= b.dateObj.timestamp ? a : b; });
            found = [latest];
          }
        }
        // Single-project multi-phase certificate (not a multi-project table): keep ONLY the latest completion date on the page
        if (found.length > 1) {
          const projRangeLines = certBody.split(/\r?\n/).filter(function (ln) {
            return /(?:용역|사업)/.test(ln) && /(?:~|∼|〜|–|—|−|부터)/.test(ln) && /\d{2}/.test(ln);
          });
          if (projRangeLines.length < 2) {
            const latestEnd = found.reduce(function (a, b) { return a.dateObj.timestamp >= b.dateObj.timestamp ? a : b; });
            found = [latestEnd];
          }
        }
        for (let fi = 0; fi < found.length; fi += 1) {
          const item = found[fi];
          const key = `${item.dateObj.iso}|${pg.pageNum}|${projectTitle}`;
          if (seen.has(key)) continue;
          seen.add(key);
          entries.push({
            dateObj: item.dateObj,
            source: 'cert',
            pageNum: pg.pageNum,
            projectTitle,
            linePreview: item.linePreview
          });
        }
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
      const compactSubmittedText = fullSubmittedText.replace(/\s+/g, '');
      const hitTokens = tokens.filter(function (t) {
        return fullSubmittedText.indexOf(t) >= 0 || compactSubmittedText.indexOf(t.replace(/\s+/g, '')) >= 0;
      });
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
          criterionSummary: meta.projectName,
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
          criterionSummary: meta.projectName,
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
      const compactFullText = fullText.replace(/\s+/g, '');
      const hitTokens = tokens.filter(function (t) {
        return fullText.indexOf(t) >= 0 || compactFullText.indexOf(t.replace(/\s+/g, '')) >= 0;
      });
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
    let cachedPersonnelAudit = null;
    function getPersonnelAudit(reqEvs) {
      if (reqEvs && reqEvs.length) {
        cachedPersonnelAudit = analyzePersonnelSection(docs, reqEvs);
        return cachedPersonnelAudit;
      }
      if (!cachedPersonnelAudit) {
        cachedPersonnelAudit = analyzePersonnelSection(docs, null);
      }
      return cachedPersonnelAudit;
    }

    let cachedKpResult = null;
    function getKeyPersonnelProjects() {
      if (!cachedKpResult) {
        const auditForPeople = getPersonnelAudit(null);
        cachedKpResult = analyzeKeyPersonnelProjects(docs, auditForPeople.people);
      }
      return cachedKpResult;
    }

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
        const bodyNoToc = stripTocBlock(fullText);

        // 2-tier lookup for performance summary table (avoid earlier TOC/intro mentions before actual table)
        const tier1Re = /(?:최근\s*\d+\s*개?\s*년\s*간\s*관\s*련\s*사\s*업\s*실\s*적|관\s*련\s*사\s*업\s*실\s*적|주\s*요\s*사\s*업\s*실\s*적|사\s*업\s*실\s*적\s*현\s*황|수\s*행\s*실\s*적\s*총\s*괄)/g;
        const tableHintRe = /(?:사업기간|계약금액|발주처|용역기간|완료|\d{2}\.\d{1,2}\.)/;
        let perfIdx = -1;
        let t1m;
        let firstTier1 = -1;
        while ((t1m = tier1Re.exec(bodyNoToc)) !== null) {
          if (firstTier1 < 0) firstTier1 = t1m.index;
          if (tableHintRe.test(bodyNoToc.slice(t1m.index, t1m.index + 1000))) {
            perfIdx = t1m.index;
            break;
          }
        }
        if (perfIdx < 0 && firstTier1 >= 0) perfIdx = firstTier1;
        if (perfIdx < 0) {
          perfIdx = bodyNoToc.search(/(?:유사\s*용역\s*수행\s*실적|수행\s*실적)/);
        }

        let perfSlice = '';
        let tableEndEntries = [];
        if (perfIdx >= 0) {
          perfSlice = bodyNoToc.slice(perfIdx, perfIdx + 4000);
          const perfStopM = perfSlice.slice(30).match(/\n\s*(?:\[\d+쪽[^\n]*\n)?[^\n]{0,30}(?:핵\s*심\s*투\s*입\s*인\s*력|조\s*직\s*및\s*인\s*원|참\s*여\s*인\s*력\s*이\s*력|자\s*기\s*평\s*가\s*서)/);
          if (perfStopM) perfSlice = perfSlice.slice(0, 30 + perfStopM.index);
          tableEndEntries = extractPerformanceEndDates(perfSlice, utils).map(function (e) {
            return { dateObj: e.dateObj, source: 'table', linePreview: e.linePreview };
          });
        }

        const certEndEntries = extractCertPageEndDates(docs, utils);
        const hasCertPage = docs.some(function (d) {
          return getDocPagesNormalized(d).some(function (pg) {
            return /(?:용\s*역\s*(?:수\s*행|이\s*행|완\s*료)?\s*실\s*적\s*증\s*명\s*서|실\s*적\s*증\s*명\s*서|실\s*적\s*확\s*인\s*서)/.test(pg.text || '');
          });
        });
        const endEntries = [];
        const mergedSeen = new Set();
        const rawMerged = certEndEntries.concat(tableEndEntries);
        for (let mi = 0; mi < rawMerged.length; mi += 1) {
          const e = rawMerged[mi];
          const key = `${e.dateObj.iso}|${e.source}`;
          if (mergedSeen.has(key)) continue;
          mergedSeen.add(key);
          endEntries.push(e);
        }

        if (perfIdx < 0 && certEndEntries.length === 0 && !hasCertPage) {
          status = scannedInfo.hasScanned ? 'warn' : 'fail';
          finding = '정량제안서에서 사업실적 표 및 실적증명서를 찾지 못해 실적 인정기간을 검증할 수 없습니다.';
          actionGuide = `${baseLabel}(${baseDate.iso})로부터 종료일 기준 ${recentYears}년 이내(${cutoffDate.iso} 이후 종료) 유사용역 수행실적표를 추가하세요.`;
        } else if (endEntries.length > 0) {
          const expired = endEntries.filter(function (e) { return e.dateObj.timestamp < cutoffDate.timestamp; });
          const valid = endEntries.filter(function (e) { return e.dateObj.timestamp >= cutoffDate.timestamp; });
          const certCount = endEntries.filter(function (e) { return e.source === 'cert'; }).length;
          const tableCount = endEntries.filter(function (e) { return e.source === 'table'; }).length;
          const srcParts = [];
          if (certCount > 0) srcParts.push(`실적증명서 ${certCount}건`);
          if (tableCount > 0) srcParts.push(`실적표 ${tableCount}건`);
          const srcSummary = srcParts.join(', ');

          const uniqIso = function (arr) {
            const s = new Set();
            const out = [];
            for (let ui = 0; ui < arr.length; ui += 1) {
              const iso = arr[ui].dateObj.iso;
              if (!s.has(iso)) { s.add(iso); out.push(iso); }
            }
            return out;
          };
          const allDatesStr = uniqIso(endEntries).join(', ');
          const validDatesStr = uniqIso(valid).join(', ');
          const expDatesStr = uniqIso(expired).join(', ');

          if (expired.length > 0) {
            status = 'fail';
            finding = `${baseLabel}(${baseDate.iso})로부터 종료일 기준 ${recentYears}년 이내(${cutoffDate.iso} 이후 종료) 실적만 인정되나, 종료일이 기준일 이전인 실적(${expDatesStr})이 감지되었습니다. (${srcSummary})`;
            actionGuide = `해당 종료일(${expDatesStr})의 실적이 제외 대상인지 확인하고, 삭제하거나 ${cutoffDate.iso} 이후 종료된 실적으로 교체하세요.`;
            evidence = `종료일 감지(${srcSummary}): ${allDatesStr} / 기준: ${cutoffDate.iso} 이후`;
          } else {
            status = 'pass';
            finding = `감지된 모든 실적 종료일(${validDatesStr})이 ${baseLabel}(${baseDate.iso}) 기준 ${recentYears}년 이내(${cutoffDate.iso} 이후 종료) 조건을 충족합니다. (${srcSummary})`;
            evidence = `종료일 감지(${srcSummary}): ${validDatesStr} / 기준: ${cutoffDate.iso} 이후`;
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
      } else if (item.checkType === 'personnel_resumes') {
        const auditForResumes = getPersonnelAudit(null);
        const rs = auditForResumes.resumeCheckSummary || { rosterSource: auditForResumes.rosterSource, total: 0, withResume: 0, missingNames: [], mismatchedPeople: [] };
        if (rs.total === 0) {
          const match = matchAcrossDocs(docs, params.keywords || [item.title], []);
          if (match.found) {
            status = 'pass';
            finding = `정량제안서에서 "${item.title}" 관련 내용이 확인되었습니다. (기준 명단 자동 추출 실패)`;
            evidence = match.evidence;
          } else {
            status = scannedInfo.hasScanned ? 'warn' : 'fail';
            finding = scannedInfo.hasScanned
              ? '텍스트에서 참여인력 이력사항을 찾지 못했습니다. 스캔/이미지 여부를 확인하세요.'
              : '제안서에서 참여인력 이력사항 페이지를 찾지 못했습니다.';
            actionGuide = '1. 제안업체의 조직 및 인원 현황(또는 자기평가서 ②수행조직 및 수행인력) 기준 전원 이력사항을 첨부하세요.';
          }
        } else if (rs.missingNames.length > 0 || rs.mismatchedPeople.length > 0) {
          status = 'fail';
          const detailParts = [];
          if (rs.missingNames.length) detailParts.push(`이력사항 누락: ${rs.missingNames.join(', ')}`);
          if (rs.mismatchedPeople.length) {
            detailParts.push(`불일치: ${rs.mismatchedPeople.map(function (mp) { return `${mp.name}(${mp.issues.join(', ')})`; }).join(', ')}`);
          }
          finding = `기준(${rs.rosterSource}, ${rs.total}명) 대비 이력사항 확인 ${rs.withResume}/${rs.total}명 · ${detailParts.join(' · ')}`;
          actionGuide = `${rs.rosterSource} 기준 인원 명단·등급·참여율·직위와 참여인력 이력사항을 일치시키세요.`;
          evidence = `기준 출처: ${rs.rosterSource} (${rs.withResume}/${rs.total}명 확인)`;
          const resumeTopics = [
            { topic: '기준 출처', status: 'ok', items: [`${rs.rosterSource} (${rs.withResume}/${rs.total}명 확인)`] }
          ];
          if (rs.missingNames.length) {
            resumeTopics.push({ topic: '이력사항 누락', status: 'fail', items: rs.missingNames.slice() });
          }
          if (rs.mismatchedPeople.length) {
            resumeTopics.push({
              topic: '항목 불일치',
              status: 'fail',
              items: rs.mismatchedPeople.map(function (mp) { return `${mp.name}: ${mp.issues.join(', ')}`; })
            });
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
            details: { topicSummaries: resumeTopics, hasScanned: scannedInfo.hasScanned }
          });
          continue;
        } else {
          status = 'pass';
          finding = `기준(${rs.rosterSource}, ${rs.total}명)의 참여인력 이력사항이 모두 확인되었고 등급·참여율·직위가 일치합니다.`;
          evidence = `기준 출처: ${rs.rosterSource} (${rs.withResume}/${rs.total}명 확인)`;
        }
      } else if (item.checkType === 'personnel_audit') {
        const audit = getPersonnelAudit(params.requiredEvidences);
        const missingContent = audit.contentChecks.filter(function (c) { return !c.ok; }).map(function (c) { return c.label; });
        const missingEv = audit.evidenceSummary.filter(function (e) { return e.required && !e.attached; }).map(function (e) { return e.label; });
        const partialEv = audit.evidenceSummary.filter(function (e) { return e.required && e.status === 'partial'; }).map(function (e) { return `${e.label}(${e.occurrenceCount}건/${audit.people.length}명)`; });
        const hasPlaceholders = audit.blankPlaceholders.length > 0;
        const careerErrorPeople = audit.perPersonMatrix.filter(function (pm) { return pm.careerCheck && pm.careerCheck.status === 'fail'; });
        const careerCertDiffPeople = audit.perPersonMatrix.filter(function (pm) { return pm.careerCertComparison && pm.careerCertComparison.status === 'warn'; });
        const dupProjectPeople = audit.perPersonMatrix.filter(function (pm) { return pm.duplicateProjects && pm.duplicateProjects.length > 0; });
        const rosterErrorPeople = audit.perPersonMatrix.filter(function (pm) { return pm.rosterMismatches && pm.rosterMismatches.length > 0; });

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
        if (careerCertDiffPeople.length) {
          parts.push(`경력증명서·경력기간 상이(확인필요): ${careerCertDiffPeople.map(function (pm) { return `${pm.name}(${pm.careerCertComparison.message})`; }).join(', ')}`);
        }
        if (dupProjectPeople.length) {
          parts.push(`중복 참여용역: ${dupProjectPeople.map(function (pm) { return `${pm.name}(${pm.duplicateProjects.map(function (d) { return d.title; }).join(', ')})`; }).join(', ')}`);
        }

        // 주제별 분리 요약 (UI 표 렌더링용 — 한 문장 나열 방지)
        const topicSummaries = [];
        topicSummaries.push({
          topic: '감지 인원',
          status: audit.people.length ? 'ok' : 'warn',
          items: [
            audit.people.length
              ? `${audit.people.length}명 (${audit.people.map(function (p) { return p.name; }).join(', ')})`
              : '감지 인원명 없음 (표 스캔 또는 자유형식 확인 필요)'
          ].concat(audit.rosterSource ? [`기준 출처: ${audit.rosterSource}`] : [])
        });

        const contentIssues = [];
        if (missingContent.length) contentIssues.push(`내용 미확인: ${missingContent.join(', ')}`);
        if (hasPlaceholders) contentIssues.push(`미기재 표기 감지: ${audit.blankPlaceholders.join(', ')}`);
        topicSummaries.push({
          topic: '내용 입력',
          status: contentIssues.length ? 'warn' : 'ok',
          items: contentIssues.length ? contentIssues : ['주요 항목(총괄표·이력사항·역할·등급·참여율) 입력 확인']
        });

        if (missingEv.length > 0) {
          topicSummaries.push({
            topic: '필수 증빙 미첨부',
            status: scannedInfo.hasScanned ? 'warn' : 'fail',
            items: missingEv.map(function (lbl) {
              return `${lbl} 미확인${scannedInfo.hasScanned ? ' (스캔 PDF 확인 필요)' : ''}`;
            })
          });
        }
        if (partialEv.length > 0) {
          topicSummaries.push({
            topic: '증빙 수량 부족 의심',
            status: 'warn',
            items: partialEv.slice()
          });
        }
        if (missingEv.length === 0 && partialEv.length === 0) {
          topicSummaries.push({
            topic: '증빙 첨부 현황',
            status: 'ok',
            items: ['요구 증빙 서류 첨부 확인']
          });
        }
        const optEdu = (audit.evidenceSummary || []).find(function (e) { return e.key === 'education' && !e.required && !e.attached; });
        if (optEdu) {
          topicSummaries.push({
            topic: '학력증명서(선택)',
            status: 'opt',
            items: ['미감지 (해당 시 첨부)']
          });
        }
        if (rosterErrorPeople.length > 0) {
          topicSummaries.push({
            topic: '이력사항 누락·불일치',
            status: 'fail',
            items: rosterErrorPeople.map(function (pm) {
              return `${pm.name}: ${pm.rosterMismatches.join(', ')}`;
            })
          });
        }
        topicSummaries.push({
          topic: '경력기간 오류',
          status: careerErrorPeople.length ? 'fail' : 'ok',
          items: careerErrorPeople.length
            ? careerErrorPeople.map(function (pm) { return `${pm.name}: ${pm.careerCheck.issues[0]}`; })
            : ['이상 없음']
        });
        if (careerCertDiffPeople.length > 0) {
          topicSummaries.push({
            topic: '경력증명서·경력기간 대조',
            status: 'warn',
            items: careerCertDiffPeople.map(function (pm) { return `${pm.name}: ${pm.careerCertComparison.message} (확인필요)`; })
          });
        }
        topicSummaries.push({
          topic: '중복 참여용역',
          status: dupProjectPeople.length ? 'fail' : 'ok',
          items: dupProjectPeople.length
            ? dupProjectPeople.map(function (pm) {
                return `${pm.name}: ${pm.duplicateProjects.map(function (d) { return `${d.title} (${d.count}회)`; }).join(', ')}`;
              })
            : ['없음']
        });

        if ((missingEv.length > 0 && !scannedInfo.hasScanned) || careerErrorPeople.length > 0 || dupProjectPeople.length > 0) {
          status = 'fail';
          finding = parts.join(' · ');
          const acts = [];
          if (missingEv.length) acts.push(`누락된 증빙(${missingEv.join(', ')})을 실제 본문/별첨으로 첨부하세요(목차 기재만으로는 불인정)`);
          if (careerErrorPeople.length) acts.push('경력기간 역전·비정상 날짜 오류를 수정하세요');
          if (careerCertDiffPeople.length) acts.push('경력증명서 기간과 이력사항 경력기간이 상이한 인원은 타사·이전 경력 포함 여부를 육안 확인하세요');
          if (dupProjectPeople.length) acts.push('중복 기재된 참여용역을 정리하세요');
          actionGuide = acts.join(' · ');
        } else if (missingEv.length > 0 && scannedInfo.hasScanned) {
          status = 'warn';
          finding = parts.join(' · ') + ' (스캔 PDF 포함)';
          actionGuide = `스캔 페이지에 [${missingEv.join(', ')}]가 포함되어 있는지 OCR 실행 또는 스캔 뷰어로 확인하세요.`;
        } else if (careerCertDiffPeople.length > 0 || partialEv.length > 0 || missingContent.length > 0 || hasPlaceholders || audit.people.length === 0) {
          status = 'warn';
          finding = parts.join(' · ');
          const acts = [];
          if (careerCertDiffPeople.length) acts.push('경력증명서 기간과 이력사항 경력기간이 상이한 인원은 타사·이전 경력 포함 여부를 육안 확인하세요');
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
          details: { personnelAudit: audit, topicSummaries, hasScanned: scannedInfo.hasScanned }
        });
        continue;
      } else if (item.checkType === 'personnel_org_chart') {
        const orgPeople = getPersonnelAudit(null).people || [];
        const orgResult = analyzePersonnelOrgChart(docs, orgPeople);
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
      } else if (item.checkType === 'perf_fallback_proof') {
        const cleanDocs = docs.map(function (d) {
          return Object.assign({}, d, { text: stripTocBlock(d.text || '') });
        });
        const bodyNoToc = stripTocBlock(fullText);
        const hasCompanyPerf = /(?:최근\s*\d+\s*개?\s*년\s*간\s*관\s*련\s*사\s*업\s*실\s*적|관\s*련\s*사\s*업\s*실\s*적|주\s*요\s*사\s*업\s*실\s*적|사\s*업\s*실\s*적\s*현\s*황|수\s*행\s*실\s*적\s*총\s*괄|유\s*사\s*(?:사\s*업|용\s*역)\s*수\s*행\s*실\s*적)/.test(bodyNoToc);
        const perfCertMatch = matchAcrossDocs(cleanDocs, ['용역수행 실적증명서', '용역수행실적증명서', '용역이행실적증명서', '용역실적증명서', '실적증명서', '이행실적증명서', '수행실적증명서'], []);
        const companyMissingCert = hasCompanyPerf && !perfCertMatch.found;

        const kpRes = getKeyPersonnelProjects();
        const kpMissingCertEntries = (kpRes.entries || []).filter(function (e) {
          return !e.excluded && (!e.evidenceFound || /계약서/.test(e.evidenceType || ''));
        });
        const kpMissingCert = kpRes.totalCount > 0 && kpMissingCertEntries.length > 0;

        // 실적증명서가 모두 확인되었거나 유사사업 실적이 없는 경우, 검토 결과에서 생략
        if (!companyMissingCert && !kpMissingCert) {
          continue;
        }

        const contractMatch = matchAcrossDocs(cleanDocs, ['계약서', '용역계약서', '표준계약서', '계약서 사본'], []);
        const taxMatch = matchAcrossDocs(cleanDocs, ['세금계산서', '전자세금계산서'], []);
        const targetLabel = kpMissingCertEntries.length
          ? kpMissingCertEntries.map(function (e) { return `"${e.projectName}"`; }).join(', ')
          : '유사사업 수행실적';

        if (contractMatch.found && taxMatch.found) {
          status = 'pass';
          finding = `실적증명서가 미확인된 ${targetLabel}에 대해 대체 증빙(계약서 사본·세금계산서)이 모두 확인되었습니다.`;
          evidence = [contractMatch.evidence, taxMatch.evidence].filter(Boolean).join(' / ');
        } else if (contractMatch.found || taxMatch.found) {
          const foundName = contractMatch.found ? '계약서 사본' : '세금계산서';
          const missName = contractMatch.found ? '세금계산서' : '계약서 사본';
          status = 'warn';
          finding = `실적증명서가 미확인된 ${targetLabel}에 대해 ${foundName}는 확인되었으나, ${missName}가 확인되지 않았습니다.`;
          actionGuide = `실적증명서가 없는 경우 계약서 사본과 세금계산서를 함께 첨부하세요. (${missName} 확인 필요)`;
          evidence = contractMatch.found ? contractMatch.evidence : taxMatch.evidence;
        } else {
          status = scannedInfo.hasScanned ? 'warn' : 'fail';
          finding = `실적증명서가 미확인된 ${targetLabel}에 대해 대체 증빙(계약서 사본·세금계산서)도 확인되지 않았습니다.`;
          actionGuide = `해당 실적(${targetLabel})의 실적증명서 또는 계약서 사본+세금계산서를 첨부하세요.`;
        }
      } else if (item.checkType === 'key_personnel_projects') {
        const kpResult = getKeyPersonnelProjects();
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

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
      if (!inToc && /^(?:\[\d+쪽\]\s*)?(?:\d+[.\)]?\s*)?목\s*차\s*$/.test(trimmed)) {
        inToc = true;
        tocLineCount = 0;
        tocCharCount = 0;
        continue;
      }
      if (inToc) {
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
    '법인', '개인', '위임', '신분', '청렴', '보안', '서약', '확약', '동의', '신청', '등록', '신고'
  ]);

  function isLikelyKoreanName(cand) {
    if (!cand || !/^[가-힣]{2,4}$/.test(cand)) return false;
    if (NAME_STOPWORDS.has(cand)) return false;
    if (/(?:서|표|증|부|원|청|시|군|구|도|팀|과|실|처|부서|기술|업무|역할|기관|회사|용역|사업|등급|경력|자격|보험|증명|현황|이력|목록|내역|계획|합계)$/.test(cand)) return false;
    return true;
  }

  function analyzePersonnelSection(docs, requiredEvidenceTypes) {
    const bodyTexts = (docs || []).map(function (d) {
      return { doc: d, body: stripTocBlock(d.text || '') };
    });
    const combinedBody = bodyTexts.map(function (x) { return x.body; }).join('\n\n');

    // Focus area for participant table / resumes
    const pIdx = combinedBody.search(/(?:참여인력|투입인력|인력\s*총괄|개인별\s*이력|이력사항)/);
    const pSlice = pIdx >= 0 ? combinedBody.slice(pIdx, pIdx + 4500) : combinedBody;

    // 1. Extract participant names
    const peopleMap = new Map();
    function addPerson(name, roleHint) {
      if (!isLikelyKoreanName(name)) return;
      if (!peopleMap.has(name)) {
        peopleMap.set(name, { name, roleHint: roleHint || '' });
      } else if (roleHint && !peopleMap.get(name).roleHint) {
        peopleMap.get(name).roleHint = roleHint;
      }
    }

    const nameLabelRe = /(?:성\s*명|이\s*름)\s*[:：\|]?\s*([가-힣]{2,4})(?=\s|$|[,/\|(]|부장|차장|과장|대리|사원|이사|팀장)/g;
    let m;
    while ((m = nameLabelRe.exec(pSlice)) !== null) {
      addPerson(m[1], '');
    }
    const roleNameRe = /(?:PM|사업책임자|PL|개발팀장|분석팀장|설계팀장|팀장|수석|책임|선임|주임|연구원|부장|차장|과장|대리)\s*(?:\([^)]{0,10}\))?\s*[:：\|]?\s*([가-힣]{2,4})(?=\s|$|[,/\|(]|부장|차장|과장|대리|사원|이사|특급|고급|중급|초급)/g;
    while ((m = roleNameRe.exec(pSlice)) !== null) {
      const prefix = m[0].split(/[:：\|\s]/)[0];
      addPerson(m[1], prefix);
    }
    const nameTitleRe = /(?:^|\n|\|)\s*(?:\d+[.\)]?\s*)?([가-힣]{2,4})\s+(?:부장|차장|과장|대리|이사|대표이사|팀장|실장|특급기술자|고급기술자|중급기술자|초급기술자|특급|고급|중급|초급)/g;
    while ((m = nameTitleRe.exec(pSlice)) !== null) {
      addPerson(m[1], '');
    }
    const people = Array.from(peopleMap.values()).slice(0, 15);

    // 2. Content completeness checks
    const placeholderMatches = [];
    const phRe = /(작성\s*요망|기재\s*요망|미\s*정|TBD|OOO|○○○|00년|공\s*란|\(기재\)|\(입력\))/gi;
    while ((m = phRe.exec(pSlice)) !== null) {
      const val = m[1].replace(/\s+/g, '');
      if (placeholderMatches.indexOf(val) < 0) placeholderMatches.push(val);
    }

    const contentChecks = [
      { key: 'summaryTable', label: '총괄표', ok: /(?:참여인력\s*총괄|인력\s*총괄표|투입인력\s*현황|참여인력\s*현황|총괄표)/.test(combinedBody) },
      { key: 'resume', label: '이력사항', ok: /(?:이력사항|개인별\s*이력|참여인력\s*이력|경력사항)/.test(combinedBody) },
      { key: 'pmRole', label: 'PM/담당역할', ok: /(?:PM|사업책임자|프로젝트\s*매니저|담당업무|수행역할|투입분야)/.test(pSlice) },
      { key: 'gradeExp', label: '기술등급/경력', ok: /(?:특급|고급|중급|초급)/.test(pSlice) || /경력\s*[:：]?\s*\d{1,2}\s*년/.test(pSlice) },
      { key: 'allocation', label: '참여율/투입기간', ok: /(?:참여율|투입률|\d{1,3}\s*%|투입\s*기간|\d{1,2}\s*개월|\d+(?:\.\d+)?\s*M\/?M)/i.test(pSlice) }
    ];

    // 3. Evidence attachment checks (TOC stripped!)
    const evTypes = (requiredEvidenceTypes && requiredEvidenceTypes.length)
      ? requiredEvidenceTypes
      : [
          { key: 'employment', label: '재직증명서', kw: ['재직증명서'], required: true },
          { key: 'insurance', label: '4대보험가입증명서', kw: ['4대보험', '4대사회보험', '건강보험자격득실', '국민연금', '가입내역서', '가입증명서', '사업장가입자명부'], required: true },
          { key: 'career', label: '경력증명서', kw: ['경력증명서', '소프트웨어기술자 경력', 'SW기술자 경력'], required: true },
          { key: 'license', label: '자격증 사본', kw: ['자격증', '기술사', '정보처리기사', '감리사'], required: true },
          { key: 'education', label: '학력증명서', kw: ['학력증명서', '졸업증명서'], required: false }
        ];

    const evidenceSummary = evTypes.map(function (ev) {
      const matchedFiles = [];
      let occurrenceCount = 0;
      const isCollective = ev.key === 'insurance';

      for (let i = 0; i < bodyTexts.length; i += 1) {
        const { doc, body } = bodyTexts[i];
        const fname = (doc.fileName || '').toLowerCase();
        const fileHit = ev.kw.some(function (k) {
          const kn = k.toLowerCase().replace(/\s+/g, '');
          return kn.length >= 2 && fname.replace(/\s+/g, '').indexOf(kn) >= 0;
        });

        // Count actual body occurrences (excluding simple TOC lines)
        let localHits = 0;
        const lowerBody = body.toLowerCase();
        const seenPositions = [];
        for (let k = 0; k < ev.kw.length; k += 1) {
          const term = ev.kw[k].toLowerCase();
          let pos = lowerBody.indexOf(term);
          while (pos >= 0) {
            // Deduplicate hits within 120 chars of each other (same doc/header)
            if (!seenPositions.some(function (p) { return Math.abs(p - pos) < 120; })) {
              seenPositions.push(pos);
              localHits += 1;
            }
            pos = lowerBody.indexOf(term, pos + term.length);
          }
        }

        if (fileHit || localHits > 0) {
          matchedFiles.push(doc.fileName);
          occurrenceCount += Math.max(fileHit ? 1 : 0, localHits);
        }
      }

      const attached = occurrenceCount > 0;
      let status = attached ? 'ok' : (ev.required ? 'missing' : 'optional');
      if (attached && !isCollective && people.length >= 2 && occurrenceCount < people.length) {
        // Check if per-person check below confirms partial coverage
        status = 'partial';
      }

      return {
        key: ev.key,
        label: ev.label,
        kw: ev.kw,
        required: !!ev.required,
        attached,
        isCollective,
        occurrenceCount,
        matchedFiles,
        status
      };
    });

    // 4. Per-person proximity evidence matrix
    const perPersonMatrix = people.map(function (person) {
      const evidences = {};
      evidenceSummary.forEach(function (ev) {
        // First check if a dedicated file name contains BOTH the person's name and the evidence keyword
        let hasForPerson = bodyTexts.some(function (bt) {
          const fn = (bt.doc.fileName || '');
          if (fn.indexOf(person.name) < 0) return false;
          return ev.kw.some(function (k) { return fn.replace(/\s+/g, '').indexOf(k.replace(/\s+/g, '')) >= 0; });
        });

        if (!hasForPerson) {
          // Check body proximity: person's name within 350 chars of evidence keyword
          for (let bi = 0; bi < bodyTexts.length && !hasForPerson; bi += 1) {
            const txt = bodyTexts[bi].body;
            let nPos = txt.indexOf(person.name);
            while (nPos >= 0 && !hasForPerson) {
              const nearStart = Math.max(0, nPos - 180);
              const nearEnd = Math.min(txt.length, nPos + 350);
              const nearSlice = txt.slice(nearStart, nearEnd);
              // Stop proximity check if another participant appears closer between name and keyword
              if (ev.kw.some(function (k) { return nearSlice.indexOf(k) >= 0; })) {
                // Make sure no other person's certificate heading sits right next to the keyword
                const kwHit = ev.kw.find(function (k) { return nearSlice.indexOf(k) >= 0; });
                const kwLocalIdx = nearSlice.indexOf(kwHit);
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
        // Collective 4대보험 명부 covers all listed staff if attached
        if (!hasForPerson && ev.isCollective && ev.attached) {
          hasForPerson = true;
        }
        evidences[ev.key] = hasForPerson;
      });
      return {
        name: person.name,
        roleHint: person.roleHint,
        evidences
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

    // 2. Body text match (keywords first, then structural signatures)
    const combinedTerms = kws.concat(sigs);
    for (let i = 0; i < docs.length; i += 1) {
      const doc = docs[i];
      const text = doc.text || '';
      const lower = text.toLowerCase();
      for (let k = 0; k < combinedTerms.length; k += 1) {
        const term = combinedTerms[k];
        if (!term || term.length < 2) continue;
        const idx = lower.indexOf(term.toLowerCase());
        if (idx >= 0) {
          return {
            found: true,
            matchType: k < kws.length ? 'keyword' : 'signature',
            doc,
            keyword: term,
            index: idx,
            evidence: `${doc.fileName}: ${utils.extractSnippet(text, idx, 100)}`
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
        const match = matchAcrossDocs(docs, params.keywords || ['신용평가등급확인서', '신용평가등급'], ['기업신용평가', '나이스디앤비', '이크레더블', '한국기업데이터', 'KoDATA']);
        if (!match.found) {
          status = scannedInfo.hasScanned ? 'warn' : 'fail';
          finding = scannedInfo.hasScanned
            ? '텍스트에서 신용평가등급확인서를 찾지 못했습니다. 스캔 이미지 PDF 페이지에 포함되어 있을 수 있습니다.'
            : '정량제안서에서 신용평가등급확인서가 확인되지 않았습니다.';
          actionGuide = '공공기관 제출용 신용평가등급확인서(공고일 이전 평가, 유효기간 내)를 반드시 첨부하세요.';
        } else {
          const slice = match.doc.text.slice(Math.max(0, match.index - 80), Math.min(match.doc.text.length, match.index + 900));
          const gradeMatch = slice.match(/\b(AAA|AA[+\-0]?|A[+\-0]?|BBB[+\-0]?|BB[+\-0]?|B[+\-0]?|CCC[+\-0]?|CC|C|D)\b/);
          const gradeStr = gradeMatch ? gradeMatch[1] : '';

          // Look for explicit expiry/validity date
          const validUntilMatch = slice.match(/(?:유효기간|만료일|유효기한)[^\n\d]{0,25}(?:~|∼|-|부터\s*\d{4}[.\-\/년]\s*\d{1,2}[.\-\/월]\s*\d{1,2}\s*일?\s*(?:까지|~|∼|-)\s*)?(20\d{2}\s*[.\-\/년]\s*\d{1,2}\s*[.\-\/월]\s*\d{1,2}\s*일?)/);
          const allNearDates = utils.extractAllDates(slice);

          let expiryDate = null;
          if (validUntilMatch) {
            expiryDate = utils.parseKoreanDate(validUntilMatch[1]);
          }
          // If range like "2025.12.01 ~ 2026.11.30", capture the END date
          const rangeMatch = slice.match(/(20\d{2}\s*[.\-\/년]\s*\d{1,2}\s*[.\-\/월]\s*\d{1,2}\s*일?)\s*(?:~|∼|–|-|부터)\s*(20\d{2}\s*[.\-\/년]\s*\d{1,2}\s*[.\-\/월]\s*\d{1,2}\s*일?)/);
          if (rangeMatch) {
            const endDt = utils.parseKoreanDate(rangeMatch[2]);
            if (endDt) expiryDate = endDt;
          } else if (!expiryDate && allNearDates.length) {
            const expHint = allNearDates.find(function (d) { return /유효|만료|까지/.test(d.context); });
            if (expHint) expiryDate = expHint;
          }

          if (expiryDate && expiryDate.timestamp < refDate.timestamp) {
            status = 'fail';
            finding = `신용평가등급확인서${gradeStr ? `(등급: ${gradeStr})` : ''}의 유효기간(${expiryDate.iso})이 기준일(${refDate.iso})보다 이전으로 만료되었습니다!`;
            actionGuide = '입찰참가자격 및 경영상태 점수를 인정받으려면 유효기간이 남아 있는 최신 신용평가등급확인서로 즉시 교체하세요.';
          } else if (expiryDate) {
            status = 'pass';
            finding = `신용평가등급확인서 확인됨${gradeStr ? ` (등급: ${gradeStr})` : ''}, 유효기간(${expiryDate.iso})이 기준일(${refDate.iso}) 기준으로 유효합니다.`;
          } else {
            status = 'warn';
            finding = `신용평가등급확인서는 확인되었으나${gradeStr ? ` (등급: ${gradeStr})` : ''} 유효기간 만료일을 자동 판독하지 못했습니다.`;
            actionGuide = `유효기간이 기준일(${refDate.iso}) 이후인지, 공공기관 제출용인지 직접 확인하세요.`;
          }
          evidence = match.evidence;
        }
      } else if (item.checkType === 'personnel_audit') {
        const audit = analyzePersonnelSection(docs, params.requiredEvidences);
        const missingContent = audit.contentChecks.filter(function (c) { return !c.ok; }).map(function (c) { return c.label; });
        const missingEv = audit.evidenceSummary.filter(function (e) { return e.required && !e.attached; }).map(function (e) { return e.label; });
        const partialEv = audit.evidenceSummary.filter(function (e) { return e.required && e.status === 'partial'; }).map(function (e) { return `${e.label}(${e.occurrenceCount}건/${audit.people.length}명)`; });
        const hasPlaceholders = audit.blankPlaceholders.length > 0;

        const parts = [];
        parts.push(audit.people.length
          ? `감지 인원 ${audit.people.length}명(${audit.people.map(function (p) { return p.name; }).join(', ')})`
          : '감지 인원명 없음(표 스캔 또는 자유형식 확인 필요)');
        if (missingContent.length) parts.push(`내용 미확인: ${missingContent.join(', ')}`);
        if (hasPlaceholders) parts.push(`미기재 표기 감지: ${audit.blankPlaceholders.join(', ')}`);
        if (missingEv.length) parts.push(`필수 증빙 미첨부: ${missingEv.join(', ')}`);
        if (partialEv.length) parts.push(`증빙 수량 부족 의심: ${partialEv.join(', ')}`);

        if (missingEv.length > 0 && !scannedInfo.hasScanned) {
          status = 'fail';
          finding = parts.join(' · ');
          actionGuide = `누락된 증빙(${missingEv.join(', ')})을 실제 본문/별첨으로 첨부하세요. (목차 기재만으로는 인정되지 않습니다)`;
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
          finding = `${parts.join(' · ')} — 주요 내용 및 요구 증빙이 모두 확인되었습니다.`;
          actionGuide = '인원별 증빙 서류의 성명·발급일·직인 일치 여부를 최종 육안 확인하세요.';
        }

        evidence = `내용 ${audit.contentChecks.filter(function (c) { return c.ok; }).length}/${audit.contentChecks.length} 충족 · 증빙 ${audit.evidenceSummary.filter(function (e) { return e.attached; }).length}/${audit.evidenceSummary.length}종 감지`;
        // Attach structured details for UI matrix rendering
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
        const effectiveDocs = (cat === 'personnel' && /재직|4대보험|경력증명서|자격증|학력/.test(item.title))
          ? docs.map(function (d) { return Object.assign({}, d, { text: stripTocBlock(d.text || '') }); })
          : docs;
        const match = matchAcrossDocs(effectiveDocs, params.keywords || [item.title], []);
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

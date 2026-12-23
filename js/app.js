/**
 * window.BidReview App Controller
 * 업로드 → 기준 추출/편집 → 자동 대조 검토 → 수동 보정/내보내기/스캔 뷰어
 */
(function (global) {
  'use strict';

  const { Parsers, CriteriaExtractor, ReviewEngine, SampleData } = global.BidReview;

  const state = {
    docs: {
      notice: [],
      rfp: [],
      other: [],
      quant: []
    },
    noticeCriteria: null,
    rfpCriteria: null,
    otherResults: [],
    quantResults: [],
    overrides: {}, // { [rowId]: { status, memo } }
    userEditedMeta: {
      notice: {},
      rfp: {}
    },
    filters: {
      allStatus: 'all',
      allScope: 'all',
      otherStatus: 'all',
      otherGroup: 'all',
      quantStatus: 'all',
      quantGroup: 'all'
    },
    ocr: {
      running: false,
      cancelRequested: false,
      queue: []
    },
    viewer: {
      docId: '',
      pageNumber: 1,
      mode: 'text'
    }
  };

  const GROUP_LABELS = {
    basic: '기본 입찰참가 서류 (6종)',
    agent: '입찰대리인 재직여부 확인서류 (4종)',
    qualification: '입찰참가자격 증명 및 기타 서류'
  };

  const RFP_CAT_LABELS = {
    toc: '1. 목차 및 작성형식',
    personnel: '2. 참여인력',
    performance: '3. 실적',
    financial: '4. 경영현황',
    etc: '5. 기타 (신인도·가점·별지서식)'
  };

  const STATUS_LABELS = {
    pass: '적합',
    fail: '부적합(어긋남)',
    warn: '확인필요',
    na: '해당없음'
  };

  function el(id) {
    return document.getElementById(id);
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatBytes(bytes) {
    const b = Number(bytes) || 0;
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
    return `${(b / (1024 * 1024)).toFixed(1)} MB`;
  }

  let toastTimer = null;
  function showToast(msg) {
    const t = el('toast');
    if (!t) return;
    t.textContent = msg;
    t.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      t.hidden = true;
    }, 3200);
  }

  function updateStepper() {
    const hasCriteria = !!(state.docs.notice.length || state.docs.rfp.length);
    const hasSubmitted = !!(state.docs.other.length || state.docs.quant.length);
    const hasResults = !!(state.otherResults.length || state.quantResults.length);

    const s1 = el('stepNav1');
    const s2 = el('stepNav2');
    const s3 = el('stepNav3');
    [s1, s2, s3].forEach(function (n) {
      if (n) n.classList.remove('is-active', 'is-done');
    });

    if (!hasCriteria) {
      s1.classList.add('is-active');
    } else if (!hasSubmitted && !hasResults) {
      s1.classList.add('is-done');
      s2.classList.add('is-active');
    } else {
      s1.classList.add('is-done');
      s2.classList.add('is-done');
      s3.classList.add('is-active');
    }
  }

  function renderFileList(role) {
    const listEl = el(`list${role.charAt(0).toUpperCase() + role.slice(1)}`);
    const countEl = el(`${role}Count`);
    const docs = state.docs[role] || [];
    if (countEl) countEl.textContent = `${docs.length}개`;
    if (!listEl) return;

    if (!docs.length) {
      listEl.innerHTML = '';
      return;
    }

    listEl.innerHTML = docs.map(function (doc) {
      let pdfBadge = '';
      if (doc.ext === 'pdf') {
        const hasHybrid = doc.hybridPages && doc.hybridPages.length > 0;
        if (doc.ocrApplied && !doc.hasScannedContent) {
          pdfBadge = `<span class="tag tag-green">OCR 완료 ${doc.ocrPages.length}쪽</span>`;
        } else if (doc.ocrApplied && doc.hasScannedContent) {
          pdfBadge = `<span class="tag tag-green">OCR 완료 ${doc.ocrPages.length}쪽</span> <span class="tag tag-warn">스캔/이미지 ${doc.scannedPages.length}쪽</span>`;
        } else if (doc.hasScannedContent) {
          pdfBadge = `<span class="tag tag-warn">${hasHybrid ? '스캔/이미지' : '스캔 의심'} ${doc.scannedPages.length}쪽</span>`;
        } else {
          pdfBadge = `<span class="tag tag-blue">텍스트/OCR PDF</span>`;
        }
      }
      const ocrBtn = (doc.ext === 'pdf' && doc.hasScannedContent && doc.pdfDoc)
        ? `<button type="button" class="btn btn-primary btn-xs" data-ocr-role="${escapeHtml(role)}" data-ocr-id="${escapeHtml(doc.id)}">🔍 스캔 OCR</button>`
        : '';
      const warnText = (doc.warnings && doc.warnings.length)
        ? `<div class="file-warning">⚠ ${escapeHtml(doc.warnings[0])}</div>`
        : '';
      return `
        <li class="file-item">
          <div class="file-info">
            <div class="file-name">${escapeHtml(doc.fileName)}</div>
            <div class="file-meta">
              <span class="tag tag-gray">.${escapeHtml(doc.ext)}</span>
              <span>${formatBytes(doc.fileSize)}</span>
              <span>${doc.pageCount}쪽</span>
              <span>텍스트 ${doc.text.length.toLocaleString()}자</span>
              ${pdfBadge}
            </div>
            ${warnText}
          </div>
          <div class="file-actions">
            ${ocrBtn}
            <button type="button" class="btn btn-outline btn-xs" data-view-doc="${escapeHtml(doc.id)}">원문/스캔 보기</button>
            <button type="button" class="btn btn-ghost btn-xs" data-remove-role="${escapeHtml(role)}" data-remove-id="${escapeHtml(doc.id)}">삭제</button>
          </div>
        </li>
      `;
    }).join('');
  }

  function renderAllFileLists() {
    ['notice', 'rfp', 'other', 'quant'].forEach(renderFileList);
    refreshViewerDocOptions();
    updateStepper();
  }

  function applyNoticeMetaEdit(key, rawVal, opts) {
    const o = opts || {};
    if (!state.noticeCriteria) return false;
    state.noticeCriteria.metadata = state.noticeCriteria.metadata || {};
    const val = String(rawVal == null ? '' : rawVal).trim();
    const prevVal = key === 'noticeDate'
      ? (state.noticeCriteria.metadata.noticeDate ? state.noticeCriteria.metadata.noticeDate.iso : '')
      : String(state.noticeCriteria.metadata[key] == null ? '' : state.noticeCriteria.metadata[key]);
    const changed = prevVal !== val;
    if (key === 'noticeDate') {
      state.noticeCriteria.metadata.noticeDate = CriteriaExtractor.parseKoreanDate(val);
    } else {
      state.noticeCriteria.metadata[key] = val;
    }
    if (o.recordUserEdit !== false) {
      state.userEditedMeta.notice[key] = val;
    }
    if (o.clearOverrides && (changed || o.forceClearOverrides)) {
      if (key === 'projectName') {
        delete state.overrides.cross_project_name;
        delete state.overrides.quant_cross_project;
      } else if (key === 'agency') {
        delete state.overrides.cross_agency;
      } else if (key === 'noticeNumber') {
        delete state.overrides.cross_notice_no;
      }
    }
    return changed;
  }

  function applyRfpMetaEdit(key, rawVal, opts) {
    const o = opts || {};
    if (!state.rfpCriteria) return false;
    state.rfpCriteria.metadata = state.rfpCriteria.metadata || {};
    const val = String(rawVal == null ? '' : rawVal).trim();
    let changed = false;
    if (key === 'maxPages') {
      const n = parseInt(val, 10);
      const pages = isNaN(n) || n <= 0 ? null : n;
      changed = state.rfpCriteria.metadata.maxPages !== pages;
      state.rfpCriteria.metadata.maxPages = pages;
      const idx = state.rfpCriteria.items.findIndex(function (it) { return it.checkType === 'page_limit'; });
      if (pages == null) {
        if (idx >= 0) state.rfpCriteria.items.splice(idx, 1);
      } else if (idx >= 0) {
        state.rfpCriteria.items[idx].title = `제출 분량 제한 (${pages}쪽 이내)`;
        state.rfpCriteria.items[idx].requirement = `정량제안서 전체 페이지 수가 ${pages}쪽 이내여야 합니다.`;
        state.rfpCriteria.items[idx].params = { maxPages: pages };
        state.rfpCriteria.items[idx].enabled = true;
      } else {
        state.rfpCriteria.items.push({
          id: `custom_rfp_limit_${Date.now()}`,
          category: 'toc',
          title: `제출 분량 제한 (${pages}쪽 이내)`,
          requirement: `정량제안서 전체 페이지 수가 ${pages}쪽 이내여야 합니다.`,
          requiredLevel: '필수',
          enabled: true,
          checkType: 'page_limit',
          params: { maxPages: pages },
          evidence: '사용자 직접 설정'
        });
      }
      if (o.rerenderRfp !== false) renderRfpCriteria();
    } else if (key === 'recentYears' || key === 'periodBase') {
      if (key === 'recentYears') {
        const y = parseInt(val, 10);
        const yrsNext = isNaN(y) || y <= 0 ? null : y;
        changed = state.rfpCriteria.metadata.recentYears !== yrsNext;
        state.rfpCriteria.metadata.recentYears = yrsNext;
      } else {
        const baseNext = val === 'noticeDate' ? 'noticeDate' : 'deadline';
        changed = state.rfpCriteria.metadata.periodBase !== baseNext;
        state.rfpCriteria.metadata.periodBase = baseNext;
      }
      const yrs = state.rfpCriteria.metadata.recentYears;
      const pBase = state.rfpCriteria.metadata.periodBase || 'deadline';
      const bLabel = pBase === 'noticeDate' ? '공고일' : '제출마감일';
      const idx = state.rfpCriteria.items.findIndex(function (it) { return it.checkType === 'performance_period'; });
      if (!yrs) {
        if (idx >= 0) state.rfpCriteria.items.splice(idx, 1);
      } else if (idx >= 0) {
        state.rfpCriteria.items[idx].title = `실적 인정기간 기준 (${bLabel} 기준 ${yrs}년 이내)`;
        state.rfpCriteria.items[idx].requirement = `${bLabel}로부터 각 실적의 종료일(완료일)이 ${yrs}년 이내여야 합니다.`;
        state.rfpCriteria.items[idx].params = { recentYears: yrs, periodBase: pBase };
        state.rfpCriteria.items[idx].enabled = true;
      } else {
        state.rfpCriteria.items.push({
          id: `custom_rfp_perf_${Date.now()}`,
          category: 'performance',
          title: `실적 인정기간 기준 (${bLabel} 기준 ${yrs}년 이내)`,
          requirement: `${bLabel}로부터 각 실적의 종료일(완료일)이 ${yrs}년 이내여야 합니다.`,
          requiredLevel: '필수',
          enabled: true,
          checkType: 'performance_period',
          params: { recentYears: yrs, periodBase: pBase },
          evidence: '사용자 직접 설정'
        });
      }
      if (o.rerenderRfp !== false) renderRfpCriteria();
    } else if (key === 'quantTotalScore') {
      const s = parseFloat(val);
      const scoreNext = isNaN(s) ? null : s;
      changed = state.rfpCriteria.metadata.quantTotalScore !== scoreNext;
      state.rfpCriteria.metadata.quantTotalScore = scoreNext;
    } else {
      const prevVal = String(state.rfpCriteria.metadata[key] == null ? '' : state.rfpCriteria.metadata[key]);
      changed = prevVal !== val;
      state.rfpCriteria.metadata[key] = val;
    }
    if (o.recordUserEdit !== false) {
      state.userEditedMeta.rfp[key] = val;
    }
    if (o.clearOverrides && (changed || o.forceClearOverrides) && key === 'projectName') {
      delete state.overrides.quant_cross_project;
    }
    return changed;
  }

  function syncMetaInputsToState() {
    if (state.noticeCriteria) {
      const noticeInputs = document.querySelectorAll('#noticeMetaGrid [data-meta-key]');
      noticeInputs.forEach(function (inp) {
        const key = inp.getAttribute('data-meta-key');
        const val = String(inp.value == null ? '' : inp.value).trim();
        const cur = key === 'noticeDate'
          ? (state.noticeCriteria.metadata && state.noticeCriteria.metadata.noticeDate ? state.noticeCriteria.metadata.noticeDate.iso : '')
          : String((state.noticeCriteria.metadata && state.noticeCriteria.metadata[key]) == null ? '' : state.noticeCriteria.metadata[key]);
        if (val !== cur) {
          applyNoticeMetaEdit(key, val, { recordUserEdit: true, clearOverrides: true });
        }
      });
    }
    if (state.rfpCriteria) {
      const rfpInputs = document.querySelectorAll('#rfpMetaGrid [data-rfp-meta-key]');
      rfpInputs.forEach(function (inp) {
        const key = inp.getAttribute('data-rfp-meta-key');
        const val = String(inp.value == null ? '' : inp.value).trim();
        const m = state.rfpCriteria.metadata || {};
        let cur = '';
        if (key === 'maxPages') cur = m.maxPages ? String(m.maxPages) : '';
        else if (key === 'recentYears') cur = m.recentYears ? String(m.recentYears) : '';
        else if (key === 'periodBase') cur = m.periodBase || 'deadline';
        else if (key === 'quantTotalScore') cur = m.quantTotalScore != null ? String(m.quantTotalScore) : '';
        else if (key === 'duration') {
          cur = m.duration || (state.noticeCriteria && state.noticeCriteria.metadata && state.noticeCriteria.metadata.duration) || '';
        } else {
          cur = String(m[key] == null ? '' : m[key]);
        }
        if (val !== String(cur)) {
          applyRfpMetaEdit(key, val, { recordUserEdit: true, clearOverrides: true, rerenderRfp: false });
        }
      });
    }
  }

  function rebuildCriteria(role) {
    if (role === 'notice') {
      if (!state.docs.notice.length) {
        state.noticeCriteria = null;
        state.userEditedMeta.notice = {};
      } else {
        state.noticeCriteria = CriteriaExtractor.extractNoticeCriteria(state.docs.notice);
        Object.keys(state.userEditedMeta.notice).forEach(function (k) {
          applyNoticeMetaEdit(k, state.userEditedMeta.notice[k], { recordUserEdit: false, clearOverrides: false });
        });
      }
      renderNoticeCriteria();
    } else if (role === 'rfp') {
      if (!state.docs.rfp.length) {
        state.rfpCriteria = null;
        state.userEditedMeta.rfp = {};
      } else {
        state.rfpCriteria = CriteriaExtractor.extractRfpCriteria(state.docs.rfp);
        Object.keys(state.userEditedMeta.rfp).forEach(function (k) {
          applyRfpMetaEdit(k, state.userEditedMeta.rfp[k], { recordUserEdit: false, clearOverrides: false, rerenderRfp: false });
        });
      }
      renderRfpCriteria();
    }
    updateStepper();
  }

  function renderNoticeCriteria() {
    const emptyEl = el('noticeCriteriaEmpty');
    const contentEl = el('noticeCriteriaContent');
    const crit = state.noticeCriteria;
    if (!crit || !crit.hasContent) {
      emptyEl.hidden = false;
      contentEl.hidden = true;
      return;
    }
    emptyEl.hidden = true;
    contentEl.hidden = false;

    const m = crit.metadata || {};
    const metaCards = [
      { key: 'noticeNumber', label: '공고번호', value: m.noticeNumber || '', placeholder: '예: 202612-00482-00' },
      { key: 'projectName', label: '공고명 (사업명)', value: m.projectName || '', placeholder: '직접 입력 가능' },
      { key: 'agency', label: '수요/발주기관', value: m.agency || '', placeholder: '직접 입력 가능' },
      { key: 'noticeDate', label: '공고일 (YYYY-MM-DD)', value: m.noticeDate ? m.noticeDate.iso : '', placeholder: '예: 2026-12-10' },
      { key: 'deadline', label: '제출마감일시', value: m.deadline || '', placeholder: '직접 입력 가능' },
      { key: 'budget', label: '추정가격/예산', value: m.budget || '', placeholder: '직접 입력 가능' },
      { key: 'contractMethod', label: '계약방법', value: m.contractMethod || '', placeholder: '직접 입력 가능' },
      { key: 'jointVentureAllowed', label: '공동수급', value: m.jointVentureAllowed || '미명시', placeholder: '허용 / 불가' }
    ];
    el('noticeMetaGrid').innerHTML = metaCards.map(function (c) {
      return `
        <div class="meta-cell">
          <div class="meta-cell-label">${escapeHtml(c.label)}</div>
          <input type="text" class="meta-input" data-meta-key="${escapeHtml(c.key)}" value="${escapeHtml(c.value)}" placeholder="${escapeHtml(c.placeholder)}">
        </div>
      `;
    }).join('');

    const secBox = el('noticeOtherSectionBox');
    const secSum = el('noticeOtherSectionSummary');
    const secPre = el('noticeOtherSectionText');
    const sec = crit.otherDocsSection || { found: false, mode: 'not_found', title: '', text: '' };
    if (secBox && secSum && secPre) {
      if (sec.found && sec.mode === 'other_docs_explicit') {
        secBox.className = 'callout callout-info';
        secSum.textContent = `공고문 내 [기타서류] 항목 원문 영역만 기준 추출됨: "${sec.title}" (클릭하여 원문 확인)`;
        secPre.textContent = sec.text;
        secBox.open = false;
      } else if (sec.found && sec.mode === 'fallback_submit_docs') {
        secBox.className = 'callout callout-warn';
        secSum.textContent = `별도 '기타서류' 제목이 없어 [${sec.title}] 영역을 기준으로 추출했습니다 (클릭하여 원문 확인)`;
        secPre.textContent = sec.text;
        secBox.open = false;
      } else {
        secBox.className = 'callout callout-warn';
        secSum.textContent = '⚠ 공고문에서 "기타서류" 항목을 자동으로 찾지 못했습니다. (다른 항목 서류는 제외됨)';
        secPre.textContent = '공고문에 별도 "기타서류" 표기가 없거나 스캔 이미지일 수 있습니다. 아래 "+ 서류 기준 추가"로 직접 기준을 등록하거나 로컬 OCR을 실행해 주세요.';
        secBox.open = true;
      }
    }

    const qualBox = el('noticeQualRulesBox');
    const hasQual = (crit.industryCodes && crit.industryCodes.length) || (crit.qualificationRules && crit.qualificationRules.length);
    qualBox.hidden = !hasQual;
    if (hasQual) {
      el('noticeIndustryCodes').innerHTML = (crit.industryCodes || []).map(function (ic) {
        return `<span class="tag tag-blue">업종코드 ${escapeHtml(ic.code)}</span>`;
      }).join('');
      el('noticeQualRulesList').innerHTML = (crit.qualificationRules || []).map(function (line) {
        return `<li>${escapeHtml(line)}</li>`;
      }).join('');
    }

    const groups = ['basic', 'agent', 'qualification'];
    const renderedGroups = groups.map(function (g) {
      const items = (crit.items || []).filter(function (it) { return it.group === g; });
      if (!items.length) return '';
      return `
        <div class="crit-group">
          <div class="crit-group-head">
            <span>${escapeHtml(GROUP_LABELS[g] || g)}</span>
            <span class="muted-note">${items.length}개 항목</span>
          </div>
          ${items.map(function (it) {
            const detectedBadge = it.detectedInNotice
              ? '<span class="tag tag-green">기타서류 명시</span>'
              : '<span class="tag tag-gray">사용자 추가</span>';
            return `
              <div class="crit-row ${it.enabled === false ? 'is-disabled' : ''}">
                <input type="checkbox" data-notice-toggle="${escapeHtml(it.id)}" ${it.enabled !== false ? 'checked' : ''}>
                <div>
                  <div class="crit-title">
                    <span>${escapeHtml(it.name)}</span>
                    ${detectedBadge}
                    ${it.copies ? `<span class="tag tag-gray">${escapeHtml(it.copies)}</span>` : ''}
                  </div>
                  <div class="crit-evidence">${escapeHtml(it.conditionNote || '')}</div>
                  ${it.evidence ? `<div class="crit-evidence">근거: ${escapeHtml(it.evidence)}</div>` : ''}
                </div>
                <div class="crit-evidence">
                  ${it.requiresOriginalStamp ? '· 원본대조필 확인 ' : ''}
                  ${it.requiresSeal ? '· 인감 날인 확인' : ''}
                </div>
                <div class="crit-controls">
                  <select class="input-sm" data-notice-req="${escapeHtml(it.id)}">
                    <option value="필수" ${it.required === '필수' ? 'selected' : ''}>필수</option>
                    <option value="조건부" ${it.required === '조건부' ? 'selected' : ''}>조건부</option>
                  </select>
                  <input type="number" class="input-sm" style="width:78px" min="1" max="36" placeholder="개월" title="공고일 기준 유효기간(개월)"
                    value="${it.validityMonths ? escapeHtml(it.validityMonths) : ''}" data-notice-validity="${escapeHtml(it.id)}">
                  <button type="button" class="btn btn-ghost btn-xs" data-notice-del="${escapeHtml(it.id)}">삭제</button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `;
    }).join('');
    el('noticeItemsContainer').innerHTML = renderedGroups || '<div class="empty-state"><p>추출된 기타서류 항목이 없습니다. 아래에서 직접 서류 기준을 추가해 주세요.</p></div>';
  }

  function renderRfpCriteria() {
    const emptyEl = el('rfpCriteriaEmpty');
    const contentEl = el('rfpCriteriaContent');
    const crit = state.rfpCriteria;
    if (!crit || !crit.hasContent) {
      emptyEl.hidden = false;
      contentEl.hidden = true;
      return;
    }
    emptyEl.hidden = true;
    contentEl.hidden = false;

    const m = crit.metadata || {};
    const otherLimitsNote = (m.otherPageLimits && m.otherPageLimits.length)
      ? `<div class="crit-evidence">참고(정량 제외): ${escapeHtml(m.otherPageLimits.join(' · '))}</div>`
      : '';
    const periodBaseVal = m.periodBase || 'deadline';

    el('rfpMetaGrid').innerHTML = `
      <div class="meta-cell">
        <div class="meta-cell-label">사업명</div>
        <input type="text" class="meta-input" data-rfp-meta-key="projectName" value="${escapeHtml(m.projectName || '')}" placeholder="직접 입력 가능">
      </div>
      <div class="meta-cell">
        <div class="meta-cell-label">발주기관</div>
        <input type="text" class="meta-input" data-rfp-meta-key="agency" value="${escapeHtml(m.agency || '')}" placeholder="직접 입력 가능">
      </div>
      <div class="meta-cell">
        <div class="meta-cell-label">사업예산</div>
        <input type="text" class="meta-input" data-rfp-meta-key="budget" value="${escapeHtml(m.budget || '')}" placeholder="직접 입력 가능">
      </div>
      <div class="meta-cell">
        <div class="meta-cell-label">사업기간</div>
        <input type="text" class="meta-input" data-rfp-meta-key="duration" value="${escapeHtml(m.duration || (state.noticeCriteria && state.noticeCriteria.metadata && state.noticeCriteria.metadata.duration) || '')}" placeholder="직접 입력 가능">
      </div>
      <div class="meta-cell">
        <div class="meta-cell-label">정량평가 총점</div>
        <input type="text" class="meta-input" data-rfp-meta-key="quantTotalScore" value="${m.quantTotalScore != null ? escapeHtml(m.quantTotalScore) : ''}" placeholder="예: 20">
      </div>
      <div class="meta-cell">
        <div class="meta-cell-label">정량제안서 분량 제한 (쪽)</div>
        <input type="number" class="meta-input" min="1" max="500" data-rfp-meta-key="maxPages" value="${m.maxPages ? escapeHtml(m.maxPages) : ''}" placeholder="제한 없음">
        ${otherLimitsNote}
      </div>
      <div class="meta-cell">
        <div class="meta-cell-label">실적 인정기간 (년 이내)</div>
        <input type="number" class="meta-input" min="1" max="20" data-rfp-meta-key="recentYears" value="${m.recentYears ? escapeHtml(m.recentYears) : ''}" placeholder="예: 5">
      </div>
      <div class="meta-cell">
        <div class="meta-cell-label">실적 종료일 기준일</div>
        <select class="meta-input" data-rfp-meta-key="periodBase">
          <option value="deadline" ${periodBaseVal === 'deadline' ? 'selected' : ''}>제출마감일 기준</option>
          <option value="noticeDate" ${periodBaseVal === 'noticeDate' ? 'selected' : ''}>공고일 기준</option>
        </select>
        <div class="crit-evidence">${escapeHtml((m.paperSize || 'A4') + (m.separateRule ? ' · 정량/정성 분리' : '') + (m.blindRule ? ' · 익명 유의' : ''))}</div>
      </div>
    `;

    const rfpSecBox = el('rfpSourceSectionBox');
    const rfpSecSum = el('rfpSourceSectionSummary');
    const rfpSecPre = el('rfpSourceSectionText');
    const qSec = crit.quantSection || { found: false, title: '', text: '' };
    if (rfpSecBox && rfpSecSum && rfpSecPre) {
      if (qSec.found) {
        rfpSecBox.className = 'callout callout-info';
        rfpSecSum.textContent = `제안요청서 내 정량평가 기준 영역 감지: "${qSec.title}" (클릭하여 원문 확인)`;
        rfpSecPre.textContent = qSec.text;
        rfpSecBox.open = false;
      } else {
        rfpSecBox.className = 'callout callout-warn';
        rfpSecSum.textContent = '⚠ 정량평가 기준표를 별도 제목으로 분리하지 못해 전체 문서에서 추출했습니다 (위 입력칸에서 직접 수정 가능)';
        rfpSecPre.textContent = '제안요청서의 "정량평가 기준" 표가 스캔 이미지이거나 제목 형식이 다를 수 있습니다. 분량 제한·실적 인정기간을 확인해 주세요.';
        rfpSecBox.open = false;
      }
    }

    const formsBox = el('rfpFormsBox');
    const hasForms = crit.forms && crit.forms.length > 0;
    formsBox.hidden = !hasForms;
    if (hasForms) {
      el('rfpFormsChips').innerHTML = crit.forms.map(function (f) {
        return `<span class="tag tag-indigo">[${escapeHtml(f.label)}] ${escapeHtml(f.title)}</span>`;
      }).join('');
    }

    const cats = ['toc', 'personnel', 'performance', 'financial', 'etc'];
    el('rfpItemsContainer').innerHTML = cats.map(function (cat) {
      const items = (crit.items || []).filter(function (it) { return it.category === cat; });
      if (!items.length) return '';
      const scoreVal = m.scores && m.scores[cat];
      const scoreTag = scoreVal != null ? `<span class="tag tag-blue">배점 약 ${scoreVal}점</span>` : '';
      return `
        <div class="crit-group">
          <div class="crit-group-head">
            <span>${escapeHtml(RFP_CAT_LABELS[cat] || cat)} ${scoreTag}</span>
            <span class="muted-note">${items.length}개 기준</span>
          </div>
          ${items.map(function (it) {
            return `
              <div class="crit-row ${it.enabled === false ? 'is-disabled' : ''}">
                <input type="checkbox" data-rfp-toggle="${escapeHtml(it.id)}" ${it.enabled !== false ? 'checked' : ''}>
                <div>
                  <div class="crit-title">${escapeHtml(it.title)}</div>
                  ${it.evidence ? `<div class="crit-evidence">근거: ${escapeHtml(it.evidence)}</div>` : ''}
                </div>
                <div class="crit-evidence">${escapeHtml(it.requirement || '')}</div>
                <div class="crit-controls">
                  <select class="input-sm" data-rfp-req="${escapeHtml(it.id)}">
                    <option value="필수" ${it.requiredLevel === '필수' ? 'selected' : ''}>필수</option>
                    <option value="조건부" ${it.requiredLevel === '조건부' ? 'selected' : ''}>조건부</option>
                  </select>
                  <button type="button" class="btn btn-ghost btn-xs" data-rfp-del="${escapeHtml(it.id)}">삭제</button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `;
    }).join('');
  }

  function runReview(silent) {
    syncMetaInputsToState();
    const canOther = !!(state.noticeCriteria && state.docs.other.length);
    const canQuant = !!(state.rfpCriteria && state.docs.quant.length);

    if (!canOther && !canQuant) {
      state.otherResults = [];
      state.quantResults = [];
      el('resultsDashboard').hidden = true;
      el('resultsEmpty').hidden = false;
      if (!silent) {
        showToast('기준 문서(공고문/제안요청서)와 검토할 서류(기타서류/정량제안서)를 모두 업로드해 주세요.');
      }
      updateStepper();
      return;
    }

    let reviewErrs = [];
    if (canOther) {
      try {
        const resOther = ReviewEngine.reviewOtherDocs(state.noticeCriteria, state.docs.other);
        state.otherResults = ReviewEngine.applyOverrides(resOther.results, state.overrides);
      } catch (errOther) {
        state.otherResults = [];
        console.error('기타서류 검토 오류:', errOther);
        reviewErrs.push('기타서류: ' + ((errOther && errOther.message) || errOther));
      }
    } else {
      state.otherResults = [];
    }

    if (canQuant) {
      try {
        const resQuant = ReviewEngine.reviewQuantitativeProposal(state.rfpCriteria, state.docs.quant, state.noticeCriteria);
        state.quantResults = ReviewEngine.applyOverrides(resQuant.results, state.overrides);
      } catch (errQuant) {
        state.quantResults = [];
        console.error('정량제안서 검토 오류:', errQuant);
        reviewErrs.push('정량제안서: ' + ((errQuant && errQuant.message) || errQuant));
      }
    } else {
      state.quantResults = [];
    }

    renderReviewDashboard();
    if (reviewErrs.length) {
      showToast('검토 중 일부 오류가 발생했습니다: ' + reviewErrs.join(' / '));
    } else if (!silent) {
      showToast('기준 대비 자동 검토가 완료되었습니다.');
    }
    updateStepper();
  }

  function renderReviewDashboard() {
    const allResults = state.otherResults.concat(state.quantResults);
    if (!allResults.length) {
      el('resultsDashboard').hidden = true;
      el('resultsEmpty').hidden = false;
      return;
    }
    el('resultsDashboard').hidden = false;
    el('resultsEmpty').hidden = true;

    const summary = ReviewEngine.computeSummary(allResults);
    el('kpiTotal').textContent = summary.total;
    el('kpiPass').textContent = summary.pass;
    el('kpiFail').textContent = summary.fail;
    el('kpiWarn').textContent = summary.warn;
    el('kpiPct').textContent = `${summary.scorePct}%`;
    el('progressFill').style.width = `${summary.scorePct}%`;

    // 우선 확인 어긋남 카드
    const discrepancies = ReviewEngine.buildDiscrepancies(allResults);
    el('discrepancyCountLabel').textContent = `부적합 ${summary.fail}건 · 확인필요 ${summary.warn}건`;
    const discEl = el('discrepancyList');
    if (!discrepancies.length) {
      discEl.innerHTML = `<div class="callout callout-info">현재 기준에 어긋나거나 확인이 필요한 항목이 없습니다. 최종 제출 전 날인·원본대조필만 육안 확인하세요.</div>`;
    } else {
      discEl.innerHTML = discrepancies.slice(0, 20).map(function (r) {
        const scopeTag = r.docScope === 'other'
          ? '<span class="tag tag-green">기타서류</span>'
          : '<span class="tag tag-purple">정량제안서</span>';
        const statusBadge = `<span class="status-badge status-${r.status}">${STATUS_LABELS[r.status] || r.status}</span>`;
        return `
          <div class="disc-card ${r.status === 'warn' ? 'is-warn' : ''}">
            <div class="disc-head">
              <div class="disc-title">
                ${scopeTag}
                <span class="tag tag-gray">${escapeHtml(r.groupLabel)}</span>
                <span>${escapeHtml(r.title)}</span>
              </div>
              <div>${statusBadge}</div>
            </div>
            <div class="disc-body">
              <div><strong>기준:</strong> ${escapeHtml(r.criterionSummary)}</div>
              <div><strong>검토 내용:</strong> ${renderTopicSummaryTable(r.details) || escapeHtml(r.finding)}</div>
              <div class="disc-action"><strong>→ 조치 방법:</strong> ${escapeHtml(r.actionGuide)}</div>
            </div>
          </div>
        `;
      }).join('');
    }

    syncKpiAndFilterUI(allResults);
    renderResultsTable('all', allResults, el('allResultsTable'), state.filters.allStatus, state.filters.allScope);
    renderResultsTable('other', state.otherResults, el('otherResultsTable'), state.filters.otherStatus, state.filters.otherGroup);
    renderResultsTable('quant', state.quantResults, el('quantResultsTable'), state.filters.quantStatus, state.filters.quantGroup);
  }

  function syncKpiAndFilterUI(allResults) {
    const active = state.filters.allStatus || 'all';
    document.querySelectorAll('[data-kpi-filter]').forEach(function (btn) {
      btn.classList.toggle('is-selected', btn.getAttribute('data-kpi-filter') === active);
    });
    const allBar = el('allFilterBar');
    if (allBar) {
      allBar.querySelectorAll('[data-all-status]').forEach(function (b) {
        b.classList.toggle('is-active', b.getAttribute('data-all-status') === state.filters.allStatus);
      });
      allBar.querySelectorAll('[data-all-scope]').forEach(function (b) {
        b.classList.toggle('is-active', b.getAttribute('data-all-scope') === state.filters.allScope);
      });
    }
    const otherBar = el('otherFilterBar');
    if (otherBar) {
      otherBar.querySelectorAll('[data-other-status]').forEach(function (b) {
        b.classList.toggle('is-active', b.getAttribute('data-other-status') === state.filters.otherStatus);
      });
    }
    const quantBar = el('quantFilterBar');
    if (quantBar) {
      quantBar.querySelectorAll('[data-quant-status]').forEach(function (b) {
        b.classList.toggle('is-active', b.getAttribute('data-quant-status') === state.filters.quantStatus);
      });
    }

    const banner = el('kpiActiveBanner');
    const textEl = el('kpiActiveText');
    if (banner && textEl) {
      if (active === 'all') {
        banner.hidden = true;
      } else {
        const list = allResults || state.otherResults.concat(state.quantResults);
        const count = list.filter(function (r) {
          if (state.filters.allScope !== 'all' && r.docScope !== state.filters.allScope) return false;
          return r.status === active;
        }).length;
        const label = STATUS_LABELS[active] || active;
        banner.className = `kpi-active-banner no-print is-${active}`;
        textEl.textContent = `필터 적용 중: "${label}" 항목만 표시 (${count}건)`;
        banner.hidden = false;
      }
    }
  }

  function applyKpiFilter(status, shouldScroll) {
    const next = status || 'all';
    state.filters.allStatus = next;
    state.filters.otherStatus = next;
    state.filters.quantStatus = next;
    const allResults = state.otherResults.concat(state.quantResults);
    activateResultTab('all');
    syncKpiAndFilterUI(allResults);
    renderResultsTable('all', allResults, el('allResultsTable'), state.filters.allStatus, state.filters.allScope);
    renderResultsTable('other', state.otherResults, el('otherResultsTable'), state.filters.otherStatus, state.filters.otherGroup);
    renderResultsTable('quant', state.quantResults, el('quantResultsTable'), state.filters.quantStatus, state.filters.quantGroup);
    if (shouldScroll) {
      const target = el('resultAllPane');
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function renderTopicSummaryTable(details) {
    if (!details || !Array.isArray(details.topicSummaries) || !details.topicSummaries.length) return '';
    const statusMap = {
      ok: { cls: 'is-ok', label: '적합' },
      fail: { cls: 'is-miss', label: '부적합' },
      warn: { cls: 'is-warn', label: '확인필요' },
      opt: { cls: 'is-opt', label: '선택' }
    };
    const rows = details.topicSummaries.map(function (t) {
      const st = statusMap[t.status] || statusMap.opt;
      const itemsHtml = (t.items || []).map(function (it) {
        return `<div class="audit-topic-item">${escapeHtml(it)}</div>`;
      }).join('');
      return `<tr>
        <td class="audit-topic-name">${escapeHtml(t.topic)}</td>
        <td class="audit-topic-status"><span class="audit-chip ${st.cls}">${st.label}</span></td>
        <td class="audit-cell-left">${itemsHtml || '-'}</td>
      </tr>`;
    }).join('');
    return `
      <table class="audit-topic-table">
        <thead>
          <tr><th>구분(주제)</th><th>상태</th><th>세부 내용</th></tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    `;
  }

  function renderPersonnelAuditBox(details) {
    if (!details || !details.personnelAudit) return '';
    const audit = details.personnelAudit;
    const hasScanned = !!details.hasScanned;

    const contentChips = (audit.contentChecks || []).map(function (c) {
      return `<span class="audit-chip ${c.ok ? 'is-ok' : 'is-warn'}">${c.ok ? '✓' : '⚠'} ${escapeHtml(c.label)}</span>`;
    }).join('');
    const placeholderChip = (audit.blankPlaceholders && audit.blankPlaceholders.length)
      ? `<span class="audit-chip is-miss">✕ 미기재 표기: ${escapeHtml(audit.blankPlaceholders.join(', '))}</span>`
      : '';

    const evChips = (audit.evidenceSummary || []).map(function (ev) {
      let cls = 'is-opt';
      let icon = '·';
      let note = '선택/미감지';
      if (ev.status === 'ok') {
        cls = 'is-ok';
        icon = '✓';
        note = ev.isBundledWithInsurance ? `4대보험 묶음첨부(${ev.occurrenceCount}건)` : `첨부됨(${ev.occurrenceCount}건)`;
      } else if (ev.status === 'partial') {
        cls = 'is-warn'; icon = '⚠'; note = `부분(${ev.occurrenceCount}건/${audit.people.length}명)`;
      } else if (ev.status === 'missing') {
        cls = hasScanned ? 'is-warn' : 'is-miss';
        icon = hasScanned ? '⚠' : '✕';
        note = hasScanned ? '스캔 확인필요' : '미첨부';
      }
      return `<span class="audit-chip ${cls}">${icon} ${escapeHtml(ev.label)}: ${note}</span>`;
    }).join('');

    let matrixHtml = '';
    if (audit.perPersonMatrix && audit.perPersonMatrix.length) {
      const cols = (audit.evidenceSummary || []).filter(function (ev) { return ev.required || ev.attached; });
      const thead = '<th>성명 (역할)</th><th>부족한 항목 (내용·증빙)</th><th>경력기간 검토</th><th>중복 참여용역</th><th>증빙 요약</th>';
      const tbody = audit.perPersonMatrix.map(function (pm) {
        const roleText = pm.roleHint ? ` <span class="muted-note">(${escapeHtml(pm.roleHint)})</span>` : '';
        const shortItems = (pm.shortcomings || []).map(function (s) {
          return `<span class="audit-chip is-miss" style="margin:1px">${escapeHtml(s)}</span>`;
        });
        const warnItems = (pm.softWarnings || []).map(function (w) {
          return `<span class="audit-chip is-warn" style="margin:1px">⚠ ${escapeHtml(w)}</span>`;
        });
        const shortHtml = (shortItems.length || warnItems.length)
          ? shortItems.concat(warnItems).join(' ')
          : '<span class="audit-chip is-ok">없음</span>';

        const cc = pm.careerCheck || { status: 'warn', summary: '미확인' };
        const ccCls = cc.status === 'ok' ? 'is-ok' : (cc.status === 'fail' ? 'is-miss' : 'is-warn');
        const certCmp = pm.careerCertComparison;
        const certCmpHtml = (certCmp && certCmp.status === 'warn')
          ? `<div style="margin-top:3px"><span class="audit-chip is-warn">⚠ ${escapeHtml(certCmp.message)} (확인필요)</span></div>`
          : '';
        const careerHtml = `<span class="audit-chip ${ccCls}">${escapeHtml(cc.summary)}</span>${certCmpHtml}`;

        const dupHtml = (pm.duplicateProjects && pm.duplicateProjects.length)
          ? pm.duplicateProjects.map(function (d) { return `<span class="audit-chip is-miss">⚠ ${escapeHtml(d.title)} (${d.count}회)</span>`; }).join(' ')
          : '<span class="audit-chip is-ok">없음</span>';

        const evInline = cols.map(function (c) {
          const ok = pm.evidences && pm.evidences[c.key];
          const shortLbl = c.label.replace(/가입증명서|증명서|\s*사본/g, '');
          return `<span class="audit-ev-tag ${ok ? 'is-ok' : 'is-miss'}">${escapeHtml(shortLbl)} ${ok ? '✓' : '✕'}</span>`;
        }).join(' ');

        return `<tr>
          <td>${escapeHtml(pm.name)}${roleText}</td>
          <td class="audit-cell-left">${shortHtml}</td>
          <td class="audit-cell-left">${careerHtml}</td>
          <td class="audit-cell-left">${dupHtml}</td>
          <td class="audit-cell-left">${evInline || '-'}</td>
        </tr>`;
      }).join('');
      const sourceChip = audit.rosterSource
        ? `<div class="audit-chips" style="margin-bottom:6px"><span class="audit-chip is-opt">기준 명단 출처: ${escapeHtml(audit.rosterSource)} (${audit.people.length}명)</span></div>`
        : '';
      matrixHtml = `<div class="audit-section-label">인원별 상세 진단 (부족 항목 · 경력기간 · 중복 참여용역 · 증빙)</div>${sourceChip}<table class="audit-mini-table"><thead><tr>${thead}</tr></thead><tbody>${tbody}</tbody></table>`;
    }

    return `
      <div class="audit-box">
        <div class="audit-section-label">전체 내용 입력 현황</div>
        <div class="audit-chips">${contentChips}${placeholderChip}</div>
        <div class="audit-section-label">전체 증빙 서류 첨부 현황 (목차 제외 실제 본문·파일 기준)</div>
        <div class="audit-chips">${evChips}</div>
        ${matrixHtml}
      </div>
    `;
  }

  function renderPersonnelOrgChartBox(details) {
    if (!details || !details.orgChart) return '';
    const oc = details.orgChart;
    const pagesText = (oc.matchedPages && oc.matchedPages.length)
      ? oc.matchedPages.map(function (p) { return `${p.pageNumber}쪽`; }).join(', ')
      : '미감지';
    const imgChip = oc.hasOrgImage
      ? '<span class="audit-chip is-ok">✓ 조직도 이미지 감지</span>'
      : '<span class="audit-chip is-warn">✕ 이미지 미감지</span>';
    const teamChips = (oc.teamNames && oc.teamNames.length)
      ? oc.teamNames.map(function (t) { return `<span class="audit-chip is-ok">${escapeHtml(t)}</span>`; }).join(' ')
      : (oc.hasOrgImage
        ? '<span class="audit-chip is-warn">부서/팀명 미감지 · 이미지 내 부서/팀명 판독 시 \'스캔 OCR\' 실행 권장</span>'
        : '<span class="audit-chip is-warn">부서/팀명 미감지</span>');
    return `
      <div class="audit-box">
        <div class="audit-section-label">참여인력 총괄표 (조직도 이미지 · 부서/팀명 진단)</div>
        <div class="audit-chips">
          <span class="audit-chip ${oc.hasOrgPage ? 'is-ok' : 'is-miss'}">감지 페이지: ${escapeHtml(pagesText)}</span>
          ${imgChip}
        </div>
        <div class="audit-section-label">조직도 내 감지된 부서명 / 팀명</div>
        <div class="audit-chips">${teamChips}</div>
      </div>
    `;
  }

  function renderKeyPersonnelProjectsBox(details) {
    if (!details || !details.keyPersonnelProjects) return '';
    const kp = details.keyPersonnelProjects;
    const hasScanned = !!details.hasScanned;
    if (!kp.entries || !kp.entries.length) return '';

    const tbody = kp.entries.map(function (e) {
      const statusTag = e.isFinalCompleted
        ? ' <span class="audit-chip is-ok" style="padding:1px 5px;font-size:11px">최종완료</span>'
        : '';
      let evCell;
      if (e.excluded) {
        evCell = '<span class="audit-chip" style="background:#f3f4f6;color:#6b7280;border-color:#d1d5db">증빙 제외 (최종완료 아님)</span>';
      } else if (e.evidenceFound) {
        evCell = `<span class="audit-chip is-ok">✓ ${escapeHtml(e.evidenceType || '증빙확인')}</span>`;
      } else {
        evCell = `<span class="audit-chip ${hasScanned ? 'is-warn' : 'is-miss'}">${hasScanned ? '⚠ 스캔 확인필요' : '✕ 증빙 미확인'}</span>`;
      }
      return `<tr>
        <td>${escapeHtml(e.personName)}</td>
        <td class="audit-cell-left">${escapeHtml(e.projectName)}${statusTag}</td>
        <td>${escapeHtml(e.period || '-')}</td>
        <td>${escapeHtml(e.client || '-')}</td>
        <td>${evCell}</td>
      </tr>`;
    }).join('');

    const pageTag = (kp.matchedPages && kp.matchedPages.length)
      ? `${kp.matchedPages.map(function (p) { return `${p}쪽`; }).join(', ')} · `
      : '';
    const titleNote = kp.hasFinalCompletedFilter
      ? `핵심투입인력 유사사업 수행실적 목록 (${pageTag}최종완료 기준 ${kp.verifiedCount}/${kp.totalCount}건 증빙 확인${kp.excludedCount ? ` · 제외 ${kp.excludedCount}건` : ''})`
      : `핵심투입인력 유사사업 수행실적 목록 (${pageTag}${kp.verifiedCount}/${kp.totalCount}건 증빙 확인)`;

    return `
      <div class="audit-box">
        <div class="audit-section-label">${titleNote}</div>
        <table class="audit-mini-table">
          <thead><tr><th>핵심인력</th><th>유사사업 용역명</th><th>수행기간</th><th>발주처</th><th>증빙 첨부</th></tr></thead>
          <tbody>${tbody}</tbody>
        </table>
      </div>
    `;
  }

  function renderResultsTable(scope, rows, container, statusFilter, groupFilter) {
    if (!container) return;
    if (!rows.length) {
      const msg = scope === 'all'
        ? '검토 결과가 없습니다.'
        : (scope === 'other'
          ? '공고문과 기타서류를 모두 업로드하면 검토 결과가 여기에 표시됩니다.'
          : '제안요청서(RFP)와 정량제안서를 모두 업로드하면 5대 영역 검토 결과가 여기에 표시됩니다.');
      container.innerHTML = `<div class="empty-state"><p>${msg}</p></div>`;
      return;
    }

    const filtered = rows.filter(function (r) {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (scope === 'all') {
        if (groupFilter !== 'all' && r.docScope !== groupFilter) return false;
      } else {
        if (groupFilter !== 'all' && r.group !== groupFilter) return false;
      }
      return true;
    });

    if (!filtered.length) {
      container.innerHTML = `<div class="empty-state"><p>선택한 필터 조건에 해당하는 항목이 없습니다.</p></div>`;
      return;
    }

    const bodyHtml = filtered.map(function (r) {
      const ov = state.overrides[r.id] || {};
      const memoVal = ov.memo || r.memo || '';
      const badge = `<span class="status-badge status-${r.status}">${STATUS_LABELS[r.status] || r.status}</span>${r.isOverridden ? '<div class="muted-note">수동변경됨</div>' : ''}`;
      const scopeBadge = scope === 'all'
        ? (r.docScope === 'other'
          ? '<span class="tag tag-green" style="margin-bottom:3px">기타서류</span> '
          : '<span class="tag tag-purple" style="margin-bottom:3px">정량제안서</span> ')
        : '';
      return `
        <tr class="row-${r.status}" data-row-status="${escapeHtml(r.status)}">
          <td>
            ${scopeBadge}<span class="tag tag-gray">${escapeHtml(r.groupLabel)}</span>
            <div class="muted-note" style="margin-top:3px">${escapeHtml(r.required)}</div>
          </td>
          <td><strong>${escapeHtml(r.title)}</strong></td>
          <td>${badge}</td>
          <td>
            ${renderTopicSummaryTable(r.details) || `<div>${escapeHtml(r.finding)}</div>`}
            ${renderPersonnelOrgChartBox(r.details)}
            ${renderPersonnelAuditBox(r.details)}
            ${renderKeyPersonnelProjectsBox(r.details)}
            <div class="muted-note" style="margin-top:3px"><strong>기준:</strong> ${escapeHtml(r.criterionSummary)}</div>
            ${r.actionGuide && r.status !== 'pass' ? `<div style="margin-top:3px;color:#1e40af;font-weight:600">→ ${escapeHtml(r.actionGuide)}</div>` : ''}
            ${r.evidence ? `<div class="crit-evidence">근거: ${escapeHtml(r.evidence)}</div>` : ''}
          </td>
          <td class="no-print">
            <div class="override-btns">
              ${['pass', 'fail', 'warn', 'na'].map(function (st) {
                const label = st === 'pass' ? '적합' : st === 'fail' ? '부적합' : st === 'warn' ? '확인' : '제외';
                return `<button type="button" class="ov-btn ${r.status === st ? 'is-active' : ''}" data-ov-id="${escapeHtml(r.id)}" data-ov-status="${st}">${label}</button>`;
              }).join('')}
            </div>
            <input type="text" class="memo-input" placeholder="검토 메모..." value="${escapeHtml(memoVal)}" data-ov-memo="${escapeHtml(r.id)}">
          </td>
        </tr>
      `;
    }).join('');

    container.innerHTML = `
      <table class="result-table">
        <thead>
          <tr>
            <th style="width:${scope === 'all' ? '155px' : '125px'}">영역/구분</th>
            <th style="width:170px">검토 항목</th>
            <th style="width:100px">결과</th>
            <th>상세 비교 내용 · 조치 방법</th>
            <th style="width:175px" class="no-print">수동 확인 · 메모</th>
          </tr>
        </thead>
        <tbody>${bodyHtml}</tbody>
      </table>
    `;
  }

  // --- 원문 & 스캔 뷰어 ---
  function getAllDocs() {
    return state.docs.notice
      .concat(state.docs.rfp)
      .concat(state.docs.other)
      .concat(state.docs.quant);
  }

  function refreshViewerDocOptions() {
    const sel = el('viewerDocSelect');
    if (!sel) return;
    const all = getAllDocs();
    if (!all.length) {
      sel.innerHTML = '<option value="">업로드된 문서 없음</option>';
      state.viewer.docId = '';
      renderViewer();
      return;
    }
    const roleName = function (doc) {
      if (state.docs.notice.includes(doc)) return '[공고문] ';
      if (state.docs.rfp.includes(doc)) return '[제안요청서] ';
      if (state.docs.other.includes(doc)) return '[기타서류] ';
      return '[정량제안서] ';
    };
    sel.innerHTML = all.map(function (d) {
      return `<option value="${escapeHtml(d.id)}" ${d.id === state.viewer.docId ? 'selected' : ''}>${roleName(d)}${escapeHtml(d.fileName)} (${d.pageCount}쪽)</option>`;
    }).join('');
    if (!all.some(function (d) { return d.id === state.viewer.docId; })) {
      state.viewer.docId = all[0].id;
      state.viewer.pageNumber = 1;
    }
    renderViewer();
  }

  async function renderViewer() {
    const all = getAllDocs();
    const doc = all.find(function (d) { return d.id === state.viewer.docId; });
    const warnEl = el('viewerWarning');
    const textWrap = el('viewerTextWrap');
    const canvasWrap = el('viewerCanvasWrap');
    const pageLabel = el('viewerPageLabel');

    if (!doc) {
      el('viewerTextContent').textContent = '문서를 업로드한 뒤 선택하면 추출된 원문이 표시됩니다.';
      pageLabel.textContent = '- / -';
      warnEl.hidden = true;
      textWrap.hidden = false;
      canvasWrap.hidden = true;
      el('btnViewerRunOcr').hidden = true;
      return;
    }

    const ocrBtnViewer = el('btnViewerRunOcr');
    if (ocrBtnViewer) {
      const canOcr = !!(doc.pdfDoc && (doc.hasScannedContent || !doc.ocrApplied));
      ocrBtnViewer.hidden = !canOcr;
      ocrBtnViewer.textContent = doc.hasScannedContent
        ? `🔍 스캔 OCR 실행 (${doc.scannedPages.length}쪽)`
        : '🔍 전체 페이지 OCR 다시 실행';
    }

    const total = Math.max(1, doc.pageCount || doc.pages.length || 1);
    if (state.viewer.pageNumber < 1) state.viewer.pageNumber = 1;
    if (state.viewer.pageNumber > total) state.viewer.pageNumber = total;
    pageLabel.textContent = `${state.viewer.pageNumber} / ${total} 쪽`;

    if (doc.hasScannedContent) {
      warnEl.hidden = false;
      warnEl.textContent = `⚠ 이 PDF는 스캔 이미지로 추정되는 페이지(${doc.scannedPages.join(', ')}쪽)가 있습니다. '스캔 OCR 실행' 버튼으로 글자를 읽거나 'PDF 화면(스캔 확인)'에서 직접 확인하세요.`;
    } else if (doc.warnings && doc.warnings.length) {
      warnEl.hidden = false;
      warnEl.textContent = `ℹ ${doc.warnings.join(' / ')}`;
    } else {
      warnEl.hidden = true;
    }

    const modeTextBtn = el('btnViewerModeText');
    const modeCanvasBtn = el('btnViewerModeCanvas');
    modeTextBtn.classList.toggle('is-active', state.viewer.mode === 'text');
    modeCanvasBtn.classList.toggle('is-active', state.viewer.mode === 'canvas');

    if (state.viewer.mode === 'canvas' && doc.pdfDoc) {
      textWrap.hidden = true;
      canvasWrap.hidden = false;
      try {
        await Parsers.renderPdfPageToCanvas(doc.pdfDoc, state.viewer.pageNumber, el('viewerCanvas'), 1.35);
      } catch (err) {
        warnEl.hidden = false;
        warnEl.textContent = `PDF 렌더링 오류: ${err.message}`;
      }
    } else {
      textWrap.hidden = false;
      canvasWrap.hidden = true;
      if (state.viewer.mode === 'canvas' && !doc.pdfDoc) {
        warnEl.hidden = false;
        warnEl.textContent = 'PDF 화면 보기는 PDF 파일에서만 지원됩니다. 현재 추출 텍스트를 표시합니다.';
      }
      const pageObj = (doc.pages || []).find(function (p) { return p.pageNumber === state.viewer.pageNumber; });
      el('viewerTextContent').textContent = pageObj
        ? (pageObj.text || '(이 페이지에서 추출된 텍스트가 없습니다. 스캔 이미지일 수 있습니다.)')
        : (doc.text || '(추출된 텍스트 없음)');
    }
  }

  function openViewerForDoc(docId) {
    state.viewer.docId = docId;
    state.viewer.pageNumber = 1;
    const doc = getAllDocs().find(function (d) { return d.id === docId; });
    state.viewer.mode = (doc && doc.hasScannedContent && doc.pdfDoc) ? 'canvas' : 'text';
    el('resultsDashboard').hidden = false;
    el('resultsEmpty').hidden = true;
    activateResultTab('viewer');
    refreshViewerDocOptions();
    el('resultViewerPane').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function activateCriteriaTab(name) {
    document.querySelectorAll('[data-criteria-tab]').forEach(function (b) {
      b.classList.toggle('is-active', b.getAttribute('data-criteria-tab') === name);
    });
    el('criteriaNoticePane').classList.toggle('is-active', name === 'notice');
    el('criteriaRfpPane').classList.toggle('is-active', name === 'rfp');
  }

  function activateResultTab(name) {
    document.querySelectorAll('[data-result-tab]').forEach(function (b) {
      b.classList.toggle('is-active', b.getAttribute('data-result-tab') === name);
    });
    el('resultAllPane').classList.toggle('is-active', name === 'all');
    el('resultOtherPane').classList.toggle('is-active', name === 'other');
    el('resultQuantPane').classList.toggle('is-active', name === 'quant');
    el('resultViewerPane').classList.toggle('is-active', name === 'viewer');
  }

  function findDocRoleById(docId) {
    const roles = ['notice', 'rfp', 'other', 'quant'];
    for (let i = 0; i < roles.length; i += 1) {
      if (state.docs[roles[i]].some(function (d) { return d.id === docId; })) {
        return roles[i];
      }
    }
    return '';
  }

  function setOcrProgress(visible, statusText, pct) {
    const bar = el('ocrProgressBar');
    if (!bar) return;
    bar.hidden = !visible;
    if (visible) {
      el('ocrStatusText').textContent = statusText || '로컬 OCR 처리 중...';
      const safePct = Math.max(0, Math.min(100, Math.round(pct || 0)));
      el('ocrPercentText').textContent = `${safePct}%`;
      el('ocrProgressFill').style.width = `${safePct}%`;
    }
  }

  async function runOcrBatch(role, targetDocs, forceAll) {
    if (!targetDocs || !targetDocs.length) return;
    if (state.ocr.running) {
      state.ocr.queue.push({ role, targetDocs: targetDocs.slice(), forceAll: !!forceAll });
      showToast(`진행 중인 OCR 작업이 끝나면 대기 중인 문서 ${targetDocs.length}개를 자동으로 이어서 처리합니다.`);
      return;
    }

    state.ocr.running = true;
    state.ocr.cancelRequested = false;
    let totalProcessed = 0;
    let totalFailedPages = 0;
    let wasCancelled = false;
    let fatalInitError = '';

    try {
      for (let i = 0; i < targetDocs.length; i += 1) {
        if (state.ocr.cancelRequested) {
          wasCancelled = true;
          break;
        }
        const doc = targetDocs[i];
        try {
          const res = await Parsers.runOcrOnPdfDoc(doc, {
            forceAll: !!forceAll,
            lang: 'kor+eng',
            shouldCancel: function () { return state.ocr.cancelRequested; },
            onProgress: function (info) {
              const pct = ((i + info.progress) / targetDocs.length) * 100;
              const msg = `로컬 OCR (${i + 1}/${targetDocs.length}) · ${info.fileName} — ${info.pageNumber}쪽 (${info.pageIndex}/${info.totalTargetPages}) · ${info.stage}`;
              setOcrProgress(true, msg, pct);
            }
          });
          totalProcessed += res.processed || 0;
          if (Array.isArray(res.failedPages) && res.failedPages.length) {
            totalFailedPages += res.failedPages.length;
          }
          if (res.cancelled) {
            wasCancelled = true;
            break;
          }
        } catch (docErr) {
          const msg = (docErr && docErr.message) ? docErr.message : String(docErr);
          if (!fatalInitError) fatalInitError = msg;
          if (/초기화|라이브러리|불러오지/.test(msg)) {
            break;
          }
          totalFailedPages += Math.max(1, (doc.scannedPages && doc.scannedPages.length) || 1);
        }
      }

      if (totalProcessed > 0) {
        renderAllFileLists();
        if (role === 'notice' || role === 'rfp') {
          rebuildCriteria(role);
        }
        runReview(true);
        renderViewer();
      } else {
        renderAllFileLists();
      }

      if (wasCancelled) {
        showToast(`OCR이 중지되었습니다. (${totalProcessed}쪽까지 반영 완료)`);
      } else if (totalFailedPages > 0 && totalProcessed > 0) {
        showToast(`로컬 OCR 완료 (${totalProcessed}쪽 반영, ${totalFailedPages}쪽 오류로 건너뜀 — PDF 화면에서 확인 가능)`);
      } else if (totalProcessed === 0 && fatalInitError) {
        alert('로컬 OCR 엔진을 시작하지 못했습니다:\n' + fatalInitError + '\n\n인터넷 연결(CDN) 상태를 확인하거나 새로고침 후 다시 시도해 주세요.');
      } else {
        showToast(`로컬 OCR 완료! 총 ${totalProcessed}쪽의 텍스트를 반영해 재검토했습니다.`);
      }
    } finally {
      state.ocr.running = false;
      state.ocr.cancelRequested = false;
      setOcrProgress(false);
      if (state.ocr.queue.length > 0) {
        const nextJob = state.ocr.queue.shift();
        setTimeout(function () {
          runOcrBatch(nextJob.role, nextJob.targetDocs, nextJob.forceAll);
        }, 0);
      }
    }
  }

  async function runOcrForDoc(role, doc) {
    if (!doc || !doc.pdfDoc) return;
    await runOcrBatch(role, [doc], !doc.hasScannedContent);
  }

  async function handleFilesUpload(role, fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    showToast(`파일 ${files.length}개 분석 중...`);
    const { docs, errors } = await Parsers.parseFiles(files);
    if (docs.length) {
      state.docs[role] = state.docs[role].concat(docs);
      renderAllFileLists();
      if (role === 'notice' || role === 'rfp') {
        try {
          rebuildCriteria(role);
          activateCriteriaTab(role);
        } catch (critErr) {
          console.error('기준 추출 오류:', critErr);
          showToast('기준 추출 중 오류가 발생했습니다: ' + ((critErr && critErr.message) || critErr));
        }
      }
      try {
        runReview(true);
      } catch (revErr) {
        console.error('자동 검토 실행 오류:', revErr);
        showToast('검토 실행 중 오류가 발생했습니다: ' + ((revErr && revErr.message) || revErr));
      }

      const autoOcrEl = el('chkAutoOcr');
      const scannedNewDocs = docs.filter(function (d) { return d.ext === 'pdf' && d.hasScannedContent && d.pdfDoc; });
      if (autoOcrEl && autoOcrEl.checked && scannedNewDocs.length) {
        showToast(`스캔 PDF ${scannedNewDocs.length}개가 감지되어 자동 로컬 OCR을 시작합니다.`);
        await runOcrBatch(role, scannedNewDocs, false);
      } else {
        showToast(`${docs.length}개 파일이 분석되었습니다.`);
      }
    }
    if (errors.length) {
      alert('일부 파일을 읽지 못했습니다:\n' + errors.map(function (e) { return `- ${e.fileName}: ${e.message}`; }).join('\n'));
    }
  }

  function setupDropzone(role) {
    const zone = el(`drop${role.charAt(0).toUpperCase() + role.slice(1)}`);
    const input = el(`input${role.charAt(0).toUpperCase() + role.slice(1)}`);
    if (!zone || !input) return;

    zone.addEventListener('click', function (e) {
      if (e.target === input) return;
      input.click();
    });
    zone.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        input.click();
      }
    });
    input.addEventListener('change', function () {
      const picked = Array.from(input.files || []);
      input.value = '';
      handleFilesUpload(role, picked);
    });
    zone.addEventListener('dragover', function (e) {
      e.preventDefault();
      zone.classList.add('is-dragover');
    });
    zone.addEventListener('dragleave', function () {
      zone.classList.remove('is-dragover');
    });
    zone.addEventListener('drop', function (e) {
      e.preventDefault();
      zone.classList.remove('is-dragover');
      const dropped = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
      handleFilesUpload(role, dropped);
    });
  }

  function loadSampleScenario() {
    state.overrides = {};
    state.userEditedMeta = { notice: {}, rfp: {} };
    state.docs.notice = [Parsers.createVirtualDoc(SampleData.sampleNotice.fileName, SampleData.sampleNotice.text)];
    state.docs.rfp = [Parsers.createVirtualDoc(SampleData.sampleRfp.fileName, SampleData.sampleRfp.text)];
    state.docs.other = [Parsers.createVirtualDoc(SampleData.sampleOtherDocs.fileName, SampleData.sampleOtherDocs.text)];
    state.docs.quant = [Parsers.createVirtualDoc(SampleData.sampleQuantProposal.fileName, SampleData.sampleQuantProposal.text, { pageCount: SampleData.sampleQuantProposal.pageCount })];

    renderAllFileLists();
    rebuildCriteria('notice');
    rebuildCriteria('rfp');
    state.filters.allStatus = 'all';
    state.filters.allScope = 'all';
    state.filters.otherStatus = 'all';
    state.filters.quantStatus = 'all';
    runReview(true);
    activateCriteriaTab('notice');
    applyKpiFilter('all', false);
    showToast('샘플 공고문·제안요청서 및 제출서류를 불러와 검토를 완료했습니다!');
    el('resultsDashboard').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function resetAll() {
    if (!confirm('업로드한 모든 문서, 기준, 검토 결과를 초기화할까요?')) return;
    state.ocr.cancelRequested = true;
    state.ocr.queue = [];
    state.docs = { notice: [], rfp: [], other: [], quant: [] };
    state.noticeCriteria = null;
    state.rfpCriteria = null;
    state.otherResults = [];
    state.quantResults = [];
    state.overrides = {};
    state.userEditedMeta = { notice: {}, rfp: {} };
    state.filters = {
      allStatus: 'all',
      allScope: 'all',
      otherStatus: 'all',
      otherGroup: 'all',
      quantStatus: 'all',
      quantGroup: 'all'
    };
    state.viewer = { docId: '', pageNumber: 1, mode: 'text' };
    renderAllFileLists();
    renderNoticeCriteria();
    renderRfpCriteria();
    el('resultsDashboard').hidden = true;
    el('resultsEmpty').hidden = false;
    showToast('초기화되었습니다.');
  }

  function downloadFile(content, fileName, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function exportCsv() {
    if (!state.otherResults.length && !state.quantResults.length) {
      showToast('내보낼 검토 결과가 없습니다.');
      return;
    }
    const csv = ReviewEngine.generateCsvContent(state.otherResults, state.quantResults);
    const stamp = new Date().toISOString().slice(0, 10);
    downloadFile(csv, `입찰제안서류_검토결과_${stamp}.csv`, 'text/csv;charset=utf-8;');
    showToast('엑셀 호환 CSV 파일을 저장했습니다.');
  }

  function saveJsonBackup() {
    const payload = {
      version: 1,
      savedAt: new Date().toISOString(),
      noticeCriteria: state.noticeCriteria,
      rfpCriteria: state.rfpCriteria,
      otherResults: state.otherResults,
      quantResults: state.quantResults,
      overrides: state.overrides
    };
    const stamp = new Date().toISOString().slice(0, 10);
    downloadFile(JSON.stringify(payload, null, 2), `입찰제안서류_검토백업_${stamp}.json`, 'application/json');
    showToast('검토 결과를 JSON 백업 파일로 저장했습니다.');
  }

  function loadJsonBackup(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function () {
      try {
        const data = JSON.parse(String(reader.result || '{}'));
        state.noticeCriteria = data.noticeCriteria || null;
        state.rfpCriteria = data.rfpCriteria || null;
        state.otherResults = data.otherResults || [];
        state.quantResults = data.quantResults || [];
        state.overrides = data.overrides || {};
        renderNoticeCriteria();
        renderRfpCriteria();
        renderReviewDashboard();
        showToast('JSON 백업에서 검토 세션을 복원했습니다.');
      } catch (err) {
        alert('올바른 JSON 백업 파일이 아닙니다: ' + err.message);
      }
    };
    reader.readAsText(file, 'utf-8');
  }

  function bindEvents() {
    ['notice', 'rfp', 'other', 'quant'].forEach(setupDropzone);

    el('btnLoadSample').addEventListener('click', loadSampleScenario);
    el('btnResetAll').addEventListener('click', resetAll);
    el('btnRunReview').addEventListener('click', function () { runReview(false); });
    el('btnExportCsv').addEventListener('click', exportCsv);
    el('btnSaveJson').addEventListener('click', saveJsonBackup);
    el('btnPrint').addEventListener('click', function () { window.print(); });
    el('inputLoadJson').addEventListener('change', function (e) {
      loadJsonBackup(e.target.files[0]);
      e.target.value = '';
    });

    // 배포 가이드 모달 (요소 존재 시에만 바인딩)
    const deployModalEl = el('deployModal');
    if (deployModalEl) {
      const btnOpenDeploy = el('btnOpenDeploy');
      const btnCloseDeploy = el('btnCloseDeploy');
      const deployBackdrop = el('deployModalBackdrop');
      if (btnOpenDeploy) btnOpenDeploy.addEventListener('click', function () { deployModalEl.hidden = false; });
      if (btnCloseDeploy) btnCloseDeploy.addEventListener('click', function () { deployModalEl.hidden = true; });
      if (deployBackdrop) deployBackdrop.addEventListener('click', function () { deployModalEl.hidden = true; });
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && !deployModalEl.hidden) {
          deployModalEl.hidden = true;
        }
      });
    }

    // KPI 카드 클릭 필터
    document.querySelectorAll('[data-kpi-filter]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        applyKpiFilter(btn.getAttribute('data-kpi-filter'), true);
      });
    });
    el('btnClearKpiFilter').addEventListener('click', function () {
      applyKpiFilter('all', false);
    });
    el('btnCancelOcr').addEventListener('click', function () {
      state.ocr.cancelRequested = true;
      el('ocrStatusText').textContent = '현재 페이지 완료 후 OCR 중지 중...';
    });

    // 탭 전환
    document.querySelectorAll('[data-criteria-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        activateCriteriaTab(btn.getAttribute('data-criteria-tab'));
      });
    });
    document.querySelectorAll('[data-result-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        activateResultTab(btn.getAttribute('data-result-tab'));
      });
    });

    // 파일 목록 클릭 위임 (보기 / OCR / 삭제)
    document.body.addEventListener('click', function (e) {
      const ocrBtn = e.target.closest('[data-ocr-id]');
      if (ocrBtn) {
        const role = ocrBtn.getAttribute('data-ocr-role');
        const id = ocrBtn.getAttribute('data-ocr-id');
        const doc = (state.docs[role] || []).find(function (d) { return d.id === id; });
        if (doc) runOcrForDoc(role, doc);
        return;
      }

      const viewBtn = e.target.closest('[data-view-doc]');
      if (viewBtn) {
        openViewerForDoc(viewBtn.getAttribute('data-view-doc'));
        return;
      }

      const delFileBtn = e.target.closest('[data-remove-role]');
      if (delFileBtn) {
        const role = delFileBtn.getAttribute('data-remove-role');
        const id = delFileBtn.getAttribute('data-remove-id');
        state.docs[role] = state.docs[role].filter(function (d) { return d.id !== id; });
        renderAllFileLists();
        if (role === 'notice' || role === 'rfp') rebuildCriteria(role);
        runReview(true);
        return;
      }

      const delNoticeBtn = e.target.closest('[data-notice-del]');
      if (delNoticeBtn && state.noticeCriteria) {
        const id = delNoticeBtn.getAttribute('data-notice-del');
        state.noticeCriteria.items = state.noticeCriteria.items.filter(function (it) { return it.id !== id; });
        renderNoticeCriteria();
        runReview(true);
        return;
      }

      const delRfpBtn = e.target.closest('[data-rfp-del]');
      if (delRfpBtn && state.rfpCriteria) {
        const id = delRfpBtn.getAttribute('data-rfp-del');
        state.rfpCriteria.items = state.rfpCriteria.items.filter(function (it) { return it.id !== id; });
        renderRfpCriteria();
        runReview(true);
        return;
      }

      // 수동 상태 변경 버튼
      const applyMetaBtn = e.target.closest('[data-apply-meta-review]');
      if (applyMetaBtn) {
        syncMetaInputsToState();
        runReview(false);
        return;
      }

      const ovBtn = e.target.closest('[data-ov-id]');
      if (ovBtn) {
        const id = ovBtn.getAttribute('data-ov-id');
        const status = ovBtn.getAttribute('data-ov-status');
        state.overrides[id] = Object.assign({}, state.overrides[id], { status });
        state.otherResults = ReviewEngine.applyOverrides(state.otherResults, state.overrides);
        state.quantResults = ReviewEngine.applyOverrides(state.quantResults, state.overrides);
        renderReviewDashboard();
        return;
      }
    });

    // 공고문·제안요청서 메타데이터 직접 수정 반영 (input 디바운스 + change + Enter)
    let metaInputTimer = null;
    function clearMetaInputTimer() {
      if (metaInputTimer) {
        clearTimeout(metaInputTimer);
        metaInputTimer = null;
      }
    }

    document.body.addEventListener('change', function (e) {
      const t = e.target;
      if (t.matches('[data-meta-key]') && state.noticeCriteria) {
        clearMetaInputTimer();
        applyNoticeMetaEdit(t.getAttribute('data-meta-key'), t.value, { recordUserEdit: true, clearOverrides: true });
        runReview(true);
        if (state.otherResults.length || state.quantResults.length) {
          showToast('수정된 기준이 검토 결과에 반영되었습니다.');
        }
        return;
      }
      if (t.matches('[data-rfp-meta-key]') && state.rfpCriteria) {
        clearMetaInputTimer();
        applyRfpMetaEdit(t.getAttribute('data-rfp-meta-key'), t.value, { recordUserEdit: true, clearOverrides: true, rerenderRfp: true });
        runReview(true);
        if (state.otherResults.length || state.quantResults.length) {
          showToast('수정된 기준이 검토 결과에 반영되었습니다.');
        }
        return;
      }
      if (t.matches('[data-notice-toggle]') && state.noticeCriteria) {
        const item = state.noticeCriteria.items.find(function (it) { return it.id === t.getAttribute('data-notice-toggle'); });
        if (item) { item.enabled = t.checked; renderNoticeCriteria(); runReview(true); }
      } else if (t.matches('[data-notice-req]') && state.noticeCriteria) {
        const item = state.noticeCriteria.items.find(function (it) { return it.id === t.getAttribute('data-notice-req'); });
        if (item) { item.required = t.value; runReview(true); }
      } else if (t.matches('[data-notice-validity]') && state.noticeCriteria) {
        const item = state.noticeCriteria.items.find(function (it) { return it.id === t.getAttribute('data-notice-validity'); });
        if (item) {
          const v = parseInt(t.value, 10);
          item.validityMonths = isNaN(v) || v <= 0 ? null : v;
          runReview(true);
        }
      } else if (t.matches('[data-rfp-toggle]') && state.rfpCriteria) {
        const item = state.rfpCriteria.items.find(function (it) { return it.id === t.getAttribute('data-rfp-toggle'); });
        if (item) { item.enabled = t.checked; renderRfpCriteria(); runReview(true); }
      } else if (t.matches('[data-rfp-req]') && state.rfpCriteria) {
        const item = state.rfpCriteria.items.find(function (it) { return it.id === t.getAttribute('data-rfp-req'); });
        if (item) { item.requiredLevel = t.value; runReview(true); }
      }
    });

    // 메모 및 메타데이터 입력 (메타데이터는 즉시 state 반영 + 320ms 디바운스 재검토)
    document.body.addEventListener('input', function (e) {
      const t = e.target;
      if (t.matches('[data-meta-key]') && state.noticeCriteria) {
        applyNoticeMetaEdit(t.getAttribute('data-meta-key'), t.value, { recordUserEdit: true, clearOverrides: true });
        clearMetaInputTimer();
        metaInputTimer = setTimeout(function () {
          metaInputTimer = null;
          runReview(true);
        }, 320);
        return;
      }
      if (t.matches('[data-rfp-meta-key]') && state.rfpCriteria) {
        applyRfpMetaEdit(t.getAttribute('data-rfp-meta-key'), t.value, { recordUserEdit: true, clearOverrides: true, rerenderRfp: false });
        clearMetaInputTimer();
        metaInputTimer = setTimeout(function () {
          metaInputTimer = null;
          runReview(true);
        }, 320);
        return;
      }
      if (t.matches('[data-ov-memo]')) {
        const id = t.getAttribute('data-ov-memo');
        state.overrides[id] = Object.assign({}, state.overrides[id], { memo: t.value });
        const target = state.otherResults.concat(state.quantResults).find(function (r) { return r.id === id; });
        if (target) target.memo = t.value;
      }
    });

    // 메타데이터 입력창 Enter 키로 즉시 재검토
    document.body.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' || e.isComposing) return;
      const t = e.target;
      if (t.matches('[data-meta-key]') && state.noticeCriteria) {
        e.preventDefault();
        clearMetaInputTimer();
        applyNoticeMetaEdit(t.getAttribute('data-meta-key'), t.value, { recordUserEdit: true, clearOverrides: true });
        runReview(false);
      } else if (t.matches('[data-rfp-meta-key]') && state.rfpCriteria) {
        e.preventDefault();
        clearMetaInputTimer();
        applyRfpMetaEdit(t.getAttribute('data-rfp-meta-key'), t.value, { recordUserEdit: true, clearOverrides: true, rerenderRfp: true });
        runReview(false);
      }
    });

    // 사용자 정의 공고문 기준 추가
    el('formAddNoticeItem').addEventListener('submit', function (e) {
      e.preventDefault();
      if (!state.noticeCriteria) {
        state.noticeCriteria = { sourceFiles: [], metadata: {}, items: [], industryCodes: [], qualificationRules: [], hasContent: true };
      }
      const name = el('addNoticeName').value.trim();
      if (!name) return;
      const valNum = parseInt(el('addNoticeValidity').value, 10);
      state.noticeCriteria.items.push({
        id: `custom_notice_${Date.now()}`,
        key: `custom_${name}`,
        name,
        group: el('addNoticeGroup').value,
        required: el('addNoticeRequired').value,
        detectedInNotice: true,
        enabled: true,
        copies: '',
        validityMonths: isNaN(valNum) || valNum <= 0 ? null : valNum,
        requiresOriginalStamp: false,
        requiresSeal: false,
        conditionNote: '사용자 직접 추가 기준',
        evidence: '',
        keywords: [name],
        signatures: [name]
      });
      el('addNoticeName').value = '';
      el('addNoticeValidity').value = '';
      renderNoticeCriteria();
      runReview(true);
      showToast(`"${name}" 기준이 추가되었습니다.`);
    });

    // 사용자 정의 RFP 기준 추가
    el('formAddRfpItem').addEventListener('submit', function (e) {
      e.preventDefault();
      if (!state.rfpCriteria) {
        state.rfpCriteria = { sourceFiles: [], metadata: { scores: {} }, forms: [], items: [], hasContent: true };
      }
      const title = el('addRfpTitle').value.trim();
      if (!title) return;
      const req = el('addRfpReq').value.trim() || '사용자 직접 추가 정량 기준';
      state.rfpCriteria.items.push({
        id: `custom_rfp_${Date.now()}`,
        category: el('addRfpCategory').value,
        title,
        requirement: req,
        requiredLevel: el('addRfpRequired').value,
        enabled: true,
        checkType: 'keyword',
        params: { keywords: [title] },
        evidence: ''
      });
      el('addRfpTitle').value = '';
      el('addRfpReq').value = '';
      renderRfpCriteria();
      runReview(true);
      showToast(`"${title}" 정량 기준이 추가되었습니다.`);
    });

    // 필터 바
    el('allFilterBar').addEventListener('click', function (e) {
      const sBtn = e.target.closest('[data-all-status]');
      const scBtn = e.target.closest('[data-all-scope]');
      if (sBtn) {
        const st = sBtn.getAttribute('data-all-status');
        state.filters.allStatus = st;
        state.filters.otherStatus = st;
        state.filters.quantStatus = st;
      }
      if (scBtn) {
        state.filters.allScope = scBtn.getAttribute('data-all-scope');
      }
      const allResults = state.otherResults.concat(state.quantResults);
      syncKpiAndFilterUI(allResults);
      renderResultsTable('all', allResults, el('allResultsTable'), state.filters.allStatus, state.filters.allScope);
      renderResultsTable('other', state.otherResults, el('otherResultsTable'), state.filters.otherStatus, state.filters.otherGroup);
      renderResultsTable('quant', state.quantResults, el('quantResultsTable'), state.filters.quantStatus, state.filters.quantGroup);
    });

    el('otherFilterBar').addEventListener('click', function (e) {
      const sBtn = e.target.closest('[data-other-status]');
      const gBtn = e.target.closest('[data-other-group]');
      if (sBtn) {
        state.filters.otherStatus = sBtn.getAttribute('data-other-status');
        el('otherFilterBar').querySelectorAll('[data-other-status]').forEach(function (b) { b.classList.toggle('is-active', b === sBtn); });
      }
      if (gBtn) {
        state.filters.otherGroup = gBtn.getAttribute('data-other-group');
        el('otherFilterBar').querySelectorAll('[data-other-group]').forEach(function (b) { b.classList.toggle('is-active', b === gBtn); });
      }
      renderResultsTable('other', state.otherResults, el('otherResultsTable'), state.filters.otherStatus, state.filters.otherGroup);
    });

    el('quantFilterBar').addEventListener('click', function (e) {
      const sBtn = e.target.closest('[data-quant-status]');
      const gBtn = e.target.closest('[data-quant-group]');
      if (sBtn) {
        state.filters.quantStatus = sBtn.getAttribute('data-quant-status');
        el('quantFilterBar').querySelectorAll('[data-quant-status]').forEach(function (b) { b.classList.toggle('is-active', b === sBtn); });
      }
      if (gBtn) {
        state.filters.quantGroup = gBtn.getAttribute('data-quant-group');
        el('quantFilterBar').querySelectorAll('[data-quant-group]').forEach(function (b) { b.classList.toggle('is-active', b === gBtn); });
      }
      renderResultsTable('quant', state.quantResults, el('quantResultsTable'), state.filters.quantStatus, state.filters.quantGroup);
    });

    // 뷰어 컨트롤
    el('viewerDocSelect').addEventListener('change', function () {
      state.viewer.docId = el('viewerDocSelect').value;
      state.viewer.pageNumber = 1;
      renderViewer();
    });
    el('btnViewerPrev').addEventListener('click', function () {
      state.viewer.pageNumber -= 1;
      renderViewer();
    });
    el('btnViewerNext').addEventListener('click', function () {
      state.viewer.pageNumber += 1;
      renderViewer();
    });
    el('btnViewerModeText').addEventListener('click', function () {
      state.viewer.mode = 'text';
      renderViewer();
    });
    el('btnViewerModeCanvas').addEventListener('click', function () {
      state.viewer.mode = 'canvas';
      renderViewer();
    });
    el('btnViewerRunOcr').addEventListener('click', function () {
      const doc = getAllDocs().find(function (d) { return d.id === state.viewer.docId; });
      if (!doc) return;
      const role = findDocRoleById(doc.id);
      if (role) runOcrForDoc(role, doc);
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    bindEvents();
    renderAllFileLists();
    renderNoticeCriteria();
    renderRfpCriteria();
  });
})(window);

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
    filters: {
      otherStatus: 'all',
      otherGroup: 'all',
      quantStatus: 'all',
      quantGroup: 'all'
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
      const scanBadge = doc.hasScannedContent
        ? `<span class="tag tag-warn">스캔 의심 ${doc.scannedPages.length}쪽</span>`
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
              ${scanBadge}
            </div>
            ${warnText}
          </div>
          <div class="file-actions">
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

  function rebuildCriteria(role) {
    if (role === 'notice') {
      state.noticeCriteria = state.docs.notice.length
        ? CriteriaExtractor.extractNoticeCriteria(state.docs.notice)
        : null;
      renderNoticeCriteria();
    } else if (role === 'rfp') {
      state.rfpCriteria = state.docs.rfp.length
        ? CriteriaExtractor.extractRfpCriteria(state.docs.rfp)
        : null;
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
      { label: '공고번호', value: m.noticeNumber || '미감지' },
      { label: '공고명 (사업명)', value: m.projectName || '미감지' },
      { label: '수요/발주기관', value: m.agency || '미감지' },
      { label: '공고일', value: m.noticeDate ? m.noticeDate.iso : '미감지' },
      { label: '제출마감일시', value: m.deadline || '미감지' },
      { label: '추정가격/예산', value: m.budget || '미감지' },
      { label: '계약방법', value: m.contractMethod || '미감지' },
      { label: '공동수급', value: m.jointVentureAllowed || '미명시' }
    ];
    el('noticeMetaGrid').innerHTML = metaCards.map(function (c) {
      return `
        <div class="meta-cell">
          <div class="meta-cell-label">${escapeHtml(c.label)}</div>
          <div class="meta-cell-value">${escapeHtml(c.value)}</div>
        </div>
      `;
    }).join('');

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
    el('noticeItemsContainer').innerHTML = groups.map(function (g) {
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
              ? '<span class="tag tag-green">공고문 명시</span>'
              : '<span class="tag tag-gray">기본 권고</span>';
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
    const metaCards = [
      { label: '사업명', value: m.projectName || '미감지' },
      { label: '발주기관', value: m.agency || '미감지' },
      { label: '사업예산', value: m.budget || '미감지' },
      { label: '사업기간', value: m.duration || '미감지' },
      { label: '정량평가 총점', value: m.quantTotalScore != null ? `${m.quantTotalScore}점` : '미감지' },
      { label: '분량 제한', value: m.maxPages ? `${m.maxPages}쪽 이내` : '미명시' },
      { label: '실적 인정기간', value: m.recentYears ? `최근 ${m.recentYears}년 이내` : '미명시' },
      { label: '작성 규격/분리', value: `${m.paperSize || 'A4'}${m.separateRule ? ' · 정량/정성 분리' : ''}${m.blindRule ? ' · 익명 유의' : ''}` }
    ];
    el('rfpMetaGrid').innerHTML = metaCards.map(function (c) {
      return `
        <div class="meta-cell">
          <div class="meta-cell-label">${escapeHtml(c.label)}</div>
          <div class="meta-cell-value">${escapeHtml(c.value)}</div>
        </div>
      `;
    }).join('');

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

    if (canOther) {
      const resOther = ReviewEngine.reviewOtherDocs(state.noticeCriteria, state.docs.other);
      state.otherResults = ReviewEngine.applyOverrides(resOther.results, state.overrides);
    } else {
      state.otherResults = [];
    }

    if (canQuant) {
      const resQuant = ReviewEngine.reviewQuantitativeProposal(state.rfpCriteria, state.docs.quant, state.noticeCriteria);
      state.quantResults = ReviewEngine.applyOverrides(resQuant.results, state.overrides);
    } else {
      state.quantResults = [];
    }

    renderReviewDashboard();
    if (!silent) showToast('기준 대비 자동 검토가 완료되었습니다.');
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
              <div><strong>검토 내용:</strong> ${escapeHtml(r.finding)}</div>
              <div class="disc-action"><strong>→ 조치 방법:</strong> ${escapeHtml(r.actionGuide)}</div>
            </div>
          </div>
        `;
      }).join('');
    }

    renderResultsTable('other', state.otherResults, el('otherResultsTable'), state.filters.otherStatus, state.filters.otherGroup);
    renderResultsTable('quant', state.quantResults, el('quantResultsTable'), state.filters.quantStatus, state.filters.quantGroup);
  }

  function renderResultsTable(scope, rows, container, statusFilter, groupFilter) {
    if (!rows.length) {
      const msg = scope === 'other'
        ? '공고문과 기타서류를 모두 업로드하면 검토 결과가 여기에 표시됩니다.'
        : '제안요청서(RFP)와 정량제안서를 모두 업로드하면 5대 영역 검토 결과가 여기에 표시됩니다.';
      container.innerHTML = `<div class="empty-state"><p>${msg}</p></div>`;
      return;
    }

    const filtered = rows.filter(function (r) {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (groupFilter !== 'all' && r.group !== groupFilter) return false;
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
      return `
        <tr class="row-${r.status}">
          <td>
            <span class="tag tag-gray">${escapeHtml(r.groupLabel)}</span>
            <div class="muted-note" style="margin-top:3px">${escapeHtml(r.required)}</div>
          </td>
          <td><strong>${escapeHtml(r.title)}</strong></td>
          <td>${badge}</td>
          <td>
            <div>${escapeHtml(r.finding)}</div>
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
            <th style="width:125px">영역/구분</th>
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
      return;
    }

    const total = Math.max(1, doc.pageCount || doc.pages.length || 1);
    if (state.viewer.pageNumber < 1) state.viewer.pageNumber = 1;
    if (state.viewer.pageNumber > total) state.viewer.pageNumber = total;
    pageLabel.textContent = `${state.viewer.pageNumber} / ${total} 쪽`;

    if (doc.hasScannedContent) {
      warnEl.hidden = false;
      warnEl.textContent = `⚠ 이 PDF는 스캔 이미지로 추정되는 페이지(${doc.scannedPages.join(', ')}쪽)가 있습니다. 'PDF 화면(스캔 확인)' 버튼을 눌러 직접 확인하세요.`;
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
    el('resultOtherPane').classList.toggle('is-active', name === 'other');
    el('resultQuantPane').classList.toggle('is-active', name === 'quant');
    el('resultViewerPane').classList.toggle('is-active', name === 'viewer');
  }

  async function handleFilesUpload(role, fileList) {
    if (!fileList || !fileList.length) return;
    showToast(`파일 ${fileList.length}개 분석 중...`);
    const { docs, errors } = await Parsers.parseFiles(fileList);
    if (docs.length) {
      state.docs[role] = state.docs[role].concat(docs);
      renderAllFileLists();
      if (role === 'notice' || role === 'rfp') {
        rebuildCriteria(role);
        activateCriteriaTab(role);
      }
      runReview(true);
      showToast(`${docs.length}개 파일이 분석되었습니다.`);
    }
    if (errors.length) {
      alert('일부 파일을 읽지 못했습니다:\n' + errors.map(function (e) { return `- ${e.fileName}: ${e.message}`; }).join('\n'));
    }
  }

  function setupDropzone(role) {
    const zone = el(`drop${role.charAt(0).toUpperCase() + role.slice(1)}`);
    const input = el(`input${role.charAt(0).toUpperCase() + role.slice(1)}`);
    if (!zone || !input) return;

    zone.addEventListener('click', function () { input.click(); });
    zone.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        input.click();
      }
    });
    input.addEventListener('change', function () {
      handleFilesUpload(role, input.files);
      input.value = '';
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
      handleFilesUpload(role, e.dataTransfer.files);
    });
  }

  function loadSampleScenario() {
    state.overrides = {};
    state.docs.notice = [Parsers.createVirtualDoc(SampleData.sampleNotice.fileName, SampleData.sampleNotice.text)];
    state.docs.rfp = [Parsers.createVirtualDoc(SampleData.sampleRfp.fileName, SampleData.sampleRfp.text)];
    state.docs.other = [Parsers.createVirtualDoc(SampleData.sampleOtherDocs.fileName, SampleData.sampleOtherDocs.text)];
    state.docs.quant = [Parsers.createVirtualDoc(SampleData.sampleQuantProposal.fileName, SampleData.sampleQuantProposal.text, { pageCount: SampleData.sampleQuantProposal.pageCount })];

    renderAllFileLists();
    rebuildCriteria('notice');
    rebuildCriteria('rfp');
    runReview(true);
    activateCriteriaTab('notice');
    activateResultTab('other');
    showToast('샘플 공고문·제안요청서 및 제출서류를 불러와 검토를 완료했습니다!');
    el('resultsDashboard').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function resetAll() {
    if (!confirm('업로드한 모든 문서, 기준, 검토 결과를 초기화할까요?')) return;
    state.docs = { notice: [], rfp: [], other: [], quant: [] };
    state.noticeCriteria = null;
    state.rfpCriteria = null;
    state.otherResults = [];
    state.quantResults = [];
    state.overrides = {};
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

    // 배포 가이드 모달
    el('btnOpenDeploy').addEventListener('click', function () { el('deployModal').hidden = false; });
    el('btnCloseDeploy').addEventListener('click', function () { el('deployModal').hidden = true; });
    el('deployModalBackdrop').addEventListener('click', function () { el('deployModal').hidden = true; });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !el('deployModal').hidden) {
        el('deployModal').hidden = true;
      }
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

    // 파일 목록 클릭 위임 (보기 / 삭제)
    document.body.addEventListener('click', function (e) {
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

    // 기준 체크/셀렉트/숫자 변경 위임
    document.body.addEventListener('change', function (e) {
      const t = e.target;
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

    // 메모 입력 (디바운스 없이 state 즉시 반영)
    document.body.addEventListener('input', function (e) {
      const t = e.target;
      if (t.matches('[data-ov-memo]')) {
        const id = t.getAttribute('data-ov-memo');
        state.overrides[id] = Object.assign({}, state.overrides[id], { memo: t.value });
        const target = state.otherResults.concat(state.quantResults).find(function (r) { return r.id === id; });
        if (target) target.memo = t.value;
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
  }

  document.addEventListener('DOMContentLoaded', function () {
    bindEvents();
    renderAllFileLists();
    renderNoticeCriteria();
    renderRfpCriteria();
  });
})(window);

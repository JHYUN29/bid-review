/**
 * window.BidReview.Parsers
 * 100% 브라우저 로컬 파일 파서 (.pdf, .hwpx, .hwp v5 OLE2, .txt)
 * 외부 API 전송 없음
 */
(function (global) {
  'use strict';

  global.BidReview = global.BidReview || {};

  let docSeq = 1;

  function makeId(prefix) {
    docSeq += 1;
    return `${prefix || 'doc'}_${Date.now().toString(36)}_${docSeq}`;
  }

  function getExtension(fileName) {
    const idx = (fileName || '').lastIndexOf('.');
    return idx >= 0 ? fileName.slice(idx + 1).toLowerCase() : '';
  }

  function normalizeText(raw) {
    if (!raw) return '';
    return String(raw)
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .replace(/\u00a0/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function getCharCount(text) {
    return (text || '').replace(/\s+/g, '').length;
  }

  /**
   * 하나의 표 칸(셀) 안에서 줄바꿈된 여러 줄을 자연스럽게 이어 붙인다.
   */
  function joinWrappedCellLines(lines) {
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

    // 모든 줄이 한글 1음절씩 세로 분리된 경우 (예: ["김","영","상"] -> "김영상")
    if (clean.every(function (l) { return /^[가-힣]$/.test(l); })) {
      return clean.join('');
    }

    let acc = clean[0];
    for (let i = 1; i < clean.length; i += 1) {
      const next = clean[i];
      if (/[-([·\/]$/.test(acc) || /^[)\],.%~]/.test(next)) {
        acc += next;
      } else if (/^[가-힣][)\]]?$/.test(next) && /[가-힣]$/.test(acc)) {
        // 단어 끝 1음절 줄바꿈 (예: "품질관리" + "팀" -> "품질관리팀", "경희대학" + "교" -> "경희대학교")
        acc += next;
      } else {
        acc += ' ' + next;
      }
    }
    return acc.replace(/\s+/g, ' ').trim();
  }

  function sumMergedIntervalOverlap(intervals, lo, hi) {
    const clipped = [];
    for (let i = 0; i < intervals.length; i += 1) {
      const a = Math.max(lo, intervals[i][0]);
      const b = Math.min(hi, intervals[i][1]);
      if (b > a) clipped.push([a, b]);
    }
    if (!clipped.length) return 0;
    clipped.sort(function (u, v) { return u[0] - v[0]; });
    let total = 0;
    let curA = clipped[0][0];
    let curB = clipped[0][1];
    for (let i = 1; i < clipped.length; i += 1) {
      if (clipped[i][0] <= curB) {
        if (clipped[i][1] > curB) curB = clipped[i][1];
      } else {
        total += curB - curA;
        curA = clipped[i][0];
        curB = clipped[i][1];
      }
    }
    total += curB - curA;
    return total;
  }

  /**
   * 수평/수직 선분 집합(top-down 좌표계)에서 병합 셀(rowSpan/colSpan)을 보존하는 표 격자를 생성한다.
   */
  function buildTableGridsFromSegments(hSegs, vSegs, opts) {
    const o = opts || {};
    const yTol = o.yTol != null ? o.yTol : 3;
    const xTol = o.xTol != null ? o.xTol : 3;
    const gapTol = o.gapTol != null ? o.gapTol : 5;
    const endTol = o.endTol != null ? o.endTol : 6;
    const minTableW = o.minTableW != null ? o.minTableW : 80;
    const minTableH = o.minTableH != null ? o.minTableH : 30;
    const minCellSize = o.minCellSize != null ? o.minCellSize : 8;

    function clusterAndMerge(segs, isHoriz, posTol) {
      const norm = [];
      for (let i = 0; i < (segs || []).length; i += 1) {
        const s = segs[i];
        if (!s) continue;
        if (isHoriz) {
          const x1 = Math.min(s.x1, s.x2);
          const x2 = Math.max(s.x1, s.x2);
          if (x2 - x1 > 0.5) norm.push({ pos: s.y, a: x1, b: x2, len: x2 - x1 });
        } else {
          const y1 = Math.min(s.y1, s.y2);
          const y2 = Math.max(s.y1, s.y2);
          if (y2 - y1 > 0.5) norm.push({ pos: s.x, a: y1, b: y2, len: y2 - y1 });
        }
      }
      norm.sort(function (u, v) { return u.pos - v.pos; });
      const groups = [];
      for (let i = 0; i < norm.length; i += 1) {
        const cur = norm[i];
        let placed = false;
        for (let g = groups.length - 1; g >= 0; g -= 1) {
          if (Math.abs(cur.pos - groups[g].avgPos) <= posTol) {
            const grp = groups[g];
            const totalLen = grp.totalLen + cur.len;
            grp.avgPos = (grp.avgPos * grp.totalLen + cur.pos * cur.len) / totalLen;
            grp.totalLen = totalLen;
            grp.items.push(cur);
            placed = true;
            break;
          }
          if (cur.pos - groups[g].avgPos > posTol) break;
        }
        if (!placed) groups.push({ avgPos: cur.pos, totalLen: cur.len, items: [cur] });
      }
      const merged = [];
      for (let g = 0; g < groups.length; g += 1) {
        const grp = groups[g];
        grp.items.sort(function (u, v) { return u.a - v.a; });
        let curA = grp.items[0].a;
        let curB = grp.items[0].b;
        for (let i = 1; i < grp.items.length; i += 1) {
          if (grp.items[i].a <= curB + gapTol) {
            if (grp.items[i].b > curB) curB = grp.items[i].b;
          } else {
            merged.push(isHoriz
              ? { y: grp.avgPos, x1: curA, x2: curB }
              : { x: grp.avgPos, y1: curA, y2: curB });
            curA = grp.items[i].a;
            curB = grp.items[i].b;
          }
        }
        merged.push(isHoriz
          ? { y: grp.avgPos, x1: curA, x2: curB }
          : { x: grp.avgPos, y1: curA, y2: curB });
      }
      return merged;
    }

    const mH = clusterAndMerge(hSegs, true, yTol);
    const mV = clusterAndMerge(vSegs, false, xTol);
    if (mH.length < 3 || mV.length < 3) return [];

    // Connected components of intersecting H and V segments
    const nH = mH.length;
    const nV = mV.length;
    const hVisited = new Uint8Array(nH);
    const vVisited = new Uint8Array(nV);
    const tables = [];

    function intersects(h, v) {
      return h.x1 - endTol <= v.x && v.x <= h.x2 + endTol &&
        v.y1 - endTol <= h.y && h.y <= v.y2 + endTol;
    }

    function collapseCoords(vals, minGap) {
      const sorted = vals.slice().sort(function (a, b) { return a - b; });
      if (!sorted.length) return [];
      const out = [];
      let sum = sorted[0];
      let cnt = 1;
      for (let i = 1; i < sorted.length; i += 1) {
        if (sorted[i] - (sum / cnt) < minGap) {
          sum += sorted[i];
          cnt += 1;
        } else {
          out.push(sum / cnt);
          sum = sorted[i];
          cnt = 1;
        }
      }
      out.push(sum / cnt);
      return out;
    }

    for (let startH = 0; startH < nH; startH += 1) {
      if (hVisited[startH]) continue;
      const compH = [];
      const compV = [];
      const queue = [{ isH: true, idx: startH }];
      hVisited[startH] = 1;
      while (queue.length) {
        const node = queue.pop();
        if (node.isH) {
          const h = mH[node.idx];
          compH.push(h);
          for (let vi = 0; vi < nV; vi += 1) {
            if (!vVisited[vi] && intersects(h, mV[vi])) {
              vVisited[vi] = 1;
              queue.push({ isH: false, idx: vi });
            }
          }
        } else {
          const v = mV[node.idx];
          compV.push(v);
          for (let hi = 0; hi < nH; hi += 1) {
            if (!hVisited[hi] && intersects(mH[hi], v)) {
              hVisited[hi] = 1;
              queue.push({ isH: true, idx: hi });
            }
          }
        }
      }

      if (compH.length < 3 || compV.length < 3) continue;
      const ys = collapseCoords(compH.map(function (h) { return h.y; }), minCellSize);
      const xs = collapseCoords(compV.map(function (v) { return v.x; }), minCellSize);
      if (ys.length < 3 || xs.length < 3) continue;

      const xMin = xs[0];
      const xMax = xs[xs.length - 1];
      const yMin = ys[0];
      const yMax = ys[ys.length - 1];
      if ((xMax - xMin) < minTableW || (yMax - yMin) < minTableH) continue;

      const R = ys.length - 1;
      const C = xs.length - 1;
      const vSnapTol = Math.max(xTol * 1.5, minCellSize * 0.45);
      const hSnapTol = Math.max(yTol * 1.5, minCellSize * 0.45);

      const vIntervalsByCol = new Array(C + 1);
      for (let c = 0; c <= C; c += 1) {
        const list = [];
        for (let i = 0; i < compV.length; i += 1) {
          if (Math.abs(compV[i].x - xs[c]) <= vSnapTol) list.push([compV[i].y1, compV[i].y2]);
        }
        vIntervalsByCol[c] = list;
      }

      const hIntervalsByRow = new Array(R + 1);
      for (let r = 0; r <= R; r += 1) {
        const list = [];
        for (let i = 0; i < compH.length; i += 1) {
          if (Math.abs(compH[i].y - ys[r]) <= hSnapTol) list.push([compH[i].x1, compH[i].x2]);
        }
        hIntervalsByRow[r] = list;
      }

      function hasVWall(r, cBoundary) {
        if (cBoundary <= 0 || cBoundary >= C) return true;
        const hLen = ys[r + 1] - ys[r];
        if (hLen <= 0) return true;
        return sumMergedIntervalOverlap(vIntervalsByCol[cBoundary], ys[r], ys[r + 1]) >= hLen * 0.55;
      }

      function hasHWall(rBoundary, c) {
        if (rBoundary <= 0 || rBoundary >= R) return true;
        const wLen = xs[c + 1] - xs[c];
        if (wLen <= 0) return true;
        return sumMergedIntervalOverlap(hIntervalsByRow[rBoundary], xs[c], xs[c + 1]) >= wLen * 0.55;
      }

      const visited = [];
      const gridMap = [];
      for (let r = 0; r < R; r += 1) {
        visited.push(new Uint8Array(C));
        gridMap.push(new Array(C));
      }

      const cells = [];
      for (let r = 0; r < R; r += 1) {
        for (let c = 0; c < C; c += 1) {
          if (visited[r][c]) continue;
          const q = [[r, c]];
          visited[r][c] = 1;
          const members = [];
          let r0 = r;
          let r1 = r;
          let c0 = c;
          let c1 = c;
          while (q.length) {
            const pair = q.pop();
            const cr = pair[0];
            const cc = pair[1];
            members.push(pair);
            if (cr < r0) r0 = cr;
            if (cr > r1) r1 = cr;
            if (cc < c0) c0 = cc;
            if (cc > c1) c1 = cc;
            if (cc + 1 < C && !visited[cr][cc + 1] && !hasVWall(cr, cc + 1)) {
              visited[cr][cc + 1] = 1;
              q.push([cr, cc + 1]);
            }
            if (cc - 1 >= 0 && !visited[cr][cc - 1] && !hasVWall(cr, cc)) {
              visited[cr][cc - 1] = 1;
              q.push([cr, cc - 1]);
            }
            if (cr + 1 < R && !visited[cr + 1][cc] && !hasHWall(cr + 1, cc)) {
              visited[cr + 1][cc] = 1;
              q.push([cr + 1, cc]);
            }
            if (cr - 1 >= 0 && !visited[cr - 1][cc] && !hasHWall(cr, cc)) {
              visited[cr - 1][cc] = 1;
              q.push([cr - 1, cc]);
            }
          }
          const cell = {
            r0, r1, c0, c1,
            x1: xs[c0], y1: ys[r0], x2: xs[c1 + 1], y2: ys[r1 + 1],
            text: ''
          };
          cells.push(cell);
          for (let mi = 0; mi < members.length; mi += 1) {
            gridMap[members[mi][0]][members[mi][1]] = cell;
          }
        }
      }

      tables.push({
        x1: xMin, y1: yMin, x2: xMax, y2: yMax,
        rowCount: R, colCount: C,
        xs, ys,
        cells,
        gridMap
      });
    }

    tables.sort(function (a, b) { return a.y1 - b.y1; });
    return tables;
  }

  function groupItemsToTopDownLines(items) {
    if (!items || !items.length) return [];
    const sorted = items.slice().sort(function (a, b) {
      if (Math.abs(a.cy - b.cy) > 3.5) return a.cy - b.cy;
      return a.x - b.x;
    });
    const groups = [];
    let cur = [sorted[0]];
    let lineCy = sorted[0].cy;
    let avgH = sorted[0].h || 10;
    for (let i = 1; i < sorted.length; i += 1) {
      const it = sorted[i];
      const tol = Math.max(3.5, Math.max(avgH, it.h || 10) * 0.45);
      if (Math.abs(it.cy - lineCy) <= tol) {
        cur.push(it);
        lineCy = (lineCy * (cur.length - 1) + it.cy) / cur.length;
        avgH = (avgH * (cur.length - 1) + (it.h || 10)) / cur.length;
      } else {
        groups.push(cur);
        cur = [it];
        lineCy = it.cy;
        avgH = it.h || 10;
      }
    }
    if (cur.length) groups.push(cur);

    return groups.map(function (lnItems) {
      lnItems.sort(function (a, b) { return a.x - b.x; });
      let text = '';
      for (let j = 0; j < lnItems.length; j += 1) {
        const c = lnItems[j];
        if (j === 0) {
          text += c.str;
        } else {
          const prev = lnItems[j - 1];
          const gap = c.x - (prev.x + (prev.w || 0));
          const hRef = Math.max(prev.h || 10, c.h || 10);
          if (gap > hRef * 0.22 && !text.endsWith(' ') && !c.str.startsWith(' ')) {
            text += ' ' + c.str;
          } else {
            text += c.str;
          }
        }
      }
      const minTop = Math.min.apply(null, lnItems.map(function (it) { return it.yTop; }));
      return { yTop: minTop, text: text.trim() };
    }).filter(function (l) { return !!l.text; });
  }

  /**
   * 텍스트 아이템(top-down 좌표계)을 감지된 표 격자에 배정하고,
   * 각 셀 안의 여러 줄을 이어 붙여 본문 텍스트 및 구조화 표 데이터를 복원한다.
   */
  function reconstructPageWithTables(itemsTopDown, tables, opts) {
    const o = opts || {};
    const pad = o.pad != null ? o.pad : 2;
    const useExistingCellText = !!o.useExistingCellText;
    const allItems = Array.isArray(itemsTopDown) ? itemsTopDown : [];
    const rawTables = Array.isArray(tables) ? tables : [];
    const freeItems = [];

    if (!useExistingCellText) {
      for (let ti = 0; ti < rawTables.length; ti += 1) {
        const t = rawTables[ti];
        for (let ci = 0; ci < t.cells.length; ci += 1) {
          t.cells[ci]._items = [];
          t.cells[ci].text = '';
          t.cells[ci].avgConf = null;
        }
      }
    }

    for (let i = 0; i < allItems.length; i += 1) {
      const it = allItems[i];
      if (!it || typeof it.str !== 'string' || !it.str.length) continue;
      const cx = typeof it.cx === 'number' ? it.cx : (it.x + (it.w || 0) / 2);
      const cy = typeof it.cy === 'number' ? it.cy : (it.yTop + (it.h || 0) / 2);
      let assigned = false;
      for (let ti = 0; ti < rawTables.length && !assigned; ti += 1) {
        const t = rawTables[ti];
        if (cx < t.x1 - pad || cx > t.x2 + pad || cy < t.y1 - pad || cy > t.y2 + pad) continue;
        for (let ci = 0; ci < t.cells.length; ci += 1) {
          const cell = t.cells[ci];
          if (cx >= cell.x1 - pad && cx <= cell.x2 + pad && cy >= cell.y1 - pad && cy <= cell.y2 + pad) {
            if (!useExistingCellText) cell._items.push(it);
            assigned = true;
            break;
          }
        }
      }
      if (!assigned) freeItems.push(it);
    }

    if (!useExistingCellText) {
      for (let ti = 0; ti < rawTables.length; ti += 1) {
        const t = rawTables[ti];
        for (let ci = 0; ci < t.cells.length; ci += 1) {
          const cell = t.cells[ci];
          if (!cell._items.length) continue;
          const lines = groupItemsToTopDownLines(cell._items).map(function (l) { return l.text; });
          cell.text = joinWrappedCellLines(lines);
          const confItems = cell._items.filter(function (x) { return typeof x.conf === 'number' && !isNaN(x.conf); });
          cell.avgConf = confItems.length
            ? confItems.reduce(function (acc, x) { return acc + x.conf; }, 0) / confItems.length
            : null;
        }
      }
    }

    const keptTables = [];
    for (let ti = 0; ti < rawTables.length; ti += 1) {
      const t = rawTables[ti];
      const nonEmpty = t.cells.filter(function (c) { return c.text && c.text.trim().length > 0; }).length;
      if (nonEmpty >= 2) {
        keptTables.push(t);
      } else if (!useExistingCellText) {
        for (let ci = 0; ci < t.cells.length; ci += 1) {
          const arr = t.cells[ci]._items || [];
          for (let ai = 0; ai < arr.length; ai += 1) freeItems.push(arr[ai]);
        }
      }
    }

    const blocks = [];
    const freeLines = groupItemsToTopDownLines(freeItems);
    for (let i = 0; i < freeLines.length; i += 1) {
      blocks.push({ yTop: freeLines[i].yTop, text: freeLines[i].text });
    }

    const serializableTables = [];
    for (let ti = 0; ti < keptTables.length; ti += 1) {
      const t = keptTables[ti];
      const rows = [];
      const rowLines = [];
      for (let r = 0; r < t.rowCount; r += 1) {
        const startCells = t.cells
          .filter(function (c) { return c.r0 === r; })
          .sort(function (a, b) { return a.c0 - b.c0; });
        const fullRowTexts = [];
        for (let c = 0; c < t.colCount; c += 1) {
          const gc = t.gridMap && t.gridMap[r] ? t.gridMap[r][c] : null;
          fullRowTexts.push(gc ? (gc.text || '') : '');
        }
        const cellsSer = startCells.map(function (c) {
          return { r0: c.r0, r1: c.r1, c0: c.c0, c1: c.c1, text: c.text || '' };
        });
        rows.push({ r, cells: cellsSer, fullRowTexts });
        if (cellsSer.some(function (c) { return !!c.text; })) {
          rowLines.push(cellsSer.map(function (c) { return c.text; }).join(' | '));
        }
      }
      serializableTables.push({
        x1: t.x1, y1: t.y1, x2: t.x2, y2: t.y2,
        rowCount: t.rowCount, colCount: t.colCount,
        rows
      });
      if (rowLines.length) {
        blocks.push({ yTop: t.y1, text: rowLines.join('\n') });
      }
    }

    blocks.sort(function (a, b) { return a.yTop - b.yTop; });
    const text = normalizeText(blocks.map(function (b) { return b.text; }).join('\n'));
    return { text, tables: serializableTables };
  }

  /**
   * PDF operatorList에서 벡터 표 테두리 수평/수직 선분(top-down 좌표계)을 추출한다.
   */
  function extractPdfVectorSegments(opList, pageHeight, ops) {
    const hSegs = [];
    const vSegs = [];
    if (!opList || !opList.fnArray || !ops) return { hSegs, vSegs };

    const fnArr = opList.fnArray;
    const argsArr = opList.argsArray || [];
    const strokeOps = new Set([ops.stroke, ops.closeStroke, ops.fillStroke, ops.eoFillStroke, ops.closeFillStroke, ops.closeEOFillStroke].filter(function (v) { return typeof v === 'number'; }));
    const fillOnlyOps = new Set([ops.fill, ops.eoFill].filter(function (v) { return typeof v === 'number'; }));
    const clearOps = new Set([ops.endPath, ops.clip, ops.eoClip].filter(function (v) { return typeof v === 'number'; }));

    function mulMat(m1, m2) {
      return [
        m1[0] * m2[0] + m1[2] * m2[1],
        m1[1] * m2[0] + m1[3] * m2[1],
        m1[0] * m2[2] + m1[2] * m2[3],
        m1[1] * m2[2] + m1[3] * m2[3],
        m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
        m1[1] * m2[4] + m1[3] * m2[5] + m1[5]
      ];
    }

    let ctm = [1, 0, 0, 1, 0, 0];
    const ctmStack = [];
    let pendingLines = [];
    let pendingRects = [];
    let curX = 0;
    let curY = 0;
    let startX = 0;
    let startY = 0;

    function toTopDown(x, y) {
      const px = ctm[0] * x + ctm[2] * y + ctm[4];
      const py = ctm[1] * x + ctm[3] * y + ctm[5];
      return { x: px, y: pageHeight - py };
    }

    function pushSeg(p1, p2) {
      const dx = Math.abs(p2.x - p1.x);
      const dy = Math.abs(p2.y - p1.y);
      if (dy <= 1.5 && dx >= 12) {
        hSegs.push({ y: (p1.y + p2.y) / 2, x1: Math.min(p1.x, p2.x), x2: Math.max(p1.x, p2.x) });
      } else if (dx <= 1.5 && dy >= 8) {
        vSegs.push({ x: (p1.x + p2.x) / 2, y1: Math.min(p1.y, p2.y), y2: Math.max(p1.y, p2.y) });
      }
    }

    function commitStroke() {
      for (let i = 0; i < pendingLines.length; i += 1) {
        pushSeg(pendingLines[i][0], pendingLines[i][1]);
      }
      for (let i = 0; i < pendingRects.length; i += 1) {
        const rc = pendingRects[i];
        const p1 = rc[0];
        const p2 = rc[1];
        const p3 = rc[2];
        const p4 = rc[3];
        pushSeg(p1, p2);
        pushSeg(p2, p3);
        pushSeg(p3, p4);
        pushSeg(p4, p1);
      }
      pendingLines = [];
      pendingRects = [];
    }

    function commitFillOnly() {
      // 배경 채우기 사각형은 제외하고 얇은 테두리 사각형만 선분으로 인식한다.
      for (let i = 0; i < pendingRects.length; i += 1) {
        const rc = pendingRects[i];
        const xs = rc.map(function (p) { return p.x; });
        const ys = rc.map(function (p) { return p.y; });
        const x1 = Math.min.apply(null, xs);
        const x2 = Math.max.apply(null, xs);
        const y1 = Math.min.apply(null, ys);
        const y2 = Math.max.apply(null, ys);
        const w = x2 - x1;
        const h = y2 - y1;
        if (w >= 12 && h > 0 && h <= 3.5) {
          hSegs.push({ y: (y1 + y2) / 2, x1, x2 });
        } else if (h >= 8 && w > 0 && w <= 3.5) {
          vSegs.push({ x: (x1 + x2) / 2, y1, y2 });
        }
      }
      pendingLines = [];
      pendingRects = [];
    }

    function applySubOp(subOp, coords, ciRef) {
      if (subOp === ops.moveTo) {
        curX = coords[ciRef.i];
        curY = coords[ciRef.i + 1];
        startX = curX;
        startY = curY;
        ciRef.i += 2;
      } else if (subOp === ops.lineTo) {
        const nx = coords[ciRef.i];
        const ny = coords[ciRef.i + 1];
        pendingLines.push([toTopDown(curX, curY), toTopDown(nx, ny)]);
        curX = nx;
        curY = ny;
        ciRef.i += 2;
      } else if (subOp === ops.curveTo) {
        curX = coords[ciRef.i + 4];
        curY = coords[ciRef.i + 5];
        ciRef.i += 6;
      } else if (subOp === ops.curveTo2 || subOp === ops.curveTo3) {
        curX = coords[ciRef.i + 2];
        curY = coords[ciRef.i + 3];
        ciRef.i += 4;
      } else if (subOp === ops.closePath) {
        pendingLines.push([toTopDown(curX, curY), toTopDown(startX, startY)]);
        curX = startX;
        curY = startY;
      } else if (subOp === ops.rectangle) {
        const rx = coords[ciRef.i];
        const ry = coords[ciRef.i + 1];
        const rw = coords[ciRef.i + 2];
        const rh = coords[ciRef.i + 3];
        pendingRects.push([
          toTopDown(rx, ry),
          toTopDown(rx + rw, ry),
          toTopDown(rx + rw, ry + rh),
          toTopDown(rx, ry + rh)
        ]);
        ciRef.i += 4;
      }
    }

    for (let i = 0; i < fnArr.length; i += 1) {
      const fn = fnArr[i];
      const args = argsArr[i];
      if (fn === ops.save) {
        ctmStack.push(ctm.slice());
      } else if (fn === ops.restore) {
        if (ctmStack.length) ctm = ctmStack.pop();
      } else if (fn === ops.transform && args && args.length >= 6) {
        ctm = mulMat(ctm, args);
      } else if (fn === ops.constructPath && args && args.length >= 2) {
        const subOps = args[0] || [];
        const coords = args[1] || [];
        const ciRef = { i: 0 };
        for (let si = 0; si < subOps.length; si += 1) {
          applySubOp(subOps[si], coords, ciRef);
        }
      } else if (fn === ops.moveTo && args && args.length >= 2) {
        applySubOp(ops.moveTo, args, { i: 0 });
      } else if (fn === ops.lineTo && args && args.length >= 2) {
        applySubOp(ops.lineTo, args, { i: 0 });
      } else if (fn === ops.rectangle && args && args.length >= 4) {
        applySubOp(ops.rectangle, args, { i: 0 });
      } else if (fn === ops.closePath) {
        applySubOp(ops.closePath, [], { i: 0 });
      } else if (strokeOps.has(fn)) {
        commitStroke();
      } else if (fillOnlyOps.has(fn)) {
        commitFillOnly();
      } else if (clearOps.has(fn)) {
        pendingLines = [];
        pendingRects = [];
      }
    }

    return { hSegs, vSegs };
  }

  /**
   * 캔버스 이미지에서 표 테두리 선을 검출해 병합 셀 포함 표 격자와 각 셀 잉크 유무를 반환한다.
   */
  function detectCanvasTableGrids(canvas) {
    if (!canvas || !canvas.width || !canvas.height) {
      return { tables: [], hSegs: [], vSegs: [], darkMask: null };
    }
    const W = canvas.width;
    const H = canvas.height;
    const ctx = canvas.getContext('2d');
    const imgData = ctx.getImageData(0, 0, W, H).data;
    const darkMask = new Uint8Array(W * H);
    for (let i = 0, p = 0; p < W * H; i += 4, p += 1) {
      const lum = 0.299 * imgData[i] + 0.587 * imgData[i + 1] + 0.114 * imgData[i + 2];
      if (lum < 195) darkMask[p] = 1;
    }

    const minHRun = Math.max(40, Math.round(W * 0.08));
    const minVRun = Math.max(30, Math.round(H * 0.05));

    // 수평 런 스캔 (2px 갭 허용)
    const rawH = [];
    for (let y = 0; y < H; y += 1) {
      const rowOff = y * W;
      let x = 0;
      while (x < W) {
        if (!darkMask[rowOff + x]) { x += 1; continue; }
        const start = x;
        let lastDark = x;
        while (x < W) {
          if (darkMask[rowOff + x]) {
            lastDark = x;
            x += 1;
          } else if (x - lastDark <= 2) {
            x += 1;
          } else {
            break;
          }
        }
        if (lastDark - start + 1 >= minHRun) {
          rawH.push({ y, x1: start, x2: lastDark });
        }
      }
    }

    // 세로로 인접한 수평 런 병합 (두께 8px 이하만 테두리 선분으로 채택)
    const hGroups = [];
    for (let i = 0; i < rawH.length; i += 1) {
      const r = rawH[i];
      let hit = null;
      for (let g = hGroups.length - 1; g >= 0; g -= 1) {
        const grp = hGroups[g];
        if (r.y - grp.yMax > 2) break;
        if (Math.min(r.x2, grp.x2) - Math.max(r.x1, grp.x1) > 0) {
          hit = grp;
          break;
        }
      }
      if (hit) {
        hit.yMax = r.y;
        hit.x1 = Math.min(hit.x1, r.x1);
        hit.x2 = Math.max(hit.x2, r.x2);
      } else {
        hGroups.push({ yMin: r.y, yMax: r.y, x1: r.x1, x2: r.x2 });
      }
    }
    const hSegs = hGroups
      .filter(function (g) { return (g.yMax - g.yMin + 1) <= 8; })
      .map(function (g) { return { y: (g.yMin + g.yMax) / 2, x1: g.x1, x2: g.x2 }; });

    // 수직 런 스캔 (2px 갭 허용)
    const rawV = [];
    for (let x = 0; x < W; x += 1) {
      let y = 0;
      while (y < H) {
        if (!darkMask[y * W + x]) { y += 1; continue; }
        const start = y;
        let lastDark = y;
        while (y < H) {
          if (darkMask[y * W + x]) {
            lastDark = y;
            y += 1;
          } else if (y - lastDark <= 2) {
            y += 1;
          } else {
            break;
          }
        }
        if (lastDark - start + 1 >= minVRun) {
          rawV.push({ x, y1: start, y2: lastDark });
        }
      }
    }

    const vGroups = [];
    for (let i = 0; i < rawV.length; i += 1) {
      const r = rawV[i];
      let hit = null;
      for (let g = vGroups.length - 1; g >= 0; g -= 1) {
        const grp = vGroups[g];
        if (r.x - grp.xMax > 2) break;
        if (Math.min(r.y2, grp.y2) - Math.max(r.y1, grp.y1) > 0) {
          hit = grp;
          break;
        }
      }
      if (hit) {
        hit.xMax = r.x;
        hit.y1 = Math.min(hit.y1, r.y1);
        hit.y2 = Math.max(hit.y2, r.y2);
      } else {
        vGroups.push({ xMin: r.x, xMax: r.x, y1: r.y1, y2: r.y2 });
      }
    }
    const vSegs = vGroups
      .filter(function (g) { return (g.xMax - g.xMin + 1) <= 8; })
      .map(function (g) { return { x: (g.xMin + g.xMax) / 2, y1: g.y1, y2: g.y2 }; });

    const tables = buildTableGridsFromSegments(hSegs, vSegs, {
      yTol: 5,
      xTol: 5,
      gapTol: 8,
      endTol: 10,
      minTableW: Math.round(W * 0.18),
      minTableH: Math.round(H * 0.04),
      minCellSize: 16
    });

    // 각 셀 내부 잉크(문자) 존재 여부 계산
    for (let ti = 0; ti < tables.length; ti += 1) {
      const t = tables[ti];
      for (let ci = 0; ci < t.cells.length; ci += 1) {
        const cell = t.cells[ci];
        const x1 = Math.max(0, Math.round(cell.x1 + 4));
        const x2 = Math.min(W - 1, Math.round(cell.x2 - 4));
        const y1 = Math.max(0, Math.round(cell.y1 + 4));
        const y2 = Math.min(H - 1, Math.round(cell.y2 - 4));
        let darkCount = 0;
        if (x2 > x1 && y2 > y1) {
          for (let yy = y1; yy <= y2 && darkCount < 12; yy += 1) {
            const off = yy * W;
            for (let xx = x1; xx <= x2; xx += 1) {
              if (darkMask[off + xx]) {
                darkCount += 1;
                if (darkCount >= 12) break;
              }
            }
          }
        }
        cell.hasInk = darkCount >= 12;
      }
    }

    return { tables, hSegs, vSegs, darkMask };
  }

  /**
   * OCR 오인식을 줄이기 위해 검출된 표 영역 안의 긴 격자선만 선택적으로 제거한다.
   * 수직/수평 ±4px 바깥에 잉크(문자 획)가 있는 픽셀은 건드리지 않는다.
   */
  function buildBorderCleanedCanvas(srcCanvas, detected) {
    const W = srcCanvas.width;
    const H = srcCanvas.height;
    const outCanvas = document.createElement('canvas');
    outCanvas.width = W;
    outCanvas.height = H;
    const octx = outCanvas.getContext('2d');
    octx.drawImage(srcCanvas, 0, 0);
    if (!detected || !detected.darkMask || !detected.tables || !detected.tables.length) {
      return outCanvas;
    }

    const mask = detected.darkMask;
    const img = octx.getImageData(0, 0, W, H);
    const data = img.data;
    const tables = detected.tables;

    function inAnyTable(x, y) {
      for (let i = 0; i < tables.length; i += 1) {
        const t = tables[i];
        if (x >= t.x1 - 3 && x <= t.x2 + 3 && y >= t.y1 - 3 && y <= t.y2 + 3) return true;
      }
      return false;
    }

    for (let i = 0; i < detected.hSegs.length; i += 1) {
      const s = detected.hSegs[i];
      const yMid = Math.round(s.y);
      const x1 = Math.max(0, Math.round(s.x1));
      const x2 = Math.min(W - 1, Math.round(s.x2));
      for (let x = x1; x <= x2; x += 1) {
        if (!inAnyTable(x, yMid)) continue;
        const topBright = (yMid - 4 < 0) || !mask[(yMid - 4) * W + x];
        const botBright = (yMid + 4 >= H) || !mask[(yMid + 4) * W + x];
        if (!topBright || !botBright) continue;
        for (let dy = -2; dy <= 2; dy += 1) {
          const yy = yMid + dy;
          if (yy < 0 || yy >= H) continue;
          const p = (yy * W + x) * 4;
          data[p] = 255;
          data[p + 1] = 255;
          data[p + 2] = 255;
        }
      }
    }

    for (let i = 0; i < detected.vSegs.length; i += 1) {
      const s = detected.vSegs[i];
      const xMid = Math.round(s.x);
      const y1 = Math.max(0, Math.round(s.y1));
      const y2 = Math.min(H - 1, Math.round(s.y2));
      for (let y = y1; y <= y2; y += 1) {
        if (!inAnyTable(xMid, y)) continue;
        const leftBright = (xMid - 4 < 0) || !mask[y * W + (xMid - 4)];
        const rightBright = (xMid + 4 >= W) || !mask[y * W + (xMid + 4)];
        if (!leftBright || !rightBright) continue;
        for (let dx = -2; dx <= 2; dx += 1) {
          const xx = xMid + dx;
          if (xx < 0 || xx >= W) continue;
          const p = (y * W + xx) * 4;
          data[p] = 255;
          data[p + 1] = 255;
          data[p + 2] = 255;
        }
      }
    }

    octx.putImageData(img, 0, 0);
    return outCanvas;
  }

  function extractTesseractWords(result) {
    const data = (result && result.data) || {};
    let rawWords = [];
    if (Array.isArray(data.words) && data.words.length) {
      rawWords = data.words;
    } else if (Array.isArray(data.lines) && data.lines.length) {
      data.lines.forEach(function (ln) {
        if (ln && Array.isArray(ln.words)) rawWords = rawWords.concat(ln.words);
      });
    } else if (Array.isArray(data.blocks) && data.blocks.length) {
      data.blocks.forEach(function (bl) {
        ((bl && bl.paragraphs) || []).forEach(function (pg) {
          ((pg && pg.lines) || []).forEach(function (ln) {
            if (ln && Array.isArray(ln.words)) rawWords = rawWords.concat(ln.words);
          });
        });
      });
    }

    const words = [];
    for (let i = 0; i < rawWords.length; i += 1) {
      const wd = rawWords[i];
      if (!wd || !wd.bbox) continue;
      const str = String(wd.text || '').trim();
      if (!str || /^[|│┃¦]+$/.test(str)) continue;
      const x0 = wd.bbox.x0 || 0;
      const y0 = wd.bbox.y0 || 0;
      const x1 = wd.bbox.x1 || x0;
      const y1 = wd.bbox.y1 || y0;
      const w = Math.max(1, x1 - x0);
      const h = Math.max(1, y1 - y0);
      words.push({
        str,
        x: x0,
        yTop: y0,
        w,
        h,
        cx: x0 + w / 2,
        cy: y0 + h / 2,
        conf: typeof wd.confidence === 'number' ? wd.confidence : null
      });
    }
    return words;
  }

  function ensurePdfWorker() {
    if (global.pdfjsLib && global.pdfjsLib.GlobalWorkerOptions) {
      if (!global.pdfjsLib.GlobalWorkerOptions.workerSrc) {
        global.pdfjsLib.GlobalWorkerOptions.workerSrc =
          'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js';
      }
    }
  }

  function extractPositionedPdfItems(items) {
    if (!items || !items.length) return [];
    const positioned = [];
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (!item || typeof item.str !== 'string') continue;
      if (item.str.length === 0) continue;
      const tx = item.transform || [1, 0, 0, 1, 0, 0];
      const x = tx[4] || 0;
      const y = tx[5] || 0;
      const w = item.width || 0;
      const h = Math.abs(item.height || tx[3] || 10);
      positioned.push({ str: item.str, x, y, w, h });
    }
    return positioned;
  }

  function reconstructLinesFromPdfItems(items) {
    const rawItems = extractPositionedPdfItems(items);
    if (!rawItems.length) return '';
    const positioned = rawItems.map(function (it) {
      return { str: it.str, x: it.x, y: it.y, width: it.w, height: it.h };
    });

    // Group by Y coordinate (top to bottom) within ~3.5px tolerance
    positioned.sort(function (a, b) {
      if (Math.abs(a.y - b.y) > 3.5) return b.y - a.y;
      return a.x - b.x;
    });

    const lines = [];
    let currentLine = [];
    let currentY = positioned[0].y;

    for (let i = 0; i < positioned.length; i += 1) {
      const it = positioned[i];
      if (Math.abs(it.y - currentY) <= 3.5) {
        currentLine.push(it);
      } else {
        lines.push(currentLine);
        currentLine = [it];
        currentY = it.y;
      }
    }
    if (currentLine.length) lines.push(currentLine);

    const outLines = [];
    for (let l = 0; l < lines.length; l += 1) {
      const lineItems = lines[l].sort(function (a, b) { return a.x - b.x; });
      let lineText = '';
      for (let j = 0; j < lineItems.length; j += 1) {
        const cur = lineItems[j];
        if (j === 0) {
          lineText += cur.str;
        } else {
          const prev = lineItems[j - 1];
          const gap = cur.x - (prev.x + prev.width);
          const avgH = Math.max(prev.height || 10, cur.height || 10);
          if (gap > avgH * 1.4 && !lineText.endsWith(' ') && !cur.str.startsWith(' ')) {
            lineText += '  ' + cur.str;
          } else if (gap > avgH * 0.2 && !lineText.endsWith(' ') && !cur.str.startsWith(' ')) {
            lineText += ' ' + cur.str;
          } else {
            lineText += cur.str;
          }
        }
      }
      const trimmed = lineText.trim();
      if (trimmed) outLines.push(trimmed);
    }

    return outLines.join('\n');
  }

  async function parsePdf(file) {
    ensurePdfWorker();
    const warnings = [];
    if (!global.pdfjsLib) {
      throw new Error('PDF.js 라이브러리를 불러오지 못했습니다. 인터넷 연결을 확인한 뒤 새로고침해 주세요.');
    }

    const arrayBuffer = await file.arrayBuffer();
    const loadingTask = global.pdfjsLib.getDocument({
      data: arrayBuffer,
      cMapUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/cmaps/',
      cMapPacked: true
    });

    const pdfDoc = await loadingTask.promise;
    const pages = [];
    const scannedPages = [];
    const hybridPages = [];
    const fullParts = [];
    const ops = global.pdfjsLib.OPS || {};
    const imageOpCodes = new Set(
      [ops.paintImageXObject, ops.paintInlineImageXObject, ops.paintJpegXObject, ops.paintImageMaskXObject]
        .filter(function (v) { return typeof v === 'number'; })
    );

    for (let p = 1; p <= pdfDoc.numPages; p += 1) {
      const page = await pdfDoc.getPage(p);
      try {
        const viewport = page.getViewport({ scale: 1.0 });
        const pageHeight = viewport.height || 0;
        const textContent = await page.getTextContent({ normalizeWhitespace: true });
        const pdfItems = extractPositionedPdfItems(textContent.items);
        let pageText = normalizeText(reconstructLinesFromPdfItems(textContent.items));
        let charCount = getCharCount(pageText);
        let pageTables = null;

        // Fetch operator list once for both embedded image detection and vector table border extraction
        let hasEmbeddedImage = false;
        let opList = null;
        if (typeof page.getOperatorList === 'function') {
          try {
            opList = await page.getOperatorList();
            const fnArr = (opList && opList.fnArray) || [];
            if (imageOpCodes.size > 0) {
              for (let oi = 0; oi < fnArr.length; oi += 1) {
                if (imageOpCodes.has(fnArr[oi])) {
                  hasEmbeddedImage = true;
                  break;
                }
              }
            }
          } catch (opErr) {
            // ignore operator list errors gracefully
          }
        }

        if (opList && pageHeight > 0 && pdfItems.length > 0 && charCount >= 25) {
          try {
            const segs = extractPdfVectorSegments(opList, pageHeight, ops);
            const rawTables = buildTableGridsFromSegments(segs.hSegs, segs.vSegs, {
              yTol: 2.5,
              xTol: 2.5,
              gapTol: 4,
              endTol: 5,
              minTableW: 80,
              minTableH: 25,
              minCellSize: 7
            });
            if (rawTables.length > 0) {
              const itemsTopDown = pdfItems.map(function (it) {
                const yTop = pageHeight - it.y - it.h;
                return {
                  str: it.str,
                  x: it.x,
                  yTop,
                  w: it.w,
                  h: it.h,
                  cx: it.x + it.w / 2,
                  cy: yTop + it.h / 2
                };
              });
              const reconstructed = reconstructPageWithTables(itemsTopDown, rawTables, { pad: 2 });
              if (reconstructed.tables.length > 0 && getCharCount(reconstructed.text) >= charCount * 0.75) {
                pageText = reconstructed.text;
                charCount = getCharCount(pageText);
                pageTables = reconstructed.tables;
              }
            }
          } catch (tblErr) {
            // Fall back gracefully to baseline-reconstructed text
          }
        }

        const isScanned = charCount < 25;
        const isKeyVisualPage = /(?:조\s*직\s*도|사\s*업\s*수\s*행\s*조\s*직|참\s*여\s*인\s*력\s*총\s*괄|투\s*입\s*인\s*력\s*총\s*괄|신\s*분\s*증|신\s*용\s*평\s*가\s*등\s*급|핵\s*심\s*투\s*입\s*인\s*력|유\s*사\s*사\s*업\s*수\s*행\s*실\s*적|실\s*적\s*증\s*명\s*서|졸\s*업\s*증\s*명\s*서|학\s*위\s*(?:수\s*여\s*)?증\s*명\s*서|재\s*직\s*증\s*명\s*서)/.test(pageText);
        const isHybridImage = !isScanned && hasEmbeddedImage && (charCount < 220 || isKeyVisualPage);
        if (isScanned || isHybridImage) scannedPages.push(p);
        if (isHybridImage) hybridPages.push(p);

        pages.push({
          pageNumber: p,
          text: pageText,
          charCount,
          hasEmbeddedImage,
          isScanned,
          isHybridImage,
          ocrApplied: false,
          pdfItems: charCount >= 25 ? pdfItems : [],
          tables: pageTables
        });
        fullParts.push(pageText ? `[${p}쪽]\n${pageText}` : `[${p}쪽] (텍스트 미감지 - 스캔 이미지 가능)`);
      } finally {
        if (page && typeof page.cleanup === 'function') {
          try { page.cleanup(); } catch (e) {}
        }
      }
    }

    const hasScannedContent = scannedPages.length > 0;
    if (hasScannedContent) {
      const hybridNote = hybridPages.length ? ` (텍스트+이미지 혼합 페이지 ${hybridPages.length}쪽 포함)` : '';
      warnings.push(
        `총 ${pdfDoc.numPages}쪽 중 ${scannedPages.length}쪽(${scannedPages.slice(0, 8).join(', ')}${scannedPages.length > 8 ? ' 등' : ''}쪽)${hybridNote}에 스캔/삽입 이미지가 감지되었습니다. '스캔 OCR' 버튼을 누르거나 자동 로컬 OCR 옵션을 켜면 브라우저 내에서 글자를 판독할 수 있습니다.`
      );
    }

    return {
      id: makeId('pdf'),
      fileName: file.name,
      ext: 'pdf',
      fileSize: file.size || 0,
      text: normalizeText(fullParts.join('\n\n')),
      pages,
      pageCount: pdfDoc.numPages,
      scannedPages,
      hybridPages,
      hasScannedContent,
      ocrApplied: false,
      ocrPages: [],
      pdfDoc,
      warnings
    };
  }

  function localTagName(node) {
    return (node && (node.localName || node.nodeName || '')).replace(/^.*:/, '').toLowerCase();
  }

  function extractHwpxTable(tblNode) {
    const rowLines = [];
    const children = tblNode.childNodes || [];
    for (let i = 0; i < children.length; i += 1) {
      const child = children[i];
      if (child.nodeType !== 1) continue;
      if (localTagName(child) === 'tr') {
        const cellTexts = [];
        const trKids = child.childNodes || [];
        for (let j = 0; j < trKids.length; j += 1) {
          const tc = trKids[j];
          if (tc.nodeType !== 1 || localTagName(tc) !== 'tc') continue;
          const inner = extractHwpxNodeText(tc).replace(/\s*\n\s*/g, ' / ').trim();
          cellTexts.push(inner);
        }
        if (cellTexts.some(Boolean)) {
          rowLines.push(cellTexts.join(' | '));
        }
      }
    }
    return rowLines.join('\n');
  }

  function extractHwpxParagraph(pNode) {
    const parts = [];
    function walk(node) {
      const kids = node.childNodes || [];
      for (let i = 0; i < kids.length; i += 1) {
        const child = kids[i];
        if (child.nodeType !== 1) continue;
        const name = localTagName(child);
        if (name === 'tbl') {
          const tblText = extractHwpxTable(child);
          if (tblText) parts.push('\n' + tblText + '\n');
        } else if (name === 't') {
          parts.push(child.textContent || '');
        } else if (name === 'tab') {
          parts.push('\t');
        } else if (name === 'linebreak') {
          parts.push('\n');
        } else {
          walk(child);
        }
      }
    }
    walk(pNode);
    return parts.join('');
  }

  function extractHwpxNodeText(rootNode) {
    const lines = [];
    function walk(node) {
      const kids = node.childNodes || [];
      for (let i = 0; i < kids.length; i += 1) {
        const child = kids[i];
        if (child.nodeType !== 1) continue;
        const name = localTagName(child);
        if (name === 'p') {
          const t = extractHwpxParagraph(child).trim();
          if (t) lines.push(t);
        } else if (name === 'tbl') {
          const tblText = extractHwpxTable(child);
          if (tblText) lines.push(tblText);
        } else {
          walk(child);
        }
      }
    }
    walk(rootNode);
    return lines.join('\n');
  }

  async function parseHwpx(file) {
    const warnings = [];
    if (!global.JSZip) {
      throw new Error('JSZip 라이브러리를 불러오지 못했습니다. 인터넷 연결을 확인한 뒤 새로고침해 주세요.');
    }

    const arrayBuffer = await file.arrayBuffer();
    const zip = await global.JSZip.loadAsync(arrayBuffer);

    const sectionPaths = Object.keys(zip.files)
      .filter(function (name) { return /^Contents\/section\d+\.xml$/i.test(name); })
      .sort(function (a, b) {
        const na = parseInt((a.match(/(\d+)/) || [0, '0'])[1], 10);
        const nb = parseInt((b.match(/(\d+)/) || [0, '0'])[1], 10);
        return na - nb;
      });

    const pages = [];
    const sections = [];
    const domParser = new DOMParser();

    for (let i = 0; i < sectionPaths.length; i += 1) {
      const xmlStr = await zip.files[sectionPaths[i]].async('string');
      const xmlDoc = domParser.parseFromString(xmlStr, 'application/xml');
      const text = normalizeText(extractHwpxNodeText(xmlDoc.documentElement || xmlDoc));
      if (text) {
        sections.push(text);
        pages.push({ pageNumber: i + 1, text, charCount: getCharCount(text), isScanned: false });
      }
    }

    let fullText = normalizeText(sections.join('\n\n'));
    if (!fullText) {
      const prv = zip.files['Preview/PrvText.txt'];
      if (prv) {
        fullText = normalizeText(await prv.async('string'));
        if (fullText) {
          warnings.push('HWPX 본문 XML이 비어 있어 미리보기 텍스트(PrvText.txt)로 대체 추출했습니다.');
          pages.push({ pageNumber: 1, text: fullText, charCount: getCharCount(fullText), isScanned: false });
        }
      }
    }

    if (!fullText) {
      warnings.push('HWPX 파일에서 추출된 텍스트가 없습니다. PDF로 변환하여 업로드해 보세요.');
    }

    return {
      id: makeId('hwpx'),
      fileName: file.name,
      ext: 'hwpx',
      fileSize: file.size || 0,
      text: fullText,
      pages: pages.length ? pages : [{ pageNumber: 1, text: fullText, charCount: getCharCount(fullText), isScanned: false }],
      pageCount: Math.max(1, pages.length),
      scannedPages: [],
      hasScannedContent: false,
      pdfDoc: null,
      warnings
    };
  }

  /**
   * HWP 5.0 HWPTAG_PARA_TEXT (tagId 67) UTF-16LE 디코더
   * 컨트롤 문자 크기 규격 준수 (확장/인라인 컨트롤은 16바이트 = uint16 8개 소비)
   */
  function decodeHwpParaText(bytes, offset, length) {
    const view = new DataView(bytes.buffer, bytes.byteOffset + offset, length);
    const unitCount = Math.floor(length / 2);
    const chars = [];
    // HWP 5.0 inline & extended control codes (16 bytes total: code + 6 uint16 + trailing code)
    const extOrInlineCodes = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]);

    let i = 0;
    while (i < unitCount) {
      const code = view.getUint16(i * 2, true);
      if (extOrInlineCodes.has(code)) {
        if (code === 9) chars.push('\t');
        else if (code === 11) chars.push(' ');
        i += 8; // skip current + 7 extra UTF-16 units
        continue;
      }
      if (code === 0) {
        i += 1;
        continue;
      }
      if (code === 10 || code === 13) {
        chars.push('\n');
        i += 1;
        continue;
      }
      if (code === 24) {
        chars.push('-');
        i += 1;
        continue;
      }
      if (code === 30 || code === 31) {
        chars.push(' ');
        i += 1;
        continue;
      }
      if (code >= 32) {
        chars.push(String.fromCharCode(code));
      }
      i += 1;
    }

    return chars.join('');
  }

  function decodeHwpSectionStream(rawBytes) {
    const lines = [];
    const view = new DataView(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength);
    let pos = 0;
    const len = rawBytes.byteLength;

    while (pos + 4 <= len) {
      const header = view.getUint32(pos, true);
      pos += 4;
      const tagId = header & 0x3FF;
      let size = (header >>> 20) & 0xFFF;
      if (size === 0xFFF) {
        if (pos + 4 > len) break;
        size = view.getUint32(pos, true);
        pos += 4;
      }
      if (pos + size > len) break;

      // HWPTAG_PARA_TEXT = 67
      if (tagId === 67 && size >= 2) {
        const para = decodeHwpParaText(rawBytes, pos, size).trim();
        if (para) lines.push(para);
      }
      pos += size;
    }

    return lines.join('\n');
  }

  function decodeUtf16Le(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const count = Math.floor(bytes.byteLength / 2);
    const chars = [];
    for (let i = 0; i < count; i += 1) {
      const code = view.getUint16(i * 2, true);
      if (code === 0) continue;
      chars.push(String.fromCharCode(code));
    }
    return chars.join('');
  }

  function toUint8Array(data) {
    if (!data) return new Uint8Array(0);
    if (data instanceof Uint8Array) return data;
    if (Array.isArray(data)) return new Uint8Array(data);
    return new Uint8Array(data);
  }

  function inflateStream(compressedBytes) {
    if (!global.pako) {
      throw new Error('pako 압축 해제 라이브러리를 불러오지 못했습니다.');
    }
    try {
      return global.pako.inflateRaw(compressedBytes);
    } catch (e1) {
      return global.pako.inflate(compressedBytes);
    }
  }

  function checkAsciiPrefix(bytes, prefix) {
    if (bytes.length < prefix.length) return false;
    for (let i = 0; i < prefix.length; i += 1) {
      if (bytes[i] !== prefix.charCodeAt(i)) return false;
    }
    return true;
  }

  async function parseHwp(file) {
    const warnings = [];
    const arrayBuffer = await file.arrayBuffer();
    const uint8 = new Uint8Array(arrayBuffer);

    if (checkAsciiPrefix(uint8, 'HWP Document File')) {
      warnings.push(
        '구버전 HWP 3.0 파일은 브라우저에서 직접 해석할 수 없습니다. 한글(Hancom)에서 HWP 5.0, HWPX 또는 PDF로 다시 저장하여 업로드해 주세요.'
      );
      return {
        id: makeId('hwp'),
        fileName: file.name,
        ext: 'hwp',
        fileSize: file.size || 0,
        text: '',
        pages: [{ pageNumber: 1, text: '', charCount: 0, isScanned: false }],
        pageCount: 1,
        scannedPages: [],
        hasScannedContent: false,
        pdfDoc: null,
        warnings
      };
    }

    if (!global.CFB) {
      throw new Error('CFB(OLE2) 라이브러리를 불러오지 못했습니다. 인터넷 연결을 확인한 뒤 새로고침해 주세요.');
    }

    const cfb = global.CFB.read(uint8, { type: 'array' });
    const fullPaths = cfb.FullPaths || [];

    const headerEntry = global.CFB.find(cfb, 'FileHeader');
    let isCompressed = true;
    let isEncrypted = false;
    if (headerEntry && headerEntry.content) {
      const hdr = toUint8Array(headerEntry.content);
      if (hdr.length >= 40) {
        const view = new DataView(hdr.buffer, hdr.byteOffset, hdr.byteLength);
        const flags = view.getUint32(36, true);
        isCompressed = (flags & 1) !== 0;
        isEncrypted = (flags & 2) !== 0;
      }
    }

    if (isEncrypted) {
      warnings.push('암호 설정된 HWP 파일은 브라우저에서 읽을 수 없습니다. 암호를 해제하거나 PDF로 저장해 업로드해 주세요.');
      return {
        id: makeId('hwp'),
        fileName: file.name,
        ext: 'hwp',
        fileSize: file.size || 0,
        text: '',
        pages: [{ pageNumber: 1, text: '', charCount: 0, isScanned: false }],
        pageCount: 1,
        scannedPages: [],
        hasScannedContent: false,
        pdfDoc: null,
        warnings
      };
    }

    const sectionMatches = [];
    for (let i = 0; i < fullPaths.length; i += 1) {
      const p = fullPaths[i];
      const m = p.match(/BodyText\/Section(\d+)$/i);
      if (m) {
        sectionMatches.push({ path: p, index: parseInt(m[1], 10) });
      }
    }
    sectionMatches.sort(function (a, b) { return a.index - b.index; });

    const sectionTexts = [];
    const pages = [];

    for (let i = 0; i < sectionMatches.length; i += 1) {
      const entry = global.CFB.find(cfb, sectionMatches[i].path);
      if (!entry || !entry.content) continue;
      let raw = toUint8Array(entry.content);
      if (isCompressed) {
        try {
          raw = inflateStream(raw);
        } catch (err) {
          warnings.push(`HWP 섹션 ${sectionMatches[i].index} 압축 해제 중 오류: ${err.message}`);
          continue;
        }
      }
      const txt = normalizeText(decodeHwpSectionStream(raw));
      if (txt) {
        sectionTexts.push(txt);
        pages.push({ pageNumber: i + 1, text: txt, charCount: getCharCount(txt), isScanned: false });
      }
    }

    let fullText = normalizeText(sectionTexts.join('\n\n'));
    if (!fullText) {
      const prvEntry = global.CFB.find(cfb, 'PrvText');
      if (prvEntry && prvEntry.content) {
        const prvText = normalizeText(decodeUtf16Le(toUint8Array(prvEntry.content)));
        if (prvText) {
          fullText = prvText;
          pages.push({ pageNumber: 1, text: prvText, charCount: getCharCount(prvText), isScanned: false });
          warnings.push('HWP 본문 섹션 추출에 실패하여 미리보기 텍스트(PrvText)로 대체했습니다.');
        }
      }
    }

    if (!fullText) {
      warnings.push('HWP 파일에서 텍스트를 추출하지 못했습니다. 한글에서 HWPX 또는 PDF로 저장 후 업로드해 보세요.');
    }

    return {
      id: makeId('hwp'),
      fileName: file.name,
      ext: 'hwp',
      fileSize: file.size || 0,
      text: fullText,
      pages: pages.length ? pages : [{ pageNumber: 1, text: fullText, charCount: getCharCount(fullText), isScanned: false }],
      pageCount: Math.max(1, pages.length),
      scannedPages: [],
      hasScannedContent: false,
      pdfDoc: null,
      warnings
    };
  }

  async function parseTxt(file) {
    const warnings = [];
    const buffer = await file.arrayBuffer();
    let text = new TextDecoder('utf-8').decode(buffer);
    const badCount = (text.match(/\uFFFD/g) || []).length;
    if (badCount > 2) {
      try {
        const eucText = new TextDecoder('euc-kr').decode(buffer);
        const eucBad = (eucText.match(/\uFFFD/g) || []).length;
        if (eucBad < badCount) {
          text = eucText;
          warnings.push('EUC-KR 인코딩으로 자동 변환하여 읽었습니다.');
        }
      } catch (err) {
        // ignore if euc-kr unsupported
      }
    }
    const clean = normalizeText(text);
    return {
      id: makeId('txt'),
      fileName: file.name,
      ext: 'txt',
      fileSize: file.size || 0,
      text: clean,
      pages: [{ pageNumber: 1, text: clean, charCount: getCharCount(clean), isScanned: false }],
      pageCount: 1,
      scannedPages: [],
      hasScannedContent: false,
      pdfDoc: null,
      warnings
    };
  }

  function createVirtualDoc(fileName, text, options) {
    const opts = options || {};
    const clean = normalizeText(text);
    const pageTexts = Array.isArray(opts.pages) ? opts.pages : [clean];
    const pages = pageTexts.map(function (pt, idx) {
      const normalized = normalizeText(pt);
      const charCount = getCharCount(normalized);
      return { pageNumber: idx + 1, text: normalized, charCount, isScanned: charCount < 25 };
    });
    return {
      id: makeId('sample'),
      fileName: fileName,
      ext: getExtension(fileName) || 'txt',
      fileSize: new Blob([clean]).size,
      text: clean,
      pages,
      pageCount: opts.pageCount || pages.length,
      scannedPages: [],
      hasScannedContent: false,
      pdfDoc: null,
      warnings: opts.warnings || []
    };
  }

  async function parseFile(file) {
    const ext = getExtension(file.name);
    if (ext === 'pdf') return parsePdf(file);
    if (ext === 'hwpx') return parseHwpx(file);
    if (ext === 'hwp') return parseHwp(file);
    if (ext === 'txt' || ext === 'md' || ext === 'csv') return parseTxt(file);
    throw new Error(`지원하지 않는 파일 형식입니다: .${ext || '없음'} (.hwp, .hwpx, .pdf, .txt 만 지원)`);
  }

  async function parseFiles(fileList) {
    const files = Array.from(fileList || []);
    const results = [];
    const errors = [];
    for (let i = 0; i < files.length; i += 1) {
      try {
        const parsed = await parseFile(files[i]);
        results.push(parsed);
      } catch (err) {
        errors.push({ fileName: files[i].name, message: err.message || '파일 분석 중 오류' });
      }
    }
    return { docs: results, errors };
  }

  async function renderPdfPageToCanvas(pdfDoc, pageNumber, canvas, scale) {
    if (!pdfDoc || !canvas) return null;
    const page = await pdfDoc.getPage(pageNumber);
    try {
      const viewport = page.getViewport({ scale: scale || 1.4 });
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const ctx = canvas.getContext('2d');
      await page.render({ canvasContext: ctx, viewport }).promise;
      return { width: viewport.width, height: viewport.height };
    } finally {
      if (page && typeof page.cleanup === 'function') {
        try { page.cleanup(); } catch (e) {}
      }
    }
  }

  async function renderPdfPageForOcr(pdfDoc, pageNumber, maxDim) {
    const page = await pdfDoc.getPage(pageNumber);
    try {
      const baseViewport = page.getViewport({ scale: 1.0 });
      const limit = maxDim || 1600;
      let scale = 1.8;
      const maxSide = Math.max(baseViewport.width * scale, baseViewport.height * scale);
      if (maxSide > limit && maxSide > 0) {
        scale = (scale * limit) / maxSide;
      }
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      return canvas;
    } finally {
      if (page && typeof page.cleanup === 'function') {
        try { page.cleanup(); } catch (e) {}
      }
    }
  }

  function mapTesseractStage(status) {
    if (!status) return 'OCR 처리 중';
    const s = String(status).toLowerCase();
    if (s.indexOf('loading tesseract core') >= 0) return 'OCR 엔진 로딩 중';
    if (s.indexOf('initializing tesseract') >= 0) return 'OCR 엔진 초기화 중';
    if (s.indexOf('loading language') >= 0) return '한글·영문 언어 데이터 다운로드 중 (최초 1회)';
    if (s.indexOf('initializing api') >= 0) return '언어 모델 초기화 중';
    if (s.indexOf('recognizing text') >= 0) return '문자 인식(OCR) 수행 중';
    return status;
  }

  function rebuildPdfDocFromPages(doc) {
    const scannedPages = [];
    const hybridPages = [];
    const ocrPages = [];
    const fullParts = [];
    for (let i = 0; i < doc.pages.length; i += 1) {
      const p = doc.pages[i];
      if (p.isScanned || p.isHybridImage) scannedPages.push(p.pageNumber);
      if (p.isHybridImage) hybridPages.push(p.pageNumber);
      if (p.ocrApplied) ocrPages.push(p.pageNumber);
      if (p.text) {
        const tag = p.ocrApplied ? `[${p.pageNumber}쪽 · OCR]` : `[${p.pageNumber}쪽]`;
        fullParts.push(`${tag}\n${p.text}`);
      } else {
        fullParts.push(`[${p.pageNumber}쪽] (텍스트 미감지 - 스캔 이미지 가능)`);
      }
    }
    doc.text = normalizeText(fullParts.join('\n\n'));
    doc.scannedPages = scannedPages;
    doc.hybridPages = hybridPages;
    doc.hasScannedContent = scannedPages.length > 0;
    doc.ocrPages = ocrPages;
    doc.ocrApplied = ocrPages.length > 0;

    const warnings = [];
    if (doc.hasScannedContent) {
      warnings.push(
        `총 ${doc.pageCount}쪽 중 ${scannedPages.length}쪽(${scannedPages.slice(0, 8).join(', ')}${scannedPages.length > 8 ? ' 등' : ''}쪽)에서 텍스트가 충분하지 않습니다. OCR 결과 또는 'PDF 화면(스캔 확인)'에서 직접 확인해 주세요.`
      );
    } else if (doc.ocrApplied) {
      warnings.push(
        `로컬 OCR로 ${ocrPages.length}쪽을 판독했습니다. 도장·손글씨·저해상도 숫자는 오인식이 있을 수 있으므로 주요 날짜·금액은 육안으로 최종 확인하세요.`
      );
    }
    doc.warnings = warnings;
  }

  async function terminateWorkerSafe(worker) {
    if (!worker || typeof worker.terminate !== 'function') return;
    try {
      await worker.terminate();
    } catch (e) {
      // ignore errors from already-crashed or terminated workers
    }
  }

  function yieldToMain() {
    return new Promise(function (resolve) {
      setTimeout(resolve, 0);
    });
  }

  async function createResilientOcrWorker(lang, logger, onError) {
    const desiredLang = lang || 'kor+eng';
    const baseOpts = { logger: logger };
    if (typeof onError === 'function') {
      baseOpts.errorHandler = onError;
    }

    let lastErr = null;
    // Attempt 1: default options (uses cache if healthy)
    try {
      return await global.Tesseract.createWorker(desiredLang, 1, baseOpts);
    } catch (err1) {
      lastErr = err1;
    }

    // Attempt 2: bypass potentially corrupted IndexedDB traineddata cache
    try {
      return await global.Tesseract.createWorker(desiredLang, 1, Object.assign({}, baseOpts, { cacheMethod: 'none' }));
    } catch (err2) {
      lastErr = err2;
    }

    // Attempt 3: fallback to 'kor' alone (half memory footprint)
    if (desiredLang !== 'kor') {
      try {
        return await global.Tesseract.createWorker('kor', 1, Object.assign({}, baseOpts, { cacheMethod: 'none' }));
      } catch (err3) {
        lastErr = err3;
      }
    }

    throw lastErr || new Error('Tesseract OCR 워커를 생성하지 못했습니다.');
  }

  function applyOcrResultToPage(pageObj, ocrText, ocrTables, ocrPdfItems, forceAll) {
    const ocrChars = getCharCount(ocrText);
    const existingText = pageObj.text || '';
    const wasHybrid = !!pageObj.isHybridImage;

    if (wasHybrid && existingText && ocrChars > 0) {
      // Non-destructive merge: keep typed PDF header/title AND append OCR text from embedded scan image!
      pageObj.text = normalizeText(`${existingText}\n[OCR 추출]\n${ocrText}`);
      pageObj.charCount = getCharCount(pageObj.text);
    } else if (ocrChars > 0 || forceAll) {
      pageObj.text = ocrText || existingText;
      pageObj.charCount = getCharCount(pageObj.text);
    }
    if (ocrTables && ocrTables.length) {
      pageObj.tables = Array.isArray(pageObj.tables) && pageObj.tables.length
        ? pageObj.tables.concat(ocrTables)
        : ocrTables;
    }
    if ((!Array.isArray(pageObj.pdfItems) || !pageObj.pdfItems.length) && ocrPdfItems && ocrPdfItems.length) {
      pageObj.pdfItems = ocrPdfItems;
    }
    pageObj.ocrApplied = true;
    pageObj.isHybridImage = false;
    pageObj.isScanned = pageObj.charCount < 15;
  }

  async function runOcrOnPdfDoc(doc, options) {
    const opts = options || {};
    if (!doc || !doc.pdfDoc) {
      throw new Error('OCR을 실행할 수 있는 PDF 문서가 아닙니다.');
    }
    if (!global.Tesseract || typeof global.Tesseract.createWorker !== 'function') {
      throw new Error('Tesseract.js OCR 라이브러리를 불러오지 못했습니다. 인터넷 연결을 확인한 뒤 새로고침해 주세요.');
    }

    const targets = opts.forceAll
      ? doc.pages.slice()
      : doc.pages.filter(function (p) { return p.isScanned || p.isHybridImage; });

    if (!targets.length) {
      return { processed: 0, failedPages: [], cancelled: false, doc };
    }

    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : function () {};
    const shouldCancel = typeof opts.shouldCancel === 'function' ? opts.shouldCancel : function () { return false; };
    const maxDim = opts.maxDim || 1600;
    const lang = opts.lang || 'kor+eng';
    const WORKER_RECYCLE_INTERVAL = opts.workerRecycleInterval || 12;
    const MAX_CELL_RESCUES = 10;

    let currentIdx = 0;
    let currentPageNum = targets[0].pageNumber;
    let worker = null;
    let workerDead = false;
    let pagesWithWorker = 0;
    const failedPages = [];

    const ocrLogger = function (m) {
      if (!m) return;
      const pageProg = typeof m.progress === 'number' ? m.progress : 0;
      const overall = Math.min(1, (currentIdx + pageProg) / targets.length);
      onProgress({
        fileName: doc.fileName,
        pageIndex: currentIdx + 1,
        totalTargetPages: targets.length,
        pageNumber: currentPageNum,
        stage: mapTesseractStage(m.status),
        progress: overall
      });
    };

    const ocrErrorHandler = function () {
      workerDead = true;
    };

    async function ensureWorker() {
      if (worker && !workerDead && pagesWithWorker < WORKER_RECYCLE_INTERVAL) {
        return worker;
      }
      if (worker) {
        await terminateWorkerSafe(worker);
        worker = null;
      }
      workerDead = false;
      pagesWithWorker = 0;
      worker = await createResilientOcrWorker(lang, ocrLogger, ocrErrorHandler);
      return worker;
    }

    // Initialize worker upfront so network/CDN/browser init failures surface cleanly
    try {
      await ensureWorker();
    } catch (initErr) {
      const detail = (initErr && initErr.message) ? initErr.message : String(initErr);
      throw new Error(`OCR 엔진 초기화에 실패했습니다 (${detail}). 인터넷 연결·CDN 차단 여부 또는 브라우저 메모리를 확인해 주세요.`);
    }

    let processed = 0;
    let cancelled = false;
    try {
      for (let i = 0; i < targets.length; i += 1) {
        if (shouldCancel()) {
          cancelled = true;
          break;
        }
        if (i > 0) {
          await yieldToMain();
        }
        currentIdx = i;
        const pageObj = targets[i];
        currentPageNum = pageObj.pageNumber;
        onProgress({
          fileName: doc.fileName,
          pageIndex: i + 1,
          totalTargetPages: targets.length,
          pageNumber: currentPageNum,
          stage: '페이지 이미지 렌더링 중',
          progress: i / targets.length
        });

        let pageSucceeded = false;
        let lastPageErr = null;
        let canvas = null;
        let ocrCanvas = null;

        try {
          const activeWorker = await ensureWorker();
          canvas = await renderPdfPageForOcr(doc.pdfDoc, pageObj.pageNumber, maxDim);
          const canvasH = canvas.height || 0;
          let detected = { tables: [], hSegs: [], vSegs: [], darkMask: null };
          try {
            detected = detectCanvasTableGrids(canvas);
          } catch (gridErr) {
            detected = { tables: [], hSegs: [], vSegs: [], darkMask: null };
          }

          let ocrText = '';
          let ocrTables = null;
          let ocrPdfItems = [];

          if (detected.tables.length > 0) {
            ocrCanvas = buildBorderCleanedCanvas(canvas, detected);
            // Release darkMask immediately before WASM recognition to reduce heap pressure
            detected.darkMask = null;
            if (typeof activeWorker.setParameters === 'function') {
              try { await activeWorker.setParameters({ tessedit_pageseg_mode: '6' }); } catch (e) {}
            }
            const result = await activeWorker.recognize(ocrCanvas);
            const words = extractTesseractWords(result);
            let reconstructed = reconstructPageWithTables(words, detected.tables, { pad: 2 });

            // 표 셀 누락/저신뢰도 보완: 빈 잉크 셀 우선, 이후 신뢰도 40 미만 셀을 개별 크롭 재인식 (최대 10셀)
            const rescueCandidates = [];
            for (let ti = 0; ti < detected.tables.length; ti += 1) {
              const tbl = detected.tables[ti];
              for (let ci = 0; ci < tbl.cells.length; ci += 1) {
                const cell = tbl.cells[ci];
                if (!cell.hasInk) continue;
                const isEmpty = !cell.text;
                const isSevereLowConf = typeof cell.avgConf === 'number' && cell.avgConf < 40;
                if (!isEmpty && !isSevereLowConf) continue;
                rescueCandidates.push({ cell, priority: isEmpty ? 0 : 1 });
              }
            }
            rescueCandidates.sort(function (a, b) { return a.priority - b.priority; });

            let rescuedAny = false;
            let rescueCount = 0;
            const ocW = ocrCanvas.width || 0;
            const ocH = ocrCanvas.height || 0;
            for (let rci = 0; rci < rescueCandidates.length && rescueCount < MAX_CELL_RESCUES; rci += 1) {
              if (shouldCancel()) {
                cancelled = true;
                break;
              }
              const cell = rescueCandidates[rci].cell;
              const left = Math.max(0, Math.min(ocW - 1, Math.round(cell.x1 + 2)));
              const top = Math.max(0, Math.min(ocH - 1, Math.round(cell.y1 + 2)));
              const cw = Math.min(ocW - left, Math.round(cell.x2 - cell.x1 - 4));
              const ch = Math.min(ocH - top, Math.round(cell.y2 - cell.y1 - 4));
              if (cw < 10 || ch < 10) continue;
              rescueCount += 1;
              try {
                const cellRes = await activeWorker.recognize(ocrCanvas, {
                  rectangle: { left, top, width: cw, height: ch }
                });
                const rawLines = String((cellRes && cellRes.data && cellRes.data.text) || '').split('\n');
                const joinedCell = joinWrappedCellLines(rawLines);
                if (joinedCell && (!cell.text || joinedCell.length >= cell.text.length)) {
                  cell.text = joinedCell;
                  rescuedAny = true;
                }
              } catch (cellErr) {
                // ignore single-cell rescue failure
              }
            }

            if (rescuedAny) {
              reconstructed = reconstructPageWithTables(words, detected.tables, { pad: 2, useExistingCellText: true });
            }

            if (typeof activeWorker.setParameters === 'function') {
              try { await activeWorker.setParameters({ tessedit_pageseg_mode: '3' }); } catch (e) {}
            }

            ocrText = reconstructed.text || normalizeText((result && result.data && result.data.text) || '');
            ocrTables = reconstructed.tables && reconstructed.tables.length ? reconstructed.tables : null;
            ocrPdfItems = words.map(function (wd) {
              return { str: wd.str, x: wd.x, y: canvasH - wd.yTop - wd.h, w: wd.w, h: wd.h };
            });
          } else {
            const result = await activeWorker.recognize(canvas);
            const words = extractTesseractWords(result);
            ocrText = normalizeText((result && result.data && result.data.text) || '');
            ocrPdfItems = words.map(function (wd) {
              return { str: wd.str, x: wd.x, y: canvasH - wd.yTop - wd.h, w: wd.w, h: wd.h };
            });
          }

          if (cancelled) break;
          applyOcrResultToPage(pageObj, ocrText, ocrTables, ocrPdfItems, opts.forceAll);
          pagesWithWorker += 1;
          processed += 1;
          pageSucceeded = true;
        } catch (pageErr) {
          lastPageErr = pageErr;
          workerDead = true;
          await terminateWorkerSafe(worker);
          worker = null;
        } finally {
          if (ocrCanvas) {
            ocrCanvas.width = 0;
            ocrCanvas.height = 0;
            ocrCanvas = null;
          }
          if (canvas) {
            canvas.width = 0;
            canvas.height = 0;
            canvas = null;
          }
        }

        // One lightweight recovery retry (1200px plain OCR without table grid/cell rescue)
        if (!pageSucceeded && !cancelled && !shouldCancel()) {
          let fbCanvas = null;
          try {
            onProgress({
              fileName: doc.fileName,
              pageIndex: i + 1,
              totalTargetPages: targets.length,
              pageNumber: currentPageNum,
              stage: '경량 모드로 페이지 재시도 중',
              progress: (i + 0.3) / targets.length
            });
            const retryWorker = await ensureWorker();
            fbCanvas = await renderPdfPageForOcr(doc.pdfDoc, pageObj.pageNumber, Math.min(maxDim, 1200));
            const fbH = fbCanvas.height || 0;
            const fbResult = await retryWorker.recognize(fbCanvas);
            const fbWords = extractTesseractWords(fbResult);
            const fbText = normalizeText((fbResult && fbResult.data && fbResult.data.text) || '');
            const fbItems = fbWords.map(function (wd) {
              return { str: wd.str, x: wd.x, y: fbH - wd.yTop - wd.h, w: wd.w, h: wd.h };
            });
            applyOcrResultToPage(pageObj, fbText, null, fbItems, opts.forceAll);
            pagesWithWorker += 1;
            processed += 1;
            pageSucceeded = true;
          } catch (retryErr) {
            workerDead = true;
            await terminateWorkerSafe(worker);
            worker = null;
            failedPages.push({
              pageNumber: pageObj.pageNumber,
              message: (lastPageErr && lastPageErr.message) || (retryErr && retryErr.message) || String(retryErr)
            });
          } finally {
            if (fbCanvas) {
              fbCanvas.width = 0;
              fbCanvas.height = 0;
              fbCanvas = null;
            }
          }
        }
      }
    } finally {
      await terminateWorkerSafe(worker);
      worker = null;
      rebuildPdfDocFromPages(doc);
      if (failedPages.length > 0) {
        const pageList = failedPages.slice(0, 6).map(function (f) { return `${f.pageNumber}쪽`; }).join(', ');
        doc.warnings = Array.isArray(doc.warnings) ? doc.warnings : [];
        doc.warnings.push(
          `일부 페이지(${pageList}${failedPages.length > 6 ? ' 등' : ''}, 총 ${failedPages.length}쪽)는 OCR 처리 중 오류가 발생해 건너뛰었습니다. 'PDF 화면(스캔 확인)'에서 직접 확인해 주세요.`
        );
      }
    }

    onProgress({
      fileName: doc.fileName,
      pageIndex: processed,
      totalTargetPages: targets.length,
      pageNumber: currentPageNum,
      stage: cancelled ? 'OCR 중지됨' : 'OCR 완료',
      progress: 1
    });

    return { processed, failedPages, cancelled, doc };
  }

  global.BidReview.Parsers = {
    parseFile,
    parseFiles,
    createVirtualDoc,
    renderPdfPageToCanvas,
    runOcrOnPdfDoc,
    decodeHwpParaText,
    decodeHwpSectionStream,
    normalizeText,
    joinWrappedCellLines,
    buildTableGridsFromSegments,
    reconstructPageWithTables,
    detectCanvasTableGrids,
    extractPdfVectorSegments
  };
})(window);

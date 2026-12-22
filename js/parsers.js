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
      const textContent = await page.getTextContent({ normalizeWhitespace: true });
      const pdfItems = extractPositionedPdfItems(textContent.items);
      const pageText = normalizeText(reconstructLinesFromPdfItems(textContent.items));
      const charCount = getCharCount(pageText);

      // Detect embedded scan images inside PDF pages (e.g. HWP page header + pasted certificate/ID scan image)
      let hasEmbeddedImage = false;
      if (imageOpCodes.size > 0 && typeof page.getOperatorList === 'function') {
        try {
          const opList = await page.getOperatorList();
          const fnArr = (opList && opList.fnArray) || [];
          for (let oi = 0; oi < fnArr.length; oi += 1) {
            if (imageOpCodes.has(fnArr[oi])) {
              hasEmbeddedImage = true;
              break;
            }
          }
        } catch (opErr) {
          // ignore operator list errors gracefully
        }
      }

      const isScanned = charCount < 25;
      const isKeyVisualPage = /(?:조\s*직\s*도|사\s*업\s*수\s*행\s*조\s*직|참\s*여\s*인\s*력\s*총\s*괄|투\s*입\s*인\s*력\s*총\s*괄|신\s*분\s*증|신\s*용\s*평\s*가\s*등\s*급)/.test(pageText);
      const isHybridImage = !isScanned && hasEmbeddedImage && (charCount < 650 || isKeyVisualPage);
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
        pdfItems: charCount >= 25 ? pdfItems : []
      });
      fullParts.push(pageText ? `[${p}쪽]\n${pageText}` : `[${p}쪽] (텍스트 미감지 - 스캔 이미지 가능)`);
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
    const viewport = page.getViewport({ scale: scale || 1.4 });
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const ctx = canvas.getContext('2d');
    await page.render({ canvasContext: ctx, viewport }).promise;
    return { width: viewport.width, height: viewport.height };
  }

  async function renderPdfPageForOcr(pdfDoc, pageNumber, maxDim) {
    const page = await pdfDoc.getPage(pageNumber);
    const baseViewport = page.getViewport({ scale: 1.0 });
    const limit = maxDim || 2200;
    let scale = 2.0;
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
      return { processed: 0, cancelled: false, doc };
    }

    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : function () {};
    const shouldCancel = typeof opts.shouldCancel === 'function' ? opts.shouldCancel : function () { return false; };

    let currentIdx = 0;
    let currentPageNum = targets[0].pageNumber;

    const worker = await global.Tesseract.createWorker(opts.lang || 'kor+eng', 1, {
      logger: function (m) {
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
      }
    });

    let processed = 0;
    let cancelled = false;
    try {
      for (let i = 0; i < targets.length; i += 1) {
        if (shouldCancel()) {
          cancelled = true;
          break;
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

        const canvas = await renderPdfPageForOcr(doc.pdfDoc, pageObj.pageNumber, opts.maxDim || 2200);
        const result = await worker.recognize(canvas);
        // Free canvas memory promptly
        canvas.width = 0;
        canvas.height = 0;

        const ocrText = normalizeText((result && result.data && result.data.text) || '');
        const ocrChars = getCharCount(ocrText);
        const existingText = pageObj.text || '';
        const wasHybrid = !!pageObj.isHybridImage;

        if (wasHybrid && existingText && ocrChars > 0) {
          // Non-destructive merge: keep typed PDF header/title AND append OCR text from embedded scan image!
          pageObj.text = normalizeText(`${existingText}\n[OCR 추출]\n${ocrText}`);
          pageObj.charCount = getCharCount(pageObj.text);
        } else if (ocrChars > 0 || opts.forceAll) {
          pageObj.text = ocrText || existingText;
          pageObj.charCount = getCharCount(pageObj.text);
        }
        pageObj.ocrApplied = true;
        pageObj.isHybridImage = false;
        pageObj.isScanned = pageObj.charCount < 15;
        processed += 1;
      }
    } finally {
      await worker.terminate();
      rebuildPdfDocFromPages(doc);
    }

    onProgress({
      fileName: doc.fileName,
      pageIndex: processed,
      totalTargetPages: targets.length,
      pageNumber: currentPageNum,
      stage: cancelled ? 'OCR 중지됨' : 'OCR 완료',
      progress: 1
    });

    return { processed, cancelled, doc };
  }

  global.BidReview.Parsers = {
    parseFile,
    parseFiles,
    createVirtualDoc,
    renderPdfPageToCanvas,
    runOcrOnPdfDoc,
    decodeHwpParaText,
    decodeHwpSectionStream,
    normalizeText
  };
})(window);
